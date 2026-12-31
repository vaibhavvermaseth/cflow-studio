# Chapter 6 — UI Craft, Security & Deployment

## 1. UI Design Principles Used

CFlow Studio was refined away from generic "AI-template" styling using practical UX & animation laws:

- **Calm neutral surfaces:** Apple-inspired Light (`#f5f5f7` / `#ffffff`) and Graphite Dark (`#0f0f11` / `#18181b`) with a single functional blue accent (`#0071e3` / `#2997ff`) and **zero loud gradients or glowing halos**.
- **Everything that belongs together stays together:** **Code** and **Flowchart** sit side by side; **Explanation** and **Output** sit together inside an auto-hiding video-player-style dock; secondary panels (`Menu`, `Memory`, `Big-O`) sit cleanly inside **monochrome twisted satin-ribbon sliders**.
- **Hairline borders & maximum space:** Thin `1px` dividers and compact headers reclaim vertical space for actual code, flowchart, and terminal output.
- **Snappy motion & accessibility:**
  - Transitions stay under **`300ms`** using natural easing (`cubic-bezier(0.22, 1, 0.36, 1)`).
  - High-frequency controls (`Step Forward`, `Step Back`) respond instantaneously.
  - **`@media (prefers-reduced-motion: reduce)`** turns off motion for users who prefer it.
- **Responsive design:** Works cleanly across Desktop (`1366×768+`), Tablet, and Android phones (`390×844` with `Both | Code | Flow` switcher).

---

## 2. Security Safeguards

Because the optional desktop bridge runs real OS compilers, saves files, and spawns `bash` PTYs, it enforces strict safety checks:

1. **Localhost-only binding:** Listens strictly on `127.0.0.1:4321` (never exposed to the public internet or Wi-Fi).
2. **Cross-Site WebSocket Hijacking (CSWSH) protection:** Both `ws://.../api/term` and `/api/fs/*` verify the HTTP `Origin` header belongs to `localhost` / `127.0.0.1` / `[::1]` and return **`403 Forbidden`** to external sites.
3. **Execution sandboxing limits:** Native runs use isolated temporary folders cleaned up in `finally`, with hard timeouts and `64 KB` stdout caps.
4. **Zero hardcoded secrets:** Optional Tier 2 AI API keys are entered by the user and saved only inside their own browser's `localStorage`.
5. **Public repo hygiene:** Git commits use a noreply GitHub email, `.gitignore` excludes `node_modules/`, `dist/`, and `.env*`, and automated secret scanning ran before pushing.

---

## 3. Running Locally vs Hosting on Netlify

| Feature | Local Desktop (`npm start`) | Live Website (`cflow-studio.netlify.app`) |
| :--- | :---: | :---: |
| Flowcharts, Follow Camera & Call Tree | Yes | Yes |
| All 5 Languages (built-in engine) | Yes | Yes |
| Live VS Code Colored Editor & Auto-Format | Yes | Yes |
| Big-O Growth Curves & Compare Mode | Yes | Yes |
| Offline Android PWA Install | Yes | Yes |
| Real OS Terminal (`bash` PTY on Linux/Mac, `powershell.exe` on Windows) | Yes | Auto-fallback **`Browser Mode`** |
| Real `gcc`, `g++`, `gdb`, `python`, `node`, `java` | Yes | Local bridge only (JS uses Web Worker sandbox) |
| Direct Save-to-Disk API | Yes | Browser Download fallback |

## 4. Custom Domains Later

- **Live now (free HTTPS):** https://cflow-studio.netlify.app/
- **Free developer subdomain (no student email):** `is-a.dev` (GitHub PR with `A` → `75.2.60.5` or `www` `CNAME` → `cflow-studio.netlify.app`) or DigitalPlat (`.dpdns.org`, `.us.kg`).
- **Once student email arrives:** Claim a free **`.me`** / **`.tech`** domain via the **GitHub Student Developer Pack** and attach it in **Netlify → Domain management → Add domain** with zero code changes!
