# Chapter 8 — Native Desktop App (Tauri 2) & Why Real GCC Matters

As beginners grow into real-world programming, they eventually paste **systems-level C** (custom memory arenas, `typedef struct`, function pointers, virtual dispatch tables, bit-level casting). A lightweight browser teaching interpreter cannot match a full compiler like **GCC** for every C11/C++17 corner case — **that's why CFlow Studio now also ships as a native Tauri 2 desktop app!**

---

## 1. Why Tauri 2 Over Electron

| Feature | Tauri 2 *(CFlow Studio)* | Electron *(VS Code)* |
| :--- | :--- | :--- |
| **Installer size** | **~8–15 MB** (uses OS WebView2 / WebKitGTK) | ~100–150 MB |
| **RAM usage** | **Very low** (great on 8 GB laptops) | Higher |
| **Built-in OS Terminal** | Rust `portable-pty` — real **ConPTY (Windows)** & **PTY (Linux/macOS)** | `node-pty` |
| **User setup for terminal** | **ZERO** (no Python, no Node.js, no `npm`, no `PATH` edits!) | Zero |
| **Android roadmap** | **Yes** (Tauri 2 supports Android & iOS) | Desktop only |

---

## 2. How the Native Desktop Backend Works (`src-tauri/`)

- **`src-tauri/src/lib.rs`** exposes clean Rust commands to the React UI:
  - **`pty_spawn` / `pty_write` / `pty_resize` / `pty_kill`**: Uses `portable-pty` to launch a real native `powershell.exe` (Windows ConPTY) or `$SHELL`/`/bin/bash` (Linux/macOS PTY) directly over Tauri IPC.
  - **`native_detect_toolchain`**: Detects installed `gcc`, `g++`, `gdb`, `python`/`python3`/`py`, `node`, and `java` cleanly without flashing console windows (`CREATE_NO_WINDOW` on Windows).
  - **`native_run_code`**: Compiles and executes real code inside an auto-deleted temp directory (`tempfile::tempdir()`), parsing exact line diagnostics. Verified on the **Custom Memory Arena + VTable Polymorphism** C program (`gcc -std=c11 -Wall -Wextra` — `0` warnings, `0` errors, `Arena Memory Used: 80 / 1024 bytes`).
  - **`native_read_file` / `native_write_file`**: Direct native file I/O with `tauri-plugin-dialog`.
- **`src/native/tauriBridge.ts`**: Zero-dependency bridge detecting `window.__TAURI_INTERNALS__`. On the web (`cflow-studio.netlify.app`), the app automatically stays in **Browser Mode**; inside the native desktop app, it automatically switches to the **real native ConPTY/PTY shell and native compilers**.

---

## 3. Automated Windows & Linux Releases (`.github/workflows/release.yml`)

Every pushed version tag (`v*`, e.g. `v0.2.0`) triggers GitHub Actions to build and attach native installers automatically:
- **Windows (`windows-latest`):** `.exe` (NSIS) & `.msi`
- **Linux (`ubuntu-22.04`):** `.AppImage` & `.deb`

Download links live at: **https://github.com/vaibhavvermaseth/cflow-studio/releases**

---

## 4. Real Runtime Tracers & Free AI Tutor (`v0.4.0`)

To handle **any third-party library and any complex program** without trying to emulate thousands of libraries in TypeScript, CFlow Studio now uses **real native runtime tracers**:

- **C / C++ (`gdb --interpreter=mi2`):** Both the local Node bridge and the **Tauri 2 Rust backend** step through real compiled binaries with GDB, recording live variables, call stack frames, and exact line numbers (verified on the **Arena + VTable C program**).
- **Python (`server/py_tracer.py`, `sys.settrace()`):** Runs real Python with any installed library (`math`, `collections`, `numpy`, `pandas`, etc.), stepping over library internals cleanly and capturing live locals & byte sizes.
- **JavaScript (`server/js_tracer.mjs`, `node:inspector`):** Runs real V8 JS (`Map`/`Set`, classes, closures) and records live scope variables step by step.
- **Branching Fallback CFG (`src/engine/fallbackCfg.ts`):** Draws loop-back curves and `F` branch bypass arrows so complex programs always have readable flowcharts and an enabled **Play** button.
- **Free AI Step Explanations (`src/generator/aiClient.ts`):** One-click free-tier presets (BYOK saved only in `localStorage`):
  - **Google Gemini (`gemini-2.5-flash`)** — permanent free tier, no credit card, **1M+ context window**.
  - **Groq Cloud (`llama-3.3-70b-versatile`)** — permanent free tier (~30 RPM, ~1,000 req/day, ultra-fast LPU).
  - **OpenRouter (`:free` models)** — single key for dozens of free open-source models.
  - **Cerebras (`llama-3.3-70b`)** — ultra-fast OpenAI-compatible inference.
  Click the **`AI`** pill beside the step explanation in the bottom dock to explain any unfamiliar library call or complex line in 2 plain-English sentences!

1. **Zero-setup native terminal:** Open the app and type immediately — no Python/Node/`PATH` headaches.
2. **Real compiler diagnostics + visual flowcharts side by side:** Full GCC/G++/Python/Node/Java accuracy combined with animated learning views.
3. **Calm, uncongested UI:** No overwhelming menus or giant walls of settings for someone touching a laptop for the first time.
4. **Next milestones:** Multi-file folder explorer, tabbed editor, fused `gdb`/`debugpy` step debugging, and an in-app 1-click portable compiler downloader (e.g. MinGW-w64 / LLVM).
