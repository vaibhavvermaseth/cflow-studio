import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
};

console.log('1) Testing TypeScript compilation & Vite production build...');
execFileSync('npx', ['tsc', '-b'], { cwd: ROOT, stdio: 'inherit' });
execFileSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit' });

console.log('2) Testing GCC+GDB bridge server end-to-end with real Fibonacci...');
const bridge = spawn('node', ['server/gcc-bridge.mjs'], {
  cwd: ROOT,
  env: { ...process.env, CFLOW_GCC_PORT: '4399' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const waitReady = () =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Bridge startup timeout')), 5000);
    bridge.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('listening on')) {
        clearTimeout(t);
        resolve();
      }
    });
    bridge.on('error', reject);
  });

try {
  await waitReady();
  const health = await fetch('http://127.0.0.1:4399/api/gcc/health').then((r) => r.json());
  console.log('   Health:', health);
  assert(health.available === true, 'Expected GCC to be available');

  const fibCode = `#include <stdio.h>
int main() {
    int n = 6;
    int a = 0, b = 1, next;
    for (int i = 0; i < n; i++) {
        printf("%d ", a);
        next = a + b;
        a = b;
        b = next;
    }
    return 0;
}`;
  const res = await fetch('http://127.0.0.1:4399/api/gcc/trace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: fibCode, stdin: '', maxSteps: 60 }),
  }).then((r) => r.json());

  assert(res.ok === true, `Expected GCC trace ok=true, got ${JSON.stringify(res)}`);
  assert(res.stdout.trim() === '0 1 1 2 3 5', `Expected stdout '0 1 1 2 3 5', got '${res.stdout}'`);
  assert(res.exitCode === 0, `Expected exitCode 0, got ${res.exitCode}`);
  assert(Array.isArray(res.rawSteps) && res.rawSteps.length >= 5, `Expected GDB MI steps >= 5, got ${res.rawSteps?.length}`);
  console.log(`   GCC+GDB Fibonacci passed: stdout="${res.stdout.trim()}", gdbSteps=${res.rawSteps.length}, time=${res.durationMs}ms`);

  // Compile error diagnostic test
  const badRes = await fetch('http://127.0.0.1:4399/api/gcc/trace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'int main() { int x = ; return 0; }', stdin: '' }),
  }).then((r) => r.json());
  assert(badRes.compileError === true && badRes.diagnostics.length > 0, 'Expected real GCC compile error diagnostic');
  console.log(`   GCC error diagnostic passed: L${badRes.diagnostics[0].line}: ${badRes.diagnostics[0].message}`);
} finally {
  bridge.kill('SIGKILL');
}

// Check built assets exist
assert(fs.existsSync(path.join(ROOT, 'dist/index.html')), 'dist/index.html missing');
assert(fs.existsSync(path.join(ROOT, 'dist/manifest.json')), 'dist/manifest.json missing');
assert(fs.existsSync(path.join(ROOT, 'dist/sw.js')), 'dist/sw.js missing');
console.log('ALL VERIFICATION CHECKS PASSED!');
