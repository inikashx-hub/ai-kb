export declare function hasUnresolvedContinuationCue(it: unknown): boolean;
export declare function siblingSharesHeaderOrQueryTokens(primaryIt: unknown, siblingIt: unknown, queryTokens?: Set<string>): boolean;
export declare function shouldStitchSiblingPart(primary: unknown, sibling: unknown, queryTokens?: Set<string>): boolean;
/**
 * U-shaped context packing for "Lost in the Middle" mitigation (arXiv:2410.05983).
 * Places highest-ranked items at the beginning and end of the prompt window while
 * pushing lower-ranked items toward the middle. Returns a shallow copy; leaves
 * lists shorter than `minItems` (default 4) in their original order.
 */
export declare function reorderForContextWindow<T>(items?: readonly T[], opts?: {
    minItems?: number;
}): T[];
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
//# sourceMappingURL=cdu-grounding.d.ts.map