type RouterRecord = Record<string, unknown>;
interface QuotaSummaryLike {
    pct5hTotal?: number;
    pct24hTotal?: number;
    pct5hAutonomous?: number;
    pct24hAutonomous?: number;
    allowAutonomous?: boolean;
    tier?: string;
    [key: string]: unknown;
}
interface QuotaTodayLike {
    key_count?: number;
    keyCount?: number;
    counts?: Record<string, unknown>;
    exhausted?: Record<string, unknown>;
    rpm_429s?: Record<string, unknown>;
    [key: string]: unknown;
}
interface QbatFeaturesLike {
    valid?: boolean;
    ambiguityRatio?: number;
    hasFilter?: boolean;
    filterSelectivity?: number;
    sigmaNearZero?: boolean;
    [key: string]: unknown;
}
interface RoutingContextVectorResult {
    vector: number[];
    rawFeatures?: number[];
    hardnessScore: number;
    ambiguityRatio?: number;
    selectivityPressure?: number;
    quotaPressure?: number;
    quotaSnapshot?: QuotaPressureSnapshot;
    isFinalSynthesis?: boolean;
    isMidLoopToolRound?: boolean;
    round?: number;
    source?: string;
}
interface ToolResponsePartLike {
    functionResponse?: {
        name?: string;
        response?: {
            result?: RouterRecord;
            [key: string]: unknown;
        } | RouterRecord;
        [key: string]: unknown;
    };
    functionCall?: unknown;
    [key: string]: unknown;
}
interface RoutingTurnLike {
    parts?: ToolResponsePartLike[];
    [key: string]: unknown;
}
interface StepRoleDiagnostics {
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
}
interface StepRoleInfoLike {
    stepRole?: string;
    recommendedTier?: string;
    allowDowngrade?: boolean;
    forceEscalate?: boolean;
    confidence?: number;
    reason?: string;
    diagnostics?: StepRoleDiagnostics;
}
interface CscrScoreLike {
    model?: string;
    cscrScore?: number;
    [key: string]: unknown;
}
interface CscrDecisionLike {
    selectedModel?: string;
    modelScores?: CscrScoreLike[];
    [key: string]: unknown;
}
interface PersistedArmLike {
    A?: unknown[];
    AInv?: unknown[];
    b?: unknown[];
    pulls?: number;
    discountedPulls?: number;
    successes?: number;
    ewmaReward?: number;
    ewmaErrorRate?: number;
    ewmaLatencyMs?: number;
    recent429Score?: number;
    last429AtMs?: number;
    lastUsedAtMs?: number;
}
interface PersistedPilotStateLike {
    lambdaDual?: number;
    ewmaBurnRatio?: number;
    totalDecisions?: number;
    proactiveDowngrades?: number;
    lastDecision?: RouterRecord | null;
    arms?: Record<string, PersistedArmLike>;
}
interface PersistedCscrStateLike {
    totalRoutes?: number;
    roleDistribution?: Record<string, unknown>;
    prototypes?: Record<string, unknown>;
    experiences?: Array<{
        model?: string;
        stepRole?: string;
        z?: number[];
        reward?: number;
        ok?: boolean;
        atMs?: number;
    }>;
}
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
/**
 * Exact Gauss-Jordan inversion for small d x d (d = 8) SPD matrices.
 */
export declare function invertSpdMatrix(A: number[], dim: number, regLambda?: number): number[];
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
    quotaSummary?: QuotaSummaryLike | null;
    quotaToday?: QuotaTodayLike | null;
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
export declare function extractRoutingContextVector({ qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, quotaPressureSnapshot, }?: {
    qbatFeatures?: QbatFeaturesLike | null;
    taskQuery?: string;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    toolCount?: number;
    threadRole?: string;
    quotaSummary?: QuotaSummaryLike | null;
    quotaToday?: QuotaTodayLike | null;
    quotaPressureSnapshot?: QuotaPressureSnapshot | null;
}): {
    vector: number[];
    rawFeatures: number[];
    hardnessScore: number;
    ambiguityRatio: number;
    selectivityPressure: number;
    quotaPressure: number;
    quotaSnapshot: QuotaPressureSnapshot;
    isFinalSynthesis: boolean;
    isMidLoopToolRound: boolean;
    round: number;
    source: string;
};
/**
 * Create a persistent PILOT + ParetoBandit contextual bandit model router.
 */
export declare function createPilotBanditRouter({ initialState, persistFn, nowFn, config, armCatalog, }?: {
    initialState?: PersistedPilotStateLike | null;
    persistFn?: ((state: RouterRecord) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_PILOT_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    selectModelCascade: ({ primaryModel, fallbackModels, skippedModels, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, stepRoleInfo, cscrDecision, }?: {
        primaryModel?: string;
        fallbackModels?: string[];
        skippedModels?: Iterable<string> | null;
        routingContext?: RoutingContextVectorResult | null;
        qbatFeatures?: QbatFeaturesLike | null;
        taskQuery?: string;
        round?: number;
        isFinalSynthesis?: boolean;
        hasToolResults?: boolean;
        promptChars?: number;
        toolCount?: number;
        threadRole?: string;
        quotaSummary?: QuotaSummaryLike | null;
        quotaToday?: QuotaTodayLike | null;
        stepRoleInfo?: StepRoleInfoLike | null;
        cscrDecision?: CscrDecisionLike | null;
    }) => {
        selectedModel: string;
        orderedModels: string[];
        switchedFromPrimary: boolean;
        decisionReason: string;
        dualLambda: number;
        effectiveDual: number;
        knapsackBudget: number;
        quotaPressure: number;
        quotaTier: string;
        hardnessScore: number;
        isFinalSynthesis: boolean | undefined;
        vector: number[];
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
    recordOutcome: ({ model, ok, status, err, latencyMs, round, isFinalSynthesis, hasToolResults, promptChars, taskQuery, qbatFeatures, routingContext, contextVector, quotaSummary, quotaToday, unitCost, qualityScore, }: {
        model: string;
        ok?: boolean;
        status?: number;
        err?: {
            status?: number;
            statusCode?: number;
            message?: string;
        } | Error | null;
        latencyMs?: number;
        round?: number;
        isFinalSynthesis?: boolean;
        hasToolResults?: boolean;
        promptChars?: number;
        taskQuery?: string;
        qbatFeatures?: QbatFeaturesLike | null;
        routingContext?: RoutingContextVectorResult | null;
        contextVector?: number[] | null;
        quotaSummary?: QuotaSummaryLike | null;
        quotaToday?: QuotaTodayLike | null;
        unitCost?: number | null;
        qualityScore?: number | null;
    }) => {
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
        lastDecision: RouterRecord | null;
        arms: RouterRecord;
        config: {
            alpha: number;
            gamma: number;
            dualStepSize: number;
            proactiveQuotaThreshold: number;
            hardQueryThreshold: number;
        };
    };
    loadState: (raw: PersistedPilotStateLike | null | undefined) => void;
    toJSON: () => {
        version: number;
        dim: number;
        lambdaDual: number;
        ewmaBurnRatio: number;
        totalDecisions: number;
        proactiveDowngrades: number;
        lastDecision: RouterRecord | null;
        arms: RouterRecord;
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
export declare function inspectLastTurnToolSignals(activeContents?: RoutingTurnLike[]): {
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
export declare function classifyRoundStepRole({ round, activeContents, traceSteps, taskQuery, qbatFeatures, isFinalSynthesis, toolDeclarations, threadRole, }?: {
    round?: number;
    activeContents?: RoutingTurnLike[];
    traceSteps?: Array<{
        status?: string;
        round?: number;
        [key: string]: unknown;
    }>;
    taskQuery?: string;
    qbatFeatures?: QbatFeaturesLike | null;
    isFinalSynthesis?: boolean;
    toolDeclarations?: unknown[];
    threadRole?: string;
}): {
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
export declare function encodeStepPromptContrastive({ stepRole, round, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, diagnostics, }?: {
    stepRole?: string;
    round?: number;
    taskQuery?: string;
    qbatFeatures?: QbatFeaturesLike | null;
    isFinalSynthesis?: boolean;
    promptChars?: number;
    toolCount?: number;
    quotaPressure?: number;
    diagnostics?: StepRoleDiagnostics | null;
}): number[];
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
    initialState?: PersistedCscrStateLike | null;
    persistFn?: ((state: RouterRecord) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_CSCR_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    routeStep: ({ primaryModel, fallbackModels, skippedModels, stepRoleInfo, round, activeContents, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, threadRole, toolDeclarations, }?: {
        primaryModel?: string;
        fallbackModels?: string[];
        skippedModels?: Iterable<string> | null;
        stepRoleInfo?: StepRoleInfoLike | null;
        round?: number;
        activeContents?: RoutingTurnLike[];
        taskQuery?: string;
        qbatFeatures?: QbatFeaturesLike | null;
        isFinalSynthesis?: boolean;
        promptChars?: number;
        toolCount?: number;
        quotaPressure?: number;
        threadRole?: string;
        toolDeclarations?: unknown[];
    }) => {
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
    };
    recordContrastiveOutcome: ({ model, zPrompt, stepRole, ok, latencyMs, qualityScore, }: {
        model: string;
        zPrompt?: number[] | null;
        stepRole?: string;
        ok?: boolean;
        latencyMs?: number;
        qualityScore?: number | null;
    }) => {
        model: string;
        stepRole: string;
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
    loadState: (raw: PersistedCscrStateLike | null | undefined) => void;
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
export {};
//# sourceMappingURL=cascade-routers.d.ts.map