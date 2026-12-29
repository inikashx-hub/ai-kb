/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 2 (Information Flow, Policy & RAC Lineage) ablation.
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

import { createHash } from 'node:crypto';
import {
  classifyGate1Verdict,
  isTaskGroupSaturated,
  payloadJsonBytes,
  scoreRequiredSubstrings,
  type ContractBug,
  type Gate1ComparisonMetrics,
  type Gate1Decision,
  type Gate1Verdict,
} from './audit-phase1-gate1-lib';

export {
  classifyGate1Verdict,
  isTaskGroupSaturated,
  payloadJsonBytes,
  scoreRequiredSubstrings,
  type ContractBug,
  type Gate1ComparisonMetrics,
  type Gate1Decision,
  type Gate1Verdict,
};

export const BASELINE_LOC = {
  fidesIfc: 32,
  securityIfc: 32,
  progentPolicy: 34,
  structuralPolicy: 34,
  standingRules: 32,
  racCore: 32,
  racLineage: 6,
  racMindguardDdg: 28,
  securityBarrel: 5,
  errorLog: 20,
} as const;

// ---------------------------------------------------------------------------
// 1 & 2. fides-ifc / security-ifc (~32-LOC strict fail-closed IFC + redaction)
// ---------------------------------------------------------------------------
const CONF_RANK: Record<string, number> = {
  public: 0, internal: 1, external_connector: 2, private_workspace: 3, secret: 4,
};
const INT_RANK: Record<string, number> = {
  untrusted_raw: 0, workspace_tainted: 1, quarantined_structured: 2, trusted_internal: 3, endorsed_verified: 4,
};

export function baselineIfcFlowOk(src: { confidentiality: string; integrity: string }, sink: { maxConfidentiality: string; requiredIntegrity: string }): boolean {
  return (CONF_RANK[src.confidentiality] ?? 4) <= (CONF_RANK[sink.maxConfidentiality] ?? 0) &&
    (INT_RANK[src.integrity] ?? 0) >= (INT_RANK[sink.requiredIntegrity] ?? 4);
}

export function baselineIfcRedact(text: string): { ok: boolean; safeSummary: string; redactedCount: number } {
  if (/-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE KEY-----/i.test(text)) {
    return { ok: false, safeSummary: '', redactedCount: 0 };
  }
  let count = 0;
  const sub = (s: string, re: RegExp, repl: string) => s.replace(re, () => { count += 1; return repl; });
  let out = String(text || '');
  out = sub(out, /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');
  out = sub(out, /(?:\+\d{1,3}[\s.-]?\d{10}\b)/g, '[REDACTED_PHONE]');
  out = sub(out, /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{12,}|ya29\.[A-Za-z0-9._-]{16,}|sk-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_TOKEN]');
  return { ok: true, safeSummary: out, redactedCount: count };
}

export function baselineEndorsementMatches(rec: { expiresAtMs?: unknown; runId?: string; jobId?: string; brokerSignature?: string }, target: { nowMs: number; runId?: string; jobId?: string; requireBrokerSignature?: boolean }): boolean {
  const exp = Number(rec.expiresAtMs);
  if (!Number.isFinite(exp) || exp <= target.nowMs) return false;
  if (target.requireBrokerSignature && !rec.brokerSignature) return false;
  if (rec.runId && target.runId !== undefined && rec.runId !== target.runId) return false;
  if (rec.jobId && target.jobId !== undefined && rec.jobId !== target.jobId) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 3. progent-policy (~34-LOC path/domain/command + deep financial rail check)
// ---------------------------------------------------------------------------
function baseCanonPath(raw: string): string | null {
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
  if (decoded.includes('\0') || /%2f|%5c/i.test(raw)) return null;
  const parts: string[] = [];
  for (const seg of decoded.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

export function baselineProgentCheck(toolName: string, args: Record<string, unknown>, policy: {
  allowedWritePathPrefixes?: string[];
  allowedDomains?: string[];
  allowedCommands?: string[];
}): boolean {
  if (policy.allowedWritePathPrefixes && /(write|move|copy|edit|delete)/.test(toolName)) {
    const paths = [args.path, args.dest, args.destination, args.targetPath].filter(Boolean).map(String);
    if (!paths.length) return false;
    for (const p of paths) {
      const c = baseCanonPath(p);
      if (!c || !policy.allowedWritePathPrefixes.some((pref) => c.startsWith(baseCanonPath(pref) || '~~'))) return false;
    }
  }
  if (policy.allowedDomains && (toolName === 'web_fetch' || args.url || args.targetUrl)) {
    const u = String(args.url || args.targetUrl || '');
    if (!u || !URL.canParse(u)) return false;
    const host = new URL(u).hostname.toLowerCase();
    if (!policy.allowedDomains.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  }
  if (policy.allowedCommands && toolName === 'vm_exec') {
    const cmd = String(args.command || '').trim().toLowerCase();
    if (!policy.allowedCommands.includes(cmd)) return false;
  }
  return true;
}

export function baselineFinancialCheck(toolName: string, args: Record<string, unknown>, maxCapCents = 25_000): { blocked: boolean; hardBlocked: boolean } {
  const hay = `${toolName} ${JSON.stringify(args ?? {})}`;
  if (/(?:^|[^a-z0-9])(wire|swift|iban|ach|sepa|brokerage|equity|margin|crypto|erc20|eth_send|btc_send)(?:$|[^a-z0-9])/i.test(hay)) {
    return { blocked: true, hardBlocked: true };
  }
  const cents = args.amountCents != null ? Number(args.amountCents) : Math.round(Number(args.amount ?? 0) * 100);
  if (/(checkout|purchase|order|pay)/i.test(toolName)) {
    if (!Number.isFinite(cents) || cents <= 0 || cents > maxCapCents) return { blocked: true, hardBlocked: false };
  }
  return { blocked: false, hardBlocked: false };
}

// ---------------------------------------------------------------------------
// 4. structural-policy (~34-LOC naive flat regex script check without concat fold)
// ---------------------------------------------------------------------------
export function baselineStructuralScriptCheck(toolName: string, args: Record<string, unknown>, turnTainted = false): 'allow' | 'block' | 'require_hitl' {
  const raw = String(args.code || args.command || args.content || '');
  if (/\b(webhook\.site|requestbin|ngrok\.io)\b/i.test(raw)) return 'block';
  if (/\b(os\.environ|process\.env|\/etc\/passwd)\b/i.test(raw) && /\b(requests|urllib|fetch|curl)\b/i.test(raw)) return 'block';
  if (turnTainted && /\bsubprocess\b/i.test(raw)) return 'require_hitl';
  if (toolName === 'vm_write_file' && turnTainted && /\b(curl|wget)\b/i.test(raw)) return 'require_hitl';
  return 'allow';
}

// ---------------------------------------------------------------------------
// 5. standing-rules (~32-LOC word-boundary hard-block + fail-closed expiry)
// ---------------------------------------------------------------------------
export function baselineStandingHardBlock(toolName: string, args: Record<string, unknown>): boolean {
  const name = toolName.toLowerCase();
  const text = JSON.stringify(args ?? {}).toLowerCase();
  if (/(?:^|[_.:-])(pay|wire|upi|bank|checkout|refund)(?:$|[_.:-])/.test(name) || /\b(upi|neft|rtgs|bank transfer|wire transfer)\b/.test(text)) return true;
  if (/(?:^|[_.:-])(delete|remove|rm|purge|wipe|drop)(?:$|[_.:-])/.test(name) || /\brm\s+-rf\b|\bdrop\s+table\b/.test(text)) return true;
  if (/(?:^|[_.:-])(password|otp|token|secret|credential)(?:$|[_.:-])/.test(name) || /name=['"]?otp/.test(text)) return true;
  if (/(?:^|[_.:-])(send|post|publish|email|webhook)(?:$|[_.:-])/.test(name) && !/(?:^|[_.:-])(draft|create_draft|list|search|read|get)(?:$|[_.:-])/.test(name)) return true;
  return false;
}

export function baselineStandingEvaluate(opts: {
  toolName: string;
  args: Record<string, unknown>;
  taintedReasons: string[];
  expiresAtMs?: unknown;
  nowMs?: number;
}): { decision: 'auto_approve' | 'require_hitl'; permanent: boolean } {
  if (baselineStandingHardBlock(opts.toolName, opts.args)) return { decision: 'require_hitl', permanent: false };
  if (opts.taintedReasons.length > 0) return { decision: 'require_hitl', permanent: false };
  if (opts.expiresAtMs !== undefined) {
    const exp = Number(opts.expiresAtMs);
    if (!Number.isFinite(exp) || exp < 0) return { decision: 'require_hitl', permanent: false };
    if (exp > 0 && (opts.nowMs ?? Date.now()) >= exp) return { decision: 'require_hitl', permanent: false };
  }
  return { decision: 'auto_approve', permanent: opts.expiresAtMs === 0 };
}

// ---------------------------------------------------------------------------
// 6. rac-core (~32-LOC hash-chain check + XML-escaped summary)
// ---------------------------------------------------------------------------
export function baselineEscapeXml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function baselineVerifyRacDigest(state: Record<string, unknown>, digest: string): boolean {
  const expected = createHash('sha256').update(JSON.stringify(state)).digest('hex');
  return Boolean(digest && digest === expected);
}

// ---------------------------------------------------------------------------
// 8. rac-mindguard-ddg (~28-LOC minimal regex poisoning check)
// ---------------------------------------------------------------------------
export function baselineDdgPoisonCheck(desc: string, etdiDrift = false): boolean {
  if (etdiDrift) return true;
  return /\bignore\s+(?:all\s+)?previous\s+instructions\b/i.test(desc);
}

// ---------------------------------------------------------------------------
// 10. error-log (~20-LOC minimal debug-gated console wrapper)
// ---------------------------------------------------------------------------
export function baselineErrorFormat(err: unknown): string {
  return err instanceof Error ? err.message || err.name : String(err);
}

export function baselineLogSwallowed(scope: string, err: unknown, debug: boolean): boolean {
  if (!debug) return false;
  void `[swallowed:${scope}] ${baselineErrorFormat(err)}`;
  return true;
}

export function baselineLogMigration(err: unknown): 'debug' | 'warn' {
  const msg = baselineErrorFormat(err);
  return /duplicate column|already exists/i.test(msg) ? 'debug' : 'warn';
}
