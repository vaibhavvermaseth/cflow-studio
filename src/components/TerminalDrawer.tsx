import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  isTauriNative,
  nativePtyKill,
  nativePtyResize,
  nativePtySpawn,
  nativePtyWrite,
  tauriListen,
} from '../native/tauriBridge';
import { LanguageId } from '../types';
import { Icon } from './Icon';

export interface TerminalHandle {
  sendCommand: (command: string) => void;
  runInOsTerminal: (command: string) => void;
  writeOutput: (text: string, focusConsole?: boolean) => void;
  requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
  reconnect: () => void;
}

interface TerminalPaneProps {
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  language?: LanguageId;
  stdin?: string;
  onRunCommand?: (stdinOverride?: string, isContinuation?: boolean) => void;
  onSetStdin?: (next: string) => void;
  onChangeLanguage?: (lang: LanguageId) => void;
  onOpenSetup?: () => void;
  onClose?: () => void;
}

type TermKind = 'console' | 'os';
type TermMode = 'connecting' | 'os' | 'browser';

interface TermTab {
  id: number;
  name: string;
  kind: TermKind;
}

const CONSOLE_TAB_ID = 0;

const DARK_THEME = {
  background: '#111113',
  foreground: '#e4e4e7',
  cursor: '#2997ff',
  selectionBackground: 'rgba(41, 151, 255, 0.35)',
  black: '#18181b',
  red: '#ff453a',
  green: '#30d158',
  yellow: '#ffd60a',
  blue: '#2997ff',
  magenta: '#bf5af2',
  cyan: '#64d2ff',
  white: '#e4e4e7',
};

const LIGHT_THEME = {
  background: '#fafafa',
  foreground: '#18181b',
  cursor: '#0071e3',
  selectionBackground: 'rgba(0, 113, 227, 0.2)',
  black: '#18181b',
  red: '#be123c',
  green: '#15803d',
  yellow: '#b45309',
  blue: '#0071e3',
  magenta: '#7c3aed',
  cyan: '#0e7490',
  white: '#fafafa',
};

function isLocalHost(): boolean {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function shouldAttemptOsWs(bridgeUrl?: string): boolean {
  if (bridgeUrl && bridgeUrl.trim()) return true;
  return isLocalHost();
}

function getWsUrl(bridgeUrl?: string): string {
  if (bridgeUrl && bridgeUrl.trim()) {
    const clean = bridgeUrl.trim().replace(/\/+$/, '');
    return clean.replace(/^http/, 'ws') + '/api/term';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/term`;
}

function normalizeLangAlias(raw: string): LanguageId | null {
  const s = raw.toLowerCase();
  if (s === 'c') return 'c';
  if (s === 'cpp' || s === 'c++' || s === 'cc') return 'cpp';
  if (s === 'java') return 'java';
  if (s === 'js' || s === 'javascript' || s === 'node') return 'javascript';
  if (s === 'py' || s === 'python' || s === 'python3') return 'python';
  return null;
}

interface TabHandlers {
  send: (cmd: string) => void;
  write: (text: string) => void;
  requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
}

interface SingleXtermProps {
  id: number;
  kind: TermKind;
  active: boolean;
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  attemptKey: number;
  language: LanguageId;
  stdin: string;
  onModeChange: (id: number, mode: TermMode) => void;
  onRunCommand?: (stdinOverride?: string, isContinuation?: boolean) => void;
  onSetStdin?: (next: string) => void;
  onChangeLanguage?: (lang: LanguageId) => void;
  onOpenSetup?: () => void;
  registerHandlers: (id: number, handlers: TabHandlers) => void;
  unregisterHandlers: (id: number) => void;
}

const SingleXterm: React.FC<SingleXtermProps> = ({
  id,
  kind,
  active,
  theme,
  bridgeUrl,
  attemptKey,
  language,
  stdin,
  onModeChange,
  onRunCommand,
  onSetStdin,
  onChangeLanguage,
  onOpenSetup,
  registerHandlers,
  unregisterHandlers,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const propsRef = useRef({ language, stdin, onRunCommand, onSetStdin, onChangeLanguage, onOpenSetup });
  propsRef.current = { language, stdin, onRunCommand, onSetStdin, onChangeLanguage, onOpenSetup };

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: "'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 12.5,
      lineHeight: 1.32,
      scrollback: 2500,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;
    fitRef.current = fitAddon;

    let mode: TermMode = kind === 'console' ? 'browser' : 'connecting';
    let osOpened = false;
    let awaitingInput = false;
    let inputAppendMode: 'replace' | 'append' = 'replace';
    let inputBuf = '';
    const history: string[] = [];
    let histIdx = -1;
    let disposed = false;
    let usingTauriPty = false;
    let ws: WebSocket | null = null;
    let pendingOsCmds: string[] = [];

    const flushPendingOsCmds = () => {
      if (pendingOsCmds.length === 0) return;
      const queued = [...pendingOsCmds];
      pendingOsCmds = [];
      for (const cmd of queued) {
        if (usingTauriPty) {
          nativePtyWrite(id, cmd + '\r').catch(() => {});
        } else if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(cmd + '\r');
        }
      }
      term.focus();
    };

    const prompt = () => {
      term.write('\r\n\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
    };

    const printConsoleBanner = (reason?: string) => {
      if (disposed) return;
      mode = 'browser';
      onModeChange(id, 'browser');
      term.writeln('\x1b[36mCFlow Run Console\x1b[0m \x1b[90m(interactive input + live flowchart tracing)\x1b[0m');
      if (reason) term.writeln(`\x1b[90m${reason}\x1b[0m`);
      term.writeln('\x1b[90mCommands: \x1b[0mrun [stdin] \x1b[90m|\x1b[0m stdin <vals> \x1b[90m|\x1b[0m lang <c|cpp|java|js|py> \x1b[90m|\x1b[0m clear \x1b[90m|\x1b[0m help');
      term.write('\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
    };

    const execBrowserCommand = (raw: string) => {
      const cmd = raw.trim();
      const {
        language: curLang,
        stdin: curStdin,
        onRunCommand: runCb,
        onSetStdin: stdinCb,
        onChangeLanguage: langCb,
        onOpenSetup: setupCb,
      } = propsRef.current;
      if (!cmd) {
        prompt();
        return;
      }
      history.push(cmd);
      histIdx = history.length;

      const lower = cmd.toLowerCase();
      if (lower === 'clear' || lower === 'cls') {
        term.clear();
        term.write('\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
        return;
      }
      if (lower === 'help' || lower === '?') {
        term.writeln('\r\n\x1b[1mAvailable Run Console commands:\x1b[0m');
        term.writeln('  \x1b[36mrun [values]\x1b[0m      Run & trace current code (optionally with stdin)');
        term.writeln('  \x1b[36mstdin <values>\x1b[0m    Save input values for scanf / cin / input()');
        term.writeln('  \x1b[36mlang <name>\x1b[0m       Switch language: c, cpp, java, js, py');
        term.writeln('  \x1b[36mstatus\x1b[0m            Show active runtime status');
        term.writeln('  \x1b[36msetup\x1b[0m             Open Python & local OS Terminal install guide');
        term.writeln('  \x1b[36mclear\x1b[0m             Clear the console screen');
        prompt();
        return;
      }
      if (lower === 'status') {
        term.writeln(`\r\nConsole:  \x1b[36mInteractive Run & Trace\x1b[0m`);
        term.writeln(`Language: \x1b[32m${curLang}\x1b[0m`);
        term.writeln(`Stdin:    ${curStdin ? JSON.stringify(curStdin) : '\x1b[90m(empty)\x1b[0m'}`);
        term.writeln(`Desktop:  ${isTauriNative() ? '\x1b[32mNative Tauri App\x1b[0m' : '\x1b[90mWeb Browser\x1b[0m'}`);
        prompt();
        return;
      }
      if (lower === 'setup' || lower === 'install' || lower === 'install-python' || lower === 'python') {
        term.writeln('\r\n\x1b[33mOpening OS Terminal & Python Setup Guide...\x1b[0m');
        setupCb?.();
        prompt();
        return;
      }
      if (lower === 'run' || lower.startsWith('run ')) {
        const arg = cmd.slice(3).trim();
        if (arg) {
          stdinCb?.(arg);
          term.writeln(`\r\n\x1b[90mRunning ${curLang} with stdin: ${arg}\x1b[0m`);
          runCb?.(arg, false);
        } else {
          term.writeln(`\r\n\x1b[90mRunning ${curLang}...\x1b[0m`);
          runCb?.('', false);
        }
        return;
      }
      if (lower.startsWith('stdin ')) {
        const val = cmd.slice(6).trim();
        stdinCb?.(val);
        term.writeln(`\r\n\x1b[32mSaved stdin:\x1b[0m ${val || '(empty)'}`);
        prompt();
        return;
      }
      if (lower.startsWith('lang ')) {
        const target = normalizeLangAlias(cmd.slice(5).trim());
        if (target) {
          langCb?.(target);
          term.writeln(`\r\n\x1b[32mSwitched language to ${target}\x1b[0m`);
        } else {
          term.writeln('\r\n\x1b[31mUnknown language. Use: c, cpp, java, js, py\x1b[0m');
        }
        prompt();
        return;
      }
      if (/^[-+]?\d+(?:\s+[-+]?\d+)*$/.test(cmd)) {
        stdinCb?.(cmd);
        term.writeln(`\r\n\x1b[90mUsing stdin "${cmd}" and running ${curLang}...\x1b[0m`);
        runCb?.(cmd, false);
        return;
      }
      term.writeln(`\r\n\x1b[33mUnknown console command:\x1b[0m ${cmd}`);
      term.writeln('\x1b[90mUse the \x1b[0mos 1\x1b[90m tab for full PowerShell/Bash shell commands, or type \x1b[0mhelp\x1b[90m.\x1b[0m');
      prompt();
    };

    let unlistenOut: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const sendResize = () => {
      try {
        fitAddon.fit();
        if (usingTauriPty) {
          nativePtyResize(id, term.cols, term.rows).catch(() => {});
        } else if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {}
    };

    if (kind === 'console') {
      printConsoleBanner();
    } else if (isTauriNative()) {
      onModeChange(id, 'connecting');
      term.writeln('\x1b[90m[Starting native OS terminal…]\x1b[0m');
      (async () => {
        try {
          unlistenOut = await tauriListen<{ id: number; data: string }>('pty-output', (p) => {
            if (!disposed && p.id === id) term.write(p.data);
          });
          unlistenExit = await tauriListen<{ id: number }>('pty-exit', (p) => {
            if (!disposed && p.id === id) {
              term.writeln('\r\n\x1b[90m[Native terminal session closed]\x1b[0m');
            }
          });
          fitAddon.fit();
          await nativePtySpawn(id, term.cols || 80, term.rows || 24);
          if (disposed) {
            nativePtyKill(id).catch(() => {});
            return;
          }
          usingTauriPty = true;
          mode = 'os';
          onModeChange(id, 'os');
          sendResize();
          // Give PowerShell a short moment before sending a queued "Run in Terminal" command
          if (pendingOsCmds.length > 0) {
            window.setTimeout(() => {
              if (!disposed) flushPendingOsCmds();
            }, 450);
          }
        } catch (err) {
          printConsoleBanner(`Native PTY unavailable (${err instanceof Error ? err.message : String(err)}).`);
        }
      })();
    } else if (shouldAttemptOsWs(bridgeUrl)) {
      onModeChange(id, 'connecting');
      term.writeln('\x1b[90m[Connecting to local OS terminal…]\x1b[0m');
      try {
        ws = new WebSocket(getWsUrl(bridgeUrl));
        wsRef.current = ws;

        ws.onopen = () => {
          osOpened = true;
          mode = 'os';
          onModeChange(id, 'os');
          sendResize();
          flushPendingOsCmds();
        };
        ws.onmessage = (evt) => {
          term.write(typeof evt.data === 'string' ? evt.data : '');
        };
        ws.onerror = () => {
          if (!osOpened) printConsoleBanner('Local OS bridge not detected — using Run Console.');
        };
        ws.onclose = () => {
          if (disposed) return;
          if (!osOpened) {
            printConsoleBanner('Local OS bridge not running — using Run Console.');
          } else {
            term.writeln('\r\n\x1b[90m[OS terminal session closed]\x1b[0m');
          }
        };
      } catch {
        printConsoleBanner('Local OS bridge unavailable — using Run Console.');
      }
    } else {
      printConsoleBanner('Hosted on web — real OS shells require the Desktop App or local bridge (type "setup").');
    }

    term.onData((data) => {
      if (mode === 'os') {
        if (usingTauriPty) {
          nativePtyWrite(id, data).catch(() => {});
        } else if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
        return;
      }
      if (mode !== 'browser') return;

      if (data === '\r' || data === '\n') {
        const line = inputBuf;
        inputBuf = '';
        if (awaitingInput) {
          awaitingInput = false;
          const val = line;
          const { stdin: curStdin, onSetStdin: stdinCb, onRunCommand: runCb } = propsRef.current;
          term.writeln('');
          if (inputAppendMode === 'append') {
            const nextIn = curStdin ? `${curStdin}\n${val}` : val;
            stdinCb?.(nextIn);
            runCb?.(nextIn, true);
          } else {
            const trimmed = val.trim();
            stdinCb?.(trimmed);
            if (trimmed) {
              runCb?.(trimmed, true);
            } else {
              term.writeln('\x1b[90m[Empty input — using 0]\x1b[0m');
              runCb?.('0', true);
            }
          }
          return;
        }
        execBrowserCommand(line);
      } else if (data === '\x7f' || data === '\b') {
        if (inputBuf.length > 0) {
          inputBuf = inputBuf.slice(0, -1);
          term.write('\b \b');
        }
      } else if (data === '\x03') {
        inputBuf = '';
        awaitingInput = false;
        propsRef.current.onSetStdin?.('');
        term.write('^C');
        prompt();
      } else if (data === '\x0c') {
        term.clear();
        term.write(awaitingInput ? '\x1b[33minput\x1b[0m\x1b[90m>\x1b[0m ' + inputBuf : '\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ' + inputBuf);
      } else if (data === '\x1b[A') {
        if (history.length > 0 && histIdx > 0) {
          histIdx--;
          while (inputBuf.length > 0) { term.write('\b \b'); inputBuf = inputBuf.slice(0, -1); }
          inputBuf = history[histIdx];
          term.write(inputBuf);
        }
      } else if (data === '\x1b[B') {
        if (histIdx < history.length) {
          histIdx++;
          while (inputBuf.length > 0) { term.write('\b \b'); inputBuf = inputBuf.slice(0, -1); }
          inputBuf = history[histIdx] ?? '';
          term.write(inputBuf);
        }
      } else if (data >= ' ' && data !== '\x7f') {
        inputBuf += data;
        term.write(data);
      }
    });

    registerHandlers(id, {
      send: (cmd: string) => {
        if (mode === 'os') {
          if (usingTauriPty) {
            nativePtyWrite(id, cmd + '\r').catch(() => {});
            term.focus();
            return;
          }
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(cmd + '\r');
            term.focus();
            return;
          }
        }
        if (kind === 'os' && mode === 'connecting') {
          pendingOsCmds.push(cmd);
          return;
        }
        term.writeln(`\r\n\x1b[90m$ ${cmd}\x1b[0m`);
        execBrowserCommand(cmd);
      },
      write: (text: string) => {
        term.write(text);
        if (mode === 'browser' && text.endsWith('\n') && !awaitingInput) {
          term.write('\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
        }
      },
      requestInput: (count: number, promptText?: string, inputMode: 'replace' | 'append' = 'replace') => {
        if (kind !== 'console' && mode !== 'browser') return;
        awaitingInput = true;
        inputAppendMode = inputMode;
        inputBuf = '';
        if (promptText) {
          term.write(`\r\n\x1b[32m${promptText.replace(/\r?\n/g, '\r\n')}\x1b[0m`);
          if (!promptText.endsWith('\n')) term.write('\r\n');
        } else {
          term.write('\r\n');
        }
        term.writeln(
          inputMode === 'append'
            ? `\x1b[33m[Waiting for input — type a line and press Enter, or Ctrl+C to stop]\x1b[0m`
            : `\x1b[33m[Waiting for ${count} value${count === 1 ? '' : 's'} — type separated by spaces & press Enter]\x1b[0m`
        );
        term.write('\x1b[33minput\x1b[0m\x1b[90m>\x1b[0m ');
        term.focus();
      },
    });

    const ro = new ResizeObserver(() => {
      if (container.offsetWidth > 20 && container.offsetHeight > 20) sendResize();
    });
    ro.observe(container);
    setTimeout(sendResize, 60);

    return () => {
      disposed = true;
      ro.disconnect();
      unregisterHandlers(id);
      try { unlistenOut?.(); } catch {}
      try { unlistenExit?.(); } catch {}
      if (usingTauriPty) {
        nativePtyKill(id).catch(() => {});
      }
      try { ws?.close(); } catch {}
      term.dispose();
    };
  }, [id, kind, bridgeUrl, attemptKey]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === 'dark' ? DARK_THEME : LIGHT_THEME;
    }
  }, [theme]);

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      setTimeout(() => {
        try {
          fitRef.current?.fit();
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN && termRef.current) {
            ws.send(JSON.stringify({ type: 'resize', cols: termRef.current.cols, rows: termRef.current.rows }));
          }
          termRef.current?.focus();
        } catch {}
      }, 40);
    }
  }, [active]);

  return (
    <div
      ref={hostRef}
      className="xterm-host"
      style={{ display: active ? 'block' : 'none' }}
    />
  );
};

export const TerminalDrawer = React.forwardRef<TerminalHandle, TerminalPaneProps>(
  ({ theme, bridgeUrl, language = 'c', stdin = '', onRunCommand, onSetStdin, onChangeLanguage, onOpenSetup, onClose }, ref) => {
    const [tabs, setTabs] = useState<TermTab[]>([
      { id: CONSOLE_TAB_ID, name: 'Run Output', kind: 'console' },
    ]);
    const [activeId, setActiveId] = useState(CONSOLE_TAB_ID);
    const [nextId, setNextId] = useState(1);
    const [modes, setModes] = useState<Record<number, TermMode>>({ [CONSOLE_TAB_ID]: 'browser' });
    const [attemptKey, setAttemptKey] = useState(0);

    const handlersRef = useRef<Map<number, TabHandlers>>(new Map());
    const pendingConsoleWritesRef = useRef<string[]>([]);
    const pendingInputRef = useRef<{ count: number; promptText?: string; mode?: 'replace' | 'append' } | null>(null);
    const pendingOsSendRef = useRef<string | null>(null);

    const registerHandlers = (id: number, handlers: TabHandlers) => {
      handlersRef.current.set(id, handlers);
      if (id === CONSOLE_TAB_ID) {
        if (pendingConsoleWritesRef.current.length > 0) {
          const writes = [...pendingConsoleWritesRef.current];
          pendingConsoleWritesRef.current = [];
          for (const w of writes) handlers.write(w);
        }
        if (pendingInputRef.current) {
          const req = pendingInputRef.current;
          pendingInputRef.current = null;
          handlers.requestInput(req.count, req.promptText, req.mode);
        }
      } else if (pendingOsSendRef.current) {
        const cmd = pendingOsSendRef.current;
        pendingOsSendRef.current = null;
        handlers.send(cmd);
      }
    };

    const unregisterHandlers = (id: number) => {
      handlersRef.current.delete(id);
    };

    const handleModeChange = (id: number, mode: TermMode) => {
      setModes((prev) => (prev[id] === mode ? prev : { ...prev, [id]: mode }));
    };

    const ensureOsTab = (): number => {
      const existing = tabs.find((t) => t.kind === 'os');
      if (existing) {
        setActiveId(existing.id);
        return existing.id;
      }
      const id = nextId;
      setNextId((n) => n + 1);
      setTabs((prev) => [...prev, { id, name: `os ${id}`, kind: 'os' }]);
      setActiveId(id);
      return id;
    };

    useImperativeHandle(ref, () => ({
      sendCommand: (command: string) => {
        const h = handlersRef.current.get(activeId) ?? handlersRef.current.get(CONSOLE_TAB_ID);
        h?.send(command);
      },
      runInOsTerminal: (command: string) => {
        const existing = tabs.find((t) => t.kind === 'os');
        if (existing) {
          setActiveId(existing.id);
          const h = handlersRef.current.get(existing.id);
          if (h) h.send(command);
          else pendingOsSendRef.current = command;
          return;
        }
        pendingOsSendRef.current = command;
        ensureOsTab();
      },
      writeOutput: (text: string, focusConsole = false) => {
        if (focusConsole) setActiveId(CONSOLE_TAB_ID);
        const h = handlersRef.current.get(CONSOLE_TAB_ID);
        if (h) h.write(text);
        else pendingConsoleWritesRef.current.push(text);
      },
      requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => {
        setActiveId(CONSOLE_TAB_ID);
        const h = handlersRef.current.get(CONSOLE_TAB_ID);
        if (h) h.requestInput(count, promptText, mode);
        else pendingInputRef.current = { count, promptText, mode };
      },
      reconnect: () => {
        setAttemptKey((k) => k + 1);
      },
    }));

    const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
    const activeMode: TermMode = activeTab?.kind === 'console' ? 'browser' : (modes[activeId] ?? 'connecting');

    const addOsTab = () => {
      const id = nextId;
      setNextId((n) => n + 1);
      setTabs((prev) => [...prev, { id, name: `os ${id}`, kind: 'os' }]);
      setActiveId(id);
    };

    const closeTab = (id: number) => {
      if (id === CONSOLE_TAB_ID) {
        onClose?.();
        return;
      }
      handlersRef.current.delete(id);
      const next = tabs.filter((t) => t.id !== id);
      setTabs(next);
      if (activeId === id) setActiveId(next[next.length - 1]?.id ?? CONSOLE_TAB_ID);
    };

    const canNativeShell = isTauriNative() || shouldAttemptOsWs(bridgeUrl);

    return (
      <section className="pane terminal-pane" aria-label="Integrated Terminal">
        <div className="pane-header term-bar">
          <div className="terminal-tabs" role="tablist">
            {tabs.map((t) => (
              <div
                key={t.id}
                role="tab"
                aria-selected={t.id === activeId}
                className={`term-tab ${t.id === activeId ? 'active' : ''}`}
                onClick={() => setActiveId(t.id)}
              >
                <Icon name={t.kind === 'console' ? 'play_circle' : 'terminal'} size={13} />
                <span>{t.kind === 'console' ? 'Run Output' : (modes[t.id] === 'os' ? `os ${t.id}` : t.name)}</span>
                {t.kind !== 'console' && (
                  <button
                    type="button"
                    className="term-tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                    title="Close terminal"
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="clay-icon-btn xs"
              onClick={addOsTab}
              title={canNativeShell ? 'New OS Terminal (PowerShell / Bash)' : 'New Terminal'}
              aria-label="New terminal"
            >
              <Icon name="add" size={15} />
            </button>
          </div>

          <div className="pane-actions term-actions">
            <span
              className={`term-mode-badge ${activeMode === 'os' ? 'is-os' : 'is-browser'}`}
              title={
                activeTab?.kind === 'console'
                  ? 'Interactive Run & Trace console (supports input(), scanf(), cin)'
                  : activeMode === 'os'
                  ? 'Connected to real OS PTY shell'
                  : 'Zero-setup in-browser console'
              }
            >
              {activeTab?.kind === 'console'
                ? 'Run Console'
                : activeMode === 'os'
                ? 'OS Terminal'
                : activeMode === 'connecting'
                ? 'Connecting…'
                : 'Console'}
            </span>
            {!isTauriNative() && activeMode !== 'os' && onOpenSetup && (
              <button
                type="button"
                className="term-setup-btn"
                onClick={onOpenSetup}
                title="How to install Python & connect a real OS terminal"
              >
                Setup OS
              </button>
            )}
            {onClose && (
              <button type="button" className="clay-icon-btn xs" onClick={onClose} title="Hide terminal">
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="xterm-wrap">
          {tabs.map((t) => (
            <SingleXterm
              key={t.id}
              id={t.id}
              kind={t.kind}
              active={t.id === activeId}
              theme={theme}
              bridgeUrl={bridgeUrl}
              attemptKey={attemptKey}
              language={language}
              stdin={stdin}
              onModeChange={handleModeChange}
              onRunCommand={onRunCommand}
              onSetStdin={onSetStdin}
              onChangeLanguage={onChangeLanguage}
              onOpenSetup={onOpenSetup}
              registerHandlers={registerHandlers}
              unregisterHandlers={unregisterHandlers}
            />
          ))}
        </div>
      </section>
    );
  }
);
