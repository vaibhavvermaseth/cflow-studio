#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PTY_HELPER = path.join(__dirname, 'pty_helper.py');
const PY_TRACER = path.join(__dirname, 'py_tracer.py');
const JS_TRACER = path.join(__dirname, 'js_tracer.mjs');
const IS_WIN = process.platform === 'win32';
const execFileAsync = promisify(execFile);
const PORT = Number(process.env.CFLOW_GCC_PORT || 4321);
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_STDOUT_BYTES = 64 * 1024;
let detectedPythonCmd = IS_WIN ? 'python' : 'python3';

function isAllowedLocalOrigin(origin) {
  if (!origin) return true; // local CLI / curl
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

function expandHome(p) {
  if (!p) return '';
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

let cachedInfo = null;

async function probe(cmd, args = ['--version']) {
  try {
    const res = await execFileAsync(cmd, args, { timeout: 3000 });
    const text = (res.stdout || res.stderr || '').trim().split('\n')[0].trim();
    return text || 'available';
  } catch {
    return undefined;
  }
}

async function detectPython() {
  const candidates = IS_WIN ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    const args = cmd === 'py' ? ['-3', '--version'] : ['--version'];
    const ver = await probe(cmd, args);
    if (ver) {
      detectedPythonCmd = cmd;
      return ver;
    }
  }
  return undefined;
}

async function detectToolchain() {
  if (cachedInfo) return cachedInfo;
  const [gccVersion, gppVersion, gdbVersion, pythonVersion, nodeVersion, javaVersion] =
    await Promise.all([
      probe('gcc'),
      probe('g++'),
      probe('gdb'),
      detectPython(),
      probe('node', ['-v']),
      probe('java', ['-version']),
    ]);
  cachedInfo = {
    available: !!(gccVersion || gppVersion || pythonVersion || nodeVersion || javaVersion),
    gccVersion,
    gppVersion,
    gdbVersion,
    pythonVersion,
    nodeVersion,
    javaVersion,
    languages: {
      c: !!gccVersion,
      cpp: !!gppVersion,
      python: !!pythonVersion,
      javascript: !!nodeVersion,
      java: !!javaVersion,
    },
  };
  return cachedInfo;
}

function parseGccDiagnostics(stderr, fileBase = 'prog') {
  const diags = [];
  const lines = (stderr || '').split('\n');
  const rx = new RegExp(`${fileBase}\\.[a-z]+:(\\d+):(?:\\d+:)?\\s*(error|warning|fatal error|note):\\s*(.+)`);
  for (const raw of lines) {
    const m = raw.match(rx);
    if (m) {
      const sev = m[2] === 'warning' ? 'warning' : m[2] === 'note' ? 'info' : 'error';
      diags.push({ line: parseInt(m[1], 10), severity: sev, message: m[3].trim(), source: 'gcc' });
    }
  }
  return diags;
}

function parseGenericDiagnostics(stderr, lang) {
  if (lang === 'c' || lang === 'cpp') return parseGccDiagnostics(stderr);
  const diags = [];
  const text = (stderr || '').trim();
  if (!text) return diags;
  let line = 1;
  const lm = text.match(/(?:line\s+(\d+)|:(\d+)(?::\d+)?)/i);
  if (lm) line = parseInt(lm[1] || lm[2], 10) || 1;
  const lastLine = text.split('\n').filter(Boolean).pop() || text.slice(0, 180);
  diags.push({ line, severity: 'error', message: lastLine.trim().slice(0, 200), source: 'gcc' });
  return diags;
}

function unescapeMI(str) {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function guessBytes(type, val) {
  if (type.includes('*')) return 8;
  const arrMatch = type.match(/\[(\d+)\]/);
  const elem = type.includes('double') || type.includes('long') ? 8 : type.includes('char') ? 1 : type.includes('short') ? 2 : 4;
  if (arrMatch) return parseInt(arrMatch[1], 10) * elem;
  if (val.startsWith('{') && val.includes(',')) return val.split(',').length * elem;
  return elem;
}

function parseMIVariables(line) {
  const vars = [];
  const regex = /\{name="([^"]+)"(?:,arg="[^"]*")?(?:,type="([^"]*)")?(?:,value="((?:\\.|[^"\\])*)")?\}/g;
  let m;
  while ((m = regex.exec(line)) !== null) {
    const name = m[1];
    const type = m[2] ? unescapeMI(m[2]) : 'int';
    const val = m[3] !== undefined ? unescapeMI(m[3]) : '?';
    vars.push({ name, type, value: val, bytes: guessBytes(type, val) });
  }
  return vars;
}

function parseMIFrames(line) {
  const frames = [];
  const regex = /frame=\{level="(\d+)"[^}]*?func="([^"]+)"(?:[^}]*?file="([^"]*)")?(?:[^}]*?fullname="[^"]*")?(?:[^}]*?line="(\d+)")?/g;
  let m;
  while ((m = regex.exec(line)) !== null) {
    frames.push({
      level: parseInt(m[1], 10),
      func: m[2],
      file: m[3] || '',
      line: m[4] ? parseInt(m[4], 10) : 1,
    });
  }
  return frames;
}

function runDirect(cmd, args, stdinText, cwd, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_STDOUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_STDOUT_BYTES) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: null, killed: false });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout: stdout.slice(0, MAX_STDOUT_BYTES), stderr, exitCode: code, killed });
    });

    if (stdinText) child.stdin.write(stdinText.endsWith('\n') ? stdinText : stdinText + '\n');
    child.stdin.end();
  });
}

function runGdbMITrace(binPath, srcBaseName, stdinPath, maxSteps = 180) {
  return new Promise((resolve) => {
    const gdb = spawn('gdb', ['--quiet', '--nx', '--interpreter=mi2', binPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const steps = [];
    let buffer = '';
    let tokenSeq = 1;
    const pending = new Map();
    let stoppedProgram = false;
    let finished = false;
    let currentLine = 1;
    let currentFunc = 'main';
    let lastStopPromise = null;

    const safetyTimer = setTimeout(() => finish(true), 6500);

    const finish = (truncated = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(safetyTimer);
      try { gdb.stdin.write('-gdb-exit\n'); gdb.stdin.end(); } catch {}
      try { gdb.kill('SIGKILL'); } catch {}
      resolve({ steps, truncated });
    };

    const sendCmd = (cmd) =>
      new Promise((res) => {
        if (finished) return res({ status: 'error', payload: '' });
        const tok = tokenSeq++;
        pending.set(tok, { res });
        try { gdb.stdin.write(`${tok}${cmd}\n`); } catch { pending.delete(tok); res({ status: 'error', payload: '' }); }
      });

    const waitForStop = () =>
      new Promise((res) => {
        if (stoppedProgram || finished) return res({ stopped: true, exited: true });
        lastStopPromise = res;
      });

    gdb.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;

        if (line.startsWith('*stopped')) {
          const reasonMatch = line.match(/reason="([^"]+)"/);
          const reason = reasonMatch ? reasonMatch[1] : '';
          const fileMatch = line.match(/file="([^"]+)"/);
          const funcMatch = line.match(/func="([^"]+)"/);
          const lineMatch = line.match(/line="(\d+)"/);
          if (funcMatch) currentFunc = funcMatch[1];
          if (lineMatch) currentLine = parseInt(lineMatch[1], 10);
          const exited = reason.startsWith('exited') || reason === 'signal-received';
          if (exited) stoppedProgram = true;
          const cb = lastStopPromise;
          lastStopPromise = null;
          if (cb) {
            cb({
              stopped: true,
              exited,
              reason,
              file: fileMatch ? fileMatch[1] : '',
              func: currentFunc,
              line: currentLine,
            });
          }
          continue;
        }

        const resMatch = line.match(/^(\d+)\^(done|running|error|connected|exit)(?:,(.*))?$/);
        if (resMatch) {
          const tok = parseInt(resMatch[1], 10);
          const entry = pending.get(tok);
          if (entry) {
            pending.delete(tok);
            entry.res({ status: resMatch[2], payload: resMatch[3] || '' });
          }
        }
      }
    });

    gdb.on('error', () => finish(false));
    gdb.on('close', () => finish(false));

    (async () => {
      await sendCmd('-gdb-set pagination off');
      await sendCmd('-gdb-set confirm off');
      await sendCmd('-gdb-set debuginfod enabled off');
      await sendCmd('-gdb-set startup-with-shell on');
      await sendCmd(`-gdb-set args < ${stdinPath}`);
      await sendCmd('-break-insert main');
      const stopMain = waitForStop();
      await sendCmd('-exec-run');
      let st = await stopMain;
      if (st.exited) return finish(false);

      const maxLoop = Math.min(maxSteps, 260);
      for (let i = 0; i < maxLoop; i++) {
        if (finished || stoppedProgram) break;
        const inUserFile = (st.file || '').endsWith(srcBaseName);
        if (inUserFile) {
          const [framesRes, varsRes] = await Promise.all([
            sendCmd('-stack-list-frames 0 12'),
            sendCmd('-stack-list-variables --all-values'),
          ]);
          const frames = parseMIFrames(framesRes.payload || '').filter((f) => !f.file || f.file.endsWith(srcBaseName));
          const vars = parseMIVariables(varsRes.payload || '');
          steps.push({ line: st.line || currentLine, func: st.func || currentFunc, frames, vars });
        }
        const stopNext = waitForStop();
        const stepRes = await sendCmd(inUserFile ? '-exec-step' : '-exec-finish');
        if (stepRes.status === 'error') break;
        st = await stopNext;
        if (st.exited) break;
      }
      finish(steps.length >= maxLoop);
    })();
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/gcc/health') {
    sendJson(res, 200, await detectToolchain());
    return;
  }

  // Default save directory suggestion for local code files
  if (req.method === 'GET' && url.pathname === '/api/fs/defaults') {
    if (!isAllowedLocalOrigin(req.headers.origin)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
      return;
    }
    const homeDir = os.homedir();
    sendJson(res, 200, {
      ok: true,
      homeDir,
      suggestedDir: path.join(homeDir, 'Documents', 'cflow-code'),
    });
    return;
  }

  // Save code file to any user-specified local path (localhost Origin only)
  if (req.method === 'POST' && url.pathname === '/api/fs/save') {
    if (!isAllowedLocalOrigin(req.headers.origin)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const rawPath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
      const content = typeof body.content === 'string' ? body.content : '';
      if (!rawPath) {
        sendJson(res, 400, { ok: false, error: 'File path is required.' });
        return;
      }
      const targetPath = path.resolve(expandHome(rawPath));
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, content, 'utf8');
      sendJson(res, 200, {
        ok: true,
        savedPath: targetPath,
        bytes: Buffer.byteLength(content, 'utf8'),
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/gcc/trace') {
    const startMs = Date.now();
    let tmpDir = '';
    try {
      const body = await readJsonBody(req);
      const code = typeof body.code === 'string' ? body.code : '';
      const stdinText = typeof body.stdin === 'string' ? body.stdin : '';
      const language = ['c', 'cpp', 'java', 'javascript', 'python'].includes(body.language)
        ? body.language
        : 'c';
      const maxSteps = Math.min(200, Math.max(20, Number(body.maxSteps) || 140));

      if (!code.trim()) {
        sendJson(res, 400, { ok: false, error: 'Empty source code.' });
        return;
      }

      const info = await detectToolchain();
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cflow-run-'));
      const stdinPath = path.join(tmpDir, 'stdin.txt');
      fs.writeFileSync(stdinPath, stdinText ? (stdinText.endsWith('\n') ? stdinText : stdinText + '\n') : '', 'utf8');

      // --- C / C++ ---
      if (language === 'c' || language === 'cpp') {
        const compiler = language === 'cpp' ? 'g++' : 'gcc';
        const avail = language === 'cpp' ? info.gppVersion : info.gccVersion;
        if (!avail) {
          sendJson(res, 503, { ok: false, error: `${compiler} not available` });
          return;
        }
        const ext = language === 'cpp' ? 'cpp' : 'c';
        const srcName = `prog.${ext}`;
        const srcPath = path.join(tmpDir, srcName);
        const binPath = path.join(tmpDir, IS_WIN ? 'prog.exe' : 'prog');
        fs.writeFileSync(srcPath, code, 'utf8');

        const stdFlag = language === 'cpp' ? '-std=c++17' : '-std=c11';
        let compileStderr = '';
        try {
          const comp = await execFileAsync(
            compiler,
            ['-g', '-O0', stdFlag, '-Wall', '-Wextra', '-o', binPath, srcPath, '-lm'],
            { timeout: 8000, maxBuffer: 512 * 1024 }
          );
          compileStderr = comp.stderr || '';
        } catch (err) {
          const stderr = err.stderr || err.message || 'Compilation failed';
          const diagnostics = parseGccDiagnostics(stderr);
          sendJson(res, 200, {
            ok: false,
            compileError: true,
            diagnostics: diagnostics.length > 0 ? diagnostics : [{ line: 1, severity: 'error', message: stderr.trim(), source: 'gcc' }],
            stderr,
            durationMs: Date.now() - startMs,
          });
          return;
        }

        const diagnostics = parseGccDiagnostics(compileStderr);
        const direct = await runDirect(binPath, [], stdinText, tmpDir, 2500);
        let gdbResult = { steps: [], truncated: false };
        if (info.gdbVersion && !direct.killed) {
          gdbResult = await runGdbMITrace(binPath, srcName, stdinPath, maxSteps);
        }

        sendJson(res, 200, {
          ok: true,
          runtimeLabel: language === 'cpp' ? 'G++ + GDB' : 'GCC + GDB',
          gccVersion: avail,
          gdbVersion: info.gdbVersion,
          diagnostics,
          stdout: direct.stdout,
          stderr: direct.stderr,
          exitCode: direct.exitCode,
          killed: direct.killed,
          rawSteps: gdbResult.steps,
          truncated: gdbResult.truncated,
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // --- Python (real sys.settrace runtime tracer — supports ALL installed libraries!) ---
      if (language === 'python') {
        if (!info.pythonVersion) return sendJson(res, 503, { ok: false, error: 'python not available' });
        const srcPath = path.join(tmpDir, 'prog.py');
        fs.writeFileSync(srcPath, code, 'utf8');
        const pyArgs = detectedPythonCmd === 'py' ? ['-3', PY_TRACER, srcPath] : [PY_TRACER, srcPath];
        const direct = await runDirect(detectedPythonCmd, pyArgs, stdinText, tmpDir, 5000);
        const marker = '__CFLOW_TRACE__';
        const mIdx = direct.stdout.indexOf(marker);
        if (mIdx !== -1) {
          try {
            const pkt = JSON.parse(direct.stdout.slice(mIdx + marker.length));
            const needInput = Number(pkt.missingInputs) > 0;
            const ok = !!pkt.ok || needInput;
            const failed = !ok;
            sendJson(res, 200, {
              ok,
              compileError: failed,
              runtimeLabel: `${info.pythonVersion} (settrace)`,
              diagnostics: failed
                ? [{ line: pkt.errorLine || 1, severity: 'error', message: String(pkt.stderr || 'Runtime error').slice(0, 220), source: 'gcc' }]
                : [],
              stdout: pkt.stdout || '',
              stderr: pkt.stderr || '',
              exitCode: needInput ? null : (pkt.exitCode ?? 0),
              rawSteps: Array.isArray(pkt.rawSteps) ? pkt.rawSteps : [],
              truncated: !!pkt.truncated,
              missingInputs: Number(pkt.missingInputs) || 0,
              promptStdout: pkt.promptStdout || '',
              durationMs: Date.now() - startMs,
            });
            return;
          } catch {}
        }
        const failed = direct.exitCode !== 0 && !direct.killed;
        sendJson(res, 200, {
          ok: !failed,
          compileError: failed,
          runtimeLabel: info.pythonVersion,
          diagnostics: failed ? parseGenericDiagnostics(direct.stderr, 'python') : [],
          stdout: direct.stdout,
          stderr: direct.stderr,
          exitCode: direct.exitCode,
          rawSteps: [],
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // --- JavaScript (Node + V8 Inspector runtime tracer!) ---
      if (language === 'javascript') {
        if (!info.nodeVersion) return sendJson(res, 503, { ok: false, error: 'node not available' });
        const srcPath = path.join(tmpDir, 'prog.js');
        fs.writeFileSync(srcPath, code, 'utf8');
        const direct = await runDirect('node', [JS_TRACER, srcPath], stdinText, tmpDir, 5000);
        const marker = '__CFLOW_TRACE__';
        const mIdx = direct.stdout.indexOf(marker);
        if (mIdx !== -1) {
          try {
            const pkt = JSON.parse(direct.stdout.slice(mIdx + marker.length));
            const failed = !pkt.ok;
            sendJson(res, 200, {
              ok: !!pkt.ok,
              compileError: failed,
              runtimeLabel: `Node ${info.nodeVersion} (inspector)`,
              diagnostics: failed
                ? [{ line: pkt.errorLine || 1, severity: 'error', message: String(pkt.stderr || 'Runtime error').slice(0, 220), source: 'gcc' }]
                : [],
              stdout: pkt.stdout || '',
              stderr: pkt.stderr || '',
              exitCode: pkt.exitCode ?? 0,
              rawSteps: Array.isArray(pkt.rawSteps) ? pkt.rawSteps : [],
              truncated: !!pkt.truncated,
              durationMs: Date.now() - startMs,
            });
            return;
          } catch {}
        }
        const failed = direct.exitCode !== 0 && !direct.killed;
        sendJson(res, 200, {
          ok: !failed,
          compileError: failed,
          runtimeLabel: `Node ${info.nodeVersion}`,
          diagnostics: failed ? parseGenericDiagnostics(direct.stderr, 'javascript') : [],
          stdout: direct.stdout,
          stderr: direct.stderr,
          exitCode: direct.exitCode,
          rawSteps: [],
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // --- Java (OpenJDK single-file source execution: `java Main.java`) ---
      if (language === 'java') {
        if (!info.javaVersion) return sendJson(res, 503, { ok: false, error: 'java not available' });
        const classMatch = code.match(/\bclass\s+([A-Za-z_]\w*)/);
        const fileName = `${classMatch ? classMatch[1] : 'Main'}.java`;
        const srcPath = path.join(tmpDir, fileName);
        fs.writeFileSync(srcPath, code, 'utf8');
        const direct = await runDirect('java', [srcPath], stdinText, tmpDir, 5000);
        const failed = direct.exitCode !== 0 && !direct.killed;
        sendJson(res, 200, {
          ok: !failed,
          compileError: failed,
          runtimeLabel: 'Java',
          diagnostics: failed ? parseGenericDiagnostics(direct.stderr, 'java') : [],
          stdout: direct.stdout,
          stderr: direct.stderr,
          exitCode: direct.exitCode,
          rawSteps: [],
          durationMs: Date.now() - startMs,
        });
        return;
      }
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startMs,
      });
    } finally {
      if (tmpDir) {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      }
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

// Real OS PTY WebSocket server (`/api/term`) — localhost Origin enforced (CSWSH safe)
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  if (url.pathname !== '/api/term') {
    socket.destroy();
    return;
  }
  if (!isAllowedLocalOrigin(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const reqCwd = expandHome(url.searchParams.get('cwd') || '');
  const cwd = reqCwd && fs.existsSync(reqCwd) ? reqCwd : os.homedir();

  // Native Windows fallback shell (POSIX pty/fcntl/termios are unavailable on win32)
  if (IS_WIN) {
    const shellBin = process.env.COMSPEC?.toLowerCase().includes('cmd') ? 'powershell.exe' : (process.env.SHELL || 'powershell.exe');
    const winArgs = shellBin.toLowerCase().includes('powershell') ? ['-NoLogo', '-NoProfile'] : [];
    const shellProc = spawn(shellBin, winArgs, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let lineBuf = '';

    const toCrLf = (buf) => buf.toString('utf8').replace(/\r?\n/g, '\r\n');
    if (ws.readyState === ws.OPEN) {
      ws.send('\x1b[36m[CFlow Windows Shell — zero-dependency mode]\x1b[0m\r\n');
    }

    shellProc.stdout.on('data', (chunk) => {
      if (ws.readyState === ws.OPEN) ws.send(toCrLf(chunk));
    });
    shellProc.stderr.on('data', (chunk) => {
      if (ws.readyState === ws.OPEN) ws.send(`\x1b[31m${toCrLf(chunk)}\x1b[0m`);
    });
    shellProc.on('error', (err) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(`\r\n\x1b[31mCould not start ${shellBin}: ${err.message}\x1b[0m\r\n`);
        try { ws.close(); } catch {}
      }
    });
    shellProc.on('close', () => {
      try { ws.close(); } catch {}
    });

    ws.on('message', (data) => {
      const str = data.toString('utf8');
      if (str.startsWith('{"type":"resize"')) return;
      if (str === '\r' || str === '\n') {
        if (ws.readyState === ws.OPEN) ws.send('\r\n');
        try { shellProc.stdin.write(lineBuf + '\n'); } catch {}
        lineBuf = '';
      } else if (str === '\x7f' || str === '\b') {
        if (lineBuf.length > 0) {
          lineBuf = lineBuf.slice(0, -1);
          if (ws.readyState === ws.OPEN) ws.send('\b \b');
        }
      } else if (str === '\x03') {
        lineBuf = '';
        try { shellProc.kill('SIGINT'); } catch {}
      } else if (str >= ' ') {
        lineBuf += str;
        if (ws.readyState === ws.OPEN) ws.send(str);
      }
    });

    ws.on('close', () => {
      try { shellProc.kill(); } catch {}
    });
    ws.on('error', () => {
      try { shellProc.kill(); } catch {}
    });
    return;
  }

  const ptyProc = spawn(detectedPythonCmd, [PTY_HELPER], {
    env: { ...process.env, CFLOW_TERM_CWD: cwd },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  ptyProc.stdout.on('data', (chunk) => {
    if (ws.readyState === ws.OPEN) ws.send(chunk.toString('utf8'));
  });
  ptyProc.stderr.on('data', (chunk) => {
    if (ws.readyState === ws.OPEN) ws.send(chunk.toString('utf8'));
  });
  ptyProc.on('close', () => {
    try { ws.close(); } catch {}
  });

  ws.on('message', (data) => {
    const str = data.toString('utf8');
    // Check for JSON resize/init control messages
    if (str.startsWith('{"type":"resize"')) {
      try {
        const obj = JSON.parse(str);
        if (obj.cols && obj.rows) {
          ptyProc.stdin.write(`\x1e${JSON.stringify({ resize: [obj.cols, obj.rows] })}\n`);
          return;
        }
      } catch {}
    }
    try { ptyProc.stdin.write(str); } catch {}
  });

  ws.on('close', () => {
    try { ptyProc.kill('SIGTERM'); } catch {}
  });
  ws.on('error', () => {
    try { ptyProc.kill('SIGTERM'); } catch {}
  });
});

server.listen(PORT, HOST, () => {
  detectToolchain().then((info) => {
    console.log(`[cflow-bridge] listening on http://${HOST}:${PORT} (PTY ws://.../api/term)`);
    console.log(
      `[cflow-bridge] c:${info.gccVersion ? 'ok' : 'no'} cpp:${info.gppVersion ? 'ok' : 'no'} py:${info.pythonVersion ? 'ok' : 'no'} js:${info.nodeVersion ? 'ok' : 'no'} java:${info.javaVersion ? 'ok' : 'no'}`
    );
  });
});
