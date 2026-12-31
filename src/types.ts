export type LanguageId = 'c' | 'cpp' | 'java' | 'javascript' | 'python';
export type RuntimeBackend = 'builtin' | 'gcc' | 'native';

export interface OpCounts {
  assignments: number;
  comparisons: number;
  arithmetic: number;
  logical: number;
  loopIterations: number;
  functionCalls: number;
  ioOps: number;
  memoryOps: number;
  total: number;
}

export interface VariableSnapshot {
  name: string;
  type: string;
  value: string;
  bytes: number;
  address: string;
  changed?: boolean;
  isArray?: boolean;
  arrayValues?: string[];
  pointerTarget?: string;
}

export interface StackFrameSnapshot {
  id: number;
  functionName: string;
  args: string;
  line: number;
  variables: VariableSnapshot[];
  frameBytes: number;
}

export interface CallTreeNode {
  id: number;
  parentId: number | null;
  label: string;
  functionName: string;
  args: string;
  depth: number;
  returnValue?: string;
  status: 'active' | 'waiting' | 'done';
}

export interface TraceStep {
  stepIndex: number;
  line: number;
  functionName: string;
  event:
    | 'start'
    | 'decl'
    | 'assign'
    | 'condition'
    | 'loop_update'
    | 'io'
    | 'call'
    | 'return'
    | 'end'
    | 'error';
  nodeId: string;
  prevNodeId: string | null;
  edgeLabel?: string;
  expressionEval?: string;
  narration: string;
  stdout: string;
  ops: OpCounts;
  stack: StackFrameSnapshot[];
  stackBytes: number;
  heapBytes: number;
  totalBytes: number;
  peakBytes: number;
  callDepth: number;
  peakCallDepth: number;
  callTree: CallTreeNode[];
  activeCallNodeId: number | null;
}

export type FlowNodeShape =
  | 'start'
  | 'end'
  | 'process'
  | 'decision'
  | 'io'
  | 'call'
  | 'return'
  | 'loop';

export interface FlowNode {
  id: string;
  shape: FlowNodeShape;
  label: string;
  sublabel?: string;
  line: number;
  endLine?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  funcName: string;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  path: string;
  labelX: number;
  labelY: number;
  kind?: 'normal' | 'true' | 'false' | 'loop_back' | 'break';
}

export interface FlowGraph {
  funcName: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  width: number;
  height: number;
}

export interface GrowthPoint {
  n: number;
  ops: number;
  peakBytes: number;
  peakDepth: number;
  calls: number;
}

export interface ComplexityReport {
  timeBigO: string;
  timeClass: string;
  timeFormula: string;
  timeSteps: string[];
  spaceBigO: string;
  spaceClass: string;
  spaceFormula: string;
  spaceSteps: string[];
  maxLoopDepth: number;
  hasRecursion: boolean;
  recursionPattern: 'none' | 'linear' | 'branching';
  hasDynamicOrNArray: boolean;
  inputVarName: string | null;
  growthSamples: GrowthPoint[];
  referenceCurves: {
    label: string;
    bigO: string;
    color: string;
    points: { n: number; value: number }[];
  }[];
  summary: string;
}

export interface Diagnostic {
  line: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: 'parser' | 'runtime' | 'gcc' | 'gdb';
}

export interface TraceResult {
  ok: boolean;
  backend: RuntimeBackend;
  backendLabel: string;
  code: string;
  steps: TraceStep[];
  flowgraphs: Record<string, FlowGraph>;
  mainFlowgraph: FlowGraph;
  stdout: string;
  exitCode: number | null;
  diagnostics: Diagnostic[];
  complexity: ComplexityReport;
  truncated?: boolean;
  missingInputs?: number;
  promptStdout?: string;
  durationMs: number;
  error?: string;
}

export interface ProblemEntry {
  id: string;
  title: string;
  category: 'math' | 'loops' | 'arrays' | 'searching' | 'sorting' | 'pointers' | 'recursion';
  difficulty: 'Beginner' | 'Intermediate';
  promptExamples: string[];
  keywords: string[];
  defaultStdin: string;
  code: string;
  expectedTime: string;
  expectedSpace: string;
  teachingSummary: string;
  comparePairId?: string;
}

export type GenerationTier = 'tier1-bank' | 'tier2-ai' | 'tier3-direct';

export interface GenerationResult {
  tier: GenerationTier;
  tierLabel: string;
  title: string;
  code: string;
  stdin: string;
  problemId?: string;
  teachingSummary?: string;
  expectedTime?: string;
  expectedSpace?: string;
  comparePairId?: string;
  warning?: string;
  error?: string;
}

export interface AISettings {
  provider: 'openai-compatible' | 'gemini';
  endpoint: string;
  model: string;
  apiKey: string;
}

export interface GCCBridgeStatus {
  available: boolean;
  gccVersion?: string;
  gppVersion?: string;
  gdbVersion?: string;
  pythonVersion?: string;
  nodeVersion?: string;
  javaVersion?: string;
  languages?: Partial<Record<LanguageId, boolean>>;
  error?: string;
}

export interface AppSettings {
  preferGCC: boolean;
  bridgeUrl: string;
  stdin: string;
  ai: AISettings;
}
