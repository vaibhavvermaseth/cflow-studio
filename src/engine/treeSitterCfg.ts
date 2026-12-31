import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode, ElkPort } from 'elkjs';
import Parser from 'web-tree-sitter';
import { FlowEdge, FlowGraph, FlowNode, FlowNodeShape, LanguageId } from '../types';

type TSNode = Parser.SyntaxNode;

const WASM_BASE = '/tree-sitter';
const MAX_NODES_PER_FUNC = 72;

let initPromise: Promise<void> | null = null;
const langCache = new Map<LanguageId, Promise<Parser.Language>>();
const elk = new ELK();

function wasmFileFor(lang: LanguageId): string {
  switch (lang) {
    case 'cpp': return `${WASM_BASE}/tree-sitter-cpp.wasm`;
    case 'python': return `${WASM_BASE}/tree-sitter-python.wasm`;
    case 'java': return `${WASM_BASE}/tree-sitter-java.wasm`;
    case 'javascript': return `${WASM_BASE}/tree-sitter-javascript.wasm`;
    default: return `${WASM_BASE}/tree-sitter-c.wasm`;
  }
}

async function ensureTreeSitter(): Promise<void> {
  if (!initPromise) {
    initPromise = Parser.init({
      locateFile: (scriptName: string) =>
        scriptName.endsWith('.wasm') ? `${WASM_BASE}/tree-sitter.wasm` : `${WASM_BASE}/${scriptName}`,
    });
    initPromise.catch(() => {
      initPromise = null;
    });
  }
  await initPromise;
}

async function loadGrammar(lang: LanguageId): Promise<Parser.Language> {
  let p = langCache.get(lang);
  if (!p) {
    p = (async () => {
      await ensureTreeSitter();
      return await Parser.Language.load(wasmFileFor(lang));
    })();
    langCache.set(lang, p);
    p.catch(() => langCache.delete(lang));
  }
  return p;
}

function shortText(raw: string, maxLen = 28): string {
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  return oneLine.length <= maxLen ? oneLine : `${oneLine.slice(0, maxLen - 1)}…`;
}

function nodeSize(shape: FlowNodeShape, label: string): { width: number; height: number } {
  const textW = Math.max(84, Math.min(244, label.length * 7.2 + 34));
  if (shape === 'start' || shape === 'end') return { width: Math.max(118, textW - 8), height: 34 };
  if (shape === 'decision') {
    // Give diamonds generous horizontal room so text stays cleanly inside the polygon
    return { width: Math.max(166, textW + 64), height: 64 };
  }
  if (shape === 'io') return { width: Math.max(142, textW + 26), height: 40 };
  return { width: Math.max(128, textW), height: 38 };
}

function isIOText(text: string): boolean {
  return /\b(printf|fprintf|scanf|puts|putchar|getchar|fgets|cout|cin|System\.out|Scanner|console\.log|print|input|prompt|readline)\s*(\(|<<|>>|\.)/.test(
    text
  );
}

function extractFuncName(node: TSNode): string {
  const nameNode = node.childForFieldName('name');
  if (nameNode) return nameNode.text;

  // C / C++ declarator can be nested inside pointer_declarator / function_declarator
  let cur: TSNode | null = node.childForFieldName('declarator');
  while (cur) {
    if (cur.type === 'identifier' || cur.type === 'field_identifier') return cur.text;
    const inner = cur.childForFieldName('declarator');
    if (inner) {
      cur = inner;
      continue;
    }
    const id = cur.namedChildren.find((c) => c.type === 'identifier' || c.type === 'field_identifier');
    if (id) return id.text;
    break;
  }
  return 'fn';
}

interface RawNode {
  id: string;
  shape: FlowNodeShape;
  label: string;
  sublabel?: string;
  line: number;
  endLine?: number;
  width: number;
  height: number;
  funcName: string;
}

interface RawEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  kind?: FlowEdge['kind'];
  fromSide?: 'S' | 'E' | 'W';
  toSide?: 'N' | 'E' | 'W';
}

interface BreakCtx {
  kind: 'loop' | 'switch';
  exitIds: string[];
  continueTargets: string[];
}

interface FunctionSlice {
  name: string;
  startLine: number;
  statements: TSNode[];
}

function unwrapBlock(node: TSNode | null): TSNode[] {
  if (!node) return [];
  if (
    node.type === 'compound_statement' ||
    node.type === 'block' ||
    node.type === 'statement_block' ||
    node.type === 'switch_block' ||
    node.type === 'switch_body'
  ) {
    return node.namedChildren.filter(isMeaningfulStmt);
  }
  return isMeaningfulStmt(node) ? [node] : [];
}

function isMeaningfulStmt(n: TSNode): boolean {
  const t = n.type;
  if (
    t === 'comment' ||
    t === 'line_comment' ||
    t === 'block_comment' ||
    t === 'empty_statement' ||
    t === 'pass_statement' ||
    t === 'preproc_include' ||
    t === 'preproc_def' ||
    t === 'using_declaration' ||
    t === 'import_statement' ||
    t === 'import_from_statement' ||
    t === 'import_declaration' ||
    t === 'package_declaration' ||
    t === 'type_definition' ||
    t === 'struct_specifier' ||
    t === 'class_definition' ||
    t === 'class_declaration' ||
    t === 'function_definition' ||
    t === 'function_declaration' ||
    t === 'method_declaration' ||
    t === 'decorated_definition'
  ) {
    return false;
  }
  return n.text.trim().length > 0;
}

function collectFunctions(root: TSNode, lang: LanguageId): FunctionSlice[] {
  const funcs: FunctionSlice[] = [];
  const topLevelStmts: TSNode[] = [];

  const visit = (node: TSNode, insideTop: boolean) => {
    const t = node.type;
    if (
      t === 'function_definition' ||
      t === 'function_declaration' ||
      t === 'method_declaration' ||
      t === 'constructor_declaration' ||
      t === 'method_definition'
    ) {
      const body = node.childForFieldName('body');
      if (body) {
        funcs.push({
          name: extractFuncName(node),
          startLine: node.startPosition.row + 1,
          statements: unwrapBlock(body),
        });
      }
      return;
    }

    if (t === 'decorated_definition') {
      const def = node.namedChildren.find((c) => c.type === 'function_definition' || c.type === 'class_definition');
      if (def) visit(def, insideTop);
      return;
    }

    if (
      t === 'class_declaration' ||
      t === 'class_definition' ||
      t === 'class_specifier' ||
      t === 'field_declaration_list' ||
      t === 'class_body' ||
      t === 'namespace_definition' ||
      t === 'declaration_list' ||
      t === 'export_statement' ||
      t === 'template_declaration'
    ) {
      for (const ch of node.namedChildren) visit(ch, false);
      return;
    }

    if (lang === 'javascript' && (t === 'lexical_declaration' || t === 'variable_declaration')) {
      const decl = node.namedChildren.find((c) => c.type === 'variable_declarator');
      const val = decl?.childForFieldName('value');
      const nameNode = decl?.childForFieldName('name');
      if (val && (val.type === 'arrow_function' || val.type === 'function_expression') && nameNode) {
        const body = val.childForFieldName('body');
        if (body) {
          funcs.push({
            name: nameNode.text,
            startLine: node.startPosition.row + 1,
            statements: unwrapBlock(body),
          });
          return;
        }
      }
    }

    if (insideTop && isMeaningfulStmt(node)) {
      topLevelStmts.push(node);
    }
  };

  for (const child of root.namedChildren) {
    visit(child, true);
  }

  if (topLevelStmts.length > 0 && (lang === 'python' || lang === 'javascript' || funcs.length === 0)) {
    funcs.push({
      name: 'main',
      startLine: topLevelStmts[0].startPosition.row + 1,
      statements: topLevelStmts,
    });
  }

  const used = new Map<string, number>();
  return funcs.map((f) => {
    const count = used.get(f.name) ?? 0;
    used.set(f.name, count + 1);
    return count === 0 ? f : { ...f, name: `${f.name}_${count + 1}` };
  });
}

function condHeaderText(node: TSNode): string {
  const cond = node.childForFieldName('condition');
  if (cond) return shortText(cond.text.replace(/^\((.*)\)$/, '$1'), 26);
  const firstLine = node.text.split('\n')[0] ?? '';
  return shortText(firstLine.replace(/[:{]\s*$/, ''), 26);
}

function buildFunctionRawCFG(
  slice: FunctionSlice,
  lineToNode: Record<string, string>
): { nodes: RawNode[]; edges: RawEdge[] } {
  const nodes: RawNode[] = [];
  const edges: RawEdge[] = [];
  const edgeSet = new Set<string>();
  const breakStack: BreakCtx[] = [];
  let seq = 1;
  let edgeSeq = 1;

  const addNode = (
    shape: FlowNodeShape,
    label: string,
    line: number,
    endLine?: number,
    tag?: 'cond' | 'io' | 'return',
    sublabel?: string
  ): string => {
    const id = `${slice.name}_n${seq++}`;
    const sz = nodeSize(shape, label);
    nodes.push({ id, shape, label, sublabel, line, endLine, width: sz.width, height: sz.height, funcName: slice.name });
    if (line > 0) {
      if (tag && !lineToNode[`${slice.name}:${line}:${tag}`]) lineToNode[`${slice.name}:${line}:${tag}`] = id;
      if (!lineToNode[`${slice.name}:${line}:any`]) lineToNode[`${slice.name}:${line}:any`] = id;
    }
    return id;
  };

  const addEdge = (
    from: string,
    to: string,
    label?: string,
    kind: FlowEdge['kind'] = 'normal',
    fromSide: RawEdge['fromSide'] = 'S',
    toSide: RawEdge['toSide'] = 'N'
  ) => {
    const key = `${from}->${to}:${label ?? ''}`;
    if (from === to && kind !== 'loop_back') return;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push({ id: `${slice.name}_e${edgeSeq++}`, from, to, label, kind, fromSide, toSide });
  };

  const startId = addNode('start', `START ${slice.name}()`, slice.startLine);
  const endId = addNode('end', `END ${slice.name}()`, slice.startLine);
  const endNode = nodes.pop()!;

  type Exit = { id: string; label?: string; kind?: FlowEdge['kind']; fromSide?: RawEdge['fromSide'] };

  const connectAll = (exits: Exit[], target: string, toSide: RawEdge['toSide'] = 'N') => {
    for (const ex of exits) addEdge(ex.id, target, ex.label, ex.kind, ex.fromSide ?? 'S', toSide);
  };

  const compileIf = (node: TSNode, entries: Exit[]): Exit[] => {
    const condId = addNode('decision', condHeaderText(node), node.startPosition.row + 1, undefined, 'cond');
    connectAll(entries, condId);

    const cons = node.childForFieldName('consequence');
    // T drops straight down (SOUTH vertex), F branches right (EAST vertex) — classic textbook flowchart!
    const trueExits = compileList(unwrapBlock(cons), [{ id: condId, label: 'T', kind: 'true', fromSide: 'S' }]);

    const alt = node.childForFieldName('alternative');
    if (alt) {
      let altExits: Exit[];
      if (alt.type === 'if_statement' || alt.type === 'elif_clause') {
        altExits = compileIf(alt, [{ id: condId, label: 'F', kind: 'false', fromSide: 'E' }]);
      } else if (alt.type === 'else_clause') {
        const body = alt.childForFieldName('body') ?? alt.namedChildren[0] ?? null;
        altExits = compileList(unwrapBlock(body), [{ id: condId, label: 'F', kind: 'false', fromSide: 'E' }]);
      } else {
        altExits = compileList(unwrapBlock(alt), [{ id: condId, label: 'F', kind: 'false', fromSide: 'E' }]);
      }
      return [...trueExits, ...altExits];
    }

    const pyAlts = node.namedChildren.filter((c) => c.type === 'elif_clause' || c.type === 'else_clause');
    if (pyAlts.length > 0) {
      let falseEntries: Exit[] = [{ id: condId, label: 'F', kind: 'false', fromSide: 'E' }];
      const allExits: Exit[] = [...trueExits];
      for (const clause of pyAlts) {
        if (clause.type === 'elif_clause') {
          const eId = addNode('decision', condHeaderText(clause), clause.startPosition.row + 1, undefined, 'cond');
          connectAll(falseEntries, eId);
          const cBody = clause.childForFieldName('consequence');
          allExits.push(...compileList(unwrapBlock(cBody), [{ id: eId, label: 'T', kind: 'true', fromSide: 'S' }]));
          falseEntries = [{ id: eId, label: 'F', kind: 'false', fromSide: 'E' }];
        } else {
          const eBody = clause.childForFieldName('body') ?? clause.namedChildren[0] ?? null;
          allExits.push(...compileList(unwrapBlock(eBody), falseEntries));
          falseEntries = [];
        }
      }
      return [...allExits, ...falseEntries];
    }

    return [...trueExits, { id: condId, label: 'F', kind: 'false', fromSide: 'E' }];
  };

  const compileList = (stmts: TSNode[], incoming: Exit[]): Exit[] => {
    let cur = incoming;
    for (const stmt of stmts) {
      if (cur.length === 0) break;
      if (nodes.length >= MAX_NODES_PER_FUNC) {
        const capId = addNode('process', '… (more statements)', stmt.startPosition.row + 1);
        connectAll(cur, capId);
        return [{ id: capId }];
      }
      cur = compileStmt(stmt, cur);
    }
    return cur;
  };

  const findNearestLoop = (): BreakCtx | undefined => {
    for (let i = breakStack.length - 1; i >= 0; i--) {
      if (breakStack[i].kind === 'loop') return breakStack[i];
    }
    return undefined;
  };

  const compileStmt = (node: TSNode, entries: Exit[]): Exit[] => {
    const t = node.type;
    const line = node.startPosition.row + 1;

    if (t === 'if_statement' || t === 'elif_clause') {
      return compileIf(node, entries);
    }

    if (
      t === 'while_statement' ||
      t === 'for_statement' ||
      t === 'for_in_statement' ||
      t === 'for_range_loop' ||
      t === 'enhanced_for_statement'
    ) {
      const header =
        t === 'for_statement' && node.childForFieldName('condition')
          ? shortText(node.childForFieldName('condition')!.text, 26)
          : condHeaderText(node);
      const condId = addNode('decision', header, line, undefined, 'cond');
      connectAll(entries, condId);

      const ctx: BreakCtx = { kind: 'loop', exitIds: [], continueTargets: [] };
      breakStack.push(ctx);
      const body = node.childForFieldName('body');
      const bodyExits = compileList(unwrapBlock(body), [{ id: condId, label: 'T', kind: 'true', fromSide: 'S' }]);
      breakStack.pop();

      // Loop back-edges enter cleanly at the LEFT (WEST) vertex of the loop diamond!
      for (const ex of bodyExits) addEdge(ex.id, condId, 'loop', 'loop_back', 'W', 'W');
      for (const cid of ctx.continueTargets) addEdge(cid, condId, 'cont', 'loop_back', 'W', 'W');

      return [
        { id: condId, label: 'F', kind: 'false', fromSide: 'E' },
        ...ctx.exitIds.map((id) => ({ id, label: 'break', kind: 'break' as const, fromSide: 'E' as const })),
      ];
    }

    if (t === 'do_statement') {
      const body = node.childForFieldName('body');
      const ctx: BreakCtx = { kind: 'loop', exitIds: [], continueTargets: [] };
      breakStack.push(ctx);
      const bodyExits = compileList(unwrapBlock(body), entries);
      breakStack.pop();
      const condId = addNode('decision', condHeaderText(node), node.endPosition.row + 1, undefined, 'cond');
      connectAll(bodyExits, condId);
      for (const cid of ctx.continueTargets) addEdge(cid, condId, 'cont', 'loop_back', 'W', 'W');
      const firstBody = nodes.find((n) => n.line >= line && n.id !== startId);
      if (firstBody) addEdge(condId, firstBody.id, 'T', 'loop_back', 'W', 'W');
      return [
        { id: condId, label: 'F', kind: 'false', fromSide: 'E' },
        ...ctx.exitIds.map((id) => ({ id, label: 'break', kind: 'break' as const, fromSide: 'E' as const })),
      ];
    }

    if (t === 'try_statement') {
      const body =
        node.childForFieldName('body') ??
        node.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ??
        null;
      const tryId = addNode('process', 'try block', line);
      connectAll(entries, tryId);
      const bodyExits = compileList(unwrapBlock(body), [{ id: tryId, fromSide: 'S' }]);

      const handlers = node.namedChildren.filter((c) => c.type === 'except_clause' || c.type === 'catch_clause');
      const handlerExits: Exit[] = [];
      for (const h of handlers) {
        const hLabel = shortText(h.text.split('\n')[0].replace(/[:{]\s*$/, ''), 24);
        const hId = addNode('decision', hLabel || 'except', h.startPosition.row + 1, undefined, 'cond');
        addEdge(tryId, hId, 'err', 'false', 'E', 'N');
        const hBody =
          h.childForFieldName('body') ??
          h.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ??
          null;
        handlerExits.push(...compileList(unwrapBlock(hBody), [{ id: hId, fromSide: 'S' }]));
      }

      const fin = node.namedChildren.find((c) => c.type === 'finally_clause' || c.type === 'finalizer');
      const merged = [...bodyExits, ...handlerExits];
      if (fin) {
        const fBody =
          fin.childForFieldName('body') ??
          fin.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ??
          null;
        return compileList(unwrapBlock(fBody), merged);
      }
      return merged;
    }

    if (t === 'switch_statement' || t === 'match_statement') {
      const swId = addNode('decision', condHeaderText(node), line, undefined, 'cond');
      connectAll(entries, swId);
      const body = node.childForFieldName('body');
      if (!body) return [{ id: swId, fromSide: 'S' }];

      const ctx: BreakCtx = { kind: 'switch', exitIds: [], continueTargets: [] };
      breakStack.push(ctx);
      const exits: Exit[] = [];
      let hasDefault = false;

      for (const ch of body.namedChildren) {
        if (
          ch.type === 'case_statement' ||
          ch.type === 'switch_block_statement_group' ||
          ch.type === 'case_clause' ||
          ch.type === 'switch_case' ||
          ch.type === 'switch_default'
        ) {
          const valNode = ch.childForFieldName('value');
          const isDef = ch.type === 'switch_default' || (!valNode && /^default\b/.test(ch.text.trim()));
          if (isDef) hasDefault = true;
          const cLbl = isDef ? 'default' : shortText(valNode ? `case ${valNode.text}` : ch.text.split(':')[0], 18);

          // Exclude the case value expression node itself so `case 1:` never becomes a bogus box `"1"`!
          const cStmts = ch.namedChildren.filter((child) => {
            if (valNode && child.id === valNode.id) return false;
            if (child.type === 'switch_label' || child.type === 'case_pattern') return false;
            return isMeaningfulStmt(child);
          });
          exits.push(...compileList(cStmts, [{ id: swId, label: cLbl, fromSide: isDef ? 'E' : 'S' }]));
        }
      }
      breakStack.pop();

      const merged = [
        ...exits,
        ...ctx.exitIds.map((id) => ({ id, fromSide: 'S' as const })),
      ];
      if (!hasDefault) merged.push({ id: swId, label: 'other', kind: 'false', fromSide: 'E' });
      return merged;
    }

    if (t === 'return_statement' || t === 'throw_statement' || t === 'raise_statement') {
      const id = addNode('return', shortText(node.text.replace(/;$/, ''), 28), line, undefined, 'return');
      connectAll(entries, id);
      addEdge(id, endId, undefined, 'normal', 'S', 'N');
      return [];
    }

    if (t === 'break_statement') {
      const id = addNode('process', 'break', line);
      connectAll(entries, id);
      const top = breakStack[breakStack.length - 1];
      if (top) top.exitIds.push(id);
      return [];
    }

    if (t === 'continue_statement') {
      const id = addNode('process', 'continue', line);
      connectAll(entries, id);
      const loop = findNearestLoop();
      if (loop) loop.continueTargets.push(id);
      return [];
    }

    if (t === 'compound_statement' || t === 'block' || t === 'statement_block') {
      return compileList(unwrapBlock(node), entries);
    }

    const txt = shortText(node.text.replace(/;$/, ''), 28);
    const isIO = isIOText(node.text);
    const id = addNode(isIO ? 'io' : 'process', txt, line, node.endPosition.row + 1, isIO ? 'io' : undefined);
    connectAll(entries, id);
    return [{ id, fromSide: 'S' }];
  };

  const finalExits = compileList(slice.statements, [{ id: startId, fromSide: 'S' }]);
  nodes.push(endNode);
  connectAll(finalExits, endId, 'N');

  return { nodes, edges };
}

function buildRoundedOrthogonalPath(pts: { x: number; y: number }[], radius = 7): string {
  if (pts.length < 2) return '';
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    if (r < 1) {
      d += ` L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      continue;
    }
    const p1x = curr.x - (dx1 / len1) * r;
    const p1y = curr.y - (dy1 / len1) * r;
    const p2x = curr.x + (dx2 / len2) * r;
    const p2y = curr.y + (dy2 / len2) * r;
    d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function sectionToSvgPath(
  edge: ElkExtendedEdge,
  kind?: FlowEdge['kind'],
  reversed = false
): { path: string; labelX: number; labelY: number } {
  const sec = edge.sections?.[0];
  if (!sec) return { path: '', labelX: 0, labelY: 0 };
  const rawPts = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint];
  if (rawPts.length < 2) return { path: '', labelX: 0, labelY: 0 };
  const pts = reversed ? [...rawPts].reverse() : rawPts;

  const path = buildRoundedOrthogonalPath(pts, 7);

  // Place T/F/loop badges cleanly right beside the start leg so branch ownership is unmistakable!
  const a = pts[0];
  const b = pts[1];
  let labelX = (a.x + b.x) / 2;
  let labelY = (a.y + b.y) / 2 - 4;
  if (Math.abs(a.x - b.x) < 2) {
    labelX = a.x + (kind === 'loop_back' ? -18 : 12);
    labelY = a.y + Math.min(18, Math.abs(b.y - a.y) * 0.5);
  } else {
    labelX = a.x + Math.sign(b.x - a.x) * Math.min(22, Math.abs(b.x - a.x) * 0.5);
    labelY = a.y - 6;
  }

  return { path, labelX, labelY };
}

function makeFixedPorts(n: RawNode): ElkPort[] {
  const cx = n.width / 2;
  const cy = n.height / 2;
  // Exact geometric vertices for diamonds & exact edge midpoints for boxes/pills/parallelograms!
  return [
    { id: `${n.id}_N`, x: cx, y: 0, layoutOptions: { 'elk.port.side': 'NORTH' } },
    { id: `${n.id}_S`, x: cx, y: n.height, layoutOptions: { 'elk.port.side': 'SOUTH' } },
    { id: `${n.id}_E`, x: n.width, y: cy, layoutOptions: { 'elk.port.side': 'EAST' } },
    { id: `${n.id}_W`, x: 0, y: cy, layoutOptions: { 'elk.port.side': 'WEST' } },
  ];
}

async function layoutWithELK(funcName: string, nodes: RawNode[], edges: RawEdge[]): Promise<FlowGraph> {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edgeMap = new Map(edges.map((e) => [e.id, e]));

  // Feed ELK a pure top-to-bottom DAG by temporarily flipping `loop_back` edges
  // (then reversing the routed SVG points right back). This GUARANTEES loop-body
  // statements NEVER float above START or their loop header!
  const reversedEdgeIds = new Set<string>();
  const elkEdges = edges.map((e) => {
    if (e.kind === 'loop_back') {
      reversedEdgeIds.add(e.id);
      return {
        id: e.id,
        sources: [`${e.to}_${e.toSide ?? 'W'}`],
        targets: [`${e.from}_${e.fromSide ?? 'W'}`],
      };
    }
    return {
      id: e.id,
      sources: [`${e.from}_${e.fromSide ?? 'S'}`],
      targets: [`${e.to}_${e.toSide ?? 'N'}`],
    };
  });

  const elkGraph: ElkNode = {
    id: funcName,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST',
      'elk.layered.spacing.nodeNodeBetweenLayers': '42',
      'elk.spacing.nodeNode': '36',
      'elk.spacing.edgeNode': '22',
      'elk.spacing.edgeEdge': '14',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
      'elk.layered.nodePlacement.favorStraightEdges': 'true',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.thoroughness': '10',
      'elk.padding': '[top=28,left=40,bottom=28,right=40]',
    },
    children: nodes.map((n) => ({
      id: n.id,
      width: n.width,
      height: n.height,
      layoutOptions: {
        'elk.portConstraints': 'FIXED_POS',
        ...(n.shape === 'start' ? { 'elk.layered.layering.layerConstraint': 'FIRST' } : {}),
        ...(n.shape === 'end' ? { 'elk.layered.layering.layerConstraint': 'LAST' } : {}),
      },
      ports: makeFixedPorts(n),
    })),
    edges: elkEdges,
  };

  const laid = await elk.layout(elkGraph);

  const placedNodes: FlowNode[] = (laid.children ?? []).map((c) => {
    const orig = nodeMap.get(c.id)!;
    return {
      id: orig.id,
      shape: orig.shape,
      label: orig.label,
      sublabel: orig.sublabel,
      line: orig.line,
      endLine: orig.endLine,
      x: c.x ?? 0,
      y: c.y ?? 0,
      width: orig.width,
      height: orig.height,
      funcName,
    };
  });

  const placedEdges: FlowEdge[] = (laid.edges ?? []).map((le) => {
    const orig = edgeMap.get(le.id)!;
    const geom = sectionToSvgPath(le as ElkExtendedEdge, orig.kind, reversedEdgeIds.has(orig.id));
    return {
      id: orig.id,
      from: orig.from,
      to: orig.to,
      label: orig.label,
      path: geom.path,
      labelX: geom.labelX,
      labelY: geom.labelY,
      kind: orig.kind,
    };
  });

  return {
    funcName,
    nodes: placedNodes,
    edges: placedEdges,
    width: Math.max(320, Math.ceil(laid.width ?? 360)),
    height: Math.max(200, Math.ceil(laid.height ?? 240)),
  };
}

/**
 * 100% offline, zero-API-key multi-language flowchart generator:
 * Tree-sitter WASM (CST/AST) -> Basic-Block CFG -> ELK.js Sugiyama ORTHOGONAL layout
 * with exact FIXED_POS diamond vertex ports, balanced straight-spine alignment,
 * and rounded 90-degree orthogonal edge routing.
 */
export async function buildTreeSitterCFGs(
  code: string,
  language: LanguageId
): Promise<{ flowgraphs: Record<string, FlowGraph>; lineToNode: Record<string, string> }> {
  const grammar = await loadGrammar(language);
  const parser = new Parser();
  try {
    parser.setLanguage(grammar);
    const tree = parser.parse(code);
    const slices = collectFunctions(tree.rootNode, language);
    const lineToNode: Record<string, string> = {};
    const flowgraphs: Record<string, FlowGraph> = {};

    for (const slice of slices) {
      const { nodes, edges } = buildFunctionRawCFG(slice, lineToNode);
      flowgraphs[slice.name] = await layoutWithELK(slice.name, nodes, edges);
    }

    tree.delete();
    return { flowgraphs, lineToNode };
  } finally {
    parser.delete();
  }
}
