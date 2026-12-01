import type { PendingGuardrail } from '../shared/ipc';

export type GuardrailVerdict = 'allow' | 'confirm' | 'blocked';

export interface CommandClassification {
  verdict: GuardrailVerdict;
  reason?: string;
}

export interface StagedGuardrailAction {
  pending: PendingGuardrail;
  onConfirm: () => Promise<{ ok: boolean; summary: string }>;
  onCancel?: () => Promise<void>;
}

const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(remove-item|ri|rm|del|erase)\b[\s\S]*(-recurse\b|-r\b|-rf\b|-fr\b|\/s\b)/i,
    reason: 'Recursive file deletion commands are blocked for safety.',
  },
  {
    pattern: /\b(rd|rmdir)\b[\s\S]*(\/s\b|-recurse\b|-r\b)/i,
    reason: 'Recursive directory removal is blocked for safety.',
  },
  {
    pattern: /\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/i,
    reason: 'rm -rf is blocked for safety.',
  },
  {
    pattern: /\b(format-volume|clear-disk|initialize-disk|remove-partition|diskpart)\b/i,
    reason: 'Disk/partition formatting commands are blocked for safety.',
  },
  {
    pattern: /\bformat(\.com)?\s+[a-z]:/i,
    reason: 'Drive formatting commands are blocked for safety.',
  },
  {
    pattern: /\b(stop-computer|restart-computer|shutdown(\.exe)?|logoff)\b/i,
    reason: 'System shutdown/restart commands are blocked for safety.',
  },
  {
    pattern: /\b(bcdedit|reg(\.exe)?\s+delete|cipher\s+\/w|takeown|vssadmin\s+delete)\b/i,
    reason: 'Destructive system or registry deletion commands are blocked for safety.',
  },
  {
    pattern: /\b(remove-item|del|erase|rm)\b[\s\S]*([a-z]:\\windows|[a-z]:\\system32|c:\\users\\?$)/i,
    reason: 'Deleting Windows or user root directories is blocked for safety.',
  },
  {
    pattern: /-(enc|encodedcommand)\b/i,
    reason: 'Encoded PowerShell commands are blocked for safety.',
  },
];

const SENSITIVE_CONFIRM_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(remove-item|ri|rm|del|erase|rd|rmdir)\b/i,
    reason: 'Deletes files or directories — confirmation required.',
  },
  {
    pattern: /\b(stop-process|kill|taskkill)\b/i,
    reason: 'Terminates a running process — confirmation required.',
  },
  {
    pattern: /\b(reg(\.exe)?|set-itemproperty|remove-itemproperty|new-itemproperty)\b/i,
    reason: 'Accesses or modifies the Windows Registry — confirmation required.',
  },
  {
    pattern: /\b(set-content|add-content|clear-content|out-file|move-item|rename-item)\b/i,
    reason: 'Modifies or overwrites local files — confirmation required.',
  },
  {
    pattern: /\b(stop-service|restart-service|set-service|net\s+stop)\b/i,
    reason: 'Modifies Windows services — confirmation required.',
  },
];

export function classifyPowerShellCommand(command: string): CommandClassification {
  const normalized = command.trim();
  if (!normalized) {
    return { verdict: 'blocked', reason: 'Command cannot be empty.' };
  }

  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return { verdict: 'blocked', reason: rule.reason };
    }
  }

  for (const rule of SENSITIVE_CONFIRM_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return { verdict: 'confirm', reason: rule.reason };
    }
  }

  return { verdict: 'allow' };
}

/**
 * Recognizes English and Arabic voice/text approval or cancellation phrases.
 */
export function matchGuardrailDecision(text: string): 'confirm' | 'cancel' | null {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[.,!?؟،"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const confirmExact =
    /^(confirm|confirmed|yes confirm|yes proceed|approve|approved|proceed|run it|do it|تأكيد|تاكيد|نعم تأكيد|نعم تاكيد|أكيد|اكيد|موافق|نفذ|نفّذ|اعتمد)$/;
  const cancelExact =
    /^(cancel|cancelled|canceled|abort|deny|stop|no cancel|no|إلغاء|الغاء|الغي|إلغي|لا إلغاء|لا الغاء|لا|توقف|وقف)$/;

  if (confirmExact.test(cleaned)) return 'confirm';
  if (cancelExact.test(cleaned)) return 'cancel';

  // Short utterances containing clear confirm/cancel keywords without ambiguity
  if (cleaned.length <= 36) {
    const hasConfirm = /\b(confirm|approve)\b|(?:تأكيد|تاكيد)/.test(cleaned);
    const hasCancel = /\b(cancel|abort|deny)\b|(?:إلغاء|الغاء|الغي)/.test(cleaned);
    if (hasConfirm && !hasCancel) return 'confirm';
    if (hasCancel && !hasConfirm) return 'cancel';
  }

  return null;
}

const DEFAULT_PENDING_TTL_MS = 120_000;

export class GuardrailManager {
  private current: StagedGuardrailAction | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;
  private readonly onPendingChange: (pending: PendingGuardrail | null) => void;

  constructor(onPendingChange: (pending: PendingGuardrail | null) => void) {
    this.onPendingChange = onPendingChange;
  }

  public getPending(): PendingGuardrail | null {
    return this.current?.pending ?? null;
  }

  public hasPending(): boolean {
    return this.current !== null;
  }

  public stageAction(params: {
    toolName: string;
    command: string;
    reason: string;
    onConfirm: () => Promise<{ ok: boolean; summary: string }>;
    onCancel?: () => Promise<void>;
  }): PendingGuardrail {
    // Clear any stale pending request first
    this.clearTimer();

    const pending: PendingGuardrail = {
      id: `guard-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      toolName: params.toolName,
      command: params.command,
      reason: params.reason,
      createdAt: new Date().toISOString(),
    };

    this.current = {
      pending,
      onConfirm: params.onConfirm,
      onCancel: params.onCancel,
    };

    this.expiryTimer = setTimeout(() => {
      if (this.current?.pending.id === pending.id) {
        void this.resolve('cancel', pending.id);
      }
    }, DEFAULT_PENDING_TTL_MS);

    this.onPendingChange(pending);
    return pending;
  }

  public async resolve(
    decision: 'confirm' | 'cancel',
    expectedId?: string,
  ): Promise<{ ok: boolean; status: 'confirmed' | 'cancelled' | 'none'; summary: string }> {
    const active = this.current;
    if (!active) {
      return { ok: false, status: 'none', summary: 'No pending action awaiting confirmation.' };
    }
    if (expectedId && active.pending.id !== expectedId) {
      return { ok: false, status: 'none', summary: 'Confirmation ID no longer active.' };
    }

    this.clearTimer();
    this.current = null;
    this.onPendingChange(null);

    if (decision === 'cancel') {
      await active.onCancel?.();
      return {
        ok: true,
        status: 'cancelled',
        summary: `Cancelled sensitive command: ${active.pending.command}`,
      };
    }

    const result = await active.onConfirm();
    return {
      ok: result.ok,
      status: 'confirmed',
      summary: result.summary,
    };
  }

  private clearTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }
}
