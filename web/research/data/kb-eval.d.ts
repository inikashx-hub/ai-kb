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
export interface SearchRubricHitInput {
    id?: string;
    docId?: string;
    url?: string;
    canonicalUrl?: string;
    relPath?: string;
    citeKey?: string;
    sourceKind?: 'web' | 'local_kb';
    title?: string;
    snippet?: string;
    quoteSpan?: string;
    authorityScore?: number;
    authorityTier?: 'primary_authority' | 'official_reference' | 'standard' | 'low_trust_seo' | string;
    riskScore?: number;
}
export interface SearchRubricThresholds {
    minRecallAtK?: number;
    minAuthorityScore?: number;
    minSpanEfficiency?: number;
    minRubricScore?: number;
}
export interface SearchRubricEvaluation {
    queryId: string;
    category: string;
    query: string;
    k: number;
    recallAtK: number;
    mrr: number;
    matchedCount: number;
    expectedCount: number;
    authorityScore: number;
    lowTrustTopKCount: number;
    spanTokenEfficiency: number;
    retentionScore: number;
    compressionScore: number;
    avgSpanChars: number;
    rubricScore: number;
    passed: boolean;
    failures: string[];
}
export declare function evaluateSourceAuthorityRubric(hits?: SearchRubricHitInput[], k?: number): {
    authorityScore: number;
    lowTrustTopKCount: number;
};
export declare function evaluateSpanTokenEfficiencyRubric({ evidenceSpans, expectedTerms, rawChars, prunedChars, maxCharsPerSpan, }?: {
    evidenceSpans?: string[];
    expectedTerms?: string[];
    rawChars?: number;
    prunedChars?: number;
    maxCharsPerSpan?: number;
}): {
    spanTokenEfficiency: number;
    retentionScore: number;
    compressionScore: number;
    avgSpanChars: number;
};
export declare function evaluateWebSearchRubric({ queryId, category, query, expectedIds, retrievedIds, hits, evidenceSpans, expectedTerms, rawChars, prunedChars, k, weights, thresholds, }?: {
    queryId?: string;
    category?: string;
    query?: string;
    expectedIds?: any[];
    retrievedIds?: any[];
    hits?: SearchRubricHitInput[];
    evidenceSpans?: string[];
    expectedTerms?: string[];
    rawChars?: number;
    prunedChars?: number;
    k?: number;
    weights?: {
        recall?: number;
        authority?: number;
        efficiency?: number;
    };
    thresholds?: SearchRubricThresholds;
}): SearchRubricEvaluation;
export declare function summarizeWebSearchRubricSuite(evaluations?: SearchRubricEvaluation[]): {
    totalQueries: number;
    passedQueries: number;
    passRatePct: number;
    meanRecallAtK: number;
    meanMrr: number;
    meanAuthorityScore: number;
    meanSpanTokenEfficiency: number;
    meanRubricScore: number;
    byCategory: Record<string, any>;
};
//# sourceMappingURL=kb-eval.d.ts.map