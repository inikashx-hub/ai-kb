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
export declare function createRetireState(): {
    nextVersionId: number;
    activeByBranch: {
        A: null;
        B: null;
    };
    lastValidPrefixByBranch: {
        A: string;
        B: string;
    };
    history: never[];
    totalRevoked: number;
    totalStaleDrops: number;
    inheritedPrefixHits: number;
};
/**
 * Deterministic 32-bit FNV-1a hex fingerprint of the static CacheWeaver prefix
 * (system instruction, structured JSON flag/schema, and ordered evidence IDs).
 * Volatile prompt suffix edits intentionally do NOT alter this key.
 */
export declare function computeCachePrefixKey(params: any): string;
/**
 * Issues a new monotonic execution version on `branchId`.
 * Any still-streaming prior version on that branch is immediately revoked.
 * If the static prefix matches the branch's last valid prefix, `prefixWarm` is true.
 */
export declare function issueExecutionVersion(state: any, branchId: any, prefixKey: any, now?: number): {
    version: {
        branchId: any;
        versionId: any;
        status: string;
        prefixKey: any;
        prefixWarm: boolean;
        startedAt: number;
        staleDrops: number;
        outputChars: number;
    };
    revokedPrior: any;
};
/**
 * Checks whether an incoming stream chunk holds valid write authority.
 * Stale/revoked chunks are rejected and counted in `staleDrops`.
 */
export declare function authorizeChunkWrite(state: any, branchId: any, versionId: any, deltaChars: any, now?: number): {
    allowed: boolean;
    isFirstToken: boolean;
    reason: string;
} | {
    reason?: undefined;
    allowed: boolean;
    isFirstToken: boolean;
};
/**
 * Revokes write authority for the active streaming version on `branchId`.
 * When `invalidatePrefix` is true (e.g., static prefix/evidence changed), the
 * cached prefix key for that branch is cleared so the next run marks cold.
 */
export declare function revokeBranchVersion(state: any, branchId: any, reason: any, opts: any): any;
/**
 * Revokes all in-flight streams across Branch A and B when shared prompt or
 * static prefix inputs change mid-generation.
 */
export declare function revokeStreamsOnRevision(state: any, reason: any, nextPrefixKey: any, now?: number): any[];
export declare function completeExecutionVersion(state: any, branchId: any, versionId: any, now?: number): boolean;
export declare function failExecutionVersion(state: any, branchId: any, versionId: any, errorReason: any, now?: number): boolean;
export declare function summarizeRetireTelemetry(state: any): {
    activeStreams: number;
    totalRevoked: any;
    totalStaleDrops: any;
    inheritedPrefixHits: any;
    medianTtftMs: number;
};
//# sourceMappingURL=playground-retire.d.ts.map