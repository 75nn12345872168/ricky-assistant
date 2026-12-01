# Ricky — The First Local-First Autonomous Project OS

### *Proactive Startup Ops Pulse · Dual-Brain Shadow Auditor · Closed-Loop Self-Healing*

[![Download Latest Release](https://img.shields.io/github/v/release/75nn12345872168/ricky-assistant?label=Download%20Latest%20Release&style=for-the-badge&color=2ea043&logo=github)](https://github.com/75nn12345872168/ricky-assistant/releases/latest)
[![Windows Installer](https://img.shields.io/badge/Windows-.exe%20%7C%20Portable-0078D6?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/75nn12345872168/ricky-assistant/releases/latest)
[![macOS Installer](https://img.shields.io/badge/macOS-.dmg%20Universal-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/75nn12345872168/ricky-assistant/releases/latest)
[![Linux Installer](https://img.shields.io/badge/Linux-.AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/75nn12345872168/ricky-assistant/releases/latest)

[![CI](https://github.com/75nn12345872168/ricky-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/75nn12345872168/ricky-assistant/actions/workflows/ci.yml)
[![Release](https://github.com/75nn12345872168/ricky-assistant/actions/workflows/release.yml/badge.svg)](https://github.com/75nn12345872168/ricky-assistant/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Electron](https://img.shields.io/badge/Electron-35-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)

**Ricky** is **The First Local-First Autonomous Project OS — Proactive Startup Ops Pulse, Dual-Brain Shadow Auditor, and Closed-Loop Self-Healing** built with **Electron, React, Vite, and TypeScript**. Paired with low-latency full-duplex voice conversation (Google Gemini Multimodal Live API), automatic zero-key local Ollama detection, and a minimalist 50/50 split workspace, Ricky doesn't just chat—it continuously audits your local projects, detects stale runtime data and failing scheduled jobs across Windows, Linux, and macOS, reviews line-range code patches with an independent Shadow Auditor, applies edits with automatic backups, and self-heals via closed-loop verification and rollback.

---

## Architecture

```mermaid
flowchart TB
    subgraph UI["Renderer Process (React 19 + Vite · 50/50 Split & Mini-HUD)"]
        Face["Animated SVG Face (60fps Lip-Sync · 5 Moods · 7 Themes)"]
        Voice["VoiceEngine (16kHz AudioWorklet Mic + 24kHz PCM Playback + Barge-in)"]
        Artifacts["Artifact Panel (Diffs · Mermaid · Studio · Search · Notes · History)"]
        PulseHUD["Startup Ops Pulse Pill & Settings Modal"]
        GuardBanner["3-Tier Guardrails Banner (Confirm / Cancel · Voice & Text)"]
    end

    subgraph Main["Electron Main Process (Sandboxed IPC · Keys Never Leave Main)"]
        LiveSvc["GeminiLiveService (Live WebSocket + Inline JSON Tool Interceptor)"]
        KeyMgr["KeyManager (Multi-Key 60s 429 Rotation)"]
        Doctor["ProjectDoctor (Smart Stale Audit · Patch · Verify & Rollback)"]
        Shadow["Dual-Brain Shadow Auditor"]
        Guard["3-Tier Safety Guardrails"]
        Mem["SQLite MemoryStore (sql.js · Facts & Artifact History)"]
    end

    subgraph Brains["AI Providers (Zero-Config via Settings)"]
        Gemini["Gemini Live & Flash (Google AI Studio)"]
        OpenRouter["OpenRouter Free Fallback"]
        Ollama["Local Ollama (qwen2.5-coder:3b)"]
    end

    subgraph OS["Cross-Platform Local OS"]
        WinJobs["Windows Task Scheduler & Win32_Process"]
        LinuxJobs["Linux crontab & systemd --user"]
        MacJobs["macOS launchctl & ps"]
        FS["Local Projects & .ricky_backups/"]
    end

    UI <-->|"contextBridge IPC"| Main
    LiveSvc --> KeyMgr
    KeyMgr --> Gemini
    KeyMgr --> OpenRouter
    LiveSvc --> Ollama
    LiveSvc --> Doctor
    LiveSvc --> Mem
    Doctor --> Shadow
    Shadow --> Ollama
    Shadow --> Gemini
    Doctor --> Guard
    Guard --> GuardBanner
    Doctor --> WinJobs
    Doctor --> LinuxJobs
    Doctor --> MacJobs
    Doctor --> FS
```

---

## Screenshots & Demo Showcase

### 1. Main HUD & Built-in Capability Menu
*Minimalist 50/50 split workspace: Ricky's 60fps animated SVG face, Mini-HUD & Settings controls, and quick-launch Artifact Panel tools.*

![Ricky Main HUD and Capability Menu](docs/screenshots/main-hud-menu.png)

### 2. Proactive Startup Ops Pulse
*Automatic background audit across local projects and scheduled OS jobs, surfaced via the clickable top-left `Pulse` pill and detailed Artifact Panel report.*

![Ricky Startup Ops Pulse Report](docs/screenshots/startup-ops-pulse.png)

### 3. Dual-Brain Shadow Auditor, Before/After Diff & 3-Tier Guardrails
*Every proposed file edit is independently audited (`SHADOW AUDITED`), backed up to `.ricky_backups/`, rendered as a clean Before/After diff, and gated behind bilingual `Confirm · تأكيد` / `Cancel · إلغاء` guardrails.*

![Ricky Shadow-Audited Before/After Diff and Guardrails Banner](docs/screenshots/shadow-audited-diff.png)

### Try These Workflows Immediately

| Scenario | Example Voice / Text Prompt | What Ricky Does |
| :--- | :--- | :--- |
| **Project Diagnosis (EN / AR)** | *"Inspect `C:\path\to\my-app` and tell me why data stopped updating"* / *"افحص مشروعي وشوف ليه البيانات متوقفة"* | Locates exact folder, scans `backend/` & `.github/workflows/`, audits runtime data timestamps, checks scheduled jobs, and surfaces root causes in the Artifact Panel. |
| **Shadow-Audited Patching** | *"Add `tenacity>=8.2.0` to `backend/requirements.txt`"* | Audits the diff via local Ollama (`qwen2.5-coder:3b`) or fast fallback, renders Before/After diff with a **Shadow Audited** badge, backs up to `.ricky_backups/`, and waits for Confirm/Cancel. |
| **Closed-Loop Verification** | *"Verify the project run and check if data is fresh"* | Executes the project's entry/sync script, verifies `STALE → FRESH` transitions, and **auto-rolls back** from `.ricky_backups/` on non-zero exit. |
| **Floating Mini-HUD** | *"Mini mode"* / *"الوضع المصغر"* | Shrinks to a `320×140` Always-on-Top frameless pill in the bottom-right corner with live lip-sync and one-click expand. |
| **Mermaid & Image Studio** | *"Draw a sequence diagram for OAuth"* / *"Generate a YouTube thumbnail"* | Renders sanitized Mermaid diagrams or generates numbered thumbnails (`#1`, `#2`, ...) via Gemini Image + Pollinations.ai fallback. |

---

## Core Capabilities

### 1. Autonomous Project OS ("Project Doctor")
Ricky discovers and diagnoses projects anywhere on your machine using dynamic cross-platform scanning (`os.homedir()`, `Desktop`, `projects`, `dev`, `code`, `workspace`, `.gemini/antigravity/scratch`, and `.lnk` / `.url` shortcuts)—with exact path priority and clear distinction between local code folders and `.url` browser links.
- **`locate_project`**: Matches Arabic or English project names (or explicit directory paths) to local folders, key subfolders (`backend/`, `.github/workflows/`, `src/`), file timestamps, and `git status`.
- **`search_project` with Smart Stale Filtering**: Scans source, workflow, and runtime data files (`JSON`, `CSV`, `SQLite`, `YAML`, logs) to surface code matches, error signals, and **FRESH / AGING / STALE** data timestamps—automatically excluding static manifests and reference fixtures (`requirements.txt`, `package.json`, `package-lock.json`, `tsconfig*.json`, `Dockerfile`, `manifest.json`, and `*ground_truth*` / `*schema*` / `*template*` / `*config*` files) to eliminate false-positive stale alerts.
- **`read_project_file`**: Reads files with line numbers and modification ages while automatically redacting `.env` secrets.
- **`check_scheduled_tasks` (True Cross-Platform Job Auditing)**:
  - **Windows**: Queries `Get-ScheduledTask` and `Win32_Process` via UTF-16LE Base64 `-EncodedCommand` while filtering out unrelated browser/system noise (`msedgewebview2.exe`, `svchost.exe`, etc.).
  - **Linux**: Inspects user `crontab -l`, `systemctl --user list-units --type=service,timer`, and `ps`.
  - **macOS**: Inspects `launchctl list` user agents/jobs and `ps`.

### 2. Proactive Startup Ops Pulse
Shortly after launch, Ricky runs a silent background health audit across your local projects and scheduled background jobs:
- Surfaces a compact clickable **Pulse** health indicator directly in the top-left HUD (`Pulse: N OK` or `Pulse: X stale · Y jobs`).
- Alerts you in your language (Arabic, English, or French) if real runtime data is stale or scheduled jobs are disabled/failing.
- Clicking the Pulse pill opens the full diagnostic report in the Artifact Panel.

### 3. Dual-Brain Shadow Auditor
Before displaying any `patch_project_file` diff for approval, Ricky sends the proposed Before/After edit to an independent **Shadow Auditor**:
1. **Local Ollama** (`http://localhost:11434`, default `qwen2.5-coder:3b`) for fast, private local regression auditing.
2. **Secondary Fast Cloud Model** (Gemini Flash Lite / OpenRouter) if local Ollama is offline.
3. **Deterministic Static Checks** (JSON syntax, balanced braces/parentheses) so auditing never blocks you.

Every diff card in the Artifact Panel displays a **"Shadow Audited"** (or **"Shadow Audit: Warning"**) badge alongside the auditor engine name and findings.

### 4. Closed-Loop Self-Healing with Line-Range Patching & Auto-Rollback
- **`patch_project_file`**: Supports bulletproof 1-indexed **line-range patching** (`start_line` / `end_line`), indentation-tolerant text replacement, `append`, and `overwrite` modes. Auto-heals truncated JSON emitted by text/offline models (OpenRouter & Ollama) via an Inline JSON Tool Interceptor, renders a Before/After diff card, backs up the original file to `.ricky_backups/`, and waits for explicit user confirmation.
- **`verify_project_run`**: Runs the project's entry, sync, or build script, re-audits runtime data timestamps to verify **`STALE → FRESH`** transitions, and **automatically rolls back from `.ricky_backups/`** if execution exits non-zero.

### 5. 3-Tier Safety Guardrails
All shell, file-write, and scheduled-task operations pass through `electron/guardrails.ts`:
- **Tier 1 (`allow`)**: Read-only tools and safe queries execute immediately.
- **Tier 2 (`confirm`)**: Sensitive commands (`Remove-Item`, `rm`, `del`, `Stop-Process`, `reg`, `Set-Content`, file patches, Task Scheduler actions) pause and display a **Confirm / Cancel** UI banner—accepting mouse clicks or voice/text **`"confirm"` / `"تأكيد"`** and **`"cancel"` / `"إلغاء"`**.
- **Tier 3 (`blocked`)**: Catastrophic commands (`Remove-Item -Recurse`, `rm -rf`, `Format-Volume`, `diskpart`, `shutdown`, `reg delete`, `-EncodedCommand`) are hard-blocked.

### 6. Multilingual Full-Duplex Voice & Text Companion
- **Gemini Multimodal Live API**: Real-time bidirectional 16kHz PCM mic input & 24kHz PCM audio output with automatic barge-in (interruptibility) and 60fps amplitude-driven lip-sync.
- **Minimalist Animated Face**: Eyes and mouth only—natural blinking, organic gaze, 5 moods (`neutral`, `happy`, `thinking`, `angry`, `focused`), and 7 subtle dark background tints.
- **Strict Language Lock + RTL**: Automatically mirrors Arabic, English, or French across voice, text, web search, diagrams, and notes (preventing Persian/Urdu/French drift inside Arabic replies), with native `dir="auto"` RTL Markdown rendering.
- **Built-in Free Tools**:
  - **Free Web Search** (`web_search`) via Gemini Google Search Grounding (clean prose + clickable sources).
  - **Mermaid Diagram Generator** (`render_mermaid`) with automatic Unicode/special-character syntax sanitization and 3-stage silent fallback.
  - **Image & Thumbnail Studio** (`generate_image`, `edit_image`, `open_image`) using Gemini Image + zero-key Pollinations.ai fallback, local reference photo support (`/assets/reference.png`), and a 3-column numbered grid (`#1`, `#2`, `#3`...).
  - **Persistent SQLite Memory & Searchable History** (`remember_fact`, `recall_facts` via `sql.js` in `/data/ricky_memory.db`) injected into Ricky's system prompt, plus a searchable **History** tab to reopen past artifacts.
  - **Screen Vision & Desktop Control** (`take_screenshot`, `open_app` with Desktop wildcard `shell.openPath()`, `run_powershell`, Unicode-safe `type_text`).
  - **Multi-Key 60s Rotation**: Automatic HTTP 429 cooldown rotation across `GEMINI_API_KEY` + `GEMINI_BACKUP_KEYS` with OpenRouter and local Ollama fallbacks.

### 7. Zero-Friction Local First Run & Zero-Config Onboarding
- **Instant Local Ollama Detection**: On launch, Ricky automatically probes `http://127.0.0.1:11434/api/tags`. If Ollama is running and no cloud key is configured, Ricky seamlessly activates the best installed local model for instant zero-key value.
- **One-Click Settings**: Click **Settings** in the top-left HUD at any time to add a free **Google AI Studio** key (for full-duplex Live Voice), optional **OpenRouter** key, or custom **Ollama** URL with live model probing and instant hot-reload—no manual `.env` editing required.

---

## Quick Start

### Option A: One-Click Installers (Recommended)
Download the latest prebuilt installer for your OS from [**GitHub Releases**](https://github.com/75nn12345872168/ricky-assistant/releases/latest):
- **Windows**: `Ricky Setup *.exe` (NSIS installer) or `Ricky *.exe` (Portable)
- **macOS**: `Ricky-*.dmg` (Apple Silicon & Intel)
- **Linux**: `Ricky-*.AppImage`

### Option B: Run from Source
- **Node.js 20+** (Windows 11, Linux, or macOS)
- Local **Ollama** (`http://127.0.0.1:11434`) — **OR** a free **Google AI Studio API Key** ([get one here](https://aistudio.google.com/apikey))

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
├── .github/workflows/ci.yml  # GitHub Actions CI (npm ci, typecheck, build)
├── electron/
│   ├── main.ts               # Electron main process, Mini-HUD, IPC, Startup Ops Pulse
│   ├── preload.ts            # Sandboxed contextBridge API
│   ├── geminiLiveService.ts  # Gemini Live WebSocket + OpenRouter/Ollama + Inline Tool Interceptor
│   ├── projectDoctor.ts      # Cross-platform project discovery, Smart Stale Audit, Jobs & Patching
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
├── LICENSE                   # MIT License
└── .env.example              # Environment variable template
```

---

## Security & Privacy
- All API keys stay strictly in the Electron main process (never exposed to the renderer; `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`).
- `.env`, `/data` (SQLite memory), `/notes`, `/.ricky_backups`, and generated/reference images are strictly `.gitignore`d so personal data and secrets are never committed.
- Sensitive system commands and file patches always require explicit user confirmation (UI click or voice/text `"confirm"` / `"تأكيد"`).

---

## License
Distributed under the **MIT License**. See [LICENSE](LICENSE) for full details.
