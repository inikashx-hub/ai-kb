/**
 * Pure runtime-agnostic Knowledge Base Evaluation Helpers.
 * Computes recall@k, MRR, and grounded citation coverage over retrieval runs.
 */
import { type AdaptiveCutoffOptions, type RetrievalSufficiencyResult } from './search/rerank-filter.js';
export declare function evaluateRetrievalHitRate(expectedIds?: any[], retrievedIds?: any[], k?: number): {
    recallAtK: number;
    mrr: number;
    matchedCount: number;
    expectedCount: number;
};
export declare function evaluateAdaptiveCutoffEfficiency(runs?: Array<{
    expectedIds: any[];
    retrievedIds: any[];
    scores: number[];
    fixedK?: number;
    adaptiveOpts?: AdaptiveCutoffOptions;
}>): {
    totalQueries: number;
    avgFixedK: number;
    avgAdaptiveK: number;
    tokenSavingsPct: number;
    fixedRecallAtK: number;
    adaptiveRecallAtK: number;
    recallDelta: number;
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
export type SbiGoldenStage = 'prelims' | 'mains' | 'descriptive' | 'interview';
export type SbiGoldenCategory = 'prelims_quant' | 'prelims_reasoning' | 'prelims_english' | 'mains_di_table' | 'ga_current_affairs' | 'distractor_sdf_vs_reverse_repo' | 'distractor_regulatory_bodies' | 'stale_vs_current_repo' | 'stale_vs_current_crr' | 'curriculum_leakage_guard' | 'descriptive_banking' | 'interview_situational';
export interface SbiTableCellExpectation {
    row: string;
    col: string;
    value: string;
}
export interface SbiGoldenHit extends SearchRubricHitInput {
    exam?: string;
    stage?: string;
    subject?: string;
    syllabusNodes?: string[];
    publishedAt?: string;
    isCurrent?: boolean;
    isSuperseded?: boolean;
    supersedesId?: string;
    factValue?: string;
    tableCells?: Array<{
        row?: string;
        col?: string;
        value?: string;
    }>;
    rawChars?: number;
    prunedChars?: number;
    distractorKind?: string;
    markdown?: string;
    text?: string;
}
export interface SbiGoldenCase {
    id: string;
    category: SbiGoldenCategory;
    query: string;
    targetExam: string;
    targetStage: SbiGoldenStage;
    targetSubject: string;
    targetSyllabusNodes: string[];
    expectedIds: string[];
    distractorIds: string[];
    forbiddenStages?: string[];
    forbiddenExamTerms?: string[];
    currentFactPattern?: string;
    staleFactPattern?: string;
    expectedTableCells?: SbiTableCellExpectation[];
    expectedTerms: string[];
    fixturePool: SbiGoldenHit[];
}
export interface SbiGoldenCaseResult {
    caseId: string;
    category: SbiGoldenCategory;
    query: string;
    k: number;
    recallAtK: number;
    mrr: number;
    authorityScore: number;
    curriculumLeakageRate: number;
    leakedHitIds: string[];
    staleFactErrorRate: number;
    staleHitIds: string[];
    tableCellExactMatch: number;
    matchedTableCells: number;
    totalTableCells: number;
    distractorResilience: number;
    distractorHitIds: string[];
    compressionPct: number;
    termRetentionScore: number;
    passed: boolean;
    failures: string[];
}
export interface SbiGoldenGateThresholds {
    maxCurriculumLeakageRate?: number;
    maxStaleFactErrorRate?: number;
    minTableCellExactMatch?: number;
    minDistractorResilience?: number;
    minCompressionPct?: number;
    minTermRetention?: number;
    minPassRatePct?: number;
}
export interface SbiGoldenSuiteReport {
    suiteVersion: string;
    totalCases: number;
    passedCases: number;
    passRatePct: number;
    curriculumLeakageRate: number;
    staleFactErrorRate: number;
    tableCellExactMatch: number;
    distractorResilience: number;
    meanCompressionPct: number;
    meanTermRetention: number;
    meanRecallAtK: number;
    meanMrr: number;
    meanAuthorityScore: number;
    gatePassed: boolean;
    gateFailures: string[];
    byCategory: Record<string, {
        totalCases: number;
        passedCases: number;
        curriculumLeakageRate: number;
        staleFactErrorRate: number;
        tableCellExactMatch: number;
        distractorResilience: number;
        meanCompressionPct: number;
    }>;
    cases: SbiGoldenCaseResult[];
}
export interface ConsolidationSlabItemLike {
    id?: string;
    doc_id?: string;
    title?: string;
    summary?: string;
    snippet?: string;
    text?: string;
    url?: string;
    domain?: string;
    exam?: string;
    stage?: string;
    subject?: string;
    authorityTier?: string;
    authority_tier?: string;
    authorityScore?: number;
    authority_score?: number;
    is_current?: boolean;
    isCurrent?: boolean;
    isSuperseded?: boolean;
    supersedes_id?: string;
    supersedesId?: string;
    valid_to?: string;
    publishedAt?: string;
    publishedDate?: string;
    published_date?: string;
    effective_date?: string;
    syllabusMeta?: {
        exam?: string;
        stage?: string;
        subject?: string;
        syllabusNodes?: string[];
    };
    rawChars?: number;
    raw_chars?: number;
    prunedChars?: number;
    pruned_chars?: number;
}
export interface ConsolidationRegressionGateResult {
    gatePassed: boolean;
    evaluatedAt: string;
    candidateItemCount: number;
    previousItemCount: number;
    directDefectCount: number;
    directDefects: string[];
    suiteReport: SbiGoldenSuiteReport;
    gateFailures: string[];
    summaryLine: string;
}
export declare const DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS: Readonly<Required<SbiGoldenGateThresholds>>;
/**
 * CERB (arXiv:2609.02913): Measure curriculum leakage rate across top-K retrieved hits.
 * Counts hits belonging to a different exam (e.g. UPSC), forbidden stage (e.g. clerk/prelims
 * when mains is requested), or matching forbidden off-syllabus terms.
 */
export declare function evaluateCurriculumLeakage(hits: SbiGoldenHit[], spec: {
    targetExam?: string;
    targetStage?: string;
    forbiddenStages?: string[];
    forbiddenExamTerms?: string[];
}, k?: number): {
    curriculumLeakageRate: number;
    leakedHitIds: string[];
};
/**
 * Bi-Temporal Freshness Metric: Measure stale-fact error rate across top-K hits.
 * Penalizes superseded items or stale numeric values appearing as active evidence
 * (especially if ranked ahead of or without the current fact).
 */
export declare function evaluateStaleFactErrorRate(hits: SbiGoldenHit[], spec: {
    staleFactPattern?: string;
    currentFactPattern?: string;
}, k?: number): {
    staleFactErrorRate: number;
    staleHitIds: string[];
};
/**
 * Table-Cell Exact Match (LAD-RAG / LingDT-VL-OCR): Verify exact row-column-value
 * provenance across structured `tableCells` or extracted Markdown tables.
 */
export declare function evaluateTableCellExactMatch(hits: SbiGoldenHit[], expectedCells?: SbiTableCellExpectation[], k?: number): {
    tableCellExactMatch: number;
    matchedTableCells: number;
    totalTableCells: number;
};
/**
 * PrismRAG (arXiv:2507.18857): Measure distractor resilience across top-K hits.
 * High resilience (close to 1.0) means expected verified hits rank at #1 ahead of
 * near-miss distractors (e.g. Reverse Repo vs SDF, stale Repo Rate, SEO coaching blogs).
 */
export declare function evaluatePrismRagDistractorResilience(hits: SbiGoldenHit[], spec: {
    expectedIds: string[];
    distractorIds: string[];
}, k?: number): {
    distractorResilience: number;
    distractorHitIds: string[];
};
/**
 * EXIT + Provence compression metric: measures char/token reduction percentage
 * paired with retention of key expected factual terms.
 */
export declare function evaluateExitProvenceCompression(hits: SbiGoldenHit[], expectedTerms?: string[], k?: number): {
    compressionPct: number;
    termRetentionScore: number;
};
export declare const DEFAULT_SBI_PO_GOLDEN_CASES: readonly SbiGoldenCase[];
/**
 * Run the SBI PO Golden Eval Suite (CERB + PrismRAG + Table-Cell + Stale-Fact + EXIT/Provence).
 */
export declare function runSbiPoGoldenEvalSuite({ cases, retrieve, resultsByCaseId, thresholds, k, }?: {
    cases?: readonly SbiGoldenCase[];
    retrieve?: (gCase: SbiGoldenCase) => SbiGoldenHit[];
    resultsByCaseId?: Record<string, SbiGoldenHit[]>;
    thresholds?: SbiGoldenGateThresholds;
    k?: number;
}): SbiGoldenSuiteReport;
/**
 * Async variant of `runSbiPoGoldenEvalSuite` supporting live async retrievers
 * such as `runHybridSearchPipeline`.
 */
export declare function runSbiPoGoldenEvalSuiteAsync({ cases, retrieve, resultsByCaseId, thresholds, k, }?: {
    cases?: readonly SbiGoldenCase[];
    retrieve?: (gCase: SbiGoldenCase) => Promise<SbiGoldenHit[]> | SbiGoldenHit[];
    resultsByCaseId?: Record<string, SbiGoldenHit[]>;
    thresholds?: SbiGoldenGateThresholds;
    k?: number;
}): Promise<SbiGoldenSuiteReport>;
/**
 * Regression gate executed before replacing active MVCC delta slabs during consolidation.
 * Validates both direct slab hygiene (no un-superseded low-trust SEO, no cross-exam leakage,
 * no active superseded facts) and the full SBI PO CERB + PrismRAG golden eval suite.
 */
export declare function evaluateConsolidationRegressionGate({ slabItems, previousSlabItems, cases, thresholds, retrieve, nowMs, }?: {
    slabItems?: ConsolidationSlabItemLike[];
    previousSlabItems?: ConsolidationSlabItemLike[];
    cases?: readonly SbiGoldenCase[];
    thresholds?: SbiGoldenGateThresholds;
    retrieve?: (gCase: SbiGoldenCase, candidatePool: SbiGoldenHit[]) => SbiGoldenHit[];
    nowMs?: number;
}): ConsolidationRegressionGateResult;
/**
 * Async consolidation regression gate supporting live async retrievers
 * such as `runHybridSearchPipeline`.
 */
export declare function evaluateConsolidationRegressionGateAsync({ slabItems, previousSlabItems, cases, thresholds, retrieve, nowMs, }?: {
    slabItems?: ConsolidationSlabItemLike[];
    previousSlabItems?: ConsolidationSlabItemLike[];
    cases?: readonly SbiGoldenCase[];
    thresholds?: SbiGoldenGateThresholds;
    retrieve?: (gCase: SbiGoldenCase, candidatePool: SbiGoldenHit[]) => Promise<SbiGoldenHit[]> | SbiGoldenHit[];
    nowMs?: number;
}): Promise<ConsolidationRegressionGateResult>;
export interface Bm25LengthRecallCase {
    id: string;
    lengthBucket: 'long_compendium' | 'short_note';
    expectedIds: string[];
    legacyRetrievedIds: string[];
    bm25PlusRetrievedIds: string[];
}
export interface Bm25LengthRecallReport {
    k: number;
    longCompendium: {
        count: number;
        legacyHitRate: number;
        bm25PlusHitRate: number;
        delta: number;
    };
    shortNote: {
        count: number;
        legacyHitRate: number;
        bm25PlusHitRate: number;
        delta: number;
    };
    overall: {
        count: number;
        legacyHitRate: number;
        bm25PlusHitRate: number;
        delta: number;
    };
}
/**
 * Compares legacy Okapi BM25F vs BM25+ recall@k separately across long compendium
 * chunks and short distilled notes (arXiv:2407.03618 validation check).
 */
export declare function evaluateBm25PlusLongVsShortRecall(cases?: Bm25LengthRecallCase[], k?: number): Bm25LengthRecallReport;
export interface FusionTaxComparisonCase {
    id: string;
    expectedIds: string[];
    baselineIds: string[];
    candidateIds: string[];
}
export interface FusionTaxWinLossReport {
    k: number;
    count: number;
    wins: number;
    losses: number;
    ties: number;
    winRate: number;
    lossRate: number;
    baselineMeanMrr: number;
    candidateMeanMrr: number;
    meanMrrDelta: number;
    regressedIds: string[];
}
/**
 * Per-query win/loss diagnostic for hybrid fusion (arXiv:2610.30612), tracking
 * individual query regressions via MRR@k rather than mean score alone.
 */
export declare function evaluateFusionTaxWinLoss(cases?: FusionTaxComparisonCase[], k?: number): FusionTaxWinLossReport;
export interface SufficiencyCalibrationCase {
    id: string;
    hasSufficientEvidence: boolean;
    sufficiencyScore?: number;
    retrievalSufficiency?: Partial<RetrievalSufficiencyResult> | null;
}
export interface SufficiencyCalibrationReport {
    alpha: number;
    threshold: number;
    calibrated: boolean;
    calibrationNegativeCount: number;
    positiveCount: number;
    negativeCount: number;
    falseSufficientRate: number;
    trueSufficientRecall: number;
    falseEscalationRate: number;
    webEscalationCount: number;
}
/**
 * Split-conformal offline calibration of the zero-LLM retrieval sufficiency
 * threshold `tau_suff` (arXiv:2411.06037 & TARG arXiv:2511.09803), bounding
 * the empirical false-sufficient rate by `alpha`.
 */
export declare function calibrateSufficiencyGateFromCases(cases?: SufficiencyCalibrationCase[], opts?: {
    alpha?: number;
}): SufficiencyCalibrationReport;
//# sourceMappingURL=kb-eval.d.ts.map