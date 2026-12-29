/**
 * Fair ~25-35 LOC boring baselines and Gate-1 scoring helpers for Phase 4
 * (Edge Storage, SQL Adapters & Sandboxes).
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
  sqlAdapters: 28,
  edgeState: 34,
  edgeVaults: 26,
  edgeRoutinesShares: 24,
  edgeStorage: 5,
  sandboxWorker: 25,
  sandboxClient: 24,
  sandboxCore: 32,
  sandboxArchive: 28,
  webRunner: 30,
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
    return { verdict: 'KEEP', reason: `Clear win (+${(accGain * 100).toFixed(1)} pp), 0 P0/P1 bugs, lean (+${m.addedLoc} LOC).` };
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

// --- Fair ~25-35 LOC boring baselines ---

// 1. sql-adapters: simple BEGIN/COMMIT wrapper + basic interval math
export function baselineSchedulerTick(nowMs: number, lastDueMs: number, intervalMs: number): boolean {
  const step = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 15_000;
  return nowMs - lastDueMs >= step;
}

// 2. sandbox-core: basic SVG regex stripper
export function baselineStripSvg(svg: string): string {
  return String(svg || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '');
}

// 3. sandbox-core: basic relPath check
export function baselineRelPath(p: string): string | null {
  const s = String(p || '').trim();
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\\')) return null;
  return s;
}

// 4. sandbox-archive: simple tar entry path check
export function baselineArchivePath(p: string): string {
  const s = String(p || '').replace(/\\/g, '/').trim();
  if (!s || s.startsWith('/') || s.includes('..')) return '';
  return s;
}

// 5. web-runner: simple URL host check (no IPv6/octal/mapped-IPv4 parsing)
export function baselinePublicUrl(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!/^https?:\/\//i.test(s) || !URL.canParse(s)) return false;
  const u = new URL(s);
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h.startsWith('10.') || h.startsWith('192.168.')) {
    return false;
  }
  return true;
}

// 6. web-runner: naive ~20 LOC HTML tag stripper (fair boring baseline — leaves comment text if not stripped)
export function baselineStripHtml(rawHtml: string, maxChars = 12000): string {
  return String(rawHtml || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

// 7. web-runner: simple append slice
export function baselineAppendTrace<T>(list: T[], item: T, max = 40): T[] {
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : 40;
  return [...list, item].slice(-cap);
}
