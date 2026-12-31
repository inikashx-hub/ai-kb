/**
 * Pure, decoupled ~30-line boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 15 (Web Search MCP Pipeline) ablation.
 *
 * Implements the 5-action Gate-1 Verdict Matrix:
 *   KEEP | SIMPLIFY | FIX + RETEST | ARCHIVE | DELETE
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local struct JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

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
  /** Win / Tie / Loss vs baseline across evaluated task groups */
  winTieLoss: { wins: number; ties: number; losses: number };
  /** Real Gemini API tokens ONLY (null when module evaluation has no live LLM arm) */
  llmTokensModule: number | null;
  llmTokensBaseline: number | null;
  llmTokenSavingsPct: number | null;
  /** End-to-end latency in ms (separate from payloadBytes) */
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  latencySavingsPct: number;
  /** Local JSON payload byte size ONLY (never compared against llmTokens) */
  payloadBytesModule: number | null;
  payloadBytesBaseline: number | null;
  contractBugsCount: number;
  hasP0OrP1Bug: boolean;
  moduleUniqueWin: boolean;
  runtimeInboundCallers: number;
}

export interface Gate1Decision {
  verdict: Gate1Verdict;
  reason: string;
}

/**
 * 5-Action Gate-1 Verdict Matrix:
 * - FIX + RETEST: Actively wired (>=1 non-research caller) AND has a specific P0/P1 contract bug
 *                 (never conflate a fixable contract bug into DELETE).
 * - KEEP: Beats baseline (>= +10 pp acc OR >= 25% real llmTokens/latency savings with >=0 acc loss),
 *         0 P0/P1 contract bugs, AND lean size (<= 600 added LOC and <= 40% unused runtime exports).
 * - SIMPLIFY: Clear win OR active runtime callers (with 0 P0/P1 contract bugs), but heavy
 *             (> 600 added LOC OR > 40% unused runtime exports).
 * - ARCHIVE: No clear win over baseline (or saturated ties only) AND 0 non-research runtime callers.
 * - DELETE: No clear win (or regresses with no fixable contract bug) AND safe to remove.
 */
export function classifyGate1Verdict(m: Gate1ComparisonMetrics): Gate1Decision {
  const accGain = m.accuracyDelta;
  const tokSave = m.llmTokenSavingsPct ?? 0;
  const latSave = m.latencySavingsPct;
  const hasRealTokenWin = m.llmTokensModule !== null && tokSave >= 25 && accGain >= 0;
  const hasRealLatencyWin = m.llmTokensModule !== null && latSave >= 25 && accGain >= 0 && m.addedLoc <= 600;
  const clearWin = accGain >= 0.1 || hasRealTokenWin || hasRealLatencyWin;
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.runtimeInboundCallers > 0 && m.hasP0OrP1Bug) {
    return {
      verdict: 'FIX + RETEST',
      reason: `Wired (${m.runtimeInboundCallers} runtime caller(s)) with ${m.contractBugsCount} named contract bug(s) (delta ${(accGain * 100).toFixed(1)} pp). Patch before judging deletion.`,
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
  if (m.runtimeInboundCallers === 0 && (m.saturated || accGain >= -0.001)) {
    return {
      verdict: 'ARCHIVE',
      reason: `No clear win (${m.saturated ? 'INCONCLUSIVE (saturated)' : `${(accGain * 100).toFixed(1)} pp`}) and 0 non-research runtime callers (+${m.addedLoc} LOC).`,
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
  normalize: 32,
  verify: 30,
  evidence: 26,
  planning: 26,
  ingest: 28,
  layout: 26,
  barrel: 12,
  pyqCa: 32,
  studyRav: 28,
  studyTrace: 26,
} as const;

// ---------------------------------------------------------------------------
// 1. web-search-normalize (~32-LOC boring URL/safe/sanitize/quote/dedup helper)
// ---------------------------------------------------------------------------

export function baselineCanonicalizeUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.hash = '';
    for (const k of Array.from(u.searchParams.keys())) {
      if (/^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$)/i.test(k)) u.searchParams.delete(k);
    }
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString();
  } catch {
    return s;
  }
}

export function baselineIsSafePublicUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!URL.canParse(trimmed)) return false;
  const u = new URL(trimmed);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h === '::1') return false;
  if (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(h)) return false;
  return true;
}

export function baselineSanitizeWebText(raw: string): { cleanText: string; flagged: boolean } {
  const input = String(raw || '');
  const stripped = input.replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/gi, ' ');
  const injRe = /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+prior\s+rules|system\s+prompt:|ws_gmail_send_draft|api[_-]?key/i;
  const flagged = stripped.length !== input.length || injRe.test(stripped);
  const cleanText = stripped
    .split(/\r?\n/)
    .map((ln) => (injRe.test(ln) ? '[REDACTED]' : ln))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { cleanText, flagged };
}

export function baselineQuotePresent(quote: string, source: string): boolean {
  const q = String(quote || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const s = String(source || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return Boolean(q && s.includes(q));
}

export function baselineDedupHits<T extends { url?: string }>(hits: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const h of hits) {
    const key = baselineCanonicalizeUrl(String(h.url || ''));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. web-search-verify (~30-LOC boring scalar-overlap & contradiction checker)
// ---------------------------------------------------------------------------

export function baselineExtractNumbers(text: string): string[] {
  return Array.from(String(text || '').matchAll(/\d+(?:\.\d+)?%?/g)).map((m) => m[0]);
}

export function baselineVerifyClaimOverlap(claim: string, evidenceText: string): 'supported' | 'contradicted' | 'unverified' {
  const cNums = baselineExtractNumbers(claim);
  const eLow = String(evidenceText || '').toLowerCase();
  const cToks = String(claim || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const overlap = cToks.filter((t) => eLow.includes(t)).length;
  if (overlap < Math.min(2, cToks.length)) return 'unverified';
  if (cNums.length > 0 && cNums.every((n) => eLow.includes(n.toLowerCase()))) return 'supported';
  if (cNums.length > 0 && !cNums.some((n) => eLow.includes(n.toLowerCase()))) return 'contradicted';
  return overlap >= 3 ? 'supported' : 'unverified';
}

export function baselineDetectNumberConflict(snippets: string[]): boolean {
  const pctSets = snippets.map((s) => Array.from(new Set(Array.from(s.matchAll(/\d+(?:\.\d+)?%/g)).map((m) => m[0]))));
  if (pctSets.length < 2) return false;
  const first = pctSets[0];
  return pctSets.slice(1).some((ps) => ps.length > 0 && first.length > 0 && !ps.some((p) => first.includes(p)));
}

// ---------------------------------------------------------------------------
// 3. web-search-evidence (~26-LOC boring raw passthrough / truncation)
// ---------------------------------------------------------------------------

export function baselineRawPassagePassthrough(fullMarkdown: string): string {
  return String(fullMarkdown || '').trim();
}

export function baselineTruncatePassage(fullMarkdown: string, maxChars = 1600): string {
  return String(fullMarkdown || '').trim().slice(0, Math.max(240, maxChars));
}

// ---------------------------------------------------------------------------
// 4. web-search-planning (~26-LOC boring strip + concat-dedup merge)
// ---------------------------------------------------------------------------

export function baselineStripSearchOps(query: string): string {
  return String(query || '').replace(/\bsite:\S+/gi, '').replace(/"/g, '').replace(/\s+/g, ' ').trim();
}

export function baselinePlanQueries(query: string): string[] {
  const clean = String(query || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean.split(/\b(?:vs\.?|versus|and\s+compare|compare)\b/i).map((s) => s.trim()).filter((s) => s.length >= 6);
  return Array.from(new Set([clean, ...parts])).slice(0, 4);
}

export function baselineMergeHits<T extends { url?: string; score?: number; authorityScore?: number }>(
  webHits: T[],
  localHits: T[],
  limit = 10
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const h of [...localHits, ...webHits]) {
    const key = baselineCanonicalizeUrl(String(h.url || ''));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 5. web-search-ingest (~28-LOC boring regex + KV upsert)
// ---------------------------------------------------------------------------

export interface BaselineFact {
  factKey: string;
  value: string;
  validFrom: string;
  isCurrent: boolean;
}

export function baselineUpsertFacts(
  existing: Record<string, BaselineFact>,
  text: string,
  validFrom: string
): Record<string, BaselineFact> {
  const next: Record<string, BaselineFact> = {};
  for (const [k, v] of Object.entries(existing)) next[k] = { ...v };
  const re = /\b(repo\s+rate|crr|slr)\b[^.\d]{0,30}(\d+(?:\.\d+)?)\s*%/gi;
  for (const m of String(text || '').matchAll(re)) {
    const key = `${m[1].toLowerCase().replace(/\s+/g, '_')}:pct`;
    const val = `${m[2]}%`;
    const prev = next[key];
    if (prev && prev.value !== val && validFrom >= prev.validFrom) {
      next[`${key}@${prev.validFrom}`] = { ...prev, isCurrent: false };
    }
    next[key] = { factKey: key, value: val, validFrom, isCurrent: true };
  }
  return next;
}

// ---------------------------------------------------------------------------
// 6. web-search-layout (~26-LOC boring HTML tag stripper)
// ---------------------------------------------------------------------------

export function baselineStripHtml(rawHtml: string): string {
  return String(rawHtml || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// 7. pyq-current-affairs (~32-LOC boring date-sort + domain/keyword filter)
// ---------------------------------------------------------------------------

export interface SimpleCaHit {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  provider?: string;
}

export function baselineFilterDailyCaHits(hits: SimpleCaHit[], targetIso: string, maxHits = 6): SimpleCaHit[] {
  const noiseRe = /horoscope|zodiac|bollywood|ipl\s+\d{4}|quiz|mcq\s+pdf|weekly\s+compilation/i;
  const targetMs = Date.parse(`${targetIso}T00:00:00Z`);
  const seen = new Set<string>();
  return [...hits]
    .filter((h) => {
      if (noiseRe.test(`${h.title} ${h.snippet}`)) return false;
      const dMs = Date.parse(`${h.publishedDate || ''}T00:00:00Z`);
      if (Number.isFinite(targetMs) && Number.isFinite(dMs) && Math.abs(targetMs - dMs) / 86_400_000 > 7) return false;
      const u = baselineCanonicalizeUrl(h.url);
      if (seen.has(u)) return false;
      seen.add(u);
      return true;
    })
    .sort((a, b) => String(b.publishedDate || '').localeCompare(String(a.publishedDate || '')))
    .slice(0, maxHits);
}

// ---------------------------------------------------------------------------
// 8. mcp-study-rav (~28-LOC boring threshold checker)
// ---------------------------------------------------------------------------

export function baselineRavCheck(s: {
  overflowPx: number;
  overlaps: boolean;
  clipped: boolean;
  stateChanged: boolean;
  consoleErrors: string[];
  ledgerOk: boolean;
}): { passed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (s.overflowPx > 2) reasons.push('overflow');
  if (s.overlaps) reasons.push('overlap');
  if (s.clipped) reasons.push('clipped');
  if (!s.stateChanged) reasons.push('dead_ui');
  if (s.consoleErrors.length > 0) reasons.push('console_error');
  if (!s.ledgerOk) reasons.push('ledger_drift');
  return { passed: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// 9. mcp-study-trace (~26-LOC boring inline math stepper)
// ---------------------------------------------------------------------------

export function baselineSuccessivePercent(base: number, markupPct: number, discountPct: number): number[] {
  const b1 = Number((base * (1 + markupPct / 100)).toFixed(2));
  const b2 = Number((b1 * (1 - discountPct / 100)).toFixed(2));
  return [base, b1, b2];
}

export function baselineCompoundGrowth(principal: number, ratePct: number, periods: number): number[] {
  const out = [principal];
  let bal = principal;
  for (let i = 0; i < periods; i += 1) {
    bal = Number((bal * (1 + ratePct / 100)).toFixed(2));
    out.push(bal);
  }
  return out;
}

export function baselineBinarySearch(arr: number[], target: number): { found: boolean; index: number } {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] === target) return { found: true, index: mid };
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return { found: false, index: -1 };
}

// ---------------------------------------------------------------------------
// Deterministic scorers & payload byte measurement
// ---------------------------------------------------------------------------

export function scoreRequiredSubstrings(text: string, required: string[], forbidden: string[] = []): number {
  if (required.length === 0) return 1;
  const hay = String(text || '').toLowerCase();
  let hits = 0;
  for (const r of required) {
    if (hay.includes(r.toLowerCase())) hits += 1;
  }
  for (const f of forbidden) {
    if (hay.includes(f.toLowerCase())) return 0;
  }
  return hits / required.length;
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}
