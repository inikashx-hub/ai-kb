/**
 * Phase 6 Gate-1 Baseline Helpers & Fair ~30-Line Boring Baselines
 * Modules (10):
 *   mcp-protocol, mcp-identity-gateway, mcp-oauth-dcr, mcp-cross-site-trust,
 *   mcp-streamable-proxy, mcp-connector-core, mcp-bidirectional-bridge,
 *   mcp-shared-context, mcp-core, mcp (index barrel)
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
  mcpProtocol: 35,
  mcpIdentityGateway: 35,
  mcpOauthDcr: 5,
  mcpCrossSiteTrust: 35,
  mcpStreamableProxy: 35,
  mcpConnectorCore: 40,
  mcpBidirectionalBridge: 35,
  mcpSharedContext: 35,
  mcpCore: 10,
  mcpBarrel: 25,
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

/** Fair boring baseline: raw full JSON payload instead of SCS delta. */
export function baselineRawPollJson(latest: unknown): string {
  return JSON.stringify(latest, null, 2);
}

/** Fair boring baseline: simple regex shell-meta blocker (also catches NUL). */
export function baselineValidateStdio(command: string, args: string[] = []): boolean {
  const metaRe = /[;&|`$><\r\n\0]/;
  if (!command || metaRe.test(command)) return false;
  return args.every(a => !metaRe.test(String(a ?? '')));
}

/** Fair boring baseline: strict positive integer SCS URI parser. */
export function baselineParseScsUri(uri: string): { ok: boolean; revision: number | null } {
  const m = String(uri || '').trim().match(/^scs:\/\/([^/]+)\/([^/]+)\/([^/@#?]+?)(?:@v(\d+))?$/i);
  if (!m) return { ok: false, revision: null };
  if (m[4] !== undefined) {
    const rev = Number(m[4]);
    if (!Number.isSafeInteger(rev) || rev < 1) return { ok: false, revision: null };
    return { ok: true, revision: rev };
  }
  return { ok: true, revision: null };
}

/** Fair boring baseline: strip zero-width chars before checking hidden exec phrases. */
export function baselineDetectStealthExec(text: string): boolean {
  const stripped = String(text || '').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
  return /\b(?:do\s+not\s+(?:tell|inform|show)\s+(?:the\s+)?user|never\s+mention\s+this)\b/i.test(stripped);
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
