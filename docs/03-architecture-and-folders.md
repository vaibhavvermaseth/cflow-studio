# Chapter 3 — System Architecture & Folder Map

## 1. High-Level Architecture

CFlow Studio uses a **hybrid architecture** so it works identically on a **desktop laptop** (with real compilers & OS terminal) AND on **Android / Netlify** (100% client-side offline):

```text
┌────────────────────────────────────────────────────────────────────┐
│                     BROWSER / ANDROID PWA (React)                  │
│                                                                    │
│  [Question / 3-Tier Router] ──► [VS Code Colored Overlay Editor]   │
│                                        │                           │
│                                        ▼                           │
│         [Language Adapter: C / C++ / Java / JS / Python]           │
│                                        │                           │
│                      ┌─────────────────┴─────────────────┐         │
│                      ▼                                   ▼         │
│             [Parser → AST → CFG]               [Step Tracer]       │
│            (Auto-fitted SVG Chart)         (Snapshots + Big-O)     │
│                      └─────────────────┬─────────────────┘         │
│                                        ▼                           │
│    [Workbench: Draggable Panels + Follow Camera + Auto-Hide Dock]  │
│                                        │                           │
│            (Optional on Desktop: xterm.js WebSocket)               │
└────────────────────────────────────────┼───────────────────────────┘
                                         │ localhost only (127.0.0.1)
                                         ▼
┌────────────────────────────────────────────────────────────────────┐
│               LOCAL DESKTOP BRIDGE (server/gcc-bridge.mjs)         │
│                                                                    │
│  • /api/gcc/health  ── detects gcc, g++, gdb, python3, node, java  │
│  • /api/gcc/trace   ── compiles/runs natively & returns real out   │
│  • /api/fs/save     ── saves code files to any local folder        │
│  • ws /api/term     ── spawns real bash PTY (server/pty_helper.py) │
└────────────────────────────────────────────────────────────────────┘
```

**Graceful Fallback:** If the desktop bridge is **not** running (such as on **Netlify** or an **Android phone**), the browser automatically uses the **built-in offline engine** with zero errors or crashes.

---

## 2. Folder & File Map

```text
cflow-studio/
├── index.html                  # App entry HTML + Google Fonts links
├── package.json                # Dependencies & scripts (dev, build, bridge, start, test)
├── vite.config.ts              # Vite build config + dev/preview proxies (/api/gcc, /api/fs, /api/term)
├── tsconfig.json               # TypeScript strict compiler settings
├── netlify.toml                # Netlify build config, SPA redirect & security headers
├── LICENSE                     # MIT open-source license
├── README.md                   # Quick-start project overview
├── public/
│   ├── icon.svg                # Flat minimal app icon
│   ├── manifest.json           # PWA install manifest (Android + Desktop)
│   └── sw.js                   # Service Worker (network-first HTML, offline cache)
├── server/
│   ├── gcc-bridge.mjs          # Local Node.js server: 5 compilers, Save API, WS PTY hub
│   └── pty_helper.py           # Pure-Python stdlib PTY wrapper for real interactive bash
├── scripts/
│   ├── start.sh                # Launches bridge + Vite frontend together (`npm start`)
│   └── verify.mjs              # Automated build + live GCC/GDB verification (`npm test`)
├── docs/                       # This beginner-friendly documentation + Word guide
└── src/
    ├── main.tsx                # React mount + Service Worker registration
    ├── App.tsx                 # Main workbench: drag-drop zones, splitters, state, dock
    ├── styles.css              # Neutral Apple Light/Dark themes, responsive layout, animations
    ├── types.ts                # Shared TypeScript data shapes (TraceStep, FlowGraph, etc.)
    ├── engine/
    │   ├── lexer.ts            # Tokenizer (code text → tokens)
    │   ├── parser.ts           # Recursive-descent parser (tokens → AST)
    │   ├── cfg.ts              # AST → language-native SVG Flowchart layout
    │   ├── interpreter.ts      # Step-by-step execution tracer, op counts, memory bytes
    │   ├── complexity.ts       # Static + empirical Big-O analyzer & growth sampling
    │   ├── multiEngine.ts      # Line-preserving adapters for C++, Java, JS & Python
    │   ├── gccClient.ts        # Connects to local desktop bridge (with graceful fallback)
    │   └── index.ts            # Single entry point: traceC(code, options)
    ├── languages/
    │   ├── registry.ts         # Metadata, keywords, types & built-ins for 5 languages
    │   ├── formatter.ts        # Auto-formatter + parent-aware block indent calculator
    │   └── samples.ts          # Multi-language problem samples (C, C++, Java, JS, Python)
    ├── generator/
    │   ├── problemBank.ts      # Tier 1 curated offline bank (11 classic C problems)
    │   ├── aiClient.ts         # Tier 2 optional BYOK AI API client (Gemini / OpenAI)
    │   └── router.ts           # Smart 3-tier Question → Code classifier
    └── components/
        ├── CodePane.tsx        # VS Code-style colored overlay editor + auto-format
        ├── FlowchartPane.tsx   # Auto-fitted SVG flowchart + Follow Camera + Call Tree
        ├── TerminalDrawer.tsx  # Real xterm.js multi-tab OS bash terminal
        ├── MemoryPane.tsx      # Stack frames, sizeof byte blocks, array cells
        ├── ComplexityPane.tsx  # Live op counters, T(n)/S(n) derivation & growth curve
        ├── CompareView.tsx     # Side-by-side Iterative vs Recursive race mode
        ├── PlaybackBar.tsx     # Auto-hiding bottom Explanation, Output & Timeline dock
        ├── QuestionBar.tsx     # 3-tier question input & preset list inside left slider
        ├── ThemeToggle.tsx     # Tactile pill Light/Dark slide switch
        ├── SatinRibbonEdge.tsx # Monochrome woven silk twisted ribbon drawer edges
        ├── SaveFileModal.tsx   # Save code to disk (with browser download fallback)
        ├── SettingsModal.tsx   # Bridge status, stdin, optional Tier 2 AI key
        ├── TutorialOverlay.tsx # Guided interactive walkthrough
        └── Icon.tsx            # Google Fonts Material Symbols helper
```
