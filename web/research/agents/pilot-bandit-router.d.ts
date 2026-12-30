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
type LooseRecord = Record<string, unknown>;
interface SerializedArmState {
    model: string;
    tier: string;
    unitCost: number;
    priorQuality: number;
    A: number[];
    AInv: number[];
    b: number[];
    pulls: number;
    discountedPulls: number;
    successes: number;
    ewmaReward: number;
    ewmaErrorRate: number;
    ewmaLatencyMs: number;
    recent429Score: number;
    last429AtMs: number;
    lastUsedAtMs: number;
}
interface RoutingContextLike {
    vector: number[];
    hardnessScore: number;
    isFinalSynthesis?: boolean;
    isMidLoopToolRound?: boolean;
    quotaSnapshot?: QuotaPressureSnapshot;
    [key: string]: unknown;
}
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
    quotaSummary?: LooseRecord | null;
    quotaToday?: LooseRecord | null;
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
    qbatFeatures?: LooseRecord | null;
    taskQuery?: string;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    toolCount?: number;
    threadRole?: string;
    quotaSummary?: LooseRecord | null;
    quotaToday?: LooseRecord | null;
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
    initialState?: LooseRecord | null;
    persistFn?: ((state: LooseRecord) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_PILOT_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    selectModelCascade: ({ primaryModel, fallbackModels, skippedModels, routingContext, qbatFeatures, taskQuery, round, isFinalSynthesis, hasToolResults, promptChars, toolCount, threadRole, quotaSummary, quotaToday, stepRoleInfo, cscrDecision, }?: {
        primaryModel?: string;
        fallbackModels?: string[];
        skippedModels?: Iterable<string> | null;
        routingContext?: RoutingContextLike | null;
        qbatFeatures?: LooseRecord | null;
        taskQuery?: string;
        round?: number;
        isFinalSynthesis?: boolean;
        hasToolResults?: boolean;
        promptChars?: number;
        toolCount?: number;
        threadRole?: string;
        quotaSummary?: LooseRecord | null;
        quotaToday?: LooseRecord | null;
        stepRoleInfo?: {
            forceEscalate?: boolean;
            recommendedTier?: string;
            allowDowngrade?: boolean;
            stepRole?: string;
        } | null;
        cscrDecision?: {
            selectedModel?: string;
            [key: string]: unknown;
        } | null;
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
    recordOutcome: ({ model, ok, status, err, latencyMs, round, isFinalSynthesis, hasToolResults, promptChars, taskQuery, qbatFeatures, routingContext, contextVector, quotaSummary, quotaToday, unitCost, qualityScore, }?: {
        model?: string;
        ok?: boolean;
        status?: number;
        err?: unknown;
        latencyMs?: number;
        round?: number;
        isFinalSynthesis?: boolean;
        hasToolResults?: boolean;
        promptChars?: number;
        taskQuery?: string;
        qbatFeatures?: LooseRecord | null;
        routingContext?: RoutingContextLike | null;
        contextVector?: number[] | null;
        quotaSummary?: LooseRecord | null;
        quotaToday?: LooseRecord | null;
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
        lastDecision: LooseRecord | null;
        arms: Record<string, any>;
        config: {
            alpha: number;
            gamma: number;
            dualStepSize: number;
            proactiveQuotaThreshold: number;
            hardQueryThreshold: number;
        };
    };
    loadState: (raw: LooseRecord | null | undefined) => void;
    toJSON: () => {
        version: number;
        dim: number;
        lambdaDual: number;
        ewmaBurnRatio: number;
        totalDecisions: number;
        proactiveDowngrades: number;
        lastDecision: LooseRecord | null;
        arms: Record<string, SerializedArmState>;
        updatedAtMs: number;
    };
    reset: () => void;
};
export {};
//# sourceMappingURL=pilot-bandit-router.d.ts.map