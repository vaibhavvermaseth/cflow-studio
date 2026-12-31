import { Diagnostic, LanguageId } from '../types';

/**
 * Lightweight zero-dependency bridge to Tauri 2's native Rust backend.
 * Uses window.__TAURI_INTERNALS__ directly so web/Netlify builds need zero
 * extra Tauri npm runtime overhead!
 */

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriEventGlobal {
  listen: <T = unknown>(event: string, handler: (evt: { payload: T }) => void) => Promise<() => void>;
}

export function isTauriNative(): boolean {
  return typeof window !== 'undefined' && !!(window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

export async function tauriInvoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!internals) throw new Error('Tauri runtime not available');
  return internals.invoke<T>(cmd, args);
}

export async function tauriListen<T = unknown>(
  event: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const win = window as unknown as {
    __TAURI__?: { event?: TauriEventGlobal };
    __TAURI_INTERNALS__?: TauriInternals & {
      transformCallback?: (cb: (evt: { payload: T }) => void, once?: boolean) => number;
    };
  };
  if (win.__TAURI__?.event?.listen) {
    return win.__TAURI__.event.listen<T>(event, (evt) => handler(evt.payload));
  }
  // Fallback via __TAURI_INTERNALS__ event plugin when withGlobalTauri is disabled
  const internals = win.__TAURI_INTERNALS__;
  if (internals?.transformCallback) {
    const cbId = internals.transformCallback((evt) => handler(evt.payload));
    const eventId = await internals.invoke<number>('plugin:event|listen', {
      event,
      target: { kind: 'Any' },
      handler: cbId,
    });
    return () => {
      internals.invoke('plugin:event|unlisten', { event, eventId }).catch(() => {});
    };
  }
  return () => {};
}

export interface NativeToolchainInfo {
  available: boolean;
  os: string;
  gccVersion?: string;
  gppVersion?: string;
  gdbVersion?: string;
  pythonVersion?: string;
  nodeVersion?: string;
  javaVersion?: string;
  pythonCmd: string;
}

export interface NativeRawStep {
  line: number;
  func: string;
  frames: { level: number; func: string; file: string; line: number }[];
  vars: { name: string; type: string; value: string; bytes: number }[];
}

export interface NativeRunResult {
  ok: boolean;
  compileError: boolean;
  runtimeLabel: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  diagnostics: Diagnostic[];
  rawSteps?: NativeRawStep[];
  truncated?: boolean;
  missingInputs?: number;
  promptStdout?: string;
  durationMs: number;
}

export async function nativeDetectToolchain(): Promise<NativeToolchainInfo | null> {
  if (!isTauriNative()) return null;
  try {
    return await tauriInvoke<NativeToolchainInfo>('native_detect_toolchain');
  } catch {
    return null;
  }
}

export async function nativeRunCode(
  code: string,
  language: LanguageId,
  stdin = ''
): Promise<NativeRunResult | null> {
  if (!isTauriNative()) return null;
  try {
    return await tauriInvoke<NativeRunResult>('native_run_code', { code, language, stdin });
  } catch {
    return null;
  }
}

export async function nativePtySpawn(id: number, cols: number, rows: number, cwd?: string): Promise<string> {
  return tauriInvoke<string>('pty_spawn', { id, cols, rows, cwd: cwd ?? null });
}

export async function nativePtyWrite(id: number, data: string): Promise<void> {
  return tauriInvoke<void>('pty_write', { id, data });
}

export async function nativePtyResize(id: number, cols: number, rows: number): Promise<void> {
  return tauriInvoke<void>('pty_resize', { id, cols, rows });
}

export async function nativePtyKill(id: number): Promise<void> {
  return tauriInvoke<void>('pty_kill', { id });
}

export async function nativeSaveRunFile(fileName: string, content: string): Promise<string> {
  return tauriInvoke<string>('native_save_run_file', { fileName, content });
}
