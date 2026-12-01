# Ricky — Global-First Autonomous Project OS

**Ricky** is a lightweight, Jarvis-inspired desktop AI voice companion and **Autonomous Project OS** built with **Electron, React, Vite, and TypeScript**. Designed for low-latency full-duplex voice conversation (Google Gemini Multimodal Live API) paired with a clean 50/50 split workspace, Ricky doesn't just chat—it continuously monitors your local projects, diagnoses stale data and failing scheduled jobs, audits code patches with a secondary AI brain, applies changes with automatic backups, and self-heals via closed-loop verification and rollback.

---

## Core Capabilities

### 1. Autonomous Project OS ("Project Doctor")
Ricky discovers and diagnoses projects anywhere on your machine using dynamic cross-platform scanning (`os.homedir()`, `Desktop`, `projects`, `dev`, `code`, `workspace`, `.gemini/antigravity/scratch`, and `.lnk` / `.url` shortcuts)—with exact path priority and clear distinction between local code folders and `.url` browser links.
- **`locate_project`**: Matches Arabic or English project names (or explicit directory paths) to local folders, key subfolders (`backend/`, `.github/workflows/`, `src/`), file timestamps, and `git status`.
- **`search_project`**: Scans source, workflow, and data files (`JSON`, `CSV`, `SQLite`, `YAML`, logs) to surface code matches, error signals, and **FRESH / AGING / STALE** data timestamps.
- **`read_project_file`**: Reads files with line numbers and modification ages while automatically redacting `.env` secrets.
- **`check_scheduled_tasks`**: Inspects Windows Task Scheduler (`Get-ScheduledTask`) and running processes to detect disabled or failing sync jobs, with guardrail-protected task re-enable/run.

### 2. Proactive Startup Ops Pulse
Shortly after launch, Ricky runs a silent background health audit across your local projects and scheduled background jobs:
- Surfaces a compact clickable **Pulse** health indicator directly in the top-left HUD (`Pulse: N OK` or `Pulse: X stale · Y jobs`).
- Alerts you in your language (Arabic, English, or French) if stale data or failed/disabled scheduled jobs are detected.
- Clicking the Pulse pill opens a full diagnostic report in the Artifact Panel.

### 3. Dual-Brain Shadow Auditor
Before displaying any `patch_project_file` diff for approval, Ricky sends the proposed Before/After edit to an independent **Shadow Auditor**:
1. **Local Ollama** (`http://localhost:11434`, default `qwen2.5-coder:3b`) for fast, private local regression auditing.
2. **Secondary Fast Cloud Model** (Gemini Flash Lite / OpenRouter) if local Ollama is offline.
3. **Deterministic Static Checks** (JSON syntax, balanced braces/parentheses) so auditing never blocks you.

Every diff card in the Artifact Panel displays a **"Shadow Audited"** (or **"Shadow Audit: Warning"**) badge alongside the auditor engine name and findings.

### 4. Closed-Loop Self-Healing with Auto-Rollback
- **`patch_project_file`**: Renders a Before/After diff card, waits for explicit user confirmation, automatically backs up the original file to `.ricky_backups/` before writing, and logs the diff to SQLite history.
- **`verify_project_run`**: Runs the project's entry, sync, or build script, re-audits data timestamps to verify **`STALE → FRESH`** transitions, and **automatically rolls back from `.ricky_backups/`** if execution exits non-zero.

### 5. 3-Tier Safety Guardrails
All PowerShell, file-write, and Task Scheduler operations pass through `electron/guardrails.ts`:
- **Tier 1 (`allow`)**: Read-only tools and safe queries execute immediately.
- **Tier 2 (`confirm`)**: Sensitive commands (`Remove-Item`, `rm`, `del`, `Stop-Process`, `reg`, `Set-Content`, file patches, Task Scheduler actions) pause and display a **Confirm / Cancel** UI banner—accepting mouse clicks or voice/text **`"confirm"` / `"تأكيد"`** and **`"cancel"` / `"إلغاء"`**.
- **Tier 3 (`blocked`)**: Catastrophic commands (`Remove-Item -Recurse`, `rm -rf`, `Format-Volume`, `diskpart`, `shutdown`, `reg delete`, `-EncodedCommand`) are hard-blocked.

### 6. Multilingual Full-Duplex Voice & Text Companion
- **Gemini Multimodal Live API**: Real-time bidirectional 16kHz PCM mic input & 24kHz PCM audio output with automatic barge-in (interruptibility) and 60fps amplitude-driven lip-sync.
- **Minimalist Animated Face**: Eyes and mouth only—natural blinking, organic gaze, 5 moods (`neutral`, `happy`, `thinking`, `angry`, `focused`), and 7 subtle dark background tints.
- **Strict Language Lock + RTL**: Automatically mirrors Arabic, English, or French across voice, text, web search, diagrams, and notes (preventing Persian/Urdu/French drift inside Arabic replies), with native `dir="auto"` RTL Markdown rendering.
- **Floating Mini-HUD**: One-click (or voice *"mini mode"* / *"expand window"*) toggle to a `320×140` Always-on-Top floating pill in the bottom-right corner.
- **Built-in Free Tools**:
  - **Free Web Search** (`web_search`) via Gemini Google Search Grounding (clean prose + clickable sources).
  - **Mermaid Diagram Generator** (`render_mermaid`) with automatic Unicode/special-character syntax sanitization and 3-stage silent fallback.
  - **Image & Thumbnail Studio** (`generate_image`, `edit_image`, `open_image`) using Gemini Image + zero-key Pollinations.ai fallback, local reference photo support (`/assets/reference.png`), and a 3-column numbered grid (`#1`, `#2`, `#3`...).
  - **Persistent SQLite Memory & Searchable History** (`remember_fact`, `recall_facts` via `sql.js` in `/data/ricky_memory.db`) injected into Ricky's system prompt, plus a searchable **History** tab to reopen past artifacts.
  - **Screen Vision & Desktop Control** (`take_screenshot`, `open_app` with Desktop wildcard `shell.openPath()`, `run_powershell`, Unicode-safe `type_text`).
  - **Multi-Key 60s Rotation**: Automatic HTTP 429 cooldown rotation across `GEMINI_API_KEY` + `GEMINI_BACKUP_KEYS` with OpenRouter and local Ollama fallbacks.

### 7. Zero-Config Onboarding
No manual `.env` editing required—click **Settings** in the top-left HUD (or use the automatic first-run setup modal) to enter your free **Google AI Studio** key, optional **OpenRouter** key, or local **Ollama** URL (`http://localhost:11434`) with live model probing and instant hot-reload.

---

## Quick Start

### Prerequisites
- **Node.js 20+** (Windows 11 recommended; cross-platform scanning supported)
- A free **Google AI Studio API Key** ([get one here](https://aistudio.google.com/apikey)) — or a local **Ollama** instance (`http://localhost:11434`)

### Install & Run

```bash
git clone https://github.com/75nn12345872168/ricky-assistant.git
cd ricky-assistant
npm install
```

*(Optional)* Copy `.env.example` to `.env` and add your keys—or launch Ricky directly and configure them via the built-in **Settings** modal:

```bash
# Development mode (Vite + Electron)
npm run dev

# Production type-check & build
npm run typecheck
npm run build
```

On Windows 11, you can also double-click `Launch_Ricky.bat` to start Ricky cleanly without a lingering console window.

---

## Project Structure

```text
ricky-assistant/
├── electron/
│   ├── main.ts               # Electron main process, Mini-HUD, IPC, Startup Ops Pulse
│   ├── preload.ts            # Sandboxed contextBridge API
│   ├── geminiLiveService.ts  # Gemini Live WebSocket + text/OpenRouter/Ollama fallbacks & tools
│   ├── projectDoctor.ts      # Cross-platform project discovery, Task Scheduler, patching & verification
│   ├── shadowAuditor.ts      # Dual-Brain Shadow Auditor (Ollama → Flash/OpenRouter → Static)
│   ├── guardrails.ts         # 3-tier safety engine & bilingual Confirm/Cancel manager
│   ├── windowsControl.ts     # Screen vision, Desktop wildcard shell.openPath, safe PS & Unicode typing
│   ├── keyManager.ts         # Multi-key 60s 429 cooldown rotation
│   ├── memoryStore.ts        # Local sql.js SQLite memory & artifact history
│   ├── settingsManager.ts    # Zero-config .env settings & Ollama probe
│   ├── notesStore.ts         # Local Markdown notes
│   └── imageStore.ts         # Image Studio persistent numbered grid
├── shared/
│   └── ipc.ts                # Shared strict TypeScript IPC contracts
├── src/
│   ├── App.tsx               # 50/50 Split UI, Floating Mini-HUD, Guardrails Banner & Ops Pulse HUD
│   ├── components/
│   │   ├── RickyFace.tsx     # 60fps SVG face (eyes & mouth) with real-time audio lip-sync
│   │   ├── ArtifactPanel.tsx # Menu, Notes, Studio, History, Search, Mermaid, Diff & Terminal views
│   │   ├── MermaidDiagram.tsx# Lazy-loaded Mermaid renderer with 3-stage silent sanitization
│   │   └── SettingsModal.tsx # Zero-config provider setup modal
│   ├── audio/voiceEngine.ts  # 16kHz PCM AudioWorklet capture + 24kHz gapless playback + barge-in
│   └── utils/mermaidSanitizer.ts
├── Launch_Ricky.bat          # Standalone Windows 11 launcher
└── .env.example              # Environment variable template
```

---

## Security & Privacy
- All API keys stay strictly in the Electron main process (never exposed to the renderer; `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`).
- `.env`, `/data` (SQLite memory), `/notes`, `/.ricky_backups`, and generated/reference images are strictly `.gitignore`d so personal data and secrets are never committed.
- Sensitive system commands and file patches always require explicit user confirmation (UI click or voice/text `"confirm"` / `"تأكيد"`).
