/**
 * Pure, runtime-agnostic helpers for Phase 3 Subagents, Worktree Parallelism,
 * STORM-style advisory write-time leases, semantic signature compatibility checks,
 * and Task Board DAG cycle validation. Zero Node.js or DOM globals.
 */
export type SubagentModelTier = 'fast' | 'balanced' | 'frontier';
export type SubagentIsolation = 'shared' | 'worktree';
export interface SubagentDefinition {
    name: string;
    description: string;
    sourcePath: string;
    scope: string;
    tools: string[];
    disallowedTools: string[];
    model: string;
    modelTier: SubagentModelTier;
    isolation: SubagentIsolation;
    maxRounds: number;
    instructions: string;
    valid: boolean;
    issues: string[];
}
export interface SubagentSummary {
    status: 'completed' | 'failed' | 'blocked' | 'timeout' | 'quarantined';
    findings: string[];
    changedFiles: string[];
    branch: string;
    verification: {
        passed: boolean;
        summary: string;
        checksRun: string[];
    };
    confidence: number;
}
export interface TeamWriteLease {
    id: string;
    owner: string;
    sessionId: string;
    branch: string;
    path: string;
    symbol: string;
    reason: string;
    acquiredAt: string;
    expiresAt: string;
}
export interface LeaseConflictResult {
    allowed: boolean;
    conflict: TeamWriteLease | null;
    reason: string;
}
export interface ExportedSymbolSignature {
    name: string;
    kind: 'function' | 'class' | 'const' | 'type' | 'interface';
    params: string;
    arity: number;
    hasRest: boolean;
    requiredArity: number;
}
export interface SignatureCompatibilityIssue {
    path: string;
    symbol: string;
    kind: 'removed_export' | 'kind_changed' | 'arity_mismatch' | 'parent_child_drift';
    severity: 'error' | 'warning';
    detail: string;
}
export interface SubagentMergeLayerResult {
    ok: boolean;
    summary: string;
    details?: any;
}
export interface SubagentMergeReport {
    ok: boolean;
    dryRun: boolean;
    merged: boolean;
    parentBranch: string;
    childBranch: string;
    sharedFiles: string[];
    layers: {
        textualMerge: SubagentMergeLayerResult;
        verification: SubagentMergeLayerResult;
        signatureCompatibility: SubagentMergeLayerResult;
    };
    signatureIssues: SignatureCompatibilityIssue[];
    error?: string;
}
/**
 * Resolve a model hint or alias into a cost/capability tier.
 */
export declare function resolveSubagentModelTier(modelSpec?: string): SubagentModelTier;
/**
 * Parse a file-driven subagent markdown definition (`.agents/*.md` or `.claude/agents/*.md`).
 * Supports YAML-style frontmatter with inline lists or indented `- item` lists.
 */
export declare function parseSubagentFrontmatter(markdown?: string, sourcePath?: string, scope?: string): SubagentDefinition;
/**
 * Compute the effective tool allowlist for a subagent. Never escalates outside
 * `availableTools`, applies `disallowedTools` after `tools`, and blocks HITL-only
 * external PR creation unless `allowHitlTools` is explicitly true.
 */
export declare function resolveSubagentToolAllowlist(def: Pick<SubagentDefinition, 'tools' | 'disallowedTools'> | null | undefined, availableTools?: string[], { allowHitlTools }?: {
    allowHitlTools?: boolean;
}): string[];
/**
 * Build a compact, bounded structured summary returned from a child subagent
 * to the parent context window.
 */
export declare function normalizeSubagentSummary(raw?: any): SubagentSummary;
/**
 * Remove expired advisory write-time leases.
 */
export declare function pruneExpiredLeases(leases?: TeamWriteLease[], nowMs?: number): TeamWriteLease[];
/**
 * Build a validated advisory write-time lease record.
 */
export declare function createLeaseRecord({ owner, sessionId, branch, path: relPath, symbol, reason, ttlMs, nowMs, }?: {
    owner?: string;
    sessionId?: string;
    branch?: string;
    path?: string;
    symbol?: string;
    reason?: string;
    ttlMs?: number;
    nowMs?: number;
}): {
    ok: true;
    lease: TeamWriteLease;
} | {
    ok: false;
    error: string;
};
/**
 * STORM-style advisory write-time lease conflict check.
 * - Same owner is always allowed (re-entrant).
 * - A whole-file lease (symbol === '') conflicts with any write or symbol lease on that file.
 * - A symbol lease conflicts with whole-file writes/leases on that file or the same symbol.
 */
export declare function evaluateWriteLeaseConflict(leases?: TeamWriteLease[], { owner, path: relPath, symbol, nowMs, }?: {
    owner?: string;
    path?: string;
    symbol?: string;
    nowMs?: number;
}): LeaseConflictResult;
/**
 * Extract exported JS/TS symbol signatures cleanly for semantic pre-merge compatibility checks.
 */
export declare function extractExportedSignatures(sourceText?: string): ExportedSymbolSignature[];
/**
 * Layer-3 semantic conflict check: compare exported symbol signatures between
 * base, parent, and child versions of a shared file.
 */
export declare function checkSymbolSignatureCompatibility(filePath: string, baseContent?: string, parentContent?: string, childContent?: string): SignatureCompatibilityIssue[];
/**
 * Detect whether adding/updating `candidateId` with `blockedBy` introduces a cycle
 * in the Team Task Board DAG.
 */
export declare function detectTaskBoardDagCycle(tasks?: Array<{
    id?: string;
    blockedBy?: string[];
}>, candidateId?: string, blockedBy?: string[]): boolean;
/**
 * Compute ready, blocked, and quarantined task partitions for the Team Task Board DAG.
 */
export declare function computeTaskBoardReadiness(tasks?: Array<{
    id: string;
    status?: string;
    blockedBy?: string[];
    quarantined?: boolean;
}>): {
    readyIds: string[];
    blockedIds: string[];
    quarantinedIds: string[];
    doneIds: string[];
};
//# sourceMappingURL=coding-subagents.d.ts.map