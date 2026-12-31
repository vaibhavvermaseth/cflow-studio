import { Diagnostic, GCCBridgeStatus, LanguageId, OpCounts, StackFrameSnapshot, TraceStep } from '../types';

export interface GCCBridgeRawStep {
  line: number;
  func: string;
  frames: { level: number; func: string; file: string; line: number }[];
  vars: { name: string; type: string; value: string; bytes: number }[];
}

export interface GCCBridgeResponse {
  ok: boolean;
  compileError?: boolean;
  runtimeLabel?: string;
  gccVersion?: string;
  gdbVersion?: string;
  diagnostics?: Diagnostic[];
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  killed?: boolean;
  rawSteps?: GCCBridgeRawStep[];
  truncated?: boolean;
  missingInputs?: number;
  promptStdout?: string;
  durationMs?: number;
  error?: string;
}

export async function checkGCCBridge(bridgeUrl: string): Promise<GCCBridgeStatus> {
  const base = bridgeUrl.replace(/\/+$/, '');
  const url = base ? `${base}/api/gcc/health` : '/api/gcc/health';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { available: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return {
      available: !!data.available,
      gccVersion: data.gccVersion,
      gppVersion: data.gppVersion,
      gdbVersion: data.gdbVersion,
      pythonVersion: data.pythonVersion,
      nodeVersion: data.nodeVersion,
      javaVersion: data.javaVersion,
      languages: data.languages,
      error: data.error,
    };
  } catch {
    return { available: false, error: 'Bridge unreachable (offline / Android uses built-in engine)' };
  }
}

export async function callGCCBridge(
  code: string,
  stdin: string,
  bridgeUrl: string,
  maxSteps = 140,
  language: LanguageId = 'c'
): Promise<GCCBridgeResponse | null> {
  const base = bridgeUrl.replace(/\/+$/, '');
  const url = base ? `${base}/api/gcc/trace` : '/api/gcc/trace';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, stdin, maxSteps, language }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as GCCBridgeResponse;
  } catch {
    return null;
  }
}

/**
 * Converts real GDB MI step captures into the exact same TraceStep format
 * used by our flowchart renderer, memory byte meter, and playback bar.
 */
export function normalizeGCCSteps(
  rawSteps: GCCBridgeRawStep[],
  codeLines: string[],
  lineToNode: Record<string, string>,
  finalStdout: string,
  runtimeTag = 'Runtime'
): TraceStep[] {
  const steps: TraceStep[] = [];
  const ops: OpCounts = {
    assignments: 0,
    comparisons: 0,
    arithmetic: 0,
    logical: 0,
    loopIterations: 0,
    functionCalls: 0,
    ioOps: 0,
    memoryOps: 0,
    total: 0,
  };
  let prevNodeId: string | null = null;
  let peakBytes = 0;
  let peakDepth = 1;
  let prevVarVals: Record<string, string> = {};
  const seenLines = new Map<string, number>();

  for (let i = 0; i < rawSteps.length; i++) {
    const raw = rawSteps[i];
    const lineText = (codeLines[raw.line - 1] ?? '').trim();
    const fn = raw.func || 'main';
    const isCond = /^(if|elif|for|while)\b/.test(lineText);
    const isIO = /\b(printf|fprintf|scanf|puts|putchar|cout|cin|System\.out|console\.log|print)\s*\(/.test(lineText);
    const isRet = /^return\b/.test(lineText);
    const tag = isCond ? 'cond' : isIO ? 'io' : isRet ? 'return' : 'any';

    if (isCond) { ops.comparisons++; ops.total++; }
    if (/[+\-*/%]/.test(lineText)) { ops.arithmetic++; ops.total++; }
    if (/(?<!=)=(?!=)/.test(lineText)) { ops.assignments++; ops.total++; }
    if (isIO) { ops.ioOps++; ops.total++; }
    const lineKey = `${fn}:${raw.line}`;
    seenLines.set(lineKey, (seenLines.get(lineKey) ?? 0) + 1);
    if (isCond && (seenLines.get(lineKey) ?? 0) > 1) {
      ops.loopIterations++;
      ops.total++;
    }
    const prevFn = i > 0 ? (rawSteps[i - 1].func || 'main') : fn;
    const enteredFn = i > 0 && (raw.frames.length > rawSteps[i - 1].frames.length || fn !== prevFn);
    if (enteredFn) {
      ops.functionCalls++;
      ops.total++;
    }

    const nodeId =
      lineToNode[`${fn}:${raw.line}:${tag}`] ??
      lineToNode[`${fn}:${raw.line}:any`] ??
      `${fn}_n1`;

    const diffs: string[] = [];
    const vars = raw.vars.map((v, idx) => {
      const key = `${fn}:${v.name}`;
      const oldVal = prevVarVals[key];
      const changed = oldVal !== v.value;
      if (changed && oldVal !== undefined && diffs.length < 2) {
        diffs.push(`${v.name}: ${oldVal} → ${v.value}`);
      } else if (oldVal === undefined && i > 0 && diffs.length < 2) {
        diffs.push(`${v.name} = ${v.value}`);
      }
      prevVarVals[key] = v.value;
      return {
        name: v.name,
        type: v.type,
        value: v.value,
        bytes: v.bytes,
        address: `0x${(0x7ff0 - idx * 8).toString(16)}`,
        changed,
      };
    });
    const frameBytes = vars.reduce((s, v) => s + v.bytes, 0);
    const depth = Math.max(1, raw.frames.length);
    const stackBytes = frameBytes + Math.max(0, depth - 1) * 16;
    if (stackBytes > peakBytes) peakBytes = stackBytes;
    if (depth > peakDepth) peakDepth = depth;

    const stack: StackFrameSnapshot[] =
      raw.frames.length > 0
        ? [...raw.frames].reverse().map((fr, idx, arr) => ({
            id: idx + 1,
            functionName: fr.func,
            args: '',
            line: fr.line,
            variables: idx === arr.length - 1 ? vars : [],
            frameBytes: idx === arr.length - 1 ? frameBytes : 16,
          }))
        : [
            {
              id: 1,
              functionName: fn,
              args: '',
              line: raw.line,
              variables: vars,
              frameBytes,
            },
          ];

    const event: TraceStep['event'] =
      i === 0 ? 'start' : isCond ? 'condition' : isIO ? 'io' : isRet ? 'return' : enteredFn ? 'call' : 'assign';

    const changeNote = diffs.length > 0 ? ` (${diffs.join(', ')})` : '';
    const fnNote = enteredFn ? `Entered ${fn}() — ` : '';
    const narration = lineText
      ? `[${runtimeTag}] ${fnNote}${lineText}${changeNote}`
      : `[${runtimeTag}] ${fnNote}Line ${raw.line} in ${fn}()${changeNote}`;

    steps.push({
      stepIndex: i,
      line: raw.line,
      functionName: fn,
      event,
      nodeId,
      prevNodeId,
      narration,
      expressionEval: diffs[0] ?? lineText.slice(0, 48),
      stdout: i === rawSteps.length - 1 ? finalStdout : '',
      ops: { ...ops },
      stack,
      stackBytes,
      heapBytes: 0,
      totalBytes: stackBytes,
      peakBytes,
      callDepth: depth,
      peakCallDepth: peakDepth,
      callTree: [],
      activeCallNodeId: null,
    });
    prevNodeId = nodeId;
  }

  return steps;
}
