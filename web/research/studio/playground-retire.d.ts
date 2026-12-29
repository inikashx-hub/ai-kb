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
export interface ComputeCachePrefixParams {
    model?: string;
    systemInstruction?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    evidenceIds: string[];
    evidenceVersions?: string[];
    evidenceContents?: string[];
}
export declare function createRetireState(): RetireState;
/**
 * Deterministic 32-bit FNV-1a hex fingerprint of the static CacheWeaver prefix
 * (model, system instruction, structured JSON flag/schema, evidence IDs, and
 * optional evidence versions/contents).
 * Volatile prompt suffix edits intentionally do NOT alter this key.
 */
export declare function computeCachePrefixKey(params: ComputeCachePrefixParams): string;
/**
 * Issues a new monotonic execution version on `branchId`.
 * Any still-streaming prior version on that branch is immediately revoked.
 * If the static prefix matches the branch's last valid prefix, `prefixWarm` is true.
 */
export declare function issueExecutionVersion(state: RetireState, branchId: RetireBranchId, prefixKey: string, now?: number): {
    version: BranchExecutionVersion;
    revokedPrior: BranchExecutionVersion | null;
};
/**
 * Checks whether an incoming stream chunk holds valid write authority.
 * Stale/revoked chunks are rejected and counted in `staleDrops`.
 */
export declare function authorizeChunkWrite(state: RetireState, branchId: RetireBranchId, versionId: number, deltaChars: number, now?: number): ChunkAuthDecision;
/**
 * Revokes write authority for the active streaming version on `branchId`.
 * When `invalidatePrefix` is true (e.g., static prefix/evidence changed), the
 * cached prefix key for that branch is cleared so the next run marks cold.
 */
export declare function revokeBranchVersion(state: RetireState, branchId: RetireBranchId, reason: string, opts?: {
    invalidatePrefix?: boolean;
    now?: number;
}): BranchExecutionVersion | null;
/**
 * Revokes all in-flight streams across Branch A and B when shared prompt or
 * static prefix inputs change mid-generation.
 */
export declare function revokeStreamsOnRevision(state: RetireState, reason: string, nextPrefixKey?: string, now?: number): BranchExecutionVersion[];
export declare function completeExecutionVersion(state: RetireState, branchId: RetireBranchId, versionId: number, now?: number): boolean;
export declare function failExecutionVersion(state: RetireState, branchId: RetireBranchId, versionId: number, errorReason: string, now?: number): boolean;
export declare function summarizeRetireTelemetry(state: RetireState): RetireTelemetrySummary;
//# sourceMappingURL=playground-retire.d.ts.map