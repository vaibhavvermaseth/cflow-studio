#!/usr/bin/env node
/**
 * Cross-platform launcher for CFlow Studio (Windows / macOS / Linux).
 * Starts the local multi-language bridge + real OS terminal server alongside Vite.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

console.log('Starting CFlow Studio bridge on http://127.0.0.1:4321 ...');
const bridge = spawn(process.execPath, [path.join(root, 'server', 'gcc-bridge.mjs')], {
  cwd: root,
  stdio: 'inherit',
});

console.log('Starting CFlow Studio dev server (http://localhost:5173) ...');
const vite = spawn(isWin ? 'npm.cmd' : 'npm', ['run', 'dev'], {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
});

const cleanup = () => {
  try { bridge.kill(); } catch {}
  try { vite.kill(); } catch {}
};

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
vite.on('exit', (code) => { cleanup(); process.exit(code ?? 0); });
bridge.on('exit', (code) => {
  if (code && code !== 0) {
    console.warn(`[cflow-start] bridge exited with code ${code} — UI remains available in Browser Mode.`);
  }
});
