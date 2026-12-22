/**
 * QBAT (Query-Based Budget Autotuning) Core.
 * Implements hardness feature extraction, heuristic predictor, role-aware policy resolution,
 * Algorithm 1 DP & consistency threshold solvers, sample curve fitting, early probing
 * termination, and drift/AeroSketch correlation diagnostics.
 */
export declare const QBAT_MODES: readonly ['auto', 'performance', 'consistency'];
export declare const QBAT_DEFAULT_TARGET_RECALL = 0.95;
import type { KtQueryProfile } from './search/knowledge-tracing.js';
export interface QbatResidualSearchBudget {
    forceRound2: boolean;
    maxRounds: number;
    extraSubQueries: number;
    extraMaxHits: number;
    reason: string;
}
export interface QbatKtAllocationSummary {
    matched: boolean;
    primaryTopicKey: string;
    primaryTopic: string;
    recommendedMode: 'fast' | 'balanced' | 'deep';
    hasHighConfMistake: boolean;
    prerequisitePenalty: number;
    maxUrgency: number;
    minEffectiveMastery: number;
    boostFactor: number;
    triggeredByPrereqs: string[];
    reason: string;
}
export interface QbatProfile {
    a: number;
    b: number;
    c: number;
    minBudget: number;
    maxBudget: number;
}
export interface QbatEarlyTerminationConfig {
    enabled: boolean;
    minProbeCount: number;
    waveStep: number;
    maxHeadroomEpsilon: number;
    plateauDelta: number;
    maxPlateauWaves: number;
    lowSelectivityFloor: number;
    minSaturationScore: number;
    estimatedRefinementSavingsPct?: number;
}
export interface QbatConfig {
    enabled: boolean;
    mode: string;
    targetRecall: number;
    pLow: number;
    pHigh: number;
    initialCandidateN: number;
    driftThreshold: number;
    profiles: {
        performance: QbatProfile;
        consistency: QbatProfile;
    };
    earlyTermination: QbatEarlyTerminationConfig;
    calibratedAt: string | null;
    sampleCount: number;
    baselineComparison: Record<string, any> | null;
    driftBaseline: {
        meanAmbiguity: number;
        stdAmbiguity: number;
        meanSelectivity?: number;
        sampleCount: number;
    } | null;
}
export declare const DEFAULT_QBAT_CONFIG: Readonly<QbatConfig>;
export declare function normalizeQbatConfig(raw?: any): QbatConfig;
export declare function resolveQbatPolicyForRole(rawConfig?: any, role?: string): {
    enabled: boolean;
    modeConfigured: string;
    modeUsed: string;
    role: string;
    targetRecall: number;
    pLow: number;
    pHigh: number;
    profile: QbatProfile;
    isSideOrFilter: boolean;
};
export declare function extractQueryHardnessFeatures({ distances, similarities, lexicalScores, pLow, pHigh, initialCandidateN, filterSelectivity, hasFilter, predicateCount, }?: {
    distances?: number[] | null;
    similarities?: number[] | null;
    lexicalScores?: number[] | null;
    pLow?: number;
    pHigh?: number;
    initialCandidateN?: number;
    filterSelectivity?: number | null;
    hasFilter?: boolean;
    predicateCount?: number;
}): {
    valid: boolean;
    source: string;
    candidateCount: number;
    d1Raw: number;
    meanDist: number;
    d1Norm: number;
    sigmaTrimmed: number;
    sigmaFull: number;
    rawAmbiguityRatio: number;
    ambiguityRatio: number;
    sigmaNearZero: boolean;
    rankLow: number;
    rankHigh: number;
    filterSelectivity: number;
    hasFilter: boolean;
    predicateCount: number;
    filterMultiplier: number;
};
export declare function predictQbatBudget(features?: any, policyOrProfile?: any): {
    rawPredicted: number;
    predictedBudget: number;
    minBudget: number;
    maxBudget: number;
    hardnessScore: number;
    clampedToMax: boolean;
};
export declare function allocateSearchAndContextBudgets({ features, config, role, baseSearchParams, baseContextParams, knowledgeTracing, }?: {
    features?: any;
    config?: any;
    role?: string;
    baseSearchParams?: Record<string, any>;
    baseContextParams?: Record<string, any>;
    knowledgeTracing?: KtQueryProfile | null;
}): {
    policy: {
        enabled: boolean;
        modeConfigured: string;
        modeUsed: string;
        role: string;
        targetRecall: number;
        pLow: number;
        pHigh: number;
        profile: QbatProfile;
        isSideOrFilter: boolean;
    };
    features: any;
    prediction: {
        rawPredicted: number;
        predictedBudget: number;
        minBudget: number;
        maxBudget: number;
        hardnessScore: number;
        clampedToMax: boolean;
    };
    tierLabel: string;
    searchBudget: {
        minTopics: number;
        maxTopics: number;
        maxHopTopics: number;
        maxHopGeneral: number;
        maxRefinements: number;
        topKCutoff: number;
        minCutFactor: number;
    };
    earlyStopBudget: {
        enabled: boolean;
        probeK: number;
        waveStep: number;
        maxHeadroomEpsilon: number;
        plateauDelta: number;
        maxPlateauWaves: number;
        lowSelectivityFloor: number;
        minSaturationScore: number;
        filterSelectivity: number;
        hasFilter: boolean;
        selectivityRegime: string;
    };
    contextBudget: {
        maxRetrievedPacks: number;
        perDocChars: number;
        perTopicRollupChars: number;
        maxChars: number;
        minRelativeScore: number;
    };
    recommendedSearchMode?: "balanced" | "deep" | "fast" | undefined;
    residualSearchBudget?: QbatResidualSearchBudget | undefined;
    knowledgeTracing?: QbatKtAllocationSummary | undefined;
};
export declare function evaluateEarlyProbingTermination({ enabled, refinedCount, nonZeroExactCount, topKCutoff, kthScore, top1Score, maxRemainingUpper, remainingCount, dynamicFloor, filterSelectivity, hasFilter, probeK, maxHeadroomEpsilon, consecutivePlateauWaves, maxPlateauWaves, lowSelectivityFloor, minSaturationScore, modeUsed, }?: Record<string, any>): {
    shouldTerminate: boolean;
    reason: string;
    headroom: number;
    saturationRatio: number;
    upperRatio: number;
    selectivityRegime: string;
    effectiveProbeK: any;
};
export declare function solvePerformanceDpBudgets(recallTbl?: number[][], targetRecall?: number, budgetLevels?: number[] | null): {
    finalBudgets: number[];
    optTotalBudget: number;
    achievedAvgRecall: number;
    feasible: boolean;
};
export declare function solveConsistencyMinBudgets(recallTbl?: number[][], targetRecall?: number, budgetLevels?: number[] | null): number[];
export declare function fitQbatHeuristicFromSamples(samples?: any[], targetBudgets?: number[], { minBudget, maxBudget, quantileBias }?: {
    minBudget?: number;
    maxBudget?: number;
    quantileBias?: number;
}): any;
export declare function runQbatCalibration({ samples, budgetLevels, targetRecall, }?: {
    samples?: any[];
    budgetLevels?: number[];
    targetRecall?: number;
}): {
    ok: boolean;
    error: string;
    calibratedAt?: undefined;
    sampleCount?: undefined;
    filteredSampleCount?: undefined;
    filterAwareCalibrated?: undefined;
    targetRecall?: undefined;
    budgetLevels?: undefined;
    profiles?: undefined;
    earlyTermination?: undefined;
    baselineComparison?: undefined;
    driftBaseline?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    calibratedAt: string;
    sampleCount: number;
    filteredSampleCount: number;
    filterAwareCalibrated: boolean;
    targetRecall: number;
    budgetLevels: number[];
    profiles: {
        performance: {
            a: any;
            b: any;
            c: any;
            minBudget: any;
            maxBudget: any;
        };
        consistency: {
            a: any;
            b: any;
            c: any;
            minBudget: any;
            maxBudget: any;
        };
    };
    earlyTermination: {
        waveStep: number;
        plateauDelta: number;
        maxPlateauWaves: number;
        minSaturationScore: number;
        enabled: boolean;
        minProbeCount: number;
        maxHeadroomEpsilon: number;
        lowSelectivityFloor: number;
        estimatedRefinementSavingsPct: number;
    };
    baselineComparison: {
        staticPerfBudget: number;
        staticPerfAvgRecall: number;
        qbatPerfMeanBudget: number;
        qbatPerfAvgRecall: number;
        perfBudgetReductionPct: number;
        dpOptimalMeanBudget: number;
        staticConstBudget: number;
        staticConstAvgRecall: number;
        staticConstMae: number;
        qbatConstMeanBudget: number;
        qbatConstAvgRecall: number;
        qbatConstMae: number;
        constBudgetReductionPct: number;
        constMaeReductionPct: number;
        earlyStopRefinementSavingsPct: number;
    };
    driftBaseline: {
        meanAmbiguity: number;
        stdAmbiguity: number;
        meanSelectivity: number;
        sampleCount: number;
    };
};
export declare function buildCalibrationSampleWorkload({ topicCount, sampleSize, budgetLevels, includeFilteredMix, }?: {
    topicCount?: number;
    sampleSize?: number;
    budgetLevels?: number[];
    includeFilteredMix?: boolean;
}): {
    samples: any[];
    budgetLevels: number[];
};
export declare function evaluateQbatDrift(recentSnapshots?: any[], driftBaseline?: any, threshold?: number): {
    evaluated: boolean;
    driftDetected: boolean;
    relativeShift: number;
    selectivityShift: number;
    selectivityDriftDetected: boolean;
    sampleSize: number;
    baselineMean?: undefined;
    currentMean?: undefined;
    currentSelectivity?: undefined;
} | {
    evaluated: boolean;
    driftDetected: boolean;
    relativeShift: number;
    baselineMean: number;
    currentMean: number;
    selectivityShift: number;
    selectivityDriftDetected: boolean;
    currentSelectivity: number | null;
    sampleSize: number;
};
export declare function buildQbatAeroObservation({ allocation, features, latencyMs, mistakeRate, quotaPressure, topic, source, tsMs, }?: {
    allocation?: any;
    features?: any;
    latencyMs?: number;
    mistakeRate?: number;
    quotaPressure?: number;
    topic?: string;
    source?: string;
    tsMs?: number;
}): {
    tsMs: number;
    mistakeRate: number;
    queryHardness: number;
    retrievalLatencyMs: number;
    budgetUtil: number;
    quotaPressure: number;
    selectivityInv: number;
    topic: string;
    source: string;
};
export declare function evaluateQbatSketchWindowCorrelation(aeroSummary?: any): {
    evaluated: boolean;
    sampleCount: number;
    hardnessLatencyCorr: number;
    hardnessLatencySlopeMs: number;
    hardnessMistakeCorr: number;
    recalibrationRecommended: boolean;
    meanLatencyMs?: undefined;
} | {
    evaluated: boolean;
    sampleCount: any;
    hardnessLatencyCorr: number;
    hardnessLatencySlopeMs: number;
    hardnessMistakeCorr: number;
    meanLatencyMs: number;
    recalibrationRecommended: boolean;
};
//# sourceMappingURL=qbat.d.ts.map