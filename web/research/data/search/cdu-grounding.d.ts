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
/**
 * Deterministic U-shaped URL ordering (arXiv:2307.03172, arXiv:2406.16008, arXiv:2603.10123):
 * pins L1/anchor docs at primacy (head), top L3/trap parts at recency (tail),
 * and supporting L2/secondary docs in the middle. Falls back to [rank1, ..., rank2]
 * when URLs have no explicit tier markers.
 */
export declare function orderUrlsUShaped(urls?: string[]): string[];
export declare function buildAiStudioPromptExport({ urls, mode, question, topicTitle, outcomesSummary, }?: Record<string, any>): string;
export declare function extractUrlsFromRouterOutput(rawText?: string, knownUrls?: string[], maxUrls?: number): string[];
export declare function buildStep1AiStudioRouterPrompt({ question, rootCatalogText, shardTexts, candidateFallback, maxUrls, }?: Record<string, any>): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            branch: {
                type: string;
                enum: string[];
            };
            ids: {
                type: string;
                items: {
                    type: string;
                    enum: string[];
                } | {
                    type: string;
                };
            };
            reason: {
                type: string;
            };
        };
        required: string[];
    };
    idToUrl: Record<string, string>;
    knownUrls: string[];
};
/**
 * AdaGReS-inspired (arXiv:2512.25052) redundancy-aware greedy URL selection
 * under a URL cap and optional estimated-token budget (in thousands of tokens).
 */
export declare function selectBudgetedUrls(candidates?: any[], maxUrls?: number, maxEstTokensK?: number): string[];
export interface CragGateResult {
    state: "correct" | "ambiguous" | "incorrect";
    mode: "smart_bundle" | "sidx" | "none";
    topScore: number;
    margin: number;
    tokenCoverage: number;
    reason: string;
}
/**
 * CRAG-inspired (arXiv:2401.15884) 3-state retrieval evaluator:
 * routes confident single-topic hits to smart_bundle, weak/tied/multi-part hits
 * to Mini Search Catalog (sidx), and empty/noise hits to explicit abstain.
 */
export declare function evaluateCragRouteGate(candidates?: unknown[], query?: string, queryTokens?: string[]): CragGateResult;
/**
 * Adaptive-RAG / Cascade Routing gate (arXiv:2403.14403, arXiv:2410.10347, arXiv:2602.00296):
 * keeps simple high-confidence single-subject queries on the 0-token offline path and
 * escalates to the Step-1 Flash-Lite router only when lexical risk signals justify it.
 */
export declare function shouldEscalateToStep1Router(gate: CragGateResult, query?: string, candidates?: unknown[], hasAiAccess?: boolean): {
    escalate: boolean;
    reason: string;
};
//# sourceMappingURL=cdu-grounding.d.ts.map