import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { OpsPulseSummary } from '../shared/ipc';
import { classifyPowerShellCommand } from './guardrails';
import { getDesktopSearchDirs, stripWrappingQuotes } from './windowsControl';

const execFileAsync = promisify(execFile);

const COMMON_PROJECT_SUBDIRS = [
  'Desktop',
  'projects',
  'Projects',
  'dev',
  'Dev',
  'code',
  'Code',
  'workspace',
  'Workspace',
  join('.gemini', 'antigravity', 'scratch'),
];

export function getDynamicScanRoots(): string[] {
  const home = homedir();
  const candidates = [
    home,
    ...COMMON_PROJECT_SUBDIRS.map((sub) => join(home, sub)),
    ...getDesktopSearchDirs(),
  ];

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of candidates) {
    if (!dir) continue;
    const resolved = resolve(dir);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.ricky_backups',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.npm',
  '.yarn',
  '.pnpm-store',
  '.vscode',
  '.idea',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'dist-electron',
  'build',
  'out',
  'release',
  'coverage',
  'appdata',
  'application data',
  'cookies',
  'local settings',
  'nethood',
  'printhood',
  'recent',
  'sendto',
  'start menu',
  'templates',
  'intelgraphicsprofiles',
  'saved games',
  'searches',
  'links',
  'contacts',
  'favorites',
  '3d objects',
  'music',
  'pictures',
  'videos',
  'onedrive',
]);

// Unrelated browser/system/desktop processes that should NEVER be reported as project processes
// unless their command line explicitly references the target project path or folder name.
const NOISY_PROCESS_NAMES = new Set([
  'msedgewebview2.exe',
  'svchost.exe',
  'chatgpt.exe',
  'codex.exe',
  'protondrive.exe',
  'msedge.exe',
  'chrome.exe',
  'explorer.exe',
  'runtimebroker.exe',
  'searchhost.exe',
]);

/**
 * Parse a JSON object emitted by text/offline models, auto-healing common truncation and
 * formatting issues: missing trailing `}` / `]`, unclosed string quotes, trailing commas,
 * and unescaped Windows path backslashes (e.g. `C:\Users\...`).
 */
export function parsePossiblyTruncatedJson(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;

  let candidate = raw.trim();
  // Strip optional markdown code fences
  candidate = candidate
    .replace(/^```(?:json|javascript|js|ts)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = candidate.indexOf('{');
  if (firstBrace === -1) return null;
  candidate = candidate.slice(firstBrace);

  const tryParse = (str: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Continue to repair pass
    }
    return null;
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  // Escape invalid Windows backslashes inside string literals and auto-close truncated quotes/braces
  let repaired = '';
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) {
        repaired += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        const next = candidate[i + 1];
        if (!next) {
          // Dangling backslash right at EOF inside a truncated string
          continue;
        }
        if (/["\\/bfnrtu]/.test(next)) {
          repaired += ch;
          escaped = true;
        } else {
          // Unescaped Windows path separator like \U or \a -> escape it
          repaired += '\\\\';
        }
        continue;
      }
      if (ch === '"') {
        inString = false;
        repaired += ch;
        continue;
      }
      if (ch === '\n') {
        repaired += '\\n';
        continue;
      }
      if (ch === '\r') {
        continue;
      }
      repaired += ch;
    } else {
      if (ch === '"') {
        inString = true;
        repaired += ch;
      } else if (ch === '{') {
        stack.push('}');
        repaired += ch;
      } else if (ch === '[') {
        stack.push(']');
        repaired += ch;
      } else if (ch === '}' || ch === ']') {
        if (stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
        }
        repaired += ch;
        if (stack.length === 0) {
          break;
        }
      } else {
        repaired += ch;
      }
    }
  }

  if (inString) {
    repaired += '"';
  }

  // Clean dangling trailing punctuation before closing open brackets/braces
  repaired = repaired.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
  // If truncated right after `"key":`, fill null so JSON stays valid
  if (/:\s*$/.test(repaired)) {
    repaired += 'null';
  }
  while (stack.length > 0) {
    repaired += stack.pop();
  }

  const healed = tryParse(repaired);
  if (healed) return healed;

  // Retry after trimming trailing incomplete key-value fragment before closing braces
  const trimmedTail = repaired.replace(/,\s*"[^"]*"\s*(?::\s*[^,}\]]*)?([}\]]+)$/, '$1');
  return tryParse(trimmedTail);
}

// Dot-directories that contain important project config/CI workflows and MUST be scanned
const ALLOWED_DOT_DIRS = new Set(['.github']);

async function extractExistingDirectoryFromQuery(rawQuery: string): Promise<string | null> {
  const candidates: string[] = [];
  const trimmed = stripWrappingQuotes(rawQuery);
  if (trimmed) {
    candidates.push(trimmed);
  }

  // Extract embedded Windows paths like C:\Users\User\agriculture-audit or D:/work/my-app
  const winPathMatches = rawQuery.match(/[a-zA-Z]:[\\/][^\r\n"'`<>|?*,;]+/g);
  if (winPathMatches) {
    for (const rawMatch of winPathMatches) {
      const cleaned = rawMatch.trim().replace(/[.)\]]+$/, '');
      candidates.push(cleaned);
      // Also try progressively trimming trailing words if a sentence follows the path
      const parts = cleaned.split(/\s+/);
      for (let len = parts.length - 1; len >= 1; len--) {
        candidates.push(parts.slice(0, len).join(' '));
      }
    }
  }

  // Extract embedded POSIX absolute paths (macOS/Linux portability)
  const posixMatches = rawQuery.match(/(?:^|\s)(\/[^\s"'`<>|?*,;]+)/g);
  if (posixMatches) {
    for (const m of posixMatches) {
      candidates.push(m.trim());
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || (!isAbsolute(candidate) && !/^[a-zA-Z]:[\\/]/.test(candidate))) {
      continue;
    }
    const resolved = resolve(candidate);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);

    try {
      const st = await stat(resolved);
      if (st.isDirectory()) {
        return resolved;
      }
    } catch {
      // Not an existing directory
    }
  }

  return null;
}

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.txt',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.py',
  '.sql',
  '.csv',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.env',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.log',
  '.url',
  '.rs',
  '.go',
  '.java',
  '.cs',
  '.cpp',
  '.c',
  '.h',
]);

const DATA_EXTENSIONS = new Set([
  '.json',
  '.csv',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.log',
  '.xml',
  '.yaml',
  '.yml',
  '.txt',
]);

// Static configuration, dependency manifests, and reference fixtures that should NEVER
// trigger false-positive "STALE data" alerts in searchProject or runStartupOpsPulse.
const STATIC_CONFIG_EXACT_NAMES = new Set([
  'requirements.txt',
  'package.json',
  'package-lock.json',
  'dockerfile',
  'manifest.json',
  'composer.json',
  'pyproject.toml',
  'cargo.toml',
  'pnpm-lock.yaml',
  'yarn.lock',
  'poetry.lock',
  'docker-compose.yml',
  'docker-compose.yaml',
  'vercel.json',
  'netlify.toml',
  '.eslintrc.json',
  'eslintrc.json',
  '.prettierrc.json',
  'biome.json',
  'renovate.json',
]);

const STATIC_REFERENCE_NAME_RE = /(?:ground_truth|schema|template|config)/i;
const TSCONFIG_NAME_RE = /^tsconfig(?:\.[^.]+)?\.json$/i;

export function isStaticConfigOrReferenceFile(
  fileNameLower: string,
  relPathLower = '',
): boolean {
  if (STATIC_CONFIG_EXACT_NAMES.has(fileNameLower)) return true;
  if (TSCONFIG_NAME_RE.test(fileNameLower)) return true;
  if (STATIC_REFERENCE_NAME_RE.test(fileNameLower)) return true;
  if (relPathLower.startsWith('.github/workflows/')) return true;
  return false;
}

// Arabic <-> English common app/project keyword bridges for cross-lingual matching
const CROSS_LINGUAL_SYNONYMS: Array<[string, string[]]> = [
  ['ريكي', ['ricky', 'assistant']],
  ['مساعد', ['assistant', 'helper', 'agent', 'ricky']],
  ['مصاريف', ['expense', 'expenses', 'budget', 'finance', 'money', 'tracker']],
  ['ميزانية', ['budget', 'finance', 'expense', 'money']],
  ['مالية', ['finance', 'money', 'budget', 'expense', 'accounting']],
  ['مهام', ['todo', 'task', 'tasks', 'kanban', 'planner']],
  ['ملاحظات', ['note', 'notes', 'memo', 'markdown']],
  ['لوحة', ['dashboard', 'panel', 'board', 'admin']],
  ['داشبورد', ['dashboard', 'panel', 'analytics']],
  ['طقس', ['weather', 'forecast']],
  ['متجر', ['shop', 'store', 'ecommerce', 'commerce', 'cart']],
  ['شات', ['chat', 'messenger', 'bot']],
  ['محادثة', ['chat', 'voice', 'bot', 'assistant']],
  ['أخبار', ['news', 'feed', 'rss']],
  ['اخبار', ['news', 'feed', 'rss']],
  ['أسهم', ['stock', 'stocks', 'market', 'trading', 'finance']],
  ['اسهم', ['stock', 'stocks', 'market', 'trading', 'finance']],
  ['عملات', ['crypto', 'currency', 'forex', 'coin', 'market']],
  ['تداول', ['trade', 'trading', 'market', 'stock', 'crypto']],
  ['ذهب', ['gold', 'metals', 'price', 'prices']],
  ['أسعار', ['price', 'prices', 'tracker', 'market']],
  ['اسعار', ['price', 'prices', 'tracker', 'market']],
  ['صور', ['image', 'images', 'photo', 'studio', 'gallery']],
  ['فيديو', ['video', 'youtube', 'media', 'player']],
  ['قرآن', ['quran', 'islamic', 'audio']],
  ['قران', ['quran', 'islamic', 'audio']],
  ['صلاة', ['prayer', 'salat', 'azan', 'adhan']],
  ['أذكار', ['azkar', 'adhkar', 'dua']],
  ['اذكار', ['azkar', 'adhkar', 'dua']],
  ['موقع', ['site', 'website', 'web', 'portfolio', 'landing']],
  ['تطبيق', ['app', 'application', 'desktop', 'mobile']],
  ['مشروع', ['project', 'app']],
  ['بوت', ['bot', 'telegram', 'discord', 'automation']],
  ['تقويم', ['calendar', 'schedule', 'events']],
  ['صحة', ['health', 'fitness', 'workout']],
  ['رياضة', ['sport', 'sports', 'football', 'fitness']],
  ['تعليم', ['learn', 'learning', 'study', 'course', 'quiz']],
  ['ترجمة', ['translate', 'translator', 'language']],
];

export interface ShortcutTargetInfo {
  shortcutPath: string;
  shortcutName: string;
  kind: 'lnk' | 'url';
  targetPath: string;
  workingDirectory?: string;
  arguments?: string;
  description?: string;
  resolvedProjectDir?: string;
}

export interface ProjectFileEntry {
  name: string;
  type: 'file' | 'dir';
  sizeBytes?: number;
  updatedAt: string;
  age: string;
}

export interface ProjectGitStatus {
  isGitRepo: boolean;
  branch?: string;
  dirtyCount?: number;
  statusLines?: string[];
  recentCommits?: string[];
}

export interface LocatedProject {
  name: string;
  path: string;
  score: number;
  matchedVia: string;
  packageName?: string;
  description?: string;
  htmlTitle?: string;
  shortcut?: ShortcutTargetInfo;
  files: ProjectFileEntry[];
  git: ProjectGitStatus;
  updatedAt: string;
  age: string;
}

export interface WebShortcutMatch {
  shortcutName: string;
  shortcutPath: string;
  url: string;
  isLocalhost: boolean;
  port?: string;
}

export interface LocateProjectResult {
  ok: boolean;
  query: string;
  foundLocalCodeFolder: boolean;
  bestMatch: LocatedProject | null;
  webShortcuts: WebShortcutMatch[];
  appShortcuts: ShortcutTargetInfo[];
  alternatives: Array<{ name: string; path: string; score: number; matchedVia: string }>;
  searchedRoots: string[];
  shortcutsScanned: number;
  markdown: string;
}

export interface ReadProjectFileResult {
  ok: boolean;
  filePath: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  sizeBytes: number;
  updatedAt: string;
  age: string;
  numberedContent: string;
  maskedSecrets: boolean;
  error?: string;
}

export interface ProjectSearchHit {
  file: string;
  line: number;
  text: string;
  fileUpdatedAt: string;
  fileAge: string;
}

export interface DataTimestampEntry {
  file: string;
  sizeBytes: number;
  updatedAt: string;
  age: string;
  staleLevel: 'fresh' | 'aging' | 'stale';
  embeddedTimestamps: string[];
}

export interface SearchProjectResult {
  ok: boolean;
  projectPath: string;
  query?: string;
  filesScanned: number;
  hits: ProjectSearchHit[];
  dataTimestamps: DataTimestampEntry[];
  errorSignals: ProjectSearchHit[];
  backendFiles: string[];
  workflowFiles: string[];
  discoveredFiles: string[];
  markdown: string;
  error?: string;
}

export interface PreparedFilePatch {
  ok: boolean;
  filePath: string;
  projectRootDir: string;
  backupPath: string;
  summary: string;
  matchCount: number;
  startLine: number;
  beforeSnippet: string;
  afterSnippet: string;
  originalContent: string;
  updatedContent: string;
  error?: string;
}

export interface AppliedFilePatch {
  ok: boolean;
  filePath: string;
  backupPath: string;
  bytesWritten: number;
  error?: string;
}

export interface ScheduledTaskInfo {
  taskName: string;
  taskPath: string;
  state: string;
  health: 'healthy' | 'disabled' | 'failing' | 'missed';
  lastRunTime: string;
  nextRunTime: string;
  lastTaskResult: number;
  lastTaskResultHex: string;
  missedRuns: number;
  execute: string;
  arguments: string;
  workingDirectory: string;
  description: string;
}

export interface RunningProjectProcess {
  pid: number;
  name: string;
  commandLine: string;
}

export interface CheckScheduledTasksResult {
  ok: boolean;
  query: string;
  projectPath?: string;
  tasks: ScheduledTaskInfo[];
  processes: RunningProjectProcess[];
  issuesFound: number;
  markdown: string;
  error?: string;
}

export interface TaskActionResult {
  ok: boolean;
  taskName: string;
  taskPath: string;
  action: 'enable' | 'run' | 'enable_and_run';
  newState?: string;
  lastRunTime?: string;
  lastTaskResultHex?: string;
  error?: string;
}

export interface TimestampTransition {
  file: string;
  beforeLevel: 'fresh' | 'aging' | 'stale' | 'new';
  afterLevel: 'fresh' | 'aging' | 'stale';
  beforeUpdatedAt?: string;
  afterUpdatedAt: string;
  afterAge: string;
  refreshed: boolean;
}

export interface VerifyProjectRunResult {
  ok: boolean;
  projectPath: string;
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  refreshedFiles: TimestampTransition[];
  stillStaleFiles: TimestampTransition[];
  rolledBack: boolean;
  rollbackFile?: string;
  rollbackBackup?: string;
  rollbackError?: string;
  markdown: string;
  error?: string;
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s.]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatRelativeAge(mtimeMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 60) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
}

function expandQueryTokens(rawQuery: string): string[] {
  const norm = normalizeText(rawQuery);
  const baseTokens = norm.split(' ').filter((t) => t.length >= 2);
  const expanded = new Set<string>(baseTokens);

  for (const [arKey, enList] of CROSS_LINGUAL_SYNONYMS) {
    const normAr = normalizeText(arKey);
    if (norm.includes(normAr) || baseTokens.includes(normAr)) {
      for (const en of enList) expanded.add(en);
    }
    for (const en of enList) {
      if (baseTokens.includes(en)) {
        expanded.add(normAr);
      }
    }
  }

  return Array.from(expanded);
}

async function resolveLnkShortcutsBatch(lnkPaths: string[]): Promise<ShortcutTargetInfo[]> {
  if (lnkPaths.length === 0) return [];

  const encodedPaths = Buffer.from(JSON.stringify(lnkPaths), 'utf8').toString('base64');
  const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$paths = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedPaths}')) | ConvertFrom-Json
$wsh = New-Object -ComObject WScript.Shell
$out = @()
foreach ($p in $paths) {
  try {
    $sc = $wsh.CreateShortcut($p)
    $out += [PSCustomObject]@{
      shortcutPath = $p
      targetPath = $sc.TargetPath
      workingDirectory = $sc.WorkingDirectory
      arguments = $sc.Arguments
      description = $sc.Description
    }
  } catch {}
}
$out | ConvertTo-Json -Compress -Depth 3
`.trim();

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 8000, maxBuffer: 1024 * 1024, windowsHide: true },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed) as unknown;
    const rows = Array.isArray(parsed) ? parsed : [parsed];

    const results: ShortcutTargetInfo[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const shortcutPath = String(r.shortcutPath ?? '');
      const targetPath = String(r.targetPath ?? '');
      const workingDirectory = String(r.workingDirectory ?? '');
      const args = String(r.arguments ?? '');
      const description = String(r.description ?? '');
      if (!shortcutPath) continue;

      let resolvedProjectDir: string | undefined;
      if (workingDirectory && !/\\system32$/i.test(workingDirectory)) {
        resolvedProjectDir = workingDirectory;
      } else if (targetPath && /\.(bat|cmd|ps1|js|ts|py|html)$/i.test(targetPath)) {
        resolvedProjectDir = resolve(targetPath, '..');
      }

      results.push({
        shortcutPath,
        shortcutName: basename(shortcutPath, extname(shortcutPath)),
        kind: 'lnk',
        targetPath,
        workingDirectory: workingDirectory || undefined,
        arguments: args || undefined,
        description: description || undefined,
        resolvedProjectDir,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function scanShortcuts(dirs: string[]): Promise<ShortcutTargetInfo[]> {
  const lnkPaths: string[] = [];
  const urlShortcuts: ShortcutTargetInfo[] = [];

  for (const dir of dirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      const fullPath = join(dir, entry.name);
      if (lower.endsWith('.lnk')) {
        lnkPaths.push(fullPath);
      } else if (lower.endsWith('.url')) {
        try {
          const content = await readFile(fullPath, 'utf-8');
          const urlMatch = content.match(/^URL=(.+)$/im);
          const targetUrl = urlMatch?.[1]?.trim() ?? '';
          if (targetUrl) {
            let resolvedProjectDir: string | undefined;
            if (/^file:\/\//i.test(targetUrl)) {
              const local = decodeURIComponent(targetUrl.replace(/^file:\/\/\//i, '')).replace(
                /\//g,
                '\\',
              );
              resolvedProjectDir = /\.[a-z0-9]+$/i.test(local) ? resolve(local, '..') : local;
            }
            urlShortcuts.push({
              shortcutPath: fullPath,
              shortcutName: basename(fullPath, extname(fullPath)),
              kind: 'url',
              targetPath: targetUrl,
              resolvedProjectDir,
            });
          }
        } catch {
          // Ignore unreadable .url files
        }
      }
    }
  }

  const lnkResults = await resolveLnkShortcutsBatch(lnkPaths.slice(0, 60));
  return [...lnkResults, ...urlShortcuts];
}

async function inspectProjectMetadata(dirPath: string): Promise<{
  packageName?: string;
  description?: string;
  htmlTitle?: string;
  readmeExcerpt?: string;
  isLikelyProject: boolean;
}> {
  let packageName: string | undefined;
  let description: string | undefined;
  let htmlTitle: string | undefined;
  let readmeExcerpt: string | undefined;
  let isLikelyProject = false;

  try {
    const pkgRaw = await readFile(join(dirPath, 'package.json'), 'utf-8');
    const pkg = JSON.parse(pkgRaw) as Record<string, unknown>;
    if (typeof pkg.name === 'string') packageName = pkg.name;
    if (typeof pkg.description === 'string') description = pkg.description;
    isLikelyProject = true;
  } catch {
    // Not a Node project
  }

  for (const htmlFile of ['index.html', 'public/index.html']) {
    try {
      const html = await readFile(join(dirPath, htmlFile), 'utf-8');
      const titleMatch = html.match(/<title>([^<]{1,120})<\/title>/i);
      if (titleMatch?.[1]) {
        htmlTitle = titleMatch[1].trim();
      }
      isLikelyProject = true;
      break;
    } catch {
      // No index.html here
    }
  }

  try {
    const readme = await readFile(join(dirPath, 'README.md'), 'utf-8');
    readmeExcerpt = readme.slice(0, 400);
    isLikelyProject = true;
  } catch {
    // No README
  }

  if (!isLikelyProject) {
    try {
      const entries = await readdir(dirPath);
      const markers = [
        '.git',
        'pyproject.toml',
        'requirements.txt',
        'Cargo.toml',
        'go.mod',
        'main.py',
        'app.py',
        'src',
        'index.js',
        'server.js',
      ];
      if (entries.some((e) => markers.includes(e))) {
        isLikelyProject = true;
      }
    } catch {
      // Ignore
    }
  }

  return { packageName, description, htmlTitle, readmeExcerpt, isLikelyProject };
}

async function getGitStatus(dirPath: string): Promise<ProjectGitStatus> {
  try {
    await stat(join(dirPath, '.git'));
  } catch {
    return { isGitRepo: false };
  }

  try {
    const [statusOut, logOut] = await Promise.all([
      execFileAsync('git', ['-C', dirPath, 'status', '--short', '--branch'], {
        timeout: 4000,
        windowsHide: true,
      }).catch(() => ({ stdout: '' })),
      execFileAsync('git', ['-C', dirPath, 'log', '-n', '3', '--format=%h %ci %s'], {
        timeout: 4000,
        windowsHide: true,
      }).catch(() => ({ stdout: '' })),
    ]);

    const lines = statusOut.stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    const branchLine = lines[0]?.startsWith('##') ? lines[0].replace(/^##\s*/, '') : undefined;
    const statusLines = lines.filter((l) => !l.startsWith('##')).slice(0, 20);
    const recentCommits = logOut.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    return {
      isGitRepo: true,
      branch: branchLine,
      dirtyCount: statusLines.length,
      statusLines,
      recentCommits,
    };
  } catch {
    return { isGitRepo: true };
  }
}

async function listTopLevelProjectFiles(dirPath: string): Promise<{
  files: ProjectFileEntry[];
  newestMtimeMs: number;
}> {
  const files: ProjectFileEntry[] = [];
  let newestMtimeMs = 0;

  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name.toLowerCase()) && entry.isDirectory()) continue;
      const fullPath = join(dirPath, entry.name);
      try {
        const st = await stat(fullPath);
        newestMtimeMs = Math.max(newestMtimeMs, st.mtimeMs);
        files.push({
          name: entry.name,
          type: entry.isDirectory() ? 'dir' : 'file',
          sizeBytes: entry.isFile() ? st.size : undefined,
          updatedAt: st.mtime.toISOString(),
          age: formatRelativeAge(st.mtimeMs),
        });
      } catch {
        // Ignore inaccessible entry
      }
    }
  } catch {
    // Ignore unreadable folder
  }

  files.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return { files: files.slice(0, 40), newestMtimeMs };
}

function maskEnvSecrets(line: string): { text: string; masked: boolean } {
  const match = line.match(
    /^(\s*(?:export\s+)?[A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|CREDENTIAL)[A-Z0-9_]*\s*=\s*)(.+)$/i,
  );
  if (!match) return { text: line, masked: false };
  const val = match[2].trim();
  if (!val || val === '""' || val === "''") return { text: line, masked: false };
  return { text: `${match[1]}[REDACTED]`, masked: true };
}

export class ProjectDoctor {
  private lastProjectPath: string | null = null;
  private lastAppliedPatch: {
    filePath: string;
    backupPath: string;
    projectRootDir: string;
    appliedAt: string;
  } | null = null;
  private readonly defaultWorkspaceRoot: string;

  constructor(defaultWorkspaceRoot: string) {
    this.defaultWorkspaceRoot = defaultWorkspaceRoot;
  }

  public getLastProjectPath(): string | null {
    return this.lastProjectPath;
  }

  public getLastAppliedPatch() {
    return this.lastAppliedPatch;
  }

  private async discoverCandidateDirs(): Promise<{
    dirs: string[];
    shortcuts: ShortcutTargetInfo[];
    searchedRoots: string[];
  }> {
    const home = homedir();
    const roots = getDynamicScanRoots();
    const desktopDirs = getDesktopSearchDirs();
    const shortcutScanDirs = Array.from(new Set([...desktopDirs, home]));
    const shortcuts = await scanShortcuts(shortcutScanDirs);

    const seen = new Set<string>();
    const dirs: string[] = [];
    const existingRoots: string[] = [];

    const addDir = async (dirPath: string) => {
      const resolved = resolve(dirPath);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) return;
      try {
        const st = await stat(resolved);
        if (st.isDirectory()) {
          seen.add(key);
          dirs.push(resolved);
        }
      } catch {
        // Directory does not exist
      }
    };

    const resolvedHomeKey =
      process.platform === 'win32' ? resolve(home).toLowerCase() : resolve(home);

    // Scan immediate subdirectories of all existing cross-platform scan roots
    for (const root of roots) {
      let entries;
      try {
        entries = await readdir(root, { withFileTypes: true });
        existingRoots.push(root);
      } catch {
        continue;
      }
      const isHomeRoot =
        (process.platform === 'win32' ? root.toLowerCase() : root) === resolvedHomeKey;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const lower = entry.name.toLowerCase();
        if (IGNORED_DIRS.has(lower) || (isHomeRoot && lower.startsWith('.'))) {
          continue;
        }
        await addDir(join(root, entry.name));
      }
    }

    // Also include any project directories resolved from .lnk / .url shortcuts
    for (const sc of shortcuts) {
      if (sc.resolvedProjectDir) {
        await addDir(sc.resolvedProjectDir);
      }
    }

    // Ensure current workspace is always discoverable
    await addDir(this.defaultWorkspaceRoot);

    return { dirs, shortcuts, searchedRoots: existingRoots };
  }

  public async locateProject(rawQuery: string): Promise<LocateProjectResult> {
    const query = stripWrappingQuotes(rawQuery);

    // 1. PRIORITY: If the query is or contains an explicit existing directory path,
    // immediately select that exact directory as bestMatch (never overridden by .lnk shortcuts).
    const explicitDir = await extractExistingDirectoryFromQuery(rawQuery);
    if (explicitDir) {
      const folderName = basename(explicitDir);
      const [meta, { files, newestMtimeMs }, git, dirStat] = await Promise.all([
        inspectProjectMetadata(explicitDir),
        listTopLevelProjectFiles(explicitDir),
        getGitStatus(explicitDir),
        stat(explicitDir).catch(() => null),
      ]);

      // Check for notable subfolders like backend/ and .github/workflows/
      const detectedSubfolders: string[] = [];
      for (const sub of ['backend', 'frontend', 'src', 'api', 'data', '.github/workflows']) {
        try {
          const st = await stat(join(explicitDir, sub));
          if (st.isDirectory()) detectedSubfolders.push(`${sub}/`);
        } catch {
          // Subfolder not present
        }
      }

      const effectiveMtime = Math.max(newestMtimeMs, dirStat?.mtimeMs ?? 0);
      const bestMatch: LocatedProject = {
        name: folderName,
        path: explicitDir,
        score: 1000,
        matchedVia: 'explicit path',
        packageName: meta.packageName,
        description: meta.description,
        htmlTitle: meta.htmlTitle,
        files,
        git,
        updatedAt: effectiveMtime ? new Date(effectiveMtime).toISOString() : '',
        age: effectiveMtime ? formatRelativeAge(effectiveMtime) : 'unknown',
      };

      this.lastProjectPath = explicitDir;

      const mdLines: string[] = [
        `## 📂 Local Code Folder: ${bestMatch.name}`,
        '- **Type**: Explicit local source code directory',
        `- **Path**: \`${bestMatch.path}\``,
        '- **Matched via**: exact path match',
      ];
      if (bestMatch.packageName) mdLines.push(`- **Package**: \`${bestMatch.packageName}\``);
      if (bestMatch.htmlTitle) mdLines.push(`- **App Title**: ${bestMatch.htmlTitle}`);
      if (bestMatch.description) mdLines.push(`- **Description**: ${bestMatch.description}`);
      if (detectedSubfolders.length > 0) {
        mdLines.push(
          `- **Key Subfolders**: ${detectedSubfolders.map((s) => `\`${s}\``).join(', ')}`,
        );
      }
      mdLines.push(`- **Last Activity**: ${bestMatch.age} (${bestMatch.updatedAt})`);

      mdLines.push('\n### Git Status');
      if (bestMatch.git.isGitRepo) {
        mdLines.push(
          `- **Branch**: \`${bestMatch.git.branch ?? 'unknown'}\` · **Modified files**: ${bestMatch.git.dirtyCount ?? 0}`,
        );
        if (bestMatch.git.recentCommits && bestMatch.git.recentCommits.length > 0) {
          mdLines.push('\n**Recent Commits:**');
          for (const commit of bestMatch.git.recentCommits) {
            mdLines.push(`- \`${commit}\``);
          }
        }
      } else {
        mdLines.push('- Not a Git repository.');
      }

      mdLines.push(`\n### Top-Level Files (${bestMatch.files.length})`);
      for (const f of bestMatch.files.slice(0, 25)) {
        const icon = f.type === 'dir' ? '📁' : '📄';
        mdLines.push(`- ${icon} \`${f.name}\` — *${f.age}*`);
      }

      return {
        ok: true,
        query,
        foundLocalCodeFolder: true,
        bestMatch,
        webShortcuts: [],
        appShortcuts: [],
        alternatives: [],
        searchedRoots: [explicitDir],
        shortcutsScanned: 0,
        markdown: mdLines.join('\n'),
      };
    }

    const normQuery = normalizeText(query);
    const tokens = expandQueryTokens(query);

    const { dirs, shortcuts, searchedRoots } = await this.discoverCandidateDirs();

    interface ScoredProject {
      path: string;
      name: string;
      score: number;
      matchedVia: string;
      meta: Awaited<ReturnType<typeof inspectProjectMetadata>>;
      shortcut?: ShortcutTargetInfo;
    }

    const scored: ScoredProject[] = [];

    for (const dirPath of dirs) {
      const folderName = basename(dirPath);
      const normFolder = normalizeText(folderName);
      const meta = await inspectProjectMetadata(dirPath);

      const linkedShortcut = shortcuts.find(
        (sc) =>
          sc.resolvedProjectDir &&
          resolve(sc.resolvedProjectDir).toLowerCase() === dirPath.toLowerCase(),
      );

      // Skip empty/non-project folders unless their folder or shortcut directly matches the query
      const haystackParts: Array<{ label: string; text: string; weight: number }> = [
        { label: 'folder name', text: normFolder, weight: 40 },
        {
          label: 'shortcut',
          text: linkedShortcut
            ? normalizeText(
                `${linkedShortcut.shortcutName} ${linkedShortcut.description ?? ''} ${linkedShortcut.targetPath}`,
              )
            : '',
          weight: 38,
        },
        { label: 'package.json', text: normalizeText(meta.packageName ?? ''), weight: 34 },
        { label: 'HTML title', text: normalizeText(meta.htmlTitle ?? ''), weight: 32 },
        {
          label: 'description/README',
          text: normalizeText(`${meta.description ?? ''} ${meta.readmeExcerpt ?? ''}`),
          weight: 20,
        },
      ];

      let score = 0;
      let matchedVia = 'directory';

      if (!normQuery) {
        if (meta.isLikelyProject) {
          score = 10;
          matchedVia = 'project scan';
        }
      } else {
        for (const part of haystackParts) {
          if (!part.text) continue;
          if (part.text === normQuery) {
            score += part.weight * 3;
            matchedVia = part.label;
          } else if (part.text.includes(normQuery)) {
            score += part.weight * 2;
            if (matchedVia === 'directory') matchedVia = part.label;
          } else {
            let tokenHits = 0;
            for (const tok of tokens) {
              if (part.text.includes(tok)) tokenHits += 1;
            }
            if (tokenHits > 0) {
              score += Math.round((tokenHits / Math.max(1, tokens.length)) * part.weight * 1.4);
              if (matchedVia === 'directory') matchedVia = part.label;
            }
          }
        }
        if (score > 0 && meta.isLikelyProject) {
          score += 12;
        }
      }

      if (score > 0) {
        scored.push({
          path: dirPath,
          name: folderName,
          score,
          matchedVia,
          meta,
          shortcut: linkedShortcut,
        });
      }
    }

    // Clearly separate matching .url web shortcuts vs .lnk app shortcuts
    const matchingWebShortcuts: WebShortcutMatch[] = [];
    const matchingAppShortcuts: ShortcutTargetInfo[] = [];

    for (const sc of shortcuts) {
      const hay = normalizeText(
        `${sc.shortcutName} ${sc.description ?? ''} ${sc.targetPath}`,
      );
      const isMatch = !normQuery || hay.includes(normQuery) || tokens.some((t) => hay.includes(t));
      if (!isMatch) continue;

      if (sc.kind === 'url' && /^https?:\/\//i.test(sc.targetPath)) {
        const localMatch = sc.targetPath.match(/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::(\d+))?/i);
        matchingWebShortcuts.push({
          shortcutName: sc.shortcutName,
          shortcutPath: sc.shortcutPath,
          url: sc.targetPath,
          isLocalhost: Boolean(localMatch),
          port: localMatch?.[1],
        });
      } else if (sc.kind === 'lnk') {
        matchingAppShortcuts.push(sc);
      }
    }

    scored.sort((a, b) => b.score - a.score);

    let bestMatch: LocatedProject | null = null;
    if (scored.length > 0) {
      const top = scored[0];
      const [{ files, newestMtimeMs }, git] = await Promise.all([
        listTopLevelProjectFiles(top.path),
        getGitStatus(top.path),
      ]);
      const dirStat = await stat(top.path).catch(() => null);
      const effectiveMtime = Math.max(newestMtimeMs, dirStat?.mtimeMs ?? 0);

      bestMatch = {
        name: top.name,
        path: top.path,
        score: top.score,
        matchedVia: top.matchedVia,
        packageName: top.meta.packageName,
        description: top.meta.description,
        htmlTitle: top.meta.htmlTitle,
        shortcut: top.shortcut,
        files,
        git,
        updatedAt: effectiveMtime ? new Date(effectiveMtime).toISOString() : '',
        age: effectiveMtime ? formatRelativeAge(effectiveMtime) : 'unknown',
      };

      this.lastProjectPath = top.path;
    }

    const alternatives = scored.slice(1, 6).map((s) => ({
      name: s.name,
      path: s.path,
      score: s.score,
      matchedVia: s.matchedVia,
    }));

    const mdLines: string[] = [];
    if (bestMatch) {
      mdLines.push(`## 📂 Local Code Folder: ${bestMatch.name}`);
      mdLines.push(`- **Type**: Local source code folder`);
      mdLines.push(`- **Path**: \`${bestMatch.path}\``);
      mdLines.push(`- **Matched via**: ${bestMatch.matchedVia}`);
      if (bestMatch.packageName) mdLines.push(`- **Package**: \`${bestMatch.packageName}\``);
      if (bestMatch.htmlTitle) mdLines.push(`- **App Title**: ${bestMatch.htmlTitle}`);
      if (bestMatch.description) mdLines.push(`- **Description**: ${bestMatch.description}`);
      if (bestMatch.shortcut) {
        mdLines.push(
          `- **Linked Shortcut (\`.${bestMatch.shortcut.kind}\`)**: \`${bestMatch.shortcut.shortcutPath}\` → \`${bestMatch.shortcut.targetPath}\``,
        );
      }
      mdLines.push(`- **Last Activity**: ${bestMatch.age} (${bestMatch.updatedAt})`);

      mdLines.push('\n### Git Status');
      if (bestMatch.git.isGitRepo) {
        mdLines.push(
          `- **Branch**: \`${bestMatch.git.branch ?? 'unknown'}\` · **Modified files**: ${bestMatch.git.dirtyCount ?? 0}`,
        );
        if (bestMatch.git.recentCommits && bestMatch.git.recentCommits.length > 0) {
          mdLines.push('\n**Recent Commits:**');
          for (const commit of bestMatch.git.recentCommits) {
            mdLines.push(`- \`${commit}\``);
          }
        }
      } else {
        mdLines.push('- Not a Git repository.');
      }

      mdLines.push(`\n### Top-Level Files (${bestMatch.files.length})`);
      for (const f of bestMatch.files.slice(0, 20)) {
        const icon = f.type === 'dir' ? '📁' : '📄';
        mdLines.push(`- ${icon} \`${f.name}\` — *${f.age}*`);
      }
    } else {
      mdLines.push(`No **local code folder** matched **"${query}"**.`);
      mdLines.push(
        `Searched ${searchedRoots.length} directories (${searchedRoots
          .slice(0, 5)
          .map((r) => `\`${r}\``)
          .join(', ')}) and ${shortcuts.length} shortcuts.`,
      );
    }

    if (matchingWebShortcuts.length > 0) {
      mdLines.push('\n### 🌐 Web Shortcuts (`.url` — browser links, NOT local source folders)');
      for (const ws of matchingWebShortcuts.slice(0, 8)) {
        const kindLabel = ws.isLocalhost ? `localhost${ws.port ? `:${ws.port}` : ''}` : 'remote URL';
        mdLines.push(`- **${ws.shortcutName}** (\`.url\`, ${kindLabel}) → \`${ws.url}\``);
      }
    }

    if (matchingAppShortcuts.length > 0 && !bestMatch) {
      mdLines.push('\n### 🔗 Desktop App Shortcuts (`.lnk`)');
      for (const sc of matchingAppShortcuts.slice(0, 6)) {
        mdLines.push(
          `- **${sc.shortcutName}** (\`.lnk\`) → \`${sc.targetPath}\`${
            sc.workingDirectory ? ` (dir: \`${sc.workingDirectory}\`)` : ''
          }`,
        );
      }
    }

    if (alternatives.length > 0) {
      mdLines.push('\n### Other Local Code Folders');
      for (const alt of alternatives) {
        mdLines.push(`- \`${alt.name}\` — \`${alt.path}\` *(via ${alt.matchedVia})*`);
      }
    }

    return {
      ok: Boolean(bestMatch || matchingWebShortcuts.length > 0 || matchingAppShortcuts.length > 0),
      query,
      foundLocalCodeFolder: Boolean(bestMatch),
      bestMatch,
      webShortcuts: matchingWebShortcuts.slice(0, 8),
      appShortcuts: matchingAppShortcuts.slice(0, 8),
      alternatives,
      searchedRoots,
      shortcutsScanned: shortcuts.length,
      markdown: mdLines.join('\n'),
    };
  }

  public async readProjectFile(
    rawFilePath: string,
    startLine = 1,
    endLine?: number,
  ): Promise<ReadProjectFileResult> {
    const cleaned = stripWrappingQuotes(rawFilePath);
    if (!cleaned) {
      return {
        ok: false,
        filePath: '',
        startLine: 1,
        endLine: 1,
        totalLines: 0,
        sizeBytes: 0,
        updatedAt: '',
        age: '',
        numberedContent: '',
        maskedSecrets: false,
        error: 'filePath is required.',
      };
    }

    const baseDir = this.lastProjectPath ?? this.defaultWorkspaceRoot;
    const resolvedPath = isAbsolute(cleaned) ? resolve(cleaned) : resolve(baseDir, cleaned);

    try {
      const fileStat = await stat(resolvedPath);
      if (!fileStat.isFile()) {
        return {
          ok: false,
          filePath: resolvedPath,
          startLine: 1,
          endLine: 1,
          totalLines: 0,
          sizeBytes: 0,
          updatedAt: fileStat.mtime.toISOString(),
          age: formatRelativeAge(fileStat.mtimeMs),
          numberedContent: '',
          maskedSecrets: false,
          error: 'Path is a directory, not a file.',
        };
      }

      if (fileStat.size > 2 * 1024 * 1024) {
        return {
          ok: false,
          filePath: resolvedPath,
          startLine: 1,
          endLine: 1,
          totalLines: 0,
          sizeBytes: fileStat.size,
          updatedAt: fileStat.mtime.toISOString(),
          age: formatRelativeAge(fileStat.mtimeMs),
          numberedContent: '',
          maskedSecrets: false,
          error: `File is too large to read directly (${Math.round(fileStat.size / 1024)} KB).`,
        };
      }

      const raw = await readFile(resolvedPath, 'utf-8');
      const allLines = raw.split(/\r?\n/);
      const totalLines = allLines.length;
      const safeStart = Math.max(1, Math.min(totalLines, Math.floor(startLine || 1)));
      const defaultEnd = Math.min(totalLines, safeStart + 199);
      const safeEnd = Math.max(
        safeStart,
        Math.min(totalLines, Math.floor(endLine ?? defaultEnd)),
      );

      const isEnvFile = basename(resolvedPath).toLowerCase().startsWith('.env');
      let maskedSecrets = false;
      const padWidth = String(safeEnd).length;

      const numberedLines: string[] = [];
      for (let lineNo = safeStart; lineNo <= safeEnd; lineNo++) {
        let lineText = allLines[lineNo - 1] ?? '';
        if (isEnvFile) {
          const masked = maskEnvSecrets(lineText);
          lineText = masked.text;
          if (masked.masked) maskedSecrets = true;
        }
        numberedLines.push(`${String(lineNo).padStart(padWidth, ' ')} | ${lineText}`);
      }

      return {
        ok: true,
        filePath: resolvedPath,
        startLine: safeStart,
        endLine: safeEnd,
        totalLines,
        sizeBytes: fileStat.size,
        updatedAt: fileStat.mtime.toISOString(),
        age: formatRelativeAge(fileStat.mtimeMs),
        numberedContent: numberedLines.join('\n'),
        maskedSecrets,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        filePath: resolvedPath,
        startLine: 1,
        endLine: 1,
        totalLines: 0,
        sizeBytes: 0,
        updatedAt: '',
        age: '',
        numberedContent: '',
        maskedSecrets: false,
        error: msg,
      };
    }
  }

  public async searchProject(params: {
    projectPath?: string;
    query?: string;
    checkTimestamps?: boolean;
    maxResults?: number;
  }): Promise<SearchProjectResult> {
    let targetDir = params.projectPath ? stripWrappingQuotes(params.projectPath) : '';

    if (!targetDir) {
      targetDir = this.lastProjectPath ?? this.defaultWorkspaceRoot;
    } else if (!isAbsolute(targetDir)) {
      // Allow passing a project name directly and auto-locating it
      const located = await this.locateProject(targetDir);
      if (located.bestMatch) {
        targetDir = located.bestMatch.path;
      } else {
        targetDir = resolve(this.defaultWorkspaceRoot, targetDir);
      }
    } else {
      targetDir = resolve(targetDir);
    }

    try {
      const st = await stat(targetDir);
      if (!st.isDirectory()) {
        return {
          ok: false,
          projectPath: targetDir,
          query: params.query,
          filesScanned: 0,
          hits: [],
          dataTimestamps: [],
          errorSignals: [],
          backendFiles: [],
          workflowFiles: [],
          discoveredFiles: [],
          markdown: `Path is not a directory: \`${targetDir}\``,
          error: 'Path is not a directory.',
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        projectPath: targetDir,
        query: params.query,
        filesScanned: 0,
        hits: [],
        dataTimestamps: [],
        errorSignals: [],
        backendFiles: [],
        workflowFiles: [],
        discoveredFiles: [],
        markdown: `Could not open project folder \`${targetDir}\`: ${msg}`,
        error: msg,
      };
    }

    this.lastProjectPath = targetDir;
    const query = params.query?.trim() || '';
    const lowerQuery = query.toLowerCase();
    const maxResults = Math.max(5, Math.min(80, Math.round(params.maxResults ?? 30)));
    const checkTimestamps = params.checkTimestamps !== false;

    const hits: ProjectSearchHit[] = [];
    const errorSignals: ProjectSearchHit[] = [];
    const dataTimestamps: DataTimestampEntry[] = [];
    const backendFiles: string[] = [];
    const workflowFiles: string[] = [];
    const discoveredFiles: string[] = [];
    let filesScanned = 0;

    const ISO_TS_RE =
      /\b20\d{2}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\b/g;
    const ERROR_LINE_RE =
      /\b(error|exception|failed|econnrefused|etimedout|429|404|500|503|undefined is not|cannot read properties|stale)\b/i;

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 5 || filesScanned >= 400) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (filesScanned >= 400) return;
        const nameLower = entry.name.toLowerCase();
        const fullPath = join(dir, entry.name);

        if (entry.isDirectory()) {
          if (
            IGNORED_DIRS.has(nameLower) ||
            (nameLower.startsWith('.') && !ALLOWED_DOT_DIRS.has(nameLower))
          ) {
            continue;
          }
          await walk(fullPath, depth + 1);
          continue;
        }

        if (!entry.isFile()) continue;
        const ext = extname(nameLower);
        const relPath = relative(targetDir, fullPath).replace(/\\/g, '/');
        const relLower = relPath.toLowerCase();

        if (relLower.startsWith('backend/')) {
          backendFiles.push(relPath);
        } else if (relLower.startsWith('.github/workflows/')) {
          workflowFiles.push(relPath);
        }
        if (discoveredFiles.length < 150) {
          discoveredFiles.push(relPath);
        }

        let fileStat;
        try {
          fileStat = await stat(fullPath);
        } catch {
          continue;
        }

        const ageHours = (Date.now() - fileStat.mtimeMs) / (1000 * 60 * 60);
        const fileUpdatedAt = fileStat.mtime.toISOString();
        const fileAge = formatRelativeAge(fileStat.mtimeMs);
        const isDataFile =
          DATA_EXTENSIONS.has(ext) && !isStaticConfigOrReferenceFile(nameLower, relLower);

        if (checkTimestamps && isDataFile) {
          const embedded = new Set<string>();
          if (TEXT_EXTENSIONS.has(ext) && fileStat.size <= 512 * 1024) {
            try {
              const content = await readFile(fullPath, 'utf-8');
              const matches = content.match(ISO_TS_RE);
              if (matches) {
                for (const m of matches.slice(-5)) embedded.add(m);
              }
            } catch {
              // Ignore unreadable data file
            }
          }

          dataTimestamps.push({
            file: relPath,
            sizeBytes: fileStat.size,
            updatedAt: fileUpdatedAt,
            age: fileAge,
            staleLevel: ageHours > 168 ? 'stale' : ageHours > 24 ? 'aging' : 'fresh',
            embeddedTimestamps: Array.from(embedded),
          });
        }

        if (!TEXT_EXTENSIONS.has(ext) || fileStat.size > 512 * 1024 || nameLower === 'package-lock.json') {
          continue;
        }

        filesScanned += 1;
        let text: string;
        try {
          text = await readFile(fullPath, 'utf-8');
        } catch {
          continue;
        }

        const isEnv = nameLower.startsWith('.env');
        const lines = text.split(/\r?\n/);

        for (let i = 0; i < lines.length; i++) {
          const rawLine = lines[i];
          const safeLine = isEnv ? maskEnvSecrets(rawLine).text : rawLine;

          if (lowerQuery && hits.length < maxResults && safeLine.toLowerCase().includes(lowerQuery)) {
            hits.push({
              file: relPath,
              line: i + 1,
              text: safeLine.trim().slice(0, 180),
              fileUpdatedAt,
              fileAge,
            });
          }

          if (
            (ext === '.log' || nameLower.includes('error') || nameLower.includes('cache')) &&
            errorSignals.length < 15 &&
            ERROR_LINE_RE.test(safeLine)
          ) {
            errorSignals.push({
              file: relPath,
              line: i + 1,
              text: safeLine.trim().slice(0, 180),
              fileUpdatedAt,
              fileAge,
            });
          }
        }
      }
    };

    await walk(targetDir, 0);

    dataTimestamps.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    backendFiles.sort((a, b) => a.localeCompare(b));
    workflowFiles.sort((a, b) => a.localeCompare(b));

    const mdLines: string[] = [
      `## Project Doctor: ${basename(targetDir)}`,
      `- **Path**: \`${targetDir}\``,
      `- **Files Scanned**: ${filesScanned}`,
    ];

    if (backendFiles.length > 0 || workflowFiles.length > 0) {
      mdLines.push('\n### Key Subfolder Files (`backend/` & `.github/workflows/`)');
      if (backendFiles.length > 0) {
        mdLines.push(`**backend/ (${backendFiles.length}):**`);
        for (const f of backendFiles.slice(0, 30)) {
          mdLines.push(`- \`${f}\``);
        }
      }
      if (workflowFiles.length > 0) {
        mdLines.push(`**.github/workflows/ (${workflowFiles.length}):**`);
        for (const f of workflowFiles.slice(0, 20)) {
          mdLines.push(`- \`${f}\``);
        }
      }
    }

    if (query) {
      mdLines.push(`\n### Search Matches for \`${query}\` (${hits.length})`);
      if (hits.length === 0) {
        mdLines.push('- No matching lines found.');
      } else {
        for (const h of hits.slice(0, 25)) {
          mdLines.push(`- \`${h.file}:${h.line}\` *(updated ${h.fileAge})* — \`${h.text}\``);
        }
      }
    }

    if (checkTimestamps) {
      mdLines.push(`\n### Data & Config Timestamps (${dataTimestamps.length})`);
      if (dataTimestamps.length === 0) {
        mdLines.push('- No local JSON/CSV/DB/log data files detected.');
      } else {
        for (const d of dataTimestamps.slice(0, 20)) {
          const badge =
            d.staleLevel === 'stale' ? '🔴 STALE' : d.staleLevel === 'aging' ? '🟡 AGING' : '🟢 FRESH';
          const embeddedNote =
            d.embeddedTimestamps.length > 0
              ? ` · latest record: \`${d.embeddedTimestamps[d.embeddedTimestamps.length - 1]}\``
              : '';
          mdLines.push(
            `- ${badge} \`${d.file}\` — modified **${d.age}** (\`${d.updatedAt}\`)${embeddedNote}`,
          );
        }
      }
    }

    if (errorSignals.length > 0) {
      mdLines.push(`\n### Error / Warning Signals (${errorSignals.length})`);
      for (const e of errorSignals.slice(0, 10)) {
        mdLines.push(`- \`${e.file}:${e.line}\` — \`${e.text}\``);
      }
    }

    return {
      ok: true,
      projectPath: targetDir,
      query: query || undefined,
      filesScanned,
      hits,
      dataTimestamps: dataTimestamps.slice(0, 30),
      errorSignals,
      backendFiles,
      workflowFiles,
      discoveredFiles,
      markdown: mdLines.join('\n'),
    };
  }

  public async patchProjectFile(params: {
    filePath: string;
    target?: string;
    replacement?: string;
    content?: string;
    operation?: 'replace' | 'append' | 'overwrite' | 'full_file';
    startLine?: number;
    endLine?: number;
    replaceAll?: boolean;
    summary?: string;
  }): Promise<PreparedFilePatch> {
    return this.preparePatchFile(params);
  }

  public async preparePatchFile(params: {
    filePath: string;
    target?: string;
    replacement?: string;
    content?: string;
    operation?: 'replace' | 'append' | 'overwrite' | 'full_file';
    startLine?: number;
    endLine?: number;
    replaceAll?: boolean;
    summary?: string;
  }): Promise<PreparedFilePatch> {
    const cleaned = stripWrappingQuotes(params.filePath);
    const baseDir = this.lastProjectPath ?? this.defaultWorkspaceRoot;
    let resolvedPath = cleaned
      ? isAbsolute(cleaned)
        ? resolve(cleaned)
        : resolve(baseDir, cleaned)
      : '';

    const fail = (error: string): PreparedFilePatch => ({
      ok: false,
      filePath: resolvedPath,
      projectRootDir: baseDir,
      backupPath: '',
      summary: params.summary?.trim() || '',
      matchCount: 0,
      startLine: 1,
      beforeSnippet: '',
      afterSnippet: '',
      originalContent: '',
      updatedContent: '',
      error,
    });

    if (!cleaned) return fail('filePath is required.');

    // Parse optional 1-indexed line-range boundaries (startLine / endLine)
    const parsedStart =
      typeof params.startLine === 'number' && Number.isFinite(params.startLine)
        ? Math.floor(params.startLine)
        : undefined;
    const parsedEnd =
      typeof params.endLine === 'number' && Number.isFinite(params.endLine)
        ? Math.floor(params.endLine)
        : parsedStart;
    const hasLineRange =
      parsedStart !== undefined && parsedEnd !== undefined && parsedStart >= 1 && parsedEnd >= parsedStart;

    // Determine effective operation mode: 'line_range', 'append', 'overwrite'/'full_file', or 'replace'
    const rawOp = (params.operation ?? '').toLowerCase().trim();
    const targetText = typeof params.target === 'string' ? params.target : '';
    const replacementText =
      typeof params.replacement === 'string'
        ? params.replacement
        : typeof params.content === 'string'
          ? params.content
          : '';
    const effectiveOp: 'line_range' | 'replace' | 'append' | 'overwrite' =
      hasLineRange && rawOp !== 'append' && rawOp !== 'overwrite' && rawOp !== 'full_file'
        ? 'line_range'
        : rawOp === 'append'
          ? 'append'
          : rawOp === 'overwrite' || rawOp === 'full_file' || rawOp === 'full' || rawOp === 'write'
            ? 'overwrite'
            : !targetText && typeof params.content === 'string' && params.content.length > 0
              ? 'overwrite'
              : !targetText && replacementText.length > 0
                ? 'append'
                : 'replace';

    if (effectiveOp === 'replace' && !targetText) {
      return fail(
        'target text to replace cannot be empty (or pass start_line & end_line, or operation: "append" / "overwrite").',
      );
    }
    if ((effectiveOp === 'append' || effectiveOp === 'overwrite') && !replacementText) {
      return fail(`replacement/content text cannot be empty for operation "${effectiveOp}".`);
    }

    const lowerName = basename(resolvedPath).toLowerCase();
    if (lowerName === '.env' || lowerName.startsWith('.env.')) {
      return fail('Patching .env secret files is blocked for safety.');
    }

    let originalContent: string;
    try {
      let st = await stat(resolvedPath).catch(() => null);
      // Fallback: if model passed only a basename like "requirements.txt" inside a subfolder, locate it inside baseDir
      if (!st && !isAbsolute(cleaned) && this.lastProjectPath) {
        const search = await this.searchProject({
          projectPath: this.lastProjectPath,
          checkTimestamps: false,
        });
        const normTargetRel = cleaned.replace(/\\/g, '/').toLowerCase();
        const foundRel = search.discoveredFiles.find(
          (f) =>
            f.toLowerCase() === normTargetRel ||
            f.toLowerCase().endsWith(`/${normTargetRel}`),
        );
        if (foundRel) {
          resolvedPath = resolve(this.lastProjectPath, foundRel);
          st = await stat(resolvedPath).catch(() => null);
        }
      }
      if (!st) return fail(`File not found: ${resolvedPath}`);
      if (!st.isFile()) return fail('Target path is not a regular file.');
      if (st.size > 2 * 1024 * 1024) return fail('Target file exceeds 2 MB safety limit.');
      originalContent = await readFile(resolvedPath, 'utf-8');
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }

    const usesCrlf = originalContent.includes('\r\n');
    const normOriginal = originalContent.replace(/\r\n/g, '\n');
    const normTarget = targetText.replace(/\r\n/g, '\n');
    const normReplacement = replacementText.replace(/\r\n/g, '\n');

    let matchCount = 1;
    let normUpdated: string;
    let startLine = 1;
    let ctxBeforeStart = 0;
    let ctxBeforeEnd = 0;
    let ctxAfterEnd = 0;

    const origLines = normOriginal.split('\n');

    const stripLineNumberPrefixes = (block: string): string => {
      const lines = block.split('\n');
      const nonEmpty = lines.filter((l) => l.trim().length > 0);
      if (nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*\d+\s*\|\s?/.test(l))) {
        return lines.map((l) => l.replace(/^\s*\d+\s*\|\s?/, '')).join('\n');
      }
      return block;
    };

    if (effectiveOp === 'line_range' && parsedStart !== undefined && parsedEnd !== undefined) {
      if (parsedStart > origLines.length) {
        return fail(
          `start_line (${parsedStart}) exceeds file length (${origLines.length} lines).`,
        );
      }
      const safeEnd = Math.min(parsedEnd, origLines.length);
      const cleanReplacement = stripLineNumberPrefixes(normReplacement);
      const replLines = cleanReplacement === '' ? [] : cleanReplacement.split('\n');

      const rebuilt = [
        ...origLines.slice(0, parsedStart - 1),
        ...replLines,
        ...origLines.slice(safeEnd),
      ];

      matchCount = 1;
      normUpdated = rebuilt.join('\n');
      startLine = parsedStart;
      ctxBeforeStart = Math.max(0, parsedStart - 1 - 2);
      ctxBeforeEnd = Math.min(origLines.length, safeEnd + 2);
      ctxAfterEnd = Math.min(rebuilt.length, parsedStart - 1 + replLines.length + 2);
    } else if (effectiveOp === 'append') {
      const trimmedAddition = normReplacement.replace(/^\n+/, '');
      const sep =
        normOriginal.length === 0 ? '' : normOriginal.endsWith('\n') ? '' : '\n';
      const trailingNl =
        normOriginal.endsWith('\n') && !trimmedAddition.endsWith('\n') ? '\n' : '';
      normUpdated = `${normOriginal}${sep}${trimmedAddition}${trailingNl}`;

      const newLines = normUpdated.split('\n');
      const nonEmptyOrigCount =
        origLines.length > 0 && origLines[origLines.length - 1] === ''
          ? origLines.length - 1
          : origLines.length;
      startLine = Math.max(1, nonEmptyOrigCount + 1);
      ctxBeforeStart = Math.max(0, nonEmptyOrigCount - 5);
      ctxBeforeEnd = origLines.length;
      ctxAfterEnd = newLines.length;
    } else if (effectiveOp === 'overwrite') {
      normUpdated = normReplacement;
      const newLines = normUpdated.split('\n');
      let firstDiffIdx = 0;
      const minLen = Math.min(origLines.length, newLines.length);
      while (firstDiffIdx < minLen && origLines[firstDiffIdx] === newLines[firstDiffIdx]) {
        firstDiffIdx += 1;
      }
      startLine = firstDiffIdx + 1;
      ctxBeforeStart = Math.max(0, firstDiffIdx - 2);
      ctxBeforeEnd = Math.min(origLines.length, ctxBeforeStart + 25);
      ctxAfterEnd = Math.min(newLines.length, ctxBeforeStart + 25);
    } else {
      const cleanTarget = stripLineNumberPrefixes(normTarget);
      const cleanReplacement = stripLineNumberPrefixes(normReplacement);

      const firstIdx = normOriginal.indexOf(cleanTarget);
      if (firstIdx !== -1) {
        if (params.replaceAll) {
          const parts = normOriginal.split(cleanTarget);
          matchCount = parts.length - 1;
          normUpdated = parts.join(cleanReplacement);
        } else {
          matchCount = 1;
          normUpdated =
            normOriginal.slice(0, firstIdx) +
            cleanReplacement +
            normOriginal.slice(firstIdx + cleanTarget.length);
        }

        const newLines = normUpdated.split('\n');
        startLine = normOriginal.slice(0, firstIdx).split('\n').length;
        const targetLineSpan = cleanTarget.split('\n').length;
        const replLineSpan = cleanReplacement.split('\n').length;
        ctxBeforeStart = Math.max(0, startLine - 1 - 2);
        ctxBeforeEnd = Math.min(origLines.length, startLine - 1 + targetLineSpan + 2);
        ctxAfterEnd = Math.min(newLines.length, startLine - 1 + replLineSpan + 2);
      } else {
        // Indentation-tolerant, line-trimmed whitespace-normalized fallback match
        const normWs = (line: string): string => line.trim().replace(/\s+/g, ' ');
        const rawTargetLines = cleanTarget.split('\n');
        // Trim accidental leading/trailing blank lines on target if needed
        let targetLines = rawTargetLines;
        while (targetLines.length > 1 && targetLines[0].trim() === '') {
          targetLines = targetLines.slice(1);
        }
        while (targetLines.length > 1 && targetLines[targetLines.length - 1].trim() === '') {
          targetLines = targetLines.slice(0, -1);
        }

        const normTargetLines = targetLines.map(normWs);
        const normOrigLines = origLines.map(normWs);
        const span = normTargetLines.length;

        const matchStarts: number[] = [];
        if (span > 0 && normTargetLines.some((l) => l.length > 0)) {
          for (let i = 0; i <= normOrigLines.length - span; i++) {
            let allMatch = true;
            for (let k = 0; k < span; k++) {
              if (normOrigLines[i + k] !== normTargetLines[k]) {
                allMatch = false;
                break;
              }
            }
            if (allMatch) {
              matchStarts.push(i);
              if (!params.replaceAll) break;
              i += span - 1;
            }
          }
        }

        if (matchStarts.length === 0) {
          return fail(
            'Exact target text was not found in the file (even after whitespace/indentation normalization). Read the file first with read_project_file to verify exact lines, or use operation: "append" / "overwrite".',
          );
        }

        const getIndent = (line: string): string => {
          const m = line.match(/^([ \t]*)/);
          return m ? m[1] : '';
        };

        const reindentReplacement = (matchStartIdx: number): string[] => {
          const replLines = cleanReplacement.split('\n');
          const firstOrigNonEmpty =
            origLines.slice(matchStartIdx, matchStartIdx + span).find((l) => l.trim().length > 0) ??
            '';
          const firstTargetNonEmpty = targetLines.find((l) => l.trim().length > 0) ?? '';
          const origIndent = getIndent(firstOrigNonEmpty);
          const targetIndent = getIndent(firstTargetNonEmpty);

          if (origIndent === targetIndent) {
            return replLines;
          }

          return replLines.map((line) => {
            if (!line.trim()) return '';
            if (targetIndent && line.startsWith(targetIndent)) {
              return origIndent + line.slice(targetIndent.length);
            }
            if (!targetIndent && origIndent && !line.startsWith(origIndent)) {
              return origIndent + line;
            }
            return line;
          });
        };

        const rebuilt: string[] = [];
        let cursor = 0;
        let firstReplLen = 0;
        for (const matchIdx of matchStarts) {
          rebuilt.push(...origLines.slice(cursor, matchIdx));
          const adjustedRepl = reindentReplacement(matchIdx);
          if (firstReplLen === 0) firstReplLen = adjustedRepl.length;
          rebuilt.push(...adjustedRepl);
          cursor = matchIdx + span;
        }
        rebuilt.push(...origLines.slice(cursor));

        matchCount = matchStarts.length;
        normUpdated = rebuilt.join('\n');
        startLine = matchStarts[0] + 1;
        ctxBeforeStart = Math.max(0, startLine - 1 - 2);
        ctxBeforeEnd = Math.min(origLines.length, startLine - 1 + span + 2);
        ctxAfterEnd = Math.min(rebuilt.length, startLine - 1 + firstReplLen + 2);
      }
    }

    const newLines = normUpdated.split('\n');
    const padWidth = String(Math.max(ctxBeforeEnd, ctxAfterEnd, 1)).length;

    const formatBlock = (lines: string[], fromIdx: number, toIdx: number): string =>
      lines
        .slice(fromIdx, toIdx)
        .map((line, i) => `${String(fromIdx + i + 1).padStart(padWidth, ' ')} | ${line}`)
        .join('\n');

    const beforeSnippet = formatBlock(origLines, ctxBeforeStart, ctxBeforeEnd);
    const afterSnippet = formatBlock(newLines, ctxBeforeStart, ctxAfterEnd);

    // Determine project root for .ricky_backups/
    const relToBase = relative(baseDir, resolvedPath);
    const insideBase = relToBase && !relToBase.startsWith('..') && !isAbsolute(relToBase);
    const projectRootDir = insideBase ? baseDir : dirname(resolvedPath);
    const relName = insideBase ? relToBase : basename(resolvedPath);
    const safeSlug = relName.replace(/[\\/:"*?<>|]+/g, '__');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = join(projectRootDir, '.ricky_backups', `${safeSlug}.${stamp}.bak`);

    const updatedContent = usesCrlf ? normUpdated.replace(/\n/g, '\r\n') : normUpdated;

    const defaultSummary =
      effectiveOp === 'line_range' && parsedStart !== undefined && parsedEnd !== undefined
        ? `Replace lines ${parsedStart}–${Math.min(parsedEnd, origLines.length)} in ${basename(resolvedPath)}`
        : effectiveOp === 'append'
          ? `Append to ${basename(resolvedPath)}`
          : effectiveOp === 'overwrite'
            ? `Update full file ${basename(resolvedPath)}`
            : `Replace ${matchCount} occurrence${matchCount === 1 ? '' : 's'} in ${basename(resolvedPath)}`;

    return {
      ok: true,
      filePath: resolvedPath,
      projectRootDir,
      backupPath,
      summary: params.summary?.trim() || defaultSummary,
      matchCount,
      startLine,
      beforeSnippet,
      afterSnippet,
      originalContent,
      updatedContent,
    };
  }

  public async applyPreparedPatch(prepared: PreparedFilePatch): Promise<AppliedFilePatch> {
    if (!prepared.ok) {
      return {
        ok: false,
        filePath: prepared.filePath,
        backupPath: prepared.backupPath,
        bytesWritten: 0,
        error: prepared.error || 'Prepared patch is invalid.',
      };
    }

    try {
      // Always write backup into .ricky_backups/ BEFORE modifying the target file
      await mkdir(dirname(prepared.backupPath), { recursive: true });
      await writeFile(prepared.backupPath, prepared.originalContent, 'utf-8');
      await writeFile(prepared.filePath, prepared.updatedContent, 'utf-8');

      this.lastAppliedPatch = {
        filePath: prepared.filePath,
        backupPath: prepared.backupPath,
        projectRootDir: prepared.projectRootDir,
        appliedAt: new Date().toISOString(),
      };

      return {
        ok: true,
        filePath: prepared.filePath,
        backupPath: prepared.backupPath,
        bytesWritten: Buffer.byteLength(prepared.updatedContent, 'utf-8'),
      };
    } catch (err) {
      return {
        ok: false,
        filePath: prepared.filePath,
        backupPath: prepared.backupPath,
        bytesWritten: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async resolveProjectDirectory(rawPathOrName?: string): Promise<string> {
    const cleaned = rawPathOrName ? stripWrappingQuotes(rawPathOrName) : '';
    if (!cleaned) {
      return this.lastAppliedPatch?.projectRootDir ?? this.lastProjectPath ?? this.defaultWorkspaceRoot;
    }
    if (isAbsolute(cleaned)) {
      return resolve(cleaned);
    }
    const located = await this.locateProject(cleaned);
    if (located.bestMatch) {
      return located.bestMatch.path;
    }
    return resolve(this.defaultWorkspaceRoot, cleaned);
  }

  public async checkScheduledTasks(params: {
    projectPath?: string;
    query?: string;
  }): Promise<CheckScheduledTasksResult> {
    const projectPath = params.projectPath
      ? await this.resolveProjectDirectory(params.projectPath)
      : this.lastProjectPath ?? undefined;
    const rawQuery = stripWrappingQuotes(params.query ?? '');
    const folderName = projectPath ? basename(projectPath) : '';

    const needleTokens = Array.from(
      new Set([
        ...expandQueryTokens(rawQuery),
        ...expandQueryTokens(folderName),
        ...(projectPath ? [projectPath.toLowerCase()] : []),
      ]),
    ).filter((t) => t.length >= 2);

    // Strict references required before allowing noisy browser/system processes to appear
    const strictProjectRefs = Array.from(
      new Set(
        [
          projectPath ? projectPath.toLowerCase() : '',
          projectPath ? projectPath.replace(/\\/g, '/').toLowerCase() : '',
          folderName.length >= 3 ? folderName.toLowerCase() : '',
          !projectPath && rawQuery.length >= 4 ? rawQuery.toLowerCase() : '',
        ].filter(Boolean),
      ),
    );

    if (process.platform === 'linux') {
      return this.checkLinuxScheduledTasks({
        projectPath,
        rawQuery,
        folderName,
        needleTokens,
        strictProjectRefs,
      });
    }

    if (process.platform === 'darwin') {
      return this.checkMacOSScheduledTasks({
        projectPath,
        rawQuery,
        folderName,
        needleTokens,
        strictProjectRefs,
      });
    }

    const encodedNeedles = Buffer.from(JSON.stringify(needleTokens), 'utf8').toString('base64');
    const encodedStrictRefs = Buffer.from(JSON.stringify(strictProjectRefs), 'utf8').toString(
      'base64',
    );
    const encodedNoisy = Buffer.from(
      JSON.stringify(Array.from(NOISY_PROCESS_NAMES)),
      'utf8',
    ).toString('base64');

    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$needles = @([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedNeedles}')) | ConvertFrom-Json)
$strictRefs = @([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedStrictRefs}')) | ConvertFrom-Json)
$noisyNames = @([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedNoisy}')) | ConvertFrom-Json)
$tasksOut = @()
try {
  $allTasks = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\\Microsoft\\Windows\\*' }
  foreach ($t in $allTasks) {
    $act = $t.Actions | Select-Object -First 1
    $exec = if ($act -and $act.Execute) { [string]$act.Execute } else { '' }
    $argStr = if ($act -and $act.Arguments) { [string]$act.Arguments } else { '' }
    $workDir = if ($act -and $act.WorkingDirectory) { [string]$act.WorkingDirectory } else { '' }
    $desc = if ($t.Description) { [string]$t.Description } else { '' }
    $hay = ($t.TaskName + ' ' + $t.TaskPath + ' ' + $desc + ' ' + $exec + ' ' + $argStr + ' ' + $workDir).ToLower()
    $matched = ($needles.Count -eq 0)
    foreach ($n in $needles) {
      if ($n -and $hay.Contains([string]$n.ToLower())) { $matched = $true; break }
    }
    if (-not $matched) { continue }
    $info = $null
    try { $info = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue } catch {}
    $lastRun = if ($info -and $info.LastRunTime -and $info.LastRunTime.Year -gt 1999) { $info.LastRunTime.ToString('o') } else { 'Never' }
    $nextRun = if ($info -and $info.NextRunTime -and $info.NextRunTime.Year -gt 1999) { $info.NextRunTime.ToString('o') } else { 'None' }
    $lastRes = if ($info) { [int64]$info.LastTaskResult } else { 0 }
    $missed = if ($info) { [int]$info.NumberOfMissedRuns } else { 0 }
    $tasksOut += [PSCustomObject]@{
      taskName = [string]$t.TaskName
      taskPath = [string]$t.TaskPath
      state = [string]$t.State
      lastRunTime = $lastRun
      nextRunTime = $nextRun
      lastTaskResult = $lastRes
      missedRuns = $missed
      execute = $exec
      arguments = $argStr
      workingDirectory = $workDir
      description = $desc
    }
  }
} catch {}

$procsOut = @()
try {
  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  foreach ($p in $procs) {
    if ($p.ProcessId -eq $PID) { continue }
    $procName = if ($p.Name) { ([string]$p.Name).ToLower() } else { '' }
    $cmd = if ($p.CommandLine) { [string]$p.CommandLine } else { '' }
    $cmdLower = $cmd.ToLower()
    $exe = if ($p.ExecutablePath) { [string]$p.ExecutablePath } else { '' }
    $isNoisy = $noisyNames -contains $procName

    $matched = $false
    if ($isNoisy) {
      # Filter out unrelated browser/system processes unless their command line explicitly references the project path or name
      foreach ($ref in $strictRefs) {
        if ($ref -and $cmdLower.Contains([string]$ref)) { $matched = $true; break }
      }
    } else {
      $hay = ($procName + ' ' + $exe + ' ' + $cmd).ToLower()
      foreach ($ref in $strictRefs) {
        if ($ref -and $hay.Contains([string]$ref)) { $matched = $true; break }
      }
      if (-not $matched -and $strictRefs.Count -eq 0) {
        foreach ($n in $needles) {
          if ($n -and $hay.Contains([string]$n.ToLower())) { $matched = $true; break }
        }
      }
    }

    if ($matched) {
      $procsOut += [PSCustomObject]@{
        pid = [int]$p.ProcessId
        name = [string]$p.Name
        commandLine = if ($cmd.Length -gt 240) { $cmd.Substring(0, 240) } else { $cmd }
      }
    }
  }
} catch {}

[PSCustomObject]@{
  tasks = if ($tasksOut.Count -gt 0) { @($tasksOut | Select-Object -First 25) } else { @() }
  processes = if ($procsOut.Count -gt 0) { @($procsOut | Select-Object -First 20) } else { @() }
} | ConvertTo-Json -Compress -Depth 4
`.trim();

    try {
      const encodedScript = Buffer.from(psScript, 'utf16le').toString('base64');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript],
        { timeout: 12_000, maxBuffer: 1024 * 1024, windowsHide: true },
      );

      const trimmed = stdout.trim();
      const parsed = trimmed
        ? (JSON.parse(trimmed) as { tasks?: unknown; processes?: unknown })
        : {};

      const extractPsArray = (val: unknown): unknown[] => {
        if (!val) return [];
        if (Array.isArray(val)) return val;
        if (typeof val === 'object' && Array.isArray((val as { value?: unknown }).value)) {
          return (val as { value: unknown[] }).value;
        }
        return [val];
      };

      const rawTasks = extractPsArray(parsed.tasks);
      const rawProcs = extractPsArray(parsed.processes);

      const tasks: ScheduledTaskInfo[] = rawTasks
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).taskName === 'string' &&
                String((item as Record<string, unknown>).taskName).trim().length > 0,
            ),
        )
        .map((r) => {
          const state = String(r.state ?? 'Unknown');
          const lastTaskResult = Number(r.lastTaskResult ?? 0);
          const unsignedRes = lastTaskResult >>> 0;
          const lastTaskResultHex = `0x${unsignedRes.toString(16).toUpperCase()}`;
          const missedRuns = Number(r.missedRuns ?? 0);

          // 0x0 = success, 0x41301 = currently running, 0x41303 = task has not yet run
          const isOkResult =
            unsignedRes === 0 || unsignedRes === 0x41301 || unsignedRes === 0x41303;
          let health: ScheduledTaskInfo['health'] = 'healthy';
          if (state.toLowerCase() === 'disabled') {
            health = 'disabled';
          } else if (!isOkResult) {
            health = 'failing';
          } else if (missedRuns > 0) {
            health = 'missed';
          }

          return {
            taskName: String(r.taskName ?? ''),
            taskPath: String(r.taskPath ?? '\\'),
            state,
            health,
            lastRunTime: String(r.lastRunTime ?? 'Never'),
            nextRunTime: String(r.nextRunTime ?? 'None'),
            lastTaskResult,
            lastTaskResultHex,
            missedRuns,
            execute: String(r.execute ?? ''),
            arguments: String(r.arguments ?? ''),
            workingDirectory: String(r.workingDirectory ?? ''),
            description: String(r.description ?? ''),
          };
        });

      const processes: RunningProjectProcess[] = rawProcs
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(
              item &&
                typeof item === 'object' &&
                Number((item as Record<string, unknown>).pid ?? 0) > 0 &&
                typeof (item as Record<string, unknown>).name === 'string' &&
                String((item as Record<string, unknown>).name).trim().length > 0,
            ),
        )
        .map((r) => ({
          pid: Number(r.pid ?? 0),
          name: String(r.name ?? ''),
          commandLine: String(r.commandLine ?? ''),
        }))
        .filter((proc) => {
          const lowerName = proc.name.toLowerCase();
          if (!NOISY_PROCESS_NAMES.has(lowerName)) return true;
          const lowerCmd = proc.commandLine.toLowerCase();
          return strictProjectRefs.some((ref) => ref && lowerCmd.includes(ref));
        });

      const issuesFound = tasks.filter((t) => t.health !== 'healthy').length;

      const mdLines: string[] = [
        `## Task Scheduler & Process Sync${folderName ? `: ${folderName}` : ''}`,
        ...(projectPath ? [`- **Project**: \`${projectPath}\``] : []),
        `- **Matched Scheduled Tasks**: ${tasks.length} (${issuesFound} requiring attention)`,
        `- **Matched Running Processes**: ${processes.length}`,
      ];

      mdLines.push('\n### Windows Scheduled Tasks');
      if (tasks.length === 0) {
        mdLines.push('- No matching non-system Windows Scheduled Tasks found.');
      } else {
        for (const t of tasks) {
          const badge =
            t.health === 'disabled'
              ? '🔴 DISABLED'
              : t.health === 'failing'
                ? `🔴 FAILING (${t.lastTaskResultHex})`
                : t.health === 'missed'
                  ? `🟡 MISSED (${t.missedRuns})`
                  : `🟢 ${t.state.toUpperCase()}`;
          mdLines.push(`- ${badge} **${t.taskName}** (\`${t.taskPath}\`)`);
          mdLines.push(
            `  - Last run: \`${t.lastRunTime}\` · Next run: \`${t.nextRunTime}\` · Result: \`${t.lastTaskResultHex}\``,
          );
          if (t.execute) {
            mdLines.push(
              `  - Action: \`${t.execute}${t.arguments ? ` ${t.arguments}` : ''}\`${
                t.workingDirectory ? ` *(cwd: \`${t.workingDirectory}\`)*` : ''
              }`,
            );
          }
        }
      }

      mdLines.push('\n### Running Processes');
      if (processes.length === 0) {
        mdLines.push('- No matching background processes currently running.');
      } else {
        for (const p of processes) {
          mdLines.push(
            `- \`PID ${p.pid}\` **${p.name}**${p.commandLine ? ` — \`${p.commandLine}\`` : ''}`,
          );
        }
      }

      return {
        ok: true,
        query: rawQuery || folderName || 'all',
        projectPath,
        tasks,
        processes,
        issuesFound,
        markdown: mdLines.join('\n'),
      };
    } catch (err) {
      const e = err as {
        stderr?: string;
        code?: number | string;
        killed?: boolean;
        signal?: string;
      };
      const firstStderrLine =
        typeof e.stderr === 'string'
          ? e.stderr
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find((l) => l && !l.startsWith('At line:') && !l.startsWith('+') && !l.startsWith('CategoryInfo'))
          : undefined;
      const cleanSummary = e.killed
        ? 'Windows Task Scheduler query timed out after 12s.'
        : firstStderrLine
          ? firstStderrLine.slice(0, 180)
          : `Windows Task Scheduler query failed (exit code ${e.code ?? e.signal ?? 'unknown'}).`;
      return {
        ok: false,
        query: rawQuery || folderName || 'all',
        projectPath,
        tasks: [],
        processes: [],
        issuesFound: 0,
        markdown: `Task Scheduler query unavailable: ${cleanSummary}`,
        error: cleanSummary,
      };
    }
  }

  private async listPosixMatchingProcesses(
    needleTokens: string[],
    strictProjectRefs: string[],
  ): Promise<RunningProjectProcess[]> {
    const posixNoisy = new Set([
      'chrome',
      'chromium',
      'firefox',
      'safari',
      'msedge',
      'systemd',
      'launchd',
      'dbus-daemon',
      'windowserver',
      'finder',
      'chatgpt',
      'codex',
      'protondrive',
    ]);

    try {
      const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,comm=,args='], {
        timeout: 6_000,
        maxBuffer: 1024 * 1024,
      });
      const out: RunningProjectProcess[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = trimmed.match(/^(\d+)\s+(\S+)\s*(.*)$/);
        if (!match) continue;
        const pid = Number(match[1]);
        const name = match[2];
        const commandLine = (match[3] || '').slice(0, 240);
        if (!pid || pid === process.pid) continue;

        const lowerName = name.toLowerCase();
        const lowerCmd = commandLine.toLowerCase();
        const isNoisy =
          posixNoisy.has(lowerName) || NOISY_PROCESS_NAMES.has(`${lowerName}.exe`);

        let matched = false;
        if (isNoisy) {
          matched = strictProjectRefs.some((ref) => ref && lowerCmd.includes(ref));
        } else if (strictProjectRefs.length > 0) {
          const hay = `${lowerName} ${lowerCmd}`;
          matched = strictProjectRefs.some((ref) => ref && hay.includes(ref));
        } else if (needleTokens.length > 0) {
          const hay = `${lowerName} ${lowerCmd}`;
          matched = needleTokens.some((tok) => tok && hay.includes(tok));
        }

        if (matched) {
          out.push({ pid, name, commandLine });
          if (out.length >= 20) break;
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  private formatCrossPlatformTaskReport(params: {
    platformLabel: string;
    sectionTitle: string;
    emptyTasksText: string;
    projectPath?: string;
    rawQuery: string;
    folderName: string;
    tasks: ScheduledTaskInfo[];
    processes: RunningProjectProcess[];
  }): CheckScheduledTasksResult {
    const {
      platformLabel,
      sectionTitle,
      emptyTasksText,
      projectPath,
      rawQuery,
      folderName,
      tasks,
      processes,
    } = params;
    const issuesFound = tasks.filter((t) => t.health !== 'healthy').length;

    const mdLines: string[] = [
      `## Task Scheduler & Process Sync (${platformLabel})${folderName ? `: ${folderName}` : ''}`,
      ...(projectPath ? [`- **Project**: \`${projectPath}\``] : []),
      `- **Matched Scheduled Jobs**: ${tasks.length} (${issuesFound} requiring attention)`,
      `- **Matched Running Processes**: ${processes.length}`,
      `\n### ${sectionTitle}`,
    ];

    if (tasks.length === 0) {
      mdLines.push(`- ${emptyTasksText}`);
    } else {
      for (const t of tasks) {
        const badge =
          t.health === 'disabled'
            ? '🔴 DISABLED'
            : t.health === 'failing'
              ? `🔴 FAILING (${t.lastTaskResultHex})`
              : t.health === 'missed'
                ? `🟡 MISSED (${t.missedRuns})`
                : `🟢 ${t.state.toUpperCase()}`;
        mdLines.push(`- ${badge} **${t.taskName}** (\`${t.taskPath}\`)`);
        if (t.execute) {
          mdLines.push(`  - Action: \`${t.execute}\``);
        }
        if (t.description) {
          mdLines.push(`  - Details: ${t.description}`);
        }
      }
    }

    mdLines.push('\n### Running Processes');
    if (processes.length === 0) {
      mdLines.push('- No matching background processes currently running.');
    } else {
      for (const p of processes) {
        mdLines.push(
          `- \`PID ${p.pid}\` **${p.name}**${p.commandLine ? ` — \`${p.commandLine}\`` : ''}`,
        );
      }
    }

    return {
      ok: true,
      query: rawQuery || folderName || 'all',
      projectPath,
      tasks,
      processes,
      issuesFound,
      markdown: mdLines.join('\n'),
    };
  }

  private async checkLinuxScheduledTasks(params: {
    projectPath?: string;
    rawQuery: string;
    folderName: string;
    needleTokens: string[];
    strictProjectRefs: string[];
  }): Promise<CheckScheduledTasksResult> {
    const { projectPath, rawQuery, folderName, needleTokens, strictProjectRefs } = params;
    const tasks: ScheduledTaskInfo[] = [];

    const matchesNeedles = (haystack: string): boolean => {
      if (needleTokens.length === 0) return true;
      const lower = haystack.toLowerCase();
      return needleTokens.some((tok) => tok && lower.includes(tok));
    };

    // 1. Inspect user crontab (`crontab -l`)
    try {
      const { stdout } = await execFileAsync('crontab', ['-l'], {
        timeout: 6_000,
        maxBuffer: 512 * 1024,
      });
      let cronIdx = 0;
      for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || /^[A-Z_][A-Z0-9_]*=/.test(line)) continue;
        if (!matchesNeedles(line)) continue;

        cronIdx += 1;
        const parts = line.split(/\s+/);
        const isMacro = parts[0]?.startsWith('@');
        const schedule = isMacro ? parts[0] : parts.slice(0, 5).join(' ');
        const command = (isMacro ? parts.slice(1) : parts.slice(5)).join(' ');
        const shortCmd = basename((command.split(/\s+/)[0] || `cron-job-${cronIdx}`)).slice(0, 48);

        tasks.push({
          taskName: `cron:${shortCmd}#${cronIdx}`,
          taskPath: 'crontab',
          state: 'Enabled',
          health: 'healthy',
          lastRunTime: 'Managed by cron',
          nextRunTime: schedule || 'Scheduled',
          lastTaskResult: 0,
          lastTaskResultHex: '0x0',
          missedRuns: 0,
          execute: command.slice(0, 220),
          arguments: '',
          workingDirectory: '',
          description: `Schedule: ${schedule}`,
        });
        if (tasks.length >= 25) break;
      }
    } catch {
      // No user crontab or crontab unavailable
    }

    // 2. Inspect systemd user services & timers (`systemctl --user list-units --type=service,timer`)
    try {
      const { stdout } = await execFileAsync(
        'systemctl',
        ['--user', 'list-units', '--type=service,timer', '--all', '--no-pager', '--no-legend'],
        { timeout: 6_000, maxBuffer: 512 * 1024 },
      );
      for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim().replace(/^[●*]\s*/, '');
        if (!line) continue;
        const match = line.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
        if (!match) continue;
        const [, unit, _load, active, sub, description] = match;
        const hay = `${unit} ${description}`;
        if (!matchesNeedles(hay)) continue;

        const isFailed = active.toLowerCase() === 'failed' || sub.toLowerCase() === 'failed';
        const isInactive = active.toLowerCase() === 'inactive' && sub.toLowerCase() === 'dead';
        const health: ScheduledTaskInfo['health'] = isFailed
          ? 'failing'
          : isInactive && needleTokens.length > 0
            ? 'disabled'
            : 'healthy';

        // In broad Ops Pulse scans (no query), surface only failing units or timers to avoid OS noise
        if (needleTokens.length === 0 && !isFailed && !unit.endsWith('.timer')) {
          continue;
        }

        tasks.push({
          taskName: unit,
          taskPath: 'systemd --user',
          state: `${active} (${sub})`,
          health,
          lastRunTime: 'systemd managed',
          nextRunTime: unit.endsWith('.timer') ? 'Timer active' : 'On demand',
          lastTaskResult: isFailed ? 1 : 0,
          lastTaskResultHex: isFailed ? '0x1' : '0x0',
          missedRuns: 0,
          execute: unit,
          arguments: '',
          workingDirectory: '',
          description: description.trim(),
        });
        if (tasks.length >= 25) break;
      }
    } catch {
      // systemd --user not running in this environment (e.g., container / headless Linux)
    }

    const processes = await this.listPosixMatchingProcesses(needleTokens, strictProjectRefs);
    return this.formatCrossPlatformTaskReport({
      platformLabel: 'Linux',
      sectionTitle: 'Cron & systemd User Units',
      emptyTasksText: 'No matching crontab entries or systemd user services/timers found.',
      projectPath,
      rawQuery,
      folderName,
      tasks,
      processes,
    });
  }

  private async checkMacOSScheduledTasks(params: {
    projectPath?: string;
    rawQuery: string;
    folderName: string;
    needleTokens: string[];
    strictProjectRefs: string[];
  }): Promise<CheckScheduledTasksResult> {
    const { projectPath, rawQuery, folderName, needleTokens, strictProjectRefs } = params;
    const tasks: ScheduledTaskInfo[] = [];

    const matchesNeedles = (haystack: string): boolean => {
      if (needleTokens.length === 0) return true;
      const lower = haystack.toLowerCase();
      return needleTokens.some((tok) => tok && lower.includes(tok));
    };

    // Inspect macOS launchd user jobs (`launchctl list`)
    try {
      const { stdout } = await execFileAsync('launchctl', ['list'], {
        timeout: 6_000,
        maxBuffer: 512 * 1024,
      });
      const lines = stdout.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || (i === 0 && /^PID\s+Status\s+Label/i.test(line))) continue;
        const parts = line.split(/\s+/);
        if (parts.length < 3) continue;
        const [pidRaw, statusRaw, ...labelParts] = parts;
        const label = labelParts.join(' ');
        if (!label) continue;

        // Skip built-in Apple daemons unless explicitly matched by project needles
        if (needleTokens.length === 0 && label.startsWith('com.apple.')) continue;
        if (!matchesNeedles(label)) continue;

        const statusNum = Number.parseInt(statusRaw, 10);
        const exitStatus = Number.isFinite(statusNum) ? statusNum : 0;
        const unsignedRes = exitStatus >>> 0;
        const isFailing = exitStatus !== 0;
        const isRunning = pidRaw !== '-' && /^\d+$/.test(pidRaw);

        tasks.push({
          taskName: label,
          taskPath: 'launchctl',
          state: isRunning ? `Running (PID ${pidRaw})` : 'Loaded',
          health: isFailing ? 'failing' : 'healthy',
          lastRunTime: 'launchd managed',
          nextRunTime: isRunning ? 'Active' : 'Scheduled',
          lastTaskResult: exitStatus,
          lastTaskResultHex: `0x${unsignedRes.toString(16).toUpperCase()}`,
          missedRuns: 0,
          execute: label,
          arguments: '',
          workingDirectory: '',
          description: isFailing ? `Last exit status: ${exitStatus}` : 'Healthy launchd agent',
        });
        if (tasks.length >= 25) break;
      }
    } catch {
      // launchctl unavailable
    }

    const processes = await this.listPosixMatchingProcesses(needleTokens, strictProjectRefs);
    return this.formatCrossPlatformTaskReport({
      platformLabel: 'macOS',
      sectionTitle: 'launchd Agents & Jobs',
      emptyTasksText: 'No matching launchd user agents or jobs found.',
      projectPath,
      rawQuery,
      folderName,
      tasks,
      processes,
    });
  }

  public async executeScheduledTaskAction(params: {
    taskName: string;
    taskPath?: string;
    action: 'enable' | 'run' | 'enable_and_run';
  }): Promise<TaskActionResult> {
    const taskName = stripWrappingQuotes(params.taskName);
    const taskPath = stripWrappingQuotes(params.taskPath || '\\') || '\\';

    if (!taskName || /[;&|`$\r\n<>]/.test(taskName) || /[;&|`$\r\n<>]/.test(taskPath)) {
      return {
        ok: false,
        taskName,
        taskPath,
        action: params.action,
        error: 'Invalid taskName or taskPath.',
      };
    }

    const esc = (s: string) => `'${s.replace(/'/g, "''")}'`;
    const steps: string[] = ['[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'];
    if (params.action === 'enable' || params.action === 'enable_and_run') {
      steps.push(`Enable-ScheduledTask -TaskName ${esc(taskName)} -TaskPath ${esc(taskPath)} | Out-Null`);
    }
    if (params.action === 'run' || params.action === 'enable_and_run') {
      steps.push(`Start-ScheduledTask -TaskName ${esc(taskName)} -TaskPath ${esc(taskPath)}`);
      steps.push('Start-Sleep -Milliseconds 900');
    }
    steps.push(`$t = Get-ScheduledTask -TaskName ${esc(taskName)} -TaskPath ${esc(taskPath)}`);
    steps.push(`$i = Get-ScheduledTaskInfo -TaskName ${esc(taskName)} -TaskPath ${esc(taskPath)}`);
    steps.push(
      `[PSCustomObject]@{ state=[string]$t.State; lastRun=if($i.LastRunTime.Year -gt 1999){$i.LastRunTime.ToString('o')}else{'Never'}; lastRes=[int64]$i.LastTaskResult } | ConvertTo-Json -Compress`,
    );

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', steps.join('; ')],
        { timeout: 12_000, windowsHide: true },
      );
      const parsed = stdout.trim()
        ? (JSON.parse(stdout.trim()) as { state?: string; lastRun?: string; lastRes?: number })
        : {};
      const hex = `0x${((Number(parsed.lastRes ?? 0) >>> 0).toString(16)).toUpperCase()}`;

      return {
        ok: true,
        taskName,
        taskPath,
        action: params.action,
        newState: parsed.state ?? 'Ready',
        lastRunTime: parsed.lastRun ?? 'Just triggered',
        lastTaskResultHex: hex,
      };
    } catch (err) {
      return {
        ok: false,
        taskName,
        taskPath,
        action: params.action,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async detectEntryCommand(projectDir: string): Promise<string | null> {
    // 1. Check package.json scripts for safe non-daemon sync/update/verify/build commands
    try {
      const pkgRaw = await readFile(join(projectDir, 'package.json'), 'utf-8');
      const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string>; main?: string };
      const scripts = pkg.scripts ?? {};
      const preferredOrder = [
        'sync',
        'update',
        'fetch',
        'scrape',
        'refresh',
        'verify',
        'check',
        'test',
        'typecheck',
        'build',
      ];
      for (const name of preferredOrder) {
        if (scripts[name]) {
          return `npm run ${name}`;
        }
      }
      if (pkg.main && /\.(js|mjs|cjs)$/i.test(pkg.main)) {
        return `node "${pkg.main}"`;
      }
    } catch {
      // Not a package.json project
    }

    // 2. Check common Python / Batch / Node / PowerShell entry scripts
    const entryCandidates: Array<{ file: string; cmd: string }> = [
      { file: 'update.py', cmd: 'python update.py' },
      { file: 'sync.py', cmd: 'python sync.py' },
      { file: 'fetch.py', cmd: 'python fetch.py' },
      { file: 'scraper.py', cmd: 'python scraper.py' },
      { file: 'main.py', cmd: 'python main.py' },
      { file: 'app.py', cmd: 'python app.py' },
      { file: 'update.ps1', cmd: 'powershell -ExecutionPolicy Bypass -File .\\update.ps1' },
      { file: 'sync.ps1', cmd: 'powershell -ExecutionPolicy Bypass -File .\\sync.ps1' },
      { file: 'update.bat', cmd: 'cmd /c update.bat' },
      { file: 'run.bat', cmd: 'cmd /c run.bat' },
      { file: 'index.mjs', cmd: 'node index.mjs' },
      { file: 'index.js', cmd: 'node index.js' },
    ];

    for (const candidate of entryCandidates) {
      try {
        const st = await stat(join(projectDir, candidate.file));
        if (st.isFile()) return candidate.cmd;
      } catch {
        // Not present
      }
    }

    return null;
  }

  private async rollbackLastPatchForProject(projectDir: string): Promise<{
    rolledBack: boolean;
    filePath?: string;
    backupPath?: string;
    error?: string;
  }> {
    const patch = this.lastAppliedPatch;
    if (!patch) {
      return { rolledBack: false };
    }
    const rel = relative(projectDir, patch.filePath);
    const sameProject =
      patch.projectRootDir.toLowerCase() === projectDir.toLowerCase() ||
      (!rel.startsWith('..') && !isAbsolute(rel));

    if (!sameProject) {
      return { rolledBack: false };
    }

    try {
      const backupContent = await readFile(patch.backupPath, 'utf-8');
      await writeFile(patch.filePath, backupContent, 'utf-8');
      this.lastAppliedPatch = null;
      return {
        rolledBack: true,
        filePath: patch.filePath,
        backupPath: patch.backupPath,
      };
    } catch (err) {
      return {
        rolledBack: false,
        filePath: patch.filePath,
        backupPath: patch.backupPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async verifyProjectRun(params: {
    projectPath?: string;
    command?: string;
    timeoutMs?: number;
    autoRollbackOnFailure?: boolean;
  }): Promise<VerifyProjectRunResult> {
    const projectDir = await this.resolveProjectDirectory(params.projectPath);
    const command = params.command?.trim() || (await this.detectEntryCommand(projectDir)) || '';
    const autoRollback = params.autoRollbackOnFailure !== false;

    if (!command) {
      return {
        ok: false,
        projectPath: projectDir,
        command: '',
        exitCode: 1,
        durationMs: 0,
        stdout: '',
        stderr: 'Could not auto-detect an entry/verification command. Pass `command` explicitly.',
        refreshedFiles: [],
        stillStaleFiles: [],
        rolledBack: false,
        markdown: `Could not auto-detect an entry script in \`${projectDir}\`. Please specify the command to run.`,
        error: 'No entry command detected.',
      };
    }

    const safety = classifyPowerShellCommand(command);
    if (safety.verdict === 'blocked') {
      return {
        ok: false,
        projectPath: projectDir,
        command,
        exitCode: 1,
        durationMs: 0,
        stdout: '',
        stderr: safety.reason ?? 'Command blocked by safety guardrails.',
        refreshedFiles: [],
        stillStaleFiles: [],
        rolledBack: false,
        markdown: `Blocked verification command \`${command}\`: ${safety.reason ?? 'unsafe'}`,
        error: safety.reason ?? 'Blocked command.',
      };
    }

    // 1. Capture BEFORE data timestamps
    const beforeAudit = await this.searchProject({
      projectPath: projectDir,
      checkTimestamps: true,
    });
    const beforeMap = new Map(beforeAudit.dataTimestamps.map((d) => [d.file, d]));

    // 2. Run project entry script/command
    const clampedTimeout = Math.max(2000, Math.min(45_000, Math.round(params.timeoutMs ?? 25_000)));
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
    const startedAt = Date.now();

    let exitCode = 0;
    let stdout = '';
    let stderr = '';
    try {
      const res = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', wrapped],
        {
          cwd: projectDir,
          timeout: clampedTimeout,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
        },
      );
      stdout = res.stdout.trimEnd().slice(0, 8000);
      stderr = res.stderr.trimEnd().slice(0, 4000);
    } catch (err) {
      const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      exitCode = typeof e.code === 'number' ? e.code : 1;
      stdout = typeof e.stdout === 'string' ? e.stdout.trimEnd().slice(0, 8000) : '';
      stderr =
        typeof e.stderr === 'string' && e.stderr.trim()
          ? e.stderr.trimEnd().slice(0, 4000)
          : (e.message ?? 'Verification command failed.');
    }
    const durationMs = Date.now() - startedAt;

    // 3. Auto-rollback from .ricky_backups/ if execution failed
    let rolledBack = false;
    let rollbackFile: string | undefined;
    let rollbackBackup: string | undefined;
    let rollbackError: string | undefined;

    if (exitCode !== 0 && autoRollback) {
      const rb = await this.rollbackLastPatchForProject(projectDir);
      rolledBack = rb.rolledBack;
      rollbackFile = rb.filePath;
      rollbackBackup = rb.backupPath;
      rollbackError = rb.error;
    }

    // 4. Re-audit AFTER data timestamps (STALE -> FRESH verification!)
    const afterAudit = await this.searchProject({
      projectPath: projectDir,
      checkTimestamps: true,
    });

    const refreshedFiles: TimestampTransition[] = [];
    const stillStaleFiles: TimestampTransition[] = [];

    for (const afterItem of afterAudit.dataTimestamps) {
      const prev = beforeMap.get(afterItem.file);
      const beforeLevel: TimestampTransition['beforeLevel'] = prev ? prev.staleLevel : 'new';
      const refreshed = !prev || afterItem.updatedAt > prev.updatedAt;

      const transition: TimestampTransition = {
        file: afterItem.file,
        beforeLevel,
        afterLevel: afterItem.staleLevel,
        beforeUpdatedAt: prev?.updatedAt,
        afterUpdatedAt: afterItem.updatedAt,
        afterAge: afterItem.age,
        refreshed,
      };

      if (refreshed) {
        refreshedFiles.push(transition);
      } else if (afterItem.staleLevel === 'stale') {
        stillStaleFiles.push(transition);
      }
    }

    const ok = exitCode === 0;
    const mdLines: string[] = [
      `## ${ok ? '✅ Verification Passed' : '❌ Verification Failed'}: ${basename(projectDir)}`,
      `- **Project**: \`${projectDir}\``,
      `- **Command**: \`${command}\``,
      `- **Exit Code**: \`${exitCode}\` · **Duration**: ${(durationMs / 1000).toFixed(1)}s`,
    ];

    if (rolledBack && rollbackFile && rollbackBackup) {
      mdLines.push(
        `- **🛡️ Auto-Rollback Triggered**: Restored \`${rollbackFile}\` from \`${rollbackBackup}\``,
      );
    } else if (rollbackError) {
      mdLines.push(`- **⚠️ Rollback Error**: ${rollbackError}`);
    }

    mdLines.push(`\n### Data Timestamp Audit (${refreshedFiles.length} refreshed)`);
    if (refreshedFiles.length > 0) {
      for (const f of refreshedFiles.slice(0, 15)) {
        mdLines.push(
          `- \`${f.file}\`: **${f.beforeLevel.toUpperCase()} → ${f.afterLevel.toUpperCase()}** *(updated ${f.afterAge})*`,
        );
      }
    } else {
      mdLines.push('- No data files changed timestamps during this run.');
    }

    if (stillStaleFiles.length > 0) {
      mdLines.push(`\n### Still Stale (${stillStaleFiles.length})`);
      for (const f of stillStaleFiles.slice(0, 10)) {
        mdLines.push(`- 🔴 \`${f.file}\` — last modified **${f.afterAge}** (\`${f.afterUpdatedAt}\`)`);
      }
    }

    if (stdout) {
      mdLines.push('\n### Output (stdout)\n```text\n' + stdout.slice(0, 2500) + '\n```');
    }
    if (stderr) {
      mdLines.push('\n### Error Output (stderr)\n```text\n' + stderr.slice(0, 1500) + '\n```');
    }

    return {
      ok,
      projectPath: projectDir,
      command,
      exitCode,
      durationMs,
      stdout,
      stderr,
      refreshedFiles,
      stillStaleFiles,
      rolledBack,
      rollbackFile,
      rollbackBackup,
      rollbackError,
      markdown: mdLines.join('\n'),
      ...(ok ? {} : { error: stderr || `Exited with code ${exitCode}` }),
    };
  }

  /**
   * Proactive Startup Ops Pulse: silently audits discovered local projects for stale runtime data
   * and checks scheduled jobs across Windows (Task Scheduler), Linux (cron/systemd), and macOS (launchctl).
   */
  public async runStartupOpsPulse(): Promise<OpsPulseSummary> {
    const { dirs, searchedRoots } = await this.discoverCandidateDirs();
    const projectDirs: string[] = [];

    for (const dir of dirs) {
      if (projectDirs.length >= 16) break;
      const meta = await inspectProjectMetadata(dir);
      if (meta.isLikelyProject) {
        projectDirs.push(dir);
      }
    }

    const staleProjects: OpsPulseSummary['staleProjects'] = [];
    for (const dir of projectDirs) {
      const audit = await this.searchProject({
        projectPath: dir,
        checkTimestamps: true,
        maxResults: 5,
      });
      const staleItems = audit.dataTimestamps.filter(
        (d) =>
          d.staleLevel === 'stale' &&
          !isStaticConfigOrReferenceFile(basename(d.file).toLowerCase(), d.file.toLowerCase()),
      );
      if (staleItems.length > 0) {
        staleProjects.push({
          name: basename(dir),
          path: dir,
          staleCount: staleItems.length,
          oldestFile: staleItems[staleItems.length - 1].file,
          oldestAge: staleItems[staleItems.length - 1].age,
        });
      }
    }

    // Check non-system scheduled tasks/jobs across Windows, Linux, and macOS
    let failingTasks: OpsPulseSummary['failingTasks'] = [];
    if (
      process.platform === 'win32' ||
      process.platform === 'linux' ||
      process.platform === 'darwin'
    ) {
      const taskAudit = await this.checkScheduledTasks({ query: '' });
      failingTasks = taskAudit.tasks
        .filter((t) => t.health === 'disabled' || t.health === 'failing')
        .slice(0, 12)
        .map((t) => ({
          taskName: t.taskName,
          taskPath: t.taskPath,
          state: t.state,
          health: t.health,
          lastTaskResultHex: t.lastTaskResultHex,
        }));
    }

    const healthyProjects = Math.max(0, projectDirs.length - staleProjects.length);
    const status: OpsPulseSummary['status'] =
      staleProjects.length > 0 || failingTasks.length > 0 ? 'attention' : 'healthy';
    const checkedAt = new Date().toISOString();

    const mdLines: string[] = [
      `## ${status === 'healthy' ? '🟢 Startup Ops Pulse: All Healthy' : '🟡 Startup Ops Pulse: Attention Needed'}`,
      `- **Scanned Local Projects**: ${projectDirs.length} (${healthyProjects} healthy · ${staleProjects.length} with stale data)`,
      `- **Scheduled Jobs Requiring Attention**: ${failingTasks.length}`,
      `- **Scan Roots**: ${searchedRoots
        .slice(0, 6)
        .map((r) => `\`${r}\``)
        .join(', ')}`,
      `- **Checked At**: \`${checkedAt}\``,
    ];

    if (staleProjects.length > 0) {
      mdLines.push('\n### Projects with Stale Data (> 7 days)');
      for (const p of staleProjects) {
        mdLines.push(
          `- 🔴 **${p.name}** (\`${p.path}\`) — ${p.staleCount} stale file(s), e.g. \`${p.oldestFile}\` (*${p.oldestAge}*)`,
        );
      }
    }

    if (failingTasks.length > 0) {
      mdLines.push('\n### Disabled or Failing Scheduled Tasks');
      for (const t of failingTasks) {
        mdLines.push(
          `- 🔴 **${t.taskName}** (\`${t.taskPath}\`) — ${t.health.toUpperCase()} · State: \`${t.state}\` · Result: \`${t.lastTaskResultHex}\``,
        );
      }
    }

    if (status === 'healthy') {
      mdLines.push(
        '\nAll discovered local projects and scheduled background jobs look healthy.',
      );
    }

    return {
      status,
      scannedProjects: projectDirs.length,
      healthyProjects,
      staleProjects,
      failingTasks,
      checkedAt,
      markdown: mdLines.join('\n'),
    };
  }
}
