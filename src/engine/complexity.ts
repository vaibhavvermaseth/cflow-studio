import { ComplexityReport, GrowthPoint, OpCounts } from '../types';
import { interpretC } from './interpreter';
import { ExprNode, FunctionDef, ProgramNode, StmtNode } from './parser';

interface StaticStats {
  maxLoopDepth: number;
  hasLogLoop: boolean;
  hasRecursion: boolean;
  recursionPattern: 'none' | 'linear' | 'branching';
  hasVariableArray: boolean;
  hasMalloc: boolean;
  inputVarName: string | null;
  callsPerRecursiveFn: number;
}

function countSelfCalls(stmt: StmtNode | ExprNode | undefined, fnName: string): number {
  if (!stmt || typeof stmt !== 'object') return 0;
  let count = 0;
  const walkExpr = (e?: ExprNode): void => {
    if (!e) return;
    switch (e.kind) {
      case 'Call':
        if (e.callee === fnName) count++;
        for (const a of e.args) walkExpr(a);
        break;
      case 'Binary':
      case 'Logical':
        walkExpr(e.left);
        walkExpr(e.right);
        break;
      case 'Assign':
        walkExpr(e.left);
        walkExpr(e.right);
        break;
      case 'Ternary':
        walkExpr(e.cond);
        walkExpr(e.consequent);
        walkExpr(e.alternate);
        break;
      case 'Unary':
      case 'Update':
        walkExpr(e.arg);
        break;
      case 'Cast':
        walkExpr(e.expr);
        break;
      case 'Index':
        walkExpr(e.array);
        walkExpr(e.index);
        break;
      case 'Member':
        walkExpr(e.object);
        break;
      case 'Sizeof':
        walkExpr(e.expr);
        break;
    }
  };
  const walkStmt = (s?: StmtNode): void => {
    if (!s) return;
    switch (s.kind) {
      case 'Block': s.statements.forEach(walkStmt); break;
      case 'VarDecl':
        s.declarations.forEach((d) => {
          walkExpr(d.init);
          d.initList?.forEach(walkExpr);
        });
        break;
      case 'ExprStmt': walkExpr(s.expr); break;
      case 'Return': walkExpr(s.value); break;
      case 'If': walkExpr(s.cond); walkStmt(s.thenBranch); walkStmt(s.elseBranch); break;
      case 'For':
        if (s.init) {
          if (s.init.kind === 'VarDecl') walkStmt(s.init);
          else walkExpr(s.init);
        }
        walkExpr(s.cond);
        walkExpr(s.update);
        walkStmt(s.body);
        break;
      case 'While':
      case 'DoWhile':
        walkExpr(s.cond);
        walkStmt(s.body);
        break;
      case 'Switch':
        walkExpr(s.expr);
        s.cases.forEach((c) => c.statements.forEach(walkStmt));
        break;
    }
  };
  if ('statements' in stmt || ['VarDecl', 'ExprStmt', 'If', 'For', 'While', 'DoWhile', 'Switch', 'Return'].includes(stmt.kind)) {
    walkStmt(stmt as StmtNode);
  } else {
    walkExpr(stmt as ExprNode);
  }
  return count;
}

function isLogarithmicLoop(stmt: StmtNode): boolean {
  if (stmt.kind === 'For' && stmt.update) {
    if (stmt.update.kind === 'Assign' && (stmt.update.op === '*=' || stmt.update.op === '/=')) return true;
    if (
      stmt.update.kind === 'Assign' &&
      stmt.update.op === '=' &&
      stmt.update.right.kind === 'Binary' &&
      (stmt.update.right.op === '*' || stmt.update.right.op === '/')
    ) return true;
  }
  if (stmt.kind === 'While' && stmt.body.kind === 'Block') {
    const bodyText = JSON.stringify(stmt.body);
    if (bodyText.includes('"/="') || bodyText.includes('"*="') || (bodyText.includes('mid') && bodyText.includes('low') && bodyText.includes('high'))) {
      return true;
    }
  }
  return false;
}

function analyzeStatic(program: ProgramNode): StaticStats {
  let maxLoopDepth = 0;
  let hasLogLoop = false;
  let hasRecursion = false;
  let callsPerRecursiveFn = 0;
  let hasVariableArray = false;
  let hasMalloc = false;
  let inputVarName: string | null = null;

  const detectInputVar = (fn: FunctionDef) => {
    const findInStmt = (s: StmtNode) => {
      if (s.kind === 'VarDecl') {
        for (const d of s.declarations) {
          if (['n', 'num', 'size', 'len', 'terms', 'count'].includes(d.name) && !inputVarName) {
            inputVarName = d.name;
          }
          if (d.arraySize && d.arraySize.kind === 'Identifier') hasVariableArray = true;
        }
      }
      if (s.kind === 'Block') s.statements.forEach(findInStmt);
      if (s.kind === 'For') {
        if (s.init?.kind === 'VarDecl') findInStmt(s.init);
        findInStmt(s.body);
      }
      if (s.kind === 'If') {
        findInStmt(s.thenBranch);
        if (s.elseBranch) findInStmt(s.elseBranch);
      }
      if (s.kind === 'While' || s.kind === 'DoWhile') findInStmt(s.body);
    };
    findInStmt(fn.body);
  };

  const walkLoops = (s: StmtNode, depth: number) => {
    if (s.kind === 'For' || s.kind === 'While' || s.kind === 'DoWhile') {
      const nextDepth = depth + 1;
      if (nextDepth > maxLoopDepth) maxLoopDepth = nextDepth;
      if (isLogarithmicLoop(s)) hasLogLoop = true;
      walkLoops(s.body, nextDepth);
      return;
    }
    if (s.kind === 'Block') s.statements.forEach((c) => walkLoops(c, depth));
    if (s.kind === 'If') {
      walkLoops(s.thenBranch, depth);
      if (s.elseBranch) walkLoops(s.elseBranch, depth);
    }
    if (s.kind === 'Switch') s.cases.forEach((c) => c.statements.forEach((st) => walkLoops(st, depth)));
    if (s.kind === 'VarDecl' && JSON.stringify(s).includes('"malloc"')) hasMalloc = true;
    if (s.kind === 'ExprStmt' && JSON.stringify(s).includes('"malloc"')) hasMalloc = true;
  };

  for (const fn of program.functions) {
    detectInputVar(fn);
    walkLoops(fn.body, 0);
    const selfCalls = countSelfCalls(fn.body, fn.name);
    if (selfCalls > 0) {
      hasRecursion = true;
      callsPerRecursiveFn = Math.max(callsPerRecursiveFn, selfCalls);
    }
  }

  return {
    maxLoopDepth,
    hasLogLoop,
    hasRecursion,
    recursionPattern: !hasRecursion ? 'none' : callsPerRecursiveFn >= 2 ? 'branching' : 'linear',
    hasVariableArray,
    hasMalloc,
    inputVarName,
    callsPerRecursiveFn,
  };
}

/**
 * Empirically executes a modified copy of the program with different values of `n`
 * so the complexity tutor can plot REAL measured operations & stack bytes!
 */
function sampleGrowth(
  program: ProgramNode,
  stats: StaticStats,
  stdin: string
): GrowthPoint[] {
  const candidates =
    stats.recursionPattern === 'branching'
      ? [2, 3, 4, 5, 6, 7]
      : [3, 5, 8, 12, 16];

  const varName = stats.inputVarName;
  if (!varName) return [];

  const points: GrowthPoint[] = [];

  for (const n of candidates) {
    // Deep clone AST and patch the top-level main decl for `varName = n`
    const clone: ProgramNode = JSON.parse(JSON.stringify(program));
    const mainFn = clone.functions.find((f) => f.name === 'main');
    if (!mainFn) break;
    let patched = false;
    const patchStmt = (s: StmtNode) => {
      if (patched) return;
      if (s.kind === 'VarDecl') {
        for (const d of s.declarations) {
          if (d.name === varName && d.init && d.init.kind === 'Number') {
            d.init.value = n;
            d.init.raw = String(n);
            patched = true;
            return;
          }
        }
      }
      if (s.kind === 'Block') s.statements.forEach(patchStmt);
    };
    patchStmt(mainFn.body);
    if (!patched) break;

    const run = interpretC(clone, { stdin, collectSteps: false, maxSteps: 100 });
    if (run.ok && !run.truncated) {
      points.push({
        n,
        ops: run.ops.total,
        peakBytes: run.peakBytes,
        peakDepth: run.peakCallDepth,
        calls: run.ops.functionCalls,
      });
    }
  }
  return points;
}

function buildReferenceCurves(points: GrowthPoint[]): ComplexityReport['referenceCurves'] {
  if (points.length === 0) return [];
  const baseN = points[0].n;
  const baseOps = Math.max(1, points[0].ops);
  const scale = (fn: (x: number) => number) => {
    const f0 = Math.max(0.01, fn(baseN));
    return points.map((p) => ({
      n: p.n,
      value: Math.round((fn(p.n) / f0) * baseOps),
    }));
  };
  return [
    { label: 'O(1)', bigO: 'O(1)', color: '#34d399', points: scale(() => 1) },
    { label: 'O(log n)', bigO: 'O(log n)', color: '#22d3ee', points: scale((x) => Math.log2(x + 1)) },
    { label: 'O(n)', bigO: 'O(n)', color: '#38bdf8', points: scale((x) => x) },
    { label: 'O(n²)', bigO: 'O(n²)', color: '#f59e0b', points: scale((x) => x * x) },
    { label: 'O(2ⁿ)', bigO: 'O(2ⁿ)', color: '#f43f5e', points: scale((x) => Math.pow(2, Math.min(x, 12))) },
  ];
}

export function analyzeComplexity(
  program: ProgramNode,
  actualOps: OpCounts,
  actualPeakBytes: number,
  actualPeakDepth: number,
  stdin = ''
): ComplexityReport {
  const stats = analyzeStatic(program);
  const growthSamples = sampleGrowth(program, stats, stdin);

  // Determine Time Big-O
  let timeBigO = 'O(1)';
  let timeClass = 'Constant';
  let timeFormula = `T(n) ≈ ${actualOps.total} (fixed)`;
  const timeSteps: string[] = [];

  if (stats.recursionPattern === 'branching') {
    timeBigO = 'O(2ⁿ)';
    timeClass = 'Exponential';
    timeFormula = 'T(n) = T(n-1) + T(n-2) + c  ⇒  ≈ φⁿ';
    timeSteps.push(
      `Function calls itself ${stats.callsPerRecursiveFn}× per call (branching recursion tree).`,
      'Each level roughly doubles the number of recursive calls until reaching the base case.',
      `This run executed ${actualOps.functionCalls} function call(s) and ${actualOps.total} total ops.`,
      'Growth doubles whenever n increases by 1 → O(2ⁿ) Exponential Time.'
    );
  } else if (stats.recursionPattern === 'linear') {
    timeBigO = 'O(n)';
    timeClass = 'Linear (recursive)';
    timeFormula = 'T(n) = T(n-1) + c';
    timeSteps.push(
      'Function calls itself once per invocation, shrinking the problem by 1 each time.',
      `This run executed ${actualOps.functionCalls} call(s) and ${actualOps.total} total ops.`,
      'Summing constant work c across n recursive steps → c·n → drop constant → O(n).'
    );
  } else if (stats.maxLoopDepth >= 2) {
    timeBigO = 'O(n²)';
    timeClass = 'Quadratic';
    timeFormula = 'T(n) ≈ c₁·n² + c₂·n + c₃';
    timeSteps.push(
      `Detected nested loops of depth ${stats.maxLoopDepth}.`,
      'Inner loop runs for each iteration of the outer loop (≈ n × n iterations).',
      `This run logged ${actualOps.loopIterations} total loop iterations and ${actualOps.comparisons} comparisons.`,
      'Drop lower terms and constants → O(n²) Quadratic Time.'
    );
  } else if (stats.maxLoopDepth === 1 && stats.hasLogLoop) {
    timeBigO = 'O(log n)';
    timeClass = 'Logarithmic';
    timeFormula = 'T(n) ≈ c·log₂(n) + d';
    timeSteps.push(
      'Single loop cuts the remaining search space / counter by a constant factor each iteration.',
      `Only ${actualOps.loopIterations} iteration(s) ran for this input.`,
      'Drop constants → O(log n) Logarithmic Time.'
    );
  } else if (stats.maxLoopDepth === 1) {
    const iters = Math.max(1, actualOps.loopIterations);
    const bodyCost = Math.max(1, Math.round((actualOps.total - 4) / iters));
    timeBigO = 'O(n)';
    timeClass = 'Linear';
    timeFormula = `T(n) ≈ ${bodyCost}·n + 4`;
    timeSteps.push(
      'Detected a single loop running proportional to input size n with O(1) work per step.',
      `Measured ${actualOps.loopIterations} iteration(s), ${actualOps.arithmetic} arithmetic ops, ${actualOps.assignments} assignments, ${actualOps.comparisons} comparisons.`,
      `Formula: T(n) ≈ ${bodyCost}·n + 4 (where 4 covers setup + exit).`,
      `Drop constant (+4) and multiplier (${bodyCost}×) → O(n) Linear Time.`
    );
  } else {
    timeSteps.push(
      'No loops or recursion detected — every statement runs at most once.',
      `Total primitive operations executed: ${actualOps.total}.`,
      'Runtime does not grow with input size → O(1) Constant Time.'
    );
  }

  // Determine Space Big-O
  let spaceBigO = 'O(1)';
  let spaceClass = 'Constant';
  let spaceFormula = `S(n) = ${actualPeakBytes} bytes (fixed)`;
  const spaceSteps: string[] = [];

  if (stats.hasRecursion) {
    spaceBigO = 'O(n)';
    spaceClass = 'Linear (call stack)';
    spaceFormula = `S(n) ≈ frameSize × maxDepth (${actualPeakDepth})`;
    spaceSteps.push(
      'Each active recursive call pushes a new stack frame waiting for child calls to return.',
      `Peak call stack depth reached ${actualPeakDepth} frame(s), using ${actualPeakBytes} bytes total.`,
      'Stack depth grows linearly with n → O(n) Auxiliary Space.'
    );
  } else if (stats.hasVariableArray || stats.hasMalloc) {
    spaceBigO = 'O(n)';
    spaceClass = 'Linear (array/heap)';
    spaceFormula = `S(n) = c·n + fixed bytes (peak ${actualPeakBytes} B)`;
    spaceSteps.push(
      stats.hasMalloc
        ? 'Dynamic heap allocation (malloc/calloc) scales with input size.'
        : 'Variable-sized array storage scales with input size n.',
      `Peak memory measured: ${actualPeakBytes} bytes.`,
      'Drop byte multiplier and constants → O(n) Space.'
    );
  } else {
    spaceSteps.push(
      `All local variables are fixed-size (peak memory: ${actualPeakBytes} bytes across ${actualPeakDepth} frame).`,
      'Loop reuses the exact same memory slots on every iteration instead of allocating new ones.',
      'Even if n becomes 1,000,000, memory stays fixed → O(1) Constant Space.'
    );
  }

  return {
    timeBigO,
    timeClass,
    timeFormula,
    timeSteps,
    spaceBigO,
    spaceClass,
    spaceFormula,
    spaceSteps,
    maxLoopDepth: stats.maxLoopDepth,
    hasRecursion: stats.hasRecursion,
    recursionPattern: stats.recursionPattern,
    hasDynamicOrNArray: stats.hasVariableArray || stats.hasMalloc,
    inputVarName: stats.inputVarName,
    growthSamples,
    referenceCurves: buildReferenceCurves(growthSamples),
    summary: `Time: ${timeBigO} (${timeClass}) • Space: ${spaceBigO} (${spaceClass})`,
  };
}
