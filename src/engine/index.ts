import { Diagnostic, LanguageId, TraceResult } from '../types';
import { buildAllCFGs } from './cfg';
import { analyzeComplexity } from './complexity';
import { buildFallbackCFGs, buildFallbackSteps } from './fallbackCfg';
import { callGCCBridge, normalizeGCCSteps } from './gccClient';
import { isTauriNative, nativeRunCode } from '../native/tauriBridge';
import { interpretC } from './interpreter';
import { runJsInSandbox } from './jsSandbox';
import { adaptToC } from './multiEngine';
import { parseC } from './parser';
import { runPythonInPyodide } from './pyodideRunner';
import { buildTreeSitterCFGs } from './treeSitterCfg';

export interface TraceOptions {
  language?: LanguageId;
  stdin?: string;
  preferGCC?: boolean;
  bridgeUrl?: string;
  maxSteps?: number;
}

export interface RealtimePreview {
  flowgraphs: TraceResult['flowgraphs'];
  mainFlowgraph: TraceResult['mainFlowgraph'];
  diagnostics: Diagnostic[];
}

/**
 * Fast synchronous AST + CFG builder used while typing so the flowchart
 * builds in realtime without executing the program or touching the terminal.
 * NOTE: Never emits fake C-parser errors on valid Python/C++/Java/JS or advanced C
 * (structs, dicts, try/except, function pointers) — real compilers report true errors on Run!
 */
export function buildRealtimePreview(code: string, language: LanguageId = 'c'): RealtimePreview {
  const adaptedCode = adaptToC(language, code);
  const parsed = parseC(adaptedCode);
  const rawCfg = parsed.program
    ? buildAllCFGs(parsed.program, language)
    : { flowgraphs: {}, lineToNode: {} };
  const hasRealCfg =
    parsed.errors.length === 0 &&
    Object.keys(rawCfg.flowgraphs).length > 0 &&
    Object.values(rawCfg.flowgraphs).some((fg) => fg.nodes.length > 2);
  const cfg = hasRealCfg ? rawCfg : buildFallbackCFGs(code, language);
  const mainFlowgraph =
    cfg.flowgraphs['main'] ??
    Object.values(cfg.flowgraphs)[0] ?? {
      funcName: 'main',
      nodes: [],
      edges: [],
      width: 300,
      height: 180,
    };
  // Only show live C-parser diagnostics for plain C when NOT using typedef struct / function pointers;
  // for Python, C++, Java, and JS, Monaco + real compilers provide accurate diagnostics without false alarms!
  const looksAdvancedC =
    language === 'c' &&
    (/\btypedef\s+struct\b/.test(code) || /\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(/.test(code));
  const diagnostics: Diagnostic[] =
    language === 'c' && !looksAdvancedC
      ? parsed.errors.slice(0, 5).map((e) => ({
          line: e.line,
          severity: 'error',
          message: e.message,
          source: 'parser',
        }))
      : [];
  return { flowgraphs: cfg.flowgraphs, mainFlowgraph, diagnostics };
}

export async function traceC(code: string, options: TraceOptions = {}): Promise<TraceResult> {
  const startMs = performance.now();
  const language: LanguageId = options.language ?? 'c';
  const stdin = options.stdin ?? '';
  const maxSteps = options.maxSteps ?? 400;
  const preferGCC = options.preferGCC ?? true;
  const bridgeUrl = options.bridgeUrl ?? '';

  // Adapt C++, Java, JavaScript, or Python cleanly to our shared AST/CFG/Tracer/Big-O engine
  const adaptedCode = adaptToC(language, code);

  const parsed = parseC(adaptedCode);
  const looksAdvancedC =
    language === 'c' &&
    (/\btypedef\s+struct\b/.test(code) || /\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(/.test(code));
  const diagnostics: Diagnostic[] =
    language === 'c' && !looksAdvancedC
      ? parsed.errors.map((e) => ({
          line: e.line,
          severity: 'error',
          message: e.message,
          source: 'parser',
        }))
      : [];

  const rawCfg = parsed.program
    ? buildAllCFGs(parsed.program, language)
    : { flowgraphs: {}, lineToNode: {} };
  const hasFullCfg =
    language === 'c' &&
    !looksAdvancedC &&
    parsed.errors.length === 0 &&
    Object.keys(rawCfg.flowgraphs).length > 0 &&
    Object.values(rawCfg.flowgraphs).some((fg) => fg.nodes.length > 2);

  // Use 100% offline Tree-sitter AST -> CFG -> ELK ORTHOGONAL layout for Python/C++/Java/JS/advanced C
  let cfg = hasFullCfg ? rawCfg : buildFallbackCFGs(code, language);
  if (!hasFullCfg && typeof window !== 'undefined') {
    try {
      const tsCfg = await buildTreeSitterCFGs(code, language);
      if (Object.keys(tsCfg.flowgraphs).length > 0) {
        cfg = tsCfg;
      }
    } catch {
      // Keep synchronous fallbackCfg cleanly if WASM fails to load
    }
  }
  const mainFlowgraph =
    cfg.flowgraphs['main'] ??
    Object.values(cfg.flowgraphs)[0] ?? {
      funcName: 'main',
      nodes: [],
      edges: [],
      width: 300,
      height: 180,
    };

  const localRun = parsed.program
    ? interpretC(parsed.program, { stdin, maxSteps, collectSteps: true, lineToNode: cfg.lineToNode })
    : {
        ok: false,
        steps: [],
        stdout: '',
        exitCode: null,
        ops: {
          assignments: 0, comparisons: 0, arithmetic: 0, logical: 0,
          loopIterations: 0, functionCalls: 0, ioOps: 0, memoryOps: 0, total: 0,
        },
        peakBytes: 0,
        peakCallDepth: 0,
        truncated: false,
        error: parsed.errors[0]?.message ?? 'Syntax error',
        errorLine: parsed.errors[0]?.line ?? 1,
      };

  const complexity = parsed.program
    ? analyzeComplexity(parsed.program, localRun.ops, localRun.peakBytes, localRun.peakCallDepth, stdin)
    : {
        timeBigO: '—', timeClass: 'Unknown', timeFormula: 'Fix syntax errors to analyze',
        timeSteps: [], spaceBigO: '—', spaceClass: 'Unknown', spaceFormula: '—', spaceSteps: [],
        maxLoopDepth: 0, hasRecursion: false, recursionPattern: 'none' as const,
        hasDynamicOrNArray: false, inputVarName: null, growthSamples: [], referenceCurves: [],
        summary: 'Fix syntax errors to analyze complexity.',
      };

  // 1) Inside the Tauri 2 Native Desktop App, run REAL native compilers directly (GCC/G++/Python/Node/Java)
  //    so even advanced systems C (Arena allocators, vtables, function pointers) runs with ZERO false errors!
  if (isTauriNative() && preferGCC) {
    const nat = await nativeRunCode(code, language, stdin);
    if (nat) {
      const codeLines = code.split('\n');
      let steps = localRun.ok ? localRun.steps : [];
      // Always prefer real native runtime traces (GDB MI2 / Python sys.settrace / Node inspector)
      // when available — handles ANY third-party library, vtables, pointers, and complex syntax!
      if (nat.ok && nat.rawSteps && nat.rawSteps.length > 0) {
        steps = normalizeGCCSteps(nat.rawSteps, codeLines, cfg.lineToNode, nat.stdout ?? '', nat.runtimeLabel);
      } else if (nat.ok && steps.length === 0) {
        steps = buildFallbackSteps(code, language, cfg.flowgraphs, nat.stdout, nat.exitCode);
      }
      return {
        ok: nat.ok,
        backend: language === 'c' ? 'gcc' : 'native',
        backendLabel: nat.runtimeLabel,
        code,
        steps,
        flowgraphs: cfg.flowgraphs,
        mainFlowgraph,
        stdout: nat.stdout,
        exitCode: nat.missingInputs && nat.missingInputs > 0 ? null : nat.exitCode,
        diagnostics: nat.missingInputs && nat.missingInputs > 0 ? [] : nat.diagnostics,
        complexity,
        truncated: localRun.truncated || !!nat.truncated,
        missingInputs: nat.missingInputs ?? 0,
        promptStdout: nat.promptStdout ?? '',
        durationMs: Math.round(performance.now() - startMs),
        error: nat.ok || (nat.missingInputs && nat.missingInputs > 0) ? undefined : (nat.diagnostics[0]?.message ?? nat.stderr ?? 'Execution failed'),
      };
    }
  }

  // Run native Desktop toolchain when available (gcc, g++, python3, node, java)
  if (preferGCC) {
    const bridgeRes = await callGCCBridge(code, stdin, bridgeUrl, Math.min(maxSteps, 140), language);
    // Guard against an older C-only bridge instance still running in memory
    const isStaleBridgeForLang = language !== 'c' && bridgeRes && !bridgeRes.runtimeLabel;
    if (bridgeRes && !isStaleBridgeForLang) {
      if (bridgeRes.compileError) {
        return {
          ok: false,
          backend: language === 'c' ? 'gcc' : 'native',
          backendLabel: bridgeRes.runtimeLabel || `${language.toUpperCase()} error`,
          code,
          steps: localRun.steps,
          flowgraphs: cfg.flowgraphs,
          mainFlowgraph,
          stdout: '',
          exitCode: null,
          diagnostics: bridgeRes.diagnostics ?? diagnostics,
          complexity,
          durationMs: Math.round(performance.now() - startMs),
          error: bridgeRes.diagnostics?.[0]?.message ?? bridgeRes.stderr ?? 'Execution failed',
        };
      }

      if (bridgeRes.ok) {
        const mergedDiags = [...(bridgeRes.diagnostics ?? [])];
        const codeLines = code.split('\n');
        let steps = localRun.steps;
        // Prefer REAL native runtime steps (GDB MI2 / Python sys.settrace / JS inspector) whenever returned!
        if (bridgeRes.rawSteps && bridgeRes.rawSteps.length > 0 && (!localRun.ok || !hasFullCfg)) {
          steps = normalizeGCCSteps(
            bridgeRes.rawSteps,
            codeLines,
            cfg.lineToNode,
            bridgeRes.stdout ?? '',
            bridgeRes.runtimeLabel || language.toUpperCase()
          );
        }
        if (steps.length === 0) {
          steps = buildFallbackSteps(code, language, cfg.flowgraphs, bridgeRes.stdout ?? '', bridgeRes.exitCode ?? 0);
        }
        return {
          ok: true,
          backend: language === 'c' ? 'gcc' : 'native',
          backendLabel: bridgeRes.runtimeLabel || `${language.toUpperCase()} (native)`,
          code,
          steps,
          flowgraphs: cfg.flowgraphs,
          mainFlowgraph,
          stdout: bridgeRes.stdout ?? localRun.stdout,
          exitCode: bridgeRes.missingInputs && bridgeRes.missingInputs > 0 ? null : (bridgeRes.exitCode ?? localRun.exitCode),
          diagnostics: bridgeRes.missingInputs && bridgeRes.missingInputs > 0 ? [] : mergedDiags,
          complexity,
          truncated: localRun.truncated || bridgeRes.truncated,
          missingInputs: bridgeRes.missingInputs ?? 0,
          promptStdout: bridgeRes.promptStdout ?? '',
          durationMs: Math.round(performance.now() - startMs),
        };
      }
    }
  }

  if (!localRun.ok && localRun.error) {
    diagnostics.push({
      line: localRun.errorLine ?? 1,
      severity: 'error',
      message: localRun.error,
      source: 'runtime',
    });
  }

  // Give beginners a clear, friendly hint instead of confusing cascading errors
  // when running advanced systems C (typedef structs, function pointers, vtables) offline.
  if (looksAdvancedC && parsed.errors.length > 0) {
    diagnostics.unshift({
      line: parsed.errors[0]?.line ?? 1,
      severity: 'warning',
      message:
        'This program uses advanced C (typedef struct / function pointers / vtables). Use the CFlow Studio Desktop App (Tauri) or local bridge with real GCC to compile & run it cleanly.',
      source: 'parser',
    });
  }

  // For Python offline (Netlify / Windows / Android browser), run REAL CPython 3 via Pyodide WASM
  // with sys.settrace() + interactive line-by-line input() support — ZERO fake errors & real dicts/try/except!
  if (language === 'python') {
    const pyRes = await runPythonInPyodide(code, stdin, Math.min(maxSteps, 180));
    if (pyRes) {
      const codeLines = code.split('\n');
      const steps =
        pyRes.rawSteps.length > 0
          ? normalizeGCCSteps(pyRes.rawSteps, codeLines, cfg.lineToNode, pyRes.stdout, pyRes.runtimeLabel)
          : pyRes.ok
          ? buildFallbackSteps(code, language, cfg.flowgraphs, pyRes.stdout, pyRes.exitCode)
          : [];
      const pyDiags: Diagnostic[] = pyRes.ok
        ? []
        : [
            {
              line: pyRes.errorLine ?? 1,
              severity: 'error',
              message: pyRes.stderr || 'Python runtime error',
              source: 'runtime',
            },
          ];
      return {
        ok: pyRes.ok,
        backend: 'builtin',
        backendLabel: pyRes.runtimeLabel,
        code,
        steps,
        flowgraphs: cfg.flowgraphs,
        mainFlowgraph,
        stdout: pyRes.stdout,
        exitCode: pyRes.missingInputs > 0 ? null : pyRes.exitCode,
        diagnostics: pyDiags,
        complexity,
        truncated: pyRes.truncated,
        missingInputs: pyRes.missingInputs,
        promptStdout: pyRes.promptStdout,
        durationMs: pyRes.durationMs,
        error: pyRes.ok ? undefined : pyRes.stderr,
      };
    }
  }

  // For JavaScript offline (Netlify / Windows / Android), execute complex modern JS
  // natively in a sandboxed Web Worker whenever the visualizer engine cannot run it!
  if (language === 'javascript' && (!localRun.ok || parsed.errors.length > 0)) {
    const sb = await runJsInSandbox(code, stdin, 2500);
    const sbDiags: Diagnostic[] = sb.ok
      ? []
      : [{
          line: sb.errorLine ?? 1,
          severity: 'error',
          message: sb.error ?? 'JavaScript runtime error',
          source: 'runtime',
        }];
    return {
      ok: sb.ok,
      backend: 'native',
      backendLabel: 'Browser JS Sandbox (ES2024)',
      code,
      steps: localRun.steps,
      flowgraphs: cfg.flowgraphs,
      mainFlowgraph,
      stdout: sb.stdout,
      exitCode: sb.exitCode,
      diagnostics: sbDiags,
      complexity,
      truncated: localRun.truncated,
      durationMs: Math.round(performance.now() - startMs),
      error: sb.ok ? undefined : sb.error,
    };
  }

  return {
    ok: localRun.ok,
    backend: 'builtin',
    backendLabel: `Built-in ${language.toUpperCase()} Engine (Offline)`,
    code,
    steps: localRun.steps,
    flowgraphs: cfg.flowgraphs,
    mainFlowgraph,
    stdout: localRun.stdout,
    exitCode: localRun.exitCode,
    diagnostics,
    complexity,
    truncated: localRun.truncated,
    missingInputs: localRun.missingInputs,
    promptStdout: localRun.promptStdout,
    durationMs: Math.round(performance.now() - startMs),
    error: localRun.ok ? undefined : localRun.error,
  };
}
