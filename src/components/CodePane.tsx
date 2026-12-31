import React, { useEffect, useRef, useState } from 'react';
import Editor, { loader, OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import { formatCode } from '../languages/formatter';
import { getLanguageSpec } from '../languages/registry';
import { Diagnostic, LanguageId, TraceStep } from '../types';
import { Icon } from './Icon';

// Configure local bundled workers so Monaco (VS Code's open-source editor) runs 100% offline
// in both Netlify production builds and the Tauri 2 native desktop app — zero CDN dependency!
if (typeof self !== 'undefined' && !(self as unknown as { MonacoEnvironment?: unknown }).MonacoEnvironment) {
  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker(_: unknown, label: string) {
      if (label === 'typescript' || label === 'javascript') {
        return new tsWorker();
      }
      return new editorWorker();
    },
  };
}
loader.config({ monaco });

export interface EditorTab {
  id: string;
  name: string;
  language: LanguageId;
  dirty?: boolean;
}

interface CodePaneProps {
  theme?: 'light' | 'dark';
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

function tabDotColor(name: string): string {
  const l = name.toLowerCase();
  if (l.endsWith('.py')) return '#eab308';
  if (l.endsWith('.js') || l.endsWith('.mjs') || l.endsWith('.ts')) return '#f59e0b';
  if (l.endsWith('.java')) return '#ef4444';
  if (l.endsWith('.cpp') || l.endsWith('.cc') || l.endsWith('.hpp')) return '#6366f1';
  return '#3b82f6';
}

function toMonacoLang(language: LanguageId): string {
  switch (language) {
    case 'cpp': return 'cpp';
    case 'java': return 'java';
    case 'javascript': return 'javascript';
    case 'python': return 'python';
    default: return 'c';
  }
}

export const CodePane: React.FC<CodePaneProps> = ({
  theme = 'dark',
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

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const latestRef = useRef({ code, language, onRun, onSave, onChange });
  latestRef.current = { code, language, onRun, onSave, onChange };

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    decorationsRef.current = editor.createDecorationsCollection([]);

    editor.onDidChangeCursorPosition((e) => {
      setCursorLine(e.position.lineNumber);
    });

    // Real VS Code keyboard shortcuts: Ctrl+S (Save), Ctrl+Enter (Run), Shift+Alt+F (Format)
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      latestRef.current.onSave?.();
    });
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Enter, () => {
      latestRef.current.onRun(editor.getValue());
    });
    editor.addCommand(
      monacoInstance.KeyMod.Shift | monacoInstance.KeyMod.Alt | monacoInstance.KeyCode.KeyF,
      () => {
        const cur = editor.getValue();
        const formatted = formatCode(cur, latestRef.current.language);
        latestRef.current.onChange(formatted);
        setJustFormatted(true);
        window.setTimeout(() => setJustFormatted(false), 900);
      }
    );
  };

  // Sync live error/warning squiggle markers into VS Code Monaco
  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    const markers: monaco.editor.IMarkerData[] = diagnostics.map((d) => {
      const safeLine = Math.max(1, Math.min(model.getLineCount(), d.line || 1));
      const maxCol = Math.max(2, model.getLineMaxColumn(safeLine));
      return {
        startLineNumber: safeLine,
        startColumn: 1,
        endLineNumber: safeLine,
        endColumn: maxCol,
        message: d.message,
        severity:
          d.severity === 'error'
            ? monaco.MarkerSeverity.Error
            : d.severity === 'warning'
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Info,
        source: d.source,
      };
    });
    monaco.editor.setModelMarkers(model, 'cflow', markers);
  }, [diagnostics, code, language]);

  // Highlight active executing line during playback & auto-scroll smoothly
  useEffect(() => {
    const editor = editorRef.current;
    const dec = decorationsRef.current;
    if (!editor || !dec) return;
    const model = editor.getModel();
    if (!activeStep?.line || !model || activeStep.line < 1 || activeStep.line > model.getLineCount()) {
      dec.set([]);
      return;
    }
    const ln = activeStep.line;
    dec.set([
      {
        range: new monaco.Range(ln, 1, ln, 1),
        options: {
          isWholeLine: true,
          className: 'monaco-exec-line',
          glyphMarginClassName: 'monaco-exec-glyph',
        },
      },
    ]);
    editor.revealLineInCenterIfOutsideViewport(ln, monaco.editor.ScrollType.Smooth);
  }, [activeStep?.line, activeStep?.stepIndex]);

  const handleFormat = () => {
    const formatted = formatCode(code, language);
    onChange(formatted);
    setJustFormatted(true);
    window.setTimeout(() => setJustFormatted(false), 900);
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
            onClick={() => onRun(editorRef.current?.getValue() ?? code)}
            title="Run program & trace step by step (Ctrl+Enter)"
          >
            <Icon name="play_arrow" size={14} filled />
            <span className="btn-txt">Run</span>
          </button>
        </div>
      </div>

      {/* Real Open-Source VS Code Monaco Editor */}
      <div className="editor-wrap monaco-host">
        <Editor
          height="100%"
          width="100%"
          language={toMonacoLang(language)}
          theme={theme === 'dark' ? 'vs-dark' : 'vs'}
          value={code}
          onChange={(val) => onChange(val ?? '')}
          onMount={handleMount}
          options={{
            fontFamily: "'SF Mono', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
            fontSize: 13,
            lineHeight: 20,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            insertSpaces: true,
            autoIndent: 'full',
            formatOnPaste: true,
            bracketPairColorization: { enabled: true },
            guides: { indentation: true, bracketPairs: true },
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            renderLineHighlight: 'all',
            glyphMargin: true,
            padding: { top: 8, bottom: 8 },
            overviewRulerBorder: false,
            wordWrap: 'off',
            suggestOnTriggerCharacters: true,
            quickSuggestions: { other: true, comments: false, strings: false },
          }}
        />
      </div>

      {diagnostics.length > 0 && (
        <div className="diag-strip">
          {diagnostics.slice(0, 3).map((d, i) => (
            <div
              key={i}
              className={`diag-item ${d.severity}`}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                editorRef.current?.revealLineInCenter(d.line);
                editorRef.current?.setPosition({ lineNumber: d.line, column: 1 });
                editorRef.current?.focus();
              }}
            >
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
