# CFlow Studio

Convert **C, C++, Java, JavaScript, and Python** code (or natural-language questions) into **live animated flowcharts**, step-by-step memory visualizations, and measured **Big-O Time & Space complexity** tutorials.

## Features

- **5 Languages:** C, C++, Java, JavaScript, and Python with language-native flowcharts (no synthetic `return 0` in Python/JS/Java).
- **Live Animated Flowchart & Follow Camera:** Auto-fitted diagrams with smooth zoom/glide camera tracking, draw-on arrow tracing, breadcrumb paths, and Recursion Call Tree view.
- **3-Tier Question → Code Router:**
  - **Tier 1 (Offline Bank):** Classic CS problems (Iterative & Recursive Fibonacci, Factorial, Prime Check, Palindrome, Array Sum/Max, Linear & Binary Search, Bubble Sort, Pointer Swap).
  - **Tier 2 (Optional BYOK AI):** Plug in a Gemini or OpenAI-compatible key in Settings (stored in `localStorage` only).
  - **Tier 3 (Direct Editor):** Live syntax-colored overlay editor with VS Code-style parent-aware auto-indentation, auto-closing pairs, format-on-type (`;`, `Enter`, paste), and `Shift+Alt+F` auto-formatting.
- **VS Code-Style Workbench:** Drag-and-drop dockable panels (`Left`, `Right`, `Top`, `Bottom`), resizable splitters, Light/Dark slide switch, monochrome satin-ribbon drawers, and an auto-hiding video-player-style playback dock.
- **Time & Space Complexity Tutor:** Live operation counters, `sizeof` stack/byte meter, step-by-step Big-O derivation, measured `T(n)` growth charts, and side-by-side **Iterative vs Recursive Compare Mode**.
- **Desktop Real OS Terminal & Compilers (Optional):** Run `npm start` locally to connect `xterm.js` to a real host `bash` PTY (`gcc`, `g++`, `gdb`, `python3`, `node`, `java`) plus local file saving (`Ctrl+S`).

## Quick Start

### Web / Android (Offline / Static Hosting)
```bash
npm install
npm run build
```
Deploy `dist/` to Netlify, Cloudflare Pages, or Vercel — `netlify.toml` is already configured.

### Desktop (with Real OS Terminal & Native Compilers)
```bash
npm install
npm start
```
Requires Node.js 18+ and Python 3 (optional: `gcc`, `g++`, `gdb`, `java`).

## License

MIT — see [LICENSE](./LICENSE).
