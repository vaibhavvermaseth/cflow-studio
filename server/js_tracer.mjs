#!/usr/bin/env node
/**
 * CFlow Studio — Real JavaScript Runtime Tracer (node:inspector)
 * Executes ANY real JavaScript file (Map/Set, classes, closures, reduce, etc.)
 * using Node's built-in V8 Debugger inspector API, recording ONLY user lines
 * and emitting __CFLOW_TRACE__ JSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import inspector from 'node:inspector';

const targetPath = process.argv[2];
const maxSteps = Math.min(260, Math.max(20, Number(process.env.CFLOW_MAX_STEPS || 180)));

if (!targetPath || !fs.existsSync(targetPath)) {
  process.exit(2);
}

const code = fs.readFileSync(targetPath, 'utf8');
const baseName = path.basename(targetPath);
const stdinPath = path.join(path.dirname(targetPath), 'stdin.txt');
const stdinRaw = fs.existsSync(stdinPath) ? fs.readFileSync(stdinPath, 'utf8') : '';
const stdinTokens = stdinRaw.trim().split(/\s+/).filter(Boolean);
let tokIdx = 0;

const stdoutParts = [];
const stderrParts = [];
const fmtArg = (a) => {
  if (a === null) return 'null';
  if (a === undefined) return 'undefined';
  if (typeof a === 'object') {
    try { return JSON.stringify(a); } catch { return String(a); }
  }
  return String(a);
};

const fakeConsole = {
  log: (...args) => stdoutParts.push(args.map(fmtArg).join(' ')),
  info: (...args) => stdoutParts.push(args.map(fmtArg).join(' ')),
  warn: (...args) => stderrParts.push(args.map(fmtArg).join(' ')),
  error: (...args) => stderrParts.push(args.map(fmtArg).join(' ')),
};

const session = new inspector.Session();
session.connect();

const postSync = (method, params = {}) => {
  let out = null;
  session.post(method, params, (err, res) => {
    if (!err) out = res;
  });
  return out;
};

const steps = [];
let truncated = false;
let userScriptId = null;

function formatRemoteVal(obj) {
  if (!obj) return { value: 'undefined', type: 'undefined', bytes: 4 };
  if (obj.type === 'number') return { value: String(obj.value), type: 'number', bytes: 8 };
  if (obj.type === 'boolean') return { value: String(obj.value), type: 'boolean', bytes: 4 };
  if (obj.type === 'string') return { value: JSON.stringify(String(obj.value).slice(0, 48)), type: 'string', bytes: String(obj.value).length };
  if (obj.type === 'undefined') return { value: 'undefined', type: 'undefined', bytes: 4 };
  if (obj.subtype === 'null') return { value: 'null', type: 'null', bytes: 8 };
  if (obj.description) return { value: obj.description.slice(0, 56), type: obj.subtype || obj.type, bytes: 16 };
  return { value: obj.type, type: obj.type, bytes: 8 };
}

session.on('Debugger.scriptParsed', (msg) => {
  if (msg.params?.url === baseName || msg.params?.url?.endsWith('/' + baseName)) {
    userScriptId = msg.params.scriptId;
  }
});

session.on('Debugger.paused', (msg) => {
  const frames = msg.params?.callFrames || [];
  const top = frames[0];
  if (!top) {
    postSync('Debugger.resume');
    return;
  }

  const inUser = userScriptId && top.location?.scriptId === userScriptId;
  const line1 = (top.location?.lineNumber ?? 0) + 1;
  if (inUser && steps.length < maxSteps) {
    if (line1 >= 1) {
      const vars = [];
      for (const sc of top.scopeChain || []) {
        if (sc.type === 'local' || sc.type === 'block') {
          const props = postSync('Runtime.getProperties', {
            objectId: sc.object.objectId,
            ownProperties: true,
          });
          for (const p of (props?.result || []).slice(0, 16)) {
            if (p.name === 'this' || p.name === 'arguments' || p.value?.type === 'function') continue;
            const info = formatRemoteVal(p.value);
            vars.push({ name: p.name, ...info });
          }
        }
      }
      steps.push({
        line: line1,
        func: top.functionName || 'main',
        frames: frames.slice(0, 10).map((f, idx) => ({
          level: idx,
          func: f.functionName || 'main',
          file: baseName,
          line: (f.location?.lineNumber ?? 0) + 1,
        })),
        vars,
      });
    }
    postSync('Debugger.stepOver');
    return;
  }

  if (steps.length >= maxSteps) {
    truncated = true;
    postSync('Debugger.resume');
    return;
  }
  postSync('Debugger.stepOut');
});

postSync('Debugger.enable');
postSync('Debugger.setPauseOnExceptions', { state: 'none' });

let ok = true;
let errorMsg = '';
let errorLine = 1;

try {
  // Inject initial `debugger;` on line -1 so V8 pauses synchronously inside user script
  const wrapped = `(function main() { debugger;\n${code}\n})();`;
  const script = new vm.Script(wrapped, { filename: baseName, lineOffset: -1 });
  const sandbox = vm.createContext({
    console: fakeConsole,
    prompt: () => stdinTokens[tokIdx++] ?? '',
    Math,
    JSON,
    Array,
    Object,
    Map,
    Set,
    String,
    Number,
    Boolean,
    RegExp,
    Date,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  });
  script.runInContext(sandbox, { timeout: 3000 });
} catch (ex) {
  ok = false;
  errorMsg = ex instanceof Error ? `${ex.name}: ${ex.message}` : String(ex);
  const m = String(ex?.stack || '').match(new RegExp(`${baseName.replace('.', '\\.')}:(\\d+)`));
  if (m) errorLine = Math.max(1, parseInt(m[1], 10));
} finally {
  session.disconnect();
}

const packet = {
  ok,
  stdout: stdoutParts.join('\n') + (stdoutParts.length ? '\n' : ''),
  stderr: errorMsg || stderrParts.join('\n'),
  errorLine,
  exitCode: ok ? 0 : 1,
  rawSteps: steps,
  truncated,
};
process.stdout.write('__CFLOW_TRACE__' + JSON.stringify(packet));
