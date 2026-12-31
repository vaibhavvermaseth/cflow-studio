import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodePane } from './components/CodePane';
import { CompareView } from './components/CompareView';
import { ComplexityPane } from './components/ComplexityPane';
import { DesktopSetupModal } from './components/DesktopSetupModal';
import { FlowchartPane } from './components/FlowchartPane';
import { Icon } from './components/Icon';
import { MemoryPane } from './components/MemoryPane';
import { PlaybackBar } from './components/PlaybackBar';
import { QuestionBar } from './components/QuestionBar';
import { SatinRibbonEdge } from './components/SatinRibbonEdge';
import { SaveFileModal } from './components/SaveFileModal';
import { SettingsModal } from './components/SettingsModal';
import { TerminalDrawer, TerminalHandle } from './components/TerminalDrawer';
import { ThemeToggle } from './components/ThemeToggle';
import { TUTORIAL_STEPS, TutorialOverlay } from './components/TutorialOverlay';
import { traceC } from './engine';
import { checkGCCBridge } from './engine/gccClient';
import { findProblemById, PROBLEM_BANK } from './generator/problemBank';
import { resolveQuestionToC } from './generator/router';
import { getLanguageSpec, LANGUAGES } from './languages/registry';
import { getSampleCode } from './languages/samples';
import {
  AppSettings,
  GCCBridgeStatus,
  GenerationTier,
  LanguageId,
  TraceResult,
} from './types';

const STORAGE_KEY = 'cflow-studio-settings-v1';
const THEME_KEY = 'cflow-studio-theme-v1';
const LAYOUT_KEY = 'cflow-studio-workbench-v1';

type PanelId = 'code' | 'flowchart' | 'terminal';
type DockZone = 'left' | 'right' | 'top' | 'bottom';

interface WorkbenchLayout {
  zones: Record<PanelId, DockZone>;
  splitX: number;      // Left column % (20..80)
  topHeight: number;   // px
  bottomHeight: number;// px
}

const DEFAULT_LAYOUT: WorkbenchLayout = {
  zones: { code: 'left', flowchart: 'right', terminal: 'bottom' },
  splitX: 43,
  topHeight: 190,
  bottomHeight: 205,
};

function loadLayout(): WorkbenchLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_LAYOUT,
      ...parsed,
      zones: { ...DEFAULT_LAYOUT.zones, ...(parsed.zones || {}) },
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  preferGCC: true,
  bridgeUrl: '',
  stdin: '',
  ai: {
    provider: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.0-flash',
    apiKey: '',
  },
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed, ai: { ...DEFAULT_SETTINGS.ai, ...(parsed.ai || {}) } };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {}
  return 'dark';
}

type InsightTab = 'memory' | 'bigo';
type MobileStage = 'both' | 'code' | 'flow';

const PANEL_META: Record<PanelId, { label: string; icon: string }> = {
  code: { label: 'Code', icon: 'code' },
  flowchart: { label: 'Flowchart', icon: 'account_tree' },
  terminal: { label: 'Terminal', icon: 'terminal' },
};

export const App: React.FC = () => {
  const initialProb = PROBLEM_BANK[0];

  const [theme, setTheme] = useState<'light' | 'dark'>(loadTheme);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [savedPath, setSavedPath] = useState<string>('');
  const [gccStatus, setGccStatus] = useState<GCCBridgeStatus>({ available: false });

  // VS Code-style Dockable Workbench State
  const [layout, setLayout] = useState<WorkbenchLayout>(loadLayout);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [maximized, setMaximized] = useState<PanelId | null>(null);
  const [draggingPanel, setDraggingPanel] = useState<PanelId | null>(null);
  const [hoverZone, setHoverZone] = useState<DockZone | null>(null);

  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [dockRevealed, setDockRevealed] = useState(false);
  const [dockPinned, setDockPinned] = useState(false);
  const [insightTab, setInsightTab] = useState<InsightTab>('bigo');
  const [mobileStage, setMobileStage] = useState<MobileStage>('both');
  const dockHideTimerRef = useRef<number | null>(null);

  const showDock = () => {
    if (dockHideTimerRef.current) {
      window.clearTimeout(dockHideTimerRef.current);
      dockHideTimerRef.current = null;
    }
    setDockRevealed(true);
  };
  const scheduleHideDock = () => {
    if (dockPinned) return;
    if (dockHideTimerRef.current) window.clearTimeout(dockHideTimerRef.current);
    dockHideTimerRef.current = window.setTimeout(() => setDockRevealed(false), 180);
  };

  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);

  const [language, setLanguage] = useState<LanguageId>('c');
  const [query, setQuery] = useState('write a program to print fibonacci');
  const [programTitle, setProgramTitle] = useState(initialProb.title);
  const [code, setCode] = useState(initialProb.code);
  const [activeTier, setActiveTier] = useState<GenerationTier>('tier1-bank');
  const [activeTierLabel, setActiveTierLabel] = useState('Tier 1 · Offline');
  const [activeProblemId, setActiveProblemId] = useState<string | undefined>(initialProb.id);
  const [teachingSummary, setTeachingSummary] = useState<string | undefined>(initialProb.teachingSummary);
  const [comparePairId, setComparePairId] = useState<string | undefined>(initialProb.comparePairId);
  const [notice, setNotice] = useState<string | null>(null);

  const [trace, setTrace] = useState<TraceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  const [compareOpen, setCompareOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<[string, string]>(['fibonacci-iterative', 'fibonacci-recursive']);

  const termHandleRef = useRef<TerminalHandle | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch {}
  }, [layout]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f0f11' : '#f5f5f7');
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }, [theme]);

  const saveSettings = (next: AppSettings) => {
    setSettings(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {}
  };

  const recheckGCC = useCallback(async () => {
    setGccStatus(await checkGCCBridge(settings.bridgeUrl));
  }, [settings.bridgeUrl]);

  useEffect(() => { recheckGCC(); }, [recheckGCC]);

  const runSimulation = useCallback(
    async (srcCode: string, customStdin?: string, langOverride?: LanguageId, showInTerminal = false) => {
      const targetLang = langOverride ?? language;
      setBusy(true);
      setIsPlaying(false);
      setNotice(null);
      if (showInTerminal) setTerminalOpen(true);
      try {
        const res = await traceC(srcCode, {
          language: targetLang,
          stdin: customStdin ?? settings.stdin,
          preferGCC: settings.preferGCC,
          bridgeUrl: settings.bridgeUrl,
          maxSteps: 400,
        });
        setTrace(res);
        setStepIdx(0);
        if (res.backend === 'gcc' || res.backend === 'native') {
          setGccStatus((prev) => ({ ...prev, available: true }));
        }
        if (res.truncated) setNotice('Trace capped for smooth playback — lower n for the full run.');

        if (showInTerminal) {
          const printToTerm = () => {
            if (res.backend === 'builtin' && res.missingInputs && res.missingInputs > 0) {
              termHandleRef.current?.requestInput(res.missingInputs, res.promptStdout);
              return;
            }
            const lines: string[] = [
              `\r\n\x1b[36m[${res.backendLabel} · ${res.durationMs}ms]\x1b[0m\r\n`,
            ];
            if (res.diagnostics.length > 0) {
              for (const d of res.diagnostics.slice(0, 5)) {
                lines.push(`\x1b[31mL${d.line} [${d.severity}]: ${d.message}\x1b[0m\r\n`);
              }
            }
            if (res.stdout) {
              lines.push(`\x1b[32m${res.stdout.replace(/\r?\n/g, '\r\n')}\x1b[0m`);
              if (!res.stdout.endsWith('\n')) lines.push('\r\n');
            } else if (res.ok) {
              lines.push('\x1b[90m(no output)\x1b[0m\r\n');
            }
            if (res.exitCode !== null) {
              const col = res.exitCode === 0 ? '90' : '31';
              lines.push(`\x1b[${col}m[exit ${res.exitCode}]\x1b[0m\r\n`);
            }
            termHandleRef.current?.writeOutput(lines.join(''));
          };
          // Give xterm.js a tick to mount if Terminal just opened
          window.setTimeout(printToTerm, terminalOpen ? 20 : 280);
        }
      } finally {
        setBusy(false);
      }
    },
    [language, settings.stdin, settings.preferGCC, settings.bridgeUrl, terminalOpen]
  );

  useEffect(() => { runSimulation(initialProb.code, initialProb.defaultStdin); }, []);

  const handleLanguageChange = async (nextLang: LanguageId) => {
    setLanguage(nextLang);
    setSavedPath('');
    const sample = getSampleCode(activeProblemId, nextLang);
    setCode(sample);
    await runSimulation(sample, settings.stdin, nextLang);
  };

  // Save current file to disk & execute interactively inside the live OS bash terminal!
  const handleRunInTerminal = async () => {
    const spec = getLanguageSpec(language);
    let targetPath = savedPath;
    const base = settings.bridgeUrl ? settings.bridgeUrl.replace(/\/+$/, '') : '';
    if (!targetPath) {
      try {
        const d = await fetch(`${base}/api/fs/defaults`).then((r) => r.json());
        targetPath = d?.suggestedDir ? `${d.suggestedDir}/main${spec.ext}` : `~/Documents/cflow-code/main${spec.ext}`;
      } catch {
        targetPath = `~/Documents/cflow-code/main${spec.ext}`;
      }
    }
    try {
      const res = await fetch(`${base}/api/fs/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: targetPath, content: code }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save file');
      setSavedPath(data.savedPath);
      setTerminalOpen(true);

      const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
      let cmd = '';
      if (language === 'c') {
        const bin = data.savedPath.replace(/\.c$/, '') || '/tmp/cflow_prog';
        cmd = `gcc -std=c11 -Wall ${q(data.savedPath)} -o ${q(bin)} -lm && ${q(bin)}`;
      } else if (language === 'cpp') {
        const bin = data.savedPath.replace(/\.cpp$/, '') || '/tmp/cflow_prog';
        cmd = `g++ -std=c++17 -Wall ${q(data.savedPath)} -o ${q(bin)} -lm && ${q(bin)}`;
      } else if (language === 'python') {
        cmd = `python3 ${q(data.savedPath)}`;
      } else if (language === 'javascript') {
        cmd = `node ${q(data.savedPath)}`;
      } else {
        cmd = `java ${q(data.savedPath)}`;
      }

      // Give WebSocket PTY a moment to connect if Terminal was just opened
      setTimeout(() => termHandleRef.current?.sendCommand(cmd), 380);
    } catch {
      // No local OS bridge running — run cleanly in Browser Mode terminal instead!
      setTerminalOpen(true);
      await runSimulation(code, settings.stdin, language, true);
      setNotice('Ran in Browser Mode terminal (click "Setup OS" for a real local shell).');
    }
  };

  const totalSteps = trace?.steps.length ?? 0;
  useEffect(() => {
    if (!isPlaying || totalSteps === 0) return;
    const ms = Math.max(120, Math.round(640 / speed));
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= totalSteps - 1) { setIsPlaying(false); return prev; }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(timer);
  }, [isPlaying, totalSteps, speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
        return;
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || compareOpen || settingsOpen || tutorialOpen || saveOpen) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setStepIdx((s) => Math.min(Math.max(0, totalSteps - 1), s + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setStepIdx((s) => Math.max(0, s - 1));
      } else if (e.key === 'Escape') {
        setLeftOpen(false);
        setRightOpen(false);
        setMaximized(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [totalSteps, compareOpen, settingsOpen, tutorialOpen, saveOpen]);

  const applyTutorialStep = (idx: number) => {
    setTutorialStep(idx);
    const s = TUTORIAL_STEPS[idx];
    if (!s) return;
    if (s.openLeft !== undefined) setLeftOpen(s.openLeft);
    if (s.openRight !== undefined) setRightOpen(s.openRight);
    if (s.rightTab) setInsightTab(s.rightTab);
  };

  const handleQuestionSubmit = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    setBusy(true);
    setNotice(null);
    const gen = await resolveQuestionToC(q, settings.ai);
    setActiveTier(gen.tier);
    setActiveTierLabel(gen.tierLabel.replace(' • ', ' · '));
    if (gen.error) { setNotice(gen.error); setBusy(false); return; }
    if (gen.warning) { setNotice(gen.warning); setBusy(false); return; }
    const codeForLang = language !== 'c' && gen.problemId ? getSampleCode(gen.problemId, language) : gen.code;
    setProgramTitle(gen.title);
    setCode(codeForLang);
    setActiveProblemId(gen.problemId);
    setTeachingSummary(gen.teachingSummary);
    setComparePairId(gen.comparePairId);
    setLeftOpen(false);
    await runSimulation(codeForLang, gen.stdin, language);
  };

  const handleSelectPreset = async (id: string) => {
    const prob = findProblemById(id);
    if (!prob) return;
    const codeForLang = language === 'c' ? prob.code : getSampleCode(prob.id, language);
    setQuery(prob.promptExamples[0]);
    setProgramTitle(prob.title);
    setActiveTier('tier1-bank');
    setActiveTierLabel('Tier 1 · Offline');
    setActiveProblemId(prob.id);
    setTeachingSummary(prob.teachingSummary);
    setComparePairId(prob.comparePairId);
    setCode(codeForLang);
    setLeftOpen(false);
    await runSimulation(codeForLang, prob.defaultStdin, language);
  };

  const openComparison = (a = 'fibonacci-iterative', b = 'fibonacci-recursive') => {
    setIsPlaying(false);
    setLeftOpen(false);
    setRightOpen(false);
    setCompareIds([a, b]);
    setCompareOpen(true);
  };

  // --- Drag & Drop Docking ---
  const dropPanelOnZone = (panel: PanelId, zone: DockZone) => {
    setLayout((prev) => ({
      ...prev,
      zones: { ...prev.zones, [panel]: zone },
    }));
    setDraggingPanel(null);
    setHoverZone(null);
  };

  // --- Resizable Splitters ---
  const startSplitX = (e: React.PointerEvent) => {
    e.preventDefault();
    const box = workbenchRef.current?.getBoundingClientRect();
    if (!box) return;
    const onMove = (ev: PointerEvent) => {
      const pct = Math.min(78, Math.max(22, ((ev.clientX - box.left) / box.width) * 100));
      setLayout((prev) => ({ ...prev, splitX: Number(pct.toFixed(1)) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startSplitBottom = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = layout.bottomHeight;
    const onMove = (ev: PointerEvent) => {
      const nextH = Math.min(440, Math.max(110, startH + (startY - ev.clientY)));
      setLayout((prev) => ({ ...prev, bottomHeight: Math.round(nextH) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startSplitTop = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = layout.topHeight;
    const onMove = (ev: PointerEvent) => {
      const nextH = Math.min(420, Math.max(110, startH + (ev.clientY - startY)));
      setLayout((prev) => ({ ...prev, topHeight: Math.round(nextH) }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeStep = trace?.steps[Math.min(stepIdx, Math.max(0, totalSteps - 1))] ?? null;

  const visiblePanels: PanelId[] = terminalOpen ? ['code', 'flowchart', 'terminal'] : ['code', 'flowchart'];
  const panelsIn = (z: DockZone) => visiblePanels.filter((p) => layout.zones[p] === z);

  const renderPanelContent = (pid: PanelId) => {
    if (pid === 'code') {
      return (
        <CodePane
          language={language}
          code={code}
          onChange={(next) => {
            setCode(next);
            setActiveTier('tier3-direct');
            setActiveTierLabel(`Tier 3 · Direct ${language.toUpperCase()}`);
          }}
          onRun={(override) => runSimulation(override ?? code, undefined, language, true)}
          onSave={() => setSaveOpen(true)}
          onRunInTerminal={handleRunInTerminal}
          activeStep={activeStep}
          diagnostics={trace?.diagnostics ?? []}
          savedFilePath={savedPath}
        />
      );
    }
    if (pid === 'flowchart') {
      return (
        <FlowchartPane
          flowgraphs={trace?.flowgraphs ?? {}}
          activeStep={activeStep}
          isPlaying={isPlaying}
          speed={speed}
        />
      );
    }
    return (
      <TerminalDrawer
        ref={termHandleRef}
        theme={theme}
        bridgeUrl={settings.bridgeUrl}
        language={language}
        stdin={settings.stdin}
        onRunCommand={(stdinOverride) => {
          const nextIn = stdinOverride !== undefined ? stdinOverride : settings.stdin;
          if (stdinOverride !== undefined) saveSettings({ ...settings, stdin: stdinOverride });
          runSimulation(code, nextIn, language, true);
        }}
        onSetStdin={(next) => saveSettings({ ...settings, stdin: next })}
        onChangeLanguage={(lang) => handleLanguageChange(lang)}
        onOpenSetup={() => setSetupOpen(true)}
        onClose={() => setTerminalOpen(false)}
      />
    );
  };

  const renderSlotCard = (pid: PanelId) => (
    <div
      key={pid}
      className={`wb-slot clay-panel ${draggingPanel === pid ? 'is-dragging' : ''} ${maximized === pid ? 'is-maximized' : ''}`}
    >
      {/* Slim draggable VS Code slot chrome */}
      <div
        className="wb-drag-bar"
        draggable
        onDragStart={(e) => {
          setDraggingPanel(pid);
          e.dataTransfer.setData('text/plain', pid);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDraggingPanel(null);
          setHoverZone(null);
        }}
        title="Drag to dock on Left, Right, Top, or Bottom"
      >
        <Icon name="drag_indicator" size={14} className="drag-grip" />
        <span className="wb-slot-label">{PANEL_META[pid].label}</span>
        <div className="wb-slot-actions">
          <button
            type="button"
            className="wb-mini-btn"
            onClick={() => setMaximized((m) => (m === pid ? null : pid))}
            title={maximized === pid ? 'Restore panel' : 'Maximize panel'}
          >
            <Icon name={maximized === pid ? 'close_fullscreen' : 'open_in_full'} size={12} />
          </button>
        </div>
      </div>
      <div className="wb-slot-body">{renderPanelContent(pid)}</div>
    </div>
  );

  const leftPanels = panelsIn('left');
  const rightPanels = panelsIn('right');
  const topPanels = panelsIn('top');
  const bottomPanels = panelsIn('bottom');
  const hasMid = leftPanels.length > 0 || rightPanels.length > 0;
  const bothMid = leftPanels.length > 0 && rightPanels.length > 0;

  return (
    <div className="app-shell">
      {/* Slim Header (46px) */}
      <header className="app-header">
        <div className="hdr-left">
          <button
            type="button"
            className={`clay-icon-btn sm ${leftOpen ? 'active' : ''}`}
            onClick={() => setLeftOpen((v) => !v)}
            title="Questions & Presets"
          >
            <Icon name={leftOpen ? 'menu_open' : 'menu'} size={20} />
          </button>

          <div className="brand">
            <img src="/icon.svg" alt="CFlow Studio" className="brand-icon" />
            <div className="brand-text">
              <h1>CFlow Studio</h1>
              <span className="brand-sub">{programTitle}</span>
            </div>
          </div>
        </div>

        <div className="lang-switch" role="tablist" aria-label="Programming language">
          {LANGUAGES.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              aria-selected={language === l.id}
              className={language === l.id ? 'active' : ''}
              onClick={() => handleLanguageChange(l.id)}
              title={l.label}
            >
              {l.shortLabel}
            </button>
          ))}
        </div>

        <div className="mobile-stage-switch" role="tablist">
          <button type="button" className={mobileStage === 'both' ? 'active' : ''} onClick={() => setMobileStage('both')}>Both</button>
          <button type="button" className={mobileStage === 'code' ? 'active' : ''} onClick={() => setMobileStage('code')}>Code</button>
          <button type="button" className={mobileStage === 'flow' ? 'active' : ''} onClick={() => setMobileStage('flow')}>Flow</button>
        </div>

        <div className="hdr-right">
          <button
            type="button"
            className={`clay-btn xs ${terminalOpen ? 'active' : ''}`}
            onClick={() => setTerminalOpen((v) => !v)}
            title="Toggle Real OS Terminal (Ctrl+`)"
          >
            <Icon name="terminal" size={15} />
            <span className="hide-mobile">Terminal</span>
          </button>

          <button
            type="button"
            className="clay-icon-btn sm"
            onClick={() => { setLayout(DEFAULT_LAYOUT); setMaximized(null); }}
            title="Reset docked layout"
          >
            <Icon name="grid_view" size={17} />
          </button>

          <button
            type="button"
            className="clay-icon-btn sm"
            onClick={() => { setTutorialOpen(true); applyTutorialStep(0); }}
            title="Tutorial"
          >
            <Icon name="school" size={17} />
          </button>

          <ThemeToggle theme={theme} onToggle={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))} />

          <button
            type="button"
            className={`clay-btn xs ${rightOpen ? 'active' : ''}`}
            onClick={() => setRightOpen((v) => !v)}
            title="Memory & Big-O Insights"
          >
            <Icon name="speed" size={15} />
            <span className="hide-mobile">Insights</span>
          </button>
        </div>
      </header>

      {notice && (
        <div className="notice-bar">
          <Icon name="info" size={15} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}><Icon name="close" size={15} /></button>
        </div>
      )}

      {/* VS Code-Style Drag-Drop & Resizable Workbench */}
      <main ref={workbenchRef} className={`workbench mobile-${mobileStage}`}>
        {/* Drop-zone guides appear ONLY while actively dragging a panel header */}
        {draggingPanel && (
          <div className="drop-overlay">
            {(['top', 'left', 'right', 'bottom'] as DockZone[]).map((z) => (
              <div
                key={z}
                className={`drop-zone zone-${z} ${hoverZone === z ? 'hover' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setHoverZone(z); }}
                onDragLeave={() => setHoverZone((h) => (h === z ? null : h))}
                onDrop={(e) => {
                  e.preventDefault();
                  const pid = (e.dataTransfer.getData('text/plain') as PanelId) || draggingPanel;
                  if (pid) dropPanelOnZone(pid, z);
                }}
              >
                <span>Dock {z.toUpperCase()}</span>
              </div>
            ))}
          </div>
        )}

        {maximized ? (
          <div className="wb-max-wrap">{renderSlotCard(maximized)}</div>
        ) : (
          <div className="wb-stack">
            {topPanels.length > 0 && (
              <>
                <div className="wb-row-zone" style={{ height: `${layout.topHeight}px` }}>
                  {topPanels.map(renderSlotCard)}
                </div>
                <div className="splitter-h" onPointerDown={startSplitTop} title="Drag to resize" />
              </>
            )}

            {hasMid && (
              <div
                className={`wb-mid-zone ${bothMid ? 'two-col' : 'one-col'}`}
                style={bothMid ? { gridTemplateColumns: `${layout.splitX}% 6px 1fr` } : undefined}
              >
                {leftPanels.length > 0 && (
                  <div className="wb-col-zone">{leftPanels.map(renderSlotCard)}</div>
                )}
                {bothMid && (
                  <div className="splitter-v" onPointerDown={startSplitX} title="Drag to resize" />
                )}
                {rightPanels.length > 0 && (
                  <div className="wb-col-zone">{rightPanels.map(renderSlotCard)}</div>
                )}
              </div>
            )}

            {bottomPanels.length > 0 && (
              <>
                <div className="splitter-h" onPointerDown={startSplitBottom} title="Drag to resize" />
                <div className="wb-row-zone" style={{ height: `${layout.bottomHeight}px` }}>
                  {bottomPanels.map(renderSlotCard)}
                </div>
              </>
            )}
          </div>
        )}

        {/* Auto-hiding Video-Player-Style Compact Dock (reveals on arrow hover or tap) */}
        <div
          className={`dock-hover-shell ${dockRevealed || dockPinned ? 'revealed' : ''}`}
          onMouseEnter={showDock}
          onMouseLeave={scheduleHideDock}
        >
          <button
            type="button"
            className="dock-reveal-arrow"
            onClick={() => {
              const next = !dockPinned;
              setDockPinned(next);
              setDockRevealed(next);
            }}
            aria-label={dockRevealed || dockPinned ? 'Hide controls' : 'Show playback controls'}
            aria-expanded={dockRevealed || dockPinned}
            title={dockPinned ? 'Unpin playback bar' : 'Hover to reveal / click to pin playback bar'}
          >
            <Icon name={dockRevealed || dockPinned ? 'keyboard_arrow_down' : 'keyboard_arrow_up'} size={18} />
          </button>

          <div className="dock-slide-panel">
            <PlaybackBar
              steps={trace?.steps ?? []}
              currentIndex={stepIdx}
              isPlaying={isPlaying}
              speed={speed}
              stdout={trace?.stdout ?? ''}
              exitCode={trace?.exitCode ?? null}
              complexity={trace?.complexity}
              onPlayToggle={() => {
                if (totalSteps > 0 && stepIdx >= totalSteps - 1) setStepIdx(0);
                setIsPlaying((p) => !p);
              }}
              onStepBack={() => { setIsPlaying(false); setStepIdx((s) => Math.max(0, s - 1)); }}
              onStepForward={() => { setIsPlaying(false); setStepIdx((s) => Math.min(Math.max(0, totalSteps - 1), s + 1)); }}
              onRestart={() => { setIsPlaying(false); setStepIdx(0); }}
              onSeek={(idx) => { setIsPlaying(false); setStepIdx(idx); }}
              onSpeedChange={setSpeed}
              onOpenBigO={() => { setInsightTab('bigo'); setRightOpen(true); }}
            />
          </div>
        </div>
      </main>

      {/* Monochrome Silk Pull Tabs */}
      {!leftOpen && (
        <button type="button" className="ribbon-pull-tab left" onClick={() => setLeftOpen(true)} title="Menu & Presets">
          <Icon name="menu" size={16} />
        </button>
      )}
      {!rightOpen && (
        <button type="button" className="ribbon-pull-tab right" onClick={() => setRightOpen(true)} title="Memory & Big-O">
          <Icon name="speed" size={16} />
        </button>
      )}

      {(leftOpen || rightOpen) && !tutorialOpen && (
        <div className="drawer-scrim" onClick={() => { setLeftOpen(false); setRightOpen(false); }} />
      )}

      {/* Left Satin-Ribbon Drawer */}
      <aside className={`ribbon-drawer left ${leftOpen ? 'open' : ''}`}>
        <div className="drawer-inner">
          <div className="drawer-head">
            <div className="drawer-head-title"><Icon name="apps" size={18} filled /><span>Menu</span></div>
            <button type="button" className="clay-icon-btn xs" onClick={() => setLeftOpen(false)}><Icon name="close" size={16} /></button>
          </div>
          <div className="drawer-scroll">
            <QuestionBar
              query={query}
              onQueryChange={setQuery}
              onSubmit={handleQuestionSubmit}
              onSelectPreset={handleSelectPreset}
              activeTier={activeTier}
              activeTierLabel={activeTierLabel}
              busy={busy}
              activeProblemId={activeProblemId}
            />
            <div className="drawer-divider" />
            <div className="drawer-footer-actions">
              <button type="button" className="clay-btn primary full" onClick={() => openComparison(activeProblemId?.includes('factorial') ? 'factorial' : 'fibonacci-iterative', activeProblemId?.includes('factorial') ? 'factorial-recursive' : 'fibonacci-recursive')}>
                <Icon name="compare_arrows" size={17} /><span>Compare Iterative vs Recursive</span>
              </button>
              <button type="button" className="clay-btn full" onClick={() => { setLeftOpen(false); setSettingsOpen(true); }}>
                <Icon name="settings" size={17} /><span>Settings &amp; AI Key</span>
              </button>
              <div className={`runtime-chip ${trace?.backend === 'gcc' || trace?.backend === 'native' ? 'gcc' : 'builtin'}`}>
                <Icon name={trace?.backend === 'gcc' || trace?.backend === 'native' ? 'verified' : 'offline_bolt'} size={14} filled />
                <span>{trace?.backendLabel || `${language.toUpperCase()} Offline Engine`}</span>
              </div>
            </div>
          </div>
        </div>
        <SatinRibbonEdge side="left" />
      </aside>

      {/* Right Satin-Ribbon Drawer */}
      <aside className={`ribbon-drawer right ${rightOpen ? 'open' : ''}`}>
        <SatinRibbonEdge side="right" />
        <div className="drawer-inner">
          <div className="drawer-head">
            <div className="segmented-tabs two" role="tablist">
              <button type="button" role="tab" aria-selected={insightTab === 'memory'} className={insightTab === 'memory' ? 'active' : ''} onClick={() => setInsightTab('memory')}>
                <Icon name="layers" size={15} /><span>Memory</span>
              </button>
              <button type="button" role="tab" aria-selected={insightTab === 'bigo'} className={insightTab === 'bigo' ? 'active' : ''} onClick={() => setInsightTab('bigo')}>
                <Icon name="speed" size={15} /><span>Big-O</span>
              </button>
            </div>
            <button type="button" className="clay-icon-btn xs" onClick={() => setRightOpen(false)}><Icon name="close" size={16} /></button>
          </div>
          <div className="drawer-panel-body">
            {insightTab === 'memory' && <MemoryPane activeStep={activeStep} finalStdout={trace?.stdout ?? ''} exitCode={trace?.exitCode ?? null} />}
            {insightTab === 'bigo' && trace && (
              <ComplexityPane
                report={trace.complexity}
                activeStep={activeStep}
                comparePairId={comparePairId}
                onCompare={() => openComparison(activeProblemId?.includes('factorial') ? 'factorial' : 'fibonacci-iterative', activeProblemId?.includes('factorial') ? 'factorial-recursive' : 'fibonacci-recursive')}
                teachingSummary={teachingSummary}
              />
            )}
          </div>
        </div>
      </aside>

      <SaveFileModal
        open={saveOpen}
        language={language}
        code={code}
        bridgeUrl={settings.bridgeUrl}
        initialPath={savedPath || undefined}
        onSaved={(p) => { setSavedPath(p); setNotice(`Saved to ${p}`); }}
        onClose={() => setSaveOpen(false)}
      />

      {compareOpen && (
        <CompareView leftId={compareIds[0]} rightId={compareIds[1]} onClose={() => setCompareOpen(false)} preferGCC={settings.preferGCC} bridgeUrl={settings.bridgeUrl} />
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} onChange={saveSettings} gccStatus={gccStatus} onRecheckGCC={recheckGCC} />

      {setupOpen && (
        <DesktopSetupModal
          onClose={() => setSetupOpen(false)}
          onRetryConnection={() => {
            recheckGCC();
            termHandleRef.current?.reconnect();
          }}
        />
      )}

      <TutorialOverlay open={tutorialOpen} stepIndex={tutorialStep} onStepChange={applyTutorialStep} onClose={() => { setTutorialOpen(false); setLeftOpen(false); setRightOpen(false); }} />
    </div>
  );
};

export default App;
