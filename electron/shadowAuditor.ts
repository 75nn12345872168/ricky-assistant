import { extname } from 'node:path';
import type { ShadowAuditResult } from '../shared/ipc';
import type { KeyManager } from './keyManager';
import type { PreparedFilePatch } from './projectDoctor';
import type { SettingsManager } from './settingsManager';

const FAST_AUDIT_GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.8-flash'] as const;

function buildAuditPrompt(prepared: PreparedFilePatch): string {
  return [
    'You are a strict Dual-Brain Shadow Code Auditor. Review this proposed file patch for syntax errors, broken brackets/quotes, broken imports, or obvious logic regressions.',
    'Return ONLY valid JSON matching this schema:',
    '{"verdict":"passed"|"warning","summary":"short 1-sentence verdict","issues":["optional concise issue strings"]}',
    '',
    `File: ${prepared.filePath}`,
    `Summary: ${prepared.summary}`,
    '',
    '--- BEFORE ---',
    prepared.beforeSnippet.slice(0, 2200),
    '',
    '--- AFTER ---',
    prepared.afterSnippet.slice(0, 2200),
  ].join('\n');
}

function parseAuditorJson(
  rawText: string,
  auditorName: string,
): ShadowAuditResult | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd <= jsonStart) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as {
      verdict?: string;
      summary?: string;
      issues?: unknown;
    };
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.map((i) => String(i).trim()).filter(Boolean).slice(0, 5)
      : [];
    const status: ShadowAuditResult['status'] =
      parsed.verdict === 'warning' || issues.length > 0 ? 'warning' : 'passed';
    return {
      status,
      auditor: auditorName,
      summary:
        parsed.summary?.trim() ||
        (status === 'passed'
          ? 'No syntax or logic regressions detected.'
          : 'Potential regression flagged — review carefully before confirming.'),
      issues,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function runStaticHeuristicAudit(prepared: PreparedFilePatch): ShadowAuditResult {
  const issues: string[] = [];
  const ext = extname(prepared.filePath).toLowerCase();
  const updated = prepared.updatedContent;

  if (ext === '.json') {
    try {
      JSON.parse(updated);
    } catch (err) {
      issues.push(
        `Invalid JSON syntax after patch: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css'].includes(ext)) {
    const count = (str: string, ch: string) =>
      (str.match(new RegExp(`\\${ch}`, 'g')) ?? []).length;

    const origBraceDelta = count(prepared.originalContent, '{') - count(prepared.originalContent, '}');
    const newBraceDelta = count(updated, '{') - count(updated, '}');
    if (origBraceDelta === 0 && newBraceDelta !== 0) {
      issues.push(`Unbalanced curly braces after patch (delta: ${newBraceDelta}).`);
    }

    const origParenDelta = count(prepared.originalContent, '(') - count(prepared.originalContent, ')');
    const newParenDelta = count(updated, '(') - count(updated, ')');
    if (origParenDelta === 0 && newParenDelta !== 0) {
      issues.push(`Unbalanced parentheses after patch (delta: ${newParenDelta}).`);
    }
  }

  if (!updated.trim()) {
    issues.push('Patched file would become completely empty.');
  }

  const status: ShadowAuditResult['status'] = issues.length > 0 ? 'warning' : 'passed';
  return {
    status,
    auditor: 'Static Shadow Auditor',
    summary:
      status === 'passed'
        ? 'Static syntax & balance checks passed cleanly.'
        : 'Static syntax check flagged a potential issue — inspect before confirming.',
    issues,
    checkedAt: new Date().toISOString(),
  };
}

export class ShadowAuditor {
  private readonly settingsManager: SettingsManager;
  private readonly keyManager: KeyManager;

  constructor(settingsManager: SettingsManager, keyManager: KeyManager) {
    this.settingsManager = settingsManager;
    this.keyManager = keyManager;
  }

  private async tryLocalOllama(prompt: string): Promise<ShadowAuditResult | null> {
    const { baseUrl, model } = this.settingsManager.getOllamaConfig();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const res = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          format: 'json',
          options: { temperature: 0.1 },
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { response?: string };
      if (!data.response) return null;
      return parseAuditorJson(data.response, `Ollama ${model}`);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async tryFastGemini(prompt: string): Promise<ShadowAuditResult | null> {
    if (!this.keyManager.hasGeminiKey()) return null;
    try {
      const text = await this.keyManager.runWithRotation(async (client) => {
        for (const model of FAST_AUDIT_GEMINI_MODELS) {
          try {
            const res = await client.models.generateContent({
              model,
              contents: prompt,
              config: { temperature: 0.1 },
            });
            if (res.text?.trim()) return { text: res.text.trim(), model };
          } catch {
            continue;
          }
        }
        return null;
      });
      if (!text) return null;
      return parseAuditorJson(text.text, `Gemini ${text.model}`);
    } catch {
      return null;
    }
  }

  private async tryOpenRouter(prompt: string): Promise<ShadowAuditResult | null> {
    const apiKey = this.keyManager.getOpenRouterKey();
    if (!apiKey) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost/ricky-assistant',
          'X-Title': 'Ricky Shadow Auditor',
        },
        body: JSON.stringify({
          model: 'openrouter/free',
          temperature: 0.1,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) return null;
      return parseAuditorJson(content, 'OpenRouter Shadow Auditor');
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async auditPatch(prepared: PreparedFilePatch): Promise<ShadowAuditResult> {
    const staticResult = runStaticHeuristicAudit(prepared);
    const prompt = buildAuditPrompt(prepared);

    // 1. Local Ollama (qwen2.5-coder:3b) first for true local dual-brain privacy & speed
    const ollamaRes = await this.tryLocalOllama(prompt);
    if (ollamaRes) {
      if (staticResult.issues.length > 0) {
        return {
          ...ollamaRes,
          status: 'warning',
          issues: Array.from(new Set([...staticResult.issues, ...ollamaRes.issues])).slice(0, 6),
        };
      }
      return ollamaRes;
    }

    // 2. Secondary fast cloud model (Gemini Flash Lite / Flash)
    const geminiRes = await this.tryFastGemini(prompt);
    if (geminiRes) {
      if (staticResult.issues.length > 0) {
        return {
          ...geminiRes,
          status: 'warning',
          issues: Array.from(new Set([...staticResult.issues, ...geminiRes.issues])).slice(0, 6),
        };
      }
      return geminiRes;
    }

    // 3. Secondary OpenRouter fast model
    const orRes = await this.tryOpenRouter(prompt);
    if (orRes) {
      if (staticResult.issues.length > 0) {
        return {
          ...orRes,
          status: 'warning',
          issues: Array.from(new Set([...staticResult.issues, ...orRes.issues])).slice(0, 6),
        };
      }
      return orRes;
    }

    // 4. Deterministic static fallback (always succeeds without blocking user)
    return staticResult;
  }
}
