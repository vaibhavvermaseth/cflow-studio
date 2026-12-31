# Chapter 2 — Every Technology Explained Simply

If you have never built a web app, compiler, or terminal bridge before, this chapter explains **every single technology** inside CFlow Studio using everyday analogies.

---

## 1. Web Interface Basics

- **HTML (`index.html`) — The Skeleton:** Lists *what* exists on the page (a box for the app, page title, app icon, font links).
- **CSS (`src/styles.css`) — The Paint & Layout:** Controls colors, spacing, dark/light themes, animations, rounded corners, and how the app adapts from wide laptops to narrow phones.
- **TypeScript (`.ts` / `.tsx`) — JavaScript With Safety Checks:** JavaScript makes web pages interactive (clicking buttons, running logic). TypeScript adds labels ("types") so mistakes are caught *before* the user sees them.
- **React (`react`, `react-dom`) — Reusable UI Bricks:** Instead of writing one giant messy file, React lets us build small independent components (`CodePane`, `FlowchartPane`, `TerminalDrawer`, `ThemeToggle`). When data changes (like stepping from line 4 to line 5), React updates only the parts that changed.
- **Vite (`vite.config.ts`) — The Fast Builder & Dev Server:** During development, Vite refreshes your browser instantaneously when you save a file. For publishing, Vite bundles and shrinks the whole app into a tiny fast `dist/` folder.
- **SVG (Scalable Vector Graphics) — Sharp Math Drawings:** Instead of blurry pixel photos, flowcharts and icons are drawn with coordinates (`x, y`, lines, rectangles, diamonds). They stay razor-sharp at *any* zoom level (`20%` or `240%`).
- **Google Fonts (`Inter`, `Material Symbols Rounded`):** Free fonts loaded cleanly for UI text (with Apple's `SF Pro` used automatically on Mac/iPhone) and crisp vector icons.

---

## 2. How CFlow Studio Understands Code (Compiler Concepts)

- **Lexer (`src/engine/lexer.ts`) — Word Highlighter:** Reads raw code character by character and splits it into labeled pieces called **tokens** (e.g., `int` = keyword, `n` = name, `=` = operator, `6` = number).
- **Parser & AST (`src/engine/parser.ts`) — Grammar Checker & Family Tree:** Takes those tokens and arranges them into an **Abstract Syntax Tree (AST)**—a structured tree showing *"this `for` loop owns these 4 lines inside it."*
- **CFG (`src/engine/cfg.ts`) — Control-Flow Graph (The Flowchart):** Walks the AST and turns statements into **flowchart shapes** (rounded `START`/`END`, rectangle = action, diamond = `if`/loop question, parallelogram = print/input) plus routed arrows (`T`, `F`, `repeat`).
- **Interpreter / Tracer (`src/engine/interpreter.ts`) — Safe Mini-Computer:** Instead of executing raw unsafe code directly, it walks the AST one step at a time inside JavaScript, recording a **snapshot** after every step (line number, variable values, stack frames, memory bytes, stdout, operation counts). Because every snapshot is saved in a list, you can scrub **backward and forward** instantly!
- **Language Adapters (`src/engine/multiEngine.ts`) — Translators:** Cleanly adapt **C++, Java, JavaScript, and Python** code into the shared flowchart/tracer engine so all 5 languages get the same animations and complexity graphs even offline.
- **Complexity Analyzer (`src/engine/complexity.ts`) — Live Math Tutor:** Inspects loops and recursion in the AST *and* secretly re-runs the program with multiple input sizes (`n = 3, 5, 8, 12, 16`) to plot real measured steps.

---

## 3. Desktop Compilers & Real OS Terminal

- **Node.js (`server/gcc-bridge.mjs`) — Local Helper Server:** Runs JavaScript on your computer (outside the browser) so CFlow Studio can safely talk to real compilers, the file system, and the terminal on your desktop.
- **GCC & G++ (`gcc`, `g++`) — Real C / C++ Compilers:** Translate human-readable `.c` / `.cpp` code into fast machine programs and report real syntax errors and warnings.
- **GDB (`gdb` in MI2 mode) — Real Debugger:** Steps through a compiled C/C++ program line by line, exposing real stack frames and variable values.
- **Python 3, Node.js, OpenJDK 25 (`java`):** Real native runtimes executed by the bridge so Python, JS, and Java programs show authoritative output and errors on desktop.
- **WebSocket (`ws` package) — Always-Open Phone Line:** Unlike normal web requests (ask once → hang up), a WebSocket stays open in both directions so every single keypress in the terminal goes straight to your OS shell and output streams back instantaneously.
- **PTY (`server/pty_helper.py`) — Fake Keyboard & Screen for `bash`:** A **Pseudo-Terminal** tricks `bash`, `vim`, `scanf`, and `python3` into thinking they are running inside a real Linux terminal window (supporting colors, arrow keys, `Ctrl+C`, resizing, and interactive input).
- **`xterm.js` (`@xterm/xterm`, `@xterm/addon-fit`) — Browser Terminal Screen:** The exact same open-source terminal renderer used inside **VS Code**! It draws terminal text, colors, cursors, and handles scrolling inside the browser.

---

## 4. App Packaging, Version Control & Hosting

- **PWA (Progressive Web App — `manifest.json`, `sw.js`):** Lets Android Chrome and desktop browsers install CFlow Studio like a normal app and cache files for offline use.
- **Git & GitHub:** **Git** tracks every snapshot ("commit") of your code like a time machine. **GitHub** hosts that repository publicly online (`github.com/vaibhavvermaseth/cflow-studio`).
- **Netlify:** Free static web host that serves the compiled `dist/` folder over **HTTPS** worldwide (`cflow-studio.netlify.app`).
- **DNS (`A` and `CNAME` records):** The internet's phonebook that translates a human-readable domain name into a server location. An **`A` record** points to a numeric IP address (`75.2.60.5`), while a **`CNAME` record** points to another domain name (`cflow-studio.netlify.app`).
