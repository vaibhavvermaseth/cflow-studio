import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Icon } from './Icon';

export interface TerminalHandle {
  sendCommand: (command: string) => void;
  writeOutput: (text: string) => void;
}

interface TerminalPaneProps {
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  onClose?: () => void;
}

interface TermTab {
  id: number;
  name: string;
}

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

function getWsUrl(bridgeUrl?: string): string {
  if (bridgeUrl && bridgeUrl.trim()) {
    const clean = bridgeUrl.trim().replace(/\/+$/, '');
    return clean.replace(/^http/, 'ws') + '/api/term';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/term`;
}

interface SingleXtermProps {
  id: number;
  active: boolean;
  theme: 'light' | 'dark';
  bridgeUrl?: string;
  registerHandlers: (id: number, handlers: { send: (cmd: string) => void; write: (text: string) => void }) => void;
}

const SingleXterm: React.FC<SingleXtermProps> = ({
  id,
  active,
  theme,
  bridgeUrl,
  registerHandlers,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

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

    const ws = new WebSocket(getWsUrl(bridgeUrl));
    wsRef.current = ws;

    const sendResize = () => {
      try {
        fitAddon.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {}
    };

    ws.onopen = () => {
      sendResize();
    };
    ws.onmessage = (evt) => {
      term.write(typeof evt.data === 'string' ? evt.data : '');
    };
    ws.onerror = () => {
      term.writeln('\r\n\x1b[33m[Could not connect to local OS PTY bridge — start `npm start` on desktop]\x1b[0m');
    };
    ws.onclose = () => {
      term.writeln('\r\n\x1b[90m[Terminal session closed]\x1b[0m');
    };

    term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });

    registerHandlers(id, {
      send: (cmd: string) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(cmd + '\r');
          term.focus();
        }
      },
      write: (text: string) => {
        term.write(text);
      },
    });

    const ro = new ResizeObserver(() => {
      if (container.offsetWidth > 20 && container.offsetHeight > 20) sendResize();
    });
    ro.observe(container);
    setTimeout(sendResize, 60);

    return () => {
      ro.disconnect();
      try { ws.close(); } catch {}
      term.dispose();
    };
  }, [id, bridgeUrl]);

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
  ({ theme, bridgeUrl, onClose }, ref) => {
    const [tabs, setTabs] = useState<TermTab[]>([{ id: 1, name: 'bash 1' }]);
    const [activeId, setActiveId] = useState(1);
    const [nextId, setNextId] = useState(2);
    const handlersRef = useRef<Map<number, { send: (cmd: string) => void; write: (text: string) => void }>>(new Map());

    const registerHandlers = (id: number, handlers: { send: (cmd: string) => void; write: (text: string) => void }) => {
      handlersRef.current.set(id, handlers);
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
    }));

    const addTab = () => {
      const id = nextId;
      setNextId((n) => n + 1);
      setTabs((prev) => [...prev, { id, name: `bash ${id}` }]);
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
      <section className="pane terminal-pane" aria-label="Real OS Terminal">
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
                <span>{t.name}</span>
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
              title="New OS Terminal (+)"
              aria-label="New terminal"
            >
              <Icon name="add" size={15} />
            </button>
          </div>

          <div className="pane-actions">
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
              registerHandlers={registerHandlers}
            />
          ))}
        </div>
      </section>
    );
  }
);
