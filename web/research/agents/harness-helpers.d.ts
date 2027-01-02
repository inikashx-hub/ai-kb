/**
 * Cohesive typed helpers extracted from `managed-agent-harness.ts` to keep
 * the main loop orchestrator concise, readable, and strictly typed (0 `any`).
 */
import { type RopeStore } from '../data/hashrope.js';
export interface HarnessTransientSeq {
    length: number;
    push: (...items: unknown[]) => unknown;
    toArray: () => unknown[];
    getStats: () => unknown;
    snapshot: () => HarnessTransientSeq;
    checkpoint: () => HarnessTransientSeq;
    freeze: () => HarnessTransientSeq;
    thaw: () => HarnessTransientSeq;
}
import { normalizeDtocState } from './agent-loop.js';
import { planProactiveModelCascade } from './gemini-cascade.js';
import { extractRoutingContextVector } from './cascade-routers.js';
import { consolidateFocusPhase } from './focus-compression.js';
export type HarnessRecord = Record<string, unknown>;
export interface HarnessToolDecl {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
    parametersJsonSchema?: unknown;
    [key: string]: unknown;
}
export interface HarnessFunctionCall {
    id?: string;
    name?: string;
    args?: HarnessRecord;
    fc?: HarnessFunctionCall;
    [key: string]: unknown;
}
export interface HarnessResponsePart {
    functionResponse?: {
        id?: string;
        name?: string;
        response?: {
            result?: unknown;
            worktreeEpoch?: unknown;
            sessionId?: unknown;
            [key: string]: unknown;
        };
    };
    [key: string]: unknown;
}
export interface HarnessTurn {
    role?: string;
    parts?: Array<{
        text?: string;
        functionCall?: HarnessFunctionCall;
        functionResponse?: HarnessResponsePart['functionResponse'];
        [key: string]: unknown;
    }>;
    [key: string]: unknown;
}
export interface HarnessAttemptStep {
    idx: number;
    model: string;
    provider?: string;
    baseUrl?: string;
    delayMs: number;
    isFallbackModel?: boolean;
    isEscalation?: boolean;
    turnRoutingTier?: string;
    turnRoutingReason?: string;
    [key: string]: unknown;
}
export interface HarnessBatchResult {
    paused?: boolean;
    pausedForApproval?: boolean;
    pausedForTakeover?: boolean;
    approval?: unknown;
    responseParts?: HarnessResponsePart[];
    traceSteps?: unknown[];
    dtocState?: unknown;
    [key: string]: unknown;
}
export interface HarnessGenResult {
    text?: string;
    functionCalls?: HarnessFunctionCall[];
    content?: HarnessTurn;
    usageMetadata?: unknown;
    [key: string]: unknown;
}
export interface HarnessStepMeta extends HarnessRecord {
    model: string;
    fallbackFrom: string;
    thinkingLevel: string;
    requestedThinkingLevel: string;
}
export interface HarnessPlanTemplateRecord {
    template?: {
        id?: string;
        [key: string]: unknown;
    } | null;
    created?: boolean;
    updated?: boolean;
    [key: string]: unknown;
}
export interface HarnessDynamicRouteResult {
    plan: ReturnType<typeof planProactiveModelCascade>;
    routingCtx: ReturnType<typeof extractRoutingContextVector> | null;
    decision: ReturnType<typeof planProactiveModelCascade>['routingDecision'];
    stepRoleInfo: ReturnType<typeof planProactiveModelCascade>['stepRoleInfo'];
    cscrDecision: ReturnType<typeof planProactiveModelCascade>['cscrDecision'];
    qbatFeatures: HarnessRecord | null;
    quotaSummary: HarnessRecord | null;
    quotaToday: HarnessRecord | null;
    promptChars: number;
}
export interface WorkspaceStateEpochSnapshot {
    ok?: boolean;
    workspaceId?: string;
    stateEpoch?: number;
    manifestHash?: string;
    fileCount?: number;
    lastSnapshotEpoch?: number;
    dirty?: boolean;
    sandboxStateEpoch?: number | null;
    sandboxManifestHash?: string;
    worktreeSessionId?: string;
    worktreeEpoch?: number;
}
export declare function parseNonNegativeIntEpoch(raw: unknown): number | null;
export declare function mergeWorkspaceStateEpoch(sandboxState: WorkspaceStateEpochSnapshot | null | undefined, worktreeState: {
    ok?: boolean;
    sessionId?: string;
    worktreeEpoch?: unknown;
} | null | undefined): WorkspaceStateEpochSnapshot | null;
export declare function evaluateManifestChanged(preWsState: WorkspaceStateEpochSnapshot | null | undefined, postWsState: WorkspaceStateEpochSnapshot | null | undefined, { worktreeEpochChanged }?: {
    worktreeEpochChanged?: boolean;
}): boolean | null;
export declare function clonePlainState<T>(val: T): T;
export declare const WRITE_FILE_EPOCH_TOOLS: Set<string>;
export declare function resolveWriteEpochToolCall(rawName: string, rawArgs: HarnessRecord): {
    toolName: string;
    args: HarnessRecord;
} | null;
export declare function isToolResultSuccess(part: HarnessResponsePart | undefined, wResult: unknown): boolean;
export declare function collectWorkerCallOutcomes({ workerCalls, workerResponseParts, preWtSid, observedFileEpochs, executedToolCallsForApc, }: {
    workerCalls: HarnessFunctionCall[];
    workerResponseParts: HarnessResponsePart[];
    preWtSid: string;
    observedFileEpochs: Record<string, number>;
    executedToolCallsForApc: Array<{
        toolName: string;
        args: HarnessRecord;
        result: unknown;
        ok: boolean;
    }>;
}): {
    roundMaxWorktreeEpoch: number | null;
    fileEpochUpdated: boolean;
};
export declare function detectWriteToolReportedOk(workerCalls: HarnessFunctionCall[], workerResponseParts: HarnessResponsePart[]): boolean;
export declare function executeHarnessDtocCalls({ dtocCalls, roundNum, dtocState, fetchArtifact, capabilityVars, runId, traceSeq, onDtocRestored, }: {
    dtocCalls: HarnessFunctionCall[];
    roundNum: number;
    dtocState: ReturnType<typeof normalizeDtocState>;
    fetchArtifact: ((artifactId: string, opts?: HarnessRecord) => Promise<unknown> | unknown) | null;
    capabilityVars: HarnessRecord | null;
    runId: string;
    traceSeq: HarnessTransientSeq;
    onDtocRestored: ((evt: HarnessRecord) => unknown) | null;
}): Promise<{
    dtocResponseParts: Map<HarnessFunctionCall, HarnessResponsePart>;
    dtocState: ReturnType<typeof normalizeDtocState>;
}>;
export declare function executeHarnessFocusCalls({ focusCalls, roundNum, protectedTailCount, focusState, contentsSeq, ropeStore, activeRopeRoot, activeSummary, activeRecapGraph, traceSeq, onFocusConsolidated, onContextCompacted, }: {
    focusCalls: HarnessFunctionCall[];
    roundNum: number;
    protectedTailCount: number;
    focusState: ReturnType<typeof consolidateFocusPhase>['focusState'];
    contentsSeq: HarnessTransientSeq;
    ropeStore: RopeStore;
    activeRopeRoot: string;
    activeSummary: string;
    activeRecapGraph: unknown;
    traceSeq: HarnessTransientSeq;
    onFocusConsolidated: ((evt: HarnessRecord) => unknown) | null;
    onContextCompacted: ((evt: HarnessRecord) => unknown) | null;
}): Promise<{
    focusResponseParts: Map<HarnessFunctionCall, HarnessResponsePart>;
    prunedThisBatch: boolean;
    focusState: ReturnType<typeof consolidateFocusPhase>['focusState'];
    contentsSeq: HarnessTransientSeq;
    activeRopeRoot: string;
}>;
export declare function resolveHarnessDynamicRoute({ roundNum, isFinalSynthesis, activeContents, toolCount, toolDeclarations, traceSteps, resolveRoutingContext, estimatePromptChars, taskQuery, qbatFeatures, quotaSummary, quotaToday, threadRole, keyList, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, skippedModels, cooldownPairs, disabledKeys, banditRouter, cscrRouter, enableStepRoleRouting, hasCscrRouter, routingMode, latencyMode, pinPrimaryModel, }: {
    roundNum?: number;
    isFinalSynthesis?: boolean;
    activeContents?: unknown[];
    toolCount?: number;
    toolDeclarations?: HarnessToolDecl[];
    traceSteps?: unknown[];
    resolveRoutingContext: ((args: HarnessRecord) => Promise<HarnessRecord | null> | HarnessRecord | null) | null;
    estimatePromptChars: (arr: unknown[]) => number;
    taskQuery: string;
    qbatFeatures: HarnessRecord | null;
    quotaSummary: HarnessRecord | null;
    quotaToday: HarnessRecord | null;
    threadRole: string;
    keyList: string[];
    workerOffset: number;
    preferredKeyIndex: number;
    primaryModel: string;
    fallbackModels: string[];
    skippedModels: NonNullable<Parameters<typeof planProactiveModelCascade>[0]>['skippedModels'];
    cooldownPairs: NonNullable<Parameters<typeof planProactiveModelCascade>[0]>['cooldownPairs'];
    disabledKeys: NonNullable<Parameters<typeof planProactiveModelCascade>[0]>['disabledKeys'];
    banditRouter: NonNullable<Parameters<typeof planProactiveModelCascade>[0]>['banditRouter'];
    cscrRouter: NonNullable<Parameters<typeof planProactiveModelCascade>[0]>['cscrRouter'];
    enableStepRoleRouting: boolean;
    hasCscrRouter: boolean;
    routingMode?: 'auto' | 'deterministic' | 'adaptive';
    latencyMode?: 'default' | 'interactive' | 'background_quality';
    pinPrimaryModel?: boolean;
}): Promise<HarnessDynamicRouteResult>;
//# sourceMappingURL=harness-helpers.d.ts.map