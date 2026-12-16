/**
 * Pure runtime-agnostic Knowledge Base Evaluation Helpers.
 * Computes recall@k, MRR, and grounded citation coverage over retrieval runs.
 */
export declare function evaluateRetrievalHitRate(expectedIds?: any[], retrievedIds?: any[], k?: number): {
    recallAtK: number;
    mrr: number;
    matchedCount: number;
    expectedCount: number;
};
export declare function scoreGroundedAnswerCoverage({ answerText, sourceSnippets, minOverlapRatio, }?: {
    answerText?: string;
    sourceSnippets?: string[];
    minOverlapRatio?: number;
}): {
    grounded: boolean;
    overlapRatio: number;
    matchedTerms: number;
};
//# sourceMappingURL=kb-eval.d.ts.map