/**
 * Pure-ESM Gemini Key Cascade, Error Classifier, Persisted Cooldown Tracker,
 * and PILOT/ParetoBandit Proactive Quota-Paced Cascade Planner.
 */
import { DEFAULT_PILOT_ARMS, DEFAULT_PILOT_CONFIG, computeQuotaPressureSnapshot, createPilotBanditRouter, extractRoutingContextVector } from './pilot-bandit-router.js';
import { CSCR_DIM, CSCR_ROUTER_VERSION, DEFAULT_CSCR_CONFIG, STEP_ROLES, classifyRoundStepRole, createCscrRouter, encodeStepPromptContrastive, inspectLastTurnToolSignals } from './router-r1-cscr.js';
export declare const DEFAULT_PRIMARY_TEXT_MODEL = "gemini-4-hydrogen";
export declare const DEFAULT_FALLBACK_TEXT_MODELS: string[];
export declare const FREE_TEXT_MODELS: string[];
export declare function isFreeTierGeminiModel(model: string): boolean;
export declare function isVertexExpressKey(apiKey: string): boolean;
export declare function resolveThinkingLevelForModel(requestedLevel: string, model: string): string;
export declare function collectGeminiApiKeys(env?: Record<string, any>): string[];
export declare function unwrapGeminiError(err: any): {
    code: number;
    statusText: string;
    message: string;
    errName: string;
};
export declare function formatGeminiError(err: any, fallback?: string): string;
export declare function isModelUnavailableError(err: any): boolean;
export declare function isTransientModelError(err: any): boolean;
export declare function isModelWideOverloadError(err: any): boolean;
export declare function isKeyAuthOrDisabledError(err: any): boolean;
export declare function shouldRotateGeminiKey(err: any): boolean;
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
export declare function buildTextModelAttemptSequence({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, }?: any): CascadeAttemptStep[];
export declare function findNextCascadeIndex(attempts: CascadeAttemptStep[], currentPos: number, err: any, failedKeyIndices?: Set<number> | number[] | null): number;
/**
 * Stateful cooldown tracker designed to persist via SQLite `runtime_kv_state`
 * across Cloudflare Durable Object alarms/wake-ups and Express restarts.
 */
export declare function createCooldownTracker({ initialState, persistFn, nowFn, unavailableModelTtlMs, overloadCooldownTtlMs, keyQuotaCooldownTtlMs, disabledKeyCooldownTtlMs, }?: {
    initialState?: any;
    persistFn?: ((state: any) => void) | null;
    nowFn?: () => number;
    unavailableModelTtlMs?: number;
    overloadCooldownTtlMs?: number;
    keyQuotaCooldownTtlMs?: number;
    disabledKeyCooldownTtlMs?: number;
}): {
    syncKeys: (keys?: string[]) => void;
    loadState: (state: any) => void;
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
    markFallbackOverloaded: (model: string) => void;
    markSuccess: (idx: number) => void;
    recordFailure: (step: CascadeAttemptStep, err: any, remainingAttempts?: CascadeAttemptStep[], requestDisabledKeys?: Set<number> | null) => void;
};
/**
 * Proactive PILOT + ParetoBandit Cascade Planner.
 */
export declare function planProactiveModelCascade({ keys, workerOffset, preferredKeyIndex, primaryModel, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, banditRouter, cscrRouter, enableStepRoleRouting, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, activeContents, traceSteps, toolDeclarations, }?: any): {
    selectedModel: any;
    requestedPrimaryModel: any;
    orderedModels: any;
    attempts: CascadeAttemptStep[];
    routingDecision: any;
    stepRole: any;
    stepRoleInfo: any;
    cscrDecision: any;
};
export { DEFAULT_PILOT_ARMS, DEFAULT_PILOT_CONFIG, computeQuotaPressureSnapshot, createPilotBanditRouter, extractRoutingContextVector, CSCR_DIM, CSCR_ROUTER_VERSION, DEFAULT_CSCR_CONFIG, STEP_ROLES, classifyRoundStepRole, createCscrRouter, encodeStepPromptContrastive, inspectLastTurnToolSignals, };
//# sourceMappingURL=gemini-cascade.d.ts.map