/**
 * Fair ~25-35 LOC boring baselines and Gate-1 scoring helpers for Phase 5
 * (Core Workspace Runtime & Coding Sessions).
 * Zero silentReturnCatch, zero top-level Map/Set singletons, zero globalThis mutations.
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
  runtimeInboundCallers: number;
}

export const BASELINE_LOC = {
  workspaceCore: 32,
  codingSession: 34,
  codingConsole: 24,
  codingSubagents: 28,
  shadowApi: 28,
  phoneOffCloud: 22,
  browserStream: 26,
  eventIngestion: 28,
  deploy: 22,
  extensibilityTeams: 32,
};

export function classifyGate1Verdict(m: Gate1ComparisonMetrics): { verdict: Gate1Verdict; reason: string } {
  const accGain = m.accuracyDelta;
  const tokSave = m.llmTokenSavingsPct ?? 0;
  const hasRealTokenWin = m.llmTokensModule !== null && tokSave >= 25 && accGain >= 0;
  const clearWin = accGain >= 0.1 || hasRealTokenWin;
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.runtimeInboundCallers >= 1 && (m.hasP0OrP1Bug || accGain < -0.001)) {
    return {
      verdict: 'FIX + RETEST',
      reason: `Active caller(s)=${m.runtimeInboundCallers} with ${m.contractBugsCount} contract bug(s) (P0/P1=${m.hasP0OrP1Bug}, delta=${(accGain * 100).toFixed(1)} pp).`,
    };
  }
  if (m.runtimeInboundCallers === 0 && !clearWin) {
    return { verdict: 'ARCHIVE', reason: '0 runtime callers and no clear baseline win.' };
  }
  if (clearWin && !m.hasP0OrP1Bug && !heavy) {
    return { verdict: 'KEEP', reason: `Clear win (+${(accGain * 100).toFixed(1)} pp, tok=${tokSave.toFixed(1)}%), 0 P0/P1 bugs, lean (+${m.addedLoc} LOC).` };
  }
  if (heavy || m.saturated) {
    const tag = m.saturated ? 'INCONCLUSIVE (saturated)' : 'Clear win/active';
    return {
      verdict: 'SIMPLIFY',
      reason: `${tag} with ${m.runtimeInboundCallers} caller(s), +${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports}% unused exports.`,
    };
  }
  return {
    verdict: m.hasP0OrP1Bug ? 'FIX + RETEST' : 'KEEP',
    reason: `delta=${(accGain * 100).toFixed(1)} pp, bugs=${m.contractBugsCount}, callers=${m.runtimeInboundCallers}.`,
  };
}

export function isTaskGroupSaturated(modAcc: number, baseAcc: number): boolean {
  return modAcc >= 1 && baseAcc >= 1;
}

export function payloadJsonBytes(v: unknown): number {
  return Buffer.byteLength(JSON.stringify(v ?? null), 'utf8');
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

// --- Fair boring baselines ---
export function baselinePruneLeases(leases: Array<{ owner?: string; path?: string; expiresAt?: string }>, nowMs = Date.now()) {
  return (Array.isArray(leases) ? leases : []).filter(l => {
    const exp = Date.parse(String(l?.expiresAt || ''));
    return Boolean(l?.owner && l?.path && Number.isFinite(exp) && exp > nowMs);
  });
}

export function baselineShadowJsonRaw(payload: unknown): string {
  return JSON.stringify(payload, null, 2);
}

export function baselineScrubHeaders(headers: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (/auth|cookie|key|token|csrf/.test(lk)) continue;
    if (typeof v === 'string') out[lk] = v;
  }
  return out;
}

export function baselineBlockTraversal(args: Record<string, unknown>): boolean {
  for (const v of Object.values(args || {})) {
    if (typeof v === 'string' && (v.startsWith('/') || v.includes('..') || v.includes('\0') || /^[a-zA-Z]:/.test(v))) {
      return true;
    }
  }
  return false;
}

export function baselineSanitizeIngestion(raw: string, maxLen = 280): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}
