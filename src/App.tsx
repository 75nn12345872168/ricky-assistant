import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Monitor,
  PanelRight,
  Phone,
  PhoneOff,
  SendHorizontal,
  Settings,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import type {
  AppSettingsView,
  ArtifactHistorySummary,
  ArtifactItem,
  MemoryFact,
  Mood,
  NoteSummary,
  OpsPulseSummary,
  PendingGuardrail,
  RickyStateSnapshot,
  StudioStatePayload,
  ThemeName,
  ToastNotification,
  TranscriptEntry,
} from '../shared/ipc';
import { VoiceEngine } from './audio/voiceEngine';
import { ArtifactPanel } from './components/ArtifactPanel';
import { RickyFace } from './components/RickyFace';
import { SettingsModal } from './components/SettingsModal';
import { THEMES } from './themes';

const INITIAL_STATE: RickyStateSnapshot = {
  connectionState: 'disconnected',
  model: 'gemini-3.1-flash-live-preview',
  mood: 'neutral',
  theme: 'obsidian',
  computerUseMode: false,
  miniMode: false,
  hasApiKey: true,
  activeKeyLabel: 'Primary Key',
  geminiKeyCount: 1,
  hasOpenRouterKey: false,
  statusMessage: 'Offline',
};

const INITIAL_ARTIFACT: ArtifactItem = {
  kind: 'menu',
  id: 'menu-default',
  title: 'Capability Menu',
  updatedAt: new Date().toISOString(),
};

const INITIAL_STUDIO: StudioStatePayload = {
  images: [],
  hasReferencePhoto: false,
  referenceDataUrl: null,
};

export function App() {
  const [state, setState] = useState<RickyStateSnapshot>(INITIAL_STATE);
  const [artifact, setArtifact] = useState<ArtifactItem>(INITIAL_ARTIFACT);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [studio, setStudio] = useState<StudioStatePayload>(INITIAL_STUDIO);
  const [history, setHistory] = useState<ArtifactHistorySummary[]>([]);
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [showArtifacts, setShowArtifacts] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [commandInput, setCommandInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [latestCaption, setLatestCaption] = useState<TranscriptEntry | null>(null);
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [pendingGuardrail, setPendingGuardrail] = useState<PendingGuardrail | null>(null);
  const [resolvingGuardrail, setResolvingGuardrail] = useState(false);
  const [opsPulse, setOpsPulse] = useState<OpsPulseSummary | null>(null);
  const [settingsView, setSettingsView] = useState<AppSettingsView | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const voiceEngineRef = useRef<VoiceEngine | null>(null);
  if (!voiceEngineRef.current) {
    voiceEngineRef.current = new VoiceEngine();
  }

  useEffect(() => {
    const engine = voiceEngineRef.current!;
    engine.onSpeakingChange((speaking) => {
      setIsSpeaking(speaking);
    });

    let active = true;
    void window.ricky.getInitialState().then((payload) => {
      if (!active) return;
      setState(payload.state);
      setArtifact(payload.artifact);
      setNotes(payload.notes);
      setStudio(payload.studio);
      setHistory(payload.history);
      setFacts(payload.facts);
      setPendingGuardrail(payload.pendingGuardrail);
      setOpsPulse(payload.opsPulse);
      setSettingsView(payload.settings);
      if (payload.settings.needsOnboarding) {
        setShowSettings(true);
      }
    });

    const unsubs = [
      window.ricky.onStateChange((next) => {
        setState(next);
        if (next.connectionState === 'disconnected' || next.connectionState === 'error') {
          void engine.stopCapture();
          engine.interrupt();
        }
      }),
      window.ricky.onAudioChunk((base64Pcm24k) => {
        engine.enqueuePcm24k(base64Pcm24k);
      }),
      window.ricky.onInterrupted(() => {
        engine.interrupt();
      }),
      window.ricky.onTurnComplete(() => {
        // Handled smoothly via playback queue & state updates
      }),
      window.ricky.onArtifactUpdate((nextArtifact) => {
        setArtifact(nextArtifact);
        setShowArtifacts(true);
      }),
      window.ricky.onNotesUpdated((nextNotes) => {
        setNotes(nextNotes);
      }),
      window.ricky.onStudioUpdated((nextStudio) => {
        setStudio(nextStudio);
      }),
      window.ricky.onHistoryUpdated((nextHistory) => {
        setHistory(nextHistory);
      }),
      window.ricky.onFactsUpdated((nextFacts) => {
        setFacts(nextFacts);
      }),
      window.ricky.onGuardrailPending((pending) => {
        setPendingGuardrail(pending);
        if (!pending) {
          setResolvingGuardrail(false);
        }
      }),
      window.ricky.onOpsPulse((pulse) => {
        setOpsPulse(pulse);
      }),
      window.ricky.onTranscript((entry) => {
        setLatestCaption(entry);
      }),
      window.ricky.onToast((nextToast) => {
        setToast(nextToast);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setToast(null);
          toastTimerRef.current = null;
        }, 4500);
      }),
    ];

    return () => {
      active = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      for (const unsub of unsubs) {
        unsub();
      }
      void engine.dispose();
    };
  }, []);

  // Periodic low-frequency screen frame streaming when Computer Use Mode + Voice are both active
  useEffect(() => {
    if (!state.computerUseMode || state.connectionState !== 'connected') {
      return;
    }
    const interval = window.setInterval(() => {
      void window.ricky.captureScreenPreview();
    }, 3000);
    return () => window.clearInterval(interval);
  }, [state.computerUseMode, state.connectionState]);

  const handleToggleVoice = useCallback(async () => {
    const engine = voiceEngineRef.current!;
    setMicWarning(null);

    if (state.connectionState === 'connected' || state.connectionState === 'connecting') {
      await engine.stopCapture();
      engine.interrupt();
      await window.ricky.disconnectVoice();
      return;
    }

    const res = await window.ricky.connectVoice();
    if (!res.ok) {
      return;
    }

    try {
      engine.setMuted(isMuted);
      await engine.startCapture((chunk) => {
        window.ricky.sendAudioChunk(chunk);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone unavailable';
      setMicWarning(`Mic unavailable (${msg}). You can still type below.`);
    }
  }, [state.connectionState, isMuted]);

  const handleToggleMute = useCallback(() => {
    const engine = voiceEngineRef.current!;
    setIsMuted((prev) => {
      const next = !prev;
      engine.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleComputerUse = useCallback(async () => {
    await window.ricky.setComputerUseMode(!state.computerUseMode);
  }, [state.computerUseMode]);

  const handleToggleMiniMode = useCallback(async (target?: boolean) => {
    await window.ricky.toggleMiniMode(target);
  }, []);

  const handleCaptureScreen = useCallback(async () => {
    const res = await window.ricky.captureScreenPreview();
    if (res.ok && res.dataUrl) {
      setArtifact({
        kind: 'image',
        id: `screen-${Date.now()}`,
        title: 'Desktop Screen Context',
        imageUrl: res.dataUrl,
        caption: state.computerUseMode
          ? 'Live desktop context shared with Ricky in Computer Use Mode.'
          : 'Desktop snapshot preview.',
        updatedAt: new Date().toISOString(),
      });
      setShowArtifacts(true);
    }
  }, [state.computerUseMode]);

  const handleSendText = useCallback(
    async (textToSend: string) => {
      const clean = textToSend.trim();
      if (!clean || sendingText) return;
      setSendingText(true);
      try {
        await window.ricky.sendTextCommand(clean);
      } finally {
        setSendingText(false);
      }
    },
    [sendingText],
  );

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = commandInput;
    setCommandInput('');
    await handleSendText(text);
  };

  const handleShowMenu = useCallback(() => {
    void window.ricky.showMenu();
  }, []);

  const handleShowNotes = useCallback(async () => {
    const freshNotes = await window.ricky.listNotes();
    setNotes(freshNotes);
    setArtifact({
      kind: 'notes-list',
      id: `notes-${Date.now()}`,
      title: `Notes (${freshNotes.length})`,
      notes: freshNotes,
      updatedAt: new Date().toISOString(),
    });
  }, []);

  const handleShowStudio = useCallback(async () => {
    const freshStudio = await window.ricky.listStudioImages();
    setStudio(freshStudio);
    setArtifact({
      kind: 'studio',
      id: `studio-${Date.now()}`,
      title: 'Image & Thumbnail Studio',
      images: freshStudio.images,
      focusedImageId: null,
      hasReferencePhoto: freshStudio.hasReferencePhoto,
      referenceDataUrl: freshStudio.referenceDataUrl,
      updatedAt: new Date().toISOString(),
    });
  }, []);

  const handleShowHistory = useCallback(async () => {
    const [freshHistory, freshFacts] = await Promise.all([
      window.ricky.searchHistory(),
      window.ricky.listFacts(),
    ]);
    setHistory(freshHistory);
    setFacts(freshFacts);
    setArtifact({
      kind: 'history',
      id: `history-${Date.now()}`,
      title: 'History & Memory',
      updatedAt: new Date().toISOString(),
    });
  }, []);

  const handleSearchHistory = useCallback(async (query: string) => {
    const [filteredHistory, filteredFacts] = await Promise.all([
      window.ricky.searchHistory(query),
      window.ricky.listFacts(query),
    ]);
    setHistory(filteredHistory);
    setFacts(filteredFacts);
  }, []);

  const handleOpenHistoryItem = useCallback(async (historyId: number) => {
    await window.ricky.openHistoryItem(historyId);
  }, []);

  const handleDeleteHistoryItem = useCallback(async (historyId: number) => {
    await window.ricky.deleteHistoryItem(historyId);
  }, []);

  const handleDeleteFact = useCallback(async (factId: number) => {
    await window.ricky.deleteFact(factId);
  }, []);

  const handleResolveGuardrail = useCallback(
    async (decision: 'confirm' | 'cancel') => {
      if (!pendingGuardrail || resolvingGuardrail) return;
      setResolvingGuardrail(true);
      try {
        await window.ricky.resolveGuardrail(pendingGuardrail.id, decision);
      } finally {
        setResolvingGuardrail(false);
      }
    },
    [pendingGuardrail, resolvingGuardrail],
  );

  const handleOpenNote = useCallback((filename: string) => {
    void window.ricky.readNote(filename);
  }, []);

  const handleSaveNote = useCallback(async (title: string, content: string) => {
    await window.ricky.saveNote(title, content);
  }, []);

  const handleDeleteNote = useCallback(async (filename: string) => {
    await window.ricky.deleteNote(filename);
  }, []);

  const handleSelectMood = useCallback((mood: Mood) => {
    void window.ricky.setMood(mood);
  }, []);

  const handleSelectTheme = useCallback((theme: ThemeName) => {
    void window.ricky.setTheme(theme);
  }, []);

  const handleOpenExternalUrl = useCallback((url: string) => {
    void window.ricky.openExternalUrl(url);
  }, []);

  const handleUploadReferencePhoto = useCallback(async () => {
    await window.ricky.uploadReferencePhoto();
  }, []);

  const handleRemoveReferencePhoto = useCallback(async () => {
    await window.ricky.removeReferencePhoto();
  }, []);

  const handleOpenStudioImage = useCallback((imageId: number | null) => {
    void window.ricky.openStudioImage(imageId);
  }, []);

  const handleDeleteStudioImage = useCallback(async (imageId: number) => {
    await window.ricky.deleteStudioImage(imageId);
  }, []);

  const handleOpenOpsPulse = useCallback(() => {
    void window.ricky.openOpsPulseReport();
  }, []);

  const handleRunOpsPulse = useCallback(() => {
    void window.ricky.runOpsPulse();
  }, []);

  const getOutputAmplitude = useCallback(
    () => voiceEngineRef.current?.getOutputAmplitude() ?? 0,
    [],
  );

  const getInputAmplitude = useCallback(
    () => voiceEngineRef.current?.getInputAmplitude() ?? 0,
    [],
  );

  const palette = THEMES[state.theme];
  const isConnected = state.connectionState === 'connected';
  const isConnecting = state.connectionState === 'connecting';

  const liveStatusText = (() => {
    if (isConnecting) return 'Connecting...';
    if (state.connectionState === 'error') return state.error || 'Connection Error';
    if (isSpeaking) return 'Speaking';
    if (state.mood === 'thinking') return 'Thinking';
    if (isConnected) return isMuted ? 'Muted' : 'Listening';
    return state.hasApiKey ? 'Offline' : 'Missing Key';
  })();

  const themeVars = {
    '--bg-base': palette.bgBase,
    '--bg-tint': palette.bgTint,
    '--accent': palette.accent,
    '--accent-glow': palette.accentGlow,
    '--divider': palette.divider,
  } as React.CSSProperties;

  const toastElement = toast ? (
    <button
      type="button"
      className={`subtle-toast is-${toast.tone}`}
      onClick={() => setToast(null)}
      role="status"
      aria-live="polite"
      title="Click to dismiss"
    >
      <span className="toast-dot" />
      <span className="toast-msg">{toast.message}</span>
    </button>
  ) : null;

  // FLOATING MINI-HUD MODE (320px x 140px Always-on-Top bottom-right pill)
  if (state.miniMode) {
    return (
      <div className="mini-hud-shell" style={themeVars}>
        {toastElement}
        {pendingGuardrail && (
          <div className="mini-guardrail-overlay" role="alertdialog" aria-label="Confirm sensitive command">
            <div className="mini-guard-head">
              <ShieldAlert size={13} />
              <code dir="ltr">{pendingGuardrail.command}</code>
            </div>
            <div className="mini-guard-btns">
              <button
                type="button"
                className="guard-btn is-confirm"
                disabled={resolvingGuardrail}
                onClick={() => void handleResolveGuardrail('confirm')}
              >
                Confirm / تأكيد
              </button>
              <button
                type="button"
                className="guard-btn is-cancel"
                disabled={resolvingGuardrail}
                onClick={() => void handleResolveGuardrail('cancel')}
              >
                Cancel / إلغاء
              </button>
            </div>
          </div>
        )}
        <div className="mini-hud-face">
          <RickyFace
            mood={state.mood}
            theme={state.theme}
            isConnected={isConnected}
            isSpeaking={isSpeaking}
            getOutputAmplitude={getOutputAmplitude}
            getInputAmplitude={getInputAmplitude}
          />
        </div>

        <div className="mini-hud-info">
          <div className="mini-hud-top">
            <span
              className={`status-dot ${
                isConnected
                  ? 'is-live'
                  : isConnecting
                    ? 'is-pending'
                    : state.connectionState === 'error'
                      ? 'is-error'
                      : ''
              }`}
            />
            <span className="mini-hud-status">{liveStatusText}</span>
            {state.computerUseMode && (
              <span className="mini-cu-badge" title="Computer Use Mode Active">
                CU
              </span>
            )}
            <button
              type="button"
              className="mini-expand-btn"
              onClick={() => void handleToggleMiniMode(false)}
              title="Expand to full 50/50 window"
            >
              <Maximize2 size={12} />
              <span>Expand</span>
            </button>
          </div>

          <div className="mini-hud-caption" dir="auto">
            {latestCaption ? latestCaption.text : 'Ricky Mini-HUD · Always on Top'}
          </div>

          <div className="mini-hud-actions">
            <button
              type="button"
              className={`mini-icon-btn ${isConnected ? 'is-live' : ''}`}
              onClick={() => void handleToggleVoice()}
              disabled={isConnecting}
              title={isConnected ? 'Disconnect Voice' : 'Connect Voice'}
            >
              {isConnected ? <PhoneOff size={13} /> : <Phone size={13} />}
              <span>{isConnected ? 'Stop' : 'Voice'}</span>
            </button>

            <button
              type="button"
              className={`mini-icon-btn ${isMuted ? 'is-warn' : ''}`}
              onClick={handleToggleMute}
              title={isMuted ? 'Unmute Mic' : 'Mute Mic'}
            >
              {isMuted ? <MicOff size={13} /> : <Mic size={13} />}
            </button>

            <button
              type="button"
              className={`mini-icon-btn ${state.computerUseMode ? 'is-cu-active' : ''}`}
              onClick={() => void handleToggleComputerUse()}
              title={
                state.computerUseMode
                  ? 'Computer Use Mode ON (click to disable)'
                  : 'Enable Computer Use Mode'
              }
            >
              <Monitor size={13} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const windowControls = (
    <div className="window-controls">
      <button
        type="button"
        className="win-btn"
        onClick={() => void window.ricky.windowControl('minimize')}
        title="Minimize"
      >
        <Minus size={13} />
      </button>
      <button
        type="button"
        className="win-btn"
        onClick={() => void window.ricky.windowControl('maximize')}
        title="Maximize / Restore"
      >
        <Square size={11} />
      </button>
      <button
        type="button"
        className="win-btn is-close"
        onClick={() => void window.ricky.windowControl('close')}
        title="Close"
      >
        <X size={13} />
      </button>
    </div>
  );

  return (
    <div
      className={`app-shell ${showArtifacts ? 'is-split' : 'is-full'}`}
      style={themeVars}
    >
      {/* LEFT HALF (50%): Minimal dark interface with animated face ONLY + flat bottom controls */}
      <main className="left-pane">
        {toastElement}
        <div className="left-top-meta">
          <span
            className={`status-dot ${
              isConnected
                ? 'is-live'
                : isConnecting
                  ? 'is-pending'
                  : state.connectionState === 'error'
                    ? 'is-error'
                    : ''
            }`}
          />
          <span className="brand-label">RICKY</span>
          <span className="status-sep">/</span>
          <span className="status-text">{liveStatusText}</span>

          <button
            type="button"
            className="mini-hud-toggle-btn"
            onClick={() => void handleToggleMiniMode(true)}
            title="Shrink to Always-on-Top Mini-HUD (320x140)"
          >
            <Minimize2 size={11} />
            <span>Mini-HUD</span>
          </button>

          <button
            type="button"
            className="mini-hud-toggle-btn"
            onClick={() => setShowSettings(true)}
            title="Settings & API Providers (Gemini, OpenRouter, Ollama)"
          >
            <Settings size={11} />
            <span>Settings</span>
          </button>

          {opsPulse && (
            <button
              type="button"
              className={`ops-pulse-pill ${opsPulse.status === 'attention' ? 'is-warn' : 'is-ok'}`}
              onClick={handleOpenOpsPulse}
              title="Open Startup Ops Pulse report"
            >
              <Activity size={11} />
              <span>
                {opsPulse.status === 'attention'
                  ? `Pulse: ${opsPulse.staleProjects.length} stale · ${opsPulse.failingTasks.length} jobs`
                  : `Pulse: ${opsPulse.scannedProjects} OK`}
              </span>
            </button>
          )}

          {state.computerUseMode && (
            <span className="mode-indicator">
              <span className="cu-pulse-dot" />
              COMPUTER USE
            </span>
          )}

          {!showArtifacts && <div className="left-win-controls">{windowControls}</div>}
        </div>

        <div className="face-viewport">
          <RickyFace
            mood={state.mood}
            theme={state.theme}
            isConnected={isConnected}
            isSpeaking={isSpeaking}
            getOutputAmplitude={getOutputAmplitude}
            getInputAmplitude={getInputAmplitude}
          />
        </div>

        <div className="left-bottom-dock">
          {pendingGuardrail && (
            <div
              className="guardrail-banner"
              role="alertdialog"
              aria-label="Sensitive command confirmation"
            >
              <div className="guardrail-top">
                <ShieldAlert size={14} className="guardrail-icon" />
                <div className="guardrail-meta">
                  <div className="guardrail-title">Confirmation Required</div>
                  <div className="guardrail-reason">{pendingGuardrail.reason}</div>
                </div>
              </div>
              <pre className="guardrail-cmd" dir="ltr">
                <code>PS&gt; {pendingGuardrail.command}</code>
              </pre>
              <div className="guardrail-footer">
                <span className="guardrail-hint" dir="auto">
                  Say or type &ldquo;confirm&rdquo; / &ldquo;تأكيد&rdquo; or &ldquo;cancel&rdquo; / &ldquo;إلغاء&rdquo;
                </span>
                <div className="guardrail-actions">
                  <button
                    type="button"
                    className="guard-btn is-confirm"
                    disabled={resolvingGuardrail}
                    onClick={() => void handleResolveGuardrail('confirm')}
                  >
                    Confirm · تأكيد
                  </button>
                  <button
                    type="button"
                    className="guard-btn is-cancel"
                    disabled={resolvingGuardrail}
                    onClick={() => void handleResolveGuardrail('cancel')}
                  >
                    Cancel · إلغاء
                  </button>
                </div>
              </div>
            </div>
          )}

          {(micWarning || latestCaption) && (
            <div
              className="subtle-caption"
              aria-live="polite"
              style={
                !micWarning && latestCaption?.role === 'ricky' && latestCaption.text.length > 100
                  ? { cursor: 'pointer' }
                  : undefined
              }
              title={
                !micWarning && latestCaption?.role === 'ricky' && latestCaption.text.length > 100
                  ? 'Click to read full response in Artifact Panel'
                  : undefined
              }
              onClick={() => {
                if (
                  !micWarning &&
                  latestCaption &&
                  latestCaption.role === 'ricky' &&
                  latestCaption.text.length > 100
                ) {
                  setArtifact({
                    kind: 'markdown',
                    id: `caption-full-${Date.now()}`,
                    title: 'Ricky Response',
                    subtitle: 'Full response',
                    markdown: latestCaption.text,
                    updatedAt: latestCaption.timestamp,
                  });
                  setShowArtifacts(true);
                }
              }}
            >
              {micWarning ? (
                <span className="caption-warn">{micWarning}</span>
              ) : latestCaption ? (
                <>
                  <span className="caption-role">
                    {latestCaption.role === 'user'
                      ? 'You'
                      : latestCaption.role === 'ricky'
                        ? 'Ricky'
                        : 'System'}
                  </span>
                  <span className="caption-text" dir="auto">
                    {latestCaption.text}
                  </span>
                </>
              ) : null}
            </div>
          )}

          <div className="flat-controls-row">
            <button
              type="button"
              className={`flat-control-btn ${isConnected ? 'is-live' : ''}`}
              onClick={() => void handleToggleVoice()}
              disabled={isConnecting}
            >
              {isConnected ? <PhoneOff size={14} /> : <Phone size={14} />}
              <span>
                {isConnecting ? 'Connecting' : isConnected ? 'Disconnect' : 'Connect Voice'}
              </span>
            </button>

            <button
              type="button"
              className={`flat-control-btn ${isMuted ? 'is-warn' : ''}`}
              onClick={handleToggleMute}
              title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {isMuted ? <MicOff size={14} /> : <Mic size={14} />}
              <span>{isMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
            </button>

            <button
              type="button"
              className={`flat-control-btn ${showArtifacts ? 'is-active' : ''}`}
              onClick={() => setShowArtifacts((prev) => !prev)}
            >
              <PanelRight size={14} />
              <span>Artifacts</span>
            </button>

            <button
              type="button"
              className={`flat-control-btn ${state.computerUseMode ? 'is-cu-active' : ''}`}
              onClick={() => void handleToggleComputerUse()}
            >
              <Monitor size={14} />
              <span>Computer Use</span>
            </button>
          </div>

          <form className="compact-input-bar" onSubmit={handleFormSubmit}>
            <input
              type="text"
              className="compact-text-input"
              dir="auto"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                isConnected
                  ? 'Type in any language (English, العربية, Français)...'
                  : 'Type a command in any language ("show me the menu", "اعرض القائمة")...'
              }
              disabled={sendingText}
              aria-label="Command input"
            />
            <button
              type="submit"
              className="compact-send-btn"
              disabled={sendingText || !commandInput.trim()}
              aria-label="Send command"
            >
              <SendHorizontal size={14} />
            </button>
          </form>
        </div>
      </main>

      {/* VERTICAL DIVIDER (1px) + RIGHT HALF (50%): Artifact Panel */}
      {showArtifacts && (
        <>
          <div className="vertical-divider" role="separator" aria-orientation="vertical" />
          <section className="right-pane">
            <ArtifactPanel
              artifact={artifact}
              notes={notes}
              studio={studio}
              history={history}
              facts={facts}
              state={state}
              windowControls={windowControls}
              onShowMenu={handleShowMenu}
              onShowNotes={() => void handleShowNotes()}
              onShowStudio={() => void handleShowStudio()}
              onShowHistory={() => void handleShowHistory()}
              onSearchHistory={handleSearchHistory}
              onOpenHistoryItem={(id) => void handleOpenHistoryItem(id)}
              onDeleteHistoryItem={handleDeleteHistoryItem}
              onDeleteFact={handleDeleteFact}
              onOpenNote={handleOpenNote}
              onSaveNote={handleSaveNote}
              onDeleteNote={handleDeleteNote}
              onSelectMood={handleSelectMood}
              onSelectTheme={handleSelectTheme}
              onQuickPrompt={(prompt) => void handleSendText(prompt)}
              onCaptureScreen={() => void handleCaptureScreen()}
              onOpenExternalUrl={handleOpenExternalUrl}
              onUploadReferencePhoto={handleUploadReferencePhoto}
              onRemoveReferencePhoto={handleRemoveReferencePhoto}
              onOpenStudioImage={handleOpenStudioImage}
              onDeleteStudioImage={handleDeleteStudioImage}
              onToggleMiniMode={() => void handleToggleMiniMode(true)}
              onRunOpsPulse={handleRunOpsPulse}
              onOpenSettings={() => setShowSettings(true)}
            />
          </section>
        </>
      )}

      <SettingsModal
        open={showSettings}
        initialSettings={settingsView}
        onClose={() => setShowSettings(false)}
        onSaved={(updated) => setSettingsView(updated)}
      />
    </div>
  );
}
