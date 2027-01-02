export declare const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export declare const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export declare const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export declare const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchScope = "web" | "hybrid" | "local";
export type WebSearchProvider = "gemini_grounding" | "tavily" | "exa" | "tavily_exa" | "brave" | "searxng" | "arxiv" | "wikipedia" | "openalex" | "rbi_rss" | "sebi_rss" | "pib_rss" | "bing_news_rss" | "un_news_rss" | "wto_news_rss" | "sbi_careers" | "ibps_notices" | "budget_releases" | "public_federated" | "direct_fetch" | "kb_hybrid" | "none";
export type BankingSyllabusStage = "prelims" | "mains" | "descriptive" | "interview";
export type BankingSyllabusSubject = "general-awareness" | "maths" | "reasoning" | "english" | "descriptive";
export type BankingAuthorityKind = "central_bank" | "regulator" | "govt_press" | "exam_body" | "psb_official" | "budget_survey" | "secondary";
export interface BankingSyllabusMeta {
    exam: "sbi-po";
    stage: BankingSyllabusStage;
    stageMask?: number;
    subject: BankingSyllabusSubject;
    syllabusNodes?: string[];
    syllabusMask?: number;
    authorityKind: BankingAuthorityKind;
    circularId?: string;
    effectiveDate?: string;
}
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
    consensusProviders?: number;
    recencyScore?: number;
    prefetched?: boolean;
    chamferScore?: number;
    rrfScore?: number;
    riskScore?: number;
    authorityScore?: number;
    authorityTier?: WebAuthorityTier;
    llmVerified?: boolean;
    debiasedConsensus?: boolean;
    syllabusMeta?: BankingSyllabusMeta;
    ktBoost?: number;
    ktTopic?: string;
    ktHighConf?: boolean;
    ktPrereqTriggered?: boolean;
}
export interface WebAmbiguityFilterSummary {
    executed: boolean;
    dualOrder: boolean;
    thinkingLevel: string;
    selectionMode?: "dual_end" | "listwise";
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
    syllabusMeta?: BankingSyllabusMeta;
}
export interface KbCatalogTopicMatch {
    key: string;
    title: string;
    subject: string;
    kind: "topic" | "general_shard" | "entity_bridge";
    score: number;
    exams?: string[];
    examMask?: number;
    stages?: BankingSyllabusStage[];
    stageMask?: number;
    syllabusNodes?: string[];
    syllabusMask?: number;
}
export interface CurriculumGateSummary {
    active: boolean;
    exams?: string[];
    examMask?: number;
    stages?: BankingSyllabusStage[];
    stageMask?: number;
    syllabusNodes?: string[];
    syllabusMask?: number;
    prunedCount?: number;
    admissibleCount?: number;
    curriculumStrict?: boolean;
}
export interface KbCatalogPrfAnchorResult {
    matchedTopics: KbCatalogTopicMatch[];
    anchorTerms: string[];
    expandedQuery: string;
    isShortOrUnderspecified: boolean;
    hasRelevantLocalTopics: boolean;
    relevanceScore: number;
    curriculumGate?: CurriculumGateSummary;
}
export interface WebSearchScopeResolution {
    scope: WebSearchScope;
    requestedScope?: WebSearchScope;
    autoSelected: boolean;
    reason: string;
    curriculumGate?: CurriculumGateSummary;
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
            exam: {
                type: string;
                minLength: number;
                maxLength: number;
                description: string;
            };
            stage: {
                type: string;
                enum: string[];
                description: string;
            };
            syllabusNodes: {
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
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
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
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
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
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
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
        exam?: string | undefined;
        stage?: {} | undefined;
        stages?: unknown[] | undefined;
        syllabusNodes?: unknown[] | undefined;
        curriculumStrict?: boolean | undefined;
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
export declare const BANKING_AUTHORITY_FEEDS: Readonly<{
    rbi_press_releases: "https://m.rbi.org.in/pressreleases_rss.xml";
    rbi_notifications: "https://m.rbi.org.in/notifications_rss.xml";
    sebi_rss: "https://www.sebi.gov.in/sebirss.xml";
    pib_rss: "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3&reg=3";
    pib_hindi_rss: "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3&reg=3";
    un_news_rss: "https://news.un.org/feed/subscribe/en/news/all/rss.xml";
    wto_news_rss: "https://www.wto.org/library/rss/latest_news_e.xml";
    sbi_careers: "https://sbi.co.in/web/careers/current-openings";
    ibps_notices: "https://www.ibps.in/";
    budget_releases: "https://www.indiabudget.gov.in/";
}>;
export declare function isBankingStudyQuery(query?: string, domains?: string[]): boolean;
/**
 * FinSage (arXiv:2504.14493) + CHSR-RRF (arXiv:2609.02913) structured SBI PO syllabus & regulatory metadata extractor.
 */
export declare function extractBankingSyllabusMetadata({ query, title, snippet, url, domain, publishedAt, provider, }?: {
    query?: string;
    title?: string;
    snippet?: string;
    url?: string;
    domain?: string;
    publishedAt?: string;
    provider?: WebSearchProvider;
}): BankingSyllabusMeta | undefined;
export type PublicFallbackBackend = "searxng" | "rbi_rss" | "sebi_rss" | "pib_rss" | "bing_news_rss" | "un_news_rss" | "wto_news_rss" | "sbi_careers" | "ibps_notices" | "budget_releases" | "arxiv" | "wikipedia" | "openalex";
export declare function planPublicFallbackBackends({ query, domains, hasSearxng, }?: {
    query?: string;
    domains?: string[];
    hasSearxng?: boolean;
}): PublicFallbackBackend[];
export declare function formatExaDateBounds({ recencyDays, targetDateIso, nowMs, }?: {
    recencyDays?: number;
    targetDateIso?: string;
    nowMs?: number;
}): {
    startPublishedDate?: string;
    endPublishedDate?: string;
};
export declare function normalizeSerpSearchHits(provider: "tavily" | "exa" | "brave" | "searxng" | "arxiv" | "wikipedia" | "openalex" | "rbi_rss" | "sebi_rss" | "pib_rss" | "bing_news_rss" | "un_news_rss" | "wto_news_rss" | "sbi_careers" | "ibps_notices" | "budget_releases", rawJson?: any, { domains, limit, query }?: {
    domains?: string[];
    limit?: number;
    query?: string;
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
export declare function isLikelyEmptySpaHtml(rawHtml?: string, extractedMarkdown?: string): boolean;
export declare function buildWebIdfMap(items?: any[]): Record<string, number>;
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
export declare function extractBestQuoteSpan(text?: string, query?: string, maxChars?: number): string;
export declare const WEB_NAV_BOILERPLATE_LINE_RE: RegExp;
export declare const WEB_MD_LINK_ONLY_LINE_RE: RegExp;
export declare const WEB_BOILERPLATE_HEADING_RE: RegExp;
export declare function extractClaimScalarTokens(text?: string): string[];
//# sourceMappingURL=web-search-normalize.d.ts.map