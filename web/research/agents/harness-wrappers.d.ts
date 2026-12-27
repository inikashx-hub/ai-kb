import { type SpeculativeToolCacheEntry } from "./speculative-tool-cache.js";
import { createSelfHealingController, type JsonSchemaLike, type ToolFailureDiagnostic } from "./self-healing.js";
type UnknownRecord = Record<string, unknown>;
interface ToolFunctionCall {
    id?: string;
    name?: string;
    args?: unknown;
    [key: string]: unknown;
}
interface ToolCallEntry {
    fc?: ToolFunctionCall;
    id?: string;
    name?: string;
    args?: unknown;
    [key: string]: unknown;
}
interface FunctionResponsePart {
    functionResponse?: {
        id?: string;
        name?: string;
        response?: {
            result?: unknown;
            [key: string]: unknown;
        };
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
interface ToolDeclarationLike extends JsonSchemaLike {
    name?: string;
    accessLevel?: unknown;
    annotations?: {
        readOnlyHint?: boolean;
        destructiveHint?: boolean;
    };
}
interface BatchExecutionParams {
    calls?: ToolCallEntry[];
    round?: number;
    isFirstResumed?: boolean;
    forceDecision?: unknown;
    completedResponseParts?: FunctionResponsePart[];
    speculativeCache?: SpeculativeCacheLike | null;
    [key: string]: unknown;
}
interface BatchExecutionResult {
    paused?: boolean;
    responseParts?: FunctionResponsePart[];
    traceSteps?: unknown[];
    selfHealingStats?: unknown;
    selfHealingState?: unknown;
    [key: string]: unknown;
}
type ExecuteCallBatchFn = (params: BatchExecutionParams) => Promise<BatchExecutionResult>;
type SelfHealingControllerLike = ReturnType<typeof createSelfHealingController>;
interface SpeculativeCacheLike {
    registerPrefetchPromise: (ws: string, toolName: string, args: UnknownRecord, loader: () => Promise<UnknownRecord | null>) => unknown;
    awaitOrGet: (ws: string, toolName: string, args: UnknownRecord) => Promise<{
        hit?: boolean;
        entry?: SpeculativeToolCacheEntry | null;
    } | null>;
    set: (ws: string, toolName: string, args: UnknownRecord, value: UnknownRecord) => unknown;
    invalidateWorkspaceNamespace: (ws: string, toolName: string) => unknown;
}
export declare function inferDefaultToolAccessLevel(toolName?: string, toolMeta?: {
    accessLevel?: unknown;
    annotations?: {
        readOnlyHint?: boolean;
        destructiveHint?: boolean;
    };
} | null): 'read' | 'write';
export declare function wrapExecuteCallBatchWithSelfHealing({ executeCallBatch, controller, toolDeclarations, resolveToolDeclarations, resolveToolAccessLevel, refreshDriftedSchemaFn, repairArgsWithModelFn, isAborted, abortSignal, sleepFn, onSelfHealingEvent, onSchemaDriftDetected, }: {
    executeCallBatch: ExecuteCallBatchFn;
    controller?: SelfHealingControllerLike | null;
    toolDeclarations?: ToolDeclarationLike[];
    resolveToolDeclarations?: ((ctx: {
        round: number;
    }) => Promise<ToolDeclarationLike[] | null | undefined> | ToolDeclarationLike[] | null | undefined) | null;
    resolveToolAccessLevel?: ((toolName: string, fc: ToolFunctionCall, rawEntry: ToolCallEntry) => string) | null;
    refreshDriftedSchemaFn?: ((ctx: {
        toolName: string;
        connectorId: string;
        diagnostic: ToolFailureDiagnostic;
        currentSchema: JsonSchemaLike | null;
    }) => Promise<{
        schema?: JsonSchemaLike | null;
    } | null | undefined> | {
        schema?: JsonSchemaLike | null;
    } | null | undefined) | null;
    repairArgsWithModelFn?: ((ctx: {
        toolName: string;
        args: unknown;
        schema: JsonSchemaLike | null;
        diagnostic: ToolFailureDiagnostic;
        remainingTokens: number;
    }) => Promise<{
        args?: unknown;
        tokensUsed?: number;
    } | null | undefined> | {
        args?: unknown;
        tokensUsed?: number;
    } | null | undefined) | null;
    isAborted?: () => boolean;
    abortSignal?: AbortSignal | null;
    sleepFn?: ((ms: number) => Promise<void>) | null;
    onSelfHealingEvent?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
    onSchemaDriftDetected?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
}): (batchParams?: BatchExecutionParams) => Promise<BatchExecutionResult>;
export declare function wrapExecuteCallBatchWithSpeculativeCache({ executeCallBatch, speculativeCache, workspaceId, executePrefetchRead, isAborted, onSpeculativeCacheHit, onSpeculativePrefetch, getSelfHealingSnapshot, }: {
    executeCallBatch: ExecuteCallBatchFn;
    speculativeCache?: SpeculativeCacheLike | null;
    workspaceId?: string;
    executePrefetchRead?: ((ctx: {
        toolName: string;
        args: UnknownRecord;
        workspaceId: string;
        parentToolName: string;
        reason: string;
        round: number;
    }) => Promise<UnknownRecord | null | undefined>) | null;
    isAborted?: () => boolean;
    onSpeculativeCacheHit?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
    onSpeculativePrefetch?: ((event: UnknownRecord) => unknown) | null;
    getSelfHealingSnapshot?: (() => {
        selfHealingStats?: unknown;
        selfHealingState?: unknown;
    }) | null;
}): ExecuteCallBatchFn;
export declare const FOCUS_TRIGGER_TOOL_RE: RegExp;
export declare function normalizeHarnessInputTurns(contents?: unknown): unknown;
export declare function mergeHarnessToolDeclarations({ decls, enableFocusTools, enableDtocTools, hasFocusState, hasDtocEntries, hasFetchArtifact, }: {
    decls?: Array<{
        name?: string;
        [key: string]: unknown;
    }>;
    enableFocusTools?: boolean | "always" | "auto";
    enableDtocTools?: boolean | "always" | "auto";
    hasFocusState?: boolean;
    hasDtocEntries?: boolean;
    hasFetchArtifact?: boolean;
}): {
    [key: string]: unknown;
    name?: string;
}[];
export declare function estimateHarnessPromptChars(systemInstruction?: string, arr?: unknown[]): number;
export declare function buildManagedLoopStepMeta({ targetStep, primaryModel, requestedLevel, decision, extraPlan, }: {
    targetStep: {
        model: string;
    };
    primaryModel: string;
    requestedLevel: string;
    decision?: {
        switchedFromPrimary?: boolean;
        decisionReason?: string;
        hardnessScore?: number;
        quotaPressure?: number;
        effectiveDual?: number;
    } | null;
    extraPlan?: {
        stepRole?: string | null;
        stepRoleInfo?: {
            reason?: string;
        } | null;
        cscrDecision?: {
            margin?: number | null;
        } | null;
    } | null;
}): {
    model: string;
    fallbackFrom: string;
    thinkingLevel: string;
    requestedThinkingLevel: string;
    proactiveRouted?: boolean | undefined;
    routingReason?: string | undefined;
    routingHardness?: number | undefined;
    routingQuotaPressure?: number | undefined;
    routingDualLambda?: number | undefined;
    stepRole?: string | undefined;
    stepRoleReason?: string | undefined;
    cscrMargin?: number | null | undefined;
};
export {};
//# sourceMappingURL=harness-wrappers.d.ts.map