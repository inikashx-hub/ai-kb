export declare const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export declare const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export declare const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export declare const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchScope = "web" | "hybrid" | "local";
export type WebSearchProvider = "gemini_grounding" | "tavily" | "brave" | "searxng" | "arxiv" | "wikipedia" | "openalex" | "public_federated" | "direct_fetch" | "kb_hybrid" | "none";
export type WebStaticityTier = "volatile" | "semi_static" | "static_immutable";
export type WebAuthorityTier = "primary_authority" | "official_reference" | "standard" | "low_trust_seo";
export type WebClaimVerdictStatus = "supported" | "partially_supported" | "contradicted" | "unverified";
export type SemanticCiteClass = "Supported" | "Partially Supported" | "Unsupported" | "Uncertain";
export type WebSpanEntailmentStatus = "entailed" | "partial_topic_match" | "unverified_span" | "contradicted";
export interface LocatedQuoteSpan {
    quoteSpan: string;
    quoteOffset: number;
    quoteLength: number;
    quoteFingerprint: string;
    contentFingerprint: string;
}
export interface WebEvidenceSpan {
    citeKey: string;
    url: string;
    canonicalUrl?: string;
    publishedDate?: string;
    quoteSpan: string;
    quoteOffset?: number;
    quoteLength?: number;
    quoteFingerprint?: string;
    contentFingerprint?: string;
    entailmentStatus?: WebSpanEntailmentStatus;
    entailmentScore?: number;
}
export interface WebClaimVerdict {
    claim: string;
    verdict: WebClaimVerdictStatus;
    semanticCiteClass: SemanticCiteClass;
    confidence: number;
    rationale: string;
    citeKeys: string[];
    evidenceSpans?: WebEvidenceSpan[];
    spanEntailmentStatus?: WebSpanEntailmentStatus;
    phantomCitationBlocked?: boolean;
}
export interface WebVerifySummaryStats {
    totalClaims: number;
    supported: number;
    partiallySupported: number;
    unsupported: number;
    uncertain: number;
    conflictCount: number;
}
export interface WebInjectionGuardSummary {
    flagged: boolean;
    risk: "none" | "medium" | "high";
    reasons: string[];
    neutralizedCount: number;
    blockedUrlsCount?: number;
}
export interface WebFidesTypedPayload {
    pageTitle: string;
    canonicalUrl: string;
    contentType: "article" | "portal" | "form" | "docs" | "other";
    summaryBullets: string[];
    keyEntities: Array<{
        kind: string;
        value: string;
    }>;
    extractedLinks: Array<{
        label: string;
        url: string;
        untrustedCandidate: true;
    }>;
    interactiveHint: string;
    suspiciousDirectivesDetected: boolean;
    suspiciousReason: string;
}
export interface SearchHit {
    id: string;
    index: number;
    citeKey: string;
    title: string;
    url: string;
    canonicalUrl?: string;
    domain: string;
    snippet: string;
    publishedAt?: string;
    publishedDate?: string;
    provider: WebSearchProvider;
    score?: number;
    quoteSpan?: string;
    quoteOffset?: number;
    quoteLength?: number;
    quoteFingerprint?: string;
    contentFingerprint?: string;
    subQueryMatches?: number;
    recencyScore?: number;
    prefetched?: boolean;
    chamferScore?: number;
    rrfScore?: number;
    riskScore?: number;
    authorityScore?: number;
    authorityTier?: WebAuthorityTier;
    llmVerified?: boolean;
    debiasedConsensus?: boolean;
}
export interface WebAmbiguityFilterSummary {
    executed: boolean;
    dualOrder: boolean;
    thinkingLevel: string;
    poolSize: number;
    keptCount: number;
    droppedCount: number;
    reason: string;
}
export interface WebResidualSearchSummary {
    executed: boolean;
    rounds: number;
    triggerReason: string;
    residualQueries: string[];
    missingClauses: string[];
    missingEntities: string[];
    anchorTerms: string[];
    excludedDomains: string[];
    siteHints: string[];
    newHitsAdded: number;
    beforeSaturation: "sufficient" | "refine_needed";
    afterSaturation: "sufficient" | "refine_needed";
}
export interface WebPromptPrfFeatures {
    url: string;
    canonicalUrl?: string;
    title?: string;
    entities: string[];
    dates: string[];
    numericFacts: string[];
    headings: string[];
    headerLine: string;
}
export interface WebLiragEvidenceTuple {
    citeKey: string;
    date: string;
    entityMetric: string;
    claimSpan: string;
    title: string;
    url: string;
    canonicalUrl?: string;
    prefetched?: boolean;
    authorityTier?: WebAuthorityTier;
    quoteOffset?: number;
    quoteLength?: number;
    quoteFingerprint?: string;
    contentFingerprint?: string;
}
export interface WebPromptPrfContextSummary {
    matchedCount: number;
    matchedUrls: string[];
    anchorTerms: string[];
    headerLines: string[];
}
export interface ResidualSearchPlan {
    shouldSearch: boolean;
    reason: string;
    subQueries: string[];
    missingClauses: string[];
    missingEntities: string[];
    anchorTerms: string[];
    excludedDomains: string[];
    siteHints: string[];
}
export interface LocalKbSearchHit {
    id: string;
    docId?: string;
    index: number;
    citeKey: string;
    sourceKind: "local_kb";
    title: string;
    url: string;
    relPath: string;
    subject?: string;
    topicKey?: string;
    category?: string;
    date?: string;
    publishedDate?: string;
    snippet: string;
    quoteSpan?: string;
    provider: "kb_hybrid";
    score?: number;
    chamfer?: number;
    rrfScore?: number;
    unifiedRrfScore?: number;
    viaGraph?: boolean;
    viaBridge?: boolean;
    hooks?: string[];
    matchedQuestions?: string[];
}
export interface UnifiedSearchHit {
    citeKey: string;
    sourceKind: "local_kb" | "web";
    rank: number;
    unifiedRrfScore: number;
    webRank?: number;
    localRank?: number;
    title: string;
    url: string;
    canonicalUrl?: string;
    relPath?: string;
    domain?: string;
    subject?: string;
    topicKey?: string;
    category?: string;
    publishedDate?: string;
    snippet: string;
    quoteSpan?: string;
    quoteOffset?: number;
    quoteLength?: number;
    quoteFingerprint?: string;
    contentFingerprint?: string;
    provider: WebSearchProvider;
    score?: number;
    authorityTier?: WebAuthorityTier;
    prefetched?: boolean;
    llmVerified?: boolean;
}
export interface KbCatalogTopicMatch {
    key: string;
    title: string;
    subject: string;
    kind: "topic" | "general_shard" | "entity_bridge";
    score: number;
}
export interface KbCatalogPrfAnchorResult {
    matchedTopics: KbCatalogTopicMatch[];
    anchorTerms: string[];
    expandedQuery: string;
    isShortOrUnderspecified: boolean;
    hasRelevantLocalTopics: boolean;
    relevanceScore: number;
}
export interface WebSearchScopeResolution {
    scope: WebSearchScope;
    requestedScope?: WebSearchScope;
    autoSelected: boolean;
    reason: string;
}
export declare const WEB_SEARCH_TOOLS_LIST_TTL_MS: number;
export declare const WEB_SEARCH_RESOURCES_LIST_TTL_MS: number;
export declare const REALTIME_WEB_SEARCH_TOOLS: ({
    name: string;
    description: string;
    annotations: {
        readOnlyHint: boolean;
    };
    inputSchema: {
        type: string;
        properties: {
            query: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
            scope: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            recencyDays: {
                type: string;
                minimum: number;
                maximum: number;
                description: string;
            };
            mode: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            domains: {
                type: string;
                minItems: number;
                maxItems: number;
                items: {
                    type: string;
                    minLength: number;
                    maxLength: number;
                };
                description: string;
            };
            url?: undefined;
            focusQuery?: undefined;
            maxChars?: undefined;
            claims?: undefined;
            referenceUrls?: undefined;
            target?: undefined;
            sinceIso?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    annotations: {
        readOnlyHint: boolean;
    };
    inputSchema: {
        type: string;
        properties: {
            query?: undefined;
            scope?: undefined;
            recencyDays?: undefined;
            mode?: undefined;
            domains?: undefined;
            url: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
            focusQuery: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
            maxChars: {
                type: string;
                minimum: number;
                maximum: number;
                default: number;
                description: string;
            };
            claims?: undefined;
            referenceUrls?: undefined;
            target?: undefined;
            sinceIso?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    annotations: {
        readOnlyHint: boolean;
    };
    inputSchema: {
        type: string;
        properties: {
            query?: undefined;
            scope?: undefined;
            recencyDays?: undefined;
            mode?: undefined;
            domains?: undefined;
            url?: undefined;
            focusQuery?: undefined;
            maxChars?: undefined;
            claims: {
                type: string;
                minItems: number;
                maxItems: number;
                items: {
                    type: string;
                    minLength: number;
                    maxLength: number;
                };
                description: string;
            };
            referenceUrls: {
                type: string;
                minItems: number;
                maxItems: number;
                items: {
                    type: string;
                    minLength: number;
                    maxLength: number;
                };
                description: string;
            };
            target?: undefined;
            sinceIso?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    annotations: {
        readOnlyHint: boolean;
    };
    inputSchema: {
        type: string;
        properties: {
            query?: undefined;
            scope?: undefined;
            recencyDays?: undefined;
            mode?: undefined;
            domains?: undefined;
            url?: undefined;
            focusQuery?: undefined;
            maxChars?: undefined;
            claims?: undefined;
            referenceUrls?: undefined;
            target: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
            sinceIso: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
        };
        required: string[];
    };
})[];
export declare const REALTIME_WEB_SEARCH_RESOURCES: {
    uri: string;
    name: string;
    description: string;
    mimeType: string;
}[];
export declare function buildRealtimeWebSearchToolsListResult({ tools, enabled, ttlMs, manifestDigest, }?: {
    tools?: any[];
    enabled?: boolean;
    ttlMs?: number;
    manifestDigest?: string;
}): {
    tools: any[];
    ttlMs: number;
    _meta: {
        ttlMs: number;
        cacheScope: string;
        schemaAuditVersion: string;
        manifestDigest?: string | undefined;
    };
};
export declare function buildRealtimeWebSearchResourcesListResult({ resources, ttlMs, manifestDigest, }?: {
    resources?: any[];
    ttlMs?: number;
    manifestDigest?: string;
}): {
    resources: any[];
    ttlMs: number;
    _meta: {
        ttlMs: number;
        cacheScope: string;
        manifestDigest?: string | undefined;
    };
};
export declare function auditToolSchemaQuality2602(tool?: any, allTools?: any[]): {
    toolName: string;
    passed: boolean;
    scorePct: number;
    issues: string[];
    descriptionLength: number;
    paramCount: number;
    documentedParamCount: number;
    boundedParamCount: number;
    hasValidJsonExample: boolean;
};
export declare function extractDomainFromUrl(rawUrl?: string): string;
export declare function normalizeDomainList(domains: any): string[];
export declare function normalizeSearchArgs(rawArgs?: any): {
    ok: false;
    error: string;
    args?: undefined;
} | {
    error?: undefined;
    ok: true;
    args: {
        query: string;
        recencyDays: number;
        mode: WebSearchMode;
        domains: string[];
        scope?: WebSearchScope | undefined;
    };
};
export declare function normalizePassageArgs(rawArgs?: any, { allowLoopbackForTest }?: {
    allowLoopbackForTest?: boolean;
}): {
    ok: false;
    error: string;
    args?: undefined;
} | {
    error?: undefined;
    ok: true;
    args: {
        url: string;
        focusQuery: string;
        maxChars: number;
    };
};
export declare function normalizeVerifyArgs(rawArgs?: any, { allowLoopbackForTest }?: {
    allowLoopbackForTest?: boolean;
}): {
    ok: false;
    error: string;
    args?: undefined;
} | {
    error?: undefined;
    ok: true;
    args: {
        claims: any;
        referenceUrls: string[];
        rejectedUrls: {
            url: string;
            reason: string;
        }[];
    };
};
export declare function computeRecencyDaysSinceIso(sinceIso?: string, nowMs?: number): number;
export declare function normalizeWatchDeltaArgs(rawArgs?: any, { allowLoopbackForTest, nowMs }?: {
    allowLoopbackForTest?: boolean;
    nowMs?: number;
}): {
    ok: false;
    error: string;
    args?: undefined;
} | {
    error?: undefined;
    ok: true;
    args: {
        target: string;
        isUrl: boolean;
        sinceIso: string;
        recencyDays: number;
    };
};
export declare function buildGroundedSearchPrompt({ query, recencyDays, mode, domains, todayIso, }: {
    query: string;
    recencyDays?: number;
    mode?: WebSearchMode;
    domains?: string[];
    todayIso?: string;
}): string;
export declare function extractGeminiInteractionSearchResult(interaction?: any, { domains }?: {
    domains?: string[];
}): {
    answerSummary: string;
    hits: SearchHit[];
    searchQueries: string[];
};
export declare function planPublicFallbackBackends({ query, domains, hasSearxng, }?: {
    query?: string;
    domains?: string[];
    hasSearxng?: boolean;
}): Array<"searxng" | "arxiv" | "wikipedia" | "openalex">;
export declare function normalizeSerpSearchHits(provider: "tavily" | "brave" | "searxng" | "arxiv" | "wikipedia" | "openalex", rawJson?: any, { domains, limit }?: {
    domains?: string[];
    limit?: number;
}): {
    answerSummary: string;
    hits: SearchHit[];
};
export declare function filterHitsByDomains(hits?: SearchHit[], domains?: string[]): SearchHit[];
export declare function filterSafePublicWebHits<T extends {
    url?: string;
}>(rawHits?: T[], { allowLoopbackForTest }?: {
    allowLoopbackForTest?: boolean;
}): {
    hits: T[];
    blockedUrls: Array<{
        url: string;
        reason: string;
    }>;
};
export declare function sanitizeWebEvidenceField(rawText?: any, { maxChars, fieldName, preserveNewlines, }?: {
    maxChars?: number;
    fieldName?: string;
    preserveNewlines?: boolean;
}): {
    cleanText: string;
    flagged: boolean;
    risk: "none" | "medium" | "high";
    reasons: string[];
    neutralizedCount: number;
};
export declare function buildWebConnectorTypedPayload({ pageTitle, canonicalUrl, contentType, summaryBullets, keyEntities, hits, injectionGuard, allowLoopbackForTest, }: {
    pageTitle?: string;
    canonicalUrl?: string;
    contentType?: "article" | "portal" | "form" | "docs" | "other";
    summaryBullets?: string[];
    keyEntities?: Array<{
        kind: string;
        value: string;
    }>;
    hits?: SearchHit[];
    injectionGuard?: WebInjectionGuardSummary;
    allowLoopbackForTest?: boolean;
}): WebFidesTypedPayload;
export declare function assignWebCiteKeys(rawHits?: Array<Partial<SearchHit>>): SearchHit[];
export declare function computeContentFingerprint(text?: string): string;
export interface TemporalWebSearchPolicy {
    hasTemporalCue: boolean;
    explicitRecencyDays: number;
    effectiveRecencyDays: number;
    recencyBoost: number;
    recencyHalfLifeDays: number;
    staticityTier: WebStaticityTier;
    ttlMs: number;
    cueReason: string;
}
export declare function inferTemporalWebSearchPolicy({ query, recencyDays, nowMs, }?: {
    query?: string;
    recencyDays?: number;
    nowMs?: number;
}): TemporalWebSearchPolicy;
export declare function classifyWebUrlStaticityTier(rawUrl?: string): {
    tier: WebStaticityTier;
    ttlMs: number;
};
export declare function resolvePassageStaticityPolicy(rawUrl?: string, focusQuery?: string, nowMs?: number): {
    tier: WebStaticityTier;
    ttlMs: number;
};
export declare function canonicalizeWebSearchUrl(rawUrl?: string): string;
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
export declare function extractKbCatalogPrfAnchors({ query, catalog, maxAnchorTerms, }?: {
    query?: string;
    catalog?: any;
    maxAnchorTerms?: number;
}): KbCatalogPrfAnchorResult;
export declare function resolveWebSearchScope({ requestedScope, catalogMatch, enableKbHybrid, }?: {
    requestedScope?: WebSearchScope;
    catalogMatch?: KbCatalogPrfAnchorResult | null;
    enableKbHybrid?: boolean;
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
export declare function isLikelyEmptySpaHtml(rawHtml?: string, extractedMarkdown?: string): boolean;
export declare function verifyQuoteSpanInSource(quoteSpan?: string, sourceText?: string, { maxChars, expandToSentence }?: {
    maxChars?: number;
    expandToSentence?: boolean;
}): {
    present: boolean;
    offset: number;
    length: number;
    verbatimSpan: string;
    expandedSentence: string;
};
export declare function locateVerbatimQuoteSpan({ sourceText, query, preferredSpan, maxChars, expandToSentence, }?: {
    sourceText?: string;
    query?: string;
    preferredSpan?: string;
    maxChars?: number;
    expandToSentence?: boolean;
}): LocatedQuoteSpan;
export interface WebMarkdownChunk {
    chunkId: string;
    idx: number;
    heading: string;
    title: string;
    url: string;
    text: string;
    rawChars: number;
}
export interface EvidencePruningStats {
    chunksEvaluated: number;
    rawChars: number;
    prunedChars: number;
    tokenReductionPct: number;
    lateInteractionUsed: boolean;
    sentencesEvaluated?: number;
    sentencesKept?: number;
    dedupedSpans?: number;
    prefixCacheOrder?: boolean;
}
export declare function normalizeUnitVec(vec: unknown): number[];
export declare function isBoilerplateWebBlock(blockText?: string): boolean;
export declare function chunkWebMarkdownBlocks(mdText?: string, { title, url, maxBlocks, targetChunkChars, }?: {
    title?: string;
    url?: string;
    maxBlocks?: number;
    targetChunkChars?: number;
}): WebMarkdownChunk[];
/**
 * EXIT (arXiv:2412.12559) + Provence (arXiv:2501.16214) + RAGBoost (arXiv:2511.07117)
 * Context-aware sentence-level extractive pruning with adaptive thresholding,
 * immediate dependency-anchor retention, and fingerprint deduplication.
 */
export declare function pruneChunkContextAwareSentences(chunkText?: string, { heading, origTokens, synTokens, rawQLow, budget, seenSentenceFingerprints, }?: {
    heading?: string;
    origTokens?: string[];
    synTokens?: string[];
    rawQLow?: string;
    budget?: number;
    seenSentenceFingerprints?: Set<string>;
}): {
    prunedBlock: string;
    sentencesEvaluated: number;
    sentencesKept: number;
    dedupedSpans: number;
};
export declare function prunePassageWithHybridEvidence({ fullMarkdown, url, title, focusQuery, maxChars, queryVecs, clauseWeights, chunkVecsById, nowMs, publishedAt, recencyHalfLifeDays, recencyBoost, }?: {
    fullMarkdown?: string;
    url?: string;
    title?: string;
    focusQuery?: string;
    maxChars?: number;
    queryVecs?: number[][];
    clauseWeights?: number[];
    chunkVecsById?: Map<string, number[]> | Record<string, number[]>;
    nowMs?: number;
    publishedAt?: string;
    recencyHalfLifeDays?: number;
    recencyBoost?: number;
}): {
    prunedText: string;
    selectedChunks: WebMarkdownChunk[];
    chunksEvaluated: number;
    rawChars: number;
    prunedChars: number;
    tokenReductionPct: number;
    usedLateInteraction: boolean;
    bestBm25: number;
    bestChamfer: number;
    chunkDocVecs: number[][];
    sentencesEvaluated: number;
    sentencesKept: number;
    dedupedSpans: number;
    prefixCacheOrder: boolean;
};
/**
 * AuthGR-inspired (ACL 2026 Industry) heuristic source-authority & anti-SEO-spam scorer.
 */
export declare function computeWebSourceAuthoritySignal({ url, domain, rawTitle, rawSnippet, rawPassage, focusedPassage, }?: {
    url?: string;
    domain?: string;
    rawTitle?: string;
    rawSnippet?: string;
    rawPassage?: string;
    focusedPassage?: string;
}): {
    authorityScore: number;
    tier: WebAuthorityTier;
    bmBoost: number;
    riskBump: number;
    reasons: string[];
};
export declare function computeWebCandidateRiskSignals({ url, domain, rawTitle, rawSnippet, safeTitle, safeSnippet, rawPassage, focusedPassage, bmScore, query, }?: {
    url?: string;
    domain?: string;
    rawTitle?: string;
    rawSnippet?: string;
    safeTitle?: string;
    safeSnippet?: string;
    rawPassage?: string;
    focusedPassage?: string;
    bmScore?: number;
    query?: string;
}): {
    injectionFlagged: boolean;
    seoSpamFlagged: boolean;
    thinContentFlagged: boolean;
    authorityScore: number;
    authorityTier: WebAuthorityTier;
    authorityBoost: number;
    riskBump: number;
    reasons: string[];
};
export declare function rerankAndPruneWebHits({ query, hits, prefetchedPassagesByUrl, temporalPolicy, queryVecs, clauseWeights, docVecsByUrl, chunkVecsByUrl, maxHits, nowMs, }?: {
    query?: string;
    hits?: SearchHit[];
    prefetchedPassagesByUrl?: Map<string, {
        title?: string;
        passageText?: string;
        publishedAt?: string;
    }> | Record<string, any>;
    temporalPolicy?: TemporalWebSearchPolicy | null;
    queryVecs?: number[][];
    clauseWeights?: number[];
    docVecsByUrl?: Map<string, number[][]> | Record<string, number[][]>;
    chunkVecsByUrl?: Map<string, Record<string, number[]> | Map<string, number[]>> | Record<string, any>;
    maxHits?: number;
    nowMs?: number;
}): {
    hits: SearchHit[];
    candidates: any[];
    temporalPolicy: TemporalWebSearchPolicy;
    evidencePruning: EvidencePruningStats;
};
export declare function buildWebFilterCandidatePool(rerankedCandidates?: any[], maxPool?: number): any[];
export declare function applyWebAmbiguityFilterResults({ rerankedCandidates, rerankedHits, parsedVerdict, query, maxPool, }: {
    rerankedCandidates: any[];
    rerankedHits: SearchHit[];
    parsedVerdict: any;
    query?: string;
    maxPool?: number;
}): {
    hits: SearchHit[];
    candidates: any[];
    keptCount: number;
    droppedCount: number;
    droppedUrls: string[];
    debiasedConsensus: boolean;
    reason: string;
};
export declare function assessWebSearchSaturation(rerankedCandidates?: any[], { query, filterApplied, droppedCount, }?: {
    query?: string;
    filterApplied?: boolean;
    droppedCount?: number;
}): {
    saturationStatus: "sufficient" | "refine_needed";
    reason: string;
    filterDecision: {
        required: boolean;
        dualOrder: boolean;
        thinkingLevel: string;
        reason: string;
    };
    borderlineIds: string[];
    earlyTermination: {
        shouldTerminate: boolean;
        reason: string;
        headroom: number;
        saturationRatio: number;
        upperRatio: number;
    };
    missingClauses: string[];
    missingEntities: string[];
    clauseCoverage: number;
};
export declare function detectWebSourceContradictions(hits?: SearchHit[], prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
    publishedAt?: string;
}> | Record<string, any>, query?: string): any[];
export declare function normalizeSemanticCiteVerdict(raw?: string): {
    verdict: WebClaimVerdictStatus;
    semanticCiteClass: SemanticCiteClass;
};
export declare const WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA: {
    type: string;
    properties: {
        verdicts: {
            type: string;
            items: {
                type: string;
                properties: {
                    claim: {
                        type: string;
                    };
                    verdict: {
                        type: string;
                        enum: string[];
                    };
                    confidence: {
                        type: string;
                    };
                    rationale: {
                        type: string;
                    };
                    evidenceQuote: {
                        type: string;
                    };
                    sourceIndices: {
                        type: string;
                        items: {
                            type: string;
                        };
                    };
                };
                required: string[];
            };
        };
    };
    required: string[];
};
export declare function buildWebClaimVerificationPrompt({ claims, evidenceEntries, todayIso, }: {
    claims: string[];
    evidenceEntries: Array<{
        citeKey?: string;
        url?: string;
        title?: string;
        publishedDate?: string;
        passageText?: string;
    }>;
    todayIso?: string;
}): string;
export declare function selectRelevantCachedPassagesForClaims(claims?: string[], cachedEntries?: Array<{
    url?: string;
    finalUrl?: string;
    title?: string;
    fullMarkdown?: string;
    publishedDate?: string;
}>, { maxPassages }?: {
    maxPassages?: number;
}): any[];
/**
 * Step 6 — Verbatim Span-Entailment Evaluator (Beyond Hallucinated References / HalluCitation).
 * Verifies claim entailment directly against the exact cited `quoteSpan` rather than whole-page topic overlap.
 */
export declare function evaluateSpanEntailment({ claim, quoteSpan, title, url, }: {
    claim: string;
    quoteSpan: string;
    title?: string;
    url?: string;
}): {
    status: WebSpanEntailmentStatus;
    score: number;
    spanMatchedCount: number;
    claimTokenCount: number;
    predicateMatchedCount: number;
    predicateTokenCount: number;
    scalarMatchedCount: number;
    scalarCount: number;
    scalarConflict: boolean;
    topicOnlyMismatch: boolean;
    reason: string;
};
export declare function auditClaimsAgainstEvidence({ claims, hits, passageMap, conflicts, llmVerdicts, }: {
    claims: string[];
    hits?: SearchHit[];
    passageMap?: Map<string, {
        title?: string;
        passageText?: string;
        publishedAt?: string;
        publishedDate?: string;
    }> | Record<string, any>;
    conflicts?: any[];
    llmVerdicts?: any[];
}): {
    verdicts: WebClaimVerdict[];
    summaryStats: WebVerifySummaryStats;
};
export declare function formatRealtimeSearchMcpResult({ query, mode, scope, scopeReason, recencyDays, domains, backend, answerSummary, hits, localHits, warnings, subQueries, prefetchedUrls, conflicts, saturationStatus, saturationReason, ambiguityFilter, residualSearch, promptPrfContext, kbPrfContext, prfByUrl, temporalPolicy, evidencePruning, allowLoopbackForTest, blockedUrlsCount, }: {
    query: string;
    mode: WebSearchMode;
    scope?: WebSearchScope;
    scopeReason?: string;
    recencyDays?: number;
    domains?: string[];
    backend: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    localHits?: LocalKbSearchHit[];
    warnings?: string[];
    subQueries?: string[];
    prefetchedUrls?: string[];
    conflicts?: any[];
    saturationStatus?: "sufficient" | "refine_needed";
    saturationReason?: string;
    ambiguityFilter?: WebAmbiguityFilterSummary;
    residualSearch?: WebResidualSearchSummary;
    promptPrfContext?: WebPromptPrfContextSummary | null;
    kbPrfContext?: KbCatalogPrfAnchorResult | null;
    prfByUrl?: Map<string, WebPromptPrfFeatures> | Record<string, WebPromptPrfFeatures>;
    temporalPolicy?: TemporalWebSearchPolicy;
    evidencePruning?: EvidencePruningStats;
    allowLoopbackForTest?: boolean;
    blockedUrlsCount?: number;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        query: string;
        mode: WebSearchMode;
        scope: WebSearchScope;
        scopeReason?: string | undefined;
        recencyDays: number;
        domains: string[];
        backend: WebSearchProvider;
        answerSummary: string;
        hits: SearchHit[];
        localHits?: LocalKbSearchHit[] | undefined;
        unifiedHits?: UnifiedSearchHit[] | undefined;
        evidenceChains: WebLiragEvidenceTuple[];
        warnings: string[];
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: WebFidesTypedPayload;
        kbPrfContext?: KbCatalogPrfAnchorResult | undefined;
        promptPrfContext?: WebPromptPrfContextSummary | undefined;
        subQueries?: string[] | undefined;
        prefetchedUrls?: string[] | undefined;
        conflicts?: any[] | undefined;
        saturationStatus?: "refine_needed" | "sufficient" | undefined;
        saturationReason?: string | undefined;
        ambiguityFilter?: WebAmbiguityFilterSummary | undefined;
        residualSearch?: WebResidualSearchSummary | undefined;
        temporalPolicy?: TemporalWebSearchPolicy | undefined;
        evidencePruning?: EvidencePruningStats | undefined;
    };
};
export declare function formatPassageMcpResult({ url, finalUrl, title, focusQuery, maxChars, passageText, fullLength, mode, viaShadowApi, shadowRouteId, learnedShadowRoutes, staticityTier, ttlMs, chunksEvaluated, tokenReductionPct, sentencesKept, dedupedSpans, rawInjectionScan, usedLateInteraction, publishedDate, prfFeatures, allowLoopbackForTest, }: {
    url: string;
    finalUrl?: string;
    title?: string;
    focusQuery?: string;
    maxChars?: number;
    passageText?: string;
    fullLength?: number;
    mode?: string;
    viaShadowApi?: boolean;
    shadowRouteId?: string;
    learnedShadowRoutes?: Array<{
        routeId?: string;
        endpointUrl?: string;
        method?: string;
        schemaKeys?: string[];
    }>;
    staticityTier?: WebStaticityTier;
    ttlMs?: number;
    chunksEvaluated?: number;
    tokenReductionPct?: number;
    sentencesKept?: number;
    dedupedSpans?: number;
    rawInjectionScan?: {
        flagged: boolean;
        risk: "none" | "medium" | "high";
        reasons: string[];
        neutralizedCount: number;
    };
    usedLateInteraction?: boolean;
    publishedDate?: string;
    prfFeatures?: WebPromptPrfFeatures | null;
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        citeKey: string;
        url: string;
        finalUrl: string;
        canonicalUrl: string;
        publishedDate?: string | undefined;
        title: string;
        focusQuery: string;
        maxChars: number;
        mode: string;
        viaShadowApi: boolean;
        staticityTier: WebStaticityTier;
        ttlMs: number;
        chunksEvaluated?: number | undefined;
        tokenReductionPct?: number | undefined;
        sentencesKept?: number | undefined;
        dedupedSpans?: number | undefined;
        usedLateInteraction?: true | undefined;
        shadowRouteId?: string | undefined;
        learnedShadowRoutes?: {
            routeId?: string;
            endpointUrl?: string;
            method?: string;
            schemaKeys?: string[];
        }[] | undefined;
        learnedShadowRoutesCount?: number | undefined;
        fullLength: number;
        excerptLength: number;
        fingerprint: string;
        contentFingerprint: string;
        quoteSpan: string;
        quoteOffset: number;
        quoteLength: number;
        quoteFingerprint: string;
        prfFeatures?: WebPromptPrfFeatures | undefined;
        passageText: string;
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: WebFidesTypedPayload;
    };
};
export declare function formatVerifyClaimsMcpResult({ verdicts, hits, backend, referenceReadErrors, conflicts, summaryStats, usedCachedChunksCount, allowLoopbackForTest, }: {
    verdicts: Array<{
        claim: string;
        verdict: WebClaimVerdictStatus;
        semanticCiteClass?: SemanticCiteClass;
        confidence: number;
        rationale: string;
        citeKeys: string[];
        evidenceSpans?: WebEvidenceSpan[];
        spanEntailmentStatus?: WebSpanEntailmentStatus;
        phantomCitationBlocked?: boolean;
    }>;
    hits: SearchHit[];
    backend: WebSearchProvider | "cached_chunks";
    referenceReadErrors?: Array<{
        url: string;
        reason: string;
    }>;
    conflicts?: any[];
    summaryStats?: WebVerifySummaryStats;
    usedCachedChunksCount?: number;
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        backend: "cached_chunks" | WebSearchProvider;
        verdicts: WebClaimVerdict[];
        summaryStats: WebVerifySummaryStats;
        hits: SearchHit[];
        referenceReadErrors: {
            url: string;
            reason: string;
        }[];
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: WebFidesTypedPayload;
        conflicts?: any[] | undefined;
        usedCachedChunksCount?: number | undefined;
    };
};
export declare function formatWatchDeltaMcpResult({ target, sinceIso, recencyDays, isUrl, backend, summary, fingerprint, hits, warnings, allowLoopbackForTest, }: {
    target: string;
    sinceIso?: string;
    recencyDays?: number;
    isUrl?: boolean;
    backend: WebSearchProvider;
    summary: string;
    fingerprint?: string;
    hits?: SearchHit[];
    warnings?: string[];
    allowLoopbackForTest?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        target: string;
        sinceIso: string;
        recencyDays: number;
        isUrl: boolean;
        backend: WebSearchProvider;
        fingerprint: string;
        summary: string;
        hits: SearchHit[];
        warnings: string[];
        injectionGuard: WebInjectionGuardSummary;
        typedPayload: WebFidesTypedPayload;
    };
};
//# sourceMappingURL=web-search-mcp.d.ts.map