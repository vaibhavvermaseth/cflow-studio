# Chapter 7 — Cross-Platform Terminal, Windows Support & Large Code

After testing CFlow Studio on a **Windows laptop** and with **larger, more complex programs**, we upgraded three key areas so the app works smoothly for **every visitor on every OS** with zero required setup.

---

## 1. Why the Old Terminal Failed on Windows & Netlify

Two separate issues caused the terminal to fail on a Windows laptop:

1. **On the live website (`https://cflow-studio.netlify.app/`):**  
   Netlify only serves static HTML/CSS/JS files — it cannot open a real shell on a visitor's computer. Web browsers also **block websites from silently installing Python or compilers** onto a user's PC for security.
2. **When running locally on Windows:**  
   The first version of `server/pty_helper.py` used **Linux/macOS-only** Python modules (`fcntl`, `pty`, `termios`), `os.fork()`, and hardcoded `python3` + `bash scripts/start.sh`.

---

## 2. How We Fixed the Terminal (Best Method for Zero Setup)

CFlow Studio now uses a **smart two-mode terminal** inside `xterm.js`:

| Mode | When It Runs | What Works |
| :--- | :--- | :--- |
| **`Browser Mode`** *(blue pill)* | Automatically on **Netlify**, phones, tablets, or when no local bridge is running | **Zero setup on Windows, macOS, Linux, and Android.** Interactive prompt (`cflow>`), arrow-key history, `run [stdin]`, `stdin <vals>`, `lang <c\|cpp\|java\|js\|py>`, `status`, `setup`, `clear`, `help`, and bare numeric input forwarding. No failed WebSocket errors! |
| **`OS Terminal`** *(green pill)* | Automatically when running locally (`http://localhost:5173` via `npm start`) | Real interactive shell (`bash` PTY on Linux/macOS, zero-dependency `powershell.exe` shell on native Windows), plus native `gcc`, `g++`, `gdb`, `python3`/`python`/`py`, `node`, and `java`. |

### One-Command Automatic Setup Scripts (`public/setup/`)
Instead of making beginners install Git, Python, and Node.js one by one or edit `PATH` manually, CFlow Studio now includes two readable, downloadable scripts served straight from the live site:

- **Windows (`public/setup/setup-windows.ps1`):**
  ```powershell
  iwr https://cflow-studio.netlify.app/setup/setup-windows.ps1 -OutFile setup-cflow.ps1; powershell -ExecutionPolicy Bypass -File .\setup-cflow.ps1
  ```
  Automatically installs missing **Git**, **Python 3.12**, and **Node.js LTS (`npm`)** via `winget`, adds Python / Scripts / `C:\Program Files\nodejs` to the **User `PATH`**, clones/updates `~/Documents/cflow-studio`, runs `npm.cmd install`, verifies all tools, and offers to launch `npm.cmd start`.
- **macOS / Linux (`public/setup/setup-unix.sh`):**
  ```bash
  curl -fsSL https://cflow-studio.netlify.app/setup/setup-unix.sh -o setup-cflow.sh && bash setup-cflow.sh
  ```
  Automatically installs missing tools via `brew` (macOS), `apt`, `dnf`, or `pacman`, clones/updates `~/Documents/cflow-studio`, runs `npm install`, and offers to launch `npm start`.

### Setup Guide Modal (Why We Don't Auto-Install Python)
Instead of trying to bypass browser security, clicking **`Setup OS`** (or typing `setup` inside Browser Mode) opens the **OS Terminal & Python Setup Guide**:
- Plainly explains why browsers forbid websites from silently installing PC software.
- Gives copyable one-line install commands for **Windows** (`winget install -e --id Python.Python.3.12 && winget install -e --id OpenJS.NodeJS.LTS`), **macOS** (`brew install python node gcc`), and **Linux** (`sudo apt update && sudo apt install -y python3 gcc g++ gdb nodejs npm`), explicitly noting that **`npm` comes with Node.js (not Python)**.
- Includes a visual mock checkbox guide highlighting **`[✓] Add python.exe to PATH`** on the Windows Python.org installer.
- Includes a full expandable **How to Add Python to PATH Manually** walkthrough for Windows beginners:
  1. Run `py -0p` in PowerShell to locate your Python install folder.
  2. Press **`Win`**, search **Environment Variables**, open **Edit the system environment variables**.
  3. Click **Environment Variables…** (bottom-right).
  4. Under **User variables**, select **Path** → **Edit…** → **New**.
  5. Add **both** `%LOCALAPPDATA%\Programs\Python\Python312\` and `%LOCALAPPDATA%\Programs\Python\Python312\Scripts\` (or match the exact folder from `py -0p`).
  6. Click **OK** on all three dialogs, then **close and reopen** your terminal so the updated `PATH` loads.
  7. If `npm` says *"not recognized"*, install **Node.js LTS** (or add `C:\Program Files\nodejs\` to `Path`; on PowerShell execution-policy blocks, run `npm.cmd start`).
  8. Verify with `python --version && node -v && npm -v` (expected: `Python 3.12.x   v22.x.x   10.x.x`).
- Includes `git clone` + `cd cflow-studio` before `npm install && npm start`, direct links to **https://www.python.org/downloads/** and **https://nodejs.org/**, and a **Retry OS Terminal** button.

---

## 3. Native Windows Bridge Support (No WSL Required)

To run locally on Windows without needing Git Bash or WSL:

- **`scripts/start.mjs`** replaces `bash scripts/start.sh` so `npm start` works identically on Windows PowerShell/CMD, macOS, and Linux.
- **`server/gcc-bridge.mjs`** auto-detects `python`, `py -3`, or `python3` instead of hardcoding `python3`.
- Compiled C/C++ binaries use **`prog.exe`** on Windows (`process.platform === 'win32'`).
- On Windows, the WebSocket terminal spawns **`powershell.exe -NoLogo -NoProfile`** cleanly with piped I/O (zero extra npm packages needed). For full-color TUI programs like `vim` on Windows, WSL Ubuntu remains supported too.

---

## 4. Handling Larger & More Complex Code Across All 5 Languages

We also fixed the main limitations that caused errors on larger programs:

### Upgraded Offline Engine (`src/engine/`)
- **First-class `struct` & heap pointers:** Parses `struct Name { ... };` definitions, `struct Name*` return types/parameters/casts, `->` and `.` member reads/writes, and heap-allocated struct field maps (tested end-to-end on a full recursive **Binary Search Tree** printing `Sorted BST Elements: 20 30 40 50 60 70 80` with `0` errors).
- **Real `sizeof` & `exit()`:** Supports `sizeof(struct Name)`, `sizeof(arr)`, `sizeof(arr[0])` (so `sizeof(values) / sizeof(values[0])` works natively), and `exit(code)` termination.
- **Global variables & global arrays** (`program.globals`) now initialize before `main()` runs — previously they were parsed and skipped!
- **Modern C types & literals:** `bool`, `_Bool`, `true`, `false`, `size_t`, `ssize_t`, `int8_t`–`int64_t`, and `uint8_t`–`uint64_t`.
- **String-initialized char arrays:** `char s[] = "hello";` now converts to character codes + `'\0'` cleanly.
- **Bitwise compound assignments:** `&=`, `|=`, `^=`, `<<=`, `>>=`.
- **Graceful `typedef` / `struct` skipping:** stops cascading parse errors at top level on larger C files.
- **Common math & string built-ins:** `pow`, `fabs`, `floor`, `ceil`, `round`, `fmax`, `fmin`, `max`, `min`, `log`, `log2`, `sin`, `cos`, `tan`, `strlen`, `atoi`, `isdigit`, `isalpha`, `isspace`, `toupper`, `tolower`, `rand`, `srand`, `labs`, `llabs`.
- **Higher runtime limits:** array cap `256 → 4,096` elements, recursion depth `40 → 256` stack frames, guard limit `12,000 / 80,000 → 60,000 / 250,000` operations.

### Sandboxed Browser JavaScript Runner (`src/engine/jsSandbox.ts`)
- For **JavaScript** offline (Netlify, Windows, Android), whenever complex modern ES2024 code (classes, closures, `map`/`filter`/`reduce`, objects) goes beyond the flowchart transpiler, CFlow Studio automatically executes it natively inside a **zero-dependency Blob Web Worker** with:
  - **2.5-second timeout** (stops infinite loops cleanly),
  - **Zero DOM / storage access** (sandboxed isolation),
  - Real `console.log` output and accurate runtime error line numbers.

### Multi-Language Transpiler Upgrades (`src/engine/multiEngine.ts`)
- **C++:** Recognizes `<vector>`, `<algorithm>`, `<cmath>`, `<string>`, `<cstring>`, `<bits/stdc++.h>`, `<climits>`, `<limits>`, `<map>`, `<set>`, `<queue>`, `<stack>` and converts `cin >> a >> b;` → `scanf`.
- **Java:** Supports `Math.*`, `new int[N]`, and `boolean` cleanly.
- **JavaScript:** Supports `Math.*`, `parseInt()`, and `arr.length` tracking.
- **Python:** Supports `len(arr)` (including inside `for i in range(len(arr)):`), `int(...)`, and `**` → `pow(...)`.
