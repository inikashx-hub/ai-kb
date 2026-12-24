export declare const FDE_FACET_BUCKETS: string[];
export declare function normalizeFdeFacetGroup(facet?: string): string;
export declare function dotFloat(a: ArrayLike<number>, b: ArrayLike<number>): number;
export declare function centerNormalizeVec(vec: any, meanVec?: any, topPcs?: ArrayLike<number>[] | null): Float32Array;
export declare function centerQueryVecs(queryVecs: any[], meanVec?: any, topPcs?: ArrayLike<number>[] | null): Float32Array[];
export declare function projectQueryVecRae(vec: any, raeProj?: any): Float32Array;
export interface VectorRocchioFeedback {
    vec?: ArrayLike<number> | null;
    docVecs?: any[] | null;
    weight?: number;
}
export interface VectorRocchioShiftOptions {
    alpha?: number;
    beta?: number;
    gamma?: number;
    minFeedbackVecs?: number;
    minFeedbackCos?: number;
    maxFeedback?: number;
    negativeVecs?: Array<ArrayLike<number> | VectorRocchioFeedback>;
}
export interface VectorRocchioShiftResult {
    shifted: boolean;
    vec: Float32Array;
    usedCount: number;
    negUsedCount: number;
    meanFeedbackCos: number;
    deltaCos: number;
}
/**
 * Training-free Vector PRF / Rocchio Query Shift (arXiv:2504.01448, arXiv:2503.14887):
 * Combines the unit query vector q with the relevance-weighted centroid of best-aligned
 * feedback vectors (and optional negative vectors) while guarding against topic drift
 * when fewer than `minFeedbackVecs` exceed `minFeedbackCos`.
 */
export declare function computeVectorRocchioShift(queryVec: ArrayLike<number> | null | undefined, feedback?: Array<ArrayLike<number> | VectorRocchioFeedback>, opts?: VectorRocchioShiftOptions): VectorRocchioShiftResult;
export declare function ballCarving(vecs: any[], cosThresh?: number, weights?: number[] | null, signs?: number[] | null): any[];
export declare const DEFAULT_FACET_SALIENCE_WEIGHTS: Record<string, number>;
/**
 * Salience-weighted multi-vector chapter/chunk compression & near-duplicate merging
 * (Multi-Vector Index Compression in Any Modality, SIGIR 2026).
 */
export declare function mergeSalienceWeightedVectors(vecs?: any[], opts?: {
    maxVecs?: number;
    cap?: number;
    mergeCosThresh?: number;
    facetWeights?: Record<string, number>;
    preserveOutliers?: boolean;
}): any[];
export declare const INT8_SLAB_FORMAT = "f32_i8_v1";
export declare function decodeInt8B64(b64: string, scale: number): Float32Array;
/**
 * Decode a single fixed-stride binary int8 slab record (`f32_i8_v1`):
 * [float32_le scale (4 bytes)][signed int8[dim] (dim bytes)] -> Float32Array(dim).
 */
export declare function decodeInt8SlabRecord(bytes: any, byteOffset?: number, dim?: number): Float32Array | null;
/**
 * Merge sorted candidate vector indices into coalesced HTTP byte ranges when adjacent gaps <= maxGapBytes
 * and total span <= maxSpanBytes, eliminating redundant small Range roundtrips.
 */
export declare function buildCoalescedSlabRanges(vecIndices: Iterable<number>, stride?: number, { maxGapBytes, maxSpanBytes, totalCount, }?: {
    maxGapBytes?: number;
    maxSpanBytes?: number;
    totalCount?: number;
}): Array<{
    start: number;
    end: number;
    vecIndices: number[];
}>;
export declare const RABITQ_ROT_SEED = 1367130551;
export declare const RABITQ_ROT_METHOD = "fwht_rademacher";
export declare function getRabitqSigns(dim: number, seed?: number): Float32Array;
/**
 * Orthogonal randomized Fast Walsh-Hadamard Transform: R(x) = H_d * diag(signs) * x / sqrt(d).
 * Matches Python apply_fwht_rotation_py to float64 precision before 1-bit sign quantization.
 */
export declare function fwhtRotateVec(vec: ArrayLike<number>, seed?: number): Float32Array | Float64Array;
export declare function packRawBinarySignWords(vec: ArrayLike<number>): Uint32Array;
export declare function packBinarySignWords(vec: ArrayLike<number>, opts?: {
    rotate?: boolean;
    seed?: number;
}): Uint32Array;
export declare function encodeBinarySignB64(words: Uint32Array | number[]): string;
export declare function decodeBinarySignWords(b1B64: string): Uint32Array | null;
export declare function getShardThunkStats(vecData: any): {
    int8ThunksTotal: number;
    int8ThunksForced: number;
    int8MemoHits: number;
    b1ThunksForced: number;
    b1MemoHits: number;
    lazySavingsRatio: number;
};
/**
 * Wraps shard vector entries lazily.
 */
export declare function prepareShardDocVecs(vecData: any): any[] | null;
/**
 * Hydrate specific vector indices of a split shard (`vecData.int8_slab`) using coalesced Range fetches.
 */
export declare function hydrateShardVecIndices(vecData: any, vecIndices: Iterable<number>, loadVecSlabRanges: Function, { signal, maxGapBytes, maxSpanBytes, }?: {
    signal?: any;
    maxGapBytes?: number;
    maxSpanBytes?: number;
}): Promise<{
    rangeRequests: number;
    bytesFetched: number;
    vecsHydrated: number;
}>;
/**
 * Exact Cauchy-Schwarz spherical halfspace upper bound:
 * max { <q, x> : ||q|| = 1, <q, u> = alpha, ||x|| <= maxNorm, minP <= <u, x> <= maxP }.
 */
export declare function halfspaceMaxCos(alpha: number, minP: number, maxP: number, maxNorm?: number): number;
export declare function parseIsoDateMs(dateVal: unknown): number;
export declare function parseMaxDateRangeEndMs(dateVal: unknown): number;
export declare function normalizeOutcomeFilter(outcomeFilter?: unknown): string[] | null;
export declare function canonicalizeSubjectTokens(raw: unknown): string[];
export declare function normalizeSubjectFilter(subjectFilter?: unknown, activeSearchSubj?: string): {
    mode: string;
    subjects: Set<string> | null;
};
export declare function detectTemporalRecencyQuery(query?: string, nowMs?: number): {
    hasRecencyCue: boolean;
    inferredHalfLifeDays: number;
    volatilityTier: "volatile" | "semi_static" | "static_immutable";
    inferredRecencyDays: number;
    cueReason: string;
};
export declare function computeTemporalRecencyScore(dateVal: unknown, { referenceDateMs, halfLifeDays }?: {
    referenceDateMs?: number;
    halfLifeDays?: number;
}): number;
export declare function normalizeSearchPredicates(params?: any): {
    examTargets: string[];
    stageTargets: import("./curriculum.js").CurriculumStage[];
    syllabusNodes: string[];
    examMask: number;
    stageMask: number;
    syllabusMask: number;
    curriculumStrict: boolean;
    hasCurriculumPredicates: boolean;
    activeCurriculumFilters: string[];
    outcomeTargets: string[] | null;
    outcomeSet: Set<string> | null;
    subjectSpec: {
        mode: string;
        subjects: Set<string> | null;
    };
    includeMisc: boolean;
    referenceDateMs: number;
    recencyDays: number;
    inferredRecencyDays: number;
    temporalVolatilityTier: "semi_static" | "static_immutable" | "volatile";
    temporalCueReason: string;
    minDateMs: number;
    maxDateMs: number;
    hasTemporalFilter: boolean;
    recencyBoost: number;
    recencyHalfLifeDays: number;
    policy: import("../../security/security-guard.js").KbPolicyContext;
    activeFilters: string[];
    hasHardPredicates: boolean;
};
export declare function itemMatchesSubjectPredicate(target: any, subjectSpec: {
    mode: string;
    subjects: Set<string> | null;
} | null, includeMisc?: boolean): boolean;
export declare function matchesSearchPredicates(target: any, predicates: any, opts?: {
    isShardMeta?: boolean;
}): boolean;
export declare function preparePcaTree(pcaTree: any): any;
/**
 * Louver + Khanna et al. VecDB PCA halfspace range pruning for MRL-256 vector shards.
 */
export declare function queryPcaShardTree(vecData: any, queryVecs: any[], threshold?: number, opts?: {
    eps?: number;
    vecActiveMask?: Uint8Array | null;
    predicates?: any;
}): any;
//# sourceMappingURL=vectors-predicates.d.ts.map