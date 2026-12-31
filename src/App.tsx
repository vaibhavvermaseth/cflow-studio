import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodePane, EditorTab } from './components/CodePane';
import { CompareView } from './components/CompareView';
import { ComplexityPane } from './components/ComplexityPane';
import { DesktopSetupModal } from './components/DesktopSetupModal';
import { FileExplorer } from './components/FileExplorer';
import { FlowchartPane } from './components/FlowchartPane';
import { Icon } from './components/Icon';
import { MemoryPane } from './components/MemoryPane';
import { PlaybackBar } from './components/PlaybackBar';
import { SatinRibbonEdge } from './components/SatinRibbonEdge';
import { SaveFileModal } from './components/SaveFileModal';
import { SettingsModal } from './components/SettingsModal';
import { TerminalDrawer, TerminalHandle } from './components/TerminalDrawer';
import { ThemeToggle } from './components/ThemeToggle';
import { TUTORIAL_STEPS, TutorialOverlay } from './components/TutorialOverlay';
import { buildRealtimePreview, traceC } from './engine';
import { buildTreeSitterCFGs } from './engine/treeSitterCfg';
import { checkGCCBridge } from './engine/gccClient';
import { isTauriNative, nativeSaveRunFile } from './native/tauriBridge';
import { explainStepWithAI, normalizeAISettings } from './generator/aiClient';
import { getLanguageSpec, LANGUAGES } from './languages/registry';
import {
  detectLanguageFromName,
  extForLanguage,
  getDescendantIds,
  loadWorkspace,
  saveWorkspace,
  starterCodeForLanguage,
  uid,
  VfsNode,
  WorkspaceState,
} from './workspace/vfs';
import {
  AppSettings,
  GCCBridgeStatus,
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
    model: 'gemini-flash-lite-latest',
    apiKey: '',
  },
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const mergedAi = normalizeAISettings({ ...DEFAULT_SETTINGS.ai, ...(parsed.ai || {}) });
    return { ...DEFAULT_SETTINGS, ...parsed, ai: mergedAi };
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
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadWorkspace());
  const activeFile =
    workspace.nodes.find((n) => n.id === workspace.activeTabId && n.kind === 'file') ??
    workspace.nodes.find((n) => n.kind === 'file');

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

  const [language, setLanguage] = useState<LanguageId>(activeFile?.language ?? 'c');
  const [programTitle, setProgramTitle] = useState(activeFile?.name ?? 'main.c');
  const [code, setCode] = useState(activeFile?.content ?? starterCodeForLanguage('c'));
  const [notice, setNotice] = useState<string | null>(null);

  // Persist virtual workspace (folders + files + open tabs) locally
  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  const [trace, setTrace] = useState<TraceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);

  const [compareOpen, setCompareOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<[string, string]>(['fibonacci-iterative', 'fibonacci-recursive']);

  const termHandleRef = useRef<TerminalHandle | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const runStdinRef = useRef<string>('');
  const [runStdin, setRunStdin] = useState<string>('');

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
    async (
      srcCode: string,
      customStdin?: string,
      langOverride?: LanguageId,
      showInTerminal = false,
      isContinuation = false
    ) => {
      const targetLang = langOverride ?? language;
      const effectiveStdin = isContinuation
        ? (customStdin ?? runStdinRef.current)
        : (customStdin !== undefined ? customStdin : '');
      runStdinRef.current = effectiveStdin;
      setRunStdin(effectiveStdin);
      setBusy(true);
      setIsPlaying(false);
      setNotice(null);
      if (showInTerminal) setTerminalOpen(true);
      try {
        const res = await traceC(srcCode, {
          language: targetLang,
          stdin: effectiveStdin,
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
            if (res.missingInputs && res.missingInputs > 0) {
              const mode = targetLang === 'python' ? 'append' : 'replace';
              termHandleRef.current?.requestInput(res.missingInputs, res.promptStdout, mode);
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
            termHandleRef.current?.writeOutput(lines.join(''), true);
          };
          // Give xterm.js a tick to mount if Terminal just opened (Output tab has zero ConPTY race!)
          window.setTimeout(printToTerm, terminalOpen ? 10 : 120);
        }
      } finally {
        setBusy(false);
      }
    },
    [language, settings.preferGCC, settings.bridgeUrl, terminalOpen]
  );

  // Build initial flowchart immediately and update LIVE on every edit (no Run button needed!)
  // Uses synchronous preview for 0ms response, then upgrades cleanly to 100% offline
  // Tree-sitter AST -> CFG -> ELK.js ORTHOGONAL layout (works for ALL 5 languages + complex code!).
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const preview = buildRealtimePreview(code, language);
      setTrace((prev) => {
        if (!prev) {
          return {
            ok: preview.diagnostics.length === 0,
            backend: 'builtin',
            backendLabel: `${language.toUpperCase()} Live Preview`,
            code,
            steps: [],
            flowgraphs: preview.flowgraphs,
            mainFlowgraph: preview.mainFlowgraph,
            stdout: '',
            exitCode: null,
            diagnostics: preview.diagnostics,
            complexity: {
              timeBigO: '—',
              timeClass: 'Pending Run',
              timeFormula: 'Click Run to measure operations',
              timeSteps: [],
              spaceBigO: '—',
              spaceClass: 'Pending Run',
              spaceFormula: '—',
              spaceSteps: [],
              maxLoopDepth: 0,
              hasRecursion: false,
              recursionPattern: 'none',
              hasDynamicOrNArray: false,
              inputVarName: null,
              growthSamples: [],
              referenceCurves: [],
              summary: 'Flowchart updates live as you type. Press Run to trace & measure Big-O.',
            },
            durationMs: 0,
          };
        }
        return {
          ...prev,
          code,
          flowgraphs: preview.flowgraphs,
          mainFlowgraph: preview.mainFlowgraph,
          diagnostics: preview.diagnostics,
        };
      });

      const looksAdvancedC =
        language === 'c' &&
        (/\btypedef\s+struct\b/.test(code) || /\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(/.test(code));
      const useTreeSitter = language !== 'c' || looksAdvancedC || preview.diagnostics.length > 0;
      if (useTreeSitter && code.trim()) {
        buildTreeSitterCFGs(code, language)
          .then((tsCfg) => {
            if (cancelled || Object.keys(tsCfg.flowgraphs).length === 0) return;
            const mainFg =
              tsCfg.flowgraphs['main'] ?? Object.values(tsCfg.flowgraphs)[0];
            setTrace((prev) =>
              prev && prev.code === code
                ? { ...prev, flowgraphs: tsCfg.flowgraphs, mainFlowgraph: mainFg }
                : prev
            );
          })
          .catch(() => {});
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, language]);

  const handleLanguageChange = async (nextLang: LanguageId) => {
    setLanguage(nextLang);
    setSavedPath('');
    runStdinRef.current = '';
    setRunStdin('');
    const nextCode = code.trim() ? code : starterCodeForLanguage(nextLang);
    if (!code.trim()) setCode(nextCode);
    const nextExt = extForLanguage(nextLang);
    setWorkspace((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== prev.activeTabId) return n;
        const isDefaultName = /^(main|file\d+)\.(c|cpp|cc|java|js|mjs|py)$/i.test(n.name);
        const renamed = isDefaultName
          ? (nextLang === 'java' ? 'Main.java' : `${n.name.replace(/\.[^.]+$/, '')}${nextExt}`)
          : n.name;
        if (renamed !== n.name) setProgramTitle(renamed);
        return { ...n, name: renamed, language: nextLang, content: nextCode };
      }),
    }));
  };

  // --- VS Code-style File Explorer & Multi-Tab Actions ---
  const openFileInTab = (fileId: string) => {
    const file = workspace.nodes.find((n) => n.id === fileId && n.kind === 'file');
    if (!file) return;
    const lang = file.language ?? detectLanguageFromName(file.name);
    setWorkspace((prev) => ({
      ...prev,
      activeTabId: fileId,
      openTabIds: prev.openTabIds.includes(fileId) ? prev.openTabIds : [...prev.openTabIds, fileId],
    }));
    setLanguage(lang);
    setProgramTitle(file.name);
    setCode(file.content ?? '');
    setStepIdx(0);
    setIsPlaying(false);
    setLeftOpen(false);
  };

  const handleUpdateCode = (next: string) => {
    setCode(next);
    setWorkspace((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === prev.activeTabId ? { ...n, content: next } : n)),
      dirtyIds: prev.dirtyIds.includes(prev.activeTabId)
        ? prev.dirtyIds
        : [...prev.dirtyIds, prev.activeTabId],
    }));
  };

  const handleCreateFile = (rawName: string, parentId: string | null) => {
    const name = rawName.includes('.') ? rawName : `${rawName}${extForLanguage(language)}`;
    const lang = detectLanguageFromName(name);
    const id = uid('file');
    const content = starterCodeForLanguage(lang);
    const newNode: VfsNode = { id, name, kind: 'file', parentId, language: lang, content };
    setWorkspace((prev) => ({
      ...prev,
      nodes: [...prev.nodes, newNode],
      openTabIds: [...prev.openTabIds, id],
      activeTabId: id,
    }));
    setLanguage(lang);
    setProgramTitle(name);
    setCode(content);
    setStepIdx(0);
    setIsPlaying(false);
  };

  const handleNewTab = () => {
    const ext = extForLanguage(language);
    let idx = 2;
    const existing = new Set(workspace.nodes.map((n) => n.name.toLowerCase()));
    while (existing.has(`file${idx}${ext}`)) idx++;
    handleCreateFile(`file${idx}${ext}`, workspace.selectedFolderId);
  };

  const handleCloseTab = (tabId: string) => {
    setWorkspace((prev) => {
      if (prev.openTabIds.length <= 1) return prev;
      const nextTabs = prev.openTabIds.filter((id) => id !== tabId);
      const nextActive = prev.activeTabId === tabId ? nextTabs[nextTabs.length - 1] : prev.activeTabId;
      const file = prev.nodes.find((n) => n.id === nextActive);
      if (file && prev.activeTabId === tabId) {
        setLanguage(file.language ?? detectLanguageFromName(file.name));
        setProgramTitle(file.name);
        setCode(file.content ?? '');
      }
      return {
        ...prev,
        openTabIds: nextTabs,
        activeTabId: nextActive,
        dirtyIds: prev.dirtyIds.filter((id) => id !== tabId),
      };
    });
  };

  const handleCreateFolder = (name: string, parentId: string | null) => {
    const id = uid('dir');
    const newFolder: VfsNode = { id, name, kind: 'folder', parentId, expanded: true };
    setWorkspace((prev) => ({
      ...prev,
      nodes: [...prev.nodes, newFolder],
      selectedFolderId: id,
    }));
  };

  const handleToggleFolder = (folderId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === folderId ? { ...n, expanded: !n.expanded } : n)),
    }));
  };

  const handleRenameNode = (id: string, newName: string) => {
    setWorkspace((prev) => {
      const updated = prev.nodes.map((n) => {
        if (n.id !== id) return n;
        if (n.kind === 'file') {
          const lang = detectLanguageFromName(newName);
          if (id === prev.activeTabId) {
            setLanguage(lang);
            setProgramTitle(newName);
          }
          return { ...n, name: newName, language: lang };
        }
        return { ...n, name: newName };
      });
      return { ...prev, nodes: updated };
    });
  };

  const handleDeleteNode = (id: string) => {
    setWorkspace((prev) => {
      const removeIds = getDescendantIds(prev.nodes, id);
      const remaining = prev.nodes.filter((n) => !removeIds.has(n.id));
      const remainingFiles = remaining.filter((n) => n.kind === 'file');
      if (remainingFiles.length === 0) {
        const fallbackId = uid('file');
        const fallback: VfsNode = {
          id: fallbackId,
          name: 'main.c',
          kind: 'file',
          parentId: null,
          language: 'c',
          content: starterCodeForLanguage('c'),
        };
        setLanguage('c');
        setProgramTitle('main.c');
        setCode(fallback.content ?? '');
        return {
          nodes: [fallback],
          openTabIds: [fallbackId],
          activeTabId: fallbackId,
          selectedFolderId: null,
          dirtyIds: [],
        };
      }
      const nextTabs = prev.openTabIds.filter((tid) => !removeIds.has(tid));
      const finalTabs = nextTabs.length > 0 ? nextTabs : [remainingFiles[0].id];
      const nextActive = removeIds.has(prev.activeTabId) ? finalTabs[0] : prev.activeTabId;
      const nextFile = remaining.find((n) => n.id === nextActive);
      if (nextFile && removeIds.has(prev.activeTabId)) {
        setLanguage(nextFile.language ?? detectLanguageFromName(nextFile.name));
        setProgramTitle(nextFile.name);
        setCode(nextFile.content ?? '');
      }
      return {
        ...prev,
        nodes: remaining,
        openTabIds: finalTabs,
        activeTabId: nextActive,
        selectedFolderId: removeIds.has(prev.selectedFolderId ?? '') ? null : prev.selectedFolderId,
        dirtyIds: prev.dirtyIds.filter((did) => !removeIds.has(did)),
      };
    });
  };

  // Save current file to disk & execute interactively inside a REAL OS terminal (PowerShell or Bash)!
  const handleRunInTerminal = async () => {
    const spec = getLanguageSpec(language);
    const isWin = /Windows/i.test(navigator.userAgent || '');
    const fileName = language === 'java' ? 'Main.java' : `main${spec.ext}`;
    const buildShellCmd = (filePath: string) => {
      if (isWin) {
        const psQ = (s: string) => `"${s.replace(/"/g, '`"')}"`;
        if (language === 'c') {
          const bin = filePath.replace(/\.c$/i, '.exe');
          return `gcc -std=c11 -Wall ${psQ(filePath)} -o ${psQ(bin)} -lm; if ($?) { & ${psQ(bin)} }`;
        }
        if (language === 'cpp') {
          const bin = filePath.replace(/\.cpp$/i, '.exe');
          return `g++ -std=c++17 -Wall ${psQ(filePath)} -o ${psQ(bin)} -lm; if ($?) { & ${psQ(bin)} }`;
        }
        if (language === 'python') return `python ${psQ(filePath)}`;
        if (language === 'javascript') return `node ${psQ(filePath)}`;
        return `java ${psQ(filePath)}`;
      }
      const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
      if (language === 'c') {
        const bin = filePath.replace(/\.c$/, '') || '/tmp/cflow_prog';
        return `gcc -std=c11 -Wall ${q(filePath)} -o ${q(bin)} -lm && ${q(bin)}`;
      }
      if (language === 'cpp') {
        const bin = filePath.replace(/\.cpp$/, '') || '/tmp/cflow_prog';
        return `g++ -std=c++17 -Wall ${q(filePath)} -o ${q(bin)} -lm && ${q(bin)}`;
      }
      if (language === 'python') return `python3 ${q(filePath)}`;
      if (language === 'javascript') return `node ${q(filePath)}`;
      return `java ${q(filePath)}`;
    };

    // 1) Inside Tauri 2 Desktop App — save directly via Rust (no HTTP bridge needed!)
    if (isTauriNative()) {
      try {
        const target = await nativeSaveRunFile(fileName, code);
        setSavedPath(target);
        setTerminalOpen(true);
        const cmd = buildShellCmd(target);
        window.setTimeout(() => termHandleRef.current?.runInOsTerminal(cmd), 100);
        return;
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'Could not prepare terminal run file.');
      }
    }

    // 2) Local Node bridge mode
    let targetPath = savedPath;
    const base = settings.bridgeUrl ? settings.bridgeUrl.replace(/\/+$/, '') : '';
    if (!targetPath) {
      try {
        const d = await fetch(`${base}/api/fs/defaults`).then((r) => r.json());
        targetPath = d?.suggestedDir ? `${d.suggestedDir}/${fileName}` : `~/Documents/cflow-code/${fileName}`;
      } catch {
        targetPath = `~/Documents/cflow-code/${fileName}`;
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
      const cmd = buildShellCmd(data.savedPath);
      window.setTimeout(() => termHandleRef.current?.runInOsTerminal(cmd), 100);
    } catch {
      // No local OS bridge running — run cleanly in the interactive Run Console!
      setTerminalOpen(true);
      await runSimulation(code, '', language, true, false);
      setNotice('Ran in interactive Run Console (use the Desktop App or "Setup OS" for a real shell).');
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

  const handleExplainStep = async () => {
    if (!activeStep) return;
    setAiLoading(true);
    setAiNote(null);
    try {
      const lines = code.split('\n');
      const lineText = (lines[activeStep.line - 1] ?? '').trim();
      const topFrame = activeStep.stack[activeStep.stack.length - 1];
      const varsSummary = topFrame
        ? topFrame.variables.slice(0, 10).map((v) => `${v.name}=${v.value}`).join(', ')
        : '';
      const reply = await explainStepWithAI(language, activeStep.line, lineText, varsSummary, code, settings.ai);
      setAiNote(reply);
    } catch (err) {
      setAiNote(err instanceof Error ? err.message : 'Could not explain step.');
    } finally {
      setAiLoading(false);
    }
  };

  const visiblePanels: PanelId[] = terminalOpen ? ['code', 'flowchart', 'terminal'] : ['code', 'flowchart'];
  const panelsIn = (z: DockZone) => visiblePanels.filter((p) => layout.zones[p] === z);

  const openEditorTabs: EditorTab[] = workspace.openTabIds
    .map((id) => workspace.nodes.find((n) => n.id === id && n.kind === 'file'))
    .filter((n): n is VfsNode => !!n)
    .map((n) => ({
      id: n.id,
      name: n.name,
      language: n.language ?? detectLanguageFromName(n.name),
      dirty: workspace.dirtyIds.includes(n.id),
    }));

  const renderPanelContent = (pid: PanelId) => {
    if (pid === 'code') {
      return (
        <CodePane
          theme={theme}
          language={language}
          code={code}
          tabs={openEditorTabs}
          activeTabId={workspace.activeTabId}
          onSelectTab={openFileInTab}
          onCloseTab={handleCloseTab}
          onNewTab={handleNewTab}
          onChange={handleUpdateCode}
          onRun={(override) => runSimulation(override ?? code, '', language, true, false)}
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
        stdin={runStdin}
        onRunCommand={(stdinOverride, isContinuation) => {
          const nextIn = stdinOverride !== undefined ? stdinOverride : '';
          runStdinRef.current = nextIn;
          setRunStdin(nextIn);
          runSimulation(code, nextIn, language, true, !!isContinuation);
        }}
        onSetStdin={(next) => {
          runStdinRef.current = next;
          setRunStdin(next);
        }}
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
              onExplainStep={handleExplainStep}
              aiLoading={aiLoading}
              aiNote={aiNote}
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

      {/* Left Satin-Ribbon Drawer — VS Code-style File Explorer */}
      <aside className={`ribbon-drawer left ${leftOpen ? 'open' : ''}`}>
        <div className="drawer-inner">
          <div className="drawer-head">
            <div className="drawer-head-title"><Icon name="folder_open" size={18} filled /><span>Explorer</span></div>
            <button type="button" className="clay-icon-btn xs" onClick={() => setLeftOpen(false)}><Icon name="close" size={16} /></button>
          </div>
          <div className="drawer-scroll">
            <FileExplorer
              nodes={workspace.nodes}
              activeFileId={workspace.activeTabId}
              selectedFolderId={workspace.selectedFolderId}
              dirtyIds={workspace.dirtyIds}
              onSelectFile={openFileInTab}
              onSelectFolder={(fid) => setWorkspace((prev) => ({ ...prev, selectedFolderId: fid }))}
              onToggleFolder={handleToggleFolder}
              onCreateFile={handleCreateFile}
              onCreateFolder={handleCreateFolder}
              onRenameNode={handleRenameNode}
              onDeleteNode={handleDeleteNode}
            />
            <div className="drawer-divider" />
            <div className="drawer-footer-actions">
              <button type="button" className="clay-btn full" onClick={() => { setLeftOpen(false); setSetupOpen(true); }}>
                <Icon name="download" size={16} /><span>Desktop App &amp; Setup</span>
              </button>
              <button type="button" className="clay-btn full" onClick={() => { setLeftOpen(false); setSettingsOpen(true); }}>
                <Icon name="settings" size={17} /><span>Settings &amp; AI Key</span>
              </button>
              <div className={`runtime-chip ${trace?.backend === 'gcc' || trace?.backend === 'native' ? 'gcc' : 'builtin'}`}>
                <Icon name={trace?.backend === 'gcc' || trace?.backend === 'native' ? 'verified' : 'offline_bolt'} size={14} filled />
                <span>{trace?.backendLabel || `${language.toUpperCase()} Live Engine`}</span>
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
                onCompare={() => openComparison('fibonacci-iterative', 'fibonacci-recursive')}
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
