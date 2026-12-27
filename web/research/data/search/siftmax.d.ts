export declare function popcountXor32(aWords: ArrayLike<number>, bWords: ArrayLike<number>): number;
export declare function binarySignCosEstimate(aWords: ArrayLike<number>, bWords: ArrayLike<number>, dim?: number): number;
export declare function calibratedBinaryErrorMargin(cosEst: number, dim?: number, baseMargin?: number, conformalCurve?: any, boundType?: "upper" | "lower"): number;
export declare function facetToVecReason(bestFacet: string): string;
/**
 * Capacity-Capped + Boilerplate-Spike-Resilient + Cardinality-Calibrated Multi-Vector MaxSim.
 */
/** Default temperature τ for mean-calibrated Smooth-MaxSim LogSumExp (arXiv:2604.05253). */
export declare const SMOOTH_MAX_DEFAULT_TEMP = 0.2;
/** Default blend factor β ∈ [0, 1] between hard MaxSim and mean-calibrated LSE. */
export declare const SMOOTH_MAX_DEFAULT_BLEND = 0.35;
export declare function scoreChamferMultiVec(queryVecs: any[], docVecs: any[], opts?: {
    clauseWeights?: number[];
    clauseSigns?: number[];
    signedMaxSim?: boolean;
    negLambda?: number;
    negMargin?: number;
    maxWinsPerDocVec?: number;
    cardinalityAlpha?: number;
    riskLambda?: number;
    cardinalityNorm?: boolean;
    hubPenalty?: boolean;
    hubLambda?: number;
    /** Mean-calibrated LogSumExp temperature τ (arXiv:2604.05253). Omit or <= 0 to disable. */
    smoothMaxTemp?: number;
    /** Blend factor β ∈ [0, 1] between hard MaxSim and mean-calibrated LSE (guaranteed <= hardMax). */
    smoothMaxBlend?: number;
}): {
    chamfer: number;
    rawChamfer: number;
    cappedChamfer: number;
    peakSim: number;
    minClauseSim: number;
    clauseRisk: number;
    clauseSims: number[];
    bestFacet: string;
    vecReason: string;
    spikeFlagged: boolean;
    maxWinnerShare: number;
    cardinalityScale: number;
    hubAdjusted: boolean;
    negPenalty: number;
    signedApplied: boolean;
    smoothApplied: boolean;
};
export declare function siftMaxEstimateBinary({ queryVecs, qSignWords, queryPairCos, docVecs, dim, boundMargin, conformalCurve, docVecIndices, clauseActiveMasks, pcaPrunedFloor, b1Rot, b1RotSeed, clauseSigns, signedMaxSim, }: {
    queryVecs: any[];
    qSignWords?: any[] | null;
    queryPairCos?: number[][] | null;
    docVecs: any[];
    dim?: number;
    boundMargin?: number;
    conformalCurve?: any;
    docVecIndices?: number[] | null;
    clauseActiveMasks?: Uint8Array[] | null;
    pcaPrunedFloor?: number;
    b1Rot?: string | boolean;
    b1RotSeed?: number;
    clauseSigns?: number[] | null;
    signedMaxSim?: boolean;
}): {
    binEst: number;
    binUpper: number;
    clauseUppers: number[];
};
export declare function siftMaxScoreItem({ queryVecs, qSignWords, queryPairCos, docVecs, dim, boundMargin, conformalCurve, pruneFloor, forceExact, chamferOpts, }: any): {
    chamfer: number;
    vecReason: string;
    binEst: number;
    binUpper: number;
    pruned: boolean;
    refined: boolean;
} | {
    chamfer: number;
    rawChamfer: number;
    cappedChamfer: number;
    peakSim: number;
    minClauseSim: number;
    clauseRisk: number;
    clauseSims: number[];
    bestFacet: string;
    vecReason: string;
    spikeFlagged: boolean;
    maxWinnerShare: number;
    cardinalityScale: number;
    hubAdjusted: boolean;
    negPenalty: number;
    signedApplied: boolean;
    smoothApplied: boolean;
    binEst: number;
    binUpper: number;
    pruned: boolean;
    refined: boolean;
};
export declare function computePpsInclusionProbs(weights?: ArrayLike<number>, budget?: number): Float64Array;
export declare function sampleTailHorvitzThompson(tailPool?: any[], sampleK?: number, { tailTemp, randFn }?: {
    tailTemp?: number;
    randFn?: () => number;
}): {
    sampledIndices: Set<number>;
    piByIdx: Float64Array;
};
export declare function computeSiftMaxStageA(entries?: any[], { queryVecs, qSignWords, dim, boundMargin, conformalCurve, basePruneFloor, topKCutoff, maxRefinements, tailReserveRatio, usePcaTree, pcaThreshold, predicates, policy, outcomeFilter, subjectFilter, activeSearchSubj, includeMisc, dateFrom, dateTo, recencyDays, referenceDate, exam, examFilter, activeExam, stage, stages, stageFilter, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, getDocVecs, isForceExact, chamferOpts, clauseSigns, signedMaxSim, }?: any): {
    stageA: {
        idx: number;
        entry: any;
        docVecs: any;
        force: boolean;
        binEst: number;
        binUpper: number;
        pcaPruned: boolean;
        predicatePruned: boolean;
    }[];
    refineOrder: any[];
    headBudget: number;
    tailBudget: number;
    pcaShardCache: Map<any, any>;
    pcaPrunedCount: number;
    pcaVecsPruned: number;
    pcaVecsTotal: number;
    pcaLeavesVisited: number;
    pcaLeavesTotal: number;
    pcaPredicatePrunedLeaves: number;
    predicatePrunedCount: number;
    policyPrunedCount: number;
    filterSelectivity: number;
    hasFilter: boolean;
    effPcaThreshold: any;
};
export declare class TopKScoreTracker {
    k: number;
    heap: Float64Array | null;
    size: number;
    count: number;
    top1Score: number;
    constructor(topKCutoff?: number);
    push(val: number): void;
    get kthScore(): number;
    summary(): {
        top1Score: number;
        kthScore: number;
    };
}
/**
 * Multi-wave RaBitQ-SSD style slab hydration before Tier B.
 */
export declare function hydrateSplitVecSlabsForBatch(entries?: any[], siftOpts?: any, adapters?: any, { signal }?: {
    signal?: any;
}): Promise<{
    stageAInfo: null;
    preExactByEntryIdx: null;
    slabStats: {
        slabSplitShardsUsed: number;
        slabRangeRequests: number;
        slabBytesFetched: number;
        slabBytesTotal: number;
        slabVecsHydrated: number;
    };
} | {
    stageAInfo: {
        stageA: {
            idx: number;
            entry: any;
            docVecs: any;
            force: boolean;
            binEst: number;
            binUpper: number;
            pcaPruned: boolean;
            predicatePruned: boolean;
        }[];
        refineOrder: any[];
        headBudget: number;
        tailBudget: number;
        pcaShardCache: Map<any, any>;
        pcaPrunedCount: number;
        pcaVecsPruned: number;
        pcaVecsTotal: number;
        pcaLeavesVisited: number;
        pcaLeavesTotal: number;
        pcaPredicatePrunedLeaves: number;
        predicatePrunedCount: number;
        policyPrunedCount: number;
        filterSelectivity: number;
        hasFilter: boolean;
        effPcaThreshold: any;
    };
    preExactByEntryIdx: null;
    slabStats: {
        slabSplitShardsUsed: number;
        slabRangeRequests: number;
        slabBytesFetched: number;
        slabBytesTotal: number;
        slabVecsHydrated: number;
    };
} | {
    stageAInfo: {
        stageA: {
            idx: number;
            entry: any;
            docVecs: any;
            force: boolean;
            binEst: number;
            binUpper: number;
            pcaPruned: boolean;
            predicatePruned: boolean;
        }[];
        refineOrder: any[];
        headBudget: number;
        tailBudget: number;
        pcaShardCache: Map<any, any>;
        pcaPrunedCount: number;
        pcaVecsPruned: number;
        pcaVecsTotal: number;
        pcaLeavesVisited: number;
        pcaLeavesTotal: number;
        pcaPredicatePrunedLeaves: number;
        predicatePrunedCount: number;
        policyPrunedCount: number;
        filterSelectivity: number;
        hasFilter: boolean;
        effPcaThreshold: any;
    };
    preExactByEntryIdx: Map<number, any>;
    slabStats: {
        slabSplitShardsUsed: number;
        slabRangeRequests: number;
        slabBytesFetched: number;
        slabBytesTotal: number;
        slabVecsHydrated: number;
    };
}>;
export declare function siftMaxScoreBatch(entries?: any[], { queryVecs, qSignWords, dim, boundMargin, conformalCurve, basePruneFloor, topKCutoff, maxRefinements, tailReserveRatio, tailTemp, tailSeed, usePcaTree, pcaThreshold, predicates, policy, outcomeFilter, subjectFilter, activeSearchSubj, includeMisc, dateFrom, dateTo, recencyDays, referenceDate, getDocVecs, isForceExact, chamferOpts, precomputedStageA, preExactByEntryIdx, slabStats, earlyTermination, qbatPolicy, }?: any): {
    scored: any[];
    stats: {
        total: number;
        refined: number;
        pruned: number;
        predicatePruned: any;
        policyPruned: any;
        filterSelectivity: any;
        spikeDamped: number;
        riskPenalized: number;
        conformalUsed: boolean;
        earlyTerminated: boolean;
        earlyTerminationReason: string;
        earlyProbeWaves: number;
        earlyStoppedSkipped: number;
        tailPoolSize: number;
        tailSampled: number;
        htEffectiveCount: number;
        htMass: number;
        pcaShardsUsed: any;
        pcaPruned: any;
        pcaVecsPruned: any;
        pcaVecsTotal: any;
        pcaLeavesVisited: any;
        pcaLeavesTotal: any;
        pcaPredicatePrunedLeaves: any;
        slabSplitShardsUsed: any;
        slabRangeRequests: any;
        slabBytesFetched: any;
        slabBytesTotal: any;
        slabVecsHydrated: any;
    };
};
//# sourceMappingURL=siftmax.d.ts.map