# Chapter 4 — Step-by-Step Build Guide (From Empty Folder to Live App)

This chapter walks through the **exact sequence** used to build CFlow Studio so you can understand every piece—and even build a similar tool yourself.

---

## Step 1 — Create the Project Skeleton
1. Initialize a React + TypeScript + Vite project inside `cflow-studio/`.
2. Add **PWA files** (`public/manifest.json`, `public/sw.js`, `public/icon.svg`) so Android Chrome and desktop browsers can install it and cache assets offline.
3. Define shared data shapes in `src/types.ts` (`TraceStep`, `FlowNode`, `FlowEdge`, `FlowGraph`, `ComplexityReport`, `LanguageId`).

## Step 2 — Build the Code Understanding Pipeline (`src/engine/`)
Instead of guessing with AI, build a deterministic 4-stage pipeline:
1. **Lexer (`lexer.ts`):** Turn source text into tokens (`keyword`, `identifier`, `number`, `string`, `operator`, `punct`), while skipping comments and extracting simple `#define` constants.
2. **Parser (`parser.ts`):** Walk tokens using recursive descent to produce an AST covering `int/float/char/double`, arrays, pointers, `for/while/do-while`, `if/else`, `switch`, functions, and recursion.
3. **Flowchart Builder (`cfg.ts`):** Recursively turn each statement into a positioned box (`START`/`END` pill, `process` rectangle, `decision` diamond, `io` parallelogram) with orthogonal routed arrows (`T`, `F`, `repeat`). Store a `lineToNode` map so runtime steps always know which shape to highlight.
4. **Step-by-Step Interpreter (`interpreter.ts`):** Walk the AST one operation at a time, updating stack frames, simulated memory addresses, `sizeof` bytes, array elements, `stdout`, call tree nodes, and operation counters—pushing a **snapshot** into `steps[]` at every moment.

## Step 3 — Add the Time & Space Complexity Tutor (`complexity.ts`)
1. **Static analysis:** Walk the AST to detect loop nesting depth, logarithmic loops (`*=`, `/=`, binary search), recursion patterns (`none`, `linear`, `branching`), and variable-sized arrays/`malloc`.
2. **Empirical growth sampling:** Clone the AST and secretly re-run the interpreter across multiple input sizes (`n = 3, 5, 8, 12, 16`, or smaller for exponential recursion) to measure **real operation counts** and plot them in an SVG growth chart.
3. **Plain-English derivation:** Output step-by-step bullet points showing how `T(n)` and `S(n)` simplify to Big-O.

## Step 4 — Add the 3-Tier Question → Code Router (`src/generator/`)
1. **Tier 1 (Offline Bank):** `problemBank.ts` stores 11 classic C problems with fuzzy keyword matching (handles typos like `"fabonacci"`).
2. **Tier 2 (Optional AI API):** `aiClient.ts` supports a user-supplied Gemini or OpenAI-compatible key (saved strictly in `localStorage`) for unseen questions.
3. **Tier 3 (Direct Code):** `looksLikeCCode()` detects pasted code automatically and sends it straight to the simulator.

## Step 5 — Support 5 Languages (`src/languages/` + `multiEngine.ts`)
1. Create `registry.ts` with keywords, types, built-ins, and file extensions for **C, C++, Java, JavaScript, and Python**.
2. Create `multiEngine.ts` with line-preserving adapters that map C++, Java, JavaScript, and Python into the shared AST/CFG/tracer engine.
3. Localize flowchart labels in `cfg.ts` so **Python** shows `START`, `print()`, `END` (no `return 0` or `printf`), **JS** shows `console.log()` and `let`, **Java** drops synthetic `return 0`, and **C++** shows `cout <<`.

## Step 6 — Add the VS Code-Style Editor & Auto-Formatter
1. Write `formatter.ts` with:
   - `formatCode()` for full-buffer formatting (brace languages + Python),
   - `formatSingleLine()` for live format-on-type (preserving strings and comments),
   - `computeBlockIndentLevel()` and `computeClosingIndentLevel()` to track parent nesting depth accurately.
2. Build `CodePane.tsx` using a **live syntax-colored overlay editor** (transparent caret `<textarea>` stacked pixel-for-pixel over a colored `<pre>` layer + synchronized line-number gutter).
3. Wire automatic behaviors: parent-aware `Enter`, auto-dedent `}`, Python `else:`/`elif:` alignment, format-on-`;`, format-on-paste, format-on-run, auto-closing pairs `() {} [] "" ''`, and `Shift+Alt+F`.

## Step 7 — Add Desktop Bridge, Real OS Terminal & File Saving
1. Build `server/gcc-bridge.mjs` (Node.js) exposing:
   - `GET /api/gcc/health` — detects installed `gcc`, `g++`, `gdb`, `python3`, `node`, `java`.
   - `POST /api/gcc/trace` — runs the native compiler/runtime in a temp directory with strict timeouts, parses real warnings/errors, and steps C/C++ with **GDB MI2**.
   - `GET /api/fs/defaults` & `POST /api/fs/save` — saves code files directly to any user folder (`~` expansion + folder creation).
   - `WS /api/term` — upgrades local WebSockets into real **`bash` PTY** sessions via `server/pty_helper.py` (Python stdlib `pty`, `TIOCSWINSZ` resize, `select` duplex loop).
2. Connect the browser terminal using **`@xterm/xterm` + `@xterm/addon-fit`** inside `TerminalDrawer.tsx`, supporting multiple tabs (`+` button), live theme switching, and **`Run in Terminal`**.
3. Wire pressing **`Run`** to automatically open the terminal and display colored output + exit code.

## Step 8 — Polish the UI & Follow Camera
1. Build the **Follow Camera** in `FlowchartPane.tsx` using `ResizeObserver` + GPU `translate3d(...) scale(...)` transitions (`cubic-bezier(0.22, 1, 0.36, 1)`), draw-on arrow tracing (`pathLength="100"` + `stroke-dashoffset`), moving token orb, and spotlight dimming.
2. Refine into a **neutral Apple Light (`#f5f5f7`) / Graphite Dark (`#0f0f11`)** palette—removing all loud gradients, sparkle icons, neon halos, and thick borders.
3. Add the **pill Theme Slide Switch**, **monochrome silk twisted satin ribbon drawers**, **drag-and-drop dockable/resizable workbench** (`Left`/`Right`/`Top`/`Bottom` + splitter bars + Maximize/Restore), and the **video-player-style auto-hiding playback dock**.

## Step 9 — Verify & Ship
1. Run `npm test` (`tsc -b`, `vite build`, live GCC+GDB Fibonacci & compile-error diagnostic tests).
2. Verify all 20 combinations (`5 languages × 4 programs`) against real native compilers/runtimes.
3. Verify security guards (CSWSH `403` rejection for external `Origin` headers).
4. Push cleanly to public **GitHub** (`vaibhavvermaseth/cflow-studio`) and deploy `dist/` to **Netlify** (`cflow-studio.netlify.app`).
