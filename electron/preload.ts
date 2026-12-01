import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC_CHANNELS,
  type AppSettingsView,
  type ArtifactHistorySummary,
  type ArtifactItem,
  type InitialAppPayload,
  type MemoryFact,
  type Mood,
  type NoteDetail,
  type NoteSummary,
  type OpsPulseSummary,
  type PendingGuardrail,
  type RickyAPI,
  type RickyStateSnapshot,
  type SaveSettingsInput,
  type StudioStatePayload,
  type ThemeName,
  type ToastNotification,
  type TranscriptEntry,
  type WindowAction,
} from '../shared/ipc';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeVoid(channel: string, cb: () => void): () => void {
  const listener = () => {
    cb();
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const rickyApi: RickyAPI = {
  getInitialState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_INITIAL_STATE) as Promise<InitialAppPayload>,
  connectVoice: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CONNECT_VOICE) as Promise<{
      ok: boolean;
      error?: string;
      model?: string;
    }>,
  disconnectVoice: () =>
    ipcRenderer.invoke(IPC_CHANNELS.DISCONNECT_VOICE) as Promise<{ ok: boolean }>,
  sendAudioChunk: (base64Pcm16k: string) => {
    ipcRenderer.send(IPC_CHANNELS.SEND_AUDIO_CHUNK, base64Pcm16k);
  },
  sendScreenFrame: (base64Jpeg: string) => {
    ipcRenderer.send(IPC_CHANNELS.SEND_SCREEN_FRAME, base64Jpeg);
  },
  sendTextCommand: (text: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEND_TEXT_COMMAND, text) as Promise<{
      ok: boolean;
      reply?: string;
      error?: string;
    }>,
  setMood: (mood: Mood) => ipcRenderer.invoke(IPC_CHANNELS.SET_MOOD, mood) as Promise<void>,
  setTheme: (theme: ThemeName) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_THEME, theme) as Promise<void>,
  setComputerUseMode: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_COMPUTER_USE, enabled) as Promise<{
      ok: boolean;
      enabled: boolean;
    }>,
  toggleMiniMode: (enabled?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_MINI_MODE, enabled) as Promise<{
      ok: boolean;
      miniMode: boolean;
    }>,
  windowControl: (action: WindowAction) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CONTROL, action) as Promise<void>,
  captureScreenPreview: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SCREEN_PREVIEW) as Promise<{
      ok: boolean;
      dataUrl?: string;
      error?: string;
    }>,
  showMenu: () => ipcRenderer.invoke(IPC_CHANNELS.SHOW_MENU) as Promise<void>,
  listNotes: () => ipcRenderer.invoke(IPC_CHANNELS.LIST_NOTES) as Promise<NoteSummary[]>,
  readNote: (filename: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.READ_NOTE, filename) as Promise<NoteDetail | null>,
  saveNote: (title: string, content: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_NOTE, title, content) as Promise<NoteDetail>,
  deleteNote: (filename: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_NOTE, filename) as Promise<boolean>,

  openExternalUrl: (url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_EXTERNAL_URL, url) as Promise<void>,
  listStudioImages: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LIST_STUDIO_IMAGES) as Promise<StudioStatePayload>,
  uploadReferencePhoto: () =>
    ipcRenderer.invoke(IPC_CHANNELS.UPLOAD_REFERENCE_PHOTO) as Promise<{
      ok: boolean;
      hasReferencePhoto: boolean;
      referenceDataUrl: string | null;
      error?: string;
    }>,
  removeReferencePhoto: () =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOVE_REFERENCE_PHOTO) as Promise<{ ok: boolean }>,
  deleteStudioImage: (imageId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_STUDIO_IMAGE, imageId) as Promise<boolean>,
  openStudioImage: (imageId: number | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_STUDIO_IMAGE, imageId) as Promise<void>,

  searchHistory: (query?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEARCH_HISTORY, query) as Promise<ArtifactHistorySummary[]>,
  openHistoryItem: (historyId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_HISTORY_ITEM, historyId) as Promise<ArtifactItem | null>,
  deleteHistoryItem: (historyId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_HISTORY_ITEM, historyId) as Promise<boolean>,
  listFacts: (query?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIST_FACTS, query) as Promise<MemoryFact[]>,
  deleteFact: (factId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_FACT, factId) as Promise<boolean>,

  resolveGuardrail: (id: string, decision: 'confirm' | 'cancel') =>
    ipcRenderer.invoke(IPC_CHANNELS.RESOLVE_GUARDRAIL, id, decision) as Promise<{
      ok: boolean;
      status: string;
      summary: string;
    }>,

  getSettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_SETTINGS) as Promise<AppSettingsView>,
  saveSettings: (input: SaveSettingsInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_SETTINGS, input) as Promise<{
      ok: boolean;
      settings: AppSettingsView;
      error?: string;
    }>,
  testOllama: (baseUrl?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TEST_OLLAMA, baseUrl) as Promise<{
      ok: boolean;
      models: string[];
      error?: string;
    }>,
  runOpsPulse: () =>
    ipcRenderer.invoke(IPC_CHANNELS.RUN_OPS_PULSE) as Promise<OpsPulseSummary>,
  openOpsPulseReport: () =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_OPS_PULSE_REPORT) as Promise<void>,

  onStateChange: (cb: (state: RickyStateSnapshot) => void) =>
    subscribe<RickyStateSnapshot>(IPC_CHANNELS.EVT_STATE_CHANGE, cb),
  onAudioChunk: (cb: (base64Pcm24k: string) => void) =>
    subscribe<string>(IPC_CHANNELS.EVT_AUDIO_CHUNK, cb),
  onInterrupted: (cb: () => void) => subscribeVoid(IPC_CHANNELS.EVT_INTERRUPTED, cb),
  onTurnComplete: (cb: () => void) => subscribeVoid(IPC_CHANNELS.EVT_TURN_COMPLETE, cb),
  onArtifactUpdate: (cb: (artifact: ArtifactItem) => void) =>
    subscribe<ArtifactItem>(IPC_CHANNELS.EVT_ARTIFACT_UPDATE, cb),
  onNotesUpdated: (cb: (notes: NoteSummary[]) => void) =>
    subscribe<NoteSummary[]>(IPC_CHANNELS.EVT_NOTES_UPDATED, cb),
  onStudioUpdated: (cb: (studio: StudioStatePayload) => void) =>
    subscribe<StudioStatePayload>(IPC_CHANNELS.EVT_STUDIO_UPDATED, cb),
  onHistoryUpdated: (cb: (history: ArtifactHistorySummary[]) => void) =>
    subscribe<ArtifactHistorySummary[]>(IPC_CHANNELS.EVT_HISTORY_UPDATED, cb),
  onFactsUpdated: (cb: (facts: MemoryFact[]) => void) =>
    subscribe<MemoryFact[]>(IPC_CHANNELS.EVT_FACTS_UPDATED, cb),
  onGuardrailPending: (cb: (pending: PendingGuardrail | null) => void) =>
    subscribe<PendingGuardrail | null>(IPC_CHANNELS.EVT_GUARDRAIL_PENDING, cb),
  onOpsPulse: (cb: (pulse: OpsPulseSummary) => void) =>
    subscribe<OpsPulseSummary>(IPC_CHANNELS.EVT_OPS_PULSE, cb),
  onTranscript: (cb: (entry: TranscriptEntry) => void) =>
    subscribe<TranscriptEntry>(IPC_CHANNELS.EVT_TRANSCRIPT, cb),
  onToast: (cb: (toast: ToastNotification) => void) =>
    subscribe<ToastNotification>(IPC_CHANNELS.EVT_TOAST, cb),
};

contextBridge.exposeInMainWorld('ricky', rickyApi);
