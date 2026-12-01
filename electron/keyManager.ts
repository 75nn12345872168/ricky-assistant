import { GoogleGenAI } from '@google/genai';

export const KEY_COOLDOWN_MS = 60_000;

export interface GeminiKeyEntry {
  index: number;
  label: string;
  key: string;
  cooldownUntil: number;
}

export interface KeyRotationEvent {
  type: 'rotated' | 'all-exhausted' | 'openrouter-fallback';
  message: string;
  tone: 'info' | 'warn';
  activeKeyLabel: string;
}

export interface KeyManagerStatus {
  activeKeyLabel: string;
  totalGeminiKeys: number;
  healthyGeminiKeys: number;
  hasOpenRouterKey: boolean;
}

export interface KeyManagerOptions {
  geminiApiKey?: string;
  geminiBackupKeys?: string;
  openRouterApiKey?: string;
  cooldownMs?: number;
  onEvent?: (event: KeyRotationEvent) => void;
}

export function isRateLimitError(err: unknown): boolean {
  const text =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');

  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate[\s_-]*limit|too many requests/i.test(text);
}

function parseGeminiKeys(primary?: string, backupsRaw?: string): GeminiKeyEntry[] {
  const seen = new Set<string>();
  const entries: GeminiKeyEntry[] = [];

  const pushKey = (raw: string, label: string) => {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    entries.push({
      index: entries.length,
      label,
      key: trimmed,
      cooldownUntil: 0,
    });
  };

  if (primary) {
    pushKey(primary, 'Primary Key');
  }

  if (backupsRaw) {
    let backupNum = 1;
    for (const part of backupsRaw.split(',')) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const before = entries.length;
      pushKey(cleaned, `Backup Key #${backupNum}`);
      if (entries.length > before) {
        backupNum += 1;
      }
    }
  }

  return entries;
}

export class KeyManager {
  private geminiKeys: GeminiKeyEntry[];
  private openRouterApiKey: string;
  private readonly cooldownMs: number;
  private readonly onEvent?: (event: KeyRotationEvent) => void;
  private readonly clientCache = new Map<string, GoogleGenAI>();
  private activeIndex = 0;

  constructor(options: KeyManagerOptions = {}) {
    const primary = options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '';
    const backups = options.geminiBackupKeys ?? process.env.GEMINI_BACKUP_KEYS ?? '';
    const openRouter = options.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '';

    this.geminiKeys = parseGeminiKeys(primary, backups);
    this.openRouterApiKey = openRouter.trim();
    this.cooldownMs = options.cooldownMs ?? KEY_COOLDOWN_MS;
    this.onEvent = options.onEvent;
  }

  public reloadKeys(params: {
    geminiApiKey?: string;
    geminiBackupKeys?: string;
    openRouterApiKey?: string;
  }): void {
    const primary = params.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '';
    const backups = params.geminiBackupKeys ?? process.env.GEMINI_BACKUP_KEYS ?? '';
    const openRouter = params.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '';

    this.geminiKeys = parseGeminiKeys(primary, backups);
    this.openRouterApiKey = openRouter.trim();
    this.clientCache.clear();
    this.activeIndex = 0;
  }

  public hasGeminiKey(): boolean {
    return this.geminiKeys.length > 0;
  }

  public getGeminiKeyCount(): number {
    return this.geminiKeys.length;
  }

  public hasOpenRouterKey(): boolean {
    return this.openRouterApiKey.length > 0;
  }

  public getOpenRouterKey(): string | null {
    return this.openRouterApiKey || null;
  }

  public getStatus(): KeyManagerStatus {
    const now = Date.now();
    const healthy = this.geminiKeys.filter((k) => k.cooldownUntil <= now).length;
    const active = this.geminiKeys[this.activeIndex];
    return {
      activeKeyLabel: active?.label ?? 'None',
      totalGeminiKeys: this.geminiKeys.length,
      healthyGeminiKeys: healthy,
      hasOpenRouterKey: this.hasOpenRouterKey(),
    };
  }

  private getClientForKey(key: string): GoogleGenAI {
    let client = this.clientCache.get(key);
    if (!client) {
      client = new GoogleGenAI({
        apiKey: key,
        httpOptions: { apiVersion: 'v1beta' },
      });
      this.clientCache.set(key, client);
    }
    return client;
  }

  /**
   * Returns all currently non-cooled-down Gemini keys starting from activeIndex.
   */
  public getAvailableGeminiEntries(): GeminiKeyEntry[] {
    const now = Date.now();
    const total = this.geminiKeys.length;
    if (total === 0) return [];

    const available: GeminiKeyEntry[] = [];
    for (let offset = 0; offset < total; offset++) {
      const idx = (this.activeIndex + offset) % total;
      const entry = this.geminiKeys[idx];
      if (entry.cooldownUntil <= now) {
        available.push(entry);
      }
    }
    return available;
  }

  /**
   * Returns the active healthy Gemini key, or advances to the next healthy key.
   * Returns null if every Gemini key is currently in its 60s cooldown.
   */
  public getNextHealthyGeminiKey(): { entry: GeminiKeyEntry; client: GoogleGenAI } | null {
    const available = this.getAvailableGeminiEntries();
    if (available.length === 0) return null;

    const chosen = available[0];
    this.activeIndex = chosen.index;
    return {
      entry: chosen,
      client: this.getClientForKey(chosen.key),
    };
  }

  public getSoonestCooldownRemainingSeconds(): number {
    if (this.geminiKeys.length === 0) return 0;
    const now = Date.now();
    let soonest = Infinity;
    for (const entry of this.geminiKeys) {
      if (entry.cooldownUntil <= now) return 0;
      soonest = Math.min(soonest, entry.cooldownUntil - now);
    }
    return Math.max(1, Math.ceil(soonest / 1000));
  }

  /**
   * Marks the given Gemini key as rate-limited (HTTP 429) for 60s and rotates to
   * the next available key, emitting a subtle UI toast notification.
   */
  public markRateLimited(keyIndex: number): {
    rotated: boolean;
    nextEntry: GeminiKeyEntry | null;
    allExhausted: boolean;
  } {
    const entry = this.geminiKeys[keyIndex];
    if (!entry) {
      return { rotated: false, nextEntry: null, allExhausted: true };
    }

    const now = Date.now();
    entry.cooldownUntil = now + this.cooldownMs;
    const cooldownSec = Math.round(this.cooldownMs / 1000);

    // Find next healthy key after keyIndex
    const total = this.geminiKeys.length;
    let nextEntry: GeminiKeyEntry | null = null;
    for (let offset = 1; offset < total; offset++) {
      const idx = (keyIndex + offset) % total;
      if (this.geminiKeys[idx].cooldownUntil <= now) {
        nextEntry = this.geminiKeys[idx];
        break;
      }
    }

    if (nextEntry) {
      this.activeIndex = nextEntry.index;
      this.onEvent?.({
        type: 'rotated',
        tone: 'info',
        activeKeyLabel: nextEntry.label,
        message: `Quota hit on ${entry.label} (${cooldownSec}s cooldown) · Switched to ${nextEntry.label}`,
      });
      return { rotated: true, nextEntry, allExhausted: false };
    }

    const waitSec = this.getSoonestCooldownRemainingSeconds();
    this.onEvent?.({
      type: 'all-exhausted',
      tone: 'warn',
      activeKeyLabel: entry.label,
      message: this.hasOpenRouterKey()
        ? `All Gemini keys cooling down (${waitSec}s) · OpenRouter fallback ready`
        : `All Gemini keys hit quota · Cooling down for ${waitSec}s`,
    });
    return { rotated: false, nextEntry: null, allExhausted: true };
  }

  public notifyOpenRouterFallback(reason?: string): void {
    this.onEvent?.({
      type: 'openrouter-fallback',
      tone: 'info',
      activeKeyLabel: 'OpenRouter',
      message: reason
        ? `Using OpenRouter fallback (${reason})`
        : 'All Gemini keys cooling down · Switched to OpenRouter fallback',
    });
  }

  /**
   * Executes a Gemini API call using the active healthy key, automatically rotating
   * keys with a 60s cooldown whenever an HTTP 429 / quota error is encountered.
   */
  public async runWithRotation<T>(
    operation: (client: GoogleGenAI, entry: GeminiKeyEntry) => Promise<T>,
  ): Promise<T> {
    if (this.geminiKeys.length === 0) {
      throw new Error('Missing GEMINI_API_KEY in .env file.');
    }

    const attempted = new Set<number>();
    let lastError: unknown = null;

    while (attempted.size < this.geminiKeys.length) {
      const next = this.getNextHealthyGeminiKey();
      if (!next || attempted.has(next.entry.index)) {
        break;
      }
      attempted.add(next.entry.index);

      try {
        return await operation(next.client, next.entry);
      } catch (err) {
        lastError = err;
        if (isRateLimitError(err)) {
          const rot = this.markRateLimited(next.entry.index);
          if (rot.rotated) {
            continue;
          }
          break;
        }
        throw err;
      }
    }

    if (lastError) {
      throw lastError;
    }

    const waitSec = this.getSoonestCooldownRemainingSeconds();
    throw new Error(
      `All Gemini API keys are in 60s rate-limit cooldown (${waitSec}s remaining).`,
    );
  }
}
