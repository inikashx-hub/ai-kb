// Restored from compiled artifact: dist/research/studio/playground-retire.js
/**
 * RETIRE Versioned Execution & Write-Authority state machine for interruptible
 * Playground streaming (arXiv:2610.01160 — "Serving a Revisable World").
 *
 * Separates resource ownership from write authority: every stream run holds a
 * monotonic `versionId`. When a user edits instructions or starts a new run
 * mid-stream, obsolete versions immediately lose write authority while the
 * static CacheWeaver prefix key stays eligible for successor inheritance.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
export type RetireBranchId = 'A' | 'B';
export type RetireVersionStatus = 'streaming' | 'completed' | 'revoked' | 'errored';
export interface BranchExecutionVersion {
    branchId: RetireBranchId;
    versionId: number;
    status: RetireVersionStatus;
    prefixKey: string;
    prefixWarm: boolean;
    startedAt: number;
    endedAt?: number;
    firstTokenMs?: number;
    staleDrops: number;
    revokeReason?: string;
    outputChars: number;
}
export interface RetireState {
    nextVersionId: number;
    activeByBranch: Record<RetireBranchId, BranchExecutionVersion | null>;
    lastValidPrefixByBranch: Record<RetireBranchId, string>;
    history: BranchExecutionVersion[];
    totalRevoked: number;
    totalStaleDrops: number;
    inheritedPrefixHits: number;
}
export interface ChunkAuthDecision {
    allowed: boolean;
    isFirstToken: boolean;
    reason?: string;
}
export interface RetireTelemetrySummary {
    activeStreams: number;
    totalRevoked: number;
    totalStaleDrops: number;
    inheritedPrefixHits: number;
    medianTtftMs: number;
}
/**
 * Deterministic 32-bit FNV-1a hex fingerprint of the static CacheWeaver prefix
 * (system instruction, structured JSON flag/schema, and ordered evidence IDs).
 * Volatile prompt suffix edits intentionally do NOT alter this key.
 */
/**
 * Issues a new monotonic execution version on `branchId`.
 * Any still-streaming prior version on that branch is immediately revoked.
 * If the static prefix matches the branch's last valid prefix, `prefixWarm` is true.
 */
/**
 * Checks whether an incoming stream chunk holds valid write authority.
 * Stale/revoked chunks are rejected and counted in `staleDrops`.
 */
/**
 * Revokes write authority for the active streaming version on `branchId`.
 * When `invalidatePrefix` is true (e.g., static prefix/evidence changed), the
 * cached prefix key for that branch is cleared so the next run marks cold.
 */
/**
 * Revokes all in-flight streams across Branch A and B when shared prompt or
 * static prefix inputs change mid-generation.
 */

/**
 * RETIRE Versioned Execution & Write-Authority state machine for interruptible
 * Playground streaming (arXiv:2610.01160 — "Serving a Revisable World").
 *
 * Separates resource ownership from write authority: every stream run holds a
 * monotonic `versionId`. When a user edits instructions or starts a new run
 * mid-stream, obsolete versions immediately lose write authority while the
 * static CacheWeaver prefix key stays eligible for successor inheritance.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
const MAX_HISTORY = 24;
export interface ComputeCachePrefixParams {
    systemInstruction?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    evidenceIds: string[];
}
export function createRetireState(): RetireState {
    return {
        nextVersionId: 1,
        activeByBranch: { A: null, B: null },
        lastValidPrefixByBranch: { A: '', B: '' },
        history: [],
        totalRevoked: 0,
        totalStaleDrops: 0,
        inheritedPrefixHits: 0,
    };
}
/**
 * Deterministic 32-bit FNV-1a hex fingerprint of the static CacheWeaver prefix
 * (system instruction, structured JSON flag/schema, and ordered evidence IDs).
 * Volatile prompt suffix edits intentionally do NOT alter this key.
 */
export function computeCachePrefixKey(params: ComputeCachePrefixParams): string {
    const canonical = JSON.stringify({
        sys: String(params.systemInstruction || '').trim(),
        so: Boolean(params.structuredOutput),
        sc: params.structuredOutput ? String(params.jsonSchemaText || '').trim() : '',
        ev: params.evidenceIds.map((id) => String(id).trim()),
    });
    let hash = 0x811c9dc5;
    for (let i = 0; i < canonical.length; i += 1) {
        hash ^= canonical.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return `pfx-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
function recordHistory(state: RetireState, version: BranchExecutionVersion): void {
    const existingIdx = state.history.findIndex((v) => v.versionId === version.versionId);
    if (existingIdx >= 0) {
        state.history[existingIdx] = { ...version };
    }
    else {
        state.history.unshift({ ...version });
        if (state.history.length > MAX_HISTORY) {
            state.history = state.history.slice(0, MAX_HISTORY);
        }
    }
}
/**
 * Issues a new monotonic execution version on `branchId`.
 * Any still-streaming prior version on that branch is immediately revoked.
 * If the static prefix matches the branch's last valid prefix, `prefixWarm` is true.
 */
export function issueExecutionVersion(state: RetireState, branchId: RetireBranchId, prefixKey: string, now = Date.now()): { version: BranchExecutionVersion; revokedPrior: BranchExecutionVersion | null } {
    let revokedPrior: BranchExecutionVersion | null = null;
    const prior = state.activeByBranch[branchId];
    if (prior && prior.status === 'streaming') {
        prior.status = 'revoked';
        prior.endedAt = now;
        prior.revokeReason = 'superseded_by_new_run';
        state.totalRevoked += 1;
        recordHistory(state, prior);
        revokedPrior = { ...prior };
    }
    const lastPrefix = state.lastValidPrefixByBranch[branchId];
    const prefixWarm = Boolean(prefixKey && lastPrefix && lastPrefix === prefixKey);
    if (prefixWarm) {
        state.inheritedPrefixHits += 1;
    }
    const version: BranchExecutionVersion = {
        branchId,
        versionId: state.nextVersionId,
        status: 'streaming',
        prefixKey,
        prefixWarm,
        startedAt: now,
        staleDrops: 0,
        outputChars: 0,
    };
    state.nextVersionId += 1;
    state.activeByBranch[branchId] = version;
    state.lastValidPrefixByBranch[branchId] = prefixKey;
    recordHistory(state, version);
    return { version: { ...version }, revokedPrior };
}
/**
 * Checks whether an incoming stream chunk holds valid write authority.
 * Stale/revoked chunks are rejected and counted in `staleDrops`.
 */
export function authorizeChunkWrite(state: RetireState, branchId: RetireBranchId, versionId: number, deltaChars: number, now = Date.now()): ChunkAuthDecision {
    const active = state.activeByBranch[branchId];
    if (!active || active.versionId !== versionId) {
        state.totalStaleDrops += 1;
        const histItem = state.history.find((v) => v.versionId === versionId);
        if (histItem) {
            histItem.staleDrops += 1;
        }
        return {
            allowed: false,
            isFirstToken: false,
            reason: `Revoked write authority for v${versionId} (active is ${active ? `v${active.versionId}` : 'none'}).`,
        };
    }
    if (active.status !== 'streaming') {
        state.totalStaleDrops += 1;
        active.staleDrops += 1;
        recordHistory(state, active);
        return {
            allowed: false,
            isFirstToken: false,
            reason: `Version v${versionId} is ${active.status}; dropping late chunk.`,
        };
    }
    const isFirstToken = active.firstTokenMs === undefined;
    if (isFirstToken) {
        active.firstTokenMs = Math.max(0, now - active.startedAt);
    }
    active.outputChars += Math.max(0, Math.trunc(deltaChars));
    recordHistory(state, active);
    return { allowed: true, isFirstToken };
}
/**
 * Revokes write authority for the active streaming version on `branchId`.
 * When `invalidatePrefix` is true (e.g., static prefix/evidence changed), the
 * cached prefix key for that branch is cleared so the next run marks cold.
 */
export function revokeBranchVersion(state: RetireState, branchId: RetireBranchId, reason: string, opts?: { invalidatePrefix?: boolean; now?: number }): BranchExecutionVersion | null {
    if (opts?.invalidatePrefix) {
        state.lastValidPrefixByBranch[branchId] = '';
    }
    const active = state.activeByBranch[branchId];
    if (!active || active.status !== 'streaming') {
        return null;
    }
    active.status = 'revoked';
    active.endedAt = opts?.now ?? Date.now();
    active.revokeReason = reason;
    state.totalRevoked += 1;
    recordHistory(state, active);
    return { ...active };
}
/**
 * Revokes all in-flight streams across Branch A and B when shared prompt or
 * static prefix inputs change mid-generation.
 */
export function revokeStreamsOnRevision(state: RetireState, reason: string, nextPrefixKey?: string, now = Date.now()): BranchExecutionVersion[] {
    const revoked: BranchExecutionVersion[] = [];
    for (const branchId of ['A', 'B'] as const) {
        const active = state.activeByBranch[branchId];
        const prefixChanged = Boolean(nextPrefixKey !== undefined &&
            state.lastValidPrefixByBranch[branchId] &&
            state.lastValidPrefixByBranch[branchId] !== nextPrefixKey);
        if (prefixChanged) {
            state.lastValidPrefixByBranch[branchId] = '';
        }
        if (active && active.status === 'streaming') {
            const hit = revokeBranchVersion(state, branchId, reason, {
                invalidatePrefix: prefixChanged,
                now,
            });
            if (hit)
                revoked.push(hit);
        }
    }
    return revoked;
}
export function completeExecutionVersion(state: RetireState, branchId: RetireBranchId, versionId: number, now = Date.now()): boolean {
    const active = state.activeByBranch[branchId];
    if (!active || active.versionId !== versionId || active.status !== 'streaming') {
        return false;
    }
    active.status = 'completed';
    active.endedAt = now;
    recordHistory(state, active);
    return true;
}
export function failExecutionVersion(state: RetireState, branchId: RetireBranchId, versionId: number, errorReason: string, now = Date.now()): boolean {
    const active = state.activeByBranch[branchId];
    if (!active || active.versionId !== versionId || active.status !== 'streaming') {
        return false;
    }
    active.status = 'errored';
    active.endedAt = now;
    active.revokeReason = errorReason.slice(0, 140);
    recordHistory(state, active);
    return true;
}
export function summarizeRetireTelemetry(state: RetireState): RetireTelemetrySummary {
    let activeStreams = 0;
    for (const branchId of ['A', 'B'] as const) {
        if (state.activeByBranch[branchId]?.status === 'streaming')
            activeStreams += 1;
    }
    const ttfts = state.history
        .map((v) => v.firstTokenMs)
        .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms))
        .sort((a, b) => a - b);
    let medianTtftMs = 0;
    if (ttfts.length > 0) {
        const mid = Math.floor(ttfts.length / 2);
        medianTtftMs = ttfts.length % 2 === 1 ? ttfts[mid] : Math.round((ttfts[mid - 1] + ttfts[mid]) / 2);
    }
    return {
        activeStreams,
        totalRevoked: state.totalRevoked,
        totalStaleDrops: state.totalStaleDrops,
        inheritedPrefixHits: state.inheritedPrefixHits,
        medianTtftMs,
    };
}
