import { FlowEdge, FlowGraph, FlowNode, FlowNodeShape, LanguageId, OpCounts, TraceStep } from '../types';

/**
 * Fallback structure-aware Flowchart & Trace builder for advanced programs
 * (e.g. C typedef structs, function pointers, vtables, arena allocators, complex C++/Java/Python)
 * that real GCC/native runtimes execute cleanly even when the lightweight teaching parser cannot.
 */

const emptyOps = (): OpCounts => ({
  assignments: 0,
  comparisons: 0,
  arithmetic: 0,
  logical: 0,
  loopIterations: 0,
  functionCalls: 0,
  ioOps: 0,
  memoryOps: 0,
  total: 0,
});

interface ParsedFuncBlock {
  name: string;
  startLine: number;
  endLine: number;
  lines: { lineNo: number; text: string }[];
}

function extractFunctions(code: string, language: LanguageId): ParsedFuncBlock[] {
  const rawLines = code.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedFuncBlock[] = [];

  if (language === 'python') {
    const defRx = /^def\s+([A-Za-z_]\w*)\s*\(/;
    let cur: ParsedFuncBlock | null = null;
    const mainLines: { lineNo: number; text: string }[] = [];
    for (let i = 0; i < rawLines.length; i++) {
      const raw = rawLines[i];
      const t = raw.trim();
      if (!t || t.startsWith('#')) continue;
      const indent = (raw.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;
      const dm = indent === 0 ? t.match(defRx) : null;
      if (dm) {
        if (cur) blocks.push(cur);
        cur = { name: dm[1], startLine: i + 1, endLine: i + 1, lines: [] };
      } else if (cur && indent > 0) {
        cur.lines.push({ lineNo: i + 1, text: t });
        cur.endLine = i + 1;
      } else {
        if (cur) { blocks.push(cur); cur = null; }
        mainLines.push({ lineNo: i + 1, text: t });
      }
    }
    if (cur) blocks.push(cur);
    if (mainLines.length > 0 || blocks.length === 0) {
      blocks.push({
        name: 'main',
        startLine: mainLines[0]?.lineNo ?? 1,
        endLine: mainLines[mainLines.length - 1]?.lineNo ?? rawLines.length,
        lines: mainLines,
      });
    }
    return blocks;
  }

  // Brace-based languages (C / C++ / Java / JS)
  const fnRx = /(?:^|[\s*])([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{/;
  const skipKeywords = new Set(['if', 'for', 'while', 'switch', 'catch', 'else', 'do', 'return', 'sizeof']);

  let i = 0;
  let inBlockComment = false;
  while (i < rawLines.length) {
    const raw = rawLines[i];
    if (inBlockComment) {
      if (raw.includes('*/')) inBlockComment = false;
      i++;
      continue;
    }
    if (raw.trim().startsWith('/*')) {
      if (!raw.includes('*/')) inBlockComment = true;
      i++;
      continue;
    }
    const clean = raw.replace(/\/\/.*$/, '').trim();
    const m = clean.match(fnRx);
    if (
      m &&
      !skipKeywords.has(m[1]) &&
      !clean.startsWith('typedef') &&
      !clean.startsWith('struct ') &&
      !clean.slice(0, clean.indexOf('(')).includes('=')
    ) {
      const fnName = m[1];
      const startLine = i + 1;
      let depth = (raw.match(/\{/g) || []).length - (raw.match(/\}/g) || []).length;
      const bodyLines: { lineNo: number; text: string }[] = [];
      i++;
      while (i < rawLines.length && depth > 0) {
        const lRaw = rawLines[i];
        const lNoComment = lRaw.replace(/\/\/.*$/, '');
        const lTrim = lNoComment.trim();
        if (lTrim && !lTrim.startsWith('/*') && !lTrim.startsWith('*') && lTrim !== '{' && lTrim !== '}') {
          bodyLines.push({ lineNo: i + 1, text: lTrim });
        }
        depth += (lNoComment.match(/\{/g) || []).length - (lNoComment.match(/\}/g) || []).length;
        i++;
      }
      blocks.push({ name: fnName, startLine, endLine: i, lines: bodyLines });
      continue;
    }
    i++;
  }

  return blocks;
}

function classifyLine(text: string): { shape: FlowNodeShape; label: string; narration: string } {
  const short = text.length > 34 ? text.slice(0, 31) + '…' : text;
  if (/^(?:if|else\s+if)\s*\(/.test(text) || /^elif\b/.test(text) || /^if\s+/.test(text)) {
    return { shape: 'decision', label: short.replace(/\{$/, '').trim(), narration: `Evaluate condition: ${text}` };
  }
  if (/^(?:for|while)\s*\(/.test(text) || /^(?:for|while)\s+/.test(text)) {
    return { shape: 'loop', label: short.replace(/\{$/, '').trim(), narration: `Loop check: ${text}` };
  }
  if (/\b(?:printf|fprintf|puts|scanf|cin|cout|System\.out|console\.log|print\s*\()/.test(text)) {
    return { shape: 'io', label: short, narration: `I/O step: ${text}` };
  }
  if (/^return\b/.test(text)) {
    return { shape: 'return', label: short, narration: `Return from function: ${text}` };
  }
  if (/[A-Za-z_]\w*\s*\(/.test(text) && !/^(?:int|void|char|double|float|size_t)\s+/.test(text)) {
    return { shape: 'call', label: short, narration: `Invoke function: ${text}` };
  }
  return { shape: 'process', label: short, narration: `Execute: ${text}` };
}

function connectNodes(id: string, from: FlowNode, to: FlowNode): FlowEdge {
  const x = from.x;
  const y1 = from.y + from.height / 2;
  const y2 = to.y - to.height / 2;
  const isCond = from.shape === 'decision' || from.shape === 'loop';
  return {
    id,
    from: from.id,
    to: to.id,
    label: isCond ? 'T' : undefined,
    path: `M ${x} ${y1} L ${x} ${y2}`,
    labelX: x + 10,
    labelY: (y1 + y2) / 2,
    kind: isCond ? 'true' : 'normal',
  };
}

export function buildFallbackCFGs(
  code: string,
  language: LanguageId
): { flowgraphs: Record<string, FlowGraph>; lineToNode: Record<string, string> } {
  const funcs = extractFunctions(code, language);
  const flowgraphs: Record<string, FlowGraph> = {};
  const lineToNode: Record<string, string> = {};

  for (const fn of funcs) {
    const nodes: FlowNode[] = [];
    const edges: FlowEdge[] = [];
    const cx = 200;
    let y = 44;

    const addNode = (shape: FlowNodeShape, label: string, line: number): FlowNode => {
      const id = `${fn.name}_n${nodes.length + 1}`;
      const w = shape === 'decision' || shape === 'loop' ? 220 : shape === 'start' || shape === 'end' ? 156 : 230;
      const h = shape === 'decision' || shape === 'loop' ? 60 : 42;
      const node: FlowNode = { id, shape, label, line, funcName: fn.name, x: cx, y: y + h / 2, width: w, height: h };
      nodes.push(node);
      lineToNode[`${fn.name}:${line}:any`] = id;
      y += h + 30;
      return node;
    };

    const startNode = addNode('start', `START ${fn.name}()`, fn.startLine);
    let prev = startNode;
    const maxBody = Math.min(fn.lines.length, 28);
    const bodyNodes: FlowNode[] = [];
    for (let idx = 0; idx < maxBody; idx++) {
      const entry = fn.lines[idx];
      const info = classifyLine(entry.text);
      const n = addNode(info.shape, info.label, entry.lineNo);
      edges.push(connectNodes(`${fn.name}_e${edges.length + 1}`, prev, n));
      bodyNodes.push(n);
      prev = n;
    }
    // Add visual loop-back curves & branch-skip arrows so complex CFGs read like real flowcharts
    for (let b = 0; b < bodyNodes.length; b++) {
      const cur = bodyNodes[b];
      if (cur.shape === 'loop' && b + 1 < bodyNodes.length) {
        const bodyEnd = bodyNodes[Math.min(bodyNodes.length - 1, b + 2)];
        const rx = cx + 148;
        const yFrom = bodyEnd.y;
        const yTo = cur.y;
        edges.push({
          id: `${fn.name}_lb${edges.length + 1}`,
          from: bodyEnd.id,
          to: cur.id,
          label: 'repeat',
          path: `M ${cur.x + bodyEnd.width / 2} ${yFrom} L ${rx} ${yFrom} L ${rx} ${yTo} L ${cur.x + cur.width / 2} ${yTo}`,
          labelX: rx + 6,
          labelY: (yFrom + yTo) / 2,
          kind: 'loop_back',
        });
      } else if (cur.shape === 'decision' && b + 2 < bodyNodes.length) {
        const skipTo = bodyNodes[b + 2];
        const lx = cx - 148;
        edges.push({
          id: `${fn.name}_f${edges.length + 1}`,
          from: cur.id,
          to: skipTo.id,
          label: 'F',
          path: `M ${cur.x - cur.width / 2} ${cur.y} L ${lx} ${cur.y} L ${lx} ${skipTo.y} L ${skipTo.x - skipTo.width / 2} ${skipTo.y}`,
          labelX: lx - 10,
          labelY: (cur.y + skipTo.y) / 2,
          kind: 'false',
        });
      }
    }
    const endNode = addNode('end', `END ${fn.name}()`, fn.endLine);
    edges.push(connectNodes(`${fn.name}_e${edges.length + 1}`, prev, endNode));

    flowgraphs[fn.name] = {
      funcName: fn.name,
      nodes,
      edges,
      width: 480,
      height: Math.max(220, y + 28),
    };
  }

  return { flowgraphs, lineToNode };
}

/**
 * Generates synchronized step-by-step TraceSteps over the fallback CFG when
 * real GCC/native execution succeeded so Play, Step, and Follow Camera ALWAYS work!
 */
export function buildFallbackSteps(
  code: string,
  _language: LanguageId,
  flowgraphs: Record<string, FlowGraph>,
  finalStdout = '',
  exitCode: number | null = 0
): TraceStep[] {
  const mainFg = flowgraphs['main'] ?? Object.values(flowgraphs)[0];
  if (!mainFg || mainFg.nodes.length === 0) return [];

  const rawLines = code.replace(/\r\n/g, '\n').split('\n');
  const ops = emptyOps();
  const steps: TraceStep[] = [];
  let prevNodeId: string | null = null;

  for (let i = 0; i < mainFg.nodes.length; i++) {
    const node = mainFg.nodes[i];
    const isLast = i === mainFg.nodes.length - 1;
    const isFirst = i === 0;
    const lineText = (rawLines[node.line - 1] ?? '').trim();
    const info = isFirst
      ? { narration: `Enter ${mainFg.funcName}() — native execution succeeded.` }
      : isLast
      ? { narration: `Finished ${mainFg.funcName}() with exit code ${exitCode ?? 0}.` }
      : classifyLine(lineText || node.label);

    ops.total += 1;
    if (node.shape === 'decision' || node.shape === 'loop') ops.comparisons += 1;
    else if (node.shape === 'io') ops.ioOps += 1;
    else if (node.shape === 'call') ops.functionCalls += 1;
    else ops.assignments += 1;

    steps.push({
      stepIndex: steps.length,
      line: node.line,
      functionName: mainFg.funcName,
      event: isFirst
        ? 'start'
        : isLast
        ? 'end'
        : node.shape === 'decision' || node.shape === 'loop'
        ? 'condition'
        : node.shape === 'io'
        ? 'io'
        : node.shape === 'return'
        ? 'return'
        : 'assign',
      nodeId: node.id,
      prevNodeId,
      narration: info.narration,
      expressionEval: isFirst || isLast ? undefined : node.label,
      stdout: isLast ? finalStdout : '',
      ops: { ...ops },
      stack: [
        {
          id: 1,
          functionName: mainFg.funcName,
          args: '',
          line: node.line,
          frameBytes: 0,
          variables: [],
        },
      ],
      stackBytes: 0,
      heapBytes: 0,
      totalBytes: 0,
      peakBytes: 0,
      callDepth: 1,
      peakCallDepth: 1,
      callTree: [],
      activeCallNodeId: null,
    });
    prevNodeId = node.id;
  }

  return steps;
}
