import React, { useMemo, useRef, useState } from 'react';
import {
  computeBlockIndentLevel,
  computeClosingIndentLevel,
  formatCode,
  formatSingleLine,
} from '../languages/formatter';
import { getLanguageSpec } from '../languages/registry';
import { Diagnostic, LanguageId, TraceStep } from '../types';
import { Icon } from './Icon';

export interface EditorTab {
  id: string;
  name: string;
  language: LanguageId;
  dirty?: boolean;
}

interface CodePaneProps {
  language: LanguageId;
  code: string;
  tabs?: EditorTab[];
  activeTabId?: string;
  onSelectTab?: (id: string) => void;
  onCloseTab?: (id: string) => void;
  onNewTab?: () => void;
  onChange: (code: string) => void;
  onRun: (overrideCode?: string) => void;
  onSave?: () => void;
  onRunInTerminal?: () => void;
  activeStep: TraceStep | null;
  diagnostics: Diagnostic[];
  savedFilePath?: string;
  compact?: boolean;
}

const OPEN_PAIRS: Record<string, string> = {
  '(': ')',
  '{': '}',
  '[': ']',
  '"': '"',
  "'": "'",
};
const CLOSE_CHARS = new Set([')', '}', ']', '"', "'"]);
const INDENT = '    ';

function tabDotColor(name: string): string {
  const l = name.toLowerCase();
  if (l.endsWith('.py')) return '#eab308';
  if (l.endsWith('.js') || l.endsWith('.mjs') || l.endsWith('.ts')) return '#f59e0b';
  if (l.endsWith('.java')) return '#ef4444';
  if (l.endsWith('.cpp') || l.endsWith('.cc') || l.endsWith('.hpp')) return '#6366f1';
  return '#3b82f6';
}

function highlightLine(line: string, language: LanguageId): React.ReactNode[] {
  const spec = getLanguageSpec(language);
  const kwSet = new Set([...spec.keywords, ...spec.types]);
  const builtinSet = new Set(spec.builtins.map((b) => b.split('.')[0]));
  const isPy = language === 'python';
  const parts: React.ReactNode[] = [];

  if (!isPy && /^\s*#/.test(line)) {
    return [<span key="pp" className="tok-pp">{line}</span>];
  }

  const regex = isPy
    ? /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?\b|[()[\]{}:,=+\-*/%<>!]+)/g
    : /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?\b|[(){}[\];,=+\-*/%<>!&|?:]+)/g;

  let last = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > last) parts.push(line.slice(last, match.index));
    const tok = match[0];
    if ((isPy && tok.startsWith('#')) || (!isPy && tok.startsWith('//'))) {
      parts.push(<span key={k++} className="tok-comment">{tok}</span>);
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      parts.push(<span key={k++} className="tok-string">{tok}</span>);
    } else if (/^\d/.test(tok)) {
      parts.push(<span key={k++} className="tok-num">{tok}</span>);
    } else if (kwSet.has(tok)) {
      parts.push(<span key={k++} className="tok-kw">{tok}</span>);
    } else if (builtinSet.has(tok) || (/^[A-Za-z_]/.test(tok) && line[match.index + tok.length] === '(')) {
      parts.push(<span key={k++} className="tok-fn">{tok}</span>);
    } else if (/^[(){}[\];,:=+\-*/%<>!&|?]+$/.test(tok)) {
      parts.push(<span key={k++} className="tok-op">{tok}</span>);
    } else {
      parts.push(tok);
    }
    last = match.index + tok.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}

export const CodePane: React.FC<CodePaneProps> = ({
  language,
  code,
  tabs = [],
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onChange,
  onRun,
  onSave,
  onRunInTerminal,
  activeStep,
  diagnostics,
  compact = false,
}) => {
  const spec = getLanguageSpec(language);
  const [justFormatted, setJustFormatted] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const lines = useMemo(() => code.split('\n'), [code]);

  const diagByLine = useMemo(() => {
    const map: Record<number, Diagnostic[]> = {};
    for (const d of diagnostics) (map[d.line] ||= []).push(d);
    return map;
  }, [diagnostics]);

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const updateCursorLine = (text: string, pos: number) => {
    setCursorLine(text.slice(0, pos).split('\n').length);
  };

  const setCursor = (pos: number, nextText?: string) => {
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.selectionStart = pos;
        textareaRef.current.selectionEnd = pos;
        textareaRef.current.focus();
        updateCursorLine(nextText ?? textareaRef.current.value, pos);
      }
    });
  };

  const handleFormat = () => {
    onChange(formatCode(code, language));
    setJustFormatted(true);
    window.setTimeout(() => setJustFormatted(false), 900);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted || !pasted.includes('\n')) return;
    e.preventDefault();
    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const next = code.slice(0, start) + pasted + code.slice(end);
    const formatted = formatCode(next, language);
    onChange(formatted);
    setJustFormatted(true);
    window.setTimeout(() => setJustFormatted(false), 800);
    setCursor(Math.min(formatted.length, start + pasted.length), formatted);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;

    // Save file shortcut: Ctrl+S / Cmd+S
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSave?.();
      return;
    }

    // Format shortcut: Shift+Alt+F
    if (e.shiftKey && e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      handleFormat();
      return;
    }

    // Tab / Shift+Tab indentation (4 spaces)
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        const lineStart = code.lastIndexOf('\n', start - 1) + 1;
        const remove = code.slice(lineStart, lineStart + 4).match(/^ {1,4}/)?.[0].length ?? 0;
        if (remove > 0) {
          const next = code.slice(0, lineStart) + code.slice(lineStart + remove);
          onChange(next);
          setCursor(Math.max(lineStart, start - remove), next);
        }
      } else {
        const next = code.slice(0, start) + INDENT + code.slice(end);
        onChange(next);
        setCursor(start + INDENT.length, next);
      }
      return;
    }

    // Automatic dedent on closing `}`
    if (spec.braceStyle && e.key === '}' && start === end) {
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const beforeOnLine = code.slice(lineStart, start);
      const afterOnLine = code.slice(start);
      if (/^[ \t]*$/.test(beforeOnLine)) {
        e.preventDefault();
        const textBeforeLine = code.slice(0, Math.max(0, lineStart - 1));
        const alignedIndent = INDENT.repeat(computeClosingIndentLevel(textBeforeLine, language));
        const updated = afterOnLine.startsWith('}')
          ? code.slice(0, lineStart) + alignedIndent + afterOnLine
          : code.slice(0, lineStart) + alignedIndent + '}' + afterOnLine;
        onChange(updated);
        setCursor(lineStart + alignedIndent.length + 1, updated);
        return;
      }
    }

    // Format-on-type when typing `;`
    if (spec.braceStyle && e.key === ';' && start === end) {
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const beforeOnLine = code.slice(lineStart, start);
      if (!/\bfor\s*\(/.test(beforeOnLine)) {
        const textBeforeLine = lineStart > 0 ? code.slice(0, lineStart - 1) : '';
        const after = code.slice(end);
        const lineIndent = INDENT.repeat(computeBlockIndentLevel(textBeforeLine, language));
        const nextLine = lineIndent + formatSingleLine(beforeOnLine + ';', language);
        e.preventDefault();
        const next = code.slice(0, lineStart) + nextLine + after;
        onChange(next);
        setCursor(lineStart + nextLine.length, next);
        return;
      }
    }

    // Smart Enter: format previous line + auto-indent inside parent block
    if (e.key === 'Enter') {
      e.preventDefault();
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const textBeforeLine = lineStart > 0 ? code.slice(0, lineStart - 1) : '';
      const beforeCaretOnLine = code.slice(lineStart, start);
      const afterCaret = code.slice(end);
      const nextChar = afterCaret[0];
      const curTrimmed = beforeCaretOnLine.trim();
      const curIndentLevel =
        spec.braceStyle && /^\}/.test(curTrimmed)
          ? computeClosingIndentLevel(textBeforeLine, language)
          : computeBlockIndentLevel(textBeforeLine, language);
      const formattedPrevLine = curTrimmed
        ? INDENT.repeat(curIndentLevel) + formatSingleLine(beforeCaretOnLine, language)
        : INDENT.repeat(curIndentLevel);
      const codeUpToNewline = code.slice(0, lineStart) + formattedPrevLine;
      const childLevel = computeBlockIndentLevel(codeUpToNewline, language);
      const childIndent = INDENT.repeat(childLevel);

      if (spec.braceStyle && curTrimmed.endsWith('{') && nextChar === '}') {
        const closeIndent = INDENT.repeat(Math.max(0, childLevel - 1));
        const next = `${codeUpToNewline}\n${childIndent}\n${closeIndent}${afterCaret}`;
        onChange(next);
        setCursor(codeUpToNewline.length + 1 + childIndent.length, next);
        return;
      }
      const next = `${codeUpToNewline}\n${childIndent}${afterCaret}`;
      onChange(next);
      setCursor(codeUpToNewline.length + 1 + childIndent.length, next);
      return;
    }

    // Python `else:` / `elif:` auto-align
    if (language === 'python' && e.key === ':' && start === end) {
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const beforeOnLine = code.slice(lineStart, start);
      const trimmed = beforeOnLine.trim();
      if (/^(else|elif\b|except\b|finally\b)/.test(trimmed)) {
        const textBeforeLine = lineStart > 0 ? code.slice(0, lineStart - 1) : '';
        const formatted = INDENT.repeat(computeClosingIndentLevel(textBeforeLine, language)) + formatSingleLine(trimmed + ':', language);
        e.preventDefault();
        const next = code.slice(0, lineStart) + formatted + code.slice(end);
        onChange(next);
        setCursor(lineStart + formatted.length, next);
        return;
      }
    }

    // Pair backspace
    if (e.key === 'Backspace' && start === end && start > 0) {
      if (OPEN_PAIRS[code[start - 1]] === code[start]) {
        e.preventDefault();
        const updated = code.slice(0, start - 1) + code.slice(start + 1);
        onChange(updated);
        setCursor(start - 1, updated);
        return;
      }
    }

    // Skip closing delimiter
    if (CLOSE_CHARS.has(e.key) && start === end && code[start] === e.key) {
      e.preventDefault();
      setCursor(start + 1);
      return;
    }

    // Auto-close delimiter
    if (OPEN_PAIRS[e.key]) {
      e.preventDefault();
      const closer = OPEN_PAIRS[e.key];
      const selected = code.slice(start, end);
      const next = code.slice(0, start) + e.key + selected + closer + code.slice(end);
      onChange(next);
      setCursor(selected ? end + 2 : start + 1, next);
      return;
    }
  };

  return (
    <section className={`pane code-pane ${compact ? 'compact' : ''}`}>
      {/* VS Code-style Multi-Tab Header + Actions */}
      <div className="pane-header editor-tab-bar">
        <div className="editor-tabs" role="tablist" aria-label="Open files">
          {tabs.length > 0 ? (
            tabs.map((tab) => {
              const active = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={active}
                  className={`editor-tab ${active ? 'active' : ''}`}
                  onClick={() => onSelectTab?.(tab.id)}
                  title={tab.name}
                >
                  <span className="fe-dot" style={{ background: tabDotColor(tab.name) }} />
                  <span className="editor-tab-name">{tab.name}</span>
                  {tab.dirty && <span className="editor-tab-dirty" aria-label="Unsaved">●</span>}
                  {onCloseTab && tabs.length > 1 && (
                    <button
                      type="button"
                      className="editor-tab-close"
                      aria-label={`Close ${tab.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  )}
                </div>
              );
            })
          ) : (
            <div className="pane-title">
              <Icon name="code" size={15} />
              <span>{spec.label}</span>
            </div>
          )}
          {onNewTab && (
            <button
              type="button"
              className="editor-tab-add"
              onClick={onNewTab}
              title="New file tab"
              aria-label="New file tab"
            >
              <Icon name="add" size={15} />
            </button>
          )}
        </div>

        <div className="pane-actions">
          <span className="pill subtle editor-ln-pill">Ln {cursorLine}</span>
          <button
            type="button"
            className={`clay-btn xs ${justFormatted ? 'active' : ''}`}
            onClick={handleFormat}
            title="Format code (Shift+Alt+F)"
          >
            <Icon name={justFormatted ? 'check' : 'format_align_left'} size={13} />
            <span className="btn-txt">{justFormatted ? 'Done' : 'Format'}</span>
          </button>
          {onSave && (
            <button type="button" className="clay-icon-btn xs" onClick={onSave} title="Save file (Ctrl+S)">
              <Icon name="save" size={14} />
            </button>
          )}
          {onRunInTerminal && (
            <button type="button" className="clay-icon-btn xs" onClick={onRunInTerminal} title="Run interactively in terminal">
              <Icon name="terminal" size={14} />
            </button>
          )}
          <button
            type="button"
            className="clay-btn xs primary"
            onClick={() => onRun(code)}
            title="Run program & trace step by step"
          >
            <Icon name="play_arrow" size={14} filled />
            <span className="btn-txt">Run</span>
          </button>
        </div>
      </div>

      {/* Always-live VS Code syntax-colored editor (no Edit button needed!) */}
      <div className="editor-wrap">
        <div className="vscode-editor">
          <div ref={gutterRef} className="editor-gutter" aria-hidden="true">
            {lines.map((_, idx) => {
              const ln = idx + 1;
              const isCur = ln === cursorLine;
              const isExec = activeStep?.line === ln;
              const hasErr = (diagByLine[ln] ?? []).some((d) => d.severity === 'error');
              return (
                <div
                  key={ln}
                  className={`editor-gline ${isCur ? 'current' : ''} ${isExec ? 'exec' : ''} ${hasErr ? 'err' : ''}`}
                >
                  {isExec ? '▸' : ln}
                </div>
              );
            })}
          </div>
          <div className="editor-code-area">
            <pre ref={highlightRef} className="editor-highlight-layer" aria-hidden="true">
              {lines.map((line, idx) => {
                const ln = idx + 1;
                const isExec = activeStep?.line === ln;
                const hasErr = (diagByLine[ln] ?? []).some((d) => d.severity === 'error');
                return (
                  <div
                    key={ln}
                    className={`editor-hline ${ln === cursorLine ? 'current' : ''} ${isExec ? 'exec' : ''} ${hasErr ? 'has-error' : ''}`}
                  >
                    {line.length > 0 ? highlightLine(line, language) : ' '}
                  </div>
                );
              })}
            </pre>
            <textarea
              ref={textareaRef}
              className="editor-overlay-textarea"
              value={code}
              onChange={(e) => {
                onChange(e.target.value);
                updateCursorLine(e.target.value, e.target.selectionStart);
              }}
              onKeyDown={handleKeyDown}
              onKeyUp={(e) => updateCursorLine(e.currentTarget.value, e.currentTarget.selectionStart)}
              onPaste={handlePaste}
              onScroll={syncScroll}
              onClick={(e) => updateCursorLine(e.currentTarget.value, e.currentTarget.selectionStart)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              wrap="off"
              placeholder={`Start typing ${spec.label} code — the flowchart builds automatically as you type…`}
            />
          </div>
        </div>
      </div>

      {diagnostics.length > 0 && (
        <div className="diag-strip">
          {diagnostics.slice(0, 3).map((d, i) => (
            <div key={i} className={`diag-item ${d.severity}`}>
              <Icon name="warning" size={13} />
              <span>
                <strong>L{d.line}:</strong> {d.message}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
