import {
  CallTreeNode,
  OpCounts,
  StackFrameSnapshot,
  TraceStep,
  VariableSnapshot,
} from '../types';
import {
  ExprNode,
  exprToString,
  FunctionDef,
  ProgramNode,
  StmtNode,
  typeSizeBytes,
  VarDeclStmt,
} from './parser';

interface CVal {
  kind: 'num' | 'ptr' | 'str';
  num: number;        // numeric value or char code
  isFloat?: boolean;
  str?: string;
  /** Pointer target key in memory cells, e.g. 'frame1:x' or 'heap0:0' */
  ptrFrame?: number;
  ptrName?: string;
  ptrIndex?: number;
  ptrHeapId?: number;
  ptrAddr?: number;
}

interface VariableCell {
  name: string;
  type: string;
  baseType: string;
  pointerDepth: number;
  isArray: boolean;
  arrayValues?: number[];
  value: CVal;
  bytes: number;
  address: number;
  changed: boolean;
  /** For array parameter aliasing to caller frame or heap */
  alias?: {
    kind: 'var';
    frame: RuntimeFrame;
    name: string;
  } | {
    kind: 'heap';
    heapId: number;
  };
}

interface RuntimeFrame {
  id: number;
  functionName: string;
  argsStr: string;
  line: number;
  vars: Map<string, VariableCell>;
  varOrder: string[];
  scopes: string[][];
  frameBytes: number;
  callNodeId: number;
}

interface HeapBlock {
  id: number;
  bytes: number;
  elemBytes: number;
  values: number[];
  fields?: Map<string, CVal>;
  freed: boolean;
}

class ReturnSignal {
  constructor(public value: CVal) {}
}
class ExitSignal {
  constructor(public code: number) {}
}
class BreakSignal {}
class ContinueSignal {}

export interface InterpretOptions {
  stdin?: string;
  maxSteps?: number;
  collectSteps?: boolean;
  lineToNode?: Record<string, string>;
}

export interface InterpretResult {
  ok: boolean;
  steps: TraceStep[];
  stdout: string;
  exitCode: number | null;
  ops: OpCounts;
  peakBytes: number;
  peakCallDepth: number;
  truncated: boolean;
  missingInputs?: number;
  promptStdout?: string;
  error?: string;
  errorLine?: number;
}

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

const cloneOps = (o: OpCounts): OpCounts => ({ ...o });

const bumpOp = (o: OpCounts, field: keyof Omit<OpCounts, 'total'>, n = 1) => {
  o[field] += n;
  o.total += n;
};

function fmtNum(v: number, isFloat = false): string {
  if (!Number.isFinite(v)) return String(v);
  if (isFloat || !Number.isInteger(v)) return Number(v.toFixed(4)).toString();
  return String(v);
}

function fmtAddr(n: number): string {
  return `0x${n.toString(16)}`;
}

function formatPrintf(fmt: string, args: CVal[]): string {
  let out = '';
  let argIdx = 0;
  for (let i = 0; i < fmt.length; i++) {
    if (fmt[i] === '%' && i + 1 < fmt.length) {
      if (fmt[i + 1] === '%') {
        out += '%';
        i++;
        continue;
      }
      let j = i + 1;
      let specStr = '';
      while (j < fmt.length && /[-+0-9.#]/.test(fmt[j])) {
        specStr += fmt[j++];
      }
      // length modifiers like l, ll, h
      while (j < fmt.length && (fmt[j] === 'l' || fmt[j] === 'h')) j++;
      const spec = fmt[j] ?? '';
      const val = args[argIdx++];
      if (!val) {
        out += fmt.slice(i, j + 1);
      } else if (spec === 'd' || spec === 'i' || spec === 'u') {
        const s = String(Math.trunc(val.num));
        const width = parseInt(specStr, 10);
        out += width > 0 ? s.padStart(width, specStr.startsWith('0') ? '0' : ' ') : s;
      } else if (spec === 'f' || spec === 'g' || spec === 'e') {
        const precMatch = specStr.match(/\.(\d+)/);
        const prec = precMatch ? parseInt(precMatch[1], 10) : 2;
        out += val.num.toFixed(prec);
      } else if (spec === 'c') {
        out += String.fromCharCode(Math.trunc(val.num));
      } else if (spec === 's') {
        out += val.str ?? '';
      } else if (spec === 'p' || spec === 'x' || spec === 'X') {
        out += spec === 'p' ? fmtAddr(val.ptrAddr ?? Math.trunc(val.num)) : Math.trunc(val.num).toString(16);
      } else {
        out += fmtNum(val.num, val.isFloat);
      }
      i = j;
    } else {
      out += fmt[i];
    }
  }
  return out;
}

export function interpretC(program: ProgramNode, options: InterpretOptions = {}): InterpretResult {
  const maxSteps = options.maxSteps ?? 450;
  const collectSteps = options.collectSteps ?? true;
  const lineToNode = options.lineToNode ?? {};
  const stdinTokens = (options.stdin ?? '')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  let stdinPos = 0;

  const funcs = new Map<string, FunctionDef>();
  for (const f of program.functions) funcs.set(f.name, f);

  const mainFn = funcs.get('main');
  if (!mainFn) {
    return {
      ok: false,
      steps: [],
      stdout: '',
      exitCode: null,
      ops: emptyOps(),
      peakBytes: 0,
      peakCallDepth: 0,
      truncated: false,
      error: 'No main() function found.',
      errorLine: 1,
    };
  }

  const ops = emptyOps();
  const steps: TraceStep[] = [];
  const frames: RuntimeFrame[] = [];
  const heaps = new Map<number, HeapBlock>();
  const callTree: CallTreeNode[] = [];
  let nextFrameId = 1;
  let nextCallNodeId = 1;
  let nextHeapId = 1;
  let nextAddr = 0x7ff0;
  let heapAddrBase = 0x500000;
  let stdout = '';
  let missingInputs = 0;
  let promptStdout = '';
  let peakBytes = 0;
  let peakCallDepth = 0;
  let truncated = false;
  let prevNodeId: string | null = null;
  let exitCode: number | null = 0;

  const globalVars = new Map<string, VariableCell>();

  const currentStackBytes = () => frames.reduce((sum, f) => sum + f.frameBytes, 0);
  const currentHeapBytes = () => {
    let total = 0;
    for (const h of heaps.values()) if (!h.freed) total += h.bytes;
    return total;
  };
  const updatePeaks = () => {
    const total = currentStackBytes() + currentHeapBytes();
    if (total > peakBytes) peakBytes = total;
    if (frames.length > peakCallDepth) peakCallDepth = frames.length;
  };

  const resolveNodeId = (funcName: string, line: number, tag: string): string => {
    return (
      lineToNode[`${funcName}:${line}:${tag}`] ??
      lineToNode[`${funcName}:${line}:any`] ??
      `${funcName}_n1`
    );
  };

  const snapshotVar = (cell: VariableCell): VariableSnapshot => {
    if (cell.alias) {
      if (cell.alias.kind === 'var') {
        const target = cell.alias.frame.vars.get(cell.alias.name);
        if (target && target.arrayValues) {
          return {
            name: cell.name,
            type: cell.type,
            value: `→ ${cell.alias.name}[${target.arrayValues.length}]`,
            bytes: cell.bytes,
            address: fmtAddr(cell.address),
            changed: cell.changed,
            pointerTarget: fmtAddr(target.address),
          };
        }
      } else {
        const hb = heaps.get(cell.alias.heapId);
        if (hb) {
          if (hb.fields) {
            const parts: string[] = [];
            for (const [k, v] of hb.fields.entries()) {
              parts.push(`${k}: ${v.kind === 'ptr' ? fmtAddr(v.ptrAddr ?? v.num) : fmtNum(v.num, v.isFloat)}`);
            }
            return {
              name: cell.name,
              type: cell.type,
              value: `{ ${parts.join(', ')} }`,
              bytes: cell.bytes,
              address: fmtAddr(cell.address),
              changed: cell.changed,
              pointerTarget: fmtAddr(cell.value.ptrAddr ?? cell.value.num),
            };
          }
          return {
            name: cell.name,
            type: cell.type,
            value: `heap[${hb.values.length}]`,
            bytes: cell.bytes,
            address: fmtAddr(cell.address),
            changed: cell.changed,
            isArray: true,
            arrayValues: hb.values.slice(0, 16).map((v) => String(v)),
          };
        }
      }
    }
    if (cell.isArray && cell.arrayValues) {
      const shown = cell.arrayValues.slice(0, 16).map((x) => String(x));
      return {
        name: cell.name,
        type: cell.type,
        value: `[${shown.join(', ')}${cell.arrayValues.length > 16 ? ', …' : ''}]`,
        bytes: cell.bytes,
        address: fmtAddr(cell.address),
        changed: cell.changed,
        isArray: true,
        arrayValues: shown,
      };
    }
    if (cell.value.kind === 'ptr') {
      const label = cell.value.ptrName ? `→ ${cell.value.ptrName}` : fmtAddr(cell.value.ptrAddr ?? 0);
      return {
        name: cell.name,
        type: cell.type,
        value: label,
        bytes: cell.bytes,
        address: fmtAddr(cell.address),
        changed: cell.changed,
        pointerTarget: cell.value.ptrAddr ? fmtAddr(cell.value.ptrAddr) : undefined,
      };
    }
    return {
      name: cell.name,
      type: cell.type,
      value: cell.baseType === 'char' && cell.pointerDepth === 0
        ? `'${String.fromCharCode(cell.value.num)}' (${Math.trunc(cell.value.num)})`
        : fmtNum(cell.value.num, cell.value.isFloat || cell.baseType === 'double' || cell.baseType === 'float'),
      bytes: cell.bytes,
      address: fmtAddr(cell.address),
      changed: cell.changed,
    };
  };

  const clearChanged = () => {
    for (const f of frames) {
      for (const c of f.vars.values()) c.changed = false;
    }
  };

  const recordStep = (
    event: TraceStep['event'],
    line: number,
    tag: string,
    narration: string,
    extra: {
      expressionEval?: string;
      edgeLabel?: string;
      nodeIdOverride?: string;
    } = {}
  ) => {
    updatePeaks();
    if (!collectSteps) return;
    if (steps.length >= maxSteps) {
      truncated = true;
      return;
    }
    const activeFrame = frames[frames.length - 1];
    const fnName = activeFrame?.functionName ?? 'main';
    const nodeId = extra.nodeIdOverride ?? resolveNodeId(fnName, line, tag);
    const stackBytes = currentStackBytes();
    const heapBytes = currentHeapBytes();

    const stackSnap: StackFrameSnapshot[] = frames.map((f) => ({
      id: f.id,
      functionName: f.functionName,
      args: f.argsStr,
      line: f.line,
      frameBytes: f.frameBytes,
      variables: f.varOrder
        .map((n) => f.vars.get(n))
        .filter((c): c is VariableCell => !!c)
        .map(snapshotVar),
    }));

    const callTreeSnap: CallTreeNode[] =
      callTree.length <= 65
        ? callTree.map((n) => ({ ...n }))
        : callTree.slice(-65).map((n) => ({ ...n }));

    steps.push({
      stepIndex: steps.length,
      line,
      functionName: fnName,
      event,
      nodeId,
      prevNodeId,
      edgeLabel: extra.edgeLabel,
      expressionEval: extra.expressionEval,
      narration,
      stdout,
      ops: cloneOps(ops),
      stack: stackSnap,
      stackBytes,
      heapBytes,
      totalBytes: stackBytes + heapBytes,
      peakBytes,
      callDepth: frames.length,
      peakCallDepth,
      callTree: callTreeSnap,
      activeCallNodeId: activeFrame?.callNodeId ?? null,
    });
    prevNodeId = nodeId;
    clearChanged();
  };

  const lookupVar = (name: string): { cell: VariableCell; frame: RuntimeFrame | null } | null => {
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (f.vars.has(name)) return { cell: f.vars.get(name)!, frame: f };
    }
    if (globalVars.has(name)) return { cell: globalVars.get(name)!, frame: null };
    return null;
  };

  const coerce = (val: CVal, base: string, pointerDepth: number): CVal => {
    if (pointerDepth > 0 || val.kind === 'ptr') return val;
    if (base === 'float' || base === 'double') {
      return { kind: 'num', num: Number(val.num), isFloat: true };
    }
    return { kind: 'num', num: Math.trunc(val.num), isFloat: false };
  };

  const writePointerTarget = (ptr: CVal, val: CVal) => {
    if (ptr.ptrHeapId !== undefined && ptr.ptrIndex !== undefined) {
      const hb = heaps.get(ptr.ptrHeapId);
      if (hb) hb.values[ptr.ptrIndex] = val.num;
      return;
    }
    if (ptr.ptrFrame !== undefined && ptr.ptrName) {
      const targetFrame = frames.find((f) => f.id === ptr.ptrFrame);
      const cell = targetFrame?.vars.get(ptr.ptrName);
      if (cell) {
        if (cell.isArray && cell.arrayValues && ptr.ptrIndex !== undefined) {
          cell.arrayValues[ptr.ptrIndex] = val.num;
        } else {
          cell.value = coerce(val, cell.baseType, cell.pointerDepth);
        }
        cell.changed = true;
      }
    }
  };

  const readPointerTarget = (ptr: CVal): CVal => {
    if (ptr.ptrHeapId !== undefined && ptr.ptrIndex !== undefined) {
      const hb = heaps.get(ptr.ptrHeapId);
      return { kind: 'num', num: hb?.values[ptr.ptrIndex] ?? 0 };
    }
    if (ptr.ptrFrame !== undefined && ptr.ptrName) {
      const targetFrame = frames.find((f) => f.id === ptr.ptrFrame);
      const cell = targetFrame?.vars.get(ptr.ptrName);
      if (cell) {
        if (cell.isArray && cell.arrayValues && ptr.ptrIndex !== undefined) {
          return { kind: 'num', num: cell.arrayValues[ptr.ptrIndex] ?? 0 };
        }
        return cell.value;
      }
    }
    return { kind: 'num', num: 0 };
  };

  const makeLValueAssign = (left: ExprNode, val: CVal): string => {
    if (left.kind === 'Identifier') {
      const found = lookupVar(left.name);
      if (!found) throw new Error(`Undefined variable '${left.name}'`);
      found.cell.value = coerce(val, found.cell.baseType, found.cell.pointerDepth);
      found.cell.changed = true;
      return `${left.name} = ${fmtNum(found.cell.value.num, found.cell.value.isFloat)}`;
    }
    if (left.kind === 'Index' && left.array.kind === 'Identifier') {
      const found = lookupVar(left.array.name);
      if (!found) throw new Error(`Undefined array '${left.array.name}'`);
      const idx = Math.trunc(evalExpr(left.index).num);
      const c = found.cell;
      if (c.alias) {
        if (c.alias.kind === 'var') {
          const t = c.alias.frame.vars.get(c.alias.name);
          if (t && t.arrayValues) {
            t.arrayValues[idx] = val.num;
            t.changed = true;
          }
        } else {
          const hb = heaps.get(c.alias.heapId);
          if (hb) hb.values[idx] = val.num;
        }
      } else if (c.arrayValues) {
        if (idx < 0 || idx >= c.arrayValues.length) {
          throw new Error(`Array index out of bounds: ${left.array.name}[${idx}] (size ${c.arrayValues.length})`);
        }
        c.arrayValues[idx] = val.num;
      }
      c.changed = true;
      return `${left.array.name}[${idx}] = ${fmtNum(val.num, val.isFloat)}`;
    }
    if (left.kind === 'Member') {
      const obj = evalExpr(left.object);
      if (obj.ptrHeapId !== undefined) {
        const hb = heaps.get(obj.ptrHeapId);
        if (!hb) throw new Error(`Invalid heap pointer access ->${left.property}`);
        if (!hb.fields) hb.fields = new Map();
        hb.fields.set(left.property, val);
        return `${exprToString(left)} = ${val.kind === 'ptr' ? (val.num === 0 ? 'NULL' : fmtAddr(val.ptrAddr ?? val.num)) : fmtNum(val.num, val.isFloat)}`;
      }
      if (left.object.kind === 'Identifier') {
        const found = lookupVar(left.object.name);
        if (found) {
          if (found.cell.value.ptrHeapId !== undefined) {
            const hb = heaps.get(found.cell.value.ptrHeapId);
            if (hb) {
              if (!hb.fields) hb.fields = new Map();
              hb.fields.set(left.property, val);
              found.cell.changed = true;
              return `${exprToString(left)} = ${val.kind === 'ptr' ? (val.num === 0 ? 'NULL' : fmtAddr(val.ptrAddr ?? val.num)) : fmtNum(val.num, val.isFloat)}`;
            }
          }
        }
      }
      throw new Error(`Cannot assign member '${exprToString(left)}' on NULL pointer`);
    }
    if (left.kind === 'Unary' && left.op === '*') {
      const ptr = evalExpr(left.arg);
      writePointerTarget(ptr, val);
      return `*${exprToString(left.arg)} = ${fmtNum(val.num, val.isFloat)}`;
    }
    throw new Error(`Invalid assignment target '${exprToString(left)}'`);
  };

  const evalReadLValue = (node: ExprNode): CVal => {
    if (node.kind === 'Identifier') {
      const found = lookupVar(node.name);
      if (!found) throw new Error(`Undefined variable '${node.name}'`);
      if (found.cell.isArray) {
        return {
          kind: 'ptr',
          num: found.cell.address,
          ptrFrame: found.frame?.id,
          ptrName: node.name,
          ptrIndex: 0,
          ptrAddr: found.cell.address,
        };
      }
      return found.cell.value;
    }
    if (node.kind === 'Index' && node.array.kind === 'Identifier') {
      const found = lookupVar(node.array.name);
      if (!found) throw new Error(`Undefined array '${node.array.name}'`);
      const idx = Math.trunc(evalExpr(node.index).num);
      const c = found.cell;
      if (c.alias) {
        if (c.alias.kind === 'var') {
          const t = c.alias.frame.vars.get(c.alias.name);
          return { kind: 'num', num: t?.arrayValues?.[idx] ?? 0 };
        }
        const hb = heaps.get(c.alias.heapId);
        return { kind: 'num', num: hb?.values[idx] ?? 0 };
      }
      if (c.arrayValues) {
        if (idx < 0 || idx >= c.arrayValues.length) {
          throw new Error(`Array index out of bounds: ${node.array.name}[${idx}]`);
        }
        return { kind: 'num', num: c.arrayValues[idx] };
      }
      if (c.value.kind === 'ptr') {
        const ptr = { ...c.value, ptrIndex: (c.value.ptrIndex ?? 0) + idx };
        return readPointerTarget(ptr);
      }
      return { kind: 'num', num: 0 };
    }
    return { kind: 'num', num: 0 };
  };

  let guardCounter = 0;
  const maxGuards = collectSteps ? 60000 : 250000;

  const evalExpr = (expr: ExprNode): CVal => {
    if (++guardCounter > maxGuards) {
      truncated = true;
      throw new Error('Execution step limit reached (possible infinite loop or huge recursion).');
    }

    switch (expr.kind) {
      case 'Number':
        return { kind: 'num', num: expr.value, isFloat: expr.isFloat };
      case 'Char':
        return { kind: 'num', num: expr.code, isFloat: false };
      case 'String':
        return { kind: 'str', num: 0, str: expr.value };
      case 'Identifier':
        return evalReadLValue(expr);
      case 'Index':
        return evalReadLValue(expr);
      case 'Member': {
        const obj = evalExpr(expr.object);
        if (obj.ptrHeapId !== undefined) {
          const hb = heaps.get(obj.ptrHeapId);
          if (hb?.fields?.has(expr.property)) return hb.fields.get(expr.property)!;
          return { kind: 'num', num: 0 };
        }
        throw new Error(`Null pointer dereference at '${exprToString(expr)}'`);
      }
      case 'Cast': {
        const v = evalExpr(expr.expr);
        return coerce(v, expr.targetType.base, expr.targetType.pointerDepth);
      }
      case 'Sizeof': {
        if (expr.targetType) {
          if (expr.targetType.pointerDepth > 0) return { kind: 'num', num: 8 };
          if (expr.targetType.base.startsWith('struct ')) {
            const sName = expr.targetType.base.slice(7);
            const fields = program.structDefs?.[sName];
            if (fields && fields.length > 0) {
              const total = fields.reduce((s, f) => s + typeSizeBytes(f.type.base, f.type.pointerDepth), 0);
              return { kind: 'num', num: Math.max(8, total) };
            }
            return { kind: 'num', num: 24 };
          }
          return { kind: 'num', num: typeSizeBytes(expr.targetType.base, expr.targetType.pointerDepth) };
        }
        if (expr.expr?.kind === 'Identifier') {
          const found = lookupVar(expr.expr.name);
          if (found) return { kind: 'num', num: found.cell.bytes };
        }
        if (expr.expr?.kind === 'Index' && expr.expr.array.kind === 'Identifier') {
          const found = lookupVar(expr.expr.array.name);
          if (found) return { kind: 'num', num: typeSizeBytes(found.cell.baseType, found.cell.pointerDepth) };
        }
        return { kind: 'num', num: 4 };
      }
      case 'Unary': {
        if (expr.op === '&') {
          if (expr.arg.kind === 'Identifier') {
            const found = lookupVar(expr.arg.name);
            if (!found) throw new Error(`Undefined variable '${expr.arg.name}'`);
            return {
              kind: 'ptr',
              num: found.cell.address,
              ptrFrame: found.frame?.id,
              ptrName: expr.arg.name,
              ptrAddr: found.cell.address,
            };
          }
          if (expr.arg.kind === 'Index' && expr.arg.array.kind === 'Identifier') {
            const found = lookupVar(expr.arg.array.name);
            const idx = Math.trunc(evalExpr(expr.arg.index).num);
            if (!found) throw new Error(`Undefined array '${expr.arg.array.name}'`);
            return {
              kind: 'ptr',
              num: found.cell.address + idx * typeSizeBytes(found.cell.baseType),
              ptrFrame: found.frame?.id,
              ptrName: `${expr.arg.array.name}[${idx}]`,
              ptrIndex: idx,
              ptrAddr: found.cell.address + idx * typeSizeBytes(found.cell.baseType),
            };
          }
        }
        if (expr.op === '*') {
          const ptr = evalExpr(expr.arg);
          return readPointerTarget(ptr);
        }
        const v = evalExpr(expr.arg);
        if (expr.op === '-') {
          bumpOp(ops, 'arithmetic');
          return { kind: 'num', num: -v.num, isFloat: v.isFloat };
        }
        if (expr.op === '+') return v;
        if (expr.op === '!') {
          bumpOp(ops, 'logical');
          return { kind: 'num', num: v.num === 0 ? 1 : 0 };
        }
        if (expr.op === '~') {
          bumpOp(ops, 'arithmetic');
          return { kind: 'num', num: ~Math.trunc(v.num) };
        }
        return v;
      }
      case 'Update': {
        const cur = evalReadLValue(expr.arg).num;
        const next = expr.op === '++' ? cur + 1 : cur - 1;
        bumpOp(ops, 'arithmetic');
        bumpOp(ops, 'assignments');
        makeLValueAssign(expr.arg, { kind: 'num', num: next });
        return { kind: 'num', num: expr.prefix ? next : cur };
      }
      case 'Binary': {
        if (expr.op === ',') {
          evalExpr(expr.left);
          return evalExpr(expr.right);
        }
        const l = evalExpr(expr.left);
        const r = evalExpr(expr.right);
        const isFloat = !!(l.isFloat || r.isFloat);
        switch (expr.op) {
          case '+': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: l.num + r.num, isFloat };
          case '-': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: l.num - r.num, isFloat };
          case '*': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: l.num * r.num, isFloat };
          case '/':
            bumpOp(ops, 'arithmetic');
            if (r.num === 0) throw new Error('Division by zero');
            return { kind: 'num', num: isFloat ? l.num / r.num : Math.trunc(l.num / r.num), isFloat };
          case '%':
            bumpOp(ops, 'arithmetic');
            if (Math.trunc(r.num) === 0) throw new Error('Modulo by zero');
            return { kind: 'num', num: Math.trunc(l.num) % Math.trunc(r.num) };
          case '==': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num === r.num ? 1 : 0 };
          case '!=': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num !== r.num ? 1 : 0 };
          case '<': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num < r.num ? 1 : 0 };
          case '<=': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num <= r.num ? 1 : 0 };
          case '>': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num > r.num ? 1 : 0 };
          case '>=': bumpOp(ops, 'comparisons'); return { kind: 'num', num: l.num >= r.num ? 1 : 0 };
          case '&': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: Math.trunc(l.num) & Math.trunc(r.num) };
          case '|': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: Math.trunc(l.num) | Math.trunc(r.num) };
          case '^': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: Math.trunc(l.num) ^ Math.trunc(r.num) };
          case '<<': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: Math.trunc(l.num) << Math.trunc(r.num) };
          case '>>': bumpOp(ops, 'arithmetic'); return { kind: 'num', num: Math.trunc(l.num) >> Math.trunc(r.num) };
          default: return { kind: 'num', num: 0 };
        }
      }
      case 'Logical': {
        bumpOp(ops, 'logical');
        const l = evalExpr(expr.left);
        if (expr.op === '&&') {
          if (l.num === 0) return { kind: 'num', num: 0 };
          return { kind: 'num', num: evalExpr(expr.right).num !== 0 ? 1 : 0 };
        }
        if (l.num !== 0) return { kind: 'num', num: 1 };
        return { kind: 'num', num: evalExpr(expr.right).num !== 0 ? 1 : 0 };
      }
      case 'Ternary': {
        bumpOp(ops, 'comparisons');
        const c = evalExpr(expr.cond);
        return c.num !== 0 ? evalExpr(expr.consequent) : evalExpr(expr.alternate);
      }
      case 'Assign': {
        const rhs = evalExpr(expr.right);
        let result = rhs;
        if (expr.op !== '=') {
          const cur = expr.left.kind === 'Unary' && expr.left.op === '*'
            ? readPointerTarget(evalExpr(expr.left.arg))
            : evalReadLValue(expr.left);
          const isFloat = !!(cur.isFloat || rhs.isFloat);
          bumpOp(ops, 'arithmetic');
          switch (expr.op) {
            case '+=': result = { kind: 'num', num: cur.num + rhs.num, isFloat }; break;
            case '-=': result = { kind: 'num', num: cur.num - rhs.num, isFloat }; break;
            case '*=': result = { kind: 'num', num: cur.num * rhs.num, isFloat }; break;
            case '/=': result = { kind: 'num', num: isFloat ? cur.num / rhs.num : Math.trunc(cur.num / rhs.num), isFloat }; break;
            case '%=': result = { kind: 'num', num: Math.trunc(cur.num) % Math.trunc(rhs.num) }; break;
            case '&=': result = { kind: 'num', num: Math.trunc(cur.num) & Math.trunc(rhs.num) }; break;
            case '|=': result = { kind: 'num', num: Math.trunc(cur.num) | Math.trunc(rhs.num) }; break;
            case '^=': result = { kind: 'num', num: Math.trunc(cur.num) ^ Math.trunc(rhs.num) }; break;
            case '<<=': result = { kind: 'num', num: Math.trunc(cur.num) << Math.trunc(rhs.num) }; break;
            case '>>=': result = { kind: 'num', num: Math.trunc(cur.num) >> Math.trunc(rhs.num) }; break;
          }
        }
        bumpOp(ops, 'assignments');
        makeLValueAssign(expr.left, result);
        return result;
      }
      case 'Call': {
        const callee = expr.callee;
        // Standard library built-ins
        if (callee === 'printf') {
          const fmt = expr.args[0] ? evalExpr(expr.args[0]).str ?? '' : '';
          const vals = expr.args.slice(1).map((a) => evalExpr(a));
          const text = formatPrintf(fmt, vals);
          stdout += text;
          bumpOp(ops, 'ioOps');
          recordStep('io', expr.line, 'io', `Output to console: ${JSON.stringify(text)}`, {
            expressionEval: text.trim() || '(whitespace)',
          });
          return { kind: 'num', num: text.length };
        }
        if (callee === 'puts') {
          const text = (expr.args[0] ? evalExpr(expr.args[0]).str ?? '' : '') + '\n';
          stdout += text;
          bumpOp(ops, 'ioOps');
          recordStep('io', expr.line, 'io', `Output line: ${JSON.stringify(text.trim())}`, {
            expressionEval: text.trim(),
          });
          return { kind: 'num', num: text.length };
        }
        if (callee === 'putchar') {
          const code = expr.args[0] ? Math.trunc(evalExpr(expr.args[0]).num) : 0;
          const ch = String.fromCharCode(code);
          stdout += ch;
          bumpOp(ops, 'ioOps');
          recordStep('io', expr.line, 'io', `Output character '${ch}'`);
          return { kind: 'num', num: code };
        }
        if (callee === 'scanf') {
          const fmt = expr.args[0] ? evalExpr(expr.args[0]).str ?? '' : '';
          let count = 0;
          const isFloatFmt = fmt.includes('%f') || fmt.includes('%lf');
          for (let k = 1; k < expr.args.length; k++) {
            const target = expr.args[k];
            const hasToken = stdinPos < stdinTokens.length;
            if (!hasToken) {
              if (missingInputs === 0) promptStdout = stdout;
              missingInputs++;
            }
            const rawTok = hasToken ? stdinTokens[stdinPos++] : '0';
            let val: CVal;
            if (fmt.includes('%c')) {
              val = { kind: 'num', num: rawTok.length > 0 ? rawTok.charCodeAt(0) : 0, isFloat: false };
            } else {
              const parsed = isFloatFmt ? parseFloat(rawTok) : parseInt(rawTok, 10);
              val = { kind: 'num', num: Number.isNaN(parsed) ? 0 : parsed, isFloat: isFloatFmt };
            }
            if (target.kind === 'Unary' && target.op === '&') {
              makeLValueAssign(target.arg, val);
            } else {
              const ptr = evalExpr(target);
              writePointerTarget(ptr, val);
            }
            count++;
          }
          bumpOp(ops, 'ioOps');
          recordStep('io', expr.line, 'io', `Read ${count} input value(s) from stdin into variable(s).`, {
            expressionEval: `read ${count} value(s)`,
          });
          return { kind: 'num', num: count };
        }
        if (callee === 'malloc' || callee === 'calloc') {
          const bytes =
            callee === 'malloc'
              ? Math.max(4, Math.trunc(evalExpr(expr.args[0]).num))
              : Math.max(4, Math.trunc(evalExpr(expr.args[0]).num) * Math.trunc(evalExpr(expr.args[1]).num));
          const id = nextHeapId++;
          const count = Math.max(1, Math.min(4096, Math.floor(bytes / 4)));
          heaps.set(id, { id, bytes, elemBytes: 4, values: new Array(count).fill(0), fields: new Map(), freed: false });
          bumpOp(ops, 'memoryOps');
          updatePeaks();
          const addr = heapAddrBase;
          heapAddrBase += bytes + 16;
          return { kind: 'ptr', num: addr, ptrHeapId: id, ptrIndex: 0, ptrAddr: addr };
        }
        if (callee === 'free') {
          const ptr = expr.args[0] ? evalExpr(expr.args[0]) : null;
          if (ptr?.ptrHeapId !== undefined) {
            const hb = heaps.get(ptr.ptrHeapId);
            if (hb) hb.freed = true;
          }
          bumpOp(ops, 'memoryOps');
          return { kind: 'num', num: 0 };
        }
        if (callee === 'exit') {
          const code = expr.args[0] ? Math.trunc(evalExpr(expr.args[0]).num) : 0;
          throw new ExitSignal(code);
        }
        if (callee === 'sqrt') return { kind: 'num', num: Math.sqrt(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'input') {
          if (expr.args[0]) {
            const p = evalExpr(expr.args[0]);
            if (p.str) stdout += p.str;
          }
          if (stdinPos >= stdinTokens.length) {
            if (missingInputs === 0) promptStdout = stdout;
            missingInputs++;
            return { kind: 'str', num: 0, str: '' };
          }
          return { kind: 'str', num: 0, str: stdinTokens[stdinPos++] };
        }
        if (callee === 'abs' || callee === 'labs' || callee === 'llabs') return { kind: 'num', num: Math.abs(evalExpr(expr.args[0]).num) };
        if (callee === 'fabs') return { kind: 'num', num: Math.abs(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'pow') return { kind: 'num', num: Math.pow(evalExpr(expr.args[0]).num, evalExpr(expr.args[1]).num), isFloat: true };
        if (callee === 'floor') return { kind: 'num', num: Math.floor(evalExpr(expr.args[0]).num) };
        if (callee === 'ceil') return { kind: 'num', num: Math.ceil(evalExpr(expr.args[0]).num) };
        if (callee === 'round') return { kind: 'num', num: Math.round(evalExpr(expr.args[0]).num) };
        if (callee === 'fmax' || callee === 'max') return { kind: 'num', num: Math.max(...expr.args.map((a) => evalExpr(a).num)) };
        if (callee === 'fmin' || callee === 'min') return { kind: 'num', num: Math.min(...expr.args.map((a) => evalExpr(a).num)) };
        if (callee === 'log') return { kind: 'num', num: Math.log(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'log2') return { kind: 'num', num: Math.log2(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'sin') return { kind: 'num', num: Math.sin(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'cos') return { kind: 'num', num: Math.cos(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'tan') return { kind: 'num', num: Math.tan(evalExpr(expr.args[0]).num), isFloat: true };
        if (callee === 'isdigit') { const c = Math.trunc(evalExpr(expr.args[0]).num); return { kind: 'num', num: c >= 48 && c <= 57 ? 1 : 0 }; }
        if (callee === 'isalpha') { const c = Math.trunc(evalExpr(expr.args[0]).num); return { kind: 'num', num: (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ? 1 : 0 }; }
        if (callee === 'isspace') { const c = Math.trunc(evalExpr(expr.args[0]).num); return { kind: 'num', num: [9, 10, 11, 12, 13, 32].includes(c) ? 1 : 0 }; }
        if (callee === 'toupper') { const c = Math.trunc(evalExpr(expr.args[0]).num); return { kind: 'num', num: c >= 97 && c <= 122 ? c - 32 : c }; }
        if (callee === 'tolower') { const c = Math.trunc(evalExpr(expr.args[0]).num); return { kind: 'num', num: c >= 65 && c <= 90 ? c + 32 : c }; }
        if (callee === 'rand') return { kind: 'num', num: Math.floor(Math.random() * 32767) };
        if (callee === 'srand') return { kind: 'num', num: 0 };
        if (callee === 'atoi') { const s = evalExpr(expr.args[0]).str ?? '0'; return { kind: 'num', num: parseInt(s, 10) || 0 }; }
        if (callee === 'strlen') {
          const arg0 = expr.args[0];
          if (arg0?.kind === 'Identifier') {
            const found = lookupVar(arg0.name);
            if (found?.cell.arrayValues) {
              const nulIdx = found.cell.arrayValues.indexOf(0);
              return { kind: 'num', num: nulIdx >= 0 ? nulIdx : found.cell.arrayValues.length };
            }
          }
          const s = arg0 ? evalExpr(arg0).str ?? '' : '';
          return { kind: 'num', num: s.length };
        }

        // User-defined function
        const fnDef = funcs.get(callee);
        if (!fnDef) throw new Error(`Unknown function '${callee}'`);
        const argVals = expr.args.map((a) => evalExpr(a));
        return callFunction(fnDef, argVals, expr.line, expr.args);
      }
    }
  };

  const declareVar = (frame: RuntimeFrame, decl: VarDeclStmt, silent = false) => {
    for (const d of decl.declarations) {
      const elemBytes = typeSizeBytes(decl.baseType, d.pointerDepth);
      const isArr = !!(d.arraySize || d.isUnsizedArray);
      let arrayValues: number[] | undefined;
      let bytes = elemBytes;
      let initVal: CVal = { kind: 'num', num: 0, isFloat: decl.baseType === 'float' || decl.baseType === 'double' };
      let alias: VariableCell['alias'];

      if (isArr) {
        let count = 0;
        if (d.arraySize) {
          count = Math.max(0, Math.min(4096, Math.trunc(evalExpr(d.arraySize).num)));
        } else if (d.initList) {
          count = d.initList.length;
        }
        arrayValues = new Array(count).fill(0);
        if (d.initList) {
          for (let k = 0; k < Math.min(d.initList.length, count); k++) {
            arrayValues[k] = evalExpr(d.initList[k]).num;
          }
        }
        bytes = Math.max(elemBytes, count * elemBytes);
        bumpOp(ops, 'memoryOps');
      } else if (d.init) {
        initVal = evalExpr(d.init);
        if (initVal.ptrHeapId !== undefined) {
          alias = { kind: 'heap', heapId: initVal.ptrHeapId };
        }
        bumpOp(ops, 'assignments');
      }

      const addr = nextAddr;
      nextAddr += bytes;
      const typeStr = `${decl.baseType}${'*'.repeat(d.pointerDepth)}${isArr ? `[${arrayValues?.length ?? 0}]` : ''}`;
      const cell: VariableCell = {
        name: d.name,
        type: typeStr,
        baseType: decl.baseType,
        pointerDepth: d.pointerDepth,
        isArray: isArr,
        arrayValues,
        value: coerce(initVal, decl.baseType, d.pointerDepth),
        bytes,
        address: addr,
        changed: true,
        alias,
      };
      frame.vars.set(d.name, cell);
      if (!frame.varOrder.includes(d.name)) frame.varOrder.push(d.name);
      frame.scopes[frame.scopes.length - 1]?.push(d.name);
      frame.frameBytes += bytes;

      if (!silent) {
        const valText = isArr
          ? `[${arrayValues?.slice(0, 8).join(', ') ?? ''}${(arrayValues?.length ?? 0) > 8 ? ', …' : ''}]`
          : initVal.kind === 'ptr'
          ? (initVal.ptrName ? `&${initVal.ptrName}` : fmtAddr(initVal.ptrAddr ?? 0))
          : fmtNum(cell.value.num, cell.value.isFloat);
        recordStep(
          'decl',
          decl.line,
          'decl',
          `Allocate ${typeStr} ${d.name} (${bytes} B on stack) = ${valText}.`,
          { expressionEval: `${d.name} = ${valText}` }
        );
      }
    }
  };

  const execStmt = (stmt: StmtNode, frame: RuntimeFrame): void => {
    if (++guardCounter > maxGuards) {
      truncated = true;
      throw new Error('Execution step limit reached (possible infinite loop or huge recursion).');
    }
    frame.line = stmt.line;

    switch (stmt.kind) {
      case 'Empty':
        return;
      case 'Block': {
        const scopeVars: string[] = [];
        frame.scopes.push(scopeVars);
        try {
          for (const s of stmt.statements) {
            execStmt(s, frame);
          }
        } finally {
          const popped = frame.scopes.pop() ?? [];
          for (const name of popped) {
            const c = frame.vars.get(name);
            if (c) {
              frame.frameBytes -= c.bytes;
              frame.vars.delete(name);
              frame.varOrder = frame.varOrder.filter((n) => n !== name);
            }
          }
        }
        return;
      }
      case 'VarDecl':
        declareVar(frame, stmt);
        return;
      case 'ExprStmt': {
        const exprText = exprToString(stmt.expr);
        const alreadyLoggedIO =
          stmt.expr.kind === 'Call' &&
          (stmt.expr.callee === 'printf' || stmt.expr.callee === 'scanf' || stmt.expr.callee === 'puts' || stmt.expr.callee === 'putchar');
        const val = evalExpr(stmt.expr);
        if (!alreadyLoggedIO) {
          recordStep(
            stmt.expr.kind === 'Call' ? 'call' : 'assign',
            stmt.line,
            stmt.expr.kind === 'Call' ? 'call' : 'assign',
            `Execute ${exprText} → ${val.kind === 'ptr' ? (val.ptrName ? `&${val.ptrName}` : fmtAddr(val.ptrAddr ?? 0)) : fmtNum(val.num, val.isFloat)}.`,
            { expressionEval: `${exprText} → ${fmtNum(val.num, val.isFloat)}` }
          );
        }
        return;
      }
      case 'If': {
        const condText = exprToString(stmt.cond);
        const condVal = evalExpr(stmt.cond);
        const taken = condVal.num !== 0;
        recordStep(
          'condition',
          stmt.line,
          'cond',
          `Check (${condText}) → ${taken ? 'TRUE — taking True branch' : stmt.elseBranch ? 'FALSE — taking Else branch' : 'FALSE — skipping if block'}.`,
          { expressionEval: `${condText} → ${taken ? 'true' : 'false'}`, edgeLabel: taken ? 'T' : 'F' }
        );
        if (taken) {
          execStmt(stmt.thenBranch, frame);
        } else if (stmt.elseBranch) {
          execStmt(stmt.elseBranch, frame);
        }
        return;
      }
      case 'For': {
        const scopeVars: string[] = [];
        frame.scopes.push(scopeVars);
        try {
          if (stmt.init) {
            if (stmt.init.kind === 'VarDecl') {
              declareVar(frame, stmt.init);
            } else {
              const initText = exprToString(stmt.init);
              const val = evalExpr(stmt.init);
              recordStep('assign', stmt.line, 'decl', `Loop init: ${initText} (${fmtNum(val.num, val.isFloat)}).`, {
                expressionEval: initText,
              });
            }
          }
          let iter = 0;
          while (true) {
            const condOk = stmt.cond ? evalExpr(stmt.cond).num !== 0 : true;
            const condText = stmt.cond ? exprToString(stmt.cond) : 'true';
            recordStep(
              'condition',
              stmt.line,
              'cond',
              condOk
                ? `Check (${condText}) → TRUE — entering loop iteration #${iter + 1}.`
                : `Check (${condText}) → FALSE — exiting loop after ${iter} iteration(s).`,
              { expressionEval: `${condText} → ${condOk ? 'true' : 'false'}`, edgeLabel: condOk ? 'T' : 'F' }
            );
            if (!condOk) break;
            iter++;
            bumpOp(ops, 'loopIterations');
            let broke = false;
            try {
              execStmt(stmt.body, frame);
            } catch (sig) {
              if (sig instanceof BreakSignal) broke = true;
              else if (!(sig instanceof ContinueSignal)) throw sig;
            }
            if (broke) break;
            if (stmt.update) {
              const upText = exprToString(stmt.update);
              const upVal = evalExpr(stmt.update);
              recordStep(
                'loop_update',
                stmt.line,
                'update',
                `Loop step: ${upText} (now ${fmtNum(upVal.num, upVal.isFloat)}). Repeat condition check.`,
                { expressionEval: upText, edgeLabel: 'repeat' }
              );
            }
          }
        } finally {
          const popped = frame.scopes.pop() ?? [];
          for (const name of popped) {
            const c = frame.vars.get(name);
            if (c) {
              frame.frameBytes -= c.bytes;
              frame.vars.delete(name);
              frame.varOrder = frame.varOrder.filter((n) => n !== name);
            }
          }
        }
        return;
      }
      case 'While': {
        let iter = 0;
        while (true) {
          const condText = exprToString(stmt.cond);
          const condOk = evalExpr(stmt.cond).num !== 0;
          recordStep(
            'condition',
            stmt.line,
            'cond',
            condOk
              ? `Check (${condText}) → TRUE — loop iteration #${iter + 1}.`
              : `Check (${condText}) → FALSE — exit while loop after ${iter} iteration(s).`,
            { expressionEval: `${condText} → ${condOk ? 'true' : 'false'}`, edgeLabel: condOk ? 'T' : 'F' }
          );
          if (!condOk) break;
          iter++;
          bumpOp(ops, 'loopIterations');
          try {
            execStmt(stmt.body, frame);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (!(sig instanceof ContinueSignal)) throw sig;
          }
        }
        return;
      }
      case 'DoWhile': {
        let iter = 0;
        do {
          iter++;
          bumpOp(ops, 'loopIterations');
          try {
            execStmt(stmt.body, frame);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (!(sig instanceof ContinueSignal)) throw sig;
          }
          const condText = exprToString(stmt.cond);
          const condOk = evalExpr(stmt.cond).num !== 0;
          recordStep('condition', stmt.line, 'cond', `Check (${condText}) → ${condOk ? 'TRUE — repeat' : 'FALSE — exit'}.`, {
            edgeLabel: condOk ? 'T' : 'F',
          });
          if (!condOk) break;
        } while (true);
        return;
      }
      case 'Switch': {
        const val = evalExpr(stmt.expr).num;
        let matched = false;
        try {
          for (const c of stmt.cases) {
            if (!matched && c.value !== null && evalExpr(c.value).num === val) matched = true;
            if (!matched && c.value === null) matched = true;
            if (matched) {
              for (const s of c.statements) execStmt(s, frame);
            }
          }
        } catch (sig) {
          if (!(sig instanceof BreakSignal)) throw sig;
        }
        return;
      }
      case 'Return': {
        const val = stmt.value ? evalExpr(stmt.value) : { kind: 'num' as const, num: 0 };
        recordStep(
          'return',
          stmt.line,
          'return',
          `Return ${stmt.value ? fmtNum(val.num, val.isFloat) : 'void'} from ${frame.functionName}().`,
          { expressionEval: `return ${fmtNum(val.num, val.isFloat)}` }
        );
        throw new ReturnSignal(val);
      }
      case 'Break':
        throw new BreakSignal();
      case 'Continue':
        throw new ContinueSignal();
    }
  };

  const callFunction = (
    fnDef: FunctionDef,
    argVals: CVal[],
    callLine: number,
    argExprs?: ExprNode[]
  ): CVal => {
    if (frames.length > 256) {
      throw new Error('Stack overflow protection triggered (recursion depth > 256).');
    }
    const parentFrame = frames[frames.length - 1];
    const argsStr = argVals
      .map((v, idx) =>
        v.kind === 'ptr' ? (v.ptrName ?? fmtAddr(v.ptrAddr ?? 0)) : fmtNum(v.num, v.isFloat || fnDef.params[idx]?.type.base === 'double')
      )
      .join(', ');

    const callNodeId = nextCallNodeId++;
    if (parentFrame) {
      const parentNode = callTree.find((n) => n.id === parentFrame.callNodeId);
      if (parentNode && parentNode.status === 'active') parentNode.status = 'waiting';
    }
    callTree.push({
      id: callNodeId,
      parentId: parentFrame?.callNodeId ?? null,
      label: `${fnDef.name}(${argsStr})`,
      functionName: fnDef.name,
      args: argsStr,
      depth: frames.length,
      status: 'active',
    });

    const frame: RuntimeFrame = {
      id: nextFrameId++,
      functionName: fnDef.name,
      argsStr,
      line: fnDef.line,
      vars: new Map(),
      varOrder: [],
      scopes: [[]],
      frameBytes: 0,
      callNodeId,
    };

    // Bind params
    for (let i = 0; i < fnDef.params.length; i++) {
      const p = fnDef.params[i];
      const v = argVals[i] ?? { kind: 'num' as const, num: 0 };
      const bytes = p.isArray ? 8 : typeSizeBytes(p.type.base, p.type.pointerDepth);
      const addr = nextAddr;
      nextAddr += bytes;
      let alias: VariableCell['alias'];
      if (p.isArray && argExprs?.[i]?.kind === 'Identifier' && parentFrame) {
        const argName = (argExprs[i] as { name: string }).name;
        const found = lookupVar(argName);
        if (found?.frame) {
          alias = { kind: 'var', frame: found.frame, name: argName };
        } else if (found?.cell.alias?.kind === 'heap') {
          alias = found.cell.alias;
        }
      }
      const cell: VariableCell = {
        name: p.name,
        type: `${p.type.base}${'*'.repeat(p.type.pointerDepth)}${p.isArray ? '[]' : ''}`,
        baseType: p.type.base,
        pointerDepth: p.type.pointerDepth,
        isArray: false,
        value: v,
        bytes,
        address: addr,
        changed: true,
        alias,
      };
      frame.vars.set(p.name, cell);
      frame.varOrder.push(p.name);
      frame.frameBytes += bytes;
    }

    frames.push(frame);
    bumpOp(ops, 'functionCalls');
    updatePeaks();

    recordStep(
      frames.length === 1 ? 'start' : 'call',
      fnDef.line,
      'start',
      frames.length === 1
        ? `Start execution at main(). Stack frame created.`
        : `Call ${fnDef.name}(${argsStr}) — pushed new stack frame (depth ${frames.length}).`,
      { expressionEval: `${fnDef.name}(${argsStr})` }
    );

    let retVal: CVal = { kind: 'num', num: 0 };
    try {
      execStmt(fnDef.body, frame);
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        retVal = sig.value;
      } else {
        throw sig;
      }
    } finally {
      frames.pop();
      const myNode = callTree.find((n) => n.id === callNodeId);
      if (myNode) {
        myNode.status = 'done';
        myNode.returnValue = fmtNum(retVal.num, retVal.isFloat);
      }
      if (parentFrame) {
        const parentNode = callTree.find((n) => n.id === parentFrame.callNodeId);
        if (parentNode) parentNode.status = 'active';
      }
    }
    return retVal;
  };

  try {
    // Initialize global variables and arrays before entering main()
    for (const g of program.globals) {
      for (const d of g.declarations) {
        const elemBytes = typeSizeBytes(g.baseType, d.pointerDepth);
        const isArr = !!(d.arraySize || d.isUnsizedArray);
        let arrayValues: number[] | undefined;
        let bytes = elemBytes;
        let initVal: CVal = { kind: 'num', num: 0, isFloat: g.baseType === 'float' || g.baseType === 'double' };
        if (isArr) {
          let count = 0;
          if (d.arraySize) count = Math.max(0, Math.min(4096, Math.trunc(evalExpr(d.arraySize).num)));
          else if (d.initList) count = d.initList.length;
          arrayValues = new Array(count).fill(0);
          if (d.initList) {
            for (let k = 0; k < Math.min(d.initList.length, count); k++) {
              arrayValues[k] = evalExpr(d.initList[k]).num;
            }
          }
          bytes = Math.max(elemBytes, count * elemBytes);
        } else if (d.init) {
          initVal = evalExpr(d.init);
        }
        const addr = nextAddr;
        nextAddr += bytes;
        globalVars.set(d.name, {
          name: d.name,
          type: `${g.baseType}${'*'.repeat(d.pointerDepth)}${isArr ? `[${arrayValues?.length ?? 0}]` : ''}`,
          baseType: g.baseType,
          pointerDepth: d.pointerDepth,
          isArray: isArr,
          arrayValues,
          value: coerce(initVal, g.baseType, d.pointerDepth),
          bytes,
          address: addr,
          changed: false,
        });
      }
    }

    const ret = callFunction(mainFn, [], mainFn.line);
    exitCode = Math.trunc(ret.num);
    recordStep('end', mainFn.endLine, 'end', `Program finished with exit code ${exitCode}. Peak memory: ${peakBytes} B, Total ops: ${ops.total}.`, {
      nodeIdOverride: resolveNodeId('main', mainFn.endLine, 'end'),
    });
    return {
      ok: true,
      steps,
      stdout,
      exitCode,
      ops,
      peakBytes,
      peakCallDepth,
      truncated,
      missingInputs,
      promptStdout: missingInputs > 0 ? promptStdout : undefined,
    };
  } catch (err) {
    if (err instanceof ExitSignal) {
      exitCode = err.code;
      recordStep('end', frames[frames.length - 1]?.line ?? 1, 'end', `Program exited with code ${exitCode}.`);
      return { ok: true, steps, stdout, exitCode, ops, peakBytes, peakCallDepth, truncated };
    }
    const msg = err instanceof Error ? err.message : String(err);
    const activeLine = frames[frames.length - 1]?.line ?? 1;
    recordStep('error', activeLine, 'any', `Runtime note: ${msg}`);
    return {
      ok: false,
      steps,
      stdout,
      exitCode: null,
      ops,
      peakBytes,
      peakCallDepth,
      truncated,
      error: msg,
      errorLine: activeLine,
    };
  }
}
