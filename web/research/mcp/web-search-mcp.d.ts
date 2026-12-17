export declare const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export declare const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export declare const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export declare const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchProvider = "gemini_grounding" | "tavily" | "brave" | "direct_fetch" | "none";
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
export declare function formatRealtimeSearchMcpResult({ query, mode, recencyDays, domains, backend, answerSummary, hits, warnings, }: {
    query: string;
    mode: WebSearchMode;
    recencyDays?: number;
    domains?: string[];
    backend: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    warnings?: string[];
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
    };
};
export declare function formatPassageMcpResult({ url, finalUrl, title, focusQuery, maxChars, passageText, fullLength, mode, viaShadowApi, }: {
    url: string;
    finalUrl?: string;
    title?: string;
    focusQuery?: string;
    maxChars?: number;
    passageText?: string;
    fullLength?: number;
    mode?: string;
    viaShadowApi?: boolean;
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