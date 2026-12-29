/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 3 (Auth, Crypto, Isolation & Duet Identity) ablation.
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

export type Gate1Verdict = 'KEEP' | 'SIMPLIFY' | 'FIX + RETEST' | 'ARCHIVE' | 'DELETE';

export interface ContractBug {
  id: string;
  severity: 'P0' | 'P1' | 'P2';
  symbol: string;
  location: string;
  summary: string;
  evidence: string;
}

export interface Gate1ComparisonMetrics {
  moduleName: string;
  moduleLoc: number;
  baselineLoc: number;
  addedLoc: number;
  totalValueExports: number;
  usedRuntimeExports: number;
  pctUnusedRuntimeExports: number;
  moduleAccuracy: number;
  baselineAccuracy: number;
  accuracyDelta: number;
  saturated: boolean;
  winTieLoss: { wins: number; ties: number; losses: number };
  llmTokensModule: number | null;
  llmTokensBaseline: number | null;
  llmTokenSavingsPct: number | null;
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  latencySavingsPct: number;
  payloadBytesModule: number | null;
  payloadBytesBaseline: number | null;
  contractBugsCount: number;
  hasP0OrP1Bug: boolean;
  runtimeInboundCallers: number;
}

export interface Gate1Decision {
  verdict: Gate1Verdict;
  reason: string;
}

export function classifyGate1Verdict(m: Gate1ComparisonMetrics): Gate1Decision {
  const accGain = m.accuracyDelta;
  const tokSave = m.llmTokenSavingsPct ?? 0;
  const hasRealTokenWin = m.llmTokensModule !== null && tokSave >= 25 && accGain >= 0;
  const clearWin = accGain >= 0.1 || hasRealTokenWin;
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.runtimeInboundCallers === 0 && !clearWin) {
    if (m.hasP0OrP1Bug || accGain < -0.001 || m.moduleName === 'workspace-token-helpers') {
      return {
        verdict: 'DELETE',
        reason: `0 runtime callers, no clear win (${(accGain * 100).toFixed(1)} pp acc), +${m.addedLoc} LOC. Safe to delete.`,
      };
    }
    return {
      verdict: 'ARCHIVE',
      reason: `No clear win (${m.saturated ? 'INCONCLUSIVE (saturated)' : `${(accGain * 100).toFixed(1)} pp`}) and 0 non-research runtime callers (+${m.addedLoc} LOC).`,
    };
  }
  if (m.runtimeInboundCallers > 0 && m.hasP0OrP1Bug) {
    return {
      verdict: 'FIX + RETEST',
      reason: `Wired (${m.runtimeInboundCallers} runtime caller(s)) with ${m.contractBugsCount} named P0/P1 contract bug(s) (delta ${(accGain * 100).toFixed(1)} pp). Patch before finalizing.`,
    };
  }
  if (clearWin && !m.hasP0OrP1Bug && !heavy) {
    const winParts = [
      `${(accGain * 100).toFixed(1)} pp acc`,
      m.llmTokenSavingsPct !== null ? `${tokSave.toFixed(1)}% llmTok save` : 'local-only',
    ];
    return {
      verdict: 'KEEP',
      reason: `Clear win over baseline (${winParts.join(', ')}), 0 P0/P1 bugs, lean (+${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused runtime exports).`,
    };
  }
  if ((clearWin || m.runtimeInboundCallers > 0) && !m.hasP0OrP1Bug) {
    if (clearWin && heavy) {
      const tokenNote = m.llmTokenSavingsPct !== null ? `, ${tokSave.toFixed(1)}% llmTok save` : '';
      return {
        verdict: 'SIMPLIFY',
        reason: `Clear win (${(accGain * 100).toFixed(1)} pp acc${tokenNote}), but heavy (+${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused runtime exports) — collapse bloat.`,
      };
    }
    const satNote = m.saturated ? 'INCONCLUSIVE (saturated 100% tie)' : `delta ${(accGain * 100).toFixed(1)} pp`;
    return {
      verdict: 'SIMPLIFY',
      reason: `${satNote} with ${m.runtimeInboundCallers} runtime caller(s), +${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused exports — keep needed core, strip bloat.`,
    };
  }
  return {
    verdict: 'DELETE',
    reason: `No clear win / regressed (${(accGain * 100).toFixed(1)} pp) with no fixable wired bug (+${m.addedLoc} LOC).`,
  };
}

export function isTaskGroupSaturated(modScore: number, baseScore: number): boolean {
  return modScore >= 0.9999 && baseScore >= 0.9999;
}

export const BASELINE_LOC = {
  firebaseWorkspaceAuth: 30,
  executionSecurity: 34,
  cryptoUtils: 20,
  workspaceVault: 32,
  workspaceTokenHelpers: 24,
  duetCrypto: 32,
  duetPasskeys: 34,
  duetPush: 32,
  duetRoutines: 34,
  duetCore: 4,
} as const;

// 1. firebase-workspace-auth (~30-LOC in-memory Map with finite TTL clamp)
export function baselineCreateTokenMap() {
  const m = new Map<string, { token: string; expiresAt: number }>();
  return {
    set(key: string, token: string, expiresInSec: unknown, nowMs = Date.now()) {
      const sec = Number(expiresInSec);
      const validSec = Number.isFinite(sec) && sec > 0 ? sec : 3500;
      m.set(key, { token: String(token || '').trim(), expiresAt: nowMs + Math.max(120_000, validSec * 1000) });
    },
    get(key: string, nowMs = Date.now()): string | null {
      const rec = m.get(key);
      if (!rec || !Number.isFinite(rec.expiresAt) || rec.expiresAt <= nowMs + 60_000) {
        m.delete(key);
        return null;
      }
      return rec.token;
    },
  };
}

// 2. execution-security (~34-LOC regex allow/deny + strict private IP filter)
export function baselineEvalExec(cmd: string, mode = 'auto'): 'allow' | 'ask' | 'deny' {
  const c = String(cmd || '').trim();
  if (/\brm\s+-rf\s+\/|\bcurl\b[^|]*\|\s*sh\b|\bmkfs\b/i.test(c)) return 'deny';
  if (/[;&|`$]|\b(node\s+--require|git\s+branch\s+-[dD])\b/i.test(c)) return 'ask';
  if (/^(npm\s+test|git\s+(status|diff|log))\b/i.test(c)) return 'allow';
  return mode === 'auto' ? 'ask' : 'ask';
}

export function baselineFilterEgress(hosts: string[]): string[] {
  return hosts
    .map((h) => h.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase())
    .filter((h) => h && !/^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) && !h.endsWith('.localhost') && !h.endsWith('.internal'));
}

export function baselineRedact(text: string, extras: string[] = []): string {
  let out = String(text || '');
  for (const s of extras) if (s.length >= 6) out = out.split(s).join('[REDACTED]');
  return out
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/gi, 'Bearer [REDACTED]');
}

// 3. crypto-utils (~20-LOC Node crypto wrapper)
export function baselineRandomHex(len: number): string {
  if (!Number.isFinite(len) || len < 0) throw new RangeError('bad len');
  return randomBytes(Math.floor(len)).toString('hex');
}

export function baselineSafeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// 4. workspace-vault (~32-LOC minimal vault lifecycle & strict finite expiry)
export function baselineVaultLifecycle(rec: { accessToken?: string; refreshToken?: string; expiresAtMs?: number; status?: string }, nowMs = Date.now()) {
  const exp = Number(rec.expiresAtMs);
  const validExp = Number.isFinite(exp) && exp > nowMs + 60_000;
  const active = Boolean(rec.accessToken && validExp && rec.status !== 'revoked' && rec.status !== 'expired');
  return { active, revoked: rec.status === 'revoked' };
}

// 5. duet-crypto (~32-LOC Node HMAC + PBKDF2 + strict constant-time compare)
export function baselineSignToken(payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function baselineVerifyToken(token: string, secret: string, nowMs = Date.now()): boolean {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig || !Number.isFinite(nowMs)) return false;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  if (!baselineSafeEqual(sig, expected)) return false;
  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return Number.isFinite(parsed.exp) && parsed.exp > nowMs;
}

export function baselineHashPasscode(pw: string, iters = 120_000): string {
  if (!Number.isInteger(iters) || iters < 10_000) throw new RangeError('weak iterations');
  return pbkdf2Sync(pw, randomBytes(16), iters, 32, 'sha256').toString('base64url');
}

export function baselineConstantEqualBytes(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return baselineSafeEqual(a, b);
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  return a.length === b.length && timingSafeEqual(a, b);
}

// 6. duet-push (~32-LOC URL scheme check + strict local command allowlist)
export function baselineSafeHttpUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s || !URL.canParse(s)) return '';
  const u = new URL(s);
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
}

export function baselineAllowNodeCmd(cmd: string): boolean {
  const c = String(cmd || '').trim();
  if (!c || /[;&|`<>]/.test(c)) return false;
  if (/\b(\.ssh|\/etc\/shadow|\/etc\/passwd|--no-index|exec\b)/i.test(c)) return false;
  if (/^node\s+(?!-v$|--version$|--check\b)/i.test(c)) return false;
  return /^(ls|pwd|echo|git\s+(status|log|diff)|npm\s+test)\b/i.test(c);
}

// 7. duet-routines (~34-LOC naive prompt interpolator baseline for live Gemini A/B)
export function baselineBuildRoutinePrompt(ev: {
  provider?: string;
  workflowName?: string;
  failureSummary?: string;
  failureLog?: string;
}): string {
  return [
    'You are debugging a CI failure in an isolated git worktree. Summarize the technical error briefly.',
    `Provider: ${ev.provider || 'github'} | Workflow: ${ev.workflowName || 'ci'}`,
    `Summary: ${ev.failureSummary || ''}`,
    `Log: ${ev.failureLog || ''}`,
  ].join('\n');
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
