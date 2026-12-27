/**
 * DeltaBox-style fast worktree checkpoint management (pure logic).
 *
 * Uses content-addressed Git tree OIDs captured via isolated temporary
 * GIT_INDEX_FILE snapshots so mutating edits, patches, and commands can
 * backtrack in milliseconds without touching .git/index or HEAD.
 */
export declare const DEFAULT_DELTABOX_MAX_CHECKPOINTS = 64;
export interface DeltaBoxCheckpointRecord {
    id: string;
    sessionId: string;
    worktreeEpoch: number;
    treeOid: string;
    label: string;
    operation: string;
    targetPath: string;
    hypothesis: string;
    parentId: string;
    captureMs: number;
    fileCount: number;
    pinned: boolean;
    restoreMs: number;
    revertCount: number;
    createdAt: string;
    lastRevertedAt: string;
}
export interface CreateDeltaBoxCheckpointInput {
    id?: string;
    sessionId?: string;
    worktreeEpoch?: number;
    treeOid?: string;
    label?: string;
    operation?: string;
    targetPath?: string;
    hypothesis?: string;
    parentId?: string;
    captureMs?: number;
    fileCount?: number;
    pinned?: boolean;
    restoreMs?: number;
    revertCount?: number;
    createdAt?: string;
    lastRevertedAt?: string;
}
export interface BacktrackSelector {
    checkpointId?: string;
    stepsBack?: number;
    hypothesis?: string;
}
export interface BacktrackSelectionResult {
    ok: boolean;
    target: DeltaBoxCheckpointRecord | null;
    index: number;
    reason?: string;
    error?: string;
}
export interface DeltaBoxTimelineSummary {
    count: number;
    pinnedCount: number;
    latestId: string;
    latestTreeOid: string;
    latestEpoch: number;
    avgCaptureMs: number;
    maxCaptureMs: number;
    avgRestoreMs: number;
    maxRestoreMs: number;
    totalReverts: number;
}
export declare function isValidDeltaBoxTreeOid(treeOid: unknown): boolean;
export declare function createDeltaBoxCheckpointRecord(input?: CreateDeltaBoxCheckpointInput): DeltaBoxCheckpointRecord;
/**
 * Skips redundant unpinned checkpoints when the content-addressed tree OID
 * matches the tip of the stack, keeping fast backtracking history tight
 * while preserving explicitly pinned or distinctly named manual snapshots.
 */
export declare function shouldDedupDeltaBoxCheckpoint(checkpoints?: readonly DeltaBoxCheckpointRecord[], nextTreeOid?: string, label?: string, pinned?: boolean): boolean;
/**
 * Prunes the DeltaBox stack to at most `maxCount` entries while always
 * retaining the root (index 0) snapshot and any pinned snapshots.
 */
export declare function pruneDeltaBoxStack(checkpoints?: readonly DeltaBoxCheckpointRecord[], maxCount?: number): DeltaBoxCheckpointRecord[];
/**
 * Resolves the target checkpoint for autonomous backtracking by explicit ID,
 * case-insensitive hypothesis match (newest first), or relative step offset.
 */
export declare function selectBacktrackTarget(checkpoints?: readonly DeltaBoxCheckpointRecord[], selector?: BacktrackSelector): BacktrackSelectionResult;
export declare function buildDeltaBoxTimelineSummary(checkpoints?: readonly DeltaBoxCheckpointRecord[]): DeltaBoxTimelineSummary;
//# sourceMappingURL=deltabox-checkpoints.d.ts.map