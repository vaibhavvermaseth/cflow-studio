#!/usr/bin/env python3
"""Minimal zero-dependency PTY wrapper for real interactive OS shell in xterm.js."""
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios

SHELL = os.environ.get("SHELL") or "/bin/bash"
CWD = os.environ.get("CFLOW_TERM_CWD") or os.path.expanduser("~")
if not os.path.isdir(CWD):
    CWD = os.path.expanduser("~")

master_fd, slave_fd = pty.openpty()

def set_winsize(fd, rows, cols):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", max(4, rows), max(10, cols), 0, 0))
    except OSError:
        pass

set_winsize(slave_fd, 24, 80)

pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    os.close(master_fd)
    os.close(slave_fd)
    env = os.environ.copy()
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    try:
        os.chdir(CWD)
    except OSError:
        pass
    os.execvpe(SHELL, [SHELL, "-i"], env)

os.close(slave_fd)

def cleanup(_sig=None, _frame=None):
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        pass
    try:
        os.close(master_fd)
    except OSError:
        pass
    sys.exit(0)

signal.signal(signal.SIGTERM, cleanup)
signal.signal(signal.SIGINT, cleanup)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()

try:
    while True:
        rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.25)
        if master_fd in rlist:
            try:
                data = os.read(master_fd, 4096)
            except OSError:
                break
            if not data:
                break
            os.write(stdout_fd, data)
        if stdin_fd in rlist:
            data = os.read(stdin_fd, 4096)
            if not data:
                break
            # Intercept resize control packets framed as \x1e{"resize":[cols,rows]}\n
            while b"\x1e{" in data:
                idx = data.index(b"\x1e{")
                if idx > 0:
                    os.write(master_fd, data[:idx])
                nl = data.find(b"\n", idx)
                if nl == -1:
                    data = b""
                    break
                ctrl = data[idx + 1:nl]
                data = data[nl + 1:]
                try:
                    obj = json.loads(ctrl.decode("utf-8"))
                    if "resize" in obj and len(obj["resize"]) == 2:
                        cols, rows = int(obj["resize"][0]), int(obj["resize"][1])
                        set_winsize(master_fd, rows, cols)
                except Exception:
                    pass
            if data:
                os.write(master_fd, data)
        # Check if child exited
        wpid, _ = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            break
finally:
    cleanup()
