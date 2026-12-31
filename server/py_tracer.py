#!/usr/bin/env python3
"""
CFlow Studio — Real Python Runtime Tracer (sys.settrace)
Runs ANY real Python program with ANY installed library (math, collections, numpy, pandas, etc.),
steps ONLY inside the user's source file (steps over library internals cleanly),
and prints a compact JSON trace packet prefixed with __CFLOW_TRACE__ on the last line of stderr.
"""
import builtins
import io
import json
import os
import sys
import traceback

MAX_STEPS = int(os.environ.get("CFLOW_MAX_STEPS", "220"))
MAX_REPR = 64

class _CflowNeedInput(BaseException):
    """Raised internally when user code calls input() and stdin has no more lines."""
    def __init__(self, prompt_text):
        self.prompt_text = prompt_text

def safe_repr(val):
    try:
        r = repr(val)
        return r if len(r) <= MAX_REPR else r[:MAX_REPR - 1] + "…"
    except Exception:
        return f"<{type(val).__name__}>"

def guess_type_bytes(val):
    t = type(val).__name__
    try:
        sz = sys.getsizeof(val)
    except Exception:
        sz = 8
    return t, min(sz, 1024 * 64)

def main():
    if len(sys.argv) < 2:
        sys.exit(2)
    target_path = os.path.abspath(sys.argv[1])
    with open(target_path, "r", encoding="utf-8") as f:
        source = f.read()

    steps = []
    frames_stack = []
    truncated = False
    error_msg = None
    error_line = None

    def tracer(frame, event, arg):
        nonlocal truncated
        if os.path.abspath(frame.f_code.co_filename) != target_path:
            return None
        if len(steps) >= MAX_STEPS:
            truncated = True
            return None
        if event == "call":
            fn = frame.f_code.co_name
            if fn == "<module>":
                fn = "main"
            frames_stack.append({"func": fn, "line": frame.f_lineno})
            return tracer
        if event == "return":
            if frames_stack:
                frames_stack.pop()
            return tracer
        if event == "line":
            fn = frame.f_code.co_name
            if fn == "<module>":
                fn = "main"
            vars_list = []
            for k, v in list(frame.f_locals.items())[:24]:
                if k.startswith("__"):
                    continue
                tname = type(v).__name__
                if tname in ("function", "builtin_function_or_method", "module", "type"):
                    continue
                tname, sz = guess_type_bytes(v)
                vars_list.append({
                    "name": k,
                    "type": tname,
                    "value": safe_repr(v),
                    "bytes": sz,
                })
            # Build frames snapshot matching GCCBridgeRawStep shape
            cur_frames = [
                {"level": i, "func": fr["func"], "file": os.path.basename(target_path), "line": fr["line"]}
                for i, fr in enumerate(reversed(frames_stack))
            ]
            steps.append({
                "line": frame.f_lineno,
                "func": fn,
                "frames": cur_frames,
                "vars": vars_list,
            })
        return tracer

    # Read any pre-supplied stdin lines so interactive input() pauses cleanly instead of EOFError
    try:
        raw_stdin = sys.stdin.read() if sys.stdin and not sys.stdin.closed else ""
    except Exception:
        raw_stdin = ""
    stdin_lines = raw_stdin.splitlines() if raw_stdin else []
    stdin_idx = 0
    need_input = False
    prompt_text = ""

    old_stdout = sys.stdout
    old_stderr = sys.stderr
    old_input = builtins.input
    buf = io.StringIO()
    err_buf = io.StringIO()

    def fake_input(prompt=""):
        nonlocal stdin_idx, need_input, prompt_text
        p = str(prompt) if prompt is not None else ""
        if stdin_idx < len(stdin_lines):
            val = stdin_lines[stdin_idx]
            stdin_idx += 1
            buf.write(f"{p}{val}\n")
            return val
        need_input = True
        prompt_text = p
        buf.write(p)
        raise _CflowNeedInput(p)

    sys.stdout = buf
    sys.stderr = err_buf
    builtins.input = fake_input
    ns = {"__name__": "__main__", "__file__": target_path}
    exit_code = 0
    try:
        code_obj = compile(source, target_path, "exec")
        sys.settrace(tracer)
        exec(code_obj, ns, ns)
    except _CflowNeedInput:
        pass
    except EOFError:
        need_input = True
    except SystemExit as ex:
        exit_code = ex.code if isinstance(ex.code, int) else 0
    except Exception as ex:
        exit_code = 1
        tb = traceback.extract_tb(ex.__traceback__)
        user_frames = [fr for fr in tb if os.path.abspath(fr.filename) == target_path]
        error_line = user_frames[-1].lineno if user_frames else 1
        error_msg = f"{type(ex).__name__}: {ex}"
    finally:
        sys.settrace(None)
        sys.stdout = old_stdout
        sys.stderr = old_stderr
        builtins.input = old_input

    stdout_text = buf.getvalue()
    stderr_out = error_msg or err_buf.getvalue()
    packet = {
        "ok": (exit_code == 0 and not error_msg) or need_input,
        "stdout": stdout_text[:65536],
        "stderr": stderr_out[:8192],
        "errorLine": error_line,
        "exitCode": None if need_input else exit_code,
        "rawSteps": steps,
        "truncated": truncated,
        "missingInputs": 1 if need_input else 0,
        "promptStdout": stdout_text[:65536] if need_input else "",
    }
    sys.stdout.write("__CFLOW_TRACE__" + json.dumps(packet))

if __name__ == "__main__":
    main()
