/**
 * checkpoint-elision.ts
 *
 * Semantics-Aware No-Op Checkpoint Elision ("Crab", arXiv:2604.28138):
 *
 *   1. Operation & Path Semantics Classification:
 *      Identifies strictly read-only turns/tools (`vm_list_files`, `vm_read_file`,
 *      read-only `vm_exec` like `ls`/`cat`/`grep`, KB/web/memory reads) and
 *      ephemeral/scratch paths (`.tmp/`, `.cache/`, `__pycache__/`, `*.pyc`, etc.)
 *      that do not mutate recovery-relevant OS/workspace state.
 *
 *   2. Lightweight Dirty-State Manifests & Minimal Delta Envelopes:
 *      Replaces unconditional full `tar.gz` workspace archive round-trips with
 *      content-addressed manifest diffs (`stateEpoch`, `manifestHash`, upserts,
 *      deletes) and `none` | `delta` | `full` sync mode selection.
 *
 *   3. Turn-Boundary Checkpoint Elision & Overlapped LLM-Wait Sync:
 *      Tracks workspace epoch + control-plane state across agent turns, eliding
 *      redundant workspace snapshots on clean/no-op turns and scheduling async
 *      delta syncs concurrently while waiting on LLM inference.
 *
 * Zero Node-only dependencies so it runs identically across Express, microVM
 * workers, Cloudflare Workers, and unit harnesses.
 */
export declare const CRAB_DELTA_FORMAT = "crab_delta_v1";
export declare const DEFAULT_MAX_DELTA_BYTES: number;
export declare const DEFAULT_EPOCH_HISTORY_LIMIT = 12;
export interface WorkspaceFileManifestEntry {
    path: string;
    size: number;
    mtimeMs: number;
    mode?: number;
    sha256: string;
    binary?: boolean;
}
export interface WorkspaceManifestDiff {
    changed: boolean;
    added: string[];
    modified: string[];
    deleted: string[];
    changedPaths: string[];
    unchangedCount: number;
    totalChangedBytes: number;
}
export interface WorkspaceDeltaUpsert {
    path: string;
    contentB64: string;
    sha256: string;
    size: number;
    mode: number;
    mtimeMs: number;
    binary?: boolean;
}
export interface WorkspaceDeltaEnvelope {
    format: typeof CRAB_DELTA_FORMAT;
    workspaceId: string;
    baseEpoch: number;
    targetEpoch: number;
    targetManifestHash: string;
    upserts: WorkspaceDeltaUpsert[];
    deletes: string[];
    totalDeltaBytes: number;
    fallbackToFull: boolean;
    taintState?: Record<string, any> | null;
    provenanceManifest?: Record<string, any> | null;
}
export type MicroVmSyncMode = 'none' | 'delta' | 'full';
export interface SandboxOpSemantics {
    toolName: string;
    command?: string;
    semantics: 'read_only' | 'potentially_mutating';
    canMutateFs: boolean;
    reason: string;
}
export declare const READ_ONLY_AGENT_TOOLS: Set<string>;
/**
 * Normalize a relative workspace path for manifest comparison (rejects traversal/dotfiles/nulls).
 */
export declare function normalizeManifestPath(rawPath?: string): string;
/**
 * Determine whether a path is ephemeral scratch/cache state that should NOT
 * trigger a recovery checkpoint or microVM archive sync.
 */
export declare function isEphemeralWorkspacePath(rawPath?: string): boolean;
export declare function isRecoveryRelevantWorkspacePath(rawPath?: string): boolean;
/**
 * Fast synchronous 128-bit dual FNV-1a hash helper (zero Node crypto dependency).
 * Used for deterministic manifest & control-plane state fingerprints.
 */
export declare function computeStableDigestHex(input?: unknown): string;
/**
 * Compute deterministic fingerprint over recovery-relevant workspace files.
 * Excludes volatile mtimeMs so identical-content rewrites preserve the same hash.
 */
export declare function computeManifestFingerprint(files?: Record<string, WorkspaceFileManifestEntry>, extra?: {
    taintDigest?: string;
    provenanceHash?: string;
}): string;
/**
 * Diff two workspace manifests using content SHA-256 + mode + size.
 * Identical content + mode writes are detected as non-mutating no-ops.
 */
export declare function diffWorkspaceManifests(prevFiles?: Record<string, WorkspaceFileManifestEntry>, nextFiles?: Record<string, WorkspaceFileManifestEntry>): WorkspaceManifestDiff;
/**
 * Classify whether a sandbox/VM operation can mutate recovery-relevant OS state.
 */
export declare function classifySandboxOperationSemantics(toolName?: string, args?: Record<string, any>): SandboxOpSemantics;
/**
 * Choose microVM wire sync mode (`none` | `delta` | `full`) given epochs and payload sizes.
 */
export declare function selectMicroVmSyncMode({ hostEpoch, workerKnownEpoch, hostManifestHash, workerKnownHash, deltaAvailable, deltaBytes, maxDeltaBytes, fullArchiveEstimatedBytes, }?: {
    hostEpoch?: number;
    workerKnownEpoch?: number;
    hostManifestHash?: string;
    workerKnownHash?: string;
    deltaAvailable?: boolean;
    deltaBytes?: number;
    maxDeltaBytes?: number;
    fullArchiveEstimatedBytes?: number;
}): MicroVmSyncMode;
export interface TurnCheckpointEvaluationInput {
    round: number;
    calls?: Array<{
        name?: string;
        args?: Record<string, any>;
    }>;
    preWorkspaceEpoch?: number;
    postWorkspaceEpoch?: number;
    preWorkspaceHash?: string;
    postWorkspaceHash?: string;
    ropeRootHash?: string;
    compactionSummary?: string;
    focusState?: any;
    ifcState?: any;
    progentPolicy?: any;
    ptcState?: any;
    capabilityVars?: any;
}
export interface TurnCheckpointElisionDecision {
    round: number;
    elideWorkspaceSnapshot: boolean;
    workspaceMutated: boolean;
    allCallsReadOnly: boolean;
    hasSandboxMutationCheck: boolean;
    reason: string;
    preWorkspaceEpoch: number;
    postWorkspaceEpoch: number;
    stateDigestChanged: boolean;
}
/**
 * Evaluate turn-boundary checkpoint elision for an agent round.
 */
export declare function evaluateTurnCheckpointElision(input: TurnCheckpointEvaluationInput, prevState?: {
    workspaceEpoch?: number;
    workspaceHash?: string;
    controlDigest?: string;
}): {
    decision: TurnCheckpointElisionDecision;
    nextState: {
        workspaceEpoch: number;
        workspaceHash: string;
        controlDigest: string;
    };
};
export interface TurnCheckpointElisionStats {
    totalTurns: number;
    elidedWorkspaceCheckpoints: number;
    committedWorkspaceCheckpoints: number;
    readOnlyTurns: number;
    noopTurnsElided: number;
    elisionRate: number;
    estimatedBytesSaved: number;
    overlappedSyncsScheduled: number;
    overlappedSyncsCompleted: number;
    overlapWaitSavedMs: number;
}
export declare function createTurnCheckpointElisionTracker({ estimatedSnapshotBytes, initialWorkspaceEpoch, initialWorkspaceHash, }?: {
    estimatedSnapshotBytes?: number | undefined;
    initialWorkspaceEpoch?: number | undefined;
    initialWorkspaceHash?: string | undefined;
}): {
    evaluateRound(input: TurnCheckpointEvaluationInput & {
        estimatedBytesPerSnapshot?: number;
    }): {
        round: number;
        elideWorkspaceSnapshot: boolean;
        workspaceMutated: boolean;
        allCallsReadOnly: boolean;
        hasSandboxMutationCheck: boolean;
        reason: string;
        preWorkspaceEpoch: number;
        postWorkspaceEpoch: number;
        stateDigestChanged: boolean;
        stats: TurnCheckpointElisionStats;
    };
    recordOverlappedSyncScheduled(): void;
    recordOverlappedSyncCompleted(durationMs?: number, { waitedMs }?: {
        waitedMs?: number | undefined;
    }): void;
    getStats(): TurnCheckpointElisionStats;
};
export interface OverlappedSyncTaskResult {
    key: string;
    ok: boolean;
    durationMs: number;
    waitedMs: number;
    overlapped: boolean;
    elided?: boolean;
    error?: string;
}
/**
 * Overlapped Delta Sync Scheduler:
 * Runs workspace delta sync / snapshot persistence asynchronously *during* LLM
 * inference wait time instead of blocking at the tool-turn boundary.
 *
 * Guarantees strict per-key causal ordering (tasks for the same `key` chain)
 * and provides a `flush(key?)` barrier before dependent reads, mutations,
 * hibernation, or loop completion.
 */
export declare function createOverlappedSyncScheduler({ nowFn, }?: {
    nowFn?: () => number;
}): {
    schedule: (key: string | undefined, taskFn: () => Promise<any>) => Promise<OverlappedSyncTaskResult>;
    flush: (key?: string) => Promise<{
        waitedMs: number;
        flushedKeys: number;
    }>;
    hasPending: (key?: string) => boolean;
    getStats: () => {
        scheduledCount: number;
        completedCount: number;
        failedCount: number;
        inFlightCount: number;
        totalDurationMs: number;
        totalFlushWaitMs: number;
        overlapWaitSavedMs: number;
        flushCount: number;
    };
};
//# sourceMappingURL=checkpoint-elision.d.ts.map