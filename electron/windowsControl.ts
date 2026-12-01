import { app, desktopCapturer, shell } from 'electron';
import { execFile } from 'node:child_process';
import { access, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { classifyPowerShellCommand } from './guardrails';

const execFileAsync = promisify(execFile);

export interface ScreenCaptureResult {
  ok: boolean;
  base64Jpeg?: string;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

export interface PowerShellResult {
  ok: boolean;
  blocked?: boolean;
  requiresConfirmation?: boolean;
  reason?: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface OpenAppResult {
  ok: boolean;
  target: string;
  launched?: string;
  openedVia?: 'shell.openPath' | 'start-process';
  matches?: string[];
  error?: string;
}

export interface DesktopSearchResult {
  matchedPath: string | null;
  matches: string[];
  searchedDirs: string[];
}

export interface TypeTextResult {
  ok: boolean;
  length: number;
  pressedEnter: boolean;
  error?: string;
}

const APP_ALIASES: Record<string, string> = {
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  msedge: 'msedge',
  'microsoft edge': 'msedge',
  notepad: 'notepad',
  calc: 'calc',
  calculator: 'calc',
  explorer: 'explorer',
  'file explorer': 'explorer',
  files: 'explorer',
  powershell: 'powershell',
  pwsh: 'pwsh',
  wt: 'wt',
  terminal: 'wt',
  'windows terminal': 'wt',
  cmd: 'cmd',
  code: 'code',
  vscode: 'code',
  'vs code': 'code',
  paint: 'mspaint',
  mspaint: 'mspaint',
  snip: 'snippingtool',
  snippingtool: 'snippingtool',
  taskmgr: 'taskmgr',
  'task manager': 'taskmgr',
  settings: 'ms-settings:',
  spotify: 'spotify',
  discord: 'discord',
  word: 'winword',
  excel: 'excel',
  powerpoint: 'powerpnt',
};

function escapePsSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function stripWrappingQuotes(value: string): string {
  let out = value.trim();
  while (
    out.length >= 2 &&
    ((out.startsWith('"') && out.endsWith('"')) ||
      (out.startsWith("'") && out.endsWith("'")) ||
      (out.startsWith('“') && out.endsWith('”')))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .split(/(\*|\?)/)
    .map((part) => {
      if (part === '*') return '.*';
      if (part === '?') return '.';
      return escapeRegexLiteral(part);
    })
    .join('');
  return new RegExp(`^${escaped}$`, 'i');
}

export function getDesktopSearchDirs(): string[] {
  const rawDirs: string[] = [];

  try {
    const electronDesktop = app?.getPath?.('desktop');
    if (electronDesktop) rawDirs.push(electronDesktop);
  } catch {
    // Allow calling outside Electron app lifecycle (e.g. unit tests)
  }

  const userHome = process.env.USERPROFILE || homedir();
  if (userHome) {
    rawDirs.push(join(userHome, 'Desktop'));
  }

  const oneDriveRoots = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial,
    userHome ? join(userHome, 'OneDrive') : undefined,
  ];
  for (const root of oneDriveRoots) {
    if (root && root.trim()) {
      rawDirs.push(join(root.trim(), 'Desktop'));
    }
  }

  const publicRoot = process.env.PUBLIC || 'C:\\Users\\Public';
  rawDirs.push(join(publicRoot, 'Desktop'));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of rawDirs) {
    const resolved = resolve(dir);
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function findDesktopFile(rawQuery: string): Promise<DesktopSearchResult> {
  const cleaned = stripWrappingQuotes(rawQuery);
  const searchedDirs = getDesktopSearchDirs();
  if (!cleaned) {
    return { matchedPath: null, matches: [], searchedDirs };
  }

  // If caller passed a direct existing file/folder path, use it immediately
  if ((/[\\/]/.test(cleaned) || /^[a-zA-Z]:/.test(cleaned)) && (await pathExists(cleaned))) {
    const full = resolve(cleaned);
    return { matchedPath: full, matches: [full], searchedDirs };
  }

  // Strip optional leading "Desktop\" or "Desktop/" prefix for wildcard matching
  const needle = cleaned.replace(/^(?:desktop[\\/])+/i, '').trim();
  if (!needle) {
    return { matchedPath: null, matches: [], searchedDirs };
  }

  const hasExplicitWildcard = /[*?]/.test(needle);
  const explicitRe = hasExplicitWildcard ? wildcardToRegex(needle) : null;
  const tokens = needle
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const lowerNeedle = needle.toLowerCase();

  interface ScoredCandidate {
    fullPath: string;
    score: number;
    mtimeMs: number;
  }

  const candidates: ScoredCandidate[] = [];

  for (const dir of searchedDirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const name = entry.name;
      if (name.toLowerCase() === 'desktop.ini') continue;

      const lowerName = name.toLowerCase();
      const stem = basename(name, extname(name)).toLowerCase();
      let score = 0;

      if (lowerName === lowerNeedle) {
        score = 100;
      } else if (stem === lowerNeedle) {
        score = 90;
      } else if (explicitRe && (explicitRe.test(name) || explicitRe.test(stem))) {
        score = 80;
      } else if (lowerName.includes(lowerNeedle)) {
        score = 70;
      } else if (tokens.length > 1 && tokens.every((tok) => lowerName.includes(tok))) {
        score = 60;
      }

      if (score > 0) {
        const fullPath = join(dir, name);
        let mtimeMs = 0;
        try {
          const st = await stat(fullPath);
          mtimeMs = st.mtimeMs;
        } catch {
          // Ignore stat failures
        }
        candidates.push({ fullPath, score, mtimeMs });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs);
  const matches = candidates.map((c) => c.fullPath);

  return {
    matchedPath: matches[0] ?? null,
    matches: matches.slice(0, 10),
    searchedDirs,
  };
}

export async function openDesktopFile(rawQuery: string): Promise<OpenAppResult> {
  const cleaned = stripWrappingQuotes(rawQuery);
  const found = await findDesktopFile(cleaned);
  if (!found.matchedPath) {
    return {
      ok: false,
      target: cleaned,
      error: `No matching file or folder found for "${cleaned}" across Desktop, OneDrive\\Desktop, or PUBLIC\\Desktop.`,
    };
  }

  const openError = await shell.openPath(found.matchedPath);
  if (openError) {
    return {
      ok: false,
      target: cleaned,
      launched: found.matchedPath,
      openedVia: 'shell.openPath',
      matches: found.matches,
      error: openError,
    };
  }

  return {
    ok: true,
    target: cleaned,
    launched: found.matchedPath,
    openedVia: 'shell.openPath',
    matches: found.matches,
  };
}

export function checkDestructiveCommand(command: string): string | null {
  const verdict = classifyPowerShellCommand(command);
  return verdict.verdict === 'blocked' ? (verdict.reason ?? 'Command blocked.') : null;
}

export async function capturePrimaryScreen(
  width = 1280,
  height = 720,
  quality = 82,
): Promise<ScreenCaptureResult> {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width, height },
    });
    const primary = sources[0];
    if (!primary) {
      return { ok: false, error: 'No primary screen source available.' };
    }
    const size = primary.thumbnail.getSize();
    const jpegBuffer = primary.thumbnail.toJPEG(quality);
    const base64Jpeg = jpegBuffer.toString('base64');
    return {
      ok: true,
      base64Jpeg,
      dataUrl: `data:image/jpeg;base64,${base64Jpeg}`,
      width: size.width,
      height: size.height,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

export async function openWindowsAppOrUrl(
  rawTarget: string,
  rawArgs?: string,
): Promise<OpenAppResult> {
  const trimmed = stripWrappingQuotes(rawTarget);
  if (!trimmed) {
    return { ok: false, target: rawTarget, error: 'Target application, file, or URL is required.' };
  }

  const isUrl = /^https?:\/\//i.test(trimmed) || /^ms-settings:/i.test(trimmed);
  const lower = trimmed.toLowerCase();
  const isKnownAlias = Boolean(APP_ALIASES[lower]);

  // Resolve local paths or Desktop files (with wildcards across Desktop, OneDrive\Desktop, PUBLIC\Desktop)
  if (!isUrl && !isKnownAlias) {
    const desktopHit = await findDesktopFile(trimmed);
    if (desktopHit.matchedPath) {
      const openError = await shell.openPath(desktopHit.matchedPath);
      if (openError) {
        return {
          ok: false,
          target: trimmed,
          launched: desktopHit.matchedPath,
          openedVia: 'shell.openPath',
          matches: desktopHit.matches,
          error: openError,
        };
      }
      return {
        ok: true,
        target: trimmed,
        launched: desktopHit.matchedPath,
        openedVia: 'shell.openPath',
        matches: desktopHit.matches,
      };
    }

    // If the user clearly asked for a wildcard file pattern or explicit path that wasn't found, report clearly
    if (/[*?]/.test(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
      return {
        ok: false,
        target: trimmed,
        error: `Could not find "${trimmed}" on Desktop, OneDrive\\Desktop, or PUBLIC\\Desktop.`,
      };
    }
  }

  if (/[;&|`$\r\n<>]/.test(trimmed)) {
    return {
      ok: false,
      target: trimmed,
      error: 'Invalid characters in target application or URL.',
    };
  }

  const resolved = isUrl ? trimmed : (APP_ALIASES[lower] ?? trimmed);

  const safeArgs = rawArgs ? stripWrappingQuotes(rawArgs) : undefined;
  if (safeArgs && /[;&|`$\r\n<>]/.test(safeArgs)) {
    return {
      ok: false,
      target: trimmed,
      error: 'Invalid characters in application arguments.',
    };
  }

  const psCommand = safeArgs
    ? `Start-Process -FilePath ${escapePsSingleQuoted(resolved)} -ArgumentList ${escapePsSingleQuoted(safeArgs)}`
    : `Start-Process ${escapePsSingleQuoted(resolved)}`;

  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { timeout: 10_000, windowsHide: true },
    );
    return { ok: true, target: trimmed, launched: resolved, openedVia: 'start-process' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, target: trimmed, error: message };
  }
}

export async function runSafePowerShell(
  command: string,
  cwd: string,
  timeoutMs = 15_000,
  options?: { confirmed?: boolean },
): Promise<PowerShellResult> {
  const trimmed = command.trim();
  if (!trimmed) {
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Command cannot be empty.',
      error: 'Command cannot be empty.',
    };
  }

  const classification = classifyPowerShellCommand(trimmed);
  if (classification.verdict === 'blocked') {
    const reason = classification.reason ?? 'Command blocked for safety.';
    return {
      ok: false,
      blocked: true,
      reason,
      exitCode: 1,
      stdout: '',
      stderr: reason,
      error: reason,
    };
  }

  if (classification.verdict === 'confirm' && !options?.confirmed) {
    const reason = classification.reason ?? 'Sensitive command requires explicit confirmation.';
    return {
      ok: false,
      requiresConfirmation: true,
      reason,
      exitCode: 0,
      stdout: '',
      stderr: '',
      error: reason,
    };
  }

  const clampedTimeout = Math.max(1000, Math.min(30_000, Math.round(timeoutMs)));
  const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${trimmed}`;

  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', wrapped],
      {
        cwd,
        timeout: clampedTimeout,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
    );
    return {
      ok: true,
      exitCode: 0,
      stdout: stdout.trimEnd().slice(0, 12_000),
      stderr: stderr.trimEnd().slice(0, 4_000),
    };
  } catch (err) {
    const e = err as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const stdout = typeof e.stdout === 'string' ? e.stdout.trimEnd().slice(0, 12_000) : '';
    const stderr =
      typeof e.stderr === 'string' && e.stderr.trim()
        ? e.stderr.trimEnd().slice(0, 4_000)
        : (e.message ?? 'PowerShell command failed.');

    return {
      ok: false,
      exitCode,
      stdout,
      stderr,
      error: stderr,
    };
  }
}

export async function typeTextIntoActiveWindow(
  text: string,
  pressEnter = false,
  delayMs = 120,
): Promise<TypeTextResult> {
  if (!text) {
    return { ok: false, length: 0, pressedEnter: false, error: 'Text cannot be empty.' };
  }

  const clampedDelay = Math.max(40, Math.min(2000, Math.round(delayMs)));
  const b64Text = Buffer.from(text, 'utf8').toString('base64');

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$prevClip = $null
try {
  if ([System.Windows.Forms.Clipboard]::ContainsText()) {
    $prevClip = [System.Windows.Forms.Clipboard]::GetText()
  }
} catch {}
$bytes = [System.Convert]::FromBase64String('${b64Text}')
$decoded = [System.Text.Encoding]::UTF8.GetString($bytes)
[System.Windows.Forms.Clipboard]::SetText($decoded)
Start-Sleep -Milliseconds ${clampedDelay}
[System.Windows.Forms.SendKeys]::SendWait('^v')
${pressEnter ? "Start-Sleep -Milliseconds 60\n[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : ''}
Start-Sleep -Milliseconds 180
if ($null -ne $prevClip) {
  try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {}
}
`.trim();

  try {
    await execFileAsync(
      'powershell.exe',
      ['-STA', '-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 10_000, windowsHide: true },
    );
    return { ok: true, length: text.length, pressedEnter: pressEnter };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, length: text.length, pressedEnter: pressEnter, error: message };
  }
}
