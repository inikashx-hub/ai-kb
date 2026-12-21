/**
 * Pure-ESM PILOT + ParetoBandit Quota-Paced Contextual Bandit Model Router.
 */
export declare const PILOT_ROUTER_VERSION = 1;
export declare const PILOT_CONTEXT_DIM = 8;
export interface PilotArmDefinition {
    model: string;
    tier: string;
    unitCost: number;
    priorQuality: number;
    latencyPriorMs: number;
    supportsXHigh: boolean;
    isFallback: boolean;
}
export declare const DEFAULT_PILOT_ARMS: PilotArmDefinition[];
export declare const DEFAULT_PILOT_CONFIG: {
    alpha: number;
    lambda: number;
    gamma: number;
    dualStepSize: number;
    maxDual: number;
    targetBurnRate: number;
    proactiveQuotaThreshold: number;
    criticalQuotaThreshold: number;
    hardQueryThreshold: number;
    easyQueryThreshold: number;
    errorPenaltyWeight: number;
    latencyScaleMs: number;
    dailyPerKeyFrontierSoftCap: number;
    dailyPerKeyTotalSoftCap: number;
};
/**
 * Exact Sherman-Morrison rank-1 update with optional ParetoBandit geometric forgetting.
 */
export declare function shermanMorrisonRankOneUpdate(invMatrix: number[], vec: number[], forgettingGamma?: number, regLambda?: number): number[];
/**
 * Exact Gauss-Jordan linear solve for small d x d (d = 8) SPD matrices.
 */
export declare function solveLinearSystem(A: number[], b: number[]): number[];
export declare function normalizeModelTierInfo(model: string, catalog?: PilotArmDefinition[]): PilotArmDefinition;
export interface QuotaPressureSnapshot {
    pressure: number;
    rollingPressure: number;
    autonomousPressure: number;
    todayPressure: number;
    isTight: boolean;
    isCritical: boolean;
    tier: string;
    allowAutonomous: boolean;
    exhaustedModels: string[];
    rpm429Counts: Record<string, number>;
}
/**
 * Combine workspace rolling quotaSummary and tracker/quota_today.json counts
 * into a single normalized [0, 1] quota pressure snapshot.
 */
export declare function computeQuotaPressureSnapshot({ quotaSummary, quotaToday, policy, }?: {
    quotaSummary?: any;
    quotaToday?: any;
    policy?: Partial<typeof DEFAULT_PILOT_CONFIG>;
}): QuotaPressureSnapshot;
/**
 * Lexical/structural fallback hardness estimator when QBAT D_1(q)/sigma(q) features
 * have not been extracted yet.
 */
export declare function estimateLexicalQueryHardness(taskQuery?: string, { promptChars, toolCount }?: {
    promptChars?: number | undefined;
    toolCount?: number | undefined;
}): {
    hardnessScore: number;
    ambiguityRatio: number;
    source: string;
};
/**
 * Build the normalized d=8 contextual feature vector x in R^8 for LinUCB & ParetoBandit.
 */
export declare function extractRoutingContextVector({ qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, quotaPressureSnapshot, }?: any): {
    vector: number[];
    rawFeatures: any[];
    hardnessScore: number;
    ambiguityRatio: number;
    selectivityPressure: number;
    quotaPressure: any;
    quotaSnapshot: any;
    isFinalSynthesis: boolean;
    isMidLoopToolRound: boolean;
    round: number;
    source: string;
};
/**
 * Create a persistent PILOT + ParetoBandit contextual bandit model router.
 */
export declare function createPilotBanditRouter({ initialState, persistFn, nowFn, config, armCatalog, }?: {
    initialState?: any;
    persistFn?: ((state: any) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_PILOT_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    selectModelCascade: ({ primaryModel, fallbackModels, skippedModels, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, stepRoleInfo, cscrDecision, }?: any) => {
        selectedModel: any;
        orderedModels: string[];
        switchedFromPrimary: boolean;
        decisionReason: string;
        dualLambda: number;
        effectiveDual: number;
        knapsackBudget: number;
        quotaPressure: number;
        quotaTier: string;
        hardnessScore: any;
        isFinalSynthesis: any;
        vector: any;
        armScores: {
            model: string;
            tier: string;
            unitCost: number;
            qualityUcb: number;
            blendedMean: number;
            ucbBonus: number;
            cscrAffinity: number;
            budgetPenalty: number;
            reliabilityPenalty: number;
            scalarizedScore: number;
            ewmaLatencyMs: number;
            ewmaErrorRate: number;
            pulls: number;
        }[];
    };
    recordOutcome: ({ model, ok, status, err, latencyMs, round, isFinalSynthesis, hasToolResults, promptChars, taskQuery, qbatFeatures, routingContext, contextVector, quotaSummary, quotaToday, unitCost, qualityScore, }?: any) => {
        model: string;
        reward: number;
        dualLambda: number;
        ewmaBurnRatio: number;
        ewmaErrorRate: number;
        ewmaLatencyMs: number;
        pulls: number;
    } | null;
    getTelemetry: () => {
        version: number;
        dualLambda: number;
        ewmaBurnRatio: number;
        totalDecisions: number;
        proactiveDowngrades: number;
        lastDecision: any;
        arms: Record<string, any>;
        config: {
            alpha: number;
            gamma: number;
            dualStepSize: number;
            proactiveQuotaThreshold: number;
            hardQueryThreshold: number;
        };
    };
    loadState: (raw: any) => void;
    toJSON: () => {
        version: number;
        dim: number;
        lambdaDual: number;
        ewmaBurnRatio: number;
        totalDecisions: number;
        proactiveDowngrades: number;
        lastDecision: any;
        arms: Record<string, any>;
        updatedAtMs: number;
    };
    reset: () => void;
};
/**
 * Pure-ESM Router-R1 (arXiv:2506.09033) & CSCR Cost-Aware Contrastive Routing (arXiv:2508.12491).
 */
export declare const CSCR_ROUTER_VERSION = 1;
export declare const CSCR_DIM = 12;
export declare const STEP_ROLES: Readonly<{
    readonly PLANNING: 'planning';
    readonly CODE_SYNTHESIS: 'code_synthesis';
    readonly TOOL_OUTPUT_PARSING: 'tool_output_parsing';
    readonly SCHEMA_REPAIR: 'schema_repair';
    readonly ERROR_RECOVERY: 'error_recovery';
    readonly AGGREGATION_SYNTHESIS: 'aggregation_synthesis';
    readonly GENERAL_REASONING: 'general_reasoning';
}>;
export declare const DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES: Record<string, number[]>;
export declare const DEFAULT_CSCR_CONFIG: {
    kNeighbors: number;
    maxExperiences: number;
    contrastiveTemp: number;
    costPenaltyWeight: number;
    knnWeight: number;
    protoLearningRate: number;
};
export declare function l2Normalize(vec: number[]): number[];
export declare function cosineSimilarity(a: number[], b: number[]): number;
/**
 * Extract recent tool response diagnostics from conversation turns.
 */
export declare function inspectLastTurnToolSignals(activeContents?: any[]): {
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
/**
 * Router-R1 Step-Role Classifier.
 */
export declare function classifyRoundStepRole({ round, activeContents, traceSteps, taskQuery, qbatFeatures, isFinalSynthesis, toolDeclarations, threadRole, }?: any): {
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
};
/**
 * CSCR Prompt Contrastive Encoder:
 * Encodes the current round step into the shared R^12 L2-normalized embedding space.
 */
export declare function encodeStepPromptContrastive({ stepRole, round, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, diagnostics, }?: any): number[];
interface CscrExperience {
    model: string;
    stepRole: string;
    z: number[];
    reward: number;
    ok: boolean;
    atMs: number;
}
/**
 * Create a persistent CSCR Cost-Aware Contrastive Router.
 */
export declare function createCscrRouter({ initialState, persistFn, nowFn, config, armCatalog, }?: {
    initialState?: any;
    persistFn?: ((state: any) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_CSCR_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    routeStep: ({ primaryModel, fallbackModels, skippedModels, stepRoleInfo, round, activeContents, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, threadRole, toolDeclarations, }?: any) => {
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
    };
    recordContrastiveOutcome: ({ model, zPrompt, stepRole, ok, latencyMs, qualityScore, }?: any) => {
        model: string;
        stepRole: any;
        reward: number;
        experienceCount: number;
    } | null;
    getTelemetry: () => {
        version: number;
        dim: number;
        totalRoutes: number;
        experienceCount: number;
        roleDistribution: {
            [x: string]: number;
        };
        prototypes: {
            [k: string]: number[];
        };
    };
    loadState: (raw: any) => void;
    toJSON: () => {
        version: number;
        dim: number;
        totalRoutes: number;
        roleDistribution: {
            [x: string]: number;
        };
        prototypes: {
            [k: string]: number[];
        };
        experiences: CscrExperience[];
        updatedAtMs: number;
    };
    reset: () => void;
};
/**
 * Pure-ESM Gemini Key Cascade, Error Classifier, Persisted Cooldown Tracker,
 * and PILOT/ParetoBandit Proactive Quota-Paced Cascade Planner.
 */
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
export {};
//# sourceMappingURL=gemini-cascade.d.ts.map