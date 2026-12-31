import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode } from 'elkjs';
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

function shortText(raw: string, maxLen = 30): string {
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  return oneLine.length <= maxLen ? oneLine : `${oneLine.slice(0, maxLen - 1)}…`;
}

function nodeSize(shape: FlowNodeShape, label: string): { width: number; height: number } {
  const textW = Math.max(76, Math.min(248, label.length * 7.2 + 34));
  if (shape === 'start' || shape === 'end') return { width: Math.max(108, textW - 10), height: 34 };
  if (shape === 'decision') return { width: Math.max(146, textW + 46), height: 60 };
  if (shape === 'io') return { width: Math.max(132, textW + 24), height: 40 };
  return { width: Math.max(122, textW), height: 38 };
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
}

interface LoopCtx {
  condId: string;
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
    node.type === 'case_statement'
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

    // Recurse into namespaces, classes, C++ linkage specs, Java class bodies, JS exports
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

    // JS const foo = () => { ... }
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

  // Python / JS scripts often have top-level execution code
  if (topLevelStmts.length > 0 && (lang === 'python' || lang === 'javascript' || funcs.length === 0)) {
    funcs.push({
      name: 'main',
      startLine: topLevelStmts[0].startPosition.row + 1,
      statements: topLevelStmts,
    });
  }

  // Avoid duplicate function names (e.g. overloaded Java/C++ methods)
  const used = new Map<string, number>();
  return funcs.map((f) => {
    const count = used.get(f.name) ?? 0;
    used.set(f.name, count + 1);
    return count === 0 ? f : { ...f, name: `${f.name}_${count + 1}` };
  });
}

function condHeaderText(node: TSNode): string {
  const cond = node.childForFieldName('condition');
  if (cond) return shortText(cond.text.replace(/^\((.*)\)$/, '$1'), 28);
  const firstLine = node.text.split('\n')[0] ?? '';
  return shortText(firstLine.replace(/[:{]\s*$/, ''), 28);
}

function buildFunctionRawCFG(
  slice: FunctionSlice,
  lineToNode: Record<string, string>
): { nodes: RawNode[]; edges: RawEdge[] } {
  const nodes: RawNode[] = [];
  const edges: RawEdge[] = [];
  const edgeSet = new Set<string>();
  const loopStack: LoopCtx[] = [];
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

  const addEdge = (from: string, to: string, label?: string, kind: FlowEdge['kind'] = 'normal') => {
    const key = `${from}->${to}:${label ?? ''}`;
    if (from === to && kind !== 'loop_back') return;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push({ id: `${slice.name}_e${edgeSeq++}`, from, to, label, kind });
  };

  const startId = addNode('start', `START ${slice.name}()`, slice.startLine);
  const endId = addNode('end', `END ${slice.name}()`, slice.startLine);
  // Pop END out so it appears near the end in layout order
  const endNode = nodes.pop()!;

  const connectAll = (exits: { id: string; label?: string; kind?: FlowEdge['kind'] }[], target: string) => {
    for (const ex of exits) addEdge(ex.id, target, ex.label, ex.kind);
  };

  type Exit = { id: string; label?: string; kind?: FlowEdge['kind'] };

  const compileIf = (node: TSNode, entries: Exit[]): Exit[] => {
    const condId = addNode('decision', condHeaderText(node), node.startPosition.row + 1, undefined, 'cond');
    connectAll(entries, condId);

    const cons = node.childForFieldName('consequence');
    const trueExits = compileList(unwrapBlock(cons), [{ id: condId, label: 'T', kind: 'true' }]);

    const alt = node.childForFieldName('alternative');
    if (alt) {
      let altExits: Exit[];
      if (alt.type === 'if_statement') {
        altExits = compileIf(alt, [{ id: condId, label: 'F', kind: 'false' }]);
      } else if (alt.type === 'elif_clause') {
        altExits = compileIf(alt, [{ id: condId, label: 'F', kind: 'false' }]);
      } else if (alt.type === 'else_clause') {
        const body = alt.childForFieldName('body') ?? alt.namedChildren[0] ?? null;
        altExits = compileList(unwrapBlock(body), [{ id: condId, label: 'F', kind: 'false' }]);
      } else {
        altExits = compileList(unwrapBlock(alt), [{ id: condId, label: 'F', kind: 'false' }]);
      }
      return [...trueExits, ...altExits];
    }

    // Python elif_clause / else_clause can be direct namedChildren of if_statement
    const pyAlts = node.namedChildren.filter((c) => c.type === 'elif_clause' || c.type === 'else_clause');
    if (pyAlts.length > 0) {
      let falseEntries: Exit[] = [{ id: condId, label: 'F', kind: 'false' }];
      const allExits: Exit[] = [...trueExits];
      for (const clause of pyAlts) {
        if (clause.type === 'elif_clause') {
          const eId = addNode('decision', condHeaderText(clause), clause.startPosition.row + 1, undefined, 'cond');
          connectAll(falseEntries, eId);
          const cBody = clause.childForFieldName('consequence');
          allExits.push(...compileList(unwrapBlock(cBody), [{ id: eId, label: 'T', kind: 'true' }]));
          falseEntries = [{ id: eId, label: 'F', kind: 'false' }];
        } else {
          const eBody = clause.childForFieldName('body') ?? clause.namedChildren[0] ?? null;
          allExits.push(...compileList(unwrapBlock(eBody), falseEntries));
          falseEntries = [];
        }
      }
      return [...allExits, ...falseEntries];
    }

    return [...trueExits, { id: condId, label: 'F', kind: 'false' }];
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

  const compileStmt = (node: TSNode, entries: Exit[]): Exit[] => {
    const t = node.type;
    const line = node.startPosition.row + 1;

    if (t === 'if_statement' || t === 'elif_clause') {
      return compileIf(node, entries);
    }

    if (t === 'while_statement' || t === 'for_statement' || t === 'for_in_statement' || t === 'enhanced_for_statement') {
      const header =
        t === 'for_statement' && node.childForFieldName('condition')
          ? shortText(node.childForFieldName('condition')!.text, 28)
          : condHeaderText(node);
      const condId = addNode('decision', header, line, undefined, 'cond');
      connectAll(entries, condId);

      const ctx: LoopCtx = { condId, exitIds: [], continueTargets: [] };
      loopStack.push(ctx);
      const body = node.childForFieldName('body');
      const bodyExits = compileList(unwrapBlock(body), [{ id: condId, label: 'T', kind: 'true' }]);
      loopStack.pop();

      for (const ex of bodyExits) addEdge(ex.id, condId, 'loop', 'loop_back');
      for (const cid of ctx.continueTargets) addEdge(cid, condId, 'cont', 'loop_back');

      return [{ id: condId, label: 'F', kind: 'false' }, ...ctx.exitIds.map((id) => ({ id, label: 'break', kind: 'break' as const }))];
    }

    if (t === 'do_statement') {
      const body = node.childForFieldName('body');
      const ctx: LoopCtx = { condId: '', exitIds: [], continueTargets: [] };
      loopStack.push(ctx);
      const bodyExits = compileList(unwrapBlock(body), entries);
      loopStack.pop();
      const condId = addNode('decision', condHeaderText(node), node.endPosition.row + 1, undefined, 'cond');
      connectAll(bodyExits, condId);
      for (const cid of ctx.continueTargets) addEdge(cid, condId, 'cont', 'loop_back');
      const firstBody = nodes.find((n) => n.line >= line && n.id !== startId);
      if (firstBody) addEdge(condId, firstBody.id, 'T', 'loop_back');
      return [{ id: condId, label: 'F', kind: 'false' }, ...ctx.exitIds.map((id) => ({ id, label: 'break', kind: 'break' as const }))];
    }

    if (t === 'try_statement') {
      const body = node.childForFieldName('body') ?? node.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ?? null;
      const tryId = addNode('process', 'try block', line);
      connectAll(entries, tryId);
      const bodyExits = compileList(unwrapBlock(body), [{ id: tryId }]);

      const handlers = node.namedChildren.filter(
        (c) => c.type === 'except_clause' || c.type === 'catch_clause'
      );
      const handlerExits: Exit[] = [];
      for (const h of handlers) {
        const hLabel = shortText(h.text.split('\n')[0].replace(/[:{]\s*$/, ''), 26);
        const hId = addNode('decision', hLabel || 'except', h.startPosition.row + 1, undefined, 'cond');
        addEdge(tryId, hId, 'err', 'false');
        const hBody = h.childForFieldName('body') ?? h.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ?? null;
        handlerExits.push(...compileList(unwrapBlock(hBody), [{ id: hId }]));
      }

      const fin = node.namedChildren.find((c) => c.type === 'finally_clause' || c.type === 'finalizer');
      const merged = [...bodyExits, ...handlerExits];
      if (fin) {
        const fBody = fin.childForFieldName('body') ?? fin.namedChildren.find((c) => c.type === 'block' || c.type === 'statement_block') ?? null;
        return compileList(unwrapBlock(fBody), merged);
      }
      return merged;
    }

    if (t === 'switch_statement' || t === 'match_statement') {
      const swId = addNode('decision', condHeaderText(node), line, undefined, 'cond');
      connectAll(entries, swId);
      const body = node.childForFieldName('body');
      if (!body) return [{ id: swId }];
      const exits: Exit[] = [];
      for (const ch of body.namedChildren) {
        if (ch.type === 'case_statement' || ch.type === 'switch_block_statement_group' || ch.type === 'case_clause') {
          const cLbl = shortText(ch.text.split(':')[0], 18);
          const cStmts = ch.namedChildren.filter(isMeaningfulStmt);
          exits.push(...compileList(cStmts, [{ id: swId, label: cLbl }]));
        }
      }
      return exits.length > 0 ? exits : [{ id: swId }];
    }

    if (t === 'return_statement') {
      const id = addNode('return', shortText(node.text.replace(/;$/, ''), 30), line, undefined, 'return');
      connectAll(entries, id);
      addEdge(id, endId);
      return [];
    }

    if (t === 'break_statement') {
      const id = addNode('process', 'break', line);
      connectAll(entries, id);
      const loop = loopStack[loopStack.length - 1];
      if (loop) loop.exitIds.push(id);
      return [];
    }

    if (t === 'continue_statement') {
      const id = addNode('process', 'continue', line);
      connectAll(entries, id);
      const loop = loopStack[loopStack.length - 1];
      if (loop) loop.continueTargets.push(id);
      return [];
    }

    if (t === 'compound_statement' || t === 'block' || t === 'statement_block') {
      return compileList(unwrapBlock(node), entries);
    }

    const txt = shortText(node.text.replace(/;$/, ''), 30);
    const isIO = isIOText(node.text);
    const id = addNode(isIO ? 'io' : 'process', txt, line, node.endPosition.row + 1, isIO ? 'io' : undefined);
    connectAll(entries, id);
    return [{ id }];
  };

  const finalExits = compileList(slice.statements, [{ id: startId }]);
  nodes.push(endNode);
  connectAll(finalExits, endId);

  return { nodes, edges };
}

function sectionToSvgPath(edge: ElkExtendedEdge): { path: string; labelX: number; labelY: number } {
  const sec = edge.sections?.[0];
  if (!sec) return { path: '', labelX: 0, labelY: 0 };
  const pts = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint];
  if (pts.length < 2) return { path: '', labelX: 0, labelY: 0 };

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}`;
  }

  // Pick a clean midpoint along the middle segment for T/F/loop badges
  const midIdx = Math.floor((pts.length - 1) / 2);
  const a = pts[midIdx];
  const b = pts[Math.min(pts.length - 1, midIdx + 1)];
  return {
    path: d,
    labelX: (a.x + b.x) / 2,
    labelY: (a.y + b.y) / 2 - 4,
  };
}

async function layoutWithELK(funcName: string, nodes: RawNode[], edges: RawEdge[]): Promise<FlowGraph> {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edgeMap = new Map(edges.map((e) => [e.id, e]));

  const elkGraph: ElkNode = {
    id: funcName,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '38',
      'elk.spacing.nodeNode': '28',
      'elk.spacing.edgeNode': '18',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.padding': '[top=26,left=30,bottom=26,right=30]',
    },
    children: nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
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
    const geom = sectionToSvgPath(le as ElkExtendedEdge);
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
 * Tree-sitter WASM (CST/AST) -> Basic-Block CFG -> ELK.js Sugiyama ORTHOGONAL layout.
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
