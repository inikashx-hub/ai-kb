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
//# sourceMappingURL=pilot-bandit-router.d.ts.map