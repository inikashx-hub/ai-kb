/**
 * Phase 7 Gate-1 Baseline Helpers & Fair ~30-Line Boring Baselines
 * Modules (10):
 *   managed-agent-harness, agent-loop, agent-runtime, harness-wrappers,
 *   run-state, gemini-cascade, provider-escalation, cascade-routers,
 *   self-healing, agent-loop-compaction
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
  managedAgentHarness: 60,
  agentLoop: 50,
  agentRuntime: 15,
  harnessWrappers: 40,
  runState: 40,
  geminiCascade: 45,
  providerEscalation: 45,
  cascadeRouters: 35,
  selfHealing: 40,
  agentLoopCompaction: 5,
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

/** Fair boring baseline: raw full tool error + schema JSON dump. */
export function baselineRawToolErrorDump(rawError: unknown, schema: unknown, args: unknown): string {
  return JSON.stringify({ error: rawError, schema, args }, null, 2);
}

/** Fair boring baseline: thinking_level policy matching Gemini 4 docs. */
export function baselineThinkingPolicy(requested: string, model: string): string {
  const level = String(requested || 'HIGH').trim().toUpperCase();
  const m = String(model || '').trim().toLowerCase();
  const isG4 = /^gemini-4-/.test(m);
  const xhighOk = m === 'gemini-4-hydrogen' || m === 'gemini-4-neon' || m === 'gemini-helium';
  if (level === 'MINIMAL' && isG4) return 'LOW';
  if (level === 'XHIGH' && !xhighOk) return 'HIGH';
  return level;
}

/** Fair boring baseline: private/local hostname check stripping trailing dots. */
export function baselineValidateBaseUrl(rawUrl: string, fallback: string): string {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback;
    if (u.username || u.password) return fallback;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!h || h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
      return fallback;
    }
    return u.toString().replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

/** Fair boring baseline: proper normalized cosine similarity rejecting NaN/length mismatch. */
export function baselineCosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i];
    const bv = b[i];
    if (!Number.isFinite(av) || !Number.isFinite(bv)) return 0;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-12 ? dot / denom : 0;
}

/** Fair boring baseline: reject non-plain-object tool args. */
export function baselineArgsAreValidObject(args: unknown): boolean {
  return Boolean(args) && typeof args === 'object' && !Array.isArray(args);
}

/** Fair boring baseline: stale heartbeat check falling back to Date.now() on invalid nowMs. */
export function baselineIsStaleHeartbeat(lastBeatMs: number, nowMs: number, staleAfterMs = 90_000): boolean {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!Number.isFinite(lastBeatMs) || lastBeatMs <= 0) return true;
  return now - lastBeatMs >= Math.max(1000, staleAfterMs);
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
