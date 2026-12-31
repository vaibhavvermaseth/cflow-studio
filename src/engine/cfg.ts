import { FlowEdge, FlowGraph, FlowNode, FlowNodeShape } from '../types';
import { LanguageId } from '../types';
import { exprToString, FunctionDef, ProgramNode, StmtNode } from './parser';

export interface CFGBuildResult {
  flowgraphs: Record<string, FlowGraph>;
  /** Map from `${funcName}:${line}:${kind}` to FlowNode id for live runtime sync */
  lineToNode: Record<string, string>;
}

const CHAR_W = 7.4;
const V_GAP = 24;
const H_GAP = 36;
const MAX_LABEL = 30;

function truncate(text: string, max = MAX_LABEL): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Formats AST node text to match the user's selected language so Python/JS/Java/C++
 * flowcharts read naturally instead of exposing C internals like `printf` or `int`.
 */
function localizeLabel(text: string, language: LanguageId, shape: FlowNodeShape): string {
  let out = text.trim();
  if (language === 'python') {
    out = out
      .replace(/^int\s+/, '')
      .replace(/\bprintf\s*\((.+)\)/, (_, args) => `print(${cleanPrintfArgs(args)})`)
      .replace(/&&/g, ' and ')
      .replace(/\|\|/g, ' or ')
      .replace(/\s*\+=\s*1\b/, ' step +1');
  } else if (language === 'javascript') {
    out = out
      .replace(/^int\s+/, 'let ')
      .replace(/\bprintf\s*\((.+)\)/, (_, args) => `console.log(${cleanPrintfArgs(args)})`);
  } else if (language === 'java') {
    out = out.replace(/\bprintf\s*\((.+)\)/, (_, args) => `print(${cleanPrintfArgs(args)})`);
  } else if (language === 'cpp') {
    out = out.replace(/\bprintf\s*\((.+)\)/, (_, args) => `cout << ${cleanPrintfArgs(args)}`);
  }
  if (shape === 'decision') return truncate(out, 24);
  return truncate(out, 32);
}

function cleanPrintfArgs(rawArgs: string): string {
  const m = rawArgs.match(/^"(?:\\.|[^"\\])*"\s*(?:,\s*(.*))?$/);
  if (m) return m[1] ? m[1].trim() : rawArgs;
  return rawArgs;
}

function measureNode(shape: FlowNodeShape, label: string): { w: number; h: number } {
  const textW = Math.max(label.length * CHAR_W, 60);
  if (shape === 'start' || shape === 'end') {
    return { w: Math.min(Math.max(textW + 44, 134), 224), h: 36 };
  }
  if (shape === 'decision') {
    return { w: Math.min(Math.max(textW + 64, 152), 240), h: 58 };
  }
  if (shape === 'io') {
    return { w: Math.min(Math.max(textW + 46, 156), 255), h: 38 };
  }
  return { w: Math.min(Math.max(textW + 38, 156), 255), h: 38 };
}

interface Box {
  nodes: FlowNode[];
  edges: FlowEdge[];
  width: number;
  height: number;
  entryId: string;
  entryX: number;
  exitId: string;
  exitX: number;
  exitY: number;
  openExits: { id: string; x: number; y: number; kind?: FlowEdge['kind']; label?: string }[];
}

function shiftBox(box: Box, dx: number, dy: number): void {
  for (const n of box.nodes) { n.x += dx; n.y += dy; }
  for (const e of box.edges) {
    e.labelX += dx;
    e.labelY += dy;
    e.path = shiftSvgPath(e.path, dx, dy);
  }
  box.entryX += dx;
  box.exitX += dx;
  box.exitY += dy;
  for (const ex of box.openExits) { ex.x += dx; ex.y += dy; }
}

function shiftSvgPath(path: string, dx: number, dy: number): string {
  return path.replace(/([ML])\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_, cmd, xs, ys) => {
    return `${cmd} ${(parseFloat(xs) + dx).toFixed(1)} ${(parseFloat(ys) + dy).toFixed(1)}`;
  });
}

function orthoPath(points: [number, number][]): string {
  return points.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}

function nodeById(nodes: FlowNode[], id: string): FlowNode | undefined {
  return nodes.find((n) => n.id === id);
}

function buildFunctionCFG(
  fn: FunctionDef,
  lineToNode: Record<string, string>,
  language: LanguageId
): FlowGraph {
  let seq = 0;
  let edgeSeq = 0;
  const nodesAll: FlowNode[] = [];
  const edgesAll: FlowEdge[] = [];

  const registerNode = (
    shape: FlowNodeShape,
    rawLabel: string,
    line: number,
    tag?: string,
    sublabel?: string
  ): FlowNode => {
    const id = `${fn.name}_n${++seq}`;
    const label = localizeLabel(rawLabel, language, shape);
    const { w, h } = measureNode(shape, label);
    const node: FlowNode = { id, shape, label, sublabel, line, x: 0, y: 0, width: w, height: h, funcName: fn.name };
    if (tag && !lineToNode[`${fn.name}:${line}:${tag}`]) lineToNode[`${fn.name}:${line}:${tag}`] = id;
    if (!lineToNode[`${fn.name}:${line}:any`]) lineToNode[`${fn.name}:${line}:any`] = id;
    return node;
  };

  const makeEdge = (
    from: string,
    to: string,
    points: [number, number][],
    label?: string,
    kind: FlowEdge['kind'] = 'normal',
    labelPos?: [number, number]
  ): FlowEdge => {
    const mid = points[Math.floor(points.length / 2)] ?? [0, 0];
    const [lx, ly] = labelPos ?? [mid[0], mid[1] - 6];
    return { id: `${fn.name}_e${++edgeSeq}`, from, to, label, path: orthoPath(points), labelX: lx, labelY: ly, kind };
  };

  const singleNodeBox = (node: FlowNode): Box => {
    node.x = 0;
    node.y = 0;
    return {
      nodes: [node],
      edges: [],
      width: node.width,
      height: node.height,
      entryId: node.id,
      entryX: node.width / 2,
      exitId: node.id,
      exitX: node.width / 2,
      exitY: node.height,
      openExits: [{ id: node.id, x: node.width / 2, y: node.height }],
    };
  };

  const isIO = (s: string) => /\b(printf|scanf|puts|putchar|getchar)\s*\(/.test(s);
  const isCall = (s: string) => /[A-Za-z_]\w*\s*\(/.test(s) && !isIO(s);

  // Strip synthetic trailing `return 0;` added by non-C adapters (Python, JS, Java, etc.)
  const isSyntheticMainReturn = (stmt: StmtNode): boolean => {
    if (fn.name !== 'main' || stmt.kind !== 'Return') return false;
    if (language === 'python' || language === 'javascript' || language === 'java') {
      return !stmt.value || (stmt.value.kind === 'Number' && stmt.value.value === 0);
    }
    return false;
  };

  const stackVertical = (boxes: Box[]): Box => {
    if (boxes.length === 0) return singleNodeBox(registerNode('process', 'nop', fn.line));
    if (boxes.length === 1) return boxes[0];

    const centerAxis = Math.max(...boxes.map((b) => Math.max(b.entryX, b.width - b.entryX)));
    const totalNodes: FlowNode[] = [];
    const totalEdges: FlowEdge[] = [];
    let maxRight = 0;
    let curY = 0;

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const dx = centerAxis - b.entryX;
      shiftBox(b, dx, curY);
      totalNodes.push(...b.nodes);
      totalEdges.push(...b.edges);
      const right = Math.max(...b.nodes.map((n) => n.x + n.width), b.width + dx);
      if (right > maxRight) maxRight = right;

      if (i > 0) {
        const prev = boxes[i - 1];
        for (const ex of prev.openExits) {
          if (Math.abs(ex.x - b.entryX) < 2) {
            totalEdges.push(makeEdge(ex.id, b.entryId, [[ex.x, ex.y], [b.entryX, curY]], ex.label, ex.kind ?? 'normal', [ex.x + 16, (ex.y + curY) / 2]));
          } else {
            const midY = curY - V_GAP / 2;
            totalEdges.push(makeEdge(ex.id, b.entryId, [[ex.x, ex.y], [ex.x, midY], [b.entryX, midY], [b.entryX, curY]], ex.label, ex.kind ?? 'normal', [(ex.x + b.entryX) / 2, midY - 6]));
          }
        }
      }
      curY += b.height + V_GAP;
    }

    const last = boxes[boxes.length - 1];
    return {
      nodes: totalNodes,
      edges: totalEdges,
      width: maxRight,
      height: curY - V_GAP,
      entryId: boxes[0].entryId,
      entryX: boxes[0].entryX,
      exitId: last.exitId,
      exitX: last.exitX,
      exitY: last.exitY,
      openExits: last.openExits,
    };
  };

  const buildStmt = (stmt: StmtNode): Box => {
    switch (stmt.kind) {
      case 'Empty':
        return singleNodeBox(registerNode('process', 'nop', stmt.line));
      case 'Block': {
        const filtered = stmt.statements.filter(
          (s) => s.kind !== 'Empty' && !isSyntheticMainReturn(s)
        );
        const parts = filtered.map(buildStmt);
        if (parts.length === 0) return singleNodeBox(registerNode('process', '{ }', stmt.line));
        return stackVertical(parts);
      }
      case 'VarDecl':
        return singleNodeBox(registerNode('process', exprToString(stmt), stmt.line, 'decl'));
      case 'ExprStmt': {
        const text = exprToString(stmt.expr);
        const shape: FlowNodeShape = isIO(text) ? 'io' : isCall(text) ? 'call' : 'process';
        const tag = isIO(text) ? 'io' : isCall(text) ? 'call' : 'assign';
        return singleNodeBox(registerNode(shape, text, stmt.line, tag));
      }
      case 'Return': {
        const text = stmt.value ? `return ${exprToString(stmt.value)}` : 'return';
        const box = singleNodeBox(registerNode('return', text, stmt.line, 'return'));
        box.openExits = [];
        return box;
      }
      case 'Break':
        return singleNodeBox(registerNode('process', 'break', stmt.line, 'assign'));
      case 'Continue':
        return singleNodeBox(registerNode('process', 'continue', stmt.line, 'assign'));
      case 'If': {
        const condNode = registerNode('decision', `${exprToString(stmt.cond)} ?`, stmt.line, 'cond');
        const thenBox = buildStmt(stmt.thenBranch);
        const elseBox = stmt.elseBranch ? buildStmt(stmt.elseBranch) : null;

        if (!elseBox) {
          const rightBypassX = Math.max(condNode.width, thenBox.width) / 2 + H_GAP + 28;
          const totalW = Math.max(condNode.width, thenBox.width) + H_GAP + 56;
          const axisX = Math.max(condNode.width, thenBox.width) / 2;
          condNode.x = axisX - condNode.width / 2;
          condNode.y = 0;
          const bodyY = condNode.height + V_GAP;
          shiftBox(thenBox, axisX - thenBox.entryX, bodyY);
          const mergeY = bodyY + thenBox.height + V_GAP;
          const edges: FlowEdge[] = [...thenBox.edges];
          edges.push(makeEdge(condNode.id, thenBox.entryId, [[axisX, condNode.height], [thenBox.entryX, bodyY]], 'T', 'true', [axisX - 14, condNode.height + V_GAP / 2]));
          const bypassEnd = registerNode('process', 'merge', stmt.line);
          bypassEnd.width = 14; bypassEnd.height = 14; bypassEnd.x = axisX - 7; bypassEnd.y = mergeY; bypassEnd.sublabel = '__merge__';
          edges.push(makeEdge(condNode.id, bypassEnd.id, [[condNode.x + condNode.width, condNode.height / 2], [rightBypassX, condNode.height / 2], [rightBypassX, mergeY + 7], [bypassEnd.x + bypassEnd.width, mergeY + 7]], 'F', 'false', [condNode.x + condNode.width + 16, condNode.height / 2 - 8]));
          for (const ex of thenBox.openExits) edges.push(makeEdge(ex.id, bypassEnd.id, [[ex.x, ex.y], [axisX, mergeY]], ex.label, ex.kind ?? 'normal'));
          return { nodes: [condNode, ...thenBox.nodes, bypassEnd], edges, width: totalW, height: mergeY + 14, entryId: condNode.id, entryX: axisX, exitId: bypassEnd.id, exitX: axisX, exitY: mergeY + 14, openExits: [{ id: bypassEnd.id, x: axisX, y: mergeY + 14 }] };
        }

        const totalW = Math.max(thenBox.width + H_GAP + elseBox.width, condNode.width + 40);
        const axisX = totalW / 2;
        condNode.x = axisX - condNode.width / 2; condNode.y = 0;
        const branchY = condNode.height + V_GAP;
        shiftBox(thenBox, Math.max(0, axisX - H_GAP / 2 - thenBox.width), branchY);
        shiftBox(elseBox, axisX + H_GAP / 2, branchY);
        const mergeY = branchY + Math.max(thenBox.height, elseBox.height) + V_GAP;
        const mergeNode = registerNode('process', 'merge', stmt.line);
        mergeNode.width = 14; mergeNode.height = 14; mergeNode.x = axisX - 7; mergeNode.y = mergeY; mergeNode.sublabel = '__merge__';
        const edges: FlowEdge[] = [...thenBox.edges, ...elseBox.edges];
        edges.push(makeEdge(condNode.id, thenBox.entryId, [[condNode.x, condNode.height / 2], [thenBox.entryX, condNode.height / 2], [thenBox.entryX, branchY]], 'T', 'true', [(condNode.x + thenBox.entryX) / 2, condNode.height / 2 - 8]));
        edges.push(makeEdge(condNode.id, elseBox.entryId, [[condNode.x + condNode.width, condNode.height / 2], [elseBox.entryX, condNode.height / 2], [elseBox.entryX, branchY]], 'F', 'false', [(condNode.x + condNode.width + elseBox.entryX) / 2, condNode.height / 2 - 8]));
        for (const ex of thenBox.openExits) edges.push(makeEdge(ex.id, mergeNode.id, [[ex.x, ex.y], [ex.x, mergeY + 7], [mergeNode.x, mergeY + 7]]));
        for (const ex of elseBox.openExits) edges.push(makeEdge(ex.id, mergeNode.id, [[ex.x, ex.y], [ex.x, mergeY + 7], [mergeNode.x + mergeNode.width, mergeY + 7]]));
        return { nodes: [condNode, ...thenBox.nodes, ...elseBox.nodes, mergeNode], edges, width: totalW, height: mergeY + 14, entryId: condNode.id, entryX: axisX, exitId: mergeNode.id, exitX: axisX, exitY: mergeY + 14, openExits: [{ id: mergeNode.id, x: axisX, y: mergeY + 14 }] };
      }
      case 'For':
      case 'While': {
        const isFor = stmt.kind === 'For';
        const initNode = isFor && stmt.init ? registerNode('process', exprToString(stmt.init), stmt.line, 'decl') : null;
        const condText = isFor ? (stmt.cond ? `${exprToString(stmt.cond)} ?` : 'true ?') : `${exprToString(stmt.cond)} ?`;
        const condNode = registerNode('decision', condText, stmt.line, 'cond');
        const bodyBox = buildStmt(stmt.body);
        const updateNode = isFor && stmt.update ? registerNode('process', exprToString(stmt.update), stmt.line, 'update') : null;
        const loopBody = stackVertical(updateNode ? [bodyBox, singleNodeBox(updateNode)] : [bodyBox]);

        const padLeft = 42; const padRight = 46;
        const coreW = Math.max(initNode?.width ?? 0, condNode.width, loopBody.width);
        const axisX = padLeft + coreW / 2;
        const totalW = padLeft + coreW + padRight;
        const nodes: FlowNode[] = [];
        const edges: FlowEdge[] = [];
        let curY = 0;
        let entryId = condNode.id;

        if (initNode) {
          initNode.x = axisX - initNode.width / 2; initNode.y = curY;
          nodes.push(initNode); entryId = initNode.id;
          curY += initNode.height + V_GAP - 6;
          edges.push(makeEdge(initNode.id, condNode.id, [[axisX, initNode.y + initNode.height], [axisX, curY]]));
        }
        condNode.x = axisX - condNode.width / 2; condNode.y = curY;
        nodes.push(condNode);
        const bodyY = curY + condNode.height + V_GAP;
        shiftBox(loopBody, axisX - loopBody.entryX, bodyY);
        nodes.push(...loopBody.nodes); edges.push(...loopBody.edges);
        edges.push(makeEdge(condNode.id, loopBody.entryId, [[axisX, condNode.y + condNode.height], [loopBody.entryX, bodyY]], 'T', 'true', [axisX + 14, condNode.y + condNode.height + V_GAP / 2]));
        const backX = 16; const bottomY = bodyY + loopBody.height + 16;
        for (const ex of loopBody.openExits) {
          edges.push(makeEdge(ex.id, condNode.id, [[ex.x, ex.y], [ex.x, bottomY], [backX, bottomY], [backX, condNode.y + condNode.height / 2], [condNode.x, condNode.y + condNode.height / 2]], 'repeat', 'loop_back', [backX + 26, (condNode.y + bottomY) / 2]));
        }
        const exitY = bottomY + 22;
        const exitNode = registerNode('process', 'exit loop', stmt.line);
        exitNode.width = 14; exitNode.height = 14; exitNode.x = axisX - 7; exitNode.y = exitY; exitNode.sublabel = '__merge__';
        nodes.push(exitNode);
        const rightX = totalW - 16;
        edges.push(makeEdge(condNode.id, exitNode.id, [[condNode.x + condNode.width, condNode.y + condNode.height / 2], [rightX, condNode.y + condNode.height / 2], [rightX, exitY + 7], [exitNode.x + exitNode.width, exitY + 7]], 'F', 'false', [condNode.x + condNode.width + 18, condNode.y + condNode.height / 2 - 8]));
        return { nodes, edges, width: totalW, height: exitY + 14, entryId, entryX: axisX, exitId: exitNode.id, exitX: axisX, exitY: exitY + 14, openExits: [{ id: exitNode.id, x: axisX, y: exitY + 14 }] };
      }
      case 'DoWhile': {
        const bodyBox = buildStmt(stmt.body);
        const condNode = registerNode('decision', `${exprToString(stmt.cond)} ?`, stmt.line, 'cond');
        const axisX = 40 + Math.max(bodyBox.width, condNode.width) / 2;
        shiftBox(bodyBox, axisX - bodyBox.entryX, 0);
        const condY = bodyBox.height + V_GAP;
        condNode.x = axisX - condNode.width / 2; condNode.y = condY;
        const edges: FlowEdge[] = [...bodyBox.edges];
        for (const ex of bodyBox.openExits) edges.push(makeEdge(ex.id, condNode.id, [[ex.x, ex.y], [axisX, condY]]));
        edges.push(makeEdge(condNode.id, bodyBox.entryId, [[condNode.x, condY + condNode.height / 2], [14, condY + condNode.height / 2], [14, 18], [bodyBox.entryX - 50, 18]], 'T', 'loop_back', [34, condY / 2]));
        return { nodes: [...bodyBox.nodes, condNode], edges, width: 40 + Math.max(bodyBox.width, condNode.width) + 24, height: condY + condNode.height, entryId: bodyBox.entryId, entryX: axisX, exitId: condNode.id, exitX: axisX, exitY: condY + condNode.height, openExits: [{ id: condNode.id, x: axisX, y: condY + condNode.height, label: 'F', kind: 'false' }] };
      }
      case 'Switch':
        return singleNodeBox(registerNode('decision', `switch (${exprToString(stmt.expr)})`, stmt.line, 'cond'));
    }
  };

  // Language-native START / END labels (no `main()` clutter for Python scripts!)
  const isScriptMain = fn.name === 'main' && (language === 'python' || language === 'javascript');
  const paramSig = fn.params
    .map((p) => language === 'python' || language === 'javascript'
      ? p.name
      : `${p.type.base}${'*'.repeat(p.type.pointerDepth)} ${p.name}${p.isArray ? '[]' : ''}`)
    .join(', ');
  const startLabel = isScriptMain ? 'START' : `START ${fn.name}(${paramSig})`;
  const endLabel = isScriptMain ? 'END' : `END ${fn.name}`;

  const startNode = registerNode('start', startLabel, fn.line, 'start');
  const endNode = registerNode('end', endLabel, fn.endLine, 'end');

  const bodyBox = buildStmt(fn.body);
  const fullBox = stackVertical([singleNodeBox(startNode), bodyBox, singleNodeBox(endNode)]);

  // Wire explicit `return` nodes directly to `END`
  const returnNodes = fullBox.nodes.filter((n) => n.shape === 'return');
  if (returnNodes.length > 0) {
    const endPlaced = nodeById(fullBox.nodes, endNode.id);
    if (endPlaced) {
      const railX = fullBox.width + 22;
      fullBox.width = railX + 18;
      for (const rn of returnNodes) {
        fullBox.edges.push(makeEdge(rn.id, endPlaced.id, [[rn.x + rn.width, rn.y + rn.height / 2], [railX, rn.y + rn.height / 2], [railX, endPlaced.y + endPlaced.height / 2], [endPlaced.x + endPlaced.width, endPlaced.y + endPlaced.height / 2]], 'ret', 'normal', [railX - 10, (rn.y + endPlaced.y) / 2]));
      }
    }
  }

  const PAD = 24;
  shiftBox(fullBox, PAD, PAD);
  nodesAll.push(...fullBox.nodes);
  edgesAll.push(...fullBox.edges);

  return { funcName: fn.name, nodes: nodesAll, edges: edgesAll, width: fullBox.width + PAD * 2, height: fullBox.height + PAD * 2 };
}

export function buildAllCFGs(program: ProgramNode, language: LanguageId = 'c'): CFGBuildResult {
  const flowgraphs: Record<string, FlowGraph> = {};
  const lineToNode: Record<string, string> = {};
  for (const fn of program.functions) {
    flowgraphs[fn.name] = buildFunctionCFG(fn, lineToNode, language);
  }
  return { flowgraphs, lineToNode };
}
