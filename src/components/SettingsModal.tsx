import { useEffect, useState } from 'react';
import { Check, Cpu, KeyRound, RefreshCw, X } from 'lucide-react';
import type {
  AppSettingsView,
  PreferredLanguage,
  SaveSettingsInput,
} from '../../shared/ipc';

interface SettingsModalProps {
  open: boolean;
  initialSettings: AppSettingsView | null;
  onClose: () => void;
  onSaved: (settings: AppSettingsView) => void;
}

export function SettingsModal({
  open,
  initialSettings,
  onClose,
  onSaved,
}: SettingsModalProps) {
  const [settings, setSettings] = useState<AppSettingsView | null>(initialSettings);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiBackupKeys, setGeminiBackupKeys] = useState('');
  const [openRouterApiKey, setOpenRouterApiKey] = useState('');
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(
    initialSettings?.ollamaBaseUrl || 'http://localhost:11434',
  );
  const [ollamaModel, setOllamaModel] = useState(
    initialSettings?.ollamaModel || 'qwen2.5-coder:3b',
  );
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(
    initialSettings?.preferredLanguage || 'auto',
  );
  const [ollamaStatus, setOllamaStatus] = useState<string>('');
  const [ollamaModels, setOllamaModels] = useState<string[]>(
    initialSettings?.ollamaModels ?? [],
  );
  const [testingOllama, setTestingOllama] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.ricky.getSettings().then((fresh) => {
      if (!active) return;
      setSettings(fresh);
      setOllamaBaseUrl(fresh.ollamaBaseUrl);
      setOllamaModel(fresh.ollamaModel);
      setPreferredLanguage(fresh.preferredLanguage);
      setOllamaModels(fresh.ollamaModels);
      setOllamaStatus(
        fresh.ollamaReachable
          ? `Connected (${fresh.ollamaModels.length} local model${fresh.ollamaModels.length === 1 ? '' : 's'})`
          : 'Not detected (optional — fallback auditor stays active)',
      );
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestOllama = async () => {
    setTestingOllama(true);
    setErrorMsg(null);
    try {
      const res = await window.ricky.testOllama(ollamaBaseUrl);
      setOllamaModels(res.models);
      setOllamaStatus(
        res.ok
          ? `Connected (${res.models.length} model${res.models.length === 1 ? '' : 's'} ready)`
          : `Offline (${res.error ?? 'unreachable'})`,
      );
    } finally {
      setTestingOllama(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);

    const payload: SaveSettingsInput = {
      ollamaBaseUrl,
      ollamaModel,
      preferredLanguage,
    };
    if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
    if (geminiBackupKeys.trim()) payload.geminiBackupKeys = geminiBackupKeys.trim();
    if (openRouterApiKey.trim()) payload.openRouterApiKey = openRouterApiKey.trim();

    try {
      const res = await window.ricky.saveSettings(payload);
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to save settings.');
        return;
      }
      setSettings(res.settings);
      setGeminiApiKey('');
      setGeminiBackupKeys('');
      setOpenRouterApiKey('');
      onSaved(res.settings);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Ricky Settings & Zero-Config Onboarding"
    >
      <form className="settings-modal" onSubmit={handleSubmit}>
        <header className="settings-header">
          <div className="settings-title-group">
            <KeyRound size={15} />
            <div>
              <h3>
                {settings?.needsOnboarding
                  ? 'Welcome to Ricky — Quick Setup'
                  : 'Ricky Settings & Providers'}
              </h3>
              <p className="settings-sub">
                Saved locally to <code>.env</code> and hot-reloaded instantly — no manual file editing needed.
              </p>
            </div>
          </div>
          <button type="button" className="win-btn" onClick={onClose} title="Close">
            <X size={14} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section">
            <div className="section-label">Google Gemini (Free AI Studio · Voice Live + Tools)</div>
            <label className="settings-label">
              <span>
                Primary <code>GEMINI_API_KEY</code>{' '}
                {settings?.hasGeminiKey ? (
                  <em className="key-badge is-ok">Loaded ({settings.geminiKeyMask})</em>
                ) : (
                  <em className="key-badge">Not set</em>
                )}
              </span>
              <input
                type="password"
                className="flat-field"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder={
                  settings?.hasGeminiKey
                    ? 'Leave blank to keep existing key, or paste new key...'
                    : 'Paste your free Google AI Studio key (AIza...)'
                }
                autoComplete="off"
              />
            </label>

            <label className="settings-label">
              <span>
                Backup Keys (<code>GEMINI_BACKUP_KEYS</code>, comma-separated ·{' '}
                {settings?.backupKeyCount ?? 0} configured)
              </span>
              <input
                type="password"
                className="flat-field"
                value={geminiBackupKeys}
                onChange={(e) => setGeminiBackupKeys(e.target.value)}
                placeholder="Optional: key1,key2 for automatic 60s 429 rotation..."
                autoComplete="off"
              />
            </label>
          </section>

          <section className="settings-section">
            <div className="section-label">OpenRouter (Free Cloud Fallback)</div>
            <label className="settings-label">
              <span>
                <code>OPENROUTER_API_KEY</code>{' '}
                {settings?.hasOpenRouterKey ? (
                  <em className="key-badge is-ok">Loaded ({settings.openRouterKeyMask})</em>
                ) : (
                  <em className="key-badge">Optional</em>
                )}
              </span>
              <input
                type="password"
                className="flat-field"
                value={openRouterApiKey}
                onChange={(e) => setOpenRouterApiKey(e.target.value)}
                placeholder={
                  settings?.hasOpenRouterKey
                    ? 'Leave blank to keep existing OpenRouter key...'
                    : 'Optional: sk-or-v1-...'
                }
                autoComplete="off"
              />
            </label>
          </section>

          <section className="settings-section">
            <div className="section-label-row">
              <span className="section-label">
                <Cpu size={11} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                Local Ollama (Dual-Brain Shadow Auditor &amp; Offline Brain)
              </span>
              <button
                type="button"
                className="flat-mini-btn"
                onClick={() => void handleTestOllama()}
                disabled={testingOllama}
              >
                <RefreshCw size={11} />
                <span>{testingOllama ? 'Testing...' : 'Test Ollama'}</span>
              </button>
            </div>

            <div className="settings-grid-2">
              <label className="settings-label">
                <span>Ollama Base URL</span>
                <input
                  type="text"
                  className="flat-field"
                  value={ollamaBaseUrl}
                  onChange={(e) => setOllamaBaseUrl(e.target.value)}
                  placeholder="http://localhost:11434"
                />
              </label>

              <label className="settings-label">
                <span>Shadow Auditor Model</span>
                <input
                  type="text"
                  className="flat-field"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  placeholder="qwen2.5-coder:3b"
                />
              </label>
            </div>

            {ollamaStatus && <div className="ollama-status-line">{ollamaStatus}</div>}

            {ollamaModels.length > 0 && (
              <div className="chip-grid">
                {ollamaModels.slice(0, 8).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`flat-chip ${ollamaModel === m ? 'is-active' : ''}`}
                    style={{ textTransform: 'none' }}
                    onClick={() => setOllamaModel(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="settings-section">
            <div className="section-label">Startup Ops Pulse Alert Language</div>
            <div className="chip-grid">
              {(
                [
                  { id: 'auto', label: 'Auto Detect' },
                  { id: 'ar', label: 'العربية' },
                  { id: 'en', label: 'English' },
                  { id: 'fr', label: 'Français' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`flat-chip ${preferredLanguage === opt.id ? 'is-active' : ''}`}
                  onClick={() => setPreferredLanguage(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          {errorMsg && <div className="settings-error">{errorMsg}</div>}
        </div>

        <footer className="settings-footer">
          <button type="button" className="flat-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="flat-btn is-primary" disabled={saving}>
            <Check size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            {saving ? 'Saving...' : 'Save & Apply'}
          </button>
        </footer>
      </form>
    </div>
  );
}
