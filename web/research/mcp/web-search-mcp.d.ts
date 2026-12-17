export declare const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export declare const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export declare const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export declare const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchProvider = "gemini_grounding" | "tavily" | "brave" | "direct_fetch" | "none";
export type WebStaticityTier = "volatile" | "semi_static" | "static_immutable";
export interface SearchHit {
    id: string;
    index: number;
    citeKey: string;
    title: string;
    url: string;
    domain: string;
    snippet: string;
    publishedAt?: string;
    provider: WebSearchProvider;
    score?: number;
    quoteSpan?: string;
    subQueryMatches?: number;
    recencyScore?: number;
    prefetched?: boolean;
    chamferScore?: number;
    rrfScore?: number;
    riskScore?: number;
}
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
                description: string;
            };
            recencyDays: {
                type: string;
                description: string;
            };
            mode: {
                type: string;
                enum: string[];
                description: string;
            };
            domains: {
                type: string;
                items: {
                    type: string;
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
            recencyDays?: undefined;
            mode?: undefined;
            domains?: undefined;
            url: {
                type: string;
                description: string;
            };
            focusQuery: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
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
            recencyDays?: undefined;
            mode?: undefined;
            domains?: undefined;
            url?: undefined;
            focusQuery?: undefined;
            maxChars?: undefined;
            claims: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            referenceUrls: {
                type: string;
                items: {
                    type: string;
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
                description: string;
            };
            sinceIso: {
                type: string;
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
    };
};
export declare function normalizePassageArgs(rawArgs?: any, { allowLoopbackForTest }?: {
    allowLoopbackForTest?: boolean;
}): {
    args?: undefined;
    ok: false;
    error: string;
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
    args?: undefined;
    ok: false;
    error: string;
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
    args?: undefined;
    ok: false;
    error: string;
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
export declare function normalizeSerpSearchHits(provider: "tavily" | "brave", rawJson?: any, { domains, limit }?: {
    domains?: string[];
    limit?: number;
}): {
    answerSummary: string;
    hits: SearchHit[];
};
export declare function filterHitsByDomains(hits?: SearchHit[], domains?: string[]): SearchHit[];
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
}
export declare function normalizeUnitVec(vec: unknown): number[];
export declare function isBoilerplateWebBlock(blockText?: string): boolean;
export declare function chunkWebMarkdownBlocks(mdText?: string, { title, url, maxBlocks, targetChunkChars, }?: {
    title?: string;
    url?: string;
    maxBlocks?: number;
    targetChunkChars?: number;
}): WebMarkdownChunk[];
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
export declare function assessWebSearchSaturation(rerankedCandidates?: any[], { query }?: {
    query?: string;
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
};
export declare function detectWebSourceContradictions(hits?: SearchHit[], prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
    publishedAt?: string;
}> | Record<string, any>, query?: string): any[];
export declare function formatRealtimeSearchMcpResult({ query, mode, recencyDays, domains, backend, answerSummary, hits, warnings, subQueries, prefetchedUrls, conflicts, saturationStatus, temporalPolicy, evidencePruning, }: {
    query: string;
    mode: WebSearchMode;
    recencyDays?: number;
    domains?: string[];
    backend: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    warnings?: string[];
    subQueries?: string[];
    prefetchedUrls?: string[];
    conflicts?: any[];
    saturationStatus?: "sufficient" | "refine_needed";
    temporalPolicy?: TemporalWebSearchPolicy;
    evidencePruning?: EvidencePruningStats;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        query: string;
        mode: WebSearchMode;
        recencyDays: number;
        domains: string[];
        backend: WebSearchProvider;
        answerSummary: string;
        hits: SearchHit[];
        warnings: string[];
        subQueries?: string[];
        prefetchedUrls?: string[];
        conflicts?: any[];
        saturationStatus?: "refine_needed" | "sufficient";
        temporalPolicy?: TemporalWebSearchPolicy;
        evidencePruning?: EvidencePruningStats;
    };
};
export declare function formatPassageMcpResult({ url, finalUrl, title, focusQuery, maxChars, passageText, fullLength, mode, viaShadowApi, shadowRouteId, learnedShadowRoutes, staticityTier, ttlMs, chunksEvaluated, tokenReductionPct, usedLateInteraction, }: {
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
    usedLateInteraction?: boolean;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        citeKey: string;
        url: string;
        finalUrl: string;
        title: string;
        focusQuery: string;
        maxChars: number;
        mode: string;
        viaShadowApi: boolean;
        staticityTier: WebStaticityTier;
        ttlMs: number;
        chunksEvaluated?: number;
        tokenReductionPct?: number;
        usedLateInteraction?: true;
        shadowRouteId?: string;
        learnedShadowRoutes?: {
            routeId?: string;
            endpointUrl?: string;
            method?: string;
            schemaKeys?: string[];
        }[];
        learnedShadowRoutesCount?: number;
        fullLength: number;
        excerptLength: number;
        fingerprint: string;
        passageText: string;
    };
};
export declare function formatVerifyClaimsMcpResult({ verdicts, hits, backend, referenceReadErrors, }: {
    verdicts: Array<{
        claim: string;
        verdict: "supported" | "partially_supported" | "contradicted" | "unverified";
        confidence: number;
        rationale: string;
        citeKeys: string[];
    }>;
    hits: SearchHit[];
    backend: WebSearchProvider;
    referenceReadErrors?: Array<{
        url: string;
        reason: string;
    }>;
}): {
    content: {
        type: string;
        text: string;
    }[];
    structuredContent: {
        backend: WebSearchProvider;
        verdicts: {
            claim: string;
            verdict: "supported" | "partially_supported" | "contradicted" | "unverified";
            confidence: number;
            rationale: string;
            citeKeys: string[];
        }[];
        hits: SearchHit[];
        referenceReadErrors: {
            url: string;
            reason: string;
        }[];
    };
};
export declare function formatWatchDeltaMcpResult({ target, sinceIso, recencyDays, isUrl, backend, summary, fingerprint, hits, warnings, }: {
    target: string;
    sinceIso?: string;
    recencyDays?: number;
    isUrl?: boolean;
    backend: WebSearchProvider;
    summary: string;
    fingerprint?: string;
    hits?: SearchHit[];
    warnings?: string[];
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
    };
};
//# sourceMappingURL=web-search-mcp.d.ts.map