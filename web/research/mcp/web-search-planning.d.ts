import { type WebSearchMode, type WebSearchScope, type WebSearchProvider, type SearchHit, type WebPromptPrfFeatures, type WebLiragEvidenceTuple, type WebPromptPrfContextSummary, type ResidualSearchPlan, type LocalKbSearchHit, type UnifiedSearchHit, type KbCatalogPrfAnchorResult, type WebSearchScopeResolution } from "./web-search-normalize.js";
export interface ParallelSearchPlan {
    subQueries: string[];
    isMultiFacet: boolean;
    hardnessScore: number;
    clauses: string[];
    prefetchTargetCount: number;
}
export declare function planParallelWebSearchQueries({ query, mode, domains, }?: {
    query?: string;
    mode?: WebSearchMode;
    domains?: string[];
}): ParallelSearchPlan;
export declare function analyzeRound1QueryCoverage(query?: string, candidatesOrHits?: any[], prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
    publishedAt?: string;
}> | Record<string, any>): {
    clauses: string[];
    missingClauses: string[];
    missingEntities: string[];
    clauseCoverage: number;
};
/**
 * Seek (arXiv:2609.28980): extract salient entity/acronym/technical anchor terms
 * from top clean Round 1 hits to disambiguate and steer residual Round-2 exploration.
 */
export declare function extractSeekAnchorTerms(hitsOrCandidates?: any[], prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
    publishedAt?: string;
}> | Record<string, any>, query?: string, { maxTerms }?: {
    maxTerms?: number;
}): string[];
/**
 * Strip site:/-site: search operators when dispatching to public JSON/Atom APIs
 * (arXiv, Wikipedia, OpenAlex) that treat operators as literal words.
 */
export declare function stripSearchOperatorsForPublicApis(query?: string): string;
export declare function extractPromptPrfFeatures(text?: string, { url, canonicalUrl, title, publishedDate, }?: {
    url?: string;
    canonicalUrl?: string;
    title?: string;
    publishedDate?: string;
}): WebPromptPrfFeatures;
/**
 * Reuse cached PromptPRF features from `passageCache` for follow-up queries without LLM overhead.
 */
export declare function collectPromptPrfFeatureContext(cachedPassages?: Array<{
    url?: string;
    finalUrl?: string;
    title?: string;
    fullMarkdown?: string;
    prfFeatures?: WebPromptPrfFeatures;
}>, query?: string, { maxEntries, maxAnchorTerms }?: {
    maxEntries?: number;
    maxAnchorTerms?: number;
}): WebPromptPrfContextSummary;
/**
 * Step 3 — LiR³AG (arXiv:2512.18329) Structured Evidence-Chain Tuple Builder.
 * Emits compact `[W#] Date | Entity/Metric | Verbatim Claim Span` tuples instead of verbose raw blobs.
 */
export declare function buildLiragEvidenceTuple(hit: SearchHit, { passagePrf, passageText, query, }?: {
    passagePrf?: Partial<WebPromptPrfFeatures> | null;
    passageText?: string;
    query?: string;
}): WebLiragEvidenceTuple;
export declare function extractKbCatalogPrfAnchors({ query, catalog, maxAnchorTerms, exam, exams, examMask, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, }?: {
    query?: string;
    catalog?: any;
    maxAnchorTerms?: number;
    exam?: string;
    exams?: string[];
    examMask?: number;
    stage?: string;
    stages?: string[];
    stageMask?: number;
    syllabusNode?: string;
    syllabusNodes?: string[];
    syllabusMask?: number;
    curriculumStrict?: boolean;
}): KbCatalogPrfAnchorResult;
export declare function resolveWebSearchScope({ requestedScope, catalogMatch, enableKbHybrid, exam, exams, examMask, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, }?: {
    requestedScope?: WebSearchScope;
    catalogMatch?: KbCatalogPrfAnchorResult | null;
    enableKbHybrid?: boolean;
    exam?: string;
    exams?: string[];
    examMask?: number;
    stage?: string;
    stages?: string[];
    stageMask?: number;
    syllabusNode?: string;
    syllabusNodes?: string[];
    syllabusMask?: number;
    curriculumStrict?: boolean;
}): WebSearchScopeResolution;
export declare function normalizeKbHybridSearchHits(rawKbResult?: any, { limit }?: {
    limit?: number;
}): LocalKbSearchHit[];
/**
 * Single-pass Reciprocal Rank Fusion (RRF) combining local `[S#]` KB hits and live `[W#]` web hits.
 */
export declare function fuseLocalAndWebHitsRrf({ webHits, localHits, query, k, limit, }?: {
    webHits?: SearchHit[];
    localHits?: LocalKbSearchHit[];
    query?: string;
    k?: number;
    limit?: number;
}): {
    unifiedHits: UnifiedSearchHit[];
    webHits: SearchHit[];
    localHits: LocalKbSearchHit[];
};
/**
 * Step 2 — One-Round Self-Evaluative Residual Search Planner (Seek + WebFilter).
 * Emits 1–2 corrective Round-2 sub-queries using missing Round 1 clauses/entities,
 * Seek anchor terms from top clean hits (+ cached PromptPRF terms), and WebFilter site:/-site: operators.
 */
export declare function planResidualWebSearchQueries({ query, mode, domains, hits, candidates, prefetchedPassagesByUrl, saturation, executedSubQueries, externalAnchorTerms, }?: {
    query?: string;
    mode?: WebSearchMode;
    domains?: string[];
    hits?: SearchHit[];
    candidates?: any[];
    prefetchedPassagesByUrl?: Map<string, {
        title?: string;
        passageText?: string;
        publishedAt?: string;
    }> | Record<string, any>;
    saturation?: {
        saturationStatus?: string;
        reason?: string;
        missingClauses?: string[];
        missingEntities?: string[];
    } | null;
    executedSubQueries?: string[];
    externalAnchorTerms?: string[];
}): ResidualSearchPlan;
export declare function mergeParallelSearchResults(subResults?: Array<{
    subQuery?: string;
    ok?: boolean;
    backend?: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    searchQueries?: string[];
    warnings?: string[];
    error?: string;
}>, { domains, limit }?: {
    domains?: string[];
    limit?: number;
}): {
    ok: boolean;
    backend: WebSearchProvider;
    answerSummary: string;
    hits: SearchHit[];
    searchQueries: string[];
    warnings: string[];
};
//# sourceMappingURL=web-search-planning.d.ts.map