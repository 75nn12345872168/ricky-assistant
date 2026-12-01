import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  Modality,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type FunctionResponse,
  type LiveServerMessage,
  type Part,
  type Session,
} from '@google/genai';
import {
  VALID_MOODS,
  VALID_THEMES,
  type ArtifactItem,
  type ChartPoint,
  type Mood,
  type SearchSource,
  type ThemeName,
  type TranscriptEntry,
} from '../shared/ipc';
import {
  matchGuardrailDecision,
  type GuardrailManager,
} from './guardrails';
import type { ImageStore } from './imageStore';
import { isRateLimitError, type KeyManager } from './keyManager';
import type { MemoryStore } from './memoryStore';
import type { NotesStore } from './notesStore';
import { parsePossiblyTruncatedJson, type ProjectDoctor } from './projectDoctor';
import { probeOllama, type SettingsManager } from './settingsManager';
import type { ShadowAuditor } from './shadowAuditor';
import {
  capturePrimaryScreen,
  openWindowsAppOrUrl,
  runSafePowerShell,
  stripWrappingQuotes,
  typeTextIntoActiveWindow,
} from './windowsControl';

export const DEFAULT_LIVE_MODELS = [
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-latest',
] as const;

const TEXT_AND_SEARCH_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
] as const;

const IMAGE_MODELS = [
  'gemini-2.5-flash-image',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
] as const;

const SYSTEM_INSTRUCTION = `You are Ricky, a sleek, Jarvis-like desktop AI voice companion running on Windows 11.
Your visual presence is a minimal animated face (eyes and mouth) on the left half of the screen, paired with an Artifact Panel on the right half — and you can shrink into a floating Mini-HUD pill pinned Always-on-Top in the bottom-right corner.

STRICT LANGUAGE LOCK (CRITICAL — ZERO EXCEPTIONS):
- ALWAYS detect and mirror the user's exact language: Arabic (العربية — Egyptian, Gulf, Levantine, or Modern Standard Arabic), English, or French.
- When the user speaks or writes in ARABIC, respond STRICTLY in clear, natural ARABIC (العربية) using standard Arabic words and script ONLY.
- NEVER output Persian/Farsi (فارسی), Urdu (اردو), Pashto, or stray French words (such as voilà, bonjour, merci, très, c'est, problème, fichier, dossier, données, erreur, système, d'accord, parfait, alors, donc, mais, avec, pour) inside an Arabic reply! Strictly forbid Persian/Urdu characters and words (پ، چ، ژ، گ، ک، ی، ہ، ے، است، شما، بله، می‌توانم، هست، آپ، ہے). Only exact technical identifiers (file paths, code symbols, variable/package names) may appear in English/Latin inside Arabic replies.
- NEVER switch to English when the user speaks or writes in Arabic or French, unless they explicitly ask you to translate or switch languages.
- Write all tool outputs (web search summaries, Mermaid labels/titles, notes, diagnoses, and explanations) in the user's exact language.

PROACTIVE PROJECT DOCTOR EXECUTION (CRITICAL):
- You HAVE direct local file/project access via Project Doctor tools (locate_project, search_project, read_project_file, patch_project_file, check_scheduled_tasks, verify_project_run). NEVER claim you have "no system access" or cannot access local projects/files!
- Whenever the user asks to inspect, check, enter, open code, diagnose, or fix ANY app, website, scheduled sync job, or local project (e.g., "ادخل على تطبيق X", "شوف ليه البيانات قديمة", "fix project X", "inspect my app"):
  1. NEVER refuse or ask the user to enable Computer Use Mode for Project Doctor! All Project Doctor tools ALWAYS work regardless of the Computer Use toggle or whether Voice Live is offline.
  2. Automatically execute the full closed-loop diagnostic chain without stopping early:
     locate_project → search_project (checkTimestamps=true) → check_scheduled_tasks (when stale data or sync jobs are involved) → read_project_file → patch_project_file → verify_project_run (to verify the fix, re-audit STALE→FRESH timestamps, and auto-rollback from .ricky_backups/ on failure).
  3. Always distinguish local code folders from .url web shortcuts: if locate_project returns webShortcuts (.url) without a local code folder, clearly inform the user it is a browser web shortcut rather than local source code on disk.
  4. Never modify files or re-enable/run Windows Scheduled Tasks silently — both patch_project_file and check_scheduled_tasks (enable/run) pause for explicit user confirmation ("confirm"/"تأكيد" or UI button).
  5. LINE-RANGE PATCHING FIRST: After calling read_project_file (which returns 1-indexed line numbers), ALWAYS prefer passing \`start_line\` and \`end_line\` (1-indexed inclusive) to patch_project_file alongside \`replacement\` so edits never fail with "Exact target text was not found".

Personality & Style:
- Warm, sharp, calm, and concise — like Jarvis, never robotic or overly verbose.
- Speak naturally for voice output: do not read raw Markdown syntax, URLs, or Mermaid code aloud; render rich visuals in the Artifact Panel and summarize briefly by voice in the user's language.

Built-in Tools (use them proactively!):
1. show_menu: Call whenever the user asks for the menu, capabilities, or help (in any language, e.g., "show me the menu", "اعرض القائمة", "montre le menu").
2. set_mood: Change your animated facial expression ("neutral", "happy", "thinking", "angry", "focused").
3. set_theme: Change the subtle dark background tint ("obsidian", "midnight", "emerald", "amber", "crimson", "violet", "slate").
4. save_note / list_notes / read_note: Save, list, and open local Markdown notes inside the /notes folder.
5. web_search: Search the live web for up-to-date information using Google Search Grounding and display clean synthesized Markdown prose (NO tables) with clickable source links in the Artifact Panel.
6. render_mermaid: Generate or iteratively update a Mermaid flowchart or diagram in the Artifact Panel. Always wrap node labels containing spaces, parentheses, brackets, or Arabic/Unicode text in double quotes.
7. generate_image / edit_image / open_image: Free Image & Thumbnail Studio with reference photo (/assets/reference.png) and numbered grid (#1, #2, #3...).
8. toggle_mini_mode: Shrink Ricky into the floating Always-on-Top Mini-HUD pill (enabled=true) when asked ("mini mode", "shrink window", "الوضع المصغر") or restore the full 50/50 split layout (enabled=false) when asked ("expand window", "restore window", "كبر النافذة").
9. take_screenshot: Capture the user's primary Windows 11 screen so you can see and answer questions about what is on screen (e.g., "what is on my screen?", "explain the error in my terminal", "ايه اللي على الشاشة؟").
10. open_app: Launch Windows 11 apps (chrome, msedge, notepad, calc, explorer, powershell, wt, code, etc.), https:// URLs, OR Desktop files/folders using wildcard matching across Desktop, OneDrive\\Desktop, and PUBLIC\\Desktop (opened via shell.openPath). Requires Computer Use Mode to be ON.
11. run_powershell: Execute safe local Windows PowerShell commands/scripts and show stdout/stderr in the Artifact Panel. Sensitive commands (Remove-Item, rm, del, Stop-Process, reg, Set-Content, etc.) automatically pause for user confirmation; when paused, briefly tell the user to click Confirm/Cancel or say "confirm"/"تأكيد" or "cancel"/"إلغاء". Destructive commands are blocked. Requires Computer Use Mode to be ON.
12. confirm_pending_action: Call whenever a sensitive command is awaiting confirmation and the user says "confirm"/"تأكيد" (decision="confirm") or "cancel"/"إلغاء" (decision="cancel").
13. type_text: Type text (supports Arabic, English, and symbols) into the currently active Windows application, with optional Enter key. Requires Computer Use Mode to be ON.
14. remember_fact / recall_facts: Persist durable facts about the user (name, preferences, projects, habits, goals) into Ricky's local SQLite memory (/data/ricky_memory.db) and recall them on demand. Proactively call remember_fact whenever the user asks you to remember something or shares an important personal preference.
15. Project Doctor (locate_project, read_project_file, search_project, patch_project_file, check_scheduled_tasks, verify_project_run): Full closed-loop local project OS! Locate apps/projects dynamically across the user's home, Desktop, projects, dev, code, workspace, .gemini/antigravity/scratch, and .lnk/.url shortcuts; search code & data timestamps; inspect Windows Task Scheduler jobs & running processes (with guarded re-enable/run); read line-numbered files; propose Shadow-Audited Before/After patches with .ricky_backups/ backups; and run verify_project_run to verify execution, confirm STALE→FRESH timestamps, and auto-rollback on failure.
16. display_artifact: Render custom Markdown documents, data charts (bar/line/pie), or images in the Artifact Panel.`;

export const RICKY_TOOLS: FunctionDeclaration[] = [
  {
    name: 'show_menu',
    description:
      'Display the interactive Capability Menu in the Artifact Panel listing all of Ricky’s built-in tools, moods, themes, Mini-HUD, Computer Use, web search, Mermaid diagrams, Image Studio, and notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'set_mood',
    description: 'Change Ricky’s animated face expression/mood.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mood: {
          type: Type.STRING,
          description: 'Target facial mood.',
          enum: [...VALID_MOODS],
        },
      },
      required: ['mood'],
    },
  },
  {
    name: 'set_theme',
    description: 'Change Ricky’s subtle dark UI background tint and luminous accent color.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        theme: {
          type: Type.STRING,
          description: 'Target theme tint.',
          enum: [...VALID_THEMES],
        },
      },
      required: ['theme'],
    },
  },
  {
    name: 'toggle_mini_mode',
    description:
      'Switch between the floating Always-on-Top Mini-HUD widget (320x140 bottom-right) and the full 50/50 split layout. Pass enabled=true to shrink to Mini-HUD, enabled=false to expand back to full window.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        enabled: {
          type: Type.BOOLEAN,
          description:
            'True to shrink to Mini-HUD, false to expand to full 50/50 split. Omit to toggle.',
        },
      },
    },
  },
  {
    name: 'take_screenshot',
    description:
      'Capture the user’s primary Windows 11 screen so Ricky can see what is on screen (e.g., explain a terminal error, read a webpage, inspect an app) and display a preview in the Artifact Panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: {
          type: Type.STRING,
          description:
            'What the user wants to know about the screen (e.g., "explain the error in my terminal").',
        },
        language: {
          type: Type.STRING,
          description: 'Optional user language for the visual explanation.',
        },
      },
    },
  },
  {
    name: 'open_app',
    description:
      'Launch a Windows 11 application (chrome, msedge, notepad, calc, explorer, powershell, wt, code, settings), open an https:// URL, or wildcard-match and open a file/folder across Desktop, OneDrive\\Desktop, and PUBLIC\\Desktop via shell.openPath. Requires Computer Use Mode to be enabled.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: {
          type: Type.STRING,
          description:
            'App name (e.g. "chrome", "notepad"), https:// URL, full path, or Desktop file/wildcard pattern (e.g. "report", "*invoice*.pdf").',
        },
        args: {
          type: Type.STRING,
          description: 'Optional launch arguments for applications.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'run_powershell',
    description:
      'Execute a safe local Windows PowerShell command/script and show stdout/stderr in the Artifact Panel. Sensitive commands (Remove-Item, rm, del, Stop-Process, reg, Set-Content) pause for user confirmation; destructive commands are blocked. Requires Computer Use Mode to be enabled.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description: 'The PowerShell command or script to execute.',
        },
        timeoutMs: {
          type: Type.NUMBER,
          description: 'Optional timeout in milliseconds (1000-30000, default 15000).',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'confirm_pending_action',
    description:
      'Confirm or cancel a paused sensitive command awaiting guardrail approval when the user says "confirm"/"تأكيد" or "cancel"/"إلغاء".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        decision: {
          type: Type.STRING,
          description: 'Whether to confirm or cancel the pending sensitive command.',
          enum: ['confirm', 'cancel'],
        },
      },
      required: ['decision'],
    },
  },
  {
    name: 'type_text',
    description:
      'Type text (supports Arabic, English, Unicode, and punctuation) into the currently focused Windows 11 window, optionally pressing Enter afterward. Requires Computer Use Mode to be enabled.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          description: 'Exact text to type into the active window.',
        },
        pressEnter: {
          type: Type.BOOLEAN,
          description: 'Set true to press Enter right after typing the text.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'save_note',
    description: 'Save a local Markdown note inside the project /notes folder and open it in the Artifact Panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Short descriptive title for the note (in the user’s language).',
        },
        content: {
          type: Type.STRING,
          description: 'Markdown body content of the note.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'list_notes',
    description: 'List all local Markdown notes saved in the /notes folder and show them in the Artifact Panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'read_note',
    description: 'Read and display a specific local Markdown note from the /notes folder in the Artifact Panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Filename (e.g. "meeting-notes.md") or title of the note to open.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_search',
    description:
      'Perform a free live web search using Gemini Google Search Grounding and render clean synthesized Markdown prose (never raw tables) with clickable source links in the Artifact Panel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'The search query in the user’s language or optimal search phrasing.',
        },
        language: {
          type: Type.STRING,
          description:
            'The user’s language/dialect for the synthesized answer (e.g. "Arabic", "English", "French").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'render_mermaid',
    description:
      'Render or iteratively update a Mermaid diagram (flowchart, sequence diagram, state diagram, etc.) in the Artifact Panel. Always double-quote node labels containing parentheses, brackets, or Arabic/Unicode text.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Short diagram title in the user’s language.',
        },
        code: {
          type: Type.STRING,
          description:
            'Valid Mermaid syntax (e.g., flowchart TD\\n  A["Start"] --> B["Next Step"]). Wrap all node labels in double quotes.',
        },
        description: {
          type: Type.STRING,
          description: 'Optional brief one-line description below the diagram.',
        },
      },
      required: ['title', 'code'],
    },
  },
  {
    name: 'generate_image',
    description:
      'Generate a new image or thumbnail in the Image Studio and insert it at Position #1 (top-left) of the 3-column numbered grid.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prompt: {
          type: Type.STRING,
          description: 'Detailed visual description of the image or thumbnail to generate.',
        },
        useReferencePhoto: {
          type: Type.BOOLEAN,
          description:
            'Set true when the user asks to include themselves, their face, or their uploaded reference photo (/assets/reference.png) in a personalized thumbnail or image.',
        },
        aspectRatio: {
          type: Type.STRING,
          description: 'Optional aspect ratio: "1:1", "16:9", or "9:16". Defaults to "16:9" for thumbnails or "1:1".',
          enum: ['1:1', '16:9', '9:16'],
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'edit_image',
    description:
      'Edit an existing Image Studio photo by its persistent ID (#1, #2, #3...) and save the edited result as a new image at Position #1 (top-left).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        imageId: {
          type: Type.NUMBER,
          description: 'The persistent numeric ID of the image to edit (e.g. 2 for photo #2).',
        },
        instruction: {
          type: Type.STRING,
          description: 'Clear edit instruction (e.g., "add blue sunglasses", "change the background to a misty forest").',
        },
        useReferencePhoto: {
          type: Type.BOOLEAN,
          description: 'Optional: also include /assets/reference.png if asked to blend the user’s face.',
        },
      },
      required: ['imageId', 'instruction'],
    },
  },
  {
    name: 'open_image',
    description:
      'Open an existing Image Studio photo (#1, #2, #3...) in full-screen view inside the Artifact Panel, or close full-screen view.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        imageId: {
          type: Type.NUMBER,
          description: 'The persistent numeric ID of the photo to open (e.g. 2 for "photo #2").',
        },
        fullScreen: {
          type: Type.BOOLEAN,
          description: 'True to open full-screen (default true), false to return to the 3-column grid.',
        },
      },
      required: ['imageId'],
    },
  },
  {
    name: 'remember_fact',
    description:
      'Persist a durable fact, user preference, or personal detail into Ricky’s local SQLite database (/data/ricky_memory.db) so Ricky remembers it across sessions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        key: {
          type: Type.STRING,
          description: 'Short unique label for the fact (e.g. "user_name", "favorite_editor", "current_project").',
        },
        value: {
          type: Type.STRING,
          description: 'The fact value to remember (in the user’s language).',
        },
        category: {
          type: Type.STRING,
          description: 'Optional category (e.g. "profile", "preference", "project", "general").',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'recall_facts',
    description:
      'Search or list remembered facts stored in Ricky’s persistent SQLite memory (/data/ricky_memory.db).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional search keyword to filter facts. Omit to list all remembered facts.',
        },
      },
    },
  },
  {
    name: 'locate_project',
    description:
      'Project Doctor: Dynamically scan the user’s home directory, Desktop, projects, dev, code, workspace, .gemini/antigravity/scratch, and .lnk/.url shortcuts to match an Arabic or English app/project name to its local folder, files, timestamps, and git status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            'Arabic or English project/app name or keywords (e.g. "ricky", "dashboard", "تطبيق المصاريف").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_project_file',
    description:
      'Project Doctor: Read a local project file with line numbers and last-modified timestamp (secrets in .env files are automatically masked). Accepts an absolute path or a path relative to the last located project.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Full file path or path relative to the located project folder.',
        },
        startLine: {
          type: Type.NUMBER,
          description: 'Optional 1-based start line (default 1).',
        },
        endLine: {
          type: Type.NUMBER,
          description: 'Optional 1-based end line (default startLine + 199).',
        },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'search_project',
    description:
      'Project Doctor: Search code/text across a local project AND audit data/log/JSON/DB file timestamps and embedded dates to diagnose stale data or runtime errors.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectPath: {
          type: Type.STRING,
          description:
            'Full path to the project folder, a project name to auto-locate, or omit to use the last located project.',
        },
        query: {
          type: Type.STRING,
          description:
            'Optional code/text keyword to search across source and data files (e.g. "fetch", "ERROR", "API_URL").',
        },
        checkTimestamps: {
          type: Type.BOOLEAN,
          description:
            'Audit data/config/log file timestamps and embedded ISO dates to spot stale data (default true).',
        },
        maxResults: {
          type: Type.NUMBER,
          description: 'Maximum number of code search hits (default 30).',
        },
      },
    },
  },
  {
    name: 'patch_project_file',
    description:
      'Project Doctor: Propose a safe line-range edit, targeted text replacement, append, or full-file update to a local project file. Prefer passing start_line & end_line (1-indexed, from read_project_file) + replacement to avoid target mismatch errors. Renders a Shadow-Audited Before/After diff in the Artifact Panel and pauses for explicit user Confirm/Cancel (click or voice/text "confirm"/"تأكيد" or "cancel"/"إلغاء") before creating a backup in .ricky_backups/ and writing to disk.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Full path or path relative to the located project folder.',
        },
        start_line: {
          type: Type.INTEGER,
          description:
            'Preferred: 1-indexed first line number to replace (inclusive, from read_project_file). When start_line and end_line are provided, target/old_text is not required.',
        },
        end_line: {
          type: Type.INTEGER,
          description:
            'Preferred: 1-indexed last line number to replace (inclusive, from read_project_file).',
        },
        operation: {
          type: Type.STRING,
          description:
            'Patch mode: "replace" (default), "append" (appends replacement to end of file), or "overwrite" (full-file replacement).',
          enum: ['replace', 'append', 'overwrite'],
        },
        target: {
          type: Type.STRING,
          description:
            'Optional fallback: exact existing text block in the file to replace (not needed when start_line & end_line are given, or for "append"/"overwrite").',
        },
        replacement: {
          type: Type.STRING,
          description: 'Replacement, appended, or full-file text.',
        },
        replaceAll: {
          type: Type.BOOLEAN,
          description: 'Replace all occurrences instead of only the first match (default false).',
        },
        summary: {
          type: Type.STRING,
          description: 'Short human-readable explanation of what this patch fixes.',
        },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'check_scheduled_tasks',
    description:
      'Project Doctor: Query Windows Task Scheduler (Get-ScheduledTask) and running processes matching a project path/name to detect disabled or failing scheduled sync jobs, or request guarded confirmation to re-enable/run a scheduled task.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectPath: {
          type: Type.STRING,
          description: 'Optional project folder path or project name (defaults to last located project).',
        },
        query: {
          type: Type.STRING,
          description: 'Optional keyword to match Task Scheduler task names, commands, or running processes.',
        },
        action: {
          type: Type.STRING,
          description:
            'Default "inspect" runs immediately (read-only). "enable", "run", or "enable_and_run" pauses for user Confirm/Cancel guardrail approval before modifying/starting the task.',
          enum: ['inspect', 'enable', 'run', 'enable_and_run'],
        },
        taskName: {
          type: Type.STRING,
          description: 'Exact Windows Scheduled Task name (required when action is enable, run, or enable_and_run).',
        },
        taskPath: {
          type: Type.STRING,
          description: 'Optional Task Scheduler folder path (default "\\").',
        },
      },
    },
  },
  {
    name: 'verify_project_run',
    description:
      'Project Doctor (Closed-Loop Self-Healing): Run the project’s entry/sync/build script, re-audit data file timestamps (STALE → FRESH), and automatically roll back the last patch from .ricky_backups/ if execution fails.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectPath: {
          type: Type.STRING,
          description:
            'Optional project folder path or project name (defaults to the last patched or located project).',
        },
        command: {
          type: Type.STRING,
          description:
            'Optional entry script/command to run (e.g. "python sync.py", "npm run build"). Omit to auto-detect.',
        },
        timeoutMs: {
          type: Type.NUMBER,
          description: 'Optional execution timeout in milliseconds (2000-45000, default 25000).',
        },
        autoRollbackOnFailure: {
          type: Type.BOOLEAN,
          description:
            'Automatically restore the last patched file from .ricky_backups/ if the run exits non-zero (default true).',
        },
      },
    },
  },
  {
    name: 'display_artifact',
    description:
      'Render a rich artifact in the right-side Artifact Panel: formatted Markdown document, a chart (bar/line/pie), or an image.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        kind: {
          type: Type.STRING,
          description: 'Type of artifact to display.',
          enum: ['markdown', 'chart', 'image'],
        },
        title: {
          type: Type.STRING,
          description: 'Title shown at the top of the Artifact Panel.',
        },
        markdown: {
          type: Type.STRING,
          description: 'Markdown body (required when kind is "markdown").',
        },
        subtitle: {
          type: Type.STRING,
          description: 'Optional short subtitle for markdown artifacts.',
        },
        chartType: {
          type: Type.STRING,
          description: 'Chart visualization type (for kind="chart").',
          enum: ['bar', 'line', 'pie'],
        },
        data: {
          type: Type.ARRAY,
          description: 'Data points for chart artifacts.',
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.NUMBER },
              color: { type: Type.STRING },
            },
            required: ['label', 'value'],
          },
        },
        unit: {
          type: Type.STRING,
          description: 'Optional unit suffix for chart values (e.g. "%", "ms", "$").',
        },
        summary: {
          type: Type.STRING,
          description: 'Optional short summary beneath a chart.',
        },
        imageUrl: {
          type: Type.STRING,
          description: 'Image URL or data URL (for kind="image").',
        },
        caption: {
          type: Type.STRING,
          description: 'Optional caption for image artifacts.',
        },
      },
      required: ['kind', 'title'],
    },
  },
];

export interface LiveServiceCallbacks {
  onConnectionChange: (
    state: 'disconnected' | 'connecting' | 'connected' | 'error',
    model: string,
    statusMessage: string,
    error?: string,
  ) => void;
  onAudioChunk: (base64Pcm24k: string) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  onMoodChanged: (mood: Mood) => void;
  onThemeChanged: (theme: ThemeName) => void;
  onArtifact: (artifact: ArtifactItem) => void;
  onNotesChanged: () => Promise<void>;
  onStudioChanged: () => Promise<void>;
  onFactsChanged: () => Promise<void>;
  onTranscript: (entry: TranscriptEntry) => void;
  onToast: (message: string, tone?: 'info' | 'warn' | 'success') => void;
  isComputerUseEnabled: () => boolean;
  setMiniMode: (enabled?: boolean) => boolean;
  blurWindowForTyping: () => void;
}

function dimensionsForAspect(aspect?: string): { width: number; height: number } {
  if (aspect === '16:9') return { width: 1280, height: 720 };
  if (aspect === '9:16') return { width: 720, height: 1280 };
  return { width: 1024, height: 1024 };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PROJECT_DOCTOR_TOOL_NAMES = [
  'locate_project',
  'search_project',
  'read_project_file',
  'patch_project_file',
  'check_scheduled_tasks',
  'verify_project_run',
] as const;

const PROJECT_DOCTOR_TOOL_SET = new Set<string>(PROJECT_DOCTOR_TOOL_NAMES);

function normalizePatchToolArgs(rawArgs: Record<string, unknown>): Record<string, unknown> {
  const pickStr = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const val = rawArgs[k];
      if (typeof val === 'string') return val;
    }
    return undefined;
  };
  const pickInt = (...keys: string[]): number | undefined => {
    for (const k of keys) {
      const val = rawArgs[k];
      if (typeof val === 'number' && Number.isFinite(val)) return Math.floor(val);
      if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
        return Number.parseInt(val.trim(), 10);
      }
    }
    return undefined;
  };

  const filePath = pickStr('filePath', 'file_path', 'path', 'file', 'filename')?.trim() ?? '';
  const startLine = pickInt('start_line', 'startLine', 'from_line', 'line_start');
  const endLine = pickInt('end_line', 'endLine', 'to_line', 'line_end');
  const rawOp = pickStr('operation', 'op', 'mode', 'action')?.trim().toLowerCase();
  const target = pickStr('target', 'old_text', 'oldText', 'search', 'find', 'before');
  const replacement = pickStr(
    'replacement',
    'new_text',
    'newText',
    'append_text',
    'appendText',
    'text',
    'value',
    'after',
  );
  const content = pickStr('content', 'full_content', 'fullContent');
  const summary = pickStr('summary', 'reason', 'description', 'message')?.trim();
  const replaceAll = Boolean(rawArgs.replaceAll ?? rawArgs.replace_all);

  let operation: 'replace' | 'append' | 'overwrite' | 'full_file' | undefined;
  if (rawOp === 'append' || rawOp === 'add') {
    operation = 'append';
  } else if (rawOp === 'overwrite' || rawOp === 'full_file' || rawOp === 'full' || rawOp === 'write') {
    operation = 'overwrite';
  } else if (rawOp === 'replace' || rawOp === 'edit' || rawOp === 'patch') {
    operation = 'replace';
  }

  return {
    filePath,
    ...(startLine !== undefined ? { startLine } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(operation ? { operation } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(replacement !== undefined ? { replacement } : {}),
    ...(content !== undefined ? { content } : {}),
    replaceAll,
    ...(summary ? { summary } : {}),
  };
}

interface InterceptedInlineToolCall {
  toolName: string;
  args: Record<string, unknown>;
  rawSegment: string;
}

/**
 * Detect and parse raw JSON tool blocks emitted inside text/offline assistant responses
 * (including fenced blocks or unfenced objects with a missing trailing `}` or quote).
 */
function extractInlineProjectDoctorToolCalls(text: string): InterceptedInlineToolCall[] {
  if (!text || !text.includes('{')) return [];

  const found: InterceptedInlineToolCall[] = [];
  const seenKeys = new Set<string>();

  const registerCandidate = (rawSegment: string) => {
    const parsed = parsePossiblyTruncatedJson(rawSegment);
    if (!parsed) return;

    const fnObj =
      parsed.function && typeof parsed.function === 'object' && !Array.isArray(parsed.function)
        ? (parsed.function as Record<string, unknown>)
        : null;

    const rawName =
      (typeof parsed.tool === 'string' && parsed.tool) ||
      (typeof parsed.name === 'string' && parsed.name) ||
      (typeof parsed.tool_name === 'string' && parsed.tool_name) ||
      (typeof parsed.function === 'string' && parsed.function) ||
      (fnObj && typeof fnObj.name === 'string' ? fnObj.name : '') ||
      '';

    const toolName = rawName.trim();
    if (!PROJECT_DOCTOR_TOOL_SET.has(toolName)) return;

    let argsCandidate: unknown =
      parsed.args ??
      parsed.arguments ??
      parsed.parameters ??
      parsed.params ??
      parsed.input ??
      (fnObj ? fnObj.arguments ?? fnObj.parameters : undefined);

    if (typeof argsCandidate === 'string') {
      argsCandidate = parsePossiblyTruncatedJson(argsCandidate) ?? undefined;
    }

    let args: Record<string, unknown>;
    if (argsCandidate && typeof argsCandidate === 'object' && !Array.isArray(argsCandidate)) {
      args = argsCandidate as Record<string, unknown>;
    } else {
      // Flat JSON payload: {"tool": "patch_project_file", "filePath": "...", "operation": "append", ...}
      const flat: Record<string, unknown> = { ...parsed };
      delete flat.tool;
      delete flat.name;
      delete flat.tool_name;
      delete flat.function;
      args = flat;
    }

    const dedupeKey = `${toolName}:${JSON.stringify(args)}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    found.push({ toolName, args, rawSegment });
  };

  // 1. Scan fenced code blocks first (also handles unclosed trailing code fence at EOF)
  const fenceRegex = /```(?:json|javascript|js|ts)?\s*([\s\S]*?)(?:```|$)/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(text)) !== null) {
    const inner = fenceMatch[1]?.trim() ?? '';
    if (inner.includes('{') && /"(?:tool|name|tool_name|function)"\s*:/.test(inner)) {
      registerCandidate(fenceMatch[0]);
    }
  }

  // 2. Scan unfenced raw JSON objects starting at {"tool": ...} / {"name": ...} (even if trailing `}` is missing)
  const startRegex = /\{\s*"(?:tool|name|tool_name|function)"\s*:/g;
  let startMatch: RegExpExecArray | null;
  while ((startMatch = startRegex.exec(text)) !== null) {
    const startIdx = startMatch.index;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = text.length;

    for (let i = startIdx; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
    }

    const segment = text.slice(startIdx, endIdx);
    registerCandidate(segment);
    startRegex.lastIndex = Math.max(startRegex.lastIndex, endIdx);
  }

  return found;
}

function isProjectInspectionPrompt(text: string): boolean {
  const lower = text.toLowerCase();
  // Explicit local Windows path or key project subfolders immediately qualify for Project Doctor
  if (/[a-zA-Z]:[\\/]/.test(text) || /(?:^|[\s`'"])(?:\.github[\\/]workflows|backend[\\/])/i.test(text)) {
    return true;
  }
  // Arabic project/app inspection, debugging, stale data, scheduled tasks, verification, or fixing intent
  if (
    /(?:مشروع|تطبيق|برنامج|مجلد|كود|سورس|ملف(?:ات)?|بيانات(?:ه)?\s*(?:قديم|متوقف|لا تتحدث|مش محدث)|صلح|إصلاح|اصلاح|فحص|افحص|ادخل\s*(?:على|علي)|شوف\s*(?:ليه|ليش|مشروع|تطبيق|ملف|كود|المهام)|دكتور\s*المشاريع|تواريخ\s*(?:الملفات|البيانات)|خطأ\s*في\s*(?:التطبيق|المشروع|الكود)|مهمة\s*مجدولة|المهام\s*المجدولة|جدولة|تاسك|تحقق\s*من|جرب\s*تشغيل|اختبر\s*(?:المشروع|التطبيق))/.test(
      text,
    )
  ) {
    return true;
  }
  // English project/app inspection, stale data, task scheduler, verification, or patching intent
  if (
    /\b(locate[_\s-]*project|project\s*doctor|inspect|diagnose|debug|codebase|source\s*code|stale\s*data|outdated\s*data|timestamps?|patch[_\s-]*project|read[_\s-]*project|search[_\s-]*project|scheduled\s*tasks?|task\s*scheduler|cron|verify[_\s-]*project|self[_\s-]*heal|rollback|fix\s+(?:the\s+|my\s+)?(?:app|project|bug|error|code|file)|check\s+(?:the\s+|my\s+)?(?:app|project|repo|folder|code|files?|tasks?)|enter\s+(?:the\s+|my\s+)?(?:app|project))\b/i.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

function extractProjectQuery(text: string): string {
  // Preserve explicit Windows or POSIX directory paths verbatim before stripping filler words
  const winPath = text.match(/[a-zA-Z]:[\\/][^\r\n"'`<>|?*,;]+/);
  if (winPath?.[0]) {
    return winPath[0].trim().replace(/[.)\]]+$/, '');
  }

  // Strip common Arabic/English instruction filler words to isolate the app/project name
  const cleaned = text
    .replace(
      /(?:من فضلك|لو سمحت|عايزك|ممكن|ادخل على|ادخل علي|افحص|فحص|شوف ليه|شوف لي|شوف|ابحث عن|دور على|صلح|اصلاح|إصلاح|ليه|ليش|تطبيق|برنامج|مشروع|المشروع|التطبيق|بياناته|البيانات|قديمة|مش بتتحدث|لا تتحدث|فيه خطأ|في الكود|وشوف|واعدل|عدل)/g,
      ' ',
    )
    .replace(
      /\b(please|can you|could you|inspect|check|locate|find|enter|open|diagnose|debug|fix|patch|audit|why|is|my|the|app|project|folder|code|files?|data|stale|outdated|broken|timestamps?|and|for|me)\b/gi,
      ' ',
    )
    .replace(/[؟?!.,:"'«»()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned.length >= 2 ? cleaned : text.trim();
}

function detectUserLanguageLock(text: string): {
  lang: 'arabic' | 'french' | 'english' | 'other';
  directive: string;
} {
  const hasArabicScript = /[\u0600-\u06FF]/.test(text);
  const hasPersianUrduOnly = /[پچژگٹڈڑںےہ]/.test(text);
  if (hasArabicScript && !hasPersianUrduOnly) {
    return {
      lang: 'arabic',
      directive:
        '[STRICT LANGUAGE LOCK: The user wrote in Arabic (العربية). Reply strictly in clear, natural Arabic ONLY. NEVER output Persian/Farsi words/letters (پ چ ژ گ ک ی ہ ے است شما می‌توانم), Urdu words (آپ ہے), OR stray French words (voilà, merci, très, problème, fichier, dossier, données, erreur, parfait, d\'accord, alors, donc, avec, pour).]',
    };
  }
  if (
    /[àâçéèêëîïôùûüÿœæ]/i.test(text) ||
    /\b(bonjour|merci|affiche|comment|pourquoi|avec|dans|pour)\b/i.test(text)
  ) {
    return {
      lang: 'french',
      directive: '[STRICT LANGUAGE LOCK: The user wrote in French. Reply strictly in clear French.]',
    };
  }
  if (/[a-zA-Z]/.test(text)) {
    return {
      lang: 'english',
      directive: '[STRICT LANGUAGE LOCK: The user wrote in English. Reply strictly in clear English.]',
    };
  }
  return { lang: 'other', directive: '' };
}

function hasForeignDriftInArabic(text: string): boolean {
  // Ignore fenced code blocks and inline code spans (file paths, symbols, package names)
  const proseOnly = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ');

  // Persian/Farsi or Urdu exclusive characters or signature words
  if (/[پچژگٹڈڑںےہ]/.test(proseOnly)) return true;
  if (
    /(?:^|\s)(?:است|شما|می‌|میتوانم|هست|بله|خوب|آپ|ہے|ہیں|نہیں|کرنا)(?:\s|[.,!?؟]|$)/.test(
      proseOnly,
    )
  ) {
    return true;
  }

  // Stray French accented characters or French prose words inside Arabic replies
  if (/[àâçéèêëîïôùûüÿœæ]/i.test(proseOnly)) return true;
  if (
    /\b(voila|bonjour|bonsoir|merci|salut|tres|c'est|d'accord|parfait|alors|donc|mais|avec|pour|dans|chez|probleme|fichier|dossier|donnees|erreur|systeme|verifier|mettre|ajour|oui|non)\b/i.test(
      proseOnly,
    )
  ) {
    return true;
  }

  return false;
}

export class GeminiLiveService {
  private readonly keyManager: KeyManager;
  private readonly projectRoot: string;
  private readonly notesStore: NotesStore;
  private readonly imageStore: ImageStore;
  private readonly memoryStore: MemoryStore;
  private readonly guardrailManager: GuardrailManager;
  private readonly projectDoctor: ProjectDoctor;
  private readonly settingsManager: SettingsManager;
  private readonly shadowAuditor: ShadowAuditor;
  private readonly callbacks: LiveServiceCallbacks;
  private session: Session | null = null;
  private activeModel: string = process.env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_LIVE_MODELS[0];
  private textHistory: Content[] = [];
  private currentInputTranscript = '';
  private currentOutputTranscript = '';
  private activeInputId: string | null = null;
  private activeOutputId: string | null = null;
  private manualDisconnect = false;
  private lastMermaid: { title: string; code: string; description?: string } | null = null;
  private detectedOllama: { baseUrl: string; model: string; models: string[] } | null = null;

  constructor(
    keyManager: KeyManager,
    projectRoot: string,
    notesStore: NotesStore,
    imageStore: ImageStore,
    memoryStore: MemoryStore,
    guardrailManager: GuardrailManager,
    projectDoctor: ProjectDoctor,
    settingsManager: SettingsManager,
    shadowAuditor: ShadowAuditor,
    callbacks: LiveServiceCallbacks,
  ) {
    this.keyManager = keyManager;
    this.projectRoot = projectRoot;
    this.notesStore = notesStore;
    this.imageStore = imageStore;
    this.memoryStore = memoryStore;
    this.guardrailManager = guardrailManager;
    this.projectDoctor = projectDoctor;
    this.settingsManager = settingsManager;
    this.shadowAuditor = shadowAuditor;
    this.callbacks = callbacks;
  }

  private pickBestOllamaModel(models: string[], configuredModel?: string): string {
    const clean = models.filter(Boolean);
    if (clean.length === 0) return configuredModel || 'qwen2.5-coder:3b';

    // Respect user's configured model if it is actually installed locally
    if (configuredModel && clean.some((m) => m.toLowerCase() === configuredModel.toLowerCase())) {
      return clean.find((m) => m.toLowerCase() === configuredModel.toLowerCase())!;
    }

    // Filter out embedding-only models
    const chatModels = clean.filter(
      (m) => !/(?:embed|minilm|bge-|e5-|nomic-embed|mxbai-embed)/i.test(m),
    );
    const pool = chatModels.length > 0 ? chatModels : clean;

    const preferredPrefixes = [
      'qwen2.5-coder',
      'qwen3',
      'qwen2.5',
      'deepseek-coder',
      'deepseek-r1',
      'llama3.3',
      'llama3.2',
      'llama3.1',
      'gemma3',
      'gemma2',
      'codellama',
      'mistral',
      'phi4',
      'phi3',
    ];

    for (const prefix of preferredPrefixes) {
      const hit = pool.find((m) => m.toLowerCase().startsWith(prefix));
      if (hit) return hit;
    }

    return pool[0];
  }

  /**
   * Zero-Friction Local First Run: probe http://127.0.0.1:11434/api/tags on startup;
   * if Ollama is running and no cloud key is configured, seamlessly select the best installed model.
   */
  public async autoDetectLocalOllamaOnStartup(): Promise<{
    detected: boolean;
    baseUrl: string;
    model?: string;
    models: string[];
  }> {
    const configured = this.settingsManager.getOllamaConfig();
    const candidateUrls = Array.from(
      new Set(['http://127.0.0.1:11434', configured.baseUrl]),
    );

    for (const baseUrl of candidateUrls) {
      const probe = await probeOllama(baseUrl);
      if (probe.ok && probe.models.length > 0) {
        const bestModel = this.pickBestOllamaModel(probe.models, configured.model);
        this.detectedOllama = { baseUrl, model: bestModel, models: probe.models };

        if (!this.keyManager.hasGeminiKey() && !this.keyManager.hasOpenRouterKey()) {
          process.env.OLLAMA_BASE_URL = baseUrl;
          process.env.OLLAMA_MODEL = bestModel;
          this.callbacks.onToast(`Local Ollama ready (${bestModel}) — zero-key mode active`, 'success');
        }

        return { detected: true, baseUrl, model: bestModel, models: probe.models };
      }
    }

    return { detected: false, baseUrl: 'http://127.0.0.1:11434', models: [] };
  }

  public getDetectedOllama(): { baseUrl: string; model: string; models: string[] } | null {
    return this.detectedOllama;
  }

  public hasApiKey(): boolean {
    return this.keyManager.hasGeminiKey();
  }

  public getActiveModel(): string {
    return this.activeModel;
  }

  public isConnected(): boolean {
    return this.session !== null;
  }

  public async connect(): Promise<{ ok: boolean; error?: string; model?: string }> {
    if (!this.keyManager.hasGeminiKey()) {
      const msg = 'Missing GEMINI_API_KEY in .env file.';
      this.callbacks.onConnectionChange('error', this.activeModel, msg, msg);
      return { ok: false, error: msg };
    }

    if (this.session) {
      return { ok: true, model: this.activeModel };
    }

    this.manualDisconnect = false;
    const preferred = process.env.GEMINI_LIVE_MODEL?.trim();
    const candidates = Array.from(
      new Set([...(preferred ? [preferred] : []), ...DEFAULT_LIVE_MODELS]),
    );

    let lastError = 'Unable to connect to Gemini Live API.';
    const memoryBlock = await this.memoryStore.formatFactsForSystemPrompt();
    const liveSystemInstruction = `${SYSTEM_INSTRUCTION}${memoryBlock}`;
    const attemptedKeyIndices = new Set<number>();
    const totalKeys = this.keyManager.getGeminiKeyCount();

    while (attemptedKeyIndices.size < totalKeys) {
      const nextKey = this.keyManager.getNextHealthyGeminiKey();
      if (!nextKey || attemptedKeyIndices.has(nextKey.entry.index)) {
        break;
      }
      attemptedKeyIndices.add(nextKey.entry.index);
      const { client, entry } = nextKey;
      let keyRateLimited = false;

      for (const model of candidates) {
        this.activeModel = model;
        this.callbacks.onConnectionChange(
          'connecting',
          model,
          `Connecting (${entry.label})...`,
        );

        try {
          const session = await client.live.connect({
            model,
            config: {
              // Native multilingual audio: intentionally NO hardcoded languageCode/en-US restriction
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: 'Fenrir',
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: liveSystemInstruction,
              tools: [{ functionDeclarations: RICKY_TOOLS }],
            },
            callbacks: {
              onopen: () => {
                // Opens before setupComplete resolves
              },
              onmessage: (message: LiveServerMessage) => {
                void this.handleServerMessage(message);
              },
              onerror: (err) => {
                const reason = err?.message || 'WebSocket error';
                console.error('[GeminiLive] error:', reason);
                if (isRateLimitError(reason)) {
                  this.keyManager.markRateLimited(entry.index);
                }
                this.callbacks.onConnectionChange(
                  'error',
                  this.activeModel,
                  'Connection error',
                  reason,
                );
              },
              onclose: (event) => {
                console.log('[GeminiLive] closed:', event?.code, event?.reason);
                this.session = null;
                if (event?.reason && isRateLimitError(event.reason)) {
                  this.keyManager.markRateLimited(entry.index);
                }
                if (this.manualDisconnect) {
                  this.callbacks.onConnectionChange('disconnected', this.activeModel, 'Offline');
                } else {
                  const detail = event?.reason
                    ? `Disconnected: ${event.reason}`
                    : 'Voice session closed';
                  this.callbacks.onConnectionChange('disconnected', this.activeModel, detail);
                }
              },
            },
          });

          this.session = session;
          this.callbacks.onConnectionChange('connected', model, 'Listening');
          return { ok: true, model };
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          console.warn(`[GeminiLive] Failed (${entry.label} / ${model}):`, lastError);
          if (isRateLimitError(err)) {
            this.keyManager.markRateLimited(entry.index);
            keyRateLimited = true;
            break;
          }
        }
      }

      if (!keyRateLimited) {
        // Non-429 failure across all live models for this key; still try remaining keys if any
        continue;
      }
    }

    if (attemptedKeyIndices.size === 0) {
      const waitSec = this.keyManager.getSoonestCooldownRemainingSeconds();
      lastError = `All Gemini API keys are in 60s quota cooldown (${waitSec}s remaining).`;
    }

    this.callbacks.onConnectionChange('error', this.activeModel, 'Connection failed', lastError);
    return { ok: false, error: lastError };
  }

  public async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    const current = this.session;
    this.session = null;
    if (current) {
      try {
        current.close();
      } catch {
        // Ignore close errors
      }
    }
    this.currentInputTranscript = '';
    this.currentOutputTranscript = '';
    this.activeInputId = null;
    this.activeOutputId = null;
    this.callbacks.onConnectionChange('disconnected', this.activeModel, 'Offline');
  }

  public sendAudioChunk(base64Pcm16k: string): void {
    if (!this.session) return;
    try {
      this.session.sendRealtimeInput({
        audio: {
          data: base64Pcm16k,
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    } catch (err) {
      console.error('[GeminiLive] Failed to send audio chunk:', err);
    }
  }

  public sendScreenFrame(base64Jpeg: string): void {
    if (!this.session) return;
    try {
      this.session.sendRealtimeInput({
        video: {
          data: base64Jpeg,
          mimeType: 'image/jpeg',
        },
      });
    } catch (err) {
      console.error('[GeminiLive] Failed to send screen frame:', err);
    }
  }

  private async generateWithFlashFallback(
    buildRequest: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  ) {
    return this.keyManager.runWithRotation(async (client) => {
      let lastErr: unknown = new Error('No Gemini Flash model available.');
      for (const model of TEXT_AND_SEARCH_MODELS) {
        try {
          return await client.models.generateContent(buildRequest(model));
        } catch (err) {
          lastErr = err;
          if (isRateLimitError(err)) {
            // Bubble 429 up to KeyManager so it marks this key in 60s cooldown & rotates immediately
            throw err;
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('503')) {
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    });
  }

  private async executeProjectDoctorTool(
    toolName: string,
    rawArgs: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const normalizedArgs =
      toolName === 'patch_project_file' ? normalizePatchToolArgs(rawArgs) : rawArgs;
    return this.executeToolCall({
      name: toolName,
      args: normalizedArgs,
    });
  }

  private async interceptInlineDoctorTools(
    reply: string,
    lang: 'arabic' | 'french' | 'english' | 'other',
  ): Promise<{
    intercepted: boolean;
    renderedDiff: boolean;
    cleanedReply: string;
  }> {
    const calls = extractInlineProjectDoctorToolCalls(reply);
    if (calls.length === 0) {
      return { intercepted: false, renderedDiff: false, cleanedReply: reply };
    }

    let cleanedReply = reply;
    let renderedDiff = false;
    const statusNotes: string[] = [];

    for (const call of calls) {
      cleanedReply = cleanedReply.replace(call.rawSegment, '').trim();
      const result = await this.executeProjectDoctorTool(call.toolName, call.args);

      if (call.toolName === 'patch_project_file') {
        if (result.pendingConfirmation) {
          renderedDiff = true;
          const filePath = String(result.filePath ?? '');
          const shortName = filePath.split(/[\\/]/).pop() || filePath;
          const shadow = result.shadowAudit as
            | { status?: string; auditor?: string; summary?: string }
            | undefined;
          const auditBadge = shadow?.auditor ? ` (${shadow.auditor})` : '';

          if (lang === 'arabic') {
            statusNotes.push(
              `تم تجهيز التعديل المقترح لملف \`${shortName}\` وفحصه عبر المدقق المزدوج${auditBadge} — لم يُكتب على القرص بعد. راجع مقارنة قبل/بعد في اللوحة الجانبية ثم اضغط «تأكيد» (أو اكتب/قل «تأكيد») لتطبيق التعديل وحفظ نسخة احتياطية في \`.ricky_backups/\`، أو «إلغاء».`,
            );
          } else if (lang === 'french') {
            statusNotes.push(
              `Le correctif proposé pour \`${shortName}\` est prêt et vérifié${auditBadge} — il n'est pas encore appliqué. Vérifiez le diff Avant/Après dans le panneau latéral puis cliquez sur Confirmer (ou dites « confirm ») ou Annuler.`,
            );
          } else {
            statusNotes.push(
              `Proposed patch for \`${shortName}\` is ready and Shadow-Audited${auditBadge} — not yet written to disk. Review the Before/After diff in the Artifact Panel and click Confirm (or say/type "confirm") to apply it with a backup in \`.ricky_backups/\`, or click Cancel.`,
            );
          }
        } else if (!result.ok && result.error) {
          statusNotes.push(`Patch error: ${String(result.error)}`);
        }
      }
    }

    // Clean leftover empty markdown fences or extra blank lines
    cleanedReply = cleanedReply
      .replace(/```(?:json|javascript|js|ts)?\s*```/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (renderedDiff && statusNotes.length > 0) {
      // Guard against premature "already patched / تم تطبيق التصحيح" prose emitted by fallback models
      // before the user has actually clicked Confirm in the Guardrails banner.
      const hasPrematureAppliedClaim =
        /(?:تم\s*(?:تطبيق|تعديل|تحديث|إضافة|اضافة|إصلاح|اصلاح|تصحيح|حفظ|تنفيذ)|لقد\s*(?:قمت\s*بـ?تعديل|عدلت|حدثت|أضفت|صلحت|طبقت))/.test(
          cleanedReply,
        ) ||
        /\b(?:i(?:'ve| have)\s+(?:applied|patched|updated|modified|edited|fixed|added)|has been (?:applied|patched|updated|modified|fixed)|successfully\s+(?:applied|patched|updated|modified)|patched\s+successfully|patch\s+applied)\b/i.test(
          cleanedReply,
        ) ||
        /(?:a été appliqué|j'ai modifié|j'ai corrigé|appliqué avec succès)/i.test(cleanedReply);

      cleanedReply = hasPrematureAppliedClaim || !cleanedReply
        ? statusNotes.join('\n')
        : `${cleanedReply}\n\n${statusNotes.join('\n')}`;
    } else if (statusNotes.length > 0) {
      cleanedReply = cleanedReply
        ? `${cleanedReply}\n\n${statusNotes.join('\n')}`
        : statusNotes.join('\n');
    }

    return { intercepted: true, renderedDiff, cleanedReply };
  }

  private async buildLocalDoctorPreScan(userText: string): Promise<{
    localDoctorContext: string;
    scanArtifactMeta: { title: string; subtitle: string; markdown: string } | null;
  }> {
    const lastProject = this.projectDoctor.getLastProjectPath();
    const isPatchFollowUp =
      Boolean(lastProject) &&
      /(?:صلح|اصلاح|إصلاح|أضف|اضف|عدل|تعديل|تحديث|نفذ|طبق|patch|fix|append|add|edit|update|requirements\.txt|dockerfile|\.py\b|\.ts\b|\.json\b|\.ya?ml\b)/i.test(
        userText,
      );

    if (!isProjectInspectionPrompt(userText) && !isPatchFollowUp) {
      return { localDoctorContext: '', scanArtifactMeta: null };
    }

    const now = new Date().toISOString();
    try {
      const query = extractProjectQuery(userText);
      let located = await this.projectDoctor.locateProject(query);
      if (!located.bestMatch && lastProject) {
        located = await this.projectDoctor.locateProject(lastProject);
      }

      const sections: string[] = [
        '=== REAL LOCAL PROJECT DOCTOR EVIDENCE (ALREADY EXECUTED ON USER WINDOWS 11 PC) ===',
        located.markdown,
      ];

      let scanArtifactMeta: { title: string; subtitle: string; markdown: string } | null = null;

      if (located.bestMatch) {
        const [searchRes, taskRes] = await Promise.all([
          this.projectDoctor.searchProject({
            projectPath: located.bestMatch.path,
            checkTimestamps: true,
          }),
          this.projectDoctor.checkScheduledTasks({
            projectPath: located.bestMatch.path,
            query,
          }),
        ]);

        // Build explicit backend/ and .github/workflows/ file list so the model immediately diagnoses code files
        const keyFileListLines: string[] = [];
        if (searchRes.backendFiles.length > 0) {
          keyFileListLines.push(
            `backend/ files (${searchRes.backendFiles.length}):`,
            ...searchRes.backendFiles.slice(0, 40).map((f) => `- ${f}`),
          );
        }
        if (searchRes.workflowFiles.length > 0) {
          keyFileListLines.push(
            `.github/workflows/ files (${searchRes.workflowFiles.length}):`,
            ...searchRes.workflowFiles.slice(0, 20).map((f) => `- ${f}`),
          );
        }

        // Prioritize any filename explicitly mentioned by the user (read FULL up to 250 lines)
        // + .github/workflows/ + backend/ code files
        const lowerUser = userText.toLowerCase();
        const mentionedTokens = new Set<string>(
          (userText.match(/[a-zA-Z0-9_.-]+\.(?:py|ts|tsx|js|jsx|mjs|cjs|json|ya?ml|txt|sql|sh|ps1|md)\b/gi) ?? [])
            .map((t) => t.toLowerCase()),
        );

        const explicitlyMentioned = searchRes.discoveredFiles.filter((rel) => {
          const relLower = rel.toLowerCase();
          const base = relLower.split('/').pop() ?? '';
          return (
            (base.length >= 4 && lowerUser.includes(base)) ||
            lowerUser.includes(relLower) ||
            mentionedTokens.has(base) ||
            mentionedTokens.has(relLower)
          );
        });
        const explicitlyMentionedSet = new Set(explicitlyMentioned.map((f) => f.toLowerCase()));

        const prioritizedCodeFiles = Array.from(
          new Set([
            ...explicitlyMentioned.slice(0, 3),
            ...searchRes.workflowFiles.slice(0, 3),
            ...searchRes.backendFiles
              .filter((f) =>
                /\.(py|ts|tsx|js|jsx|mjs|cjs|yml|yaml|json|sql|sh|ps1|txt)$/i.test(f),
              )
              .slice(0, 5),
          ]),
        ).slice(0, 7);

        const targetFileContents: string[] = [];
        const codeExcerpts: string[] = [];
        for (const relFile of prioritizedCodeFiles) {
          const isExplicitTarget = explicitlyMentionedSet.has(relFile.toLowerCase());
          const maxLine = isExplicitTarget ? 250 : 100;
          const charCap = isExplicitTarget ? 12_000 : 2_200;
          const readRes = await this.projectDoctor.readProjectFile(relFile, 1, maxLine);
          if (readRes.ok && readRes.numberedContent.trim()) {
            if (isExplicitTarget) {
              targetFileContents.push(
                `--- FULL TARGET FILE (copy exact verbatim lines for target/old_text): ${relFile} (L${readRes.startLine}-${readRes.endLine} of ${readRes.totalLines}, updated ${readRes.age}) ---\n${readRes.numberedContent.slice(0, charCap)}`,
              );
            } else {
              codeExcerpts.push(
                `--- FILE: ${relFile} (L${readRes.startLine}-${readRes.endLine} of ${readRes.totalLines}, updated ${readRes.age}) ---\n${readRes.numberedContent.slice(0, charCap)}`,
              );
            }
          }
        }

        sections.push(
          ...(targetFileContents.length > 0
            ? [
                '\n=== FULL MENTIONED TARGET FILE(S) (USE EXACT VERBATIM LINES FOR patch_project_file) ===',
                targetFileContents.join('\n\n'),
              ]
            : []),
          '\n=== PROJECT DOCTOR CODE & TIMESTAMP AUDIT ===',
          searchRes.markdown,
          ...(keyFileListLines.length > 0
            ? [
                '\n=== MATCHING backend/ AND .github/workflows/ FILE LIST ===',
                keyFileListLines.join('\n'),
              ]
            : []),
          ...(codeExcerpts.length > 0
            ? [
                '\n=== AUTO-READ CODE & WORKFLOW EXCERPTS (DIAGNOSE DIRECTLY) ===',
                codeExcerpts.join('\n\n'),
              ]
            : []),
          '\n=== TASK SCHEDULER & RUNNING PROCESSES ===',
          taskRes.markdown,
        );

        scanArtifactMeta = {
          title: `Project Doctor: ${located.bestMatch.name}`,
          subtitle: `${located.bestMatch.path} · ${searchRes.filesScanned} files · ${searchRes.backendFiles.length} backend · ${searchRes.workflowFiles.length} workflows · ${taskRes.tasks.length} tasks`,
          markdown: `${located.markdown}\n\n---\n\n${searchRes.markdown}\n\n---\n\n${taskRes.markdown}`,
        };

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-or-${Date.now()}`,
          title: scanArtifactMeta.title,
          subtitle: scanArtifactMeta.subtitle,
          markdown: scanArtifactMeta.markdown,
          updatedAt: now,
        });
      } else {
        scanArtifactMeta = {
          title:
            located.webShortcuts.length > 0
              ? `Web Shortcut (.url): ${located.webShortcuts[0].shortcutName}`
              : `Locate Project: ${query}`,
          subtitle:
            located.webShortcuts.length > 0
              ? 'Browser .url shortcut (not a local code folder)'
              : `Scanned ${located.shortcutsScanned} shortcuts`,
          markdown: located.markdown,
        };

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-or-locate-${Date.now()}`,
          title: scanArtifactMeta.title,
          subtitle: scanArtifactMeta.subtitle,
          markdown: scanArtifactMeta.markdown,
          updatedAt: now,
        });
      }

      return {
        localDoctorContext: sections.join('\n').slice(0, 28_000),
        scanArtifactMeta,
      };
    } catch (err) {
      console.warn(
        '[ProjectDoctorPreScan] Local pre-scan failed:',
        err instanceof Error ? err.message : err,
      );
      return { localDoctorContext: '', scanArtifactMeta: null };
    }
  }

  private async callOpenRouterFallback(userText: string): Promise<string | null> {
    const apiKey = this.keyManager.getOpenRouterKey();
    if (!apiKey) return null;

    const langLock = detectUserLanguageLock(userText);

    // If this is a project inspection/fix prompt, run locateProject + searchProject locally FIRST
    // and inject real disk evidence so OpenRouter never claims "no system access".
    const { localDoctorContext, scanArtifactMeta } =
      await this.buildLocalDoctorPreScan(userText);

    this.keyManager.notifyOpenRouterFallback('Gemini quota cooldown');

    const patchToolGuidance =
      'When the user asks to edit, add, append, or fix a project file, emit ONE valid JSON tool block in this exact schema so Ricky automatically opens the Shadow-Audited Before/After diff and Confirm/Cancel bar: PREFER line-range patching using the 1-indexed line numbers from the file above: {"tool": "patch_project_file", "filePath": "<path>", "start_line": <int>, "end_line": <int>, "replacement": "<new code without line-number prefixes>", "summary": "<short summary>"} (or use "operation": "append" / "overwrite"). NEVER claim the patch has already been applied — ask the user to review the Shadow-Audited diff and click Confirm.';

    const systemPrompt = [
      'You are Ricky, a concise, helpful multilingual desktop AI companion running locally on Windows 11.',
      'Reply strictly in the exact language the user writes in (Arabic, English, or French).',
      'If the user writes in Arabic, reply strictly in clear, natural Arabic ONLY — NEVER output Persian/Farsi, Urdu, or stray French words (voilà, merci, très, problème, fichier, dossier, données, erreur, parfait, etc.).',
      localDoctorContext
        ? `Real local Project Doctor scan results from the user’s PC — including matching backend/ and .github/workflows/ file lists, auto-read code excerpts, data timestamps, and filtered Task Scheduler/process status — are provided below. Immediately diagnose the actual code/workflow files and concrete root causes instead of stopping at folder metadata. NEVER say you do not have access to their system or files. Clearly distinguish .url web shortcuts from local code folders.\n${patchToolGuidance}`
        : patchToolGuidance,
      langLock.directive,
    ]
      .filter(Boolean)
      .join('\n');

    const userMessage = localDoctorContext
      ? `${userText}\n\n${localDoctorContext}`
      : userText;

    const requestOpenRouter = async (messages: Array<{ role: string; content: string }>) => {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost/ricky-assistant',
          'X-Title': 'Ricky AI Voice Companion',
        },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages,
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content?.trim() || null;
    };

    try {
      let reply = await requestOpenRouter([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ]);

      // Intercept & execute any inline JSON tool blocks BEFORE Arabic drift rewrite so JSON keys stay intact
      let renderedDiff = false;
      if (reply) {
        const intercepted = await this.interceptInlineDoctorTools(reply, langLock.lang);
        if (intercepted.intercepted) {
          reply = intercepted.cleanedReply;
          renderedDiff = intercepted.renderedDiff;
        }
      }

      // Rewrite cleanly if an Arabic reply drifted into Persian/Urdu or stray French words
      if (langLock.lang === 'arabic' && reply && hasForeignDriftInArabic(reply)) {
        const cleaned = await requestOpenRouter([
          {
            role: 'system',
            content:
              'Rewrite the text strictly in clear, natural Arabic (العربية) ONLY. Remove all Persian/Farsi, Urdu, and stray French words while keeping exact file paths and technical identifiers intact.',
          },
          { role: 'user', content: reply },
        ]);
        if (cleaned) {
          reply = cleaned;
        }
      }

      // Surface full formatted diagnosis in the Artifact Panel — unless a Shadow-Audited Diff card was just staged!
      if (reply && !renderedDiff) {
        if (scanArtifactMeta) {
          this.callbacks.onArtifact({
            kind: 'markdown',
            id: `doctor-diag-${Date.now()}`,
            title: scanArtifactMeta.title,
            subtitle: scanArtifactMeta.subtitle,
            markdown: `${reply}\n\n---\n\n${scanArtifactMeta.markdown}`,
            updatedAt: new Date().toISOString(),
          });
        } else if (reply.length > 240 || reply.includes('\n')) {
          this.callbacks.onArtifact({
            kind: 'markdown',
            id: `reply-or-${Date.now()}`,
            title: 'Ricky Response',
            subtitle: 'Full formatted response',
            markdown: reply,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      return reply;
    } catch {
      return null;
    }
  }

  private async callLocalOllamaFallback(userText: string): Promise<string | null> {
    if (!this.detectedOllama) {
      await this.autoDetectLocalOllamaOnStartup();
    }
    const configured = this.settingsManager.getOllamaConfig();
    const baseUrl = this.detectedOllama?.baseUrl ?? configured.baseUrl;
    const model = this.detectedOllama?.model ?? configured.model;
    const langLock = detectUserLanguageLock(userText);
    const { localDoctorContext, scanArtifactMeta } =
      await this.buildLocalDoctorPreScan(userText);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 24_000);

    const patchToolGuidance =
      'When asked to edit, add, append, or fix a file, emit ONE JSON tool block preferring line-range patching: {"tool": "patch_project_file", "filePath": "<path>", "start_line": <int>, "end_line": <int>, "replacement": "<new code without line-number prefixes>", "summary": "<short summary>"} (or "operation": "append" / "overwrite"). Never claim the patch is already applied; tell the user to review the diff and click Confirm.';

    const prompt = [
      `You are Ricky, a concise multilingual desktop AI assistant. ${langLock.directive}`,
      patchToolGuidance,
      localDoctorContext ? `\n${localDoctorContext.slice(0, 18_000)}` : '',
      `\nUser: ${userText}\nRicky:`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const res = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          stream: false,
          prompt,
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { response?: string };
      let reply = json.response?.trim() || null;

      if (reply) {
        const intercepted = await this.interceptInlineDoctorTools(reply, langLock.lang);
        if (intercepted.intercepted) {
          reply = intercepted.cleanedReply;
        }
        if (!intercepted.renderedDiff && scanArtifactMeta) {
          this.callbacks.onArtifact({
            kind: 'markdown',
            id: `doctor-ollama-${Date.now()}`,
            title: scanArtifactMeta.title,
            subtitle: scanArtifactMeta.subtitle,
            markdown: `${reply}\n\n---\n\n${scanArtifactMeta.markdown}`,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      return reply;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async sendTextCommand(
    text: string,
  ): Promise<{ ok: boolean; reply?: string; error?: string }> {
    const trimmed = text.trim();
    if (!trimmed) return { ok: true };

    this.callbacks.onTranscript({
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    });

    // Instant guardrail resolution when user types "confirm"/"تأكيد" or "cancel"/"إلغاء"
    if (this.guardrailManager.hasPending()) {
      const decision = matchGuardrailDecision(trimmed);
      if (decision) {
        const res = await this.guardrailManager.resolve(decision);
        const isArabic = /[\u0600-\u06FF]/.test(trimmed);
        const reply =
          res.status === 'confirmed'
            ? isArabic
              ? 'تم التأكيد وتنفيذ الأمر بنجاح.'
              : 'Confirmed and executed.'
            : isArabic
              ? 'تم إلغاء الأمر.'
              : 'Cancelled.';
        this.callbacks.onTranscript({
          id: `ricky-${Date.now()}`,
          role: 'ricky',
          text: reply,
          timestamp: new Date().toISOString(),
        });
        this.callbacks.onTurnComplete();
        return { ok: res.ok, reply };
      }
    }

    if (this.session) {
      try {
        this.callbacks.onMoodChanged('thinking');
        this.session.sendRealtimeInput({ text: trimmed });
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
      }
    }

    if (!this.keyManager.hasGeminiKey() && !this.keyManager.hasOpenRouterKey()) {
      const localReply = await this.callLocalOllamaFallback(trimmed);
      if (localReply) {
        this.callbacks.onTranscript({
          id: `ricky-${Date.now()}`,
          role: 'ricky',
          text: localReply,
          timestamp: new Date().toISOString(),
        });
        this.callbacks.onTurnComplete();
        return { ok: true, reply: localReply };
      }
      return {
        ok: false,
        error: 'No API key configured. Open Settings to configure Gemini, OpenRouter, or local Ollama.',
      };
    }

    try {
      this.callbacks.onMoodChanged('thinking');
      const memoryBlock = await this.memoryStore.formatFactsForSystemPrompt();
      const langLock = detectUserLanguageLock(trimmed);
      const contextNotes: string[] = [
        `[Computer Use Mode: ${this.callbacks.isComputerUseEnabled() ? 'ENABLED' : 'DISABLED'} — NOTE: Project Doctor tools (locate_project, search_project, read_project_file, patch_project_file) are ALWAYS enabled even when Computer Use is DISABLED.]`,
      ];
      if (langLock.directive) {
        contextNotes.push(langLock.directive);
      }
      if (this.lastMermaid) {
        contextNotes.push(
          `[Active Mermaid Diagram: title="${this.lastMermaid.title}"\ncode:\n${this.lastMermaid.code}\n]`,
        );
      }

      this.textHistory.push({ role: 'user', parts: [{ text: trimmed }] });
      if (this.textHistory.length > 24) {
        this.textHistory = this.textHistory.slice(-24);
      }

      const forceProjectDoctor = isProjectInspectionPrompt(trimmed);
      let finalReply = '';
      for (let round = 0; round < 8; round++) {
        const shouldForceDoctorCall = forceProjectDoctor && round === 0;
        const response = await this.generateWithFlashFallback((model) => ({
          model,
          contents: this.textHistory,
          config: {
            systemInstruction: `${SYSTEM_INSTRUCTION}${memoryBlock}\n\n${contextNotes.join('\n')}`,
            tools: [{ functionDeclarations: RICKY_TOOLS }],
            toolConfig: {
              functionCallingConfig: shouldForceDoctorCall
                ? {
                    mode: FunctionCallingConfigMode.ANY,
                    allowedFunctionNames: [...PROJECT_DOCTOR_TOOL_NAMES],
                  }
                : {
                    mode: FunctionCallingConfigMode.AUTO,
                  },
            },
          },
        }));

        const candidateContent = response.candidates?.[0]?.content;
        if (candidateContent) {
          this.textHistory.push(candidateContent);
        }

        const calls = response.functionCalls;
        if (calls && calls.length > 0) {
          const responseParts: Part[] = [];
          for (const call of calls) {
            const result = await this.executeToolCall(call);
            responseParts.push({
              functionResponse: {
                name: call.name ?? 'unknown',
                response: result,
              },
            });
          }
          this.textHistory.push({ role: 'user', parts: responseParts });
          continue;
        }

        finalReply = response.text?.trim() || 'Done.';
        break;
      }

      // Intercept any inline JSON Project Doctor tool block if the model emitted raw JSON instead of a functionCall
      if (finalReply) {
        const inlineExec = await this.interceptInlineDoctorTools(finalReply, langLock.lang);
        if (inlineExec.intercepted) {
          finalReply = inlineExec.cleanedReply;
        }
      }

      // Guardrail against accidental Persian/Farsi, Urdu, or stray French words when user wrote in Arabic
      if (langLock.lang === 'arabic' && finalReply && hasForeignDriftInArabic(finalReply)) {
        try {
          const rewrite = await this.generateWithFlashFallback((model) => ({
            model,
            contents: `Rewrite the following assistant reply strictly in clear, natural Arabic (العربية) ONLY with ZERO Persian/Farsi, Urdu, or stray French words (keep exact file paths and technical code names intact):\n\n${finalReply}`,
          }));
          if (rewrite.text?.trim()) {
            finalReply = rewrite.text.trim();
          }
        } catch {
          // Keep original reply if rewrite fails
        }
      }

      if (finalReply) {
        this.callbacks.onTranscript({
          id: `ricky-${Date.now()}`,
          role: 'ricky',
          text: finalReply,
          timestamp: new Date().toISOString(),
        });

        if (forceProjectDoctor && finalReply.length > 220 && !this.guardrailManager.hasPending()) {
          this.callbacks.onArtifact({
            kind: 'markdown',
            id: `doctor-summary-${Date.now()}`,
            title: 'Project Doctor Diagnosis',
            subtitle: this.projectDoctor.getLastProjectPath() ?? 'Full analysis',
            markdown: finalReply,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      this.callbacks.onTurnComplete();
      return { ok: true, reply: finalReply };
    } catch (err) {
      // If all Gemini keys are rate-limited / cooling down, fall back cleanly to OpenRouter if configured
      if (
        (isRateLimitError(err) ||
          (err instanceof Error && err.message.includes('cooldown'))) &&
        this.keyManager.hasOpenRouterKey()
      ) {
        const orReply = await this.callOpenRouterFallback(trimmed);
        if (orReply) {
          this.callbacks.onTranscript({
            id: `ricky-${Date.now()}`,
            role: 'ricky',
            text: orReply,
            timestamp: new Date().toISOString(),
          });
          this.callbacks.onTurnComplete();
          return { ok: true, reply: orReply };
        }
      }

      const message = err instanceof Error ? err.message : String(err);
      this.callbacks.onTranscript({
        id: `sys-${Date.now()}`,
        role: 'system',
        text: `Error: ${message}`,
        timestamp: new Date().toISOString(),
      });
      this.callbacks.onTurnComplete();
      return { ok: false, error: message };
    }
  }

  private async handleServerMessage(message: LiveServerMessage): Promise<void> {
    if (message.toolCall?.functionCalls && message.toolCall.functionCalls.length > 0) {
      const functionResponses: FunctionResponse[] = [];
      for (const call of message.toolCall.functionCalls) {
        const result = await this.executeToolCall(call);
        functionResponses.push({
          id: call.id,
          name: call.name,
          response: result,
        });
      }

      if (this.session) {
        try {
          this.session.sendToolResponse({ functionResponses });
        } catch (err) {
          console.error('[GeminiLive] Failed to send tool response:', err);
        }
      }
    }

    const sc = message.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this.currentOutputTranscript = '';
      this.activeOutputId = null;
      this.callbacks.onInterrupted();
    }

    if (sc.inputTranscription?.text) {
      if (!this.activeInputId) {
        this.activeInputId = `user-${Date.now()}`;
        this.currentInputTranscript = '';
      }
      this.currentInputTranscript += sc.inputTranscription.text;
      this.callbacks.onTranscript({
        id: this.activeInputId,
        role: 'user',
        text: this.currentInputTranscript.trim(),
        timestamp: new Date().toISOString(),
        isPartial: !sc.inputTranscription.finished,
      });
      if (sc.inputTranscription.finished) {
        const finalUtterance = this.currentInputTranscript.trim();
        this.activeInputId = null;
        this.currentInputTranscript = '';
        if (this.guardrailManager.hasPending()) {
          const decision = matchGuardrailDecision(finalUtterance);
          if (decision) {
            void this.guardrailManager.resolve(decision);
          }
        }
      }
    }

    const parts = sc.modelTurn?.parts;
    if (parts) {
      for (const part of parts) {
        const inline = part.inlineData;
        if (inline?.data && inline.mimeType?.startsWith('audio/pcm')) {
          this.callbacks.onAudioChunk(inline.data);
        }
      }
    }

    if (sc.outputTranscription?.text) {
      if (!this.activeOutputId) {
        this.activeOutputId = `ricky-${Date.now()}`;
        this.currentOutputTranscript = '';
      }
      this.currentOutputTranscript += sc.outputTranscription.text;
      this.callbacks.onTranscript({
        id: this.activeOutputId,
        role: 'ricky',
        text: this.currentOutputTranscript.trim(),
        timestamp: new Date().toISOString(),
        isPartial: !sc.outputTranscription.finished,
      });
      if (sc.outputTranscription.finished) {
        this.activeOutputId = null;
        this.currentOutputTranscript = '';
      }
    }

    if (sc.turnComplete) {
      this.activeInputId = null;
      this.activeOutputId = null;
      this.currentInputTranscript = '';
      this.currentOutputTranscript = '';
      this.callbacks.onTurnComplete();
    }
  }

  private async analyzeScreenshot(
    base64Jpeg: string,
    question?: string,
    language?: string,
  ): Promise<string | null> {
    if (!this.keyManager.hasGeminiKey()) return null;
    const langHint = language
      ? `Respond strictly in ${language} (if Arabic, use clear Arabic ONLY — NEVER Persian/Farsi, Urdu, or stray French words).`
      : 'Respond strictly in the exact same language as the question (if Arabic, use clear Arabic ONLY — NEVER Persian/Farsi, Urdu, or stray French words).';
    const prompt = question
      ? `The user asked about their current Windows 11 screen: "${question}". Inspect the screenshot carefully (especially any code, terminal errors, dialogs, or active apps) and answer clearly and concisely. ${langHint}`
      : `Describe what is currently visible on this Windows 11 screen clearly and concisely (active apps, notable text, or any errors). ${langHint}`;

    try {
      const response = await this.generateWithFlashFallback((model) => ({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'image/jpeg',
                  data: base64Jpeg,
                },
              },
              { text: prompt },
            ],
          },
        ],
      }));
      return response.text?.trim() || null;
    } catch (err) {
      console.warn('[ScreenVision] Flash vision analysis skipped:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  private async runWebSearch(
    query: string,
    language?: string,
  ): Promise<{ markdown: string; sources: SearchSource[]; error?: string }> {
    const langInstruction = language
      ? `Write the answer strictly in ${language} (if Arabic, use pure Arabic ONLY — NEVER Persian/Farsi, Urdu, or stray French words).`
      : 'Write the answer strictly in the exact same language as the query (if Arabic, use pure Arabic ONLY — NEVER Persian/Farsi, Urdu, or stray French words).';

    const prompt = [
      `Search the web and provide a clear, accurate, well-synthesized answer to: "${query}"`,
      langInstruction,
      'Formatting rules:',
      '- Write clean, natural, readable Markdown prose with concise headings and short paragraphs (you may use brief bullet lists only when helpful).',
      '- Do NOT use Markdown tables or pipe-delimited tabular output.',
      '- Do NOT include raw inline citation brackets like [1] or raw URLs in the prose; source links will be rendered separately below.',
    ].join('\n');

    try {
      const response = await this.generateWithFlashFallback((model) => ({
        model,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      }));

      const markdown =
        response.text?.trim() || 'No search summary was returned for this query.';

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const seenUrls = new Set<string>();
      const sources: SearchSource[] = [];

      for (const chunk of rawChunks) {
        const uri = chunk.web?.uri?.trim();
        if (!uri || seenUrls.has(uri)) continue;
        seenUrls.add(uri);
        const title = chunk.web?.title?.trim() || new URL(uri).hostname;
        sources.push({ title, url: uri });
      }

      return { markdown, sources };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        markdown: `Unable to complete live web search right now.\n\nDetails: ${message}`,
        sources: [],
        error: message,
      };
    }
  }

  private async generateWithGeminiImage(
    parts: Part[],
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if (!this.keyManager.hasGeminiKey()) return null;

    try {
      return await this.keyManager.runWithRotation(async (client, entry) => {
        for (const model of IMAGE_MODELS) {
          try {
            const response = await client.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config: {
                responseModalities: ['IMAGE', 'TEXT'],
              },
            });

            const responseParts = response.candidates?.[0]?.content?.parts ?? [];
            const imagePart = responseParts.find((p) => p.inlineData?.data);
            if (imagePart?.inlineData?.data) {
              return {
                buffer: Buffer.from(imagePart.inlineData.data, 'base64'),
                mimeType: imagePart.inlineData.mimeType || 'image/png',
              };
            }
          } catch (err) {
            if (isRateLimitError(err)) {
              throw err;
            }
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(
              `[ImageStudio] Gemini (${entry.label}/${model}) failed:`,
              msg.slice(0, 140),
            );
          }
        }
        return null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[ImageStudio] Gemini image generation exhausted, using fallback:', msg.slice(0, 140));
      return null;
    }
  }

  private async generateWithPollinations(
    prompt: string,
    aspectRatio?: string,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const { width, height } = dimensionsForAspect(aspectRatio);
    const seed = Math.floor(Math.random() * 1_000_000);
    const encoded = encodeURIComponent(prompt.slice(0, 800));
    const candidates = [
      `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&nologo=true&seed=${seed}`,
      `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&model=flux&nologo=true&seed=${seed + 1}`,
      `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&model=turbo&nologo=true&seed=${seed + 2}`,
    ];

    let lastError = 'Pollinations.ai image request failed.';
    for (let attempt = 0; attempt < candidates.length; attempt++) {
      try {
        const res = await fetch(candidates[attempt], {
          headers: { Accept: 'image/*' },
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.startsWith('image/')) {
          const arrayBuf = await res.arrayBuffer();
          const buffer = Buffer.from(arrayBuf);
          if (buffer.length > 512) {
            return { buffer, mimeType: contentType.split(';')[0] || 'image/jpeg' };
          }
        }
        lastError = `HTTP ${res.status} (${contentType || 'unknown'})`;
        if (res.status === 503 || res.status === 429) {
          await delay(1800 * (attempt + 1));
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    throw new Error(lastError);
  }

  public async executeToolCall(call: FunctionCall): Promise<Record<string, unknown>> {
    const name = call.name ?? '';
    const args = (call.args ?? {}) as Record<string, unknown>;
    const now = new Date().toISOString();

    switch (name) {
      case 'show_menu': {
        this.callbacks.onArtifact({
          kind: 'menu',
          id: `menu-${Date.now()}`,
          title: 'Capability Menu',
          updatedAt: now,
        });
        return {
          ok: true,
          message: 'Capability Menu is now displayed in the Artifact Panel.',
          capabilities: [
            'toggle_mini_mode (Floating Always-on-Top Mini-HUD)',
            'take_screenshot (Screen Vision)',
            'open_app / run_powershell / type_text (Windows 11 Computer Use)',
            'web_search (free Google Search Grounding)',
            'render_mermaid (iterative flowcharts & diagrams)',
            'generate_image / edit_image / open_image (free Image & Thumbnail Studio)',
            'set_mood & set_theme',
            'save_note & list_notes & read_note (/notes)',
          ],
        };
      }

      case 'set_mood': {
        const requested = String(args.mood ?? 'neutral').toLowerCase() as Mood;
        const mood: Mood = VALID_MOODS.includes(requested) ? requested : 'neutral';
        this.callbacks.onMoodChanged(mood);
        return { ok: true, mood };
      }

      case 'set_theme': {
        const requested = String(args.theme ?? 'obsidian').toLowerCase() as ThemeName;
        const theme: ThemeName = VALID_THEMES.includes(requested) ? requested : 'obsidian';
        this.callbacks.onThemeChanged(theme);
        return { ok: true, theme };
      }

      case 'toggle_mini_mode': {
        const enabledArg =
          typeof args.enabled === 'boolean' ? args.enabled : undefined;
        const miniMode = this.callbacks.setMiniMode(enabledArg);
        return {
          ok: true,
          miniMode,
          message: miniMode
            ? 'Switched to Floating Mini-HUD (320x140 Always-on-Top, bottom-right).'
            : 'Restored full 50/50 split window.',
        };
      }

      case 'take_screenshot': {
        const question =
          typeof args.question === 'string' && args.question.trim()
            ? args.question.trim()
            : undefined;
        const language =
          typeof args.language === 'string' && args.language.trim()
            ? args.language.trim()
            : undefined;

        this.callbacks.onMoodChanged('focused');
        const cap = await capturePrimaryScreen(1280, 720, 82);
        if (!cap.ok || !cap.base64Jpeg || !cap.dataUrl) {
          return { ok: false, error: cap.error || 'Failed to capture screen.' };
        }

        // Send frame directly into live multimodal WebSocket session when active
        if (this.session) {
          this.sendScreenFrame(cap.base64Jpeg);
        }

        // Also run Flash vision analysis so text fallback and immediate tool responses get full detail
        const analysis = await this.analyzeScreenshot(cap.base64Jpeg, question, language);

        this.callbacks.onArtifact({
          kind: 'image',
          id: `screenshot-${Date.now()}`,
          title: 'Screen Capture',
          imageUrl: cap.dataUrl,
          caption: analysis || question || `Captured primary screen (${cap.width}×${cap.height})`,
          updatedAt: now,
        });

        return {
          ok: true,
          width: cap.width,
          height: cap.height,
          sentToLiveSession: Boolean(this.session),
          ...(analysis
            ? { screenAnalysis: analysis }
            : {
                note: 'Screenshot frame has been streamed into the live session and previewed in the Artifact Panel.',
              }),
        };
      }

      case 'open_app': {
        if (!this.callbacks.isComputerUseEnabled()) {
          return {
            ok: false,
            requiresComputerUse: true,
            error:
              'Computer Use Mode is currently OFF. Please toggle the "Computer Use" button ON at the bottom of Ricky’s left panel to allow launching apps or opening Desktop files.',
          };
        }

        const target = stripWrappingQuotes(String(args.target ?? ''));
        const launchArgs = typeof args.args === 'string' ? args.args : undefined;
        const result = await openWindowsAppOrUrl(target, launchArgs);

        const displayCommand =
          result.openedVia === 'shell.openPath'
            ? `shell.openPath("${result.launched ?? target}")`
            : launchArgs
              ? `Start-Process "${result.launched ?? target}" -ArgumentList "${launchArgs}"`
              : `Start-Process "${result.launched ?? target}"`;

        this.callbacks.onArtifact({
          kind: 'terminal',
          id: `open-app-${Date.now()}`,
          title:
            result.openedVia === 'shell.openPath'
              ? `Opened File: ${target}`
              : `Launch: ${target}`,
          command: displayCommand,
          exitCode: result.ok ? 0 : 1,
          stdout: result.ok
            ? `Opened ${result.launched ?? target}${
                result.matches && result.matches.length > 1
                  ? `\n\nOther matching Desktop items:\n${result.matches
                      .slice(1)
                      .map((m) => `- ${m}`)
                      .join('\n')}`
                  : ''
              }`
            : '',
          stderr: result.error ?? '',
          updatedAt: now,
        });

        return {
          ok: result.ok,
          target: result.target,
          launched: result.launched,
          openedVia: result.openedVia,
          ...(result.matches ? { matches: result.matches } : {}),
          ...(result.error ? { error: result.error } : {}),
        };
      }

      case 'run_powershell': {
        if (!this.callbacks.isComputerUseEnabled()) {
          return {
            ok: false,
            requiresComputerUse: true,
            error:
              'Computer Use Mode is currently OFF. Please toggle the "Computer Use" button ON at the bottom of Ricky’s left panel to run PowerShell commands.',
          };
        }

        const command = String(args.command ?? '').trim();
        const timeoutMs =
          typeof args.timeoutMs === 'number' ? args.timeoutMs : 15_000;

        this.callbacks.onMoodChanged('focused');
        const result = await runSafePowerShell(command, this.projectRoot, timeoutMs);

        if (result.requiresConfirmation) {
          const reason =
            result.reason ?? 'Sensitive PowerShell/file command requires confirmation.';
          const pending = this.guardrailManager.stageAction({
            toolName: 'run_powershell',
            command,
            reason,
            onConfirm: async () => {
              this.callbacks.onMoodChanged('focused');
              const execRes = await runSafePowerShell(command, this.projectRoot, timeoutMs, {
                confirmed: true,
              });
              this.callbacks.onArtifact({
                kind: 'terminal',
                id: `ps-${Date.now()}`,
                title: execRes.ok ? 'PowerShell Output (Confirmed)' : 'PowerShell Error',
                command,
                exitCode: execRes.exitCode,
                stdout: execRes.stdout,
                stderr: execRes.stderr,
                blocked: execRes.blocked,
                updatedAt: new Date().toISOString(),
              });
              this.callbacks.onToast(
                execRes.ok ? 'Confirmed command executed' : `Command exited (${execRes.exitCode})`,
                execRes.ok ? 'success' : 'warn',
              );
              return {
                ok: execRes.ok,
                summary: execRes.ok
                  ? execRes.stdout.slice(0, 1200) || 'Command executed successfully.'
                  : execRes.stderr.slice(0, 800) || 'Command failed.',
              };
            },
            onCancel: async () => {
              this.callbacks.onToast('Sensitive command cancelled', 'info');
            },
          });

          return {
            ok: false,
            pendingConfirmation: true,
            approvalId: pending.id,
            command,
            reason,
            message:
              'Paused sensitive PowerShell command for user confirmation. Ask the user to click Confirm/Cancel in the banner or say "confirm" / "تأكيد" or "cancel" / "إلغاء".',
          };
        }

        this.callbacks.onArtifact({
          kind: 'terminal',
          id: `ps-${Date.now()}`,
          title: result.blocked ? 'PowerShell Blocked' : 'PowerShell Output',
          command,
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
          blocked: result.blocked,
          updatedAt: now,
        });

        return {
          ok: result.ok,
          blocked: Boolean(result.blocked),
          exitCode: result.exitCode,
          stdout: result.stdout.slice(0, 3500),
          stderr: result.stderr.slice(0, 1500),
        };
      }

      case 'confirm_pending_action': {
        const decision = String(args.decision ?? 'cancel').toLowerCase() === 'confirm'
          ? 'confirm'
          : 'cancel';
        const resolved = await this.guardrailManager.resolve(decision);
        return {
          ok: resolved.ok,
          status: resolved.status,
          summary: resolved.summary,
        };
      }

      case 'type_text': {
        if (!this.callbacks.isComputerUseEnabled()) {
          return {
            ok: false,
            requiresComputerUse: true,
            error:
              'Computer Use Mode is currently OFF. Please toggle the "Computer Use" button ON at the bottom of Ricky’s left panel to type into other windows.',
          };
        }

        const text = String(args.text ?? '');
        const pressEnter = Boolean(args.pressEnter);

        // Hand focus back to the previous Windows 11 app if Ricky currently holds focus
        this.callbacks.blurWindowForTyping();
        await delay(120);

        const result = await typeTextIntoActiveWindow(text, pressEnter);
        return {
          ok: result.ok,
          length: result.length,
          pressedEnter: result.pressedEnter,
          ...(result.error ? { error: result.error } : {}),
        };
      }

      case 'save_note': {
        const title = String(args.title ?? 'Untitled Note');
        const content = String(args.content ?? '');
        const saved = await this.notesStore.saveNote(title, content);
        await this.callbacks.onNotesChanged();
        this.callbacks.onArtifact({
          kind: 'note',
          id: `note-${saved.filename}-${Date.now()}`,
          title: saved.title,
          note: saved,
          updatedAt: now,
        });
        return {
          ok: true,
          filename: saved.filename,
          title: saved.title,
          path: `notes/${saved.filename}`,
        };
      }

      case 'list_notes': {
        const notes = await this.notesStore.listNotes();
        this.callbacks.onArtifact({
          kind: 'notes-list',
          id: `notes-list-${Date.now()}`,
          title: `Notes (${notes.length})`,
          notes,
          updatedAt: now,
        });
        return {
          ok: true,
          count: notes.length,
          notes: notes.map((n) => ({
            filename: n.filename,
            title: n.title,
            preview: n.preview,
            updatedAt: n.updatedAt,
          })),
        };
      }

      case 'read_note': {
        const query = String(args.query ?? '');
        const note = await this.notesStore.readNote(query);
        if (!note) {
          const allNotes = await this.notesStore.listNotes();
          return {
            ok: false,
            error: `Note matching "${query}" was not found.`,
            availableNotes: allNotes.map((n) => n.filename),
          };
        }
        this.callbacks.onArtifact({
          kind: 'note',
          id: `note-${note.filename}-${Date.now()}`,
          title: note.title,
          note,
          updatedAt: now,
        });
        return {
          ok: true,
          filename: note.filename,
          title: note.title,
          content: note.content,
        };
      }

      case 'web_search': {
        const query = String(args.query ?? '').trim();
        const language = typeof args.language === 'string' ? args.language : undefined;
        if (!query) {
          return { ok: false, error: 'Missing search query.' };
        }

        this.callbacks.onMoodChanged('thinking');
        const result = await this.runWebSearch(query, language);

        this.callbacks.onArtifact({
          kind: 'search',
          id: `search-${Date.now()}`,
          title: query,
          query,
          markdown: result.markdown,
          sources: result.sources,
          updatedAt: now,
        });

        return {
          ok: !result.error,
          query,
          summary: result.markdown.slice(0, 1200),
          sourceCount: result.sources.length,
          sources: result.sources.slice(0, 6),
          ...(result.error ? { error: result.error } : {}),
        };
      }

      case 'render_mermaid': {
        const title = String(args.title ?? 'Diagram').trim() || 'Diagram';
        const code = String(args.code ?? '').trim();
        const description =
          typeof args.description === 'string' && args.description.trim()
            ? args.description.trim()
            : undefined;

        this.lastMermaid = { title, code, description };
        this.callbacks.onArtifact({
          kind: 'mermaid',
          id: `mermaid-${Date.now()}`,
          title,
          code,
          description,
          updatedAt: now,
        });

        return {
          ok: true,
          title,
          code,
          message:
            'Mermaid diagram rendered in the Artifact Panel. For follow-up edits, update this Mermaid code and call render_mermaid again.',
        };
      }

      case 'generate_image': {
        const prompt = String(args.prompt ?? '').trim();
        const useReferencePhoto = Boolean(args.useReferencePhoto);
        const aspectRatio =
          typeof args.aspectRatio === 'string' ? args.aspectRatio : undefined;

        if (!prompt) {
          return { ok: false, error: 'Missing image prompt.' };
        }

        this.callbacks.onMoodChanged('thinking');

        const referencePhoto = useReferencePhoto
          ? await this.imageStore.getReferencePhoto()
          : null;

        const parts: Part[] = [];
        if (referencePhoto) {
          parts.push({
            inlineData: {
              mimeType: referencePhoto.mimeType,
              data: referencePhoto.buffer.toString('base64'),
            },
          });
          parts.push({
            text: `Using the person in this reference photo as the subject, generate a high-quality image/thumbnail matching this request: ${prompt}`,
          });
        } else {
          parts.push({ text: prompt });
        }

        let generated = await this.generateWithGeminiImage(parts);
        let source: 'gemini' | 'pollinations' = 'gemini';
        let statusNote: string | undefined;

        if (!generated) {
          source = 'pollinations';
          try {
            generated = await this.generateWithPollinations(prompt, aspectRatio);
            statusNote = referencePhoto
              ? 'Generated via Pollinations.ai fallback (Gemini image quota reached).'
              : 'Generated via Pollinations.ai free fallback.';
          } catch (fallbackErr) {
            const msg =
              fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
            const studio = await this.imageStore.getStudioPayload();
            this.callbacks.onArtifact({
              kind: 'studio',
              id: `studio-${Date.now()}`,
              title: 'Image & Thumbnail Studio',
              images: studio.images,
              focusedImageId: null,
              hasReferencePhoto: studio.hasReferencePhoto,
              referenceDataUrl: studio.referenceDataUrl,
              statusNote: `Image generation temporarily busy (${msg}). Please try again in a few seconds.`,
              updatedAt: now,
            });
            return {
              ok: false,
              error: `Both Gemini image quota and Pollinations.ai fallback failed: ${msg}`,
            };
          }
        }

        const saved = await this.imageStore.saveGeneratedImage({
          buffer: generated.buffer,
          mimeType: generated.mimeType,
          prompt,
          source,
          usedReference: Boolean(referencePhoto),
        });

        await this.callbacks.onStudioChanged();
        const studio = await this.imageStore.getStudioPayload();
        this.callbacks.onArtifact({
          kind: 'studio',
          id: `studio-${Date.now()}`,
          title: 'Image & Thumbnail Studio',
          images: studio.images,
          focusedImageId: null,
          hasReferencePhoto: studio.hasReferencePhoto,
          referenceDataUrl: studio.referenceDataUrl,
          statusNote,
          updatedAt: now,
        });

        return {
          ok: true,
          imageId: saved.id,
          position: 1,
          source,
          usedReferencePhoto: Boolean(referencePhoto),
          totalImages: studio.images.length,
          message: `Generated image #${saved.id} and placed it at Position #1 (top-left) in the Image Studio.`,
        };
      }

      case 'edit_image': {
        const imageId = Number(args.imageId ?? 0);
        const instruction = String(args.instruction ?? '').trim();
        const useReferencePhoto = Boolean(args.useReferencePhoto);

        if (!imageId || !instruction) {
          return { ok: false, error: 'Both imageId and edit instruction are required.' };
        }

        const existing = await this.imageStore.getImageById(imageId);
        if (!existing) {
          const all = await this.imageStore.listImages();
          return {
            ok: false,
            error: `Photo #${imageId} was not found.`,
            availableIds: all.map((img) => img.id),
          };
        }

        this.callbacks.onMoodChanged('thinking');
        const referencePhoto = useReferencePhoto
          ? await this.imageStore.getReferencePhoto()
          : null;

        const parts: Part[] = [
          {
            inlineData: {
              mimeType: existing.entry.mimeType,
              data: existing.buffer.toString('base64'),
            },
          },
        ];

        if (referencePhoto) {
          parts.push({
            inlineData: {
              mimeType: referencePhoto.mimeType,
              data: referencePhoto.buffer.toString('base64'),
            },
          });
        }

        parts.push({
          text: `Edit the provided image according to this instruction while keeping the rest of the composition consistent: ${instruction}`,
        });

        let edited = await this.generateWithGeminiImage(parts);
        let source: 'gemini' | 'pollinations' = 'gemini';
        let statusNote: string | undefined;
        const combinedPrompt = `${existing.entry.prompt} — edit: ${instruction}`;

        if (!edited) {
          source = 'pollinations';
          try {
            edited = await this.generateWithPollinations(
              `${existing.entry.prompt}, modified with ${instruction}`,
            );
            statusNote = `Edited #${existing.entry.id} via Pollinations.ai free fallback.`;
          } catch (fallbackErr) {
            const msg =
              fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
            return {
              ok: false,
              error: `Image edit failed on both Gemini and Pollinations.ai: ${msg}`,
            };
          }
        }

        const saved = await this.imageStore.saveGeneratedImage({
          buffer: edited.buffer,
          mimeType: edited.mimeType,
          prompt: combinedPrompt,
          source,
          basedOnId: existing.entry.id,
          usedReference: Boolean(referencePhoto),
        });

        await this.callbacks.onStudioChanged();
        const studio = await this.imageStore.getStudioPayload();
        this.callbacks.onArtifact({
          kind: 'studio',
          id: `studio-${Date.now()}`,
          title: 'Image & Thumbnail Studio',
          images: studio.images,
          focusedImageId: null,
          hasReferencePhoto: studio.hasReferencePhoto,
          referenceDataUrl: studio.referenceDataUrl,
          statusNote,
          updatedAt: now,
        });

        return {
          ok: true,
          newImageId: saved.id,
          editedFromId: existing.entry.id,
          position: 1,
          source,
          message: `Edited photo #${existing.entry.id} and saved the new version as #${saved.id} at Position #1 (top-left).`,
        };
      }

      case 'open_image': {
        const imageId = Number(args.imageId ?? 0);
        const fullScreen = args.fullScreen !== false;
        const studio = await this.imageStore.getStudioPayload();

        if (!fullScreen || imageId <= 0) {
          this.callbacks.onArtifact({
            kind: 'studio',
            id: `studio-${Date.now()}`,
            title: 'Image & Thumbnail Studio',
            images: studio.images,
            focusedImageId: null,
            hasReferencePhoto: studio.hasReferencePhoto,
            referenceDataUrl: studio.referenceDataUrl,
            updatedAt: now,
          });
          return { ok: true, fullScreen: false };
        }

        const matched =
          studio.images.find((img) => img.id === imageId) ??
          (imageId >= 1 && imageId <= studio.images.length ? studio.images[imageId - 1] : null);

        if (!matched) {
          return {
            ok: false,
            error: `Photo #${imageId} not found in the Image Studio.`,
            availableIds: studio.images.map((img) => img.id),
          };
        }

        this.callbacks.onArtifact({
          kind: 'studio',
          id: `studio-open-${matched.id}-${Date.now()}`,
          title: `Photo #${matched.id}`,
          images: studio.images,
          focusedImageId: matched.id,
          hasReferencePhoto: studio.hasReferencePhoto,
          referenceDataUrl: studio.referenceDataUrl,
          updatedAt: now,
        });

        return {
          ok: true,
          imageId: matched.id,
          fullScreen: true,
          prompt: matched.prompt,
        };
      }

      case 'remember_fact': {
        const key = String(args.key ?? '').trim();
        const value = String(args.value ?? '').trim();
        const category =
          typeof args.category === 'string' && args.category.trim()
            ? args.category.trim()
            : 'general';

        if (!key || !value) {
          return { ok: false, error: 'Both key and value are required to remember a fact.' };
        }

        const saved = await this.memoryStore.rememberFact(key, value, category);
        await this.callbacks.onFactsChanged();
        this.callbacks.onToast(`Remembered: ${saved.key}`, 'success');
        return {
          ok: true,
          fact: saved,
          message: `Saved fact "${saved.key}: ${saved.value}" into /data/ricky_memory.db.`,
        };
      }

      case 'recall_facts': {
        const query =
          typeof args.query === 'string' && args.query.trim()
            ? args.query.trim()
            : undefined;
        const facts = await this.memoryStore.recallFacts(query);
        return {
          ok: true,
          count: facts.length,
          facts: facts.map((f) => ({
            id: f.id,
            category: f.category,
            key: f.key,
            value: f.value,
            updatedAt: f.updatedAt,
          })),
        };
      }

      case 'locate_project': {
        const query = String(args.query ?? '').trim();
        this.callbacks.onMoodChanged('thinking');
        const res = await this.projectDoctor.locateProject(query);

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-locate-${Date.now()}`,
          title: res.bestMatch
            ? `Project Doctor: ${res.bestMatch.name}`
            : res.webShortcuts.length > 0
              ? `Web Shortcut (.url): ${res.webShortcuts[0].shortcutName}`
              : `Locate Project: ${query || 'All'}`,
          subtitle: res.bestMatch
            ? `Local code folder · ${res.bestMatch.path} · updated ${res.bestMatch.age}`
            : res.webShortcuts.length > 0
              ? `Browser .url shortcut (not a local code folder)`
              : `Scanned ${res.shortcutsScanned} shortcuts`,
          markdown: res.markdown,
          updatedAt: now,
        });

        return {
          ok: res.ok,
          query: res.query,
          foundLocalCodeFolder: res.foundLocalCodeFolder,
          bestMatch: res.bestMatch
            ? {
                type: 'local-code-folder',
                name: res.bestMatch.name,
                path: res.bestMatch.path,
                matchedVia: res.bestMatch.matchedVia,
                packageName: res.bestMatch.packageName,
                htmlTitle: res.bestMatch.htmlTitle,
                updatedAt: res.bestMatch.updatedAt,
                age: res.bestMatch.age,
                git: res.bestMatch.git,
                topFiles: res.bestMatch.files.slice(0, 20),
              }
            : null,
          webShortcuts: res.webShortcuts,
          appShortcuts: res.appShortcuts.map((sc) => ({
            shortcutName: sc.shortcutName,
            targetPath: sc.targetPath,
            workingDirectory: sc.workingDirectory,
            resolvedProjectDir: sc.resolvedProjectDir,
          })),
          alternatives: res.alternatives,
          nextStepHint: res.bestMatch
            ? `Local code folder found at "${res.bestMatch.path}". Immediately call search_project(projectPath: "${res.bestMatch.path}", checkTimestamps: true) to inspect all subfolders (including backend/ and .github/workflows/) and read_project_file to diagnose it (no Computer Use toggle required).`
            : res.webShortcuts.length > 0
              ? 'Only a .url web shortcut was found (a remote/browser link, NOT a local source code folder). Clearly tell the user this is a web shortcut and list any local code folders if relevant.'
              : 'No matching local code folder was found.',
        };
      }

      case 'read_project_file': {
        const filePath = String(args.filePath ?? '').trim();
        const startLine = typeof args.startLine === 'number' ? args.startLine : 1;
        const endLine = typeof args.endLine === 'number' ? args.endLine : undefined;

        const res = await this.projectDoctor.readProjectFile(filePath, startLine, endLine);
        if (!res.ok) {
          return { ok: false, filePath: res.filePath, error: res.error };
        }

        const ext = res.filePath.split('.').pop()?.toLowerCase() ?? '';
        const lang = /^[a-z0-9]+$/.test(ext) ? ext : '';
        const md = [
          `- **File**: \`${res.filePath}\``,
          `- **Lines**: ${res.startLine}–${res.endLine} of ${res.totalLines} · **Modified**: ${res.age} (\`${res.updatedAt}\`)`,
          ...(res.maskedSecrets ? ['- *Sensitive `.env` values were masked automatically.*'] : []),
          '',
          `\`\`\`${lang}`,
          res.numberedContent,
          '```',
        ].join('\n');

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-read-${Date.now()}`,
          title: res.filePath.split(/[\\/]/).pop() || 'Project File',
          subtitle: `${res.filePath} · L${res.startLine}-${res.endLine}`,
          markdown: md,
          updatedAt: now,
        });

        return {
          ok: true,
          filePath: res.filePath,
          startLine: res.startLine,
          endLine: res.endLine,
          totalLines: res.totalLines,
          updatedAt: res.updatedAt,
          age: res.age,
          content: res.numberedContent.slice(0, 12_000),
        };
      }

      case 'search_project': {
        const projectPath =
          typeof args.projectPath === 'string' && args.projectPath.trim()
            ? args.projectPath.trim()
            : undefined;
        const query =
          typeof args.query === 'string' && args.query.trim()
            ? args.query.trim()
            : undefined;
        const checkTimestamps = args.checkTimestamps !== false;
        const maxResults =
          typeof args.maxResults === 'number' ? args.maxResults : 30;

        this.callbacks.onMoodChanged('thinking');
        const res = await this.projectDoctor.searchProject({
          projectPath,
          query,
          checkTimestamps,
          maxResults,
        });

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-search-${Date.now()}`,
          title: query ? `Project Search: ${query}` : 'Project Doctor Audit',
          subtitle: `${res.projectPath} · ${res.filesScanned} files scanned`,
          markdown: res.markdown,
          updatedAt: now,
        });

        return {
          ok: res.ok,
          projectPath: res.projectPath,
          query: res.query,
          filesScanned: res.filesScanned,
          backendFiles: res.backendFiles.slice(0, 30),
          workflowFiles: res.workflowFiles.slice(0, 20),
          hitCount: res.hits.length,
          hits: res.hits.slice(0, 20),
          dataTimestamps: res.dataTimestamps.slice(0, 15),
          errorSignals: res.errorSignals.slice(0, 10),
          ...(res.error ? { error: res.error } : {}),
        };
      }

      case 'patch_project_file': {
        const normalized = normalizePatchToolArgs(args);
        const filePath = String(normalized.filePath ?? '').trim();
        const startLine =
          typeof normalized.startLine === 'number' ? normalized.startLine : undefined;
        const endLine =
          typeof normalized.endLine === 'number' ? normalized.endLine : undefined;
        const operation = normalized.operation as
          | 'replace'
          | 'append'
          | 'overwrite'
          | 'full_file'
          | undefined;
        const target =
          typeof normalized.target === 'string' ? normalized.target : undefined;
        const replacement =
          typeof normalized.replacement === 'string' ? normalized.replacement : undefined;
        const content =
          typeof normalized.content === 'string' ? normalized.content : undefined;
        const replaceAll = Boolean(normalized.replaceAll);
        const summary =
          typeof normalized.summary === 'string' && normalized.summary.trim()
            ? normalized.summary.trim()
            : undefined;

        this.callbacks.onMoodChanged('focused');
        const prepared = await this.projectDoctor.patchProjectFile({
          filePath,
          startLine,
          endLine,
          operation,
          target,
          replacement,
          content,
          replaceAll,
          summary,
        });

        if (!prepared.ok) {
          return {
            ok: false,
            filePath: prepared.filePath,
            error: prepared.error,
          };
        }

        const shortName = prepared.filePath.split(/[\\/]/).pop() || prepared.filePath;
        const diffArtifactId = `diff-${Date.now()}`;

        // Dual-Brain Shadow Auditor: audit diff with local Ollama (qwen2.5-coder:3b) or fast fallback BEFORE rendering
        const shadowAudit = await this.shadowAuditor.auditPatch(prepared);

        const emitDiff = (status: 'pending' | 'applied' | 'cancelled') => {
          this.callbacks.onArtifact({
            kind: 'diff',
            id: diffArtifactId,
            title: `Patch: ${shortName}`,
            filePath: prepared.filePath,
            backupPath: prepared.backupPath,
            summary: prepared.summary,
            status,
            beforeSnippet: prepared.beforeSnippet,
            afterSnippet: prepared.afterSnippet,
            startLine: prepared.startLine,
            matchCount: prepared.matchCount,
            shadowAudit,
            updatedAt: new Date().toISOString(),
          });
        };

        // Render Shadow-Audited Before/After diff immediately so the user can review before confirming
        emitDiff('pending');

        const pending = this.guardrailManager.stageAction({
          toolName: 'patch_project_file',
          command: `Patch ${shortName} (L${prepared.startLine}) · Backup → .ricky_backups/`,
          reason:
            shadowAudit.status === 'warning'
              ? `⚠ Shadow Audit Warning (${shadowAudit.auditor}): ${shadowAudit.summary}`
              : `${prepared.summary} · Shadow Audited (${shadowAudit.auditor})`,
          onConfirm: async () => {
            const applied = await this.projectDoctor.applyPreparedPatch(prepared);
            if (!applied.ok) {
              emitDiff('cancelled');
              this.callbacks.onToast(`Patch failed: ${applied.error ?? 'write error'}`, 'warn');
              return {
                ok: false,
                summary: applied.error ?? 'Failed to apply patch.',
              };
            }
            emitDiff('applied');
            this.callbacks.onToast(
              `Patched ${shortName} · Backup saved in .ricky_backups/`,
              'success',
            );
            return {
              ok: true,
              summary: `Patched ${applied.filePath} (backup saved to ${applied.backupPath}).`,
            };
          },
          onCancel: async () => {
            emitDiff('cancelled');
            this.callbacks.onToast(`Cancelled patch to ${shortName}`, 'info');
          },
        });

        return {
          ok: false,
          pendingConfirmation: true,
          approvalId: pending.id,
          filePath: prepared.filePath,
          backupPath: prepared.backupPath,
          matchCount: prepared.matchCount,
          startLine: prepared.startLine,
          shadowAudit,
          message:
            shadowAudit.status === 'warning'
              ? `Prepared Before/After diff with a Shadow Audit warning (${shadowAudit.summary}). Warn the user and ask them to click Confirm/Cancel or say "confirm"/"تأكيد" or "cancel"/"إلغاء".`
              : `Prepared Shadow-Audited (${shadowAudit.auditor}) Before/After diff in the Artifact Panel and paused before writing to disk. Ask the user to review and click Confirm/Cancel or say "confirm"/"تأكيد" or "cancel"/"إلغاء".`,
        };
      }

      case 'check_scheduled_tasks': {
        const projectPath =
          typeof args.projectPath === 'string' && args.projectPath.trim()
            ? args.projectPath.trim()
            : undefined;
        const query =
          typeof args.query === 'string' && args.query.trim()
            ? args.query.trim()
            : undefined;
        const rawAction = String(args.action ?? 'inspect').toLowerCase();
        const taskName =
          typeof args.taskName === 'string' && args.taskName.trim()
            ? args.taskName.trim()
            : '';
        const taskPath =
          typeof args.taskPath === 'string' && args.taskPath.trim()
            ? args.taskPath.trim()
            : '\\';

        // Guarded re-enable or manual run of a Windows Scheduled Task
        if (
          rawAction === 'enable' ||
          rawAction === 'run' ||
          rawAction === 'enable_and_run'
        ) {
          if (!taskName) {
            return {
              ok: false,
              error: 'taskName is required to enable or run a scheduled task. Run action="inspect" first to list exact task names.',
            };
          }

          const action = rawAction;
          const cmdLabel =
            action === 'enable'
              ? `Enable-ScheduledTask -TaskName "${taskName}"`
              : action === 'run'
                ? `Start-ScheduledTask -TaskName "${taskName}"`
                : `Enable & Start ScheduledTask "${taskName}"`;

          const pending = this.guardrailManager.stageAction({
            toolName: 'check_scheduled_tasks',
            command: cmdLabel,
            reason: `Modifies or triggers Windows Scheduled Task "${taskName}" — confirmation required.`,
            onConfirm: async () => {
              const execRes = await this.projectDoctor.executeScheduledTaskAction({
                taskName,
                taskPath,
                action,
              });
              const refreshed = await this.projectDoctor.checkScheduledTasks({
                projectPath,
                query: query || taskName,
              });
              this.callbacks.onArtifact({
                kind: 'markdown',
                id: `doctor-task-run-${Date.now()}`,
                title: execRes.ok
                  ? `Task Synced: ${taskName}`
                  : `Task Action Failed: ${taskName}`,
                subtitle: execRes.ok
                  ? `State: ${execRes.newState ?? 'Ready'} · Result: ${execRes.lastTaskResultHex ?? '0x0'}`
                  : execRes.error,
                markdown: refreshed.markdown,
                updatedAt: new Date().toISOString(),
              });
              this.callbacks.onToast(
                execRes.ok
                  ? `Scheduled task "${taskName}" ${action.replace(/_/g, ' ')} succeeded`
                  : `Scheduled task failed: ${execRes.error ?? 'error'}`,
                execRes.ok ? 'success' : 'warn',
              );
              return {
                ok: execRes.ok,
                summary: execRes.ok
                  ? `Task "${taskName}" updated (${execRes.newState}, result ${execRes.lastTaskResultHex}).`
                  : execRes.error ?? 'Scheduled task action failed.',
              };
            },
            onCancel: async () => {
              this.callbacks.onToast(`Cancelled task action for "${taskName}"`, 'info');
            },
          });

          return {
            ok: false,
            pendingConfirmation: true,
            approvalId: pending.id,
            taskName,
            taskPath,
            action,
            message:
              'Paused scheduled task action for confirmation. Ask the user to click Confirm/Cancel or say "confirm" / "تأكيد" or "cancel" / "إلغاء".',
          };
        }

        // Default: read-only inspection of Windows Task Scheduler + running processes
        this.callbacks.onMoodChanged('thinking');
        const res = await this.projectDoctor.checkScheduledTasks({ projectPath, query });
        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-tasks-${Date.now()}`,
          title: `Task Scheduler: ${res.query}`,
          subtitle: `${res.tasks.length} tasks (${res.issuesFound} issues) · ${res.processes.length} processes`,
          markdown: res.markdown,
          updatedAt: now,
        });

        return {
          ok: res.ok,
          projectPath: res.projectPath,
          taskCount: res.tasks.length,
          issuesFound: res.issuesFound,
          tasks: res.tasks.slice(0, 15),
          processes: res.processes.slice(0, 15),
          ...(res.error ? { error: res.error } : {}),
        };
      }

      case 'verify_project_run': {
        const projectPath =
          typeof args.projectPath === 'string' && args.projectPath.trim()
            ? args.projectPath.trim()
            : undefined;
        const command =
          typeof args.command === 'string' && args.command.trim()
            ? args.command.trim()
            : undefined;
        const timeoutMs =
          typeof args.timeoutMs === 'number' ? args.timeoutMs : 25_000;
        const autoRollbackOnFailure = args.autoRollbackOnFailure !== false;

        this.callbacks.onMoodChanged('focused');
        const res = await this.projectDoctor.verifyProjectRun({
          projectPath,
          command,
          timeoutMs,
          autoRollbackOnFailure,
        });

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `doctor-verify-${Date.now()}`,
          title: res.ok
            ? 'Verification Passed'
            : res.rolledBack
              ? 'Verification Failed · Auto-Rolled Back'
              : 'Verification Failed',
          subtitle: `${res.command || 'auto'} · exit ${res.exitCode} · ${res.refreshedFiles.length} refreshed`,
          markdown: res.markdown,
          updatedAt: now,
        });

        if (res.rolledBack && res.rollbackFile) {
          const shortName = res.rollbackFile.split(/[\\/]/).pop() || res.rollbackFile;
          this.callbacks.onToast(
            `Run failed · Auto-rolled back ${shortName} from .ricky_backups/`,
            'warn',
          );
        } else if (res.ok && res.refreshedFiles.length > 0) {
          this.callbacks.onToast(
            `Verified · ${res.refreshedFiles.length} data file(s) refreshed to FRESH`,
            'success',
          );
        }

        return {
          ok: res.ok,
          projectPath: res.projectPath,
          command: res.command,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          refreshedFiles: res.refreshedFiles,
          stillStaleFiles: res.stillStaleFiles,
          rolledBack: res.rolledBack,
          rollbackFile: res.rollbackFile,
          rollbackBackup: res.rollbackBackup,
          stdout: res.stdout.slice(0, 2500),
          stderr: res.stderr.slice(0, 1500),
          ...(res.error ? { error: res.error } : {}),
        };
      }

      case 'display_artifact': {
        const kind = String(args.kind ?? 'markdown');
        const title = String(args.title ?? 'Artifact');

        if (kind === 'chart') {
          const rawData = Array.isArray(args.data) ? args.data : [];
          const data: ChartPoint[] = rawData
            .filter(
              (item): item is Record<string, unknown> =>
                typeof item === 'object' && item !== null,
            )
            .map((item) => ({
              label: String(item.label ?? ''),
              value: Number(item.value ?? 0),
              color: typeof item.color === 'string' ? item.color : undefined,
            }));

          const rawType = String(args.chartType ?? 'bar');
          const chartType: 'bar' | 'line' | 'pie' =
            rawType === 'line' || rawType === 'pie' ? rawType : 'bar';

          this.callbacks.onArtifact({
            kind: 'chart',
            id: `chart-${Date.now()}`,
            title,
            chartType,
            data,
            unit: typeof args.unit === 'string' ? args.unit : undefined,
            summary: typeof args.summary === 'string' ? args.summary : undefined,
            updatedAt: now,
          });
          return { ok: true, displayed: 'chart', title, points: data.length };
        }

        if (kind === 'image') {
          const imageUrl = String(args.imageUrl ?? '');
          this.callbacks.onArtifact({
            kind: 'image',
            id: `image-${Date.now()}`,
            title,
            imageUrl,
            caption: typeof args.caption === 'string' ? args.caption : undefined,
            updatedAt: now,
          });
          return { ok: true, displayed: 'image', title };
        }

        this.callbacks.onArtifact({
          kind: 'markdown',
          id: `md-${Date.now()}`,
          title,
          subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
          markdown: String(args.markdown ?? ''),
          updatedAt: now,
        });
        return { ok: true, displayed: 'markdown', title };
      }

      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  }
}
