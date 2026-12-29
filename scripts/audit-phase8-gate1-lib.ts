/**
 * Phase 8 Gate-1 Baseline Helpers & Fair ~30-Line Boring Baselines
 * Modules (10):
 *   loop-compaction, dtoc-placeholders, agentic-plan-cache,
 *   speculative-tool-cache, contextpilot, focus-compression,
 *   observation-masking, iptc, recap-context-graph, sleep-time-compute
 */

import crypto from 'node:crypto';

export interface ContractBug {
  id: string;
  severity: 'P0' | 'P1' | 'P2' | 'P3';
  symbol: string;
  location: string;
  summary: string;
  evidence: string;
}

export const BASELINE_LOC = {
  loopCompaction: 45,
  dtocPlaceholders: 45,
  agenticPlanCache: 50,
  speculativeToolCache: 40,
  contextpilot: 40,
  focusCompression: 40,
  observationMasking: 30,
  iptc: 45,
  recapContextGraph: 45,
  sleepTimeCompute: 45,
};

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}

export function isTaskGroupSaturated(modScore: number, baseScore: number): boolean {
  return modScore >= 0.999 && baseScore >= 0.999;
}

/** Fair boring baseline: raw full tool-loop conversation passed unmasked to Gemini. */
export function baselineRawToolConversation(turns: unknown[]): string {
  return JSON.stringify(turns, null, 2);
}

/** Fair boring baseline: safe loop turn slicer never starting on a functionResponse. */
export function baselineSliceSafeTurns<T extends { role?: string; parts?: Array<Record<string, unknown>> }>(
  turns: T[],
  maxTurns: number
): T[] {
  const cap = Number.isFinite(maxTurns) && maxTurns >= 0 ? Math.floor(maxTurns) : 36;
  if (cap === 0 || turns.length === 0) return [];
  let start = Math.max(0, turns.length - cap);
  while (start > 0 && (turns[start]?.role !== 'user' || turns[start]?.parts?.some(p => Boolean(p?.functionResponse)))) {
    start -= 1;
  }
  if (turns[start]?.parts?.some(p => Boolean(p?.functionResponse))) return [];
  return turns.slice(start);
}

/** Fair boring baseline: observation masking with finite option clamping. */
export function baselineFiniteMaskClamp(keepLastTurns: unknown, minChars: unknown): { keepLast: number; minChars: number } {
  const rawKeep = Number(keepLastTurns);
  const rawMin = Number(minChars);
  return {
    keepLast: Number.isFinite(rawKeep) ? Math.max(0, Math.floor(rawKeep)) : 3,
    minChars: Number.isFinite(rawMin) ? Math.max(120, Math.floor(rawMin)) : 480,
  };
}

/** Fair boring baseline: strip prototype keys from plain JSON objects. */
export function baselineStripProtoKeys(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(input as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = (input as Record<string, unknown>)[k];
  }
  return out;
}

/** Fair boring baseline: sleep window check rejecting non-finite clocks. */
export function baselineSleepWindowFinite(lastUserActivityMs: number, lastSleepComputeMs: number, nowMs: number, idleGapMs = 45_000, cooldownMs = 60_000): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastUserActivityMs) || lastUserActivityMs <= 0) return false;
  const idleMs = Math.max(0, nowMs - lastUserActivityMs);
  if (idleMs < idleGapMs) return false;
  if (Number.isFinite(lastSleepComputeMs) && lastSleepComputeMs > 0 && nowMs - lastSleepComputeMs < cooldownMs) return false;
  return true;
}

/** Fair boring baseline: pattern line filter clamping NaN contextLines and maxMatches<=0. */
export function baselineFilterLines(text: string, needle: string, contextLines: number, maxMatches: number): { matchCount: number; content: string } {
  const limit = Number.isFinite(maxMatches) ? Math.max(0, Math.floor(maxMatches)) : 40;
  if (limit === 0) return { matchCount: 0, content: '' };
  const ctx = Number.isFinite(contextLines) ? Math.max(0, Math.min(4, Math.floor(contextLines))) : 2;
  const lines = String(text || '').split('\n');
  const low = needle.toLowerCase();
  const hits: number[] = [];
  for (let i = 0; i < lines.length && hits.length < limit; i++) {
    if (lines[i].toLowerCase().includes(low)) hits.push(i);
  }
  if (!hits.length) return { matchCount: 0, content: '' };
  const kept = new Set<number>();
  for (const h of hits) {
    for (let k = Math.max(0, h - ctx); k <= Math.min(lines.length - 1, h + ctx); k++) kept.add(k);
  }
  return { matchCount: hits.length, content: Array.from(kept).sort((a, b) => a - b).map(i => `${i + 1}: ${lines[i]}`).join('\n') };
}

/** Fair boring baseline: bounded XML tag markdown renderer always keeping </focus-knowledge> valid. */
export function baselineRenderFocusTag(body: string, maxChars: number): string {
  const close = '</focus-knowledge>';
  const cap = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : 8000;
  const full = `<focus-knowledge>\n${body}\n${close}`;
  if (full.length <= cap) return full;
  if (cap <= close.length + 1) return close.slice(0, cap);
  const avail = cap - close.length - 1;
  return avail <= `<focus-knowledge>`.length ? close : `${full.slice(0, avail)}\n${close}`;
}

export function classifyGate1Verdict(m: {
  moduleName: string;
  moduleLoc: number;
  baselineLoc: number;
  addedLoc: number;
  pctUnusedRuntimeExports: number;
  moduleAccuracy: number;
  baselineAccuracy: number;
  accuracyDelta: number;
  saturated: boolean;
  llmTokenSavingsPct: number | null;
  hasP0OrP1Bug: boolean;
  runtimeInboundCallers: number;
}): { verdict: string; reason: string } {
  const hasRealWin =
    !m.saturated &&
    (m.accuracyDelta >= 0.1 || (m.llmTokenSavingsPct !== null && m.llmTokenSavingsPct >= 25 && m.accuracyDelta >= 0));
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.hasP0OrP1Bug && m.runtimeInboundCallers > 0) {
    return { verdict: 'FIX + RETEST', reason: 'Active runtime caller(s) with open P0/P1 contract bug(s).' };
  }
  if (m.moduleAccuracy < m.baselineAccuracy && m.runtimeInboundCallers > 0) {
    return { verdict: 'FIX + RETEST', reason: 'Regressed vs boring baseline on active module.' };
  }
  if (hasRealWin && !heavy && !m.hasP0OrP1Bug) {
    return { verdict: 'KEEP', reason: 'Beats baseline with 0 P0/P1 bugs and lean added LOC.' };
  }
  if (m.runtimeInboundCallers > 0 && (heavy || m.hasP0OrP1Bug)) {
    return { verdict: 'SIMPLIFY', reason: 'Actively wired into runtime but exceeds lean LOC/export threshold.' };
  }
  if (m.runtimeInboundCallers > 0) {
    return { verdict: 'SIMPLIFY', reason: 'Actively wired; saturated or narrow delta over baseline.' };
  }
  return { verdict: 'ARCHIVE', reason: 'No clear win over baseline and 0 non-research runtime callers.' };
}
