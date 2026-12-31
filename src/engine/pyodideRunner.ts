import { GCCBridgeRawStep } from './gccClient';

export interface PyodideRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  errorLine?: number;
  exitCode: number;
  rawSteps: GCCBridgeRawStep[];
  truncated: boolean;
  missingInputs: number;
  promptStdout: string;
  durationMs: number;
  runtimeLabel: string;
}

interface PyodideInstance {
  runPythonAsync: (code: string) => Promise<unknown>;
  globals: {
    set: (key: string, val: unknown) => void;
    delete: (key: string) => void;
  };
}

declare global {
  interface Window {
    loadPyodide?: (opts: { indexURL: string }) => Promise<PyodideInstance>;
  }
}

const PYODIDE_INDEX = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';
let pyodidePromise: Promise<PyodideInstance> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (window.loadPyodide) return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Pyodide script')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load Python WebAssembly runtime (check internet).'));
    document.head.appendChild(script);
  });
}

async function getPyodide(): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      await loadScript(`${PYODIDE_INDEX}pyodide.js`);
      if (!window.loadPyodide) throw new Error('loadPyodide unavailable after script load.');
      return await window.loadPyodide({ indexURL: PYODIDE_INDEX });
    })();
    pyodidePromise.catch(() => {
      pyodidePromise = null;
    });
  }
  return pyodidePromise;
}

const RUNNER_PY = `
import builtins
import io
import json
import sys
import traceback

class _CflowNeedInput(BaseException):
    def __init__(self, prompt_text):
        self.prompt_text = prompt_text

def _cflow_exec(source, stdin_text, max_steps=180):
    lines = stdin_text.splitlines() if stdin_text else []
    idx = 0
    out_buf = io.StringIO()
    steps = []
    frames_stack = []
    truncated = False
    need_input = False
    prompt_text = ""
    err_msg = ""
    err_line = 1
    exit_code = 0

    def _safe_repr(val):
        try:
            r = repr(val)
            return r if len(r) <= 60 else r[:59] + "…"
        except Exception:
            return f"<{type(val).__name__}>"

    def _fake_input(prompt=""):
        nonlocal idx, need_input, prompt_text
        p = str(prompt) if prompt is not None else ""
        if idx < len(lines):
            val = lines[idx]
            idx += 1
            out_buf.write(f"{p}{val}\\n")
            return val
        need_input = True
        prompt_text = p
        out_buf.write(p)
        raise _CflowNeedInput(p)

    def _tracer(frame, event, arg):
        nonlocal truncated
        if frame.f_code.co_filename != "<user.py>":
            return None
        if len(steps) >= max_steps:
            truncated = True
            return None
        if event == "call":
            fn = frame.f_code.co_name
            if fn == "<module>":
                fn = "main"
            frames_stack.append({"func": fn, "line": frame.f_lineno})
            return _tracer
        if event == "return":
            if frames_stack:
                frames_stack.pop()
            return _tracer
        if event == "line":
            fn = frame.f_code.co_name
            if fn == "<module>":
                fn = "main"
            vars_list = []
            for k, v in list(frame.f_locals.items())[:18]:
                if k.startswith("__") or k.startswith("_cflow"):
                    continue
                tname = type(v).__name__
                if tname in ("function", "builtin_function_or_method", "module", "type"):
                    continue
                try:
                    sz = min(sys.getsizeof(v), 65536)
                except Exception:
                    sz = 8
                vars_list.append({"name": k, "type": tname, "value": _safe_repr(v), "bytes": sz})
            cur_frames = [
                {"level": i, "func": fr["func"], "file": "main.py", "line": fr["line"]}
                for i, fr in enumerate(reversed(frames_stack))
            ]
            steps.append({
                "line": frame.f_lineno,
                "func": fn,
                "frames": cur_frames,
                "vars": vars_list,
            })
        return _tracer

    old_stdout = sys.stdout
    old_stderr = sys.stderr
    old_input = builtins.input
    err_buf = io.StringIO()
    sys.stdout = out_buf
    sys.stderr = err_buf
    builtins.input = _fake_input
    ns = {"__name__": "__main__"}
    try:
        code_obj = compile(source, "<user.py>", "exec")
        sys.settrace(_tracer)
        exec(code_obj, ns, ns)
    except _CflowNeedInput:
        pass
    except SystemExit as ex:
        exit_code = ex.code if isinstance(ex.code, int) else 0
    except Exception as ex:
        exit_code = 1
        tb = traceback.extract_tb(ex.__traceback__)
        user_frs = [fr for fr in tb if fr.filename == "<user.py>"]
        err_line = user_frs[-1].lineno if user_frs else 1
        err_msg = f"{type(ex).__name__}: {ex}"
    finally:
        sys.settrace(None)
        sys.stdout = old_stdout
        sys.stderr = old_stderr
        builtins.input = old_input

    return json.dumps({
        "ok": (exit_code == 0 and not err_msg),
        "stdout": out_buf.getvalue()[:65536],
        "stderr": (err_msg or err_buf.getvalue())[:8192],
        "errorLine": err_line,
        "exitCode": exit_code,
        "rawSteps": steps,
        "truncated": truncated,
        "missingInputs": 1 if need_input else 0,
        "promptStdout": out_buf.getvalue() if need_input else "",
    })
`;

let runnerInstalled = false;

export async function runPythonInPyodide(
  code: string,
  stdin = '',
  maxSteps = 180
): Promise<PyodideRunResult | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const startMs = performance.now();
  try {
    const py = await getPyodide();
    if (!runnerInstalled) {
      await py.runPythonAsync(RUNNER_PY);
      runnerInstalled = true;
    }
    py.globals.set('_cf_src', code);
    py.globals.set('_cf_in', stdin);
    py.globals.set('_cf_max', maxSteps);
    const jsonStr = (await py.runPythonAsync('_cflow_exec(_cf_src, _cf_in, int(_cf_max))')) as string;
    py.globals.delete('_cf_src');
    py.globals.delete('_cf_in');
    py.globals.delete('_cf_max');

    const pkt = JSON.parse(jsonStr);
    return {
      ok: !!pkt.ok,
      stdout: pkt.stdout || '',
      stderr: pkt.stderr || '',
      errorLine: pkt.errorLine || 1,
      exitCode: typeof pkt.exitCode === 'number' ? pkt.exitCode : 0,
      rawSteps: Array.isArray(pkt.rawSteps) ? pkt.rawSteps : [],
      truncated: !!pkt.truncated,
      missingInputs: Number(pkt.missingInputs) || 0,
      promptStdout: pkt.promptStdout || '',
      durationMs: Math.round(performance.now() - startMs),
      runtimeLabel: 'Python 3 (Pyodide WASM)',
    };
  } catch {
    return null;
  }
}
