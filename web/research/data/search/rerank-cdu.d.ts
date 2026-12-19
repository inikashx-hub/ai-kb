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
export declare function stitchCoherentDocumentUnits(selectedCandidates?: any[], poolCandidates?: any[], opts?: Record<string, any>): any[];
export declare function mergeCoherentUnitTexts(partRecords?: any[], anchorQuery?: string, maxChars?: number): string;
export declare function extractQuantitativeClaims(textOrLines: any, meta?: Record<string, any>): any[];
export declare function detectCrossSourceContradictions(sources?: any[], query?: string, opts?: Record<string, any>): any[];
export declare function isolateSentencesInBlock(blk: string, origTokens: string[], synTokens: string[], qRawLow: string, budget: number): string;
export declare function scoreAnchorBlocks(mdText: string, anchorOrQuery?: string): {
    idx: number;
    blk: string;
    sc: number;
}[];
/**
 * Pattern D Stage-3 Fine-Grained Block & Sentence Isolation for RAG:
 * Ranks Q#/section blocks via hybrid TF-saturated + cognitive signals with boilerplate damping,
 * and trims oversized winning blocks to top matching sentences/lines (~67% token savings).
 */
export declare function sliceAnchorBlock(mdText: string, anchorOrQuery?: string, maxChars?: number): string;
export declare function extractPackExcerpts(mdText: string, queryOrTokens?: string | string[], maxExcerpts?: number): string[];
export declare const AI_STUDIO_ANSWER_PROMPT = "Read every URL above via URL context and answer my question with exact FILE & Q# citations. Prioritize my Out:BOTTLENECK / Out:SPEED_DRILL traps and thought-process shifts, and skip basics I already crush unless asked.";
export declare const AI_STUDIO_DRILL_PROMPT: string;
export declare const AI_STUDIO_SIDX_PROMPT: string;
export declare function buildAiStudioPromptExport({ urls, mode, question, topicTitle, outcomesSummary, }?: Record<string, any>): string;
export declare function extractUrlsFromRouterOutput(rawText?: string, knownUrls?: string[], maxUrls?: number): string[];
export declare function buildStep1AiStudioRouterPrompt({ question, rootCatalogText, shardTexts, candidateFallback, maxUrls, }?: Record<string, any>): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            branch: {
                type: string;
            };
            urls: {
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
};
//# sourceMappingURL=rerank-cdu.d.ts.map