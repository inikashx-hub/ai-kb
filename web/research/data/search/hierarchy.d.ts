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
export declare const RETRIEVAL_INTENT_PROFILES: Record<string, RetrievalIntentProfile>;
export declare function resolveRetrievalIntentProfile(intent?: string): RetrievalIntentProfile;
export declare function inferItemHierarchyProfile(itemOrCand?: any): ItemHierarchyProfile;
export declare function classifyQueryGranularityIntent(query?: string, intent?: string): QueryGranularityIntent;
//# sourceMappingURL=hierarchy.d.ts.map