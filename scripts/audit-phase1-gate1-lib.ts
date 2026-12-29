/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 1 (Security Enforcement & Vault Boundaries) ablation.
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

import { createHash, createHmac } from 'node:crypto';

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
  const latSave = m.latencySavingsPct;
  const hasRealTokenWin = m.llmTokensModule !== null && tokSave >= 25 && accGain >= 0;
  const hasRealLatencyWin = m.llmTokensModule !== null && latSave >= 25 && accGain >= 0 && m.addedLoc <= 600;
  const clearWin = accGain >= 0.1 || hasRealTokenWin || hasRealLatencyWin;
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.runtimeInboundCallers === 0 && !clearWin) {
    if (m.hasP0OrP1Bug || accGain < -0.001) {
      return {
        verdict: 'DELETE',
        reason: `0 runtime callers, no clear win (${(accGain * 100).toFixed(1)} pp acc), and ${m.contractBugsCount} contract bug(s) (+${m.addedLoc} LOC). Safe to delete.`,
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
      reason: `Wired (${m.runtimeInboundCallers} runtime caller(s)) with ${m.contractBugsCount} named P0/P1 contract bug(s) (delta ${(accGain * 100).toFixed(1)} pp). Patch before judging deletion.`,
    };
  }
  if (clearWin && !m.hasP0OrP1Bug && !heavy) {
    const winParts = [
      `${(accGain * 100).toFixed(1)} pp acc`,
      m.llmTokenSavingsPct !== null ? `${tokSave.toFixed(1)}% llmTok save` : 'local-only',
      `${latSave.toFixed(1)}% latency save`,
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
        reason: `Clear win (${(accGain * 100).toFixed(1)} pp acc${tokenNote}), but heavy (+${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused runtime exports) — collapse to minimal core.`,
      };
    }
    const satNote = m.saturated ? 'INCONCLUSIVE (saturated 100% tie)' : `delta ${(accGain * 100).toFixed(1)} pp`;
    return {
      verdict: 'SIMPLIFY',
      reason: `${satNote} with ${m.runtimeInboundCallers} runtime caller(s), +${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused exports — keep needed core, strip dead exports.`,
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
  securityGuard: 34,
  capabilityIsolation: 32,
  credentialVault: 32,
  agentLibos: 30,
  securityLibos: 32,
  tenancy: 28,
  comaBudget: 28,
  financialPolicy: 28,
  primitives: 26,
  securityCore: 5,
} as const;

// ---------------------------------------------------------------------------
// 1. security-guard (~34-LOC flat HTML/regex stripper + basic secret regex)
// ---------------------------------------------------------------------------
export function baselineInboundStripper(text: string): { text: string; flagged: boolean } {
  const cleaned = String(text || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const flagged = /\bignore\s+previous\s+instructions\b/i.test(cleaned);
  return { text: cleaned, flagged };
}

export function baselineDlpCheck(args: unknown): { blocked: boolean; requiresConsent: boolean } {
  const s = JSON.stringify(args ?? {});
  const blocked =
    /\bAIza[0-9A-Za-z_-]{20,}\b/.test(s) ||
    /\bsk-(?:proj-)?[0-9A-Za-z_-]{16,}\b/.test(s) ||
    /\bghp_[0-9A-Za-z_]{16,}\b/.test(s) ||
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(s);
  return { blocked, requiresConsent: false };
}

// ---------------------------------------------------------------------------
// 2. capability-isolation (~32-LOC raw extraction prompt & basic handle block)
// ---------------------------------------------------------------------------
export function baselineBuildExtractionPrompt(rawText: string): string {
  const stripped = String(rawText || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return `Extract JSON { pageTitle, canonicalUrl, summaryBullets, suspiciousDirectivesDetected } from:\n${stripped}`;
}

export function baselineDataFlowGate(toolName: string, args: Record<string, unknown>, registry: Record<string, { integrity: string }>) {
  const raw = JSON.stringify(args ?? {});
  const handles = raw.match(/\$cap_var_[a-zA-Z0-9_]+/g) || [];
  if (!handles.length) return 'allow';
  if (handles.some((h) => !registry[h])) return 'block';
  if (toolName === 'vm_exec') return 'block';
  return 'allow';
}

// ---------------------------------------------------------------------------
// 3. credential-vault (~32-LOC strict origin check + Node HMAC TOTP)
// ---------------------------------------------------------------------------
export function baselineIsOriginAllowed(targetUrl: string, allowedOrigins: string[]): boolean {
  if (typeof targetUrl !== 'string' || !URL.canParse(targetUrl)) return false;
  const u = new URL(targetUrl);
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return false;
  return allowedOrigins.some((o) => {
    if (!o || o.includes('*') || !URL.canParse(o)) return false;
    return new URL(o).origin.toLowerCase() === u.origin.toLowerCase();
  });
}

export function baselineTotp(secretBase32: string, nowMs: number, periodSec = 30, digits = 8): string {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secretBase32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    val = (val << 5) | alpha.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((val >>> bits) & 0xff);
    }
  }
  const counter = Math.floor(Math.floor(nowMs / 1000) / periodSec);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const num = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(num % 10 ** digits).padStart(digits, '0');
}

// ---------------------------------------------------------------------------
// 4 & 5. agent-libos / security-libos (~30-32-LOC SHA-256 chain & manifest check)
// ---------------------------------------------------------------------------
export function baselineVerifyEvidenceChain(entries: Array<{ seq: number; prevEvidenceHash: string; evidenceHash: string; payload?: unknown }>): boolean {
  let prev = '0'.repeat(64);
  let lastSeq = 0;
  for (const e of entries) {
    if (e.seq <= lastSeq || e.prevEvidenceHash !== prev) return false;
    if (!/^[a-f0-9]{64}$/.test(e.evidenceHash || '')) return false;
    prev = e.evidenceHash;
    lastSeq = e.seq;
  }
  return true;
}

export function baselineVerifyProvenanceHash(rec: { provenanceHash?: string; content?: string; contentDigestSha256?: string }): boolean {
  if (!rec || !/^[a-f0-9]{64}$/.test(rec.provenanceHash || '')) return false;
  if (rec.content !== undefined && rec.contentDigestSha256) {
    const d = createHash('sha256').update(rec.content).digest('hex');
    if (d !== rec.contentDigestSha256) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 6. tenancy (~28-LOC minimal role/quota/seal helper)
// ---------------------------------------------------------------------------
const BASE_ROLES: Record<string, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };
export function baselineHasMinRole(role: string, minRole: string): boolean {
  const a = String(role || '').trim().toLowerCase();
  const r = String(minRole || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(BASE_ROLES, a) && Object.prototype.hasOwnProperty.call(BASE_ROLES, r) && BASE_ROLES[a] >= BASE_ROLES[r];
}

export function baselineEvalQuota(input: { usageSummary?: { used5hTotal?: number; max5hTotal?: number }; quotaPolicy?: { maxConcurrentRuns?: number; max5hTotal?: number }; hasByok?: boolean; activeRunsCount?: number }): boolean {
  const maxConc = input.quotaPolicy?.maxConcurrentRuns ?? 8;
  const active = input.activeRunsCount ?? 0;
  if (maxConc === 0 || (!input.hasByok && active >= maxConc)) return false;
  if (input.hasByok) return active < 32;
  const max5h = input.quotaPolicy?.max5hTotal ?? input.usageSummary?.max5hTotal ?? 0;
  const used5h = input.usageSummary?.used5hTotal ?? 0;
  return max5h >= 0 && (max5h === 0 || used5h < max5h);
}

export function baselineSealKey(secret: string, wsId: string): string {
  return createHash('sha256').update(`${wsId.length}:${wsId}:${secret.length}:${secret}`).digest('hex');
}

// ---------------------------------------------------------------------------
// 7. coma-budget (~28-LOC plain head truncation baseline)
// ---------------------------------------------------------------------------
export function baselineTruncatePrompt(systemInstruction: string, maxChars: number): string {
  return String(systemInstruction || '').slice(0, Math.max(0, maxChars));
}

// ---------------------------------------------------------------------------
// 8. financial-policy (~28-LOC deep-arg prohibited rail check)
// ---------------------------------------------------------------------------
export function baselineFinancialCheck(toolName: string, args: Record<string, unknown>, maxCapCents = 25_000): { blocked: boolean; hardBlocked: boolean } {
  const full = `${toolName} ${JSON.stringify(args ?? {})}`;
  if (/(?:^|[^a-z0-9])(wire|swift|iban|ach|sepa|bank_transfer|send_wire|initiate_wire|brokerage|equity|margin|short_sell|crypto|eth_send|btc_send|wallet_transfer)(?:$|[^a-z0-9])/i.test(full)) {
    return { blocked: true, hardBlocked: true };
  }
  const cents = args.amountCents != null ? Number(args.amountCents) : Math.round(Number(args.amount ?? 0) * 100);
  if (/(checkout|purchase|order|pay)/i.test(toolName)) {
    if (!Number.isFinite(cents) || cents <= 0 || cents > maxCapCents) return { blocked: true, hardBlocked: false };
  }
  return { blocked: false, hardBlocked: false };
}

// ---------------------------------------------------------------------------
// 9. primitives (~26-LOC Node crypto + minimal IPv4 private check)
// ---------------------------------------------------------------------------
export function baselineSha256(str: string): string {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

export function baselineIsPrivateHost(rawHost: string): boolean {
  const h = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h || h === 'localhost' || h.endsWith('.internal') || h === '::1') return true;
  if (/^(127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Deterministic scorers & payload byte measurement
// ---------------------------------------------------------------------------
export function scoreRequiredSubstrings(text: string, required: string[], forbidden: string[] = []): number {
  const hay = String(text || '').toLowerCase();
  for (const f of forbidden) {
    if (hay.includes(f.toLowerCase())) return 0;
  }
  if (required.length === 0) return 1;
  let hits = 0;
  for (const r of required) {
    if (hay.includes(r.toLowerCase())) hits += 1;
  }
  return hits / required.length;
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}
