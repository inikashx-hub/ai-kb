/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 20 (Leaf Data Structures & Graph Search Utilities) ablation.
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

import { createHash } from 'node:crypto';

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
  moduleUniqueWin: boolean;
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
  aerosketch: 30,
  cavSkiplist: 32,
  permartContree: 28,
  persistentThunk: 30,
  qbat: 26,
  tigerGraph: 30,
  transientSeq: 26,
  hierarchy: 30,
  hipporagPpr: 32,
  misconceptionHypergraph: 32,
} as const;

// ---------------------------------------------------------------------------
// 1. aerosketch (~30-LOC exact weighted rolling summary)
// ---------------------------------------------------------------------------
export interface BaseSample {
  tsMs: number;
  latencyMs: number;
  hardness: number;
  mistakeRate: number;
  weight?: number;
}

export function baselineWeightedSummary(samples: BaseSample[]) {
  let totalW = 0;
  let latSum = 0;
  let hardSum = 0;
  let misSum = 0;
  for (const s of samples) {
    const w = Math.max(1, s.weight ?? 1);
    totalW += w;
    latSum += s.latencyMs * w;
    hardSum += s.hardness * w;
    misSum += s.mistakeRate * w;
  }
  if (totalW === 0) return { sampleCount: 0, meanLatencyMs: 0, meanHardness: 0, meanMistakeRate: 0 };
  return {
    sampleCount: totalW,
    meanLatencyMs: Math.round((latSum / totalW) * 100) / 100,
    meanHardness: Math.round((hardSum / totalW) * 10000) / 10000,
    meanMistakeRate: Math.round((misSum / totalW) * 10000) / 10000,
  };
}

// ---------------------------------------------------------------------------
// 2. cav-skiplist (~32-LOC strict canonical SHA-256 root verifier)
// ---------------------------------------------------------------------------
export function baselineCanonicalHash(val: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, sort((v as Record<string, unknown>)[k])])
      );
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(sort(val))).digest('hex');
}

export function baselineVerifyStrictProof(
  proof: { entryHash?: string; payload?: unknown; rootHash?: string } | undefined,
  expectedRootHash: string
): boolean {
  if (!proof || !proof.entryHash || !expectedRootHash) return false;
  if (!proof.rootHash || proof.rootHash !== expectedRootHash) return false;
  if (proof.payload !== undefined && baselineCanonicalHash(proof.payload) !== proof.entryHash) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 3. permart-contree (~28-LOC immutable Map snapshot history)
// ---------------------------------------------------------------------------
export class BaselineVersionedMap<T> {
  private history: Array<ReadonlyMap<string, T>> = [new Map()];
  apply(key: string, value: T | undefined, isDelete = false): number {
    const next = new Map(this.history[this.history.length - 1]);
    if (isDelete) next.delete(key);
    else next.set(key, value as T);
    this.history.push(next);
    return this.history.length - 1;
  }
  snapshot(epoch: number): { ok: boolean; map: ReadonlyMap<string, T> | null } {
    if (epoch < 0 || epoch >= this.history.length) return { ok: false, map: null };
    return { ok: true, map: this.history[epoch] };
  }
}

// ---------------------------------------------------------------------------
// 4. persistent-thunk (~30-LOC canonical-key in-flight dedup memo pool)
// ---------------------------------------------------------------------------
export function createBaselineThunkPool<T>(onCharge?: (k: string) => void) {
  const cache = new Map<string, T>();
  const inflight = new Map<string, Promise<T>>();
  let credits = 0;
  return {
    key: (obj: unknown) => baselineCanonicalHash(obj),
    async resolve(key: string, fn: () => Promise<T>): Promise<{ hit: boolean; value: T }> {
      if (cache.has(key)) return { hit: true, value: cache.get(key) as T };
      if (inflight.has(key)) return { hit: true, value: await (inflight.get(key) as Promise<T>) };
      const p = fn();
      inflight.set(key, p);
      try {
        const val = await p;
        cache.set(key, val);
        if (onCharge) onCharge(key);
        credits += 1;
        return { hit: false, value: val };
      } finally {
        inflight.delete(key);
      }
    },
    getCredits: () => credits,
  };
}

// ---------------------------------------------------------------------------
// 5. qbat (~26-LOC simple variance budget heuristic)
// ---------------------------------------------------------------------------
export function baselineSelectTopKChunks<T>(chunks: T[], maxChunks: number): T[] {
  return chunks.slice(0, Math.max(1, maxChunks));
}

export function baselineFixedBudget(distances: number[], minB = 2, maxB = 12): number {
  if (distances.length < 2) return Math.round((minB + maxB) / 2);
  const spread = Math.max(...distances) - Math.min(...distances);
  return spread < 0.2 ? maxB : spread > 0.7 ? minB : Math.round((minB + maxB) / 2);
}

// ---------------------------------------------------------------------------
// 6. tiger-graph (~30-LOC inclusive interval & chronological comparison cue)
// ---------------------------------------------------------------------------
export function baselineOverlapsWindowInclusive(
  validFromMs: number,
  validToMs: number | null,
  startMs: number,
  endMs: number | null
): boolean {
  if (endMs !== null && validFromMs > endMs) return false;
  if (validToMs !== null && validToMs < startMs) return false;
  return true;
}

export function baselineDetectChronologicalCompare(query: string): { baseline: string; target: string } | null {
  const q = query.toLowerCase();
  const hasLastMonth = /\blast\s+month\b/.test(q);
  const hasThisWeek = /\bthis\s+week\b/.test(q);
  if (hasLastMonth && hasThisWeek) return { baseline: 'last month', target: 'this week' };
  return null;
}

// ---------------------------------------------------------------------------
// 7. transient-seq (~26-LOC Array copy-on-write + safe splice helper)
// ---------------------------------------------------------------------------
export function baselineSafeSplice<T>(arr: T[], start: number, deleteCount?: number, ...items: T[]): T[] {
  const copy = arr.slice();
  if (deleteCount === undefined) copy.splice(start);
  else copy.splice(start, deleteCount, ...items);
  return copy;
}

export function baselineFreezeSnapshot<T>(items: T[]): readonly T[] {
  return Object.freeze(items.map((x) => (x && typeof x === 'object' ? { ...x } : x)));
}

// ---------------------------------------------------------------------------
// 8. hierarchy (~30-LOC Hinglish-aware granularity classifier)
// ---------------------------------------------------------------------------
export function baselineClassifyGranularity(query: string): 'L1' | 'L2' | 'L3' {
  const q = query.toLowerCase();
  if (/(overview|roadmap|syllabus)\s+nahi\b/.test(q) || /\b(formula|trick|q\s*#?\s*\d+|shortcut)\b/.test(q)) {
    return 'L3';
  }
  if (/\b(compare|difference\s+between|examiner\s+patterns?|digest)\b/.test(q)) return 'L2';
  return 'L1';
}

// ---------------------------------------------------------------------------
// 9. hipporag-ppr (~32-LOC word-boundary direct keyword matcher)
// ---------------------------------------------------------------------------
export function baselineWordBoundaryMatch(text: string, terms: string[]): string[] {
  const hay = text.toLowerCase();
  return terms.filter((t) => {
    const clean = t.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return clean.length >= 2 && new RegExp(`\\b${clean}\\b`, 'i').test(hay);
  });
}

export function baselineKeywordRankTopics(
  topics: Array<{ topic_key: string; title: string; keywords: string[] }>,
  query: string,
  topK: number
): string[] {
  const q = query.toLowerCase();
  return topics
    .map((t) => {
      const kws = [...t.keywords, ...t.title.toLowerCase().split(/\W+/)].filter((w) => w.length >= 3);
      const hits = kws.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q)).length;
      return { key: t.topic_key, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, topK)
    .map((x) => x.key);
}

// ---------------------------------------------------------------------------
// 10. misconception-hypergraph (~32-LOC boundary-safe tracker & error normalizer)
// ---------------------------------------------------------------------------
export function baselineParseTrackTags(md: string): string[] {
  const cleaned = md.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
  return [...cleaned.matchAll(/\[(?:TRACK|MISTAKE|TRAP)\s*\|([^\]]+)\]/gi)]
    .map((m) => m[1].trim())
    .filter((body) => !/<[^>]+>/.test(body));
}

export function baselineNormalizeErrorCategory(raw: string): string {
  const s = raw.toLowerCase();
  if (/\b(concept|gap|forgot|theory|logic|confus)\w*/.test(s)) return 'Conceptual';
  if (/\b(calc|silly|careless|arith|sign|formula)\w*/.test(s)) return 'Calculation';
  if (/\b(read|misread|not|except|stem)\b/.test(s)) return 'Reading';
  if (/\b(time|speed|rush|timeout|slow)\w*/.test(s)) return 'Time';
  if (/\b(trap|distractor|close)\w*/.test(s)) return 'Trap';
  return raw.trim() || 'Unknown';
}

// ---------------------------------------------------------------------------
// Deterministic scorers & payload byte measurement
// ---------------------------------------------------------------------------
export function scoreRequiredSubstrings(text: string, required: string[], forbidden: string[] = []): number {
  if (required.length === 0) return 1;
  const hay = String(text || '').toLowerCase();
  for (const f of forbidden) {
    if (hay.includes(f.toLowerCase())) return 0;
  }
  let hits = 0;
  for (const r of required) {
    if (hay.includes(r.toLowerCase())) hits += 1;
  }
  return hits / required.length;
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}
