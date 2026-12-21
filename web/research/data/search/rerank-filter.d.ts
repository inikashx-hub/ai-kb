export declare function rrfFuseCandidates(candidates: any[], useVectors?: boolean, opts?: Record<string, any>): any[];
export declare function selectCandidatesForFinalFilter(candidates?: any[], opts?: Record<string, any>): {
    required: boolean;
    reason: string;
    borderline: any[];
};
export declare function shouldRunDualOrderFilter(candidates?: any[], opts?: Record<string, any>): {
    runFilter: boolean;
    dualOrder: boolean;
    thinkingLevel: string;
    reason: string;
};
export declare function sanitizeRankerText(rawText: any, maxLen?: number): string;
export declare function computeDeterministicShuffleOrder(length: number, seedStr?: string): number[];
export declare function buildFinalFilterPayload(query: string, borderline?: any[], opts?: Record<string, any>): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            keep_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            drop_ids: {
                type: string;
                items: {
                    type: string;
                };
            };
            reason: {
                type: string;
            };
        };
        required: string[];
    };
    candidateIds: string[];
    presentedIds: string[];
    presentationOrder: number[];
};
export declare function buildDualOrderFilterPayloads(query: string, borderline?: any[], opts?: Record<string, any>): {
    forward: {
        prompt: string;
        responseSchema: {
            type: string;
            properties: {
                keep_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
            };
            required: string[];
        };
        candidateIds: string[];
        presentedIds: string[];
        presentationOrder: number[];
    };
    reverse: {
        prompt: string;
        responseSchema: {
            type: string;
            properties: {
                keep_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                drop_ids: {
                    type: string;
                    items: {
                        type: string;
                    };
                };
                reason: {
                    type: string;
                };
            };
            required: string[];
        };
        candidateIds: string[];
        presentedIds: string[];
        presentationOrder: number[];
    };
    candidateIds: string[];
    forwardOrder: number[];
    reverseOrder: number[];
};
export declare function fuseDualOrderFilterVerdicts(candidates?: any[], forwardVerdict?: any, reverseVerdict?: any, opts?: Record<string, any>): any[];
export declare function applyFinalFilterVerdicts(candidates?: any[], parsedVerdict?: any): any[];
export declare function getBaseDocumentKey(item?: any): string;
export declare function getCandidateChapterKey(it?: any): string;
export declare function selectDiverseCandidates(candidates?: any[], opts?: Record<string, any>): any[];
export declare function summarizeDiversityMetrics(items?: any[]): {
    total: number;
    uniqueBuckets: number;
    diversityRatio: number;
    docTypes: Record<string, number>;
    granularities: Record<string, number>;
    outcomes: Record<string, number>;
};
//# sourceMappingURL=rerank-filter.d.ts.map