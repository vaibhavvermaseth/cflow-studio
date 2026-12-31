#!/usr/bin/env python3
"""
CFlow Studio — Real Python Runtime Tracer (sys.settrace)
Runs ANY real Python program with ANY installed library (math, collections, numpy, pandas, etc.),
steps ONLY inside the user's source file (steps over library internals cleanly),
and prints a compact JSON trace packet prefixed with __CFLOW_TRACE__ on the last line of stderr.
"""
import io
import json
import os
import sys
import traceback

MAX_STEPS = int(os.environ.get("CFLOW_MAX_STEPS", "220"))
MAX_REPR = 64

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

    old_stdout = sys.stdout
    buf = io.StringIO()
    sys.stdout = buf
    ns = {"__name__": "__main__", "__file__": target_path}
    exit_code = 0
    try:
        code_obj = compile(source, target_path, "exec")
        sys.settrace(tracer)
        exec(code_obj, ns, ns)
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

    stdout_text = buf.getvalue()
    # Write stdout normally? No — emit structured JSON packet cleanly on stdout!
    packet = {
        "ok": exit_code == 0 and error_msg is None,
        "stdout": stdout_text[:65536],
        "stderr": error_msg or "",
        "errorLine": error_line,
        "exitCode": exit_code,
        "rawSteps": steps,
        "truncated": truncated,
    }
    sys.stdout.write("__CFLOW_TRACE__" + json.dumps(packet))

if __name__ == "__main__":
    main()
