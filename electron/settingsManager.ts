import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AppSettingsView,
  PreferredLanguage,
  SaveSettingsInput,
} from '../shared/ipc';

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_OLLAMA_MODEL = 'qwen2.5-coder:3b';

function maskSecret(raw?: string): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function normalizeOllamaUrl(raw?: string): string {
  const cleaned = (raw ?? '').trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_OLLAMA_URL;
  return /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
}

function normalizeLanguage(raw?: string): PreferredLanguage {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'ar' || lower === 'en' || lower === 'fr') return lower;
  return 'auto';
}

export async function probeOllama(baseUrl: string): Promise<{
  ok: boolean;
  models: string[];
  error?: string;
}> {
  const url = `${normalizeOllamaUrl(baseUrl)}/api/tags`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, models: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = (json.models ?? [])
      .map((m) => String(m.name ?? '').trim())
      .filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, models: [], error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export class SettingsManager {
  private readonly envPath: string;

  constructor(projectRoot: string) {
    this.envPath = join(projectRoot, '.env');
  }

  public getOllamaConfig(): { baseUrl: string; model: string } {
    return {
      baseUrl: normalizeOllamaUrl(process.env.OLLAMA_BASE_URL),
      model: (process.env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL).trim(),
    };
  }

  public getPreferredLanguage(): PreferredLanguage {
    return normalizeLanguage(process.env.RICKY_LANGUAGE);
  }

  public async getView(probeLocalOllama = false): Promise<AppSettingsView> {
    const primary = (process.env.GEMINI_API_KEY ?? '').trim();
    const backups = (process.env.GEMINI_BACKUP_KEYS ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const openRouter = (process.env.OPENROUTER_API_KEY ?? '').trim();
    const ollama = this.getOllamaConfig();

    const probe = probeLocalOllama
      ? await probeOllama(ollama.baseUrl)
      : { ok: false, models: [] };

    return {
      hasGeminiKey: primary.length > 0,
      geminiKeyMask: maskSecret(primary),
      backupKeyCount: backups.length,
      hasOpenRouterKey: openRouter.length > 0,
      openRouterKeyMask: maskSecret(openRouter),
      ollamaBaseUrl: ollama.baseUrl,
      ollamaModel: ollama.model,
      ollamaReachable: probe.ok,
      ollamaModels: probe.models,
      preferredLanguage: this.getPreferredLanguage(),
      needsOnboarding: !primary && !openRouter && !probe.ok,
    };
  }

  public async save(input: SaveSettingsInput): Promise<AppSettingsView> {
    const updates = new Map<string, string>();

    if (typeof input.geminiApiKey === 'string' && input.geminiApiKey.trim()) {
      const v = input.geminiApiKey.trim();
      process.env.GEMINI_API_KEY = v;
      updates.set('GEMINI_API_KEY', v);
    }
    if (typeof input.geminiBackupKeys === 'string' && input.geminiBackupKeys.trim()) {
      const v = input.geminiBackupKeys
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
        .join(',');
      process.env.GEMINI_BACKUP_KEYS = v;
      updates.set('GEMINI_BACKUP_KEYS', v);
    }
    if (typeof input.openRouterApiKey === 'string' && input.openRouterApiKey.trim()) {
      const v = input.openRouterApiKey.trim();
      process.env.OPENROUTER_API_KEY = v;
      updates.set('OPENROUTER_API_KEY', v);
    }
    if (typeof input.ollamaBaseUrl === 'string' && input.ollamaBaseUrl.trim()) {
      const v = normalizeOllamaUrl(input.ollamaBaseUrl);
      process.env.OLLAMA_BASE_URL = v;
      updates.set('OLLAMA_BASE_URL', v);
    }
    if (typeof input.ollamaModel === 'string' && input.ollamaModel.trim()) {
      const v = input.ollamaModel.trim();
      process.env.OLLAMA_MODEL = v;
      updates.set('OLLAMA_MODEL', v);
    }
    if (input.preferredLanguage) {
      const v = normalizeLanguage(input.preferredLanguage);
      process.env.RICKY_LANGUAGE = v;
      updates.set('RICKY_LANGUAGE', v);
    }

    if (updates.size > 0) {
      await this.mergeEnvFile(updates);
    }

    return this.getView(true);
  }

  private async mergeEnvFile(updates: Map<string, string>): Promise<void> {
    let existing = '';
    try {
      existing = await readFile(this.envPath, 'utf-8');
    } catch {
      existing = '';
    }

    const lines = existing ? existing.split(/\r?\n/) : [];
    const applied = new Set<string>();

    const nextLines = lines.map((line) => {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
      if (match && updates.has(match[1])) {
        applied.add(match[1]);
        return `${match[1]}=${updates.get(match[1])}`;
      }
      return line;
    });

    for (const [key, value] of updates) {
      if (!applied.has(key)) {
        nextLines.push(`${key}=${value}`);
      }
    }

    const content = nextLines.join('\n').replace(/\n*$/, '\n');
    await writeFile(this.envPath, content, 'utf-8');
  }
}
