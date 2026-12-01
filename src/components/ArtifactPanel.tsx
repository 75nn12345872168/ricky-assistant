import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { marked } from 'marked';
import {
  Activity,
  BarChart3,
  BookOpen,
  Brain,
  Camera,
  Check,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  History as HistoryIcon,
  Image as ImageIcon,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Monitor,
  Plus,
  Search,
  SendHorizontal,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  VALID_MOODS,
  VALID_THEMES,
  type ArtifactHistorySummary,
  type ArtifactItem,
  type ChartPoint,
  type MemoryFact,
  type Mood,
  type NoteSummary,
  type RickyStateSnapshot,
  type StudioStatePayload,
  type ThemeName,
} from '../../shared/ipc';
import { THEMES } from '../themes';
import { MermaidDiagram } from './MermaidDiagram';

marked.setOptions({
  gfm: true,
  breaks: true,
});

function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '');
}

function renderMarkdownHtml(markdown: string): string {
  const raw = marked.parse(markdown, { async: false });
  return sanitizeHtml(typeof raw === 'string' ? raw : '');
}

const CHART_COLORS = [
  '#7dd3fc',
  '#6ee7b7',
  '#c4b5fd',
  '#fcd34d',
  '#fda4af',
  '#93c5fd',
  '#fdba74',
];

function ArtifactChart({
  chartType,
  data,
  unit,
  summary,
}: {
  chartType: 'bar' | 'line' | 'pie';
  data: ChartPoint[];
  unit?: string;
  summary?: string;
}) {
  if (data.length === 0) {
    return <p className="artifact-muted">No chart data available.</p>;
  }

  const maxVal = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  const totalVal = data.reduce((sum, d) => sum + Math.max(0, d.value), 0) || 1;
  const suffix = unit ? ` ${unit}` : '';

  if (chartType === 'pie') {
    let startAngle = -Math.PI / 2;
    const cx = 110;
    const cy = 110;
    const r = 82;
    const innerR = 46;

    const slices = data.map((point, idx) => {
      const value = Math.max(0, point.value);
      const angle = (value / totalVal) * Math.PI * 2;
      const endAngle = startAngle + angle;
      const largeArc = angle > Math.PI ? 1 : 0;

      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const ix1 = cx + innerR * Math.cos(endAngle);
      const iy1 = cy + innerR * Math.sin(endAngle);
      const ix2 = cx + innerR * Math.cos(startAngle);
      const iy2 = cy + innerR * Math.sin(startAngle);

      const d =
        angle >= Math.PI * 1.999
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
          : `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;

      startAngle = endAngle;
      return {
        ...point,
        path: d,
        color: point.color || CHART_COLORS[idx % CHART_COLORS.length],
        pct: Math.round((value / totalVal) * 100),
      };
    });

    return (
      <div className="chart-block">
        <div className="pie-layout">
          <svg viewBox="0 0 220 220" className="pie-svg">
            {slices.map((s) => (
              <path key={s.label} d={s.path} fill={s.color} opacity="0.9" />
            ))}
          </svg>
          <div className="pie-legend">
            {slices.map((s) => (
              <div key={s.label} className="pie-legend-row">
                <span className="legend-swatch" style={{ backgroundColor: s.color }} />
                <span className="legend-label" dir="auto">
                  {s.label}
                </span>
                <span className="legend-val">
                  {s.value}
                  {suffix} ({s.pct}%)
                </span>
              </div>
            ))}
          </div>
        </div>
        {summary && (
          <p className="artifact-summary" dir="auto">
            {summary}
          </p>
        )}
      </div>
    );
  }

  if (chartType === 'line') {
    const width = 460;
    const height = 220;
    const padX = 36;
    const padY = 26;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const points = data.map((d, i) => {
      const x =
        data.length === 1 ? padX + innerW / 2 : padX + (i / (data.length - 1)) * innerW;
      const y = padY + innerH - (Math.max(0, d.value) / maxVal) * innerH;
      return { ...d, x, y };
    });

    const polyPoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

    return (
      <div className="chart-block">
        <svg viewBox={`0 0 ${width} ${height}`} className="line-svg">
          <line
            x1={padX}
            y1={padY + innerH}
            x2={width - padX}
            y2={padY + innerH}
            stroke="#2a3140"
            strokeWidth="1"
          />
          <polyline
            fill="none"
            stroke="#7dd3fc"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polyPoints}
          />
          {points.map((p) => (
            <g key={p.label}>
              <circle cx={p.x} cy={p.y} r="4" fill="#dce8ff" />
              <text x={p.x} y={p.y - 10} textAnchor="middle" className="svg-val-label">
                {p.value}
                {unit ?? ''}
              </text>
              <text x={p.x} y={height - 6} textAnchor="middle" className="svg-axis-label">
                {p.label.slice(0, 10)}
              </text>
            </g>
          ))}
        </svg>
        {summary && (
          <p className="artifact-summary" dir="auto">
            {summary}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="chart-block">
      <div className="bar-list">
        {data.map((point, idx) => {
          const pct = Math.max(2, Math.round((Math.abs(point.value) / maxVal) * 100));
          const color = point.color || CHART_COLORS[idx % CHART_COLORS.length];
          return (
            <div key={point.label} className="bar-row">
              <div className="bar-meta">
                <span className="bar-label" dir="auto">
                  {point.label}
                </span>
                <span className="bar-value">
                  {point.value}
                  {suffix}
                </span>
              </div>
              <div className="bar-track">
                <div className="bar-fill" style={{ width: `${pct}%`, backgroundColor: color }} />
              </div>
            </div>
          );
        })}
      </div>
      {summary && (
        <p className="artifact-summary" dir="auto">
          {summary}
        </p>
      )}
    </div>
  );
}

interface ArtifactPanelProps {
  artifact: ArtifactItem;
  notes: NoteSummary[];
  studio: StudioStatePayload;
  history: ArtifactHistorySummary[];
  facts: MemoryFact[];
  state: RickyStateSnapshot;
  windowControls?: ReactNode;
  onShowMenu: () => void;
  onShowNotes: () => void;
  onShowStudio: () => void;
  onShowHistory: () => void;
  onSearchHistory: (query: string) => Promise<void>;
  onOpenHistoryItem: (historyId: number) => void;
  onDeleteHistoryItem: (historyId: number) => Promise<void>;
  onDeleteFact: (factId: number) => Promise<void>;
  onOpenNote: (filename: string) => void;
  onSaveNote: (title: string, content: string) => Promise<void>;
  onDeleteNote: (filename: string) => Promise<void>;
  onSelectMood: (mood: Mood) => void;
  onSelectTheme: (theme: ThemeName) => void;
  onQuickPrompt: (prompt: string) => void;
  onCaptureScreen: () => void;
  onOpenExternalUrl: (url: string) => void;
  onUploadReferencePhoto: () => Promise<void>;
  onRemoveReferencePhoto: () => Promise<void>;
  onOpenStudioImage: (imageId: number | null) => void;
  onDeleteStudioImage: (imageId: number) => Promise<void>;
  onToggleMiniMode: () => void;
  onRunOpsPulse: () => void;
  onOpenSettings: () => void;
}

export function ArtifactPanel({
  artifact,
  notes,
  studio,
  history,
  facts,
  state,
  windowControls,
  onShowMenu,
  onShowNotes,
  onShowStudio,
  onShowHistory,
  onSearchHistory,
  onOpenHistoryItem,
  onDeleteHistoryItem,
  onDeleteFact,
  onOpenNote,
  onSaveNote,
  onDeleteNote,
  onSelectMood,
  onSelectTheme,
  onQuickPrompt,
  onCaptureScreen,
  onOpenExternalUrl,
  onUploadReferencePhoto,
  onRemoveReferencePhoto,
  onOpenStudioImage,
  onDeleteStudioImage,
  onToggleMiniMode,
  onRunOpsPulse,
  onOpenSettings,
}: ArtifactPanelProps) {
  const [creatingNote, setCreatingNote] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [copiedTerminal, setCopiedTerminal] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'artifacts' | 'facts'>('all');

  const focusedStudioImage = useMemo(() => {
    if (artifact.kind !== 'studio' || !artifact.focusedImageId) return null;
    const pool = studio.images.length > 0 ? studio.images : artifact.images;
    return pool.find((img) => img.id === artifact.focusedImageId) ?? null;
  }, [artifact, studio.images]);

  useEffect(() => {
    if (!focusedStudioImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenStudioImage(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusedStudioImage, onOpenStudioImage]);

  const renderedMarkdown = useMemo(() => {
    if (artifact.kind === 'note') {
      return renderMarkdownHtml(artifact.note.content);
    }
    if (artifact.kind === 'markdown') {
      return renderMarkdownHtml(artifact.markdown);
    }
    if (artifact.kind === 'search') {
      return renderMarkdownHtml(artifact.markdown);
    }
    return '';
  }, [artifact]);

  const handleMarkdownClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a');
    if (anchor?.href && /^https?:\/\//i.test(anchor.href)) {
      e.preventDefault();
      onOpenExternalUrl(anchor.href);
    }
  };

  const handleCreateNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteBody.trim()) return;
    setSaving(true);
    try {
      await onSaveNote(noteTitle.trim() || 'Untitled Note', noteBody);
      setNoteTitle('');
      setNoteBody('');
      setCreatingNote(false);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!focusedStudioImage || !editPrompt.trim()) return;
    const instruction = editPrompt.trim();
    setEditPrompt('');
    onQuickPrompt(`Edit photo #${focusedStudioImage.id}: ${instruction}`);
  };

  const handleCopyTerminal = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTerminal(true);
      window.setTimeout(() => setCopiedTerminal(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const studioImages =
    artifact.kind === 'studio'
      ? studio.images.length >= artifact.images.length
        ? studio.images
        : artifact.images
      : studio.images;
  const hasRefPhoto = studio.hasReferencePhoto;
  const refDataUrl = studio.referenceDataUrl;

  return (
    <aside className="artifact-panel" aria-label="Artifact Panel">
      <header className="artifact-header">
        <div className="artifact-header-title">
          <span className="artifact-kind-tag">{artifact.kind.replace('-', ' ')}</span>
          <h2 dir="auto">{artifact.title}</h2>
        </div>

        <div className="artifact-header-right">
          <nav className="artifact-tabs" aria-label="Artifact views">
            <button
              type="button"
              className={`flat-tab ${artifact.kind === 'menu' ? 'is-active' : ''}`}
              onClick={() => {
                setCreatingNote(false);
                onShowMenu();
              }}
            >
              <LayoutGrid size={13} />
              <span>Menu</span>
            </button>
            <button
              type="button"
              className={`flat-tab ${artifact.kind === 'notes-list' || artifact.kind === 'note' ? 'is-active' : ''}`}
              onClick={() => {
                setCreatingNote(false);
                onShowNotes();
              }}
            >
              <FileText size={13} />
              <span>Notes ({notes.length})</span>
            </button>
            <button
              type="button"
              className={`flat-tab ${artifact.kind === 'studio' ? 'is-active' : ''}`}
              onClick={() => {
                setCreatingNote(false);
                onShowStudio();
              }}
            >
              <ImageIcon size={13} />
              <span>Studio ({studio.images.length})</span>
            </button>
            <button
              type="button"
              className={`flat-tab ${artifact.kind === 'history' ? 'is-active' : ''}`}
              onClick={() => {
                setCreatingNote(false);
                setHistoryQuery('');
                onShowHistory();
              }}
            >
              <HistoryIcon size={13} />
              <span>History ({history.length})</span>
            </button>
            <button
              type="button"
              className="flat-tab"
              onClick={() => setCreatingNote((prev) => !prev)}
              title="New local Markdown note"
            >
              <Plus size={13} />
              <span>New</span>
            </button>
            {state.computerUseMode && (
              <button
                type="button"
                className="flat-tab"
                onClick={onCaptureScreen}
                title="Capture screen preview"
              >
                <Camera size={13} />
                <span>Screen</span>
              </button>
            )}
          </nav>
          {windowControls}
        </div>
      </header>

      <div className="artifact-body">
        {creatingNote ? (
          <form className="note-composer" onSubmit={handleCreateNoteSubmit}>
            <div className="section-label">New Markdown Note (/notes)</div>
            <input
              type="text"
              className="flat-field"
              dir="auto"
              placeholder="Note title..."
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              autoFocus
            />
            <textarea
              className="flat-textarea"
              dir="auto"
              placeholder="Write Markdown content..."
              rows={12}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
            />
            <div className="composer-actions">
              <button type="submit" className="flat-btn is-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Note'}
              </button>
              <button
                type="button"
                className="flat-btn"
                onClick={() => setCreatingNote(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : artifact.kind === 'menu' ? (
          <div className="menu-view">
            <section className="menu-section">
              <div className="section-label">Windows 11 HUD &amp; Computer Use</div>
              <div className="capability-list">
                <div className="capability-row">
                  <div>
                    <div className="capability-name">toggle_mini_mode</div>
                    <div className="capability-desc">
                      Shrink Ricky into a 320×140 Always-on-Top floating pill in the bottom-right corner, or say &ldquo;expand window&rdquo; to restore.
                    </div>
                  </div>
                  <button type="button" className="flat-mini-btn" onClick={onToggleMiniMode}>
                    <Minimize2 size={12} />
                    <span>Mini-HUD</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">take_screenshot</div>
                    <div className="capability-desc">
                      Screen Vision — ask &ldquo;what is on my screen?&rdquo; or &ldquo;explain the error in my terminal&rdquo;.
                    </div>
                  </div>
                  <button type="button" className="flat-mini-btn" onClick={onCaptureScreen}>
                    <Camera size={12} />
                    <span>Capture</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">open_app · run_powershell · type_text</div>
                    <div className="capability-desc">
                      Toggle <strong>Computer Use</strong> ON to launch Windows apps/URLs, run guarded PowerShell commands, and type text (Arabic &amp; English) into active windows.
                    </div>
                  </div>
                  <span className={`cu-status-pill ${state.computerUseMode ? 'is-on' : ''}`}>
                    <Monitor size={11} />
                    <span>{state.computerUseMode ? 'ON' : 'OFF'}</span>
                  </span>
                </div>
              </div>
            </section>

            <section className="menu-section">
              <div className="section-label">Built-in Multilingual Voice &amp; Text Tools</div>
              <div className="capability-list">
                <div className="capability-row">
                  <div>
                    <div className="capability-name">web_search</div>
                    <div className="capability-desc" dir="auto">
                      Free live web search via Gemini Google Search Grounding — clean prose with clickable sources in your language.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="flat-mini-btn"
                    onClick={() =>
                      onQuickPrompt('Search the web for the latest news about Electron and Vite')
                    }
                  >
                    <Globe size={12} />
                    <span>Try</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">render_mermaid</div>
                    <div className="capability-desc" dir="auto">
                      Generate &amp; iteratively edit flowcharts and diagrams in Arabic, English, or French with auto-sanitized syntax.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="flat-mini-btn"
                    onClick={() =>
                      onQuickPrompt(
                        'Draw a clean Mermaid flowchart showing how Ricky processes voice and tools',
                      )
                    }
                  >
                    <GitBranch size={12} />
                    <span>Demo</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">generate_image · edit_image · open_image</div>
                    <div className="capability-desc" dir="auto">
                      Free Image &amp; Thumbnail Studio (Gemini + Pollinations.ai fallback), 3-column numbered grid, reference photo support, and voice edits.
                    </div>
                  </div>
                  <button type="button" className="flat-mini-btn" onClick={onShowStudio}>
                    <ImageIcon size={12} />
                    <span>Open</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">
                      Startup Ops Pulse · Shadow Auditor · Zero-Config Settings
                    </div>
                    <div className="capability-desc">
                      Run a live cross-platform project &amp; Task Scheduler health audit or configure Gemini, OpenRouter, and local Ollama (<code>qwen2.5-coder:3b</code>).
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="flat-mini-btn" onClick={onRunOpsPulse}>
                      <Activity size={12} />
                      <span>Pulse</span>
                    </button>
                    <button type="button" className="flat-mini-btn" onClick={onOpenSettings}>
                      <Settings size={12} />
                      <span>Setup</span>
                    </button>
                  </div>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">
                      locate_project · search_project · check_scheduled_tasks · patch_project_file · verify_project_run
                    </div>
                    <div className="capability-desc">
                      Closed-Loop Project Doctor — locate projects (Arabic/English + <code>.lnk</code>/<code>.url</code>), audit Task Scheduler &amp; data timestamps, apply guarded Before/After patches with <code>.ricky_backups/</code>, and verify runs with automatic rollback on failure.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="flat-mini-btn"
                    onClick={() => onQuickPrompt('Locate the Ricky project and audit its data timestamps')}
                  >
                    <span>Diagnose</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">remember_fact · recall_facts</div>
                    <div className="capability-desc">
                      Persistent SQLite memory (<code>/data/ricky_memory.db</code>) injected into Ricky&apos;s system prompt plus searchable Artifact History.
                    </div>
                  </div>
                  <button type="button" className="flat-mini-btn" onClick={onShowHistory}>
                    <HistoryIcon size={12} />
                    <span>History</span>
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">save_note · list_notes · read_note</div>
                    <div className="capability-desc">
                      Create, list, and open local Markdown notes inside the project <code>/notes</code> folder.
                    </div>
                  </div>
                  <button type="button" className="flat-mini-btn" onClick={onShowNotes}>
                    Open
                  </button>
                </div>

                <div className="capability-row">
                  <div>
                    <div className="capability-name">display_artifact</div>
                    <div className="capability-desc">
                      Render structured Markdown reports, data charts, or images in this panel.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="flat-mini-btn"
                    onClick={() =>
                      onQuickPrompt(
                        'Display a quick bar chart comparing latency of Voice Live vs Text commands',
                      )
                    }
                  >
                    <BarChart3 size={12} />
                    <span>Demo</span>
                  </button>
                </div>
              </div>
            </section>

            <section className="menu-section">
              <div className="section-label">Face Moods</div>
              <div className="chip-grid">
                {VALID_MOODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`flat-chip ${state.mood === m ? 'is-active' : ''}`}
                    onClick={() => onSelectMood(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </section>

            <section className="menu-section">
              <div className="section-label">Background Tint Themes</div>
              <div className="chip-grid">
                {VALID_THEMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`flat-chip ${state.theme === t ? 'is-active' : ''}`}
                    onClick={() => onSelectTheme(t)}
                  >
                    <span
                      className="theme-dot"
                      style={{ backgroundColor: THEMES[t].accent }}
                    />
                    <span>{THEMES[t].label}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="menu-section">
              <div className="section-label">System Status</div>
              <div className="status-kv">
                <div className="kv-row">
                  <span>Live Model</span>
                  <code>{state.model}</code>
                </div>
                <div className="kv-row">
                  <span>API Key Pool</span>
                  <span>
                    {state.activeKeyLabel} ({state.geminiKeyCount} Gemini
                    {state.hasOpenRouterKey ? ' + OpenRouter' : ''})
                  </span>
                </div>
                <div className="kv-row">
                  <span>Computer Use Mode</span>
                  <span>{state.computerUseMode ? 'Active (Desktop Control)' : 'Standby'}</span>
                </div>
                <div className="kv-row">
                  <span>Multilingual Mirroring</span>
                  <span>Auto (Arabic · English · French · Any)</span>
                </div>
                <div className="kv-row">
                  <span>Memory DB (SQLite)</span>
                  <span>
                    {facts.length} facts · {history.length} archived artifacts
                  </span>
                </div>
                <div className="kv-row">
                  <span>Studio &amp; Notes</span>
                  <span>
                    {studio.images.length} images · {notes.length} notes
                  </span>
                </div>
              </div>
            </section>
          </div>
        ) : artifact.kind === 'history' ? (
          <div className="history-view">
            <div className="history-search-row">
              <div className="history-search-box">
                <Search size={13} className="history-search-icon" />
                <input
                  type="text"
                  className="history-search-input"
                  dir="auto"
                  value={historyQuery}
                  onChange={(e) => {
                    const q = e.target.value;
                    setHistoryQuery(q);
                    void onSearchHistory(q);
                  }}
                  placeholder="Search past artifacts or remembered facts..."
                  aria-label="Search history and memory"
                />
                {historyQuery && (
                  <button
                    type="button"
                    className="history-clear-btn"
                    onClick={() => {
                      setHistoryQuery('');
                      void onSearchHistory('');
                    }}
                    title="Clear search"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="history-filter-tabs">
                <button
                  type="button"
                  className={`flat-mini-btn ${historyFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setHistoryFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`flat-mini-btn ${historyFilter === 'artifacts' ? 'is-active' : ''}`}
                  onClick={() => setHistoryFilter('artifacts')}
                >
                  Artifacts ({history.length})
                </button>
                <button
                  type="button"
                  className={`flat-mini-btn ${historyFilter === 'facts' ? 'is-active' : ''}`}
                  onClick={() => setHistoryFilter('facts')}
                >
                  Facts ({facts.length})
                </button>
              </div>
            </div>

            {(historyFilter === 'all' || historyFilter === 'artifacts') && (
              <section className="menu-section">
                <div className="section-label">Artifact History ({history.length})</div>
                {history.length === 0 ? (
                  <div className="empty-state compact-empty">
                    <HistoryIcon size={18} />
                    <p>
                      {historyQuery
                        ? `No past artifacts matched "${historyQuery}".`
                        : 'No past artifacts saved yet. Searches, diagrams, notes, screenshots, and command outputs will appear here automatically.'}
                    </p>
                  </div>
                ) : (
                  <div className="notes-rows">
                    {history.map((item) => (
                      <div key={item.id} className="note-row">
                        <button
                          type="button"
                          className="note-row-main"
                          onClick={() => onOpenHistoryItem(item.id)}
                        >
                          <div className="history-item-head">
                            <span className="history-kind-pill">{item.kind}</span>
                            <span className="note-row-title" dir="auto">
                              {item.title}
                            </span>
                          </div>
                          <div className="note-row-preview" dir="auto">
                            {item.preview}
                          </div>
                          <div className="note-row-meta">
                            <span>{new Date(item.createdAt).toLocaleString()}</span>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="icon-delete-btn"
                          onClick={() => void onDeleteHistoryItem(item.id)}
                          title="Delete from history"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {(historyFilter === 'all' || historyFilter === 'facts') && (
              <section className="menu-section">
                <div className="section-label">
                  Remembered Facts (/data/ricky_memory.db · {facts.length})
                </div>
                {facts.length === 0 ? (
                  <div className="empty-state compact-empty">
                    <Brain size={18} />
                    <p>
                      {historyQuery
                        ? `No remembered facts matched "${historyQuery}".`
                        : 'No facts remembered yet. Tell Ricky "remember that my name is..." or "افتكر إني بحب..." and it will persist here.'}
                    </p>
                  </div>
                ) : (
                  <div className="notes-rows">
                    {facts.map((fact) => (
                      <div key={fact.id} className="note-row fact-row">
                        <div className="fact-row-main">
                          <div className="history-item-head">
                            <span className="history-kind-pill is-fact">{fact.category}</span>
                            <span className="fact-key" dir="auto">
                              {fact.key}
                            </span>
                          </div>
                          <div className="fact-value" dir="auto">
                            {fact.value}
                          </div>
                          <div className="note-row-meta">
                            <span>Updated {new Date(fact.updatedAt).toLocaleString()}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="icon-delete-btn"
                          onClick={() => void onDeleteFact(fact.id)}
                          title={`Forget "${fact.key}"`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : artifact.kind === 'diff' ? (
          <div className="diff-view">
            <div className="diff-meta-bar">
              <div className="diff-file-info">
                <code className="diff-file-path" dir="ltr">
                  {artifact.filePath}
                </code>
                <span className="diff-line-note">
                  Line {artifact.startLine} · {artifact.matchCount} match
                  {artifact.matchCount === 1 ? '' : 'es'}
                </span>
              </div>
              <div className="diff-badges-col">
                {artifact.shadowAudit && (
                  <span
                    className={`shadow-audit-badge is-${artifact.shadowAudit.status}`}
                    title={`Audited by ${artifact.shadowAudit.auditor}`}
                  >
                    {artifact.shadowAudit.status === 'warning' ? (
                      <ShieldAlert size={11} />
                    ) : (
                      <ShieldCheck size={11} />
                    )}
                    <span>
                      {artifact.shadowAudit.status === 'warning'
                        ? 'Shadow Audit: Warning'
                        : 'Shadow Audited'}
                    </span>
                  </span>
                )}
                <span className={`diff-status-badge is-${artifact.status}`}>
                  {artifact.status === 'pending'
                    ? 'Awaiting Confirmation'
                    : artifact.status === 'applied'
                      ? 'Applied · Backup Saved'
                      : 'Cancelled'}
                </span>
              </div>
            </div>

            {artifact.shadowAudit && (
              <div className={`shadow-audit-box is-${artifact.shadowAudit.status}`}>
                <div className="shadow-audit-head">
                  <strong>{artifact.shadowAudit.auditor}</strong>
                  <span>{artifact.shadowAudit.summary}</span>
                </div>
                {artifact.shadowAudit.issues.length > 0 && (
                  <ul className="shadow-audit-issues">
                    {artifact.shadowAudit.issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {artifact.summary && (
              <p className="artifact-summary" dir="auto">
                {artifact.summary}
              </p>
            )}

            <div className="diff-backup-row">
              <span className="section-label">Backup</span>
              <code dir="ltr">{artifact.backupPath}</code>
            </div>

            <div className="diff-panes">
              <div className="diff-block is-before">
                <div className="diff-block-head">Before</div>
                <pre className="diff-pre" dir="ltr">
                  <code>{artifact.beforeSnippet}</code>
                </pre>
              </div>

              <div className="diff-block is-after">
                <div className="diff-block-head">After</div>
                <pre className="diff-pre" dir="ltr">
                  <code>{artifact.afterSnippet}</code>
                </pre>
              </div>
            </div>
          </div>
        ) : artifact.kind === 'terminal' ? (
          <div className="terminal-view">
            <div className="terminal-cmd-bar">
              <div className="terminal-cmd-line">
                {artifact.blocked ? (
                  <ShieldAlert size={14} className="term-icon-blocked" />
                ) : (
                  <Terminal size={14} className="term-icon-ok" />
                )}
                <code dir="ltr">PS&gt; {artifact.command}</code>
              </div>
              <div className="terminal-badges">
                <span
                  className={`term-exit-badge ${
                    artifact.blocked
                      ? 'is-blocked'
                      : artifact.exitCode === 0
                        ? 'is-ok'
                        : 'is-err'
                  }`}
                >
                  {artifact.blocked ? 'BLOCKED' : `EXIT ${artifact.exitCode}`}
                </span>
                <button
                  type="button"
                  className="flat-mini-btn"
                  onClick={() =>
                    void handleCopyTerminal(
                      [artifact.stdout, artifact.stderr].filter(Boolean).join('\n') ||
                        artifact.command,
                    )
                  }
                >
                  {copiedTerminal ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedTerminal ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {artifact.stdout && (
              <div className="terminal-section">
                <div className="section-label">Output (stdout)</div>
                <pre className="terminal-pre" dir="auto">
                  <code>{artifact.stdout}</code>
                </pre>
              </div>
            )}

            {artifact.stderr && (
              <div className="terminal-section">
                <div className="section-label">
                  {artifact.blocked ? 'Safety Guard' : 'Error Output (stderr)'}
                </div>
                <pre className="terminal-pre is-stderr" dir="auto">
                  <code>{artifact.stderr}</code>
                </pre>
              </div>
            )}

            {!artifact.stdout && !artifact.stderr && (
              <p className="artifact-muted">Command completed with no output.</p>
            )}
          </div>
        ) : artifact.kind === 'search' ? (
          <div className="search-view">
            <div className="search-query-bar" dir="auto">
              <Globe size={13} className="search-query-icon" />
              <span>{artifact.query}</span>
            </div>

            <article
              className="markdown-content"
              dir="auto"
              onClick={handleMarkdownClick}
              dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
            />

            {artifact.sources.length > 0 && (
              <section className="search-sources">
                <div className="section-label">Sources ({artifact.sources.length})</div>
                <div className="sources-list">
                  {artifact.sources.map((src, idx) => (
                    <button
                      key={src.url}
                      type="button"
                      className="source-link-row"
                      onClick={() => onOpenExternalUrl(src.url)}
                    >
                      <span className="source-index">{idx + 1}</span>
                      <span className="source-title" dir="auto">
                        {src.title}
                      </span>
                      <ExternalLink size={12} className="source-ext-icon" />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : artifact.kind === 'mermaid' ? (
          <MermaidDiagram code={artifact.code} description={artifact.description} />
        ) : artifact.kind === 'studio' ? (
          <div className="studio-view">
            <div className="studio-toolbar">
              <div className="studio-ref-group">
                {hasRefPhoto && refDataUrl ? (
                  <div className="ref-thumb-wrap">
                    <img
                      src={refDataUrl}
                      alt="Reference photo"
                      className="ref-thumb"
                    />
                    <span className="ref-label">reference.png</span>
                    <button
                      type="button"
                      className="icon-delete-btn"
                      onClick={() => void onRemoveReferencePhoto()}
                      title="Remove reference photo"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <span className="artifact-muted">
                    No reference photo (/assets/reference.png)
                  </span>
                )}
              </div>

              <button
                type="button"
                className="flat-mini-btn"
                onClick={() => void onUploadReferencePhoto()}
              >
                <Upload size={12} />
                <span>Upload Reference Photo</span>
              </button>
            </div>

            {artifact.statusNote && (
              <div className="studio-status-note" dir="auto">
                {artifact.statusNote}
              </div>
            )}

            {studioImages.length === 0 ? (
              <div className="empty-state" dir="auto">
                <ImageIcon size={22} />
                <p>Your Image &amp; Thumbnail Studio is empty.</p>
                <p className="artifact-muted">
                  Try saying or typing: &ldquo;Generate a futuristic cyberpunk YouTube thumbnail&rdquo; or &ldquo;صمم صورة مصغرة احترافية عن الذكاء الاصطناعي&rdquo;.
                </p>
              </div>
            ) : (
              <div className="studio-grid">
                {studioImages.map((img) => (
                  <div key={img.id} className="studio-tile">
                    <div
                      className="studio-tile-media"
                      onClick={() => onOpenStudioImage(img.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenStudioImage(img.id);
                        }
                      }}
                    >
                      <img src={img.dataUrl} alt={`Photo #${img.id}`} loading="lazy" />
                      <span className="studio-id-badge">#{img.id}</span>
                      <span className="studio-open-hint" title="Open full screen">
                        <Maximize2 size={11} />
                      </span>
                    </div>
                    <div className="studio-tile-footer">
                      <span className="studio-tile-prompt" dir="auto" title={img.prompt}>
                        {img.prompt}
                      </span>
                      <button
                        type="button"
                        className="studio-tile-del"
                        onClick={() => void onDeleteStudioImage(img.id)}
                        title={`Delete photo #${img.id}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {focusedStudioImage && (
              <div
                className="studio-lightbox"
                role="dialog"
                aria-modal="true"
                aria-label={`Photo #${focusedStudioImage.id} full screen`}
              >
                <div className="lightbox-topbar">
                  <div className="lightbox-meta">
                    <span className="studio-id-badge is-inline">
                      #{focusedStudioImage.id}
                    </span>
                    <span className="lightbox-source">
                      {focusedStudioImage.source === 'gemini'
                        ? 'Gemini Image'
                        : 'Pollinations.ai'}
                      {focusedStudioImage.basedOnId
                        ? ` · Edited from #${focusedStudioImage.basedOnId}`
                        : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="flat-mini-btn"
                    onClick={() => onOpenStudioImage(null)}
                  >
                    <X size={13} />
                    <span>Close</span>
                  </button>
                </div>

                <div className="lightbox-stage">
                  <img
                    src={focusedStudioImage.dataUrl}
                    alt={`Photo #${focusedStudioImage.id}`}
                    className="lightbox-img"
                  />
                </div>

                <div className="lightbox-bottom">
                  <p className="lightbox-prompt" dir="auto">
                    {focusedStudioImage.prompt}
                  </p>
                  <form className="compact-input-bar" onSubmit={handleQuickEditSubmit}>
                    <input
                      type="text"
                      className="compact-text-input"
                      dir="auto"
                      value={editPrompt}
                      onChange={(e) => setEditPrompt(e.target.value)}
                      placeholder={`Edit #${focusedStudioImage.id} (e.g. "add blue sunglasses", "change background to forest")...`}
                    />
                    <button
                      type="submit"
                      className="compact-send-btn"
                      disabled={!editPrompt.trim()}
                      aria-label="Apply edit"
                    >
                      <SendHorizontal size={14} />
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        ) : artifact.kind === 'notes-list' ? (
          <div className="notes-list-view">
            {notes.length === 0 ? (
              <div className="empty-state">
                <BookOpen size={20} />
                <p>No notes saved in <code>/notes</code> yet.</p>
                <p className="artifact-muted">
                  Ask Ricky &ldquo;save a note about my project plan&rdquo; or click New above.
                </p>
              </div>
            ) : (
              <div className="notes-rows">
                {notes.map((n) => (
                  <div key={n.filename} className="note-row">
                    <button
                      type="button"
                      className="note-row-main"
                      onClick={() => onOpenNote(n.filename)}
                    >
                      <div className="note-row-title" dir="auto">
                        {n.title}
                      </div>
                      <div className="note-row-preview" dir="auto">
                        {n.preview}
                      </div>
                      <div className="note-row-meta">
                        <code>{n.filename}</code>
                        <span>{new Date(n.updatedAt).toLocaleString()}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="icon-delete-btn"
                      onClick={() => void onDeleteNote(n.filename)}
                      title={`Delete ${n.filename}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : artifact.kind === 'note' ? (
          <div className="markdown-view">
            <div className="note-bar">
              <code>notes/{artifact.note.filename}</code>
              <button type="button" className="flat-mini-btn" onClick={onShowNotes}>
                All Notes
              </button>
            </div>
            <article
              className="markdown-content"
              dir="auto"
              onClick={handleMarkdownClick}
              dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
            />
          </div>
        ) : artifact.kind === 'markdown' ? (
          <div className="markdown-view">
            {artifact.subtitle && (
              <div className="artifact-subtitle" dir="auto">
                {artifact.subtitle}
              </div>
            )}
            <article
              className="markdown-content"
              dir="auto"
              onClick={handleMarkdownClick}
              dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
            />
          </div>
        ) : artifact.kind === 'chart' ? (
          <ArtifactChart
            chartType={artifact.chartType}
            data={artifact.data}
            unit={artifact.unit}
            summary={artifact.summary}
          />
        ) : artifact.kind === 'image' ? (
          <div className="image-view">
            {artifact.imageUrl ? (
              <img src={artifact.imageUrl} alt={artifact.title} className="artifact-image" />
            ) : (
              <div className="empty-state">
                <Sparkles size={18} />
                <p>No image URL provided.</p>
              </div>
            )}
            {artifact.caption && (
              <p className="artifact-summary" dir="auto">
                {artifact.caption}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
