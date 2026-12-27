import { createCscrRouter } from "./cascade-routers.js";
export * from "./cascade-routers.js";
export declare const DEFAULT_PRIMARY_TEXT_MODEL = "gemini-4-hydrogen";
export declare const DEFAULT_FALLBACK_TEXT_MODELS: string[];
export declare const FREE_TEXT_MODELS: string[];
export declare function isFreeTierGeminiModel(model: string): boolean;
export declare function isVertexExpressKey(apiKey: string): boolean;
export declare function resolveThinkingLevelForModel(requestedLevel: string, model: string): string;
export declare function collectGeminiApiKeys(env?: Record<string, unknown>): string[];
export declare function unwrapGeminiError(err: unknown): {
    code: number;
    statusText: string;
    message: string;
    errName: string;
};
export declare function formatGeminiError(err: unknown, fallback?: string): string;
export declare function isModelUnavailableError(err: unknown): boolean;
export declare function isTransientModelError(err: unknown): boolean;
export declare function isModelWideOverloadError(err: unknown): boolean;
export declare function isKeyAuthOrDisabledError(err: unknown): boolean;
export declare function shouldRotateGeminiKey(err: unknown): boolean;
export interface CascadeAttemptStep {
    model: string;
    isFallbackModel: boolean;
    isFallback: boolean;
    idx: number;
    apiKey: string;
    delayMs: number;
    proactiveRouted?: boolean;
    requestedPrimaryModel?: string;
}
export interface BuildTextModelAttemptSequenceOptions {
    keys?: string[];
    workerOffset?: number;
    preferredKeyIndex?: number;
    primaryModel?: string;
    fallbackModels?: string[];
    fallbackModel?: string;
    skippedModels?: Set<string> | Iterable<string>;
    cooldownPairs?: Set<string> | Iterable<string>;
    disabledKeys?: Set<number> | Iterable<number>;
}
export declare function buildTextModelAttemptSequence({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, }?: BuildTextModelAttemptSequenceOptions): CascadeAttemptStep[];
export declare function findNextCascadeIndex(attempts: CascadeAttemptStep[], currentPos: number, err: unknown, failedKeyIndices?: Set<number> | number[] | null): number;
/**
 * Stateful cooldown tracker designed to persist via SQLite `runtime_kv_state`
 * across Cloudflare Durable Object alarms/wake-ups and Express restarts.
 */
export interface CooldownTrackerState {
    preferredKeyIndex?: number;
    poolSignature?: string;
    unavailableModels?: Record<string, number>;
    overloadedFallbackModels?: Record<string, number>;
    pairCooldowns?: Record<string, number>;
    disabledKeyCooldowns?: Record<string, number>;
    updatedAtMs?: number;
}
export declare function createCooldownTracker({ initialState, persistFn, nowFn, unavailableModelTtlMs, overloadCooldownTtlMs, primaryOverloadCooldownTtlMs, keyQuotaCooldownTtlMs, disabledKeyCooldownTtlMs, }?: {
    initialState?: CooldownTrackerState | null;
    persistFn?: ((state: CooldownTrackerState) => void) | null;
    nowFn?: () => number;
    unavailableModelTtlMs?: number;
    overloadCooldownTtlMs?: number;
    primaryOverloadCooldownTtlMs?: number;
    keyQuotaCooldownTtlMs?: number;
    disabledKeyCooldownTtlMs?: number;
}): {
    syncKeys: (keys?: string[]) => void;
    loadState: (state: unknown) => void;
    toJSON: () => {
        preferredKeyIndex: number;
        poolSignature: string;
        unavailableModels: {
            [k: string]: number;
        };
        overloadedFallbackModels: {
            [k: string]: number;
        };
        pairCooldowns: {
            [k: string]: number;
        };
        disabledKeyCooldowns: {
            [k: string]: number;
        };
        updatedAtMs: number;
    };
    getPreferredKeyIndex: () => number;
    setPreferredKeyIndex: (idx: number) => void;
    getSkippedModels: () => Set<string>;
    getCooldownPairs: () => Set<string>;
    getDisabledKeySet: (keys?: string[] | null) => Set<number>;
    markKeyDisabled: (idx: number) => void;
    clearKeyDisabled: (idx: number) => void;
    markPairCooldown: (model: string, idx: number) => void;
    markModelUnavailable: (model: string) => void;
    markFallbackOverloaded: (model: string, ttlMs?: number) => void;
    markSuccess: (idx: number) => void;
    recordFailure: (step: CascadeAttemptStep, err: unknown, remainingAttempts?: CascadeAttemptStep[], requestDisabledKeys?: Set<number> | null) => void;
};
export interface PlanProactiveCascadeOptions extends BuildTextModelAttemptSequenceOptions {
    banditRouter?: ReturnType<typeof import('./cascade-routers.js').createPilotBanditRouter> | null;
    cscrRouter?: ReturnType<typeof createCscrRouter> | null;
    enableStepRoleRouting?: boolean;
    routingContext?: ReturnType<typeof import('./cascade-routers.js').extractRoutingContextVector> | null;
    qbatFeatures?: Record<string, unknown> | null;
    taskQuery?: string;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    toolCount?: number;
    threadRole?: string;
    quotaSummary?: Record<string, unknown> | null;
    quotaToday?: Record<string, unknown> | null;
    activeContents?: unknown[];
    traceSteps?: unknown[];
    toolDeclarations?: unknown[];
}
interface CascadeRoutingDecisionShape {
    selectedModel?: string;
    orderedModels?: string[];
    switchedFromPrimary?: boolean;
    decisionReason?: string;
    hardnessScore?: number;
    quotaPressure?: number;
    effectiveDual?: number;
    stepRole?: string | null;
    cscrMargin?: number;
    [key: string]: unknown;
}
/**
 * Proactive PILOT + ParetoBandit Cascade Planner.
 */
export declare function planProactiveModelCascade({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, banditRouter, cscrRouter, enableStepRoleRouting, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, activeContents, traceSteps, toolDeclarations, }?: PlanProactiveCascadeOptions): {
    selectedModel: string;
    requestedPrimaryModel: string;
    orderedModels: string[];
    attempts: CascadeAttemptStep[];
    routingDecision: CascadeRoutingDecisionShape | null;
    stepRole: "aggregation_synthesis" | "code_synthesis" | "error_recovery" | "general_reasoning" | "planning" | "schema_repair" | "tool_output_parsing" | null;
    stepRoleInfo: {
        stepRole: "aggregation_synthesis";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "schema_repair";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "error_recovery";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "code_synthesis";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "tool_output_parsing";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "planning";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | {
        stepRole: "general_reasoning";
        recommendedTier: string;
        allowDowngrade: boolean;
        forceEscalate: boolean;
        confidence: number;
        reason: string;
        diagnostics: {
            hasLastToolResponses: boolean;
            lastToolCount: number;
            lastToolNames: string[];
            lastToolOutputChars: number;
            lastTurnHadError: boolean;
            hasSchemaOrValidationErr: boolean;
            hasDeepLogicOrSecurityErr: boolean;
            hasCodeExecOrPatch: boolean;
            recentErrorRounds: number;
            totalToolCalls: number;
        };
    } | null;
    cscrDecision: {
        selectedModel: any;
        orderedModels: string[];
        switchedFromPrimary: boolean;
        stepRole: any;
        recommendedTier: any;
        reason: any;
        zPrompt: number[];
        margin: number;
        neighborCount: number;
        modelScores: {
            model: string;
            tier: string;
            unitCost: number;
            protoSim: number;
            knnTerm: number;
            roleBonus: number;
            costPenalty: number;
            cscrScore: number;
        }[];
        routingElapsedMs: number;
    } | null;
};
//# sourceMappingURL=gemini-cascade.d.ts.map