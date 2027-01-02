import { createCscrRouter } from "./cascade-routers.js";
import { computeQuotaPressureSnapshot, type QuotaPressureSnapshot } from "./quota-pressure.js";
import { accumulateUsageMetadata, detectProviderForModel } from "./gemini-usage.js";
export { computeQuotaPressureSnapshot, type QuotaPressureSnapshot, accumulateUsageMetadata, detectProviderForModel, };
export declare const DEFAULT_PRIMARY_TEXT_MODEL = "gemini-helium";
export declare const DEFAULT_FALLBACK_TEXT_MODELS: string[];
export declare const FREE_TEXT_MODELS: string[];
export declare const INTERACTIVE_FAST_TEXT_MODELS: string[];
export declare const DEFAULT_INTERACTIVE_ATTEMPT_TIMEOUT_MS = 12000;
export declare const DEFAULT_FRONTIER_ATTEMPT_TIMEOUT_MS = 35000;
export declare const MIN_THINKING_OUTPUT_TOKENS = 256;
export declare function getInteractiveFastPathModels(skippedModels?: Set<string> | Iterable<string>): string[];
export declare function isFreeTierGeminiModel(model: string): boolean;
export declare function isVertexExpressKey(apiKey: string): boolean;
export declare function resolveThinkingLevelForModel(requestedLevel: string, model: string): string;
export declare function resolveThinkingPolicyForModel(requestedLevel: string, model: string): {
    requestedLevel: string;
    effectiveLevel: string;
    adjusted: boolean;
    reason: string;
};
/**
 * Guard against thinking-token starvation on short outputs (e.g., maxOutputTokens: 16 returning text: "").
 * For short MINIMAL/LOW classifier or probe calls on Flash/Flash-Lite, disables thinking budget (0).
 * Otherwise enforces a minimum output token floor so visible answer tokens are not starved.
 */
export declare function resolveThinkingConfigForModel({ requestedLevel, model, maxOutputTokens, shortTask, }?: {
    requestedLevel?: string;
    model?: string;
    maxOutputTokens?: number;
    shortTask?: boolean;
}): {
    thinkingLevel: string;
    thinkingBudget?: number;
    maxOutputTokens?: number;
    adjusted: boolean;
    reason: string;
};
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
    [key: string]: unknown;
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
    retrySingleKeyPrimary?: boolean;
}
export declare function buildTextModelAttemptSequence({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, retrySingleKeyPrimary, }?: BuildTextModelAttemptSequenceOptions): CascadeAttemptStep[];
export declare function findNextCascadeIndex(attempts: CascadeAttemptStep[], currentPos: number, err: unknown, failedKeyIndices?: Set<number> | number[] | null): number;
/**
 * Shared failure transition for server cascade callers:
 * - Delegates cooldown bookkeeping to `tracker.recordFailure(...)` (preserving primary/fallback/404/403/429 semantics).
 * - On the first model-wide overload (`503`/`504`/timeout) of the primary model, puts the primary model on
 *   cooldown and jumps directly to the next fallback model instead of stalling on remaining keys of the same model.
 * - Falls back to `findNextCascadeIndex` for key-specific errors (`429`/`401`/`403`), `404`, fallback models,
 *   or when no alternate model remains.
 */
export declare function advanceCascadeOnFailure({ attempts, currentPos, err, tracker, requestDisabledKeys, primaryOverloadCooldownTtlMs, }: {
    attempts: CascadeAttemptStep[];
    currentPos: number;
    err: unknown;
    tracker: Pick<ReturnType<typeof createCooldownTracker>, 'recordFailure' | 'markFallbackOverloaded' | 'setPreferredKeyIndex'>;
    requestDisabledKeys: Set<number>;
    primaryOverloadCooldownTtlMs?: number;
}): number;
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
    routingMode?: 'auto' | 'deterministic' | 'adaptive';
    latencyMode?: 'default' | 'interactive' | 'background_quality';
    pinPrimaryModel?: boolean;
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
 * Lean single-user deterministic cascade policy (replaces online LinUCB/CSCR math on hot path).
 * - Preserves frontier/primary for final synthesis, planning, code tasks, or error recovery (unless quota is nearly exhausted).
 * - Routes routine intermediate tool-output/JSON parsing rounds to the fast fallback when available.
 */
export declare function selectDeterministicModelCascade({ primaryModel, fallbackModels, skippedModels, round, isFinalSynthesis, hasToolResults, quotaPressure, stepRole, hasErrorSignal, latencyMode, pinPrimaryModel, }: {
    primaryModel?: string;
    fallbackModels?: string[];
    skippedModels?: unknown;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    quotaPressure?: number;
    stepRole?: string | null;
    hasErrorSignal?: boolean;
    latencyMode?: 'default' | 'interactive' | 'background_quality';
    pinPrimaryModel?: boolean;
}): {
    selectedModel: string;
    orderedModels: string[];
    switchedFromPrimary: boolean;
    decisionReason: string;
    stepRole: string;
    quotaPressure: number;
};
/**
 * Proactive Cascade Planner (supports deterministic single-user policy or optional bandit/CSCR routers).
 */
export declare function planProactiveModelCascade({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, routingMode, latencyMode, pinPrimaryModel, banditRouter, cscrRouter, enableStepRoleRouting, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, activeContents, traceSteps, toolDeclarations, }?: PlanProactiveCascadeOptions): {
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
        selectedModel: string;
        orderedModels: string[];
        switchedFromPrimary: boolean;
        stepRole: string | undefined;
        recommendedTier: string | undefined;
        reason: string | undefined;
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