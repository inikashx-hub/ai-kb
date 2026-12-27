/**
 * Self-contained Agentic Plan Caching (APC, arXiv:2506.14852) fast-path
 * extracted from `managed-agent-harness.ts`.
 */
import { appendRopeItem } from '../data/hashrope.js';
import { type createAgenticPlanCache } from './agentic-plan-cache.js';
import type { HarnessBatchResult, HarnessFunctionCall, HarnessRecord, HarnessStepMeta, HarnessToolDecl, HarnessTransientSeq, WorkspaceStateEpochSnapshot } from './harness-helpers.js';
import type { RunManagedToolLoopOptions } from './harness-types.js';
import type { createTurnCheckpointElisionTracker } from '../workspace/checkpoint-elision.js';
export interface ApcFastPathResult {
    paused: boolean;
    pausedRes: HarnessBatchResult | null;
    pausedMeta: HarnessRecord | null;
    pausedApcResult: HarnessRecord | null;
    apcRunResult: HarnessRecord | null;
    contentsSeq: HarnessTransientSeq;
    activeRopeRoot: string;
    currentRound: number;
}
export declare function tryExecuteHarnessPlanCacheFastPath({ planCache, workspaceId, taskQuery, routineId, threadRole, domainPackId, topicScope, allowedConnectors, toolDeclarations, resolveToolDeclarations, bindPlanSlots, keyList, tracker, workerOffset, activeSharedBudget, contentsSeq, ropeStore, activeRopeRoot, pushContentTurn, effectiveExecuteCallBatch, activeSummary, activeFocusState, activeRecapGraph, activeContextIndex, activeCompactionState, stepMeta, repeatDetector, activeSpeculativeCache, traceSeq, isAborted, runCompaction, syncSeqAndRope, getLiveState, refreshRecapGraph, elisionTracker, readWorkspaceEpochSnapshot, scheduleOverlappedWorkspaceSync, onPlanCacheHit, onRoundCheckpoint, getLoopGuardState, getThunkStats, getSelfHealingSnapshot, }: {
    planCache: ReturnType<typeof createAgenticPlanCache>;
    workspaceId: string;
    taskQuery: string;
    routineId: string;
    threadRole: string;
    domainPackId: string;
    topicScope: string;
    allowedConnectors: string[];
    toolDeclarations: HarnessToolDecl[];
    resolveToolDeclarations: RunManagedToolLoopOptions['resolveToolDeclarations'];
    bindPlanSlots: RunManagedToolLoopOptions['bindPlanSlots'];
    keyList: string[];
    tracker: unknown;
    workerOffset: number;
    activeSharedBudget: RunManagedToolLoopOptions['sharedStepBudget'] | null;
    contentsSeq: HarnessTransientSeq;
    ropeStore: Parameters<typeof appendRopeItem>[0];
    activeRopeRoot: string;
    pushContentTurn: (turn: unknown) => void;
    effectiveExecuteCallBatch: (args: HarnessRecord) => Promise<HarnessBatchResult>;
    activeSummary: string;
    activeFocusState: unknown;
    activeRecapGraph: unknown;
    activeContextIndex: unknown;
    activeCompactionState: Record<string, unknown> | null;
    stepMeta: HarnessStepMeta;
    repeatDetector: unknown;
    activeSpeculativeCache: unknown;
    traceSeq: HarnessTransientSeq;
    isAborted: () => boolean;
    runCompaction: (stage: string) => Promise<unknown>;
    syncSeqAndRope: (seq: HarnessTransientSeq, ropeRoot: string) => void;
    getLiveState: () => {
        contentsSeq: HarnessTransientSeq;
        activeRopeRoot: string;
        activeSummary: string;
        activeRecapGraph: unknown;
        activeCompactionState: Record<string, unknown> | null;
    };
    refreshRecapGraph: () => unknown;
    elisionTracker: ReturnType<typeof createTurnCheckpointElisionTracker> | null;
    readWorkspaceEpochSnapshot: (refresh?: boolean) => Promise<WorkspaceStateEpochSnapshot | null>;
    scheduleOverlappedWorkspaceSync: (args: {
        roundNum: number;
        decision: {
            elideWorkspaceSnapshot?: boolean;
        } | null;
        preState: WorkspaceStateEpochSnapshot | null;
        postState: WorkspaceStateEpochSnapshot | null;
        calls: HarnessFunctionCall[];
    }) => void;
    onPlanCacheHit: RunManagedToolLoopOptions['onPlanCacheHit'];
    onRoundCheckpoint: RunManagedToolLoopOptions['onRoundCheckpoint'];
    getLoopGuardState: () => unknown;
    getThunkStats: () => unknown;
    getSelfHealingSnapshot: () => {
        selfHealingState: unknown;
        selfHealingStats: unknown;
    };
}): Promise<ApcFastPathResult>;
//# sourceMappingURL=harness-plan-cache.d.ts.map