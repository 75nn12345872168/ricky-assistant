export type Mood = 'neutral' | 'happy' | 'thinking' | 'angry' | 'focused';

export type ThemeName =
  | 'obsidian'
  | 'midnight'
  | 'emerald'
  | 'amber'
  | 'crimson'
  | 'violet'
  | 'slate';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export type WindowAction = 'minimize' | 'maximize' | 'close';

export interface NoteSummary {
  filename: string;
  title: string;
  updatedAt: string;
  preview: string;
  sizeBytes: number;
}

export interface NoteDetail extends NoteSummary {
  content: string;
}

export interface ChartPoint {
  label: string;
  value: number;
  color?: string;
}

export interface SearchSource {
  title: string;
  url: string;
}

export interface StudioImage {
  id: number;
  filename: string;
  prompt: string;
  source: 'gemini' | 'pollinations';
  basedOnId?: number;
  usedReference?: boolean;
  createdAt: string;
  dataUrl: string;
}

export interface StudioStatePayload {
  images: StudioImage[];
  hasReferencePhoto: boolean;
  referenceDataUrl: string | null;
}

export interface MemoryFact {
  id: number;
  category: string;
  key: string;
  value: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShadowAuditResult {
  status: 'passed' | 'warning' | 'skipped';
  auditor: string;
  summary: string;
  issues: string[];
  checkedAt: string;
}

export interface OpsPulseSummary {
  status: 'healthy' | 'attention';
  scannedProjects: number;
  healthyProjects: number;
  staleProjects: Array<{
    name: string;
    path: string;
    staleCount: number;
    oldestFile: string;
    oldestAge: string;
  }>;
  failingTasks: Array<{
    taskName: string;
    taskPath: string;
    state: string;
    health: string;
    lastTaskResultHex: string;
  }>;
  checkedAt: string;
  markdown: string;
}

export type PreferredLanguage = 'auto' | 'ar' | 'en' | 'fr';

export interface AppSettingsView {
  hasGeminiKey: boolean;
  geminiKeyMask: string;
  backupKeyCount: number;
  hasOpenRouterKey: boolean;
  openRouterKeyMask: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaReachable: boolean;
  ollamaModels: string[];
  preferredLanguage: PreferredLanguage;
  needsOnboarding: boolean;
}

export interface SaveSettingsInput {
  geminiApiKey?: string;
  geminiBackupKeys?: string;
  openRouterApiKey?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  preferredLanguage?: PreferredLanguage;
}

export interface ArtifactHistorySummary {
  id: number;
  artifactId: string;
  kind: ArtifactItem['kind'];
  title: string;
  preview: string;
  createdAt: string;
}

export type ArtifactItem =
  | {
      kind: 'menu';
      id: string;
      title: string;
      updatedAt: string;
    }
  | {
      kind: 'notes-list';
      id: string;
      title: string;
      notes: NoteSummary[];
      updatedAt: string;
    }
  | {
      kind: 'note';
      id: string;
      title: string;
      note: NoteDetail;
      updatedAt: string;
    }
  | {
      kind: 'markdown';
      id: string;
      title: string;
      subtitle?: string;
      markdown: string;
      updatedAt: string;
    }
  | {
      kind: 'search';
      id: string;
      title: string;
      query: string;
      markdown: string;
      sources: SearchSource[];
      updatedAt: string;
    }
  | {
      kind: 'mermaid';
      id: string;
      title: string;
      code: string;
      description?: string;
      updatedAt: string;
    }
  | {
      kind: 'studio';
      id: string;
      title: string;
      images: StudioImage[];
      focusedImageId?: number | null;
      hasReferencePhoto: boolean;
      referenceDataUrl?: string | null;
      statusNote?: string;
      updatedAt: string;
    }
  | {
      kind: 'terminal';
      id: string;
      title: string;
      command: string;
      exitCode: number;
      stdout: string;
      stderr: string;
      blocked?: boolean;
      updatedAt: string;
    }
  | {
      kind: 'diff';
      id: string;
      title: string;
      filePath: string;
      backupPath: string;
      summary?: string;
      status: 'pending' | 'applied' | 'cancelled';
      beforeSnippet: string;
      afterSnippet: string;
      startLine: number;
      matchCount: number;
      shadowAudit?: ShadowAuditResult;
      updatedAt: string;
    }
  | {
      kind: 'history';
      id: string;
      title: string;
      updatedAt: string;
    }
  | {
      kind: 'chart';
      id: string;
      title: string;
      chartType: 'bar' | 'line' | 'pie';
      data: ChartPoint[];
      unit?: string;
      summary?: string;
      updatedAt: string;
    }
  | {
      kind: 'image';
      id: string;
      title: string;
      imageUrl: string;
      caption?: string;
      updatedAt: string;
    };

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'ricky' | 'system';
  text: string;
  timestamp: string;
  isPartial?: boolean;
}

export interface ToastNotification {
  id: string;
  message: string;
  tone: 'info' | 'warn' | 'success';
}

export interface PendingGuardrail {
  id: string;
  toolName: string;
  command: string;
  reason: string;
  createdAt: string;
}

export interface RickyStateSnapshot {
  connectionState: ConnectionState;
  model: string;
  mood: Mood;
  theme: ThemeName;
  computerUseMode: boolean;
  miniMode: boolean;
  hasApiKey: boolean;
  activeKeyLabel: string;
  geminiKeyCount: number;
  hasOpenRouterKey: boolean;
  statusMessage: string;
  error?: string;
}

export interface InitialAppPayload {
  state: RickyStateSnapshot;
  artifact: ArtifactItem;
  notes: NoteSummary[];
  studio: StudioStatePayload;
  history: ArtifactHistorySummary[];
  facts: MemoryFact[];
  pendingGuardrail: PendingGuardrail | null;
  opsPulse: OpsPulseSummary | null;
  settings: AppSettingsView;
}

export interface RickyAPI {
  getInitialState: () => Promise<InitialAppPayload>;
  connectVoice: () => Promise<{ ok: boolean; error?: string; model?: string }>;
  disconnectVoice: () => Promise<{ ok: boolean }>;
  sendAudioChunk: (base64Pcm16k: string) => void;
  sendScreenFrame: (base64Jpeg: string) => void;
  sendTextCommand: (text: string) => Promise<{ ok: boolean; reply?: string; error?: string }>;
  setMood: (mood: Mood) => Promise<void>;
  setTheme: (theme: ThemeName) => Promise<void>;
  setComputerUseMode: (enabled: boolean) => Promise<{ ok: boolean; enabled: boolean }>;
  toggleMiniMode: (enabled?: boolean) => Promise<{ ok: boolean; miniMode: boolean }>;
  windowControl: (action: WindowAction) => Promise<void>;
  captureScreenPreview: () => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  showMenu: () => Promise<void>;
  listNotes: () => Promise<NoteSummary[]>;
  readNote: (filename: string) => Promise<NoteDetail | null>;
  saveNote: (title: string, content: string) => Promise<NoteDetail>;
  deleteNote: (filename: string) => Promise<boolean>;

  openExternalUrl: (url: string) => Promise<void>;
  listStudioImages: () => Promise<StudioStatePayload>;
  uploadReferencePhoto: () => Promise<{
    ok: boolean;
    hasReferencePhoto: boolean;
    referenceDataUrl: string | null;
    error?: string;
  }>;
  removeReferencePhoto: () => Promise<{ ok: boolean }>;
  deleteStudioImage: (imageId: number) => Promise<boolean>;
  openStudioImage: (imageId: number | null) => Promise<void>;

  searchHistory: (query?: string) => Promise<ArtifactHistorySummary[]>;
  openHistoryItem: (historyId: number) => Promise<ArtifactItem | null>;
  deleteHistoryItem: (historyId: number) => Promise<boolean>;
  listFacts: (query?: string) => Promise<MemoryFact[]>;
  deleteFact: (factId: number) => Promise<boolean>;

  resolveGuardrail: (
    id: string,
    decision: 'confirm' | 'cancel',
  ) => Promise<{ ok: boolean; status: string; summary: string }>;

  getSettings: () => Promise<AppSettingsView>;
  saveSettings: (input: SaveSettingsInput) => Promise<{ ok: boolean; settings: AppSettingsView; error?: string }>;
  testOllama: (baseUrl?: string) => Promise<{ ok: boolean; models: string[]; error?: string }>;
  runOpsPulse: () => Promise<OpsPulseSummary>;
  openOpsPulseReport: () => Promise<void>;

  onStateChange: (cb: (state: RickyStateSnapshot) => void) => () => void;
  onAudioChunk: (cb: (base64Pcm24k: string) => void) => () => void;
  onInterrupted: (cb: () => void) => () => void;
  onTurnComplete: (cb: () => void) => () => void;
  onArtifactUpdate: (cb: (artifact: ArtifactItem) => void) => () => void;
  onNotesUpdated: (cb: (notes: NoteSummary[]) => void) => () => void;
  onStudioUpdated: (cb: (studio: StudioStatePayload) => void) => () => void;
  onHistoryUpdated: (cb: (history: ArtifactHistorySummary[]) => void) => () => void;
  onFactsUpdated: (cb: (facts: MemoryFact[]) => void) => () => void;
  onGuardrailPending: (cb: (pending: PendingGuardrail | null) => void) => () => void;
  onOpsPulse: (cb: (pulse: OpsPulseSummary) => void) => () => void;
  onTranscript: (cb: (entry: TranscriptEntry) => void) => () => void;
  onToast: (cb: (toast: ToastNotification) => void) => () => void;
}

export const IPC_CHANNELS = {
  GET_INITIAL_STATE: 'ricky:get-initial-state',
  CONNECT_VOICE: 'ricky:connect-voice',
  DISCONNECT_VOICE: 'ricky:disconnect-voice',
  SEND_AUDIO_CHUNK: 'ricky:send-audio-chunk',
  SEND_SCREEN_FRAME: 'ricky:send-screen-frame',
  SEND_TEXT_COMMAND: 'ricky:send-text-command',
  SET_MOOD: 'ricky:set-mood',
  SET_THEME: 'ricky:set-theme',
  SET_COMPUTER_USE: 'ricky:set-computer-use',
  TOGGLE_MINI_MODE: 'ricky:toggle-mini-mode',
  WINDOW_CONTROL: 'ricky:window-control',
  CAPTURE_SCREEN_PREVIEW: 'ricky:capture-screen-preview',
  SHOW_MENU: 'ricky:show-menu',
  LIST_NOTES: 'ricky:list-notes',
  READ_NOTE: 'ricky:read-note',
  SAVE_NOTE: 'ricky:save-note',
  DELETE_NOTE: 'ricky:delete-note',

  OPEN_EXTERNAL_URL: 'ricky:open-external-url',
  LIST_STUDIO_IMAGES: 'ricky:list-studio-images',
  UPLOAD_REFERENCE_PHOTO: 'ricky:upload-reference-photo',
  REMOVE_REFERENCE_PHOTO: 'ricky:remove-reference-photo',
  DELETE_STUDIO_IMAGE: 'ricky:delete-studio-image',
  OPEN_STUDIO_IMAGE: 'ricky:open-studio-image',

  SEARCH_HISTORY: 'ricky:search-history',
  OPEN_HISTORY_ITEM: 'ricky:open-history-item',
  DELETE_HISTORY_ITEM: 'ricky:delete-history-item',
  LIST_FACTS: 'ricky:list-facts',
  DELETE_FACT: 'ricky:delete-fact',
  RESOLVE_GUARDRAIL: 'ricky:resolve-guardrail',
  GET_SETTINGS: 'ricky:get-settings',
  SAVE_SETTINGS: 'ricky:save-settings',
  TEST_OLLAMA: 'ricky:test-ollama',
  RUN_OPS_PULSE: 'ricky:run-ops-pulse',
  OPEN_OPS_PULSE_REPORT: 'ricky:open-ops-pulse-report',

  EVT_STATE_CHANGE: 'ricky:evt-state-change',
  EVT_AUDIO_CHUNK: 'ricky:evt-audio-chunk',
  EVT_INTERRUPTED: 'ricky:evt-interrupted',
  EVT_TURN_COMPLETE: 'ricky:evt-turn-complete',
  EVT_ARTIFACT_UPDATE: 'ricky:evt-artifact-update',
  EVT_NOTES_UPDATED: 'ricky:evt-notes-updated',
  EVT_STUDIO_UPDATED: 'ricky:evt-studio-updated',
  EVT_HISTORY_UPDATED: 'ricky:evt-history-updated',
  EVT_FACTS_UPDATED: 'ricky:evt-facts-updated',
  EVT_GUARDRAIL_PENDING: 'ricky:evt-guardrail-pending',
  EVT_OPS_PULSE: 'ricky:evt-ops-pulse',
  EVT_TRANSCRIPT: 'ricky:evt-transcript',
  EVT_TOAST: 'ricky:evt-toast',
} as const;

export const VALID_MOODS: readonly Mood[] = [
  'neutral',
  'happy',
  'thinking',
  'angry',
  'focused',
] as const;

export const VALID_THEMES: readonly ThemeName[] = [
  'obsidian',
  'midnight',
  'emerald',
  'amber',
  'crimson',
  'violet',
  'slate',
] as const;
