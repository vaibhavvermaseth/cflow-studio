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
  writeOutput: (text: string) => void;
  requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
  reconnect: () => void;
}

interface TerminalPaneProps {
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  language?: LanguageId;
  stdin?: string;
  onRunCommand?: (stdinOverride?: string) => void;
  onSetStdin?: (next: string) => void;
  onChangeLanguage?: (lang: LanguageId) => void;
  onOpenSetup?: () => void;
  onClose?: () => void;
}

interface TermTab {
  id: number;
  name: string;
}

type TermMode = 'connecting' | 'os' | 'browser';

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

interface SingleXtermProps {
  id: number;
  active: boolean;
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  attemptKey: number;
  language: LanguageId;
  stdin: string;
  onModeChange: (id: number, mode: TermMode) => void;
  onRunCommand?: (stdinOverride?: string) => void;
  onSetStdin?: (next: string) => void;
  onChangeLanguage?: (lang: LanguageId) => void;
  onOpenSetup?: () => void;
  registerHandlers: (
    id: number,
    handlers: {
      send: (cmd: string) => void;
      write: (text: string) => void;
      requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
    }
  ) => void;
}

const SingleXterm: React.FC<SingleXtermProps> = ({
  id,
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
      scrollback: 2000,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;
    fitRef.current = fitAddon;

    let mode: TermMode = 'connecting';
    let osOpened = false;
    let awaitingInput = false;
    let inputAppendMode: 'replace' | 'append' = 'replace';
    let inputBuf = '';
    const history: string[] = [];
    let histIdx = -1;
    let disposed = false;

    const prompt = () => {
      term.write('\r\n\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
    };

    const printBrowserBanner = (reason?: string) => {
      if (disposed || mode === 'browser') return;
      mode = 'browser';
      onModeChange(id, 'browser');
      term.writeln('\x1b[36mCFlow Browser Terminal\x1b[0m \x1b[90m(zero setup · works on Windows/Mac/Linux/Android)\x1b[0m');
      if (reason) term.writeln(`\x1b[90m${reason}\x1b[0m`);
      term.writeln('\x1b[90mCommands: \x1b[0mrun [stdin] \x1b[90m|\x1b[0m stdin <vals> \x1b[90m|\x1b[0m lang <c|cpp|java|js|py> \x1b[90m|\x1b[0m status \x1b[90m|\x1b[0m setup \x1b[90m|\x1b[0m clear \x1b[90m|\x1b[0m help');
      term.write('\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ');
    };

    const execBrowserCommand = (raw: string) => {
      const cmd = raw.trim();
      const { language: curLang, stdin: curStdin, onRunCommand: runCb, onSetStdin: stdinCb, onChangeLanguage: langCb, onOpenSetup: setupCb } = propsRef.current;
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
        term.writeln('\r\n\x1b[1mAvailable Browser Terminal commands:\x1b[0m');
        term.writeln('  \x1b[36mrun [values]\x1b[0m      Run the current code (optionally with stdin values)');
        term.writeln('  \x1b[36mstdin <values>\x1b[0m    Save input values for scanf / cin / input()');
        term.writeln('  \x1b[36mlang <name>\x1b[0m       Switch language: c, cpp, java, js, py');
        term.writeln('  \x1b[36mstatus\x1b[0m            Show active runtime & bridge status');
        term.writeln('  \x1b[36msetup\x1b[0m             Open Python & local OS Terminal install guide');
        term.writeln('  \x1b[36mclear\x1b[0m             Clear the terminal screen');
        term.writeln('\x1b[90mTip: Typing plain numbers like "5 10" saves them as stdin and runs!\x1b[0m');
        prompt();
        return;
      }
      if (lower === 'status') {
        term.writeln(`\r\nMode:     \x1b[36mBrowser Mode\x1b[0m (no local OS bridge connected)`);
        term.writeln(`Language: \x1b[32m${curLang}\x1b[0m`);
        term.writeln(`Stdin:    ${curStdin ? JSON.stringify(curStdin) : '\x1b[90m(empty)\x1b[0m'}`);
        term.writeln(`Tip:      Type \x1b[36msetup\x1b[0m to install Python & unlock the full OS shell.`);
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
          runCb?.(arg);
        } else {
          term.writeln(`\r\n\x1b[90mRunning ${curLang}...\x1b[0m`);
          runCb?.();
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
      // If user types bare numeric/value input (e.g. "6" or "10 20"), treat it as stdin & run!
      if (/^[-+]?\d+(?:\s+[-+]?\d+)*$/.test(cmd)) {
        stdinCb?.(cmd);
        term.writeln(`\r\n\x1b[90mUsing stdin "${cmd}" and running ${curLang}...\x1b[0m`);
        runCb?.(cmd);
        return;
      }
      term.writeln(`\r\n\x1b[33mUnknown browser command:\x1b[0m ${cmd}`);
      term.writeln('\x1b[90mType \x1b[0mhelp\x1b[90m for commands, or \x1b[0msetup\x1b[90m to connect a real OS terminal.\x1b[0m');
      prompt();
    };

    let ws: WebSocket | null = null;
    let usingTauriPty = false;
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

    // Priority 1: Native Tauri 2 ConPTY / PTY (zero Python, zero Node, instant PowerShell/Bash!)
    if (isTauriNative()) {
      onModeChange(id, 'connecting');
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
        } catch (err) {
          printBrowserBanner(`Native PTY unavailable (${err instanceof Error ? err.message : String(err)}) — using Browser Mode.`);
        }
      })();
    } else if (shouldAttemptOsWs(bridgeUrl)) {
      onModeChange(id, 'connecting');
      try {
        ws = new WebSocket(getWsUrl(bridgeUrl));
        wsRef.current = ws;

        ws.onopen = () => {
          osOpened = true;
          mode = 'os';
          onModeChange(id, 'os');
          sendResize();
        };
        ws.onmessage = (evt) => {
          term.write(typeof evt.data === 'string' ? evt.data : '');
        };
        ws.onerror = () => {
          if (!osOpened) printBrowserBanner('Local OS bridge not detected — switched cleanly to Browser Mode.');
        };
        ws.onclose = () => {
          if (disposed) return;
          if (!osOpened) {
            printBrowserBanner('Local OS bridge not running — switched cleanly to Browser Mode.');
          } else {
            term.writeln('\r\n\x1b[90m[OS terminal session closed]\x1b[0m');
          }
        };
      } catch {
        printBrowserBanner('Using Browser Mode (local OS bridge unavailable).');
      }
    } else {
      // Static remote host (Netlify / HTTPS) — instant zero-error Browser Mode!
      printBrowserBanner('Hosted on web — real OS shells require running locally (type "setup").');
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

      // Handle interactive line editing in Browser Mode
      if (data === '\r' || data === '\n') {
        const line = inputBuf;
        inputBuf = '';
        if (awaitingInput) {
          awaitingInput = false;
          const val = line.trim();
          const { stdin: curStdin, onSetStdin: stdinCb, onRunCommand: runCb } = propsRef.current;
          term.writeln('');
          if (inputAppendMode === 'append') {
            const nextIn = curStdin ? `${curStdin}\n${val}` : val;
            stdinCb?.(nextIn);
            runCb?.(nextIn);
          } else {
            stdinCb?.(val);
            if (val) {
              runCb?.(val);
            } else {
              term.writeln('\x1b[90m[Empty input — using 0]\x1b[0m');
              runCb?.('0');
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
        if (inputAppendMode === 'append') propsRef.current.onSetStdin?.('');
        term.write('^C');
        prompt();
      } else if (data === '\x0c') {
        term.clear();
        term.write(awaitingInput ? '\x1b[33minput\x1b[0m\x1b[90m>\x1b[0m ' + inputBuf : '\x1b[36mcflow\x1b[0m\x1b[90m>\x1b[0m ' + inputBuf);
      } else if (data === '\x1b[A') {
        // Arrow Up
        if (history.length > 0 && histIdx > 0) {
          histIdx--;
          while (inputBuf.length > 0) { term.write('\b \b'); inputBuf = inputBuf.slice(0, -1); }
          inputBuf = history[histIdx];
          term.write(inputBuf);
        }
      } else if (data === '\x1b[B') {
        // Arrow Down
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
        if (mode !== 'browser') return;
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
            : `\x1b[33m[scanf waiting for ${count} value${count === 1 ? '' : 's'} — type value(s) separated by spaces & press Enter]\x1b[0m`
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
      try { unlistenOut?.(); } catch {}
      try { unlistenExit?.(); } catch {}
      if (usingTauriPty) {
        nativePtyKill(id).catch(() => {});
      }
      try { ws?.close(); } catch {}
      term.dispose();
    };
  }, [id, bridgeUrl, attemptKey]);

  // Update theme live without restarting shell session!
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === 'dark' ? DARK_THEME : LIGHT_THEME;
    }
  }, [theme]);

  // Fit & focus when switching back to this tab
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
    const [tabs, setTabs] = useState<TermTab[]>([{ id: 1, name: 'term 1' }]);
    const [activeId, setActiveId] = useState(1);
    const [nextId, setNextId] = useState(2);
    const [modes, setModes] = useState<Record<number, TermMode>>({});
    const [attemptKey, setAttemptKey] = useState(0);
    const handlersRef = useRef<
      Map<
        number,
        {
          send: (cmd: string) => void;
          write: (text: string) => void;
          requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
        }
      >
    >(new Map());

    const registerHandlers = (
      id: number,
      handlers: {
        send: (cmd: string) => void;
        write: (text: string) => void;
        requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => void;
      }
    ) => {
      handlersRef.current.set(id, handlers);
    };

    const handleModeChange = (id: number, mode: TermMode) => {
      setModes((prev) => (prev[id] === mode ? prev : { ...prev, [id]: mode }));
    };

    useImperativeHandle(ref, () => ({
      sendCommand: (command: string) => {
        const h = handlersRef.current.get(activeId) ?? handlersRef.current.values().next().value;
        h?.send(command);
      },
      writeOutput: (text: string) => {
        const h = handlersRef.current.get(activeId) ?? handlersRef.current.values().next().value;
        h?.write(text);
      },
      requestInput: (count: number, promptText?: string, mode?: 'replace' | 'append') => {
        const h = handlersRef.current.get(activeId) ?? handlersRef.current.values().next().value;
        h?.requestInput(count, promptText, mode);
      },
      reconnect: () => {
        setAttemptKey((k) => k + 1);
      },
    }));

    const activeMode: TermMode = modes[activeId] ?? 'browser';

    const addTab = () => {
      const id = nextId;
      setNextId((n) => n + 1);
      setTabs((prev) => [...prev, { id, name: `term ${id}` }]);
      setActiveId(id);
    };

    const closeTab = (id: number) => {
      handlersRef.current.delete(id);
      if (tabs.length <= 1) {
        onClose?.();
        return;
      }
      const next = tabs.filter((t) => t.id !== id);
      setTabs(next);
      if (activeId === id) setActiveId(next[next.length - 1].id);
    };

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
                <Icon name="terminal" size={13} />
                <span>{modes[t.id] === 'os' ? `os ${t.id}` : t.name}</span>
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
              </div>
            ))}
            <button
              type="button"
              className="clay-icon-btn xs"
              onClick={addTab}
              title="New Terminal (+)"
              aria-label="New terminal"
            >
              <Icon name="add" size={15} />
            </button>
          </div>

          <div className="pane-actions term-actions">
            <span
              className={`term-mode-badge ${activeMode === 'os' ? 'is-os' : 'is-browser'}`}
              title={activeMode === 'os' ? 'Connected to real OS PTY shell' : 'Zero-setup in-browser terminal'}
            >
              {activeMode === 'os' ? 'OS Terminal' : activeMode === 'connecting' ? 'Connecting…' : 'Browser Mode'}
            </span>
            {activeMode === 'browser' && onOpenSetup && (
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
            />
          ))}
        </div>
      </section>
    );
  }
);
