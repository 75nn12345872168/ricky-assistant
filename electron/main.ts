import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  type MenuItemConstructorOptions,
  type Rectangle,
} from 'electron';
import dotenv from 'dotenv';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IPC_CHANNELS,
  VALID_MOODS,
  VALID_THEMES,
  type ArtifactItem,
  type InitialAppPayload,
  type Mood,
  type OpsPulseSummary,
  type RickyStateSnapshot,
  type SaveSettingsInput,
  type ThemeName,
  type ToastNotification,
  type WindowAction,
} from '../shared/ipc';
import { DEFAULT_LIVE_MODELS, GeminiLiveService } from './geminiLiveService';
import { GuardrailManager } from './guardrails';
import { ImageStore } from './imageStore';
import { KeyManager } from './keyManager';
import { MemoryStore } from './memoryStore';
import { NotesStore } from './notesStore';
import { ProjectDoctor } from './projectDoctor';
import { probeOllama, SettingsManager } from './settingsManager';
import { ShadowAuditor } from './shadowAuditor';
import { capturePrimaryScreen } from './windowsControl';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, '..');
const dataRoot = app.isPackaged ? app.getPath('userData') : projectRoot;

// Load API keys & preferences from writable dataRoot .env (userData when packaged, projectRoot in dev)
dotenv.config({ path: join(dataRoot, '.env') });

const FULL_MIN_WIDTH = 920;
const FULL_MIN_HEIGHT = 580;
const MINI_WIDTH = 320;
const MINI_HEIGHT = 140;
const MINI_MARGIN = 18;

let mainWindow: BrowserWindow | null = null;
let savedNormalBounds: Rectangle | null = null;
let savedWasMaximized = false;

const notesStore = new NotesStore(dataRoot);
const imageStore = new ImageStore(dataRoot);
const memoryStore = new MemoryStore(dataRoot);
const settingsManager = new SettingsManager(dataRoot);
const projectDoctor = new ProjectDoctor(app.isPackaged ? app.getPath('home') : projectRoot);
const guardrailManager = new GuardrailManager((pending) => {
  sendToRenderer(IPC_CHANNELS.EVT_GUARDRAIL_PENDING, pending);
});

let latestOpsPulse: OpsPulseSummary | null = null;
let startupPulseScheduled = false;

function sendToast(message: string, tone: ToastNotification['tone'] = 'info'): void {
  const payload: ToastNotification = {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    message,
    tone,
  };
  sendToRenderer(IPC_CHANNELS.EVT_TOAST, payload);
}

const keyManager = new KeyManager({
  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiBackupKeys: process.env.GEMINI_BACKUP_KEYS,
  openRouterApiKey: process.env.OPENROUTER_API_KEY,
  onEvent: (event) => {
    broadcastState({ activeKeyLabel: event.activeKeyLabel });
    sendToast(event.message, event.tone);
  },
});

const initialKeyStatus = keyManager.getStatus();
const shadowAuditor = new ShadowAuditor(settingsManager, keyManager);

let currentState: RickyStateSnapshot = {
  connectionState: 'disconnected',
  model: process.env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_LIVE_MODELS[0],
  mood: 'neutral',
  theme: 'obsidian',
  computerUseMode: false,
  miniMode: false,
  hasApiKey: keyManager.hasGeminiKey(),
  activeKeyLabel: initialKeyStatus.activeKeyLabel,
  geminiKeyCount: initialKeyStatus.totalGeminiKeys,
  hasOpenRouterKey: initialKeyStatus.hasOpenRouterKey,
  statusMessage: keyManager.hasGeminiKey() ? 'Offline' : 'Missing GEMINI_API_KEY in .env',
};

let currentArtifact: ArtifactItem = {
  kind: 'menu',
  id: 'initial-menu',
  title: 'Capability Menu',
  updatedAt: new Date().toISOString(),
};

function sendToRenderer(channel: string, payload?: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (payload === undefined) {
    mainWindow.webContents.send(channel);
  } else {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcastState(patch: Partial<RickyStateSnapshot>): void {
  currentState = { ...currentState, ...patch };
  sendToRenderer(IPC_CHANNELS.EVT_STATE_CHANGE, currentState);
}

function broadcastArtifact(artifact: ArtifactItem, recordHistory = true): void {
  currentArtifact = artifact;
  sendToRenderer(IPC_CHANNELS.EVT_ARTIFACT_UPDATE, artifact);
  if (recordHistory) {
    void memoryStore.recordArtifact(artifact).then(async (recorded) => {
      if (recorded) {
        await broadcastHistoryUpdate();
      }
    });
  }
}

async function broadcastStudioUpdate(): Promise<void> {
  const studio = await imageStore.getStudioPayload();
  sendToRenderer(IPC_CHANNELS.EVT_STUDIO_UPDATED, studio);
}

async function broadcastHistoryUpdate(): Promise<void> {
  const history = await memoryStore.searchHistory();
  sendToRenderer(IPC_CHANNELS.EVT_HISTORY_UPDATED, history);
}

async function broadcastFactsUpdate(): Promise<void> {
  const facts = await memoryStore.recallFacts();
  sendToRenderer(IPC_CHANNELS.EVT_FACTS_UPDATED, facts);
}

function applyMiniMode(targetEnabled?: boolean): boolean {
  const next = typeof targetEnabled === 'boolean' ? targetEnabled : !currentState.miniMode;
  if (!mainWindow || mainWindow.isDestroyed()) {
    broadcastState({ miniMode: next });
    return next;
  }

  if (next === currentState.miniMode) {
    if (next) {
      mainWindow.setAlwaysOnTop(true, 'floating');
    }
    return next;
  }

  if (next) {
    savedWasMaximized = mainWindow.isMaximized();
    if (savedWasMaximized) {
      mainWindow.unmaximize();
    }
    savedNormalBounds = mainWindow.getBounds();

    const { workArea } = screen.getPrimaryDisplay();
    const x = Math.round(workArea.x + workArea.width - MINI_WIDTH - MINI_MARGIN);
    const y = Math.round(workArea.y + workArea.height - MINI_HEIGHT - MINI_MARGIN);

    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(MINI_WIDTH, MINI_HEIGHT);
    mainWindow.setBounds({ x, y, width: MINI_WIDTH, height: MINI_HEIGHT }, true);
    mainWindow.setResizable(false);
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.setSkipTaskbar(false);
  } else {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(FULL_MIN_WIDTH, FULL_MIN_HEIGHT);

    if (savedNormalBounds) {
      mainWindow.setBounds(savedNormalBounds, true);
    } else {
      mainWindow.setSize(1280, 760, true);
      mainWindow.center();
    }
    if (savedWasMaximized) {
      mainWindow.maximize();
    }
  }

  broadcastState({ miniMode: next });
  return next;
}

const liveService = new GeminiLiveService(
  keyManager,
  projectRoot,
  notesStore,
  imageStore,
  memoryStore,
  guardrailManager,
  projectDoctor,
  settingsManager,
  shadowAuditor,
  {
    onConnectionChange: (connectionState, model, statusMessage, error) => {
      broadcastState({
        connectionState,
        model,
        statusMessage,
        error,
        activeKeyLabel: keyManager.getStatus().activeKeyLabel,
      });
    },
    onAudioChunk: (base64Pcm24k) => {
      sendToRenderer(IPC_CHANNELS.EVT_AUDIO_CHUNK, base64Pcm24k);
    },
    onInterrupted: () => {
      sendToRenderer(IPC_CHANNELS.EVT_INTERRUPTED);
    },
    onTurnComplete: () => {
      if (currentState.mood === 'thinking') {
        broadcastState({ mood: 'neutral' });
      }
      sendToRenderer(IPC_CHANNELS.EVT_TURN_COMPLETE);
    },
    onMoodChanged: (mood) => {
      broadcastState({ mood });
    },
    onThemeChanged: (theme) => {
      broadcastState({ theme });
    },
    onArtifact: (artifact) => {
      broadcastArtifact(artifact);
    },
    onNotesChanged: async () => {
      const notes = await notesStore.listNotes();
      sendToRenderer(IPC_CHANNELS.EVT_NOTES_UPDATED, notes);
    },
    onStudioChanged: async () => {
      await broadcastStudioUpdate();
    },
    onFactsChanged: async () => {
      await broadcastFactsUpdate();
    },
    onTranscript: (entry) => {
      sendToRenderer(IPC_CHANNELS.EVT_TRANSCRIPT, entry);
    },
    onToast: (message, tone) => {
      sendToast(message, tone);
    },
    isComputerUseEnabled: () => currentState.computerUseMode,
    setMiniMode: (enabled) => applyMiniMode(enabled),
    blurWindowForTyping: () => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
        mainWindow.blur();
      }
    },
  },
);

async function detectAlertLanguage(): Promise<'ar' | 'fr' | 'en'> {
  const pref = settingsManager.getPreferredLanguage();
  if (pref !== 'auto') return pref;

  try {
    const facts = await memoryStore.recallFacts(undefined, 20);
    const combined = facts.map((f) => `${f.key} ${f.value}`).join(' ');
    if (/[\u0600-\u06FF]|arabic|عربي|العربية/i.test(combined)) return 'ar';
    if (/french|français|francais/i.test(combined)) return 'fr';
  } catch {
    // Ignore memory lookup errors
  }

  const locale = (app.getLocale() || '').toLowerCase();
  if (locale.startsWith('ar')) return 'ar';
  if (locale.startsWith('fr')) return 'fr';
  return 'en';
}

function formatOpsPulseAlert(pulse: OpsPulseSummary, lang: 'ar' | 'fr' | 'en'): string {
  const stale = pulse.staleProjects.length;
  const tasks = pulse.failingTasks.length;

  if (lang === 'ar') {
    const parts: string[] = [];
    if (stale > 0) parts.push(`${stale} مشروع ببيانات قديمة`);
    if (tasks > 0) parts.push(`${tasks} مهمة مجدولة متوقفة أو فاشلة`);
    return `نبض المشاريع: تم رصد ${parts.join(' و ')} — اضغط على Pulse للتفاصيل.`;
  }

  if (lang === 'fr') {
    const parts: string[] = [];
    if (stale > 0) parts.push(`${stale} projet(s) avec données obsolètes`);
    if (tasks > 0) parts.push(`${tasks} tâche(s) planifiée(s) en échec/désactivée(s)`);
    return `Ops Pulse : ${parts.join(' et ')} détecté(s) — cliquez sur Pulse pour voir le rapport.`;
  }

  const parts: string[] = [];
  if (stale > 0) parts.push(`${stale} project(s) with stale data`);
  if (tasks > 0) parts.push(`${tasks} failing/disabled scheduled job(s)`);
  return `Ops Pulse: Detected ${parts.join(' & ')} — click Pulse for details.`;
}

async function executeOpsPulse(notifyOnIssues: boolean): Promise<OpsPulseSummary> {
  const pulse = await projectDoctor.runStartupOpsPulse();
  latestOpsPulse = pulse;
  sendToRenderer(IPC_CHANNELS.EVT_OPS_PULSE, pulse);

  if (notifyOnIssues && pulse.status === 'attention') {
    const lang = await detectAlertLanguage();
    const alertText = formatOpsPulseAlert(pulse, lang);
    sendToast(alertText, 'warn');
    sendToRenderer(IPC_CHANNELS.EVT_TRANSCRIPT, {
      id: `pulse-${Date.now()}`,
      role: 'ricky',
      text: alertText,
      timestamp: new Date().toISOString(),
    });
  }

  return pulse;
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: FULL_MIN_WIDTH,
    minHeight: FULL_MIN_HEIGHT,
    backgroundColor: '#090b0f',
    title: 'Ricky — AI Voice Companion',
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    console.log('[main] Window ready-to-show');
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Right-click Cut/Copy/Paste/Select All context menu
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    const template: MenuItemConstructorOptions[] = params.isEditable
      ? [
          { role: 'cut', enabled: params.editFlags.canCut },
          { role: 'copy', enabled: params.editFlags.canCopy },
          { role: 'paste', enabled: params.editFlags.canPaste },
          { type: 'separator' },
          { role: 'selectAll', enabled: params.editFlags.canSelectAll },
        ]
      : [
          {
            role: 'copy',
            enabled: params.selectionText.trim().length > 0 || params.editFlags.canCopy,
          },
          { role: 'selectAll' },
        ];

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: mainWindow });
  });

  // Ensure Ctrl+C / Ctrl+V / Ctrl+X / Ctrl+A (and Undo/Redo) always work in the frameless window
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt || !(input.control || input.meta)) {
      return;
    }
    const key = input.key.toLowerCase();
    const wc = mainWindow?.webContents;
    if (!wc) return;

    if (key === 'c') {
      wc.copy();
      event.preventDefault();
    } else if (key === 'v') {
      wc.paste();
      event.preventDefault();
    } else if (key === 'x') {
      wc.cut();
      event.preventDefault();
    } else if (key === 'a') {
      wc.selectAll();
      event.preventDefault();
    } else if (key === 'z') {
      if (input.shift) {
        wc.redo();
      } else {
        wc.undo();
      }
      event.preventDefault();
    } else if (key === 'y') {
      wc.redo();
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[main] Renderer did-finish-load:', mainWindow?.webContents.getURL());
    if (!startupPulseScheduled) {
      startupPulseScheduled = true;
      setTimeout(() => {
        void executeOpsPulse(true).catch((err) => {
          console.warn('[OpsPulse] Startup audit skipped:', err instanceof Error ? err.message : err);
        });
      }, 2200);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[main] Renderer did-fail-load:', errorCode, errorDescription, validatedURL);
  });

  mainWindow.webContents.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') {
      console.error(
        `[renderer:${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`,
      );
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(join(projectRoot, 'dist', 'index.html'));
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, async (): Promise<InitialAppPayload> => {
    const [notes, studio, history, facts, settings] = await Promise.all([
      notesStore.listNotes(),
      imageStore.getStudioPayload(),
      memoryStore.searchHistory(),
      memoryStore.recallFacts(),
      settingsManager.getView(false),
    ]);
    return {
      state: currentState,
      artifact: currentArtifact,
      notes,
      studio,
      history,
      facts,
      pendingGuardrail: guardrailManager.getPending(),
      opsPulse: latestOpsPulse,
      settings,
    };
  });

  ipcMain.handle(IPC_CHANNELS.CONNECT_VOICE, async () => {
    return liveService.connect();
  });

  ipcMain.handle(IPC_CHANNELS.DISCONNECT_VOICE, async () => {
    await liveService.disconnect();
    return { ok: true };
  });

  ipcMain.on(IPC_CHANNELS.SEND_AUDIO_CHUNK, (_event, base64Pcm16k: string) => {
    if (typeof base64Pcm16k === 'string' && base64Pcm16k.length > 0) {
      liveService.sendAudioChunk(base64Pcm16k);
    }
  });

  ipcMain.on(IPC_CHANNELS.SEND_SCREEN_FRAME, (_event, base64Jpeg: string) => {
    if (
      currentState.computerUseMode &&
      typeof base64Jpeg === 'string' &&
      base64Jpeg.length > 0
    ) {
      liveService.sendScreenFrame(base64Jpeg);
    }
  });

  ipcMain.handle(IPC_CHANNELS.SEND_TEXT_COMMAND, async (_event, text: string) => {
    return liveService.sendTextCommand(String(text ?? ''));
  });

  ipcMain.handle(IPC_CHANNELS.SET_MOOD, async (_event, mood: Mood) => {
    if (VALID_MOODS.includes(mood)) {
      broadcastState({ mood });
    }
  });

  ipcMain.handle(IPC_CHANNELS.SET_THEME, async (_event, theme: ThemeName) => {
    if (VALID_THEMES.includes(theme)) {
      broadcastState({ theme });
    }
  });

  ipcMain.handle(IPC_CHANNELS.SET_COMPUTER_USE, async (_event, enabled: boolean) => {
    const next = Boolean(enabled);
    broadcastState({
      computerUseMode: next,
      mood: next ? 'focused' : currentState.mood === 'focused' ? 'neutral' : currentState.mood,
    });
    return { ok: true, enabled: next };
  });

  ipcMain.handle(IPC_CHANNELS.TOGGLE_MINI_MODE, async (_event, enabled?: boolean) => {
    const miniMode = applyMiniMode(typeof enabled === 'boolean' ? enabled : undefined);
    return { ok: true, miniMode };
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CONTROL, async (_event, action: WindowAction) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') {
      mainWindow.minimize();
    } else if (action === 'maximize') {
      if (currentState.miniMode) {
        applyMiniMode(false);
      } else if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    } else if (action === 'close') {
      mainWindow.close();
    }
  });

  ipcMain.handle(IPC_CHANNELS.CAPTURE_SCREEN_PREVIEW, async () => {
    const cap = await capturePrimaryScreen(1024, 576, 72);
    if (!cap.ok || !cap.base64Jpeg || !cap.dataUrl) {
      return { ok: false, error: cap.error || 'Screen capture failed.' };
    }

    if (currentState.computerUseMode && liveService.isConnected()) {
      liveService.sendScreenFrame(cap.base64Jpeg);
    }

    return { ok: true, dataUrl: cap.dataUrl };
  });

  ipcMain.handle(IPC_CHANNELS.SHOW_MENU, async () => {
    broadcastArtifact({
      kind: 'menu',
      id: `menu-${Date.now()}`,
      title: 'Capability Menu',
      updatedAt: new Date().toISOString(),
    });
  });

  ipcMain.handle(IPC_CHANNELS.LIST_NOTES, async () => {
    const notes = await notesStore.listNotes();
    sendToRenderer(IPC_CHANNELS.EVT_NOTES_UPDATED, notes);
    return notes;
  });

  ipcMain.handle(IPC_CHANNELS.READ_NOTE, async (_event, filename: string) => {
    const note = await notesStore.readNote(String(filename ?? ''));
    if (note) {
      broadcastArtifact({
        kind: 'note',
        id: `note-${note.filename}-${Date.now()}`,
        title: note.title,
        note,
        updatedAt: new Date().toISOString(),
      });
    }
    return note;
  });

  ipcMain.handle(IPC_CHANNELS.SAVE_NOTE, async (_event, title: string, content: string) => {
    const saved = await notesStore.saveNote(String(title ?? ''), String(content ?? ''));
    const notes = await notesStore.listNotes();
    sendToRenderer(IPC_CHANNELS.EVT_NOTES_UPDATED, notes);
    broadcastArtifact({
      kind: 'note',
      id: `note-${saved.filename}-${Date.now()}`,
      title: saved.title,
      note: saved,
      updatedAt: new Date().toISOString(),
    });
    return saved;
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_NOTE, async (_event, filename: string) => {
    const ok = await notesStore.deleteNote(String(filename ?? ''));
    const notes = await notesStore.listNotes();
    sendToRenderer(IPC_CHANNELS.EVT_NOTES_UPDATED, notes);
    if (currentArtifact.kind === 'note' && currentArtifact.note.filename === filename) {
      broadcastArtifact({
        kind: 'notes-list',
        id: `notes-list-${Date.now()}`,
        title: `Notes (${notes.length})`,
        notes,
        updatedAt: new Date().toISOString(),
      });
    }
    return ok;
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_EXTERNAL_URL, async (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle(IPC_CHANNELS.LIST_STUDIO_IMAGES, async () => {
    const studio = await imageStore.getStudioPayload();
    sendToRenderer(IPC_CHANNELS.EVT_STUDIO_UPDATED, studio);
    return studio;
  });

  ipcMain.handle(IPC_CHANNELS.UPLOAD_REFERENCE_PHOTO, async () => {
    try {
      const dialogOptions: Electron.OpenDialogOptions = {
        title: 'Select Reference Photo for Ricky Image Studio',
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      };

      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || result.filePaths.length === 0) {
        const current = await imageStore.getStudioPayload();
        return {
          ok: false,
          hasReferencePhoto: current.hasReferencePhoto,
          referenceDataUrl: current.referenceDataUrl,
        };
      }

      const selectedPath = result.filePaths[0];
      const img = nativeImage.createFromPath(selectedPath);
      if (img.isEmpty()) {
        return {
          ok: false,
          hasReferencePhoto: false,
          referenceDataUrl: null,
          error: 'Could not decode selected image file.',
        };
      }

      const pngBuffer = img.toPNG();
      const referenceDataUrl = await imageStore.saveReferencePhoto(pngBuffer);
      await broadcastStudioUpdate();

      if (currentArtifact.kind === 'studio') {
        const studio = await imageStore.getStudioPayload();
        broadcastArtifact({
          ...currentArtifact,
          images: studio.images,
          hasReferencePhoto: studio.hasReferencePhoto,
          referenceDataUrl: studio.referenceDataUrl,
          statusNote: 'Reference photo saved to /assets/reference.png',
          updatedAt: new Date().toISOString(),
        });
      }

      return { ok: true, hasReferencePhoto: true, referenceDataUrl };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        hasReferencePhoto: false,
        referenceDataUrl: null,
        error: message,
      };
    }
  });

  ipcMain.handle(IPC_CHANNELS.REMOVE_REFERENCE_PHOTO, async () => {
    await imageStore.removeReferencePhoto();
    await broadcastStudioUpdate();
    if (currentArtifact.kind === 'studio') {
      const studio = await imageStore.getStudioPayload();
      broadcastArtifact({
        ...currentArtifact,
        images: studio.images,
        hasReferencePhoto: false,
        referenceDataUrl: null,
        statusNote: 'Reference photo removed.',
        updatedAt: new Date().toISOString(),
      });
    }
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_STUDIO_IMAGE, async (_event, imageId: number) => {
    const ok = await imageStore.deleteImage(Number(imageId));
    await broadcastStudioUpdate();
    if (currentArtifact.kind === 'studio') {
      const studio = await imageStore.getStudioPayload();
      broadcastArtifact({
        ...currentArtifact,
        images: studio.images,
        focusedImageId:
          currentArtifact.focusedImageId === imageId ? null : currentArtifact.focusedImageId,
        hasReferencePhoto: studio.hasReferencePhoto,
        referenceDataUrl: studio.referenceDataUrl,
        updatedAt: new Date().toISOString(),
      });
    }
    return ok;
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_STUDIO_IMAGE, async (_event, imageId: number | null) => {
    const studio = await imageStore.getStudioPayload();
    broadcastArtifact(
      {
        kind: 'studio',
        id: `studio-${Date.now()}`,
        title: imageId ? `Photo #${imageId}` : 'Image & Thumbnail Studio',
        images: studio.images,
        focusedImageId: imageId,
        hasReferencePhoto: studio.hasReferencePhoto,
        referenceDataUrl: studio.referenceDataUrl,
        updatedAt: new Date().toISOString(),
      },
      false,
    );
  });

  ipcMain.handle(IPC_CHANNELS.SEARCH_HISTORY, async (_event, query?: string) => {
    return memoryStore.searchHistory(typeof query === 'string' ? query : undefined);
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_HISTORY_ITEM, async (_event, historyId: number) => {
    const artifact = await memoryStore.getHistoryArtifact(Number(historyId));
    if (!artifact) return null;

    if (artifact.kind === 'studio') {
      const studio = await imageStore.getStudioPayload();
      const hydrated: ArtifactItem = {
        ...artifact,
        images: studio.images,
        hasReferencePhoto: studio.hasReferencePhoto,
        referenceDataUrl: studio.referenceDataUrl,
      };
      broadcastArtifact(hydrated, false);
      return hydrated;
    }

    broadcastArtifact(artifact, false);
    return artifact;
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_HISTORY_ITEM, async (_event, historyId: number) => {
    const ok = await memoryStore.deleteHistoryItem(Number(historyId));
    if (ok) {
      await broadcastHistoryUpdate();
    }
    return ok;
  });

  ipcMain.handle(IPC_CHANNELS.LIST_FACTS, async (_event, query?: string) => {
    return memoryStore.recallFacts(typeof query === 'string' ? query : undefined);
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_FACT, async (_event, factId: number) => {
    const ok = await memoryStore.deleteFact(Number(factId));
    if (ok) {
      await broadcastFactsUpdate();
    }
    return ok;
  });

  ipcMain.handle(
    IPC_CHANNELS.RESOLVE_GUARDRAIL,
    async (_event, id: string, decision: 'confirm' | 'cancel') => {
      const normalized = decision === 'confirm' ? 'confirm' : 'cancel';
      return guardrailManager.resolve(normalized, typeof id === 'string' ? id : undefined);
    },
  );

  ipcMain.handle(IPC_CHANNELS.GET_SETTINGS, async () => {
    return settingsManager.getView(true);
  });

  ipcMain.handle(IPC_CHANNELS.SAVE_SETTINGS, async (_event, input: SaveSettingsInput) => {
    try {
      const updated = await settingsManager.save(input ?? {});
      keyManager.reloadKeys({
        geminiApiKey: process.env.GEMINI_API_KEY,
        geminiBackupKeys: process.env.GEMINI_BACKUP_KEYS,
        openRouterApiKey: process.env.OPENROUTER_API_KEY,
      });
      const keyStatus = keyManager.getStatus();
      broadcastState({
        hasApiKey: keyManager.hasGeminiKey(),
        activeKeyLabel: keyStatus.activeKeyLabel,
        geminiKeyCount: keyStatus.totalGeminiKeys,
        hasOpenRouterKey: keyStatus.hasOpenRouterKey,
        statusMessage:
          currentState.connectionState === 'connected'
            ? currentState.statusMessage
            : keyManager.hasGeminiKey()
              ? 'Offline'
              : 'Configure API Key in Settings',
      });
      sendToast('Settings saved & reloaded', 'success');
      return { ok: true, settings: updated };
    } catch (err) {
      const fallbackView = await settingsManager.getView(false);
      return {
        ok: false,
        settings: fallbackView,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle(IPC_CHANNELS.TEST_OLLAMA, async (_event, baseUrl?: string) => {
    const target = baseUrl?.trim() || settingsManager.getOllamaConfig().baseUrl;
    return probeOllama(target);
  });

  ipcMain.handle(IPC_CHANNELS.RUN_OPS_PULSE, async () => {
    const pulse = await executeOpsPulse(false);
    broadcastArtifact({
      kind: 'markdown',
      id: `ops-pulse-${Date.now()}`,
      title: 'Startup Ops Pulse',
      subtitle: `${pulse.scannedProjects} projects · ${pulse.staleProjects.length} stale · ${pulse.failingTasks.length} jobs`,
      markdown: pulse.markdown,
      updatedAt: pulse.checkedAt,
    });
    return pulse;
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_OPS_PULSE_REPORT, async () => {
    const pulse = latestOpsPulse ?? (await executeOpsPulse(false));
    broadcastArtifact({
      kind: 'markdown',
      id: `ops-pulse-${Date.now()}`,
      title: 'Startup Ops Pulse',
      subtitle: `${pulse.scannedProjects} projects · ${pulse.staleProjects.length} stale · ${pulse.failingTasks.length} jobs`,
      markdown: pulse.markdown,
      updatedAt: pulse.checkedAt,
    });
  });
}

app.whenReady().then(async () => {
  await memoryStore.init();
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
      return;
    }
    callback(false);
  });

  registerIpcHandlers();
  createMainWindow();

  // Zero-Friction Local First Run: auto-probe local Ollama on startup
  void liveService.autoDetectLocalOllamaOnStartup().then((ollama) => {
    if (
      ollama.detected &&
      ollama.model &&
      !keyManager.hasGeminiKey() &&
      !keyManager.hasOpenRouterKey()
    ) {
      broadcastState({
        statusMessage: `Local Ollama (${ollama.model})`,
        model: ollama.model,
      });
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  void liveService.disconnect();
  memoryStore.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
