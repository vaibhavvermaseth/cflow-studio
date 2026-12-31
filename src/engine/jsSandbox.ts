export interface JsSandboxResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error?: string;
  errorLine?: number;
  exitCode: number;
  durationMs: number;
}

/**
 * Zero-dependency sandboxed JavaScript execution inside a Blob Web Worker.
 * Lets visitors on Netlify/Windows/Mac/Android run ANY complex modern JS
 * natively in the browser with no DOM/storage access and a hard timeout.
 */
export function runJsInSandbox(code: string, stdin = '', timeoutMs = 2500): Promise<JsSandboxResult> {
  const startMs = performance.now();
  return new Promise((resolve) => {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      resolve({
        ok: false,
        stdout: '',
        stderr: 'Web Workers are unavailable in this environment.',
        error: 'Web Workers unavailable',
        exitCode: 1,
        durationMs: 0,
      });
      return;
    }

    const workerSource = `
self.onmessage = function(e) {
  const { code, stdin } = e.data;
  const out = [];
  const err = [];
  const tokens = String(stdin || '').trim().split(/\\s+/).filter(Boolean);
  let tokIdx = 0;
  const fmt = (a) => {
    if (a === null) return 'null';
    if (a === undefined) return 'undefined';
    if (typeof a === 'object') {
      try { return JSON.stringify(a); } catch { return String(a); }
    }
    return String(a);
  };
  const console = {
    log: (...args) => out.push(args.map(fmt).join(' ')),
    info: (...args) => out.push(args.map(fmt).join(' ')),
    warn: (...args) => err.push(args.map(fmt).join(' ')),
    error: (...args) => err.push(args.map(fmt).join(' ')),
  };
  const prompt = () => tokens[tokIdx++] ?? '';
  try {
    const fn = new Function('console', 'prompt', code);
    fn(console, prompt);
    self.postMessage({ ok: true, stdout: out.join('\\n') + (out.length ? '\\n' : ''), stderr: err.join('\\n') });
  } catch (ex) {
    let line = 1;
    const m = String(ex && ex.stack || '').match(/<anonymous>:(\\d+):(\\d+)/);
    if (m) line = Math.max(1, parseInt(m[1], 10) - 2);
    self.postMessage({
      ok: false,
      stdout: out.join('\\n') + (out.length ? '\\n' : ''),
      stderr: err.join('\\n'),
      error: ex && ex.message ? String(ex.message) : String(ex),
      errorLine: line,
    });
  }
};`;

    let worker: Worker | null = null;
    let url = '';
    let settled = false;

    const finish = (res: JsSandboxResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (worker) { try { worker.terminate(); } catch {} }
      if (url) { try { URL.revokeObjectURL(url); } catch {} }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        stdout: '',
        stderr: 'Execution timed out (possible infinite loop).',
        error: 'Execution timed out (>2.5s).',
        errorLine: 1,
        exitCode: 124,
        durationMs: Math.round(performance.now() - startMs),
      });
    }, timeoutMs);

    try {
      const blob = new Blob([workerSource], { type: 'application/javascript' });
      url = URL.createObjectURL(blob);
      worker = new Worker(url);
      worker.onmessage = (evt) => {
        const d = evt.data || {};
        finish({
          ok: !!d.ok,
          stdout: d.stdout || '',
          stderr: d.stderr || '',
          error: d.error,
          errorLine: d.errorLine,
          exitCode: d.ok ? 0 : 1,
          durationMs: Math.round(performance.now() - startMs),
        });
      };
      worker.onerror = (evt) => {
        finish({
          ok: false,
          stdout: '',
          stderr: evt.message || 'Runtime error',
          error: evt.message || 'Runtime error',
          errorLine: evt.lineno ? Math.max(1, evt.lineno) : 1,
          exitCode: 1,
          durationMs: Math.round(performance.now() - startMs),
        });
      };
      worker.postMessage({ code, stdin });
    } catch (ex) {
      finish({
        ok: false,
        stdout: '',
        stderr: ex instanceof Error ? ex.message : String(ex),
        error: ex instanceof Error ? ex.message : String(ex),
        errorLine: 1,
        exitCode: 1,
        durationMs: Math.round(performance.now() - startMs),
      });
    }
  });
}
