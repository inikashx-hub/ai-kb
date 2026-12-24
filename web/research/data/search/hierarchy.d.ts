export interface RetrievalIntentProfile {
    id: string;
    chamferWeight: number;
    outcomeWeights: Record<string, number> | null;
    facetWeights: Record<string, number> | null;
}
export interface ItemHierarchyProfile {
    docType: string;
    granularity: string;
    outcome: string;
    archetype: string;
    colorKey: string;
}
export interface QueryGranularityIntent {
    level: string;
    confidence: number;
    weights: {
        L1: number;
        L2: number;
        L3: number;
    };
    reasons: string[];
}
export interface EntropyGatedGranularityInput {
    granularity?: string;
    score?: number;
    it?: any;
}
export interface EntropyGatedGranularityPrior extends QueryGranularityIntent {
    entropyGated: boolean;
    entropy: number;
    gate: number;
    dominantLevel: "L1" | "L2" | "L3" | "balanced";
    massByLevel: {
        L1: number;
        L2: number;
        L3: number;
    };
    baseWeights: {
        L1: number;
        L2: number;
        L3: number;
    };
}
export declare const RETRIEVAL_INTENT_PROFILES: Record<string, RetrievalIntentProfile>;
export declare function resolveRetrievalIntentProfile(intent?: string): RetrievalIntentProfile;
export declare function inferItemHierarchyProfile(itemOrCand?: any): ItemHierarchyProfile;
export declare function classifyQueryGranularityIntent(query?: string, intent?: string): QueryGranularityIntent;
/**
 * Entropy-gated multi-granularity prior over L1/L2/L3 (UMG-RAG, arXiv:2606.13550):
 * Measures normalized Shannon entropy across active granularity levels using top-3 squared
 * evidence mass per level. High entropy (uncertain/tied evidence) defers cleanly to the
 * static query granularity intent; low entropy (peaked evidence in one level) raises the
 * gate to reinforce empirical granularity evidence rather than blindly penalizing it.
 */
export declare function computeEntropyGatedGranularityPrior(basePrior: QueryGranularityIntent, candidates?: EntropyGatedGranularityInput[], opts?: {
    enabled?: boolean;
    overrideExplicitIntent?: boolean;
    maxTopPerLevel?: number;
    maxGate?: number;
    minGate?: number;
    boostRadius?: number;
    minDominantHits?: number;
}): EntropyGatedGranularityPrior;
//# sourceMappingURL=hierarchy.d.ts.map