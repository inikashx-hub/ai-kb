/**
 * shadow-api.ts
 *
 * Unbrowse-inspired Shadow API Route-Graph Discovery & Three-Path Replay
 * ("Internal APIs Are All You Need", arXiv:2604.00694):
 *
 *   Path 1 (Local Shadow Cache): Replay learned first-party JSON/GraphQL endpoints
 *     over direct SSRF-guarded HTTP in milliseconds, bypassing headless Chromium.
 *   Path 2 (Browser Discovery): On cache miss or interactive/DOM requests, run
 *     Chromium and passively observe XHR/Fetch JSON traffic into the route graph.
 *   Path 3 (Self-Correcting Fallback): If a cached shadow route returns an error,
 *     empty payload, or auth wall, mark it drifted and transparently fall back to
 *     live browser execution in the same request.
 *
 * Security invariants:
 *   - Never caches Authorization, Cookie, X-API-Key, or CSRF headers.
 *   - Validates every discovered and replayed endpoint with `validatePublicWebUrl`.
 *   - Isolates route graphs strictly per `workspaceId`.
 */
export declare const SHADOW_API_MAX_BODY_BYTES: number;
export declare const SHADOW_API_DEFAULT_TTL_MS: number;
export declare const SHADOW_API_MAX_ROUTES_DEFAULT = 256;
export interface ShadowApiRouteRecord {
    routeId: string;
    workspaceId: string;
    pageOrigin: string;
    pagePathPattern: string;
    endpointUrl: string;
    endpointOrigin: string;
    endpointPathPattern: string;
    method: 'GET' | 'POST';
    safeHeaders: Record<string, string>;
    postBodyJson?: string;
    isGraphql: boolean;
    schemaKeys: string[];
    sampleByteSize: number;
    score: number;
    health: 'active' | 'drifted';
    hits: number;
    failures: number;
    discoveredAtMs: number;
    lastUsedAtMs: number;
    lastLatencyMs: number;
    expiresAtMs: number;
}
export interface ShadowApiCandidateInput {
    workspaceId?: string;
    pageUrl: string;
    requestUrl: string;
    method?: string;
    resourceType?: string;
    requestHeaders?: Record<string, any>;
    postData?: string;
    status?: number;
    contentType?: string;
    responseBody?: string;
    latencyMs?: number;
    allowLoopbackForTest?: boolean;
    nowMs?: number;
}
export declare function scrubShadowRequestHeaders(rawHeaders?: Record<string, any>): Record<string, string>;
export declare function isNoiseOrTrackerEndpoint(rawUrl?: string): boolean;
export declare function canonicalizeShadowPath(rawPath?: string): string;
export declare function extractShadowApiCandidate(input: ShadowApiCandidateInput): ShadowApiRouteRecord | null;
export declare function formatShadowJsonToMarkdown({ title, pageUrl, endpointUrl, payload, maxChars, }: {
    title?: string;
    pageUrl?: string;
    endpointUrl?: string;
    payload: any;
    maxChars?: number;
}): {
    title: string;
    textMarkdown: string;
    headings: {
        level: number;
        text: string;
    }[];
    links: Array<{
        url: string;
        text: string;
    }>;
    interactiveElements: Array<{
        tag: string;
        type: string;
        selector: string;
        label: string;
    }>;
};
export declare function planShadowApiExecution({ pageUrl, workspaceId, keepSession, sessionId, selector, bypassShadowCache, allowShadowReplay, routeGraph, }: {
    pageUrl: string;
    workspaceId?: string;
    keepSession?: boolean;
    sessionId?: string;
    selector?: string;
    bypassShadowCache?: boolean;
    allowShadowReplay?: boolean;
    routeGraph?: ReturnType<typeof createShadowApiRouteGraph> | null;
}): {
    path: 'browser_discovery';
    route: null;
} | {
    path: 'shadow_cache';
    route: ShadowApiRouteRecord;
};
export declare function createShadowApiRouteGraph({ maxRoutes, ttlMs, }?: {
    maxRoutes?: number;
    ttlMs?: number;
}): {
    recordDiscovery: (candidate: ShadowApiRouteRecord | null, nowMs?: number) => ShadowApiRouteRecord | null;
    matchRoute: (pageUrl: string, { workspaceId, nowMs }?: {
        workspaceId?: string;
        nowMs?: number;
    }) => ShadowApiRouteRecord | null;
    recordHit: (routeId: string, { latencyMs, nowMs }?: {
        latencyMs?: number;
        nowMs?: number;
    }) => {
        routeId: string;
        workspaceId: string;
        pageOrigin: string;
        pagePathPattern: string;
        endpointUrl: string;
        endpointOrigin: string;
        endpointPathPattern: string;
        method: 'GET' | 'POST';
        safeHeaders: Record<string, string>;
        postBodyJson?: string;
        isGraphql: boolean;
        schemaKeys: string[];
        sampleByteSize: number;
        score: number;
        health: 'active' | 'drifted';
        hits: number;
        failures: number;
        discoveredAtMs: number;
        lastUsedAtMs: number;
        lastLatencyMs: number;
        expiresAtMs: number;
    } | null;
    recordDrift: (routeId: string, { nowMs }?: {
        nowMs?: number;
    }) => {
        routeId: string;
        workspaceId: string;
        pageOrigin: string;
        pagePathPattern: string;
        endpointUrl: string;
        endpointOrigin: string;
        endpointPathPattern: string;
        method: 'GET' | 'POST';
        safeHeaders: Record<string, string>;
        postBodyJson?: string;
        isGraphql: boolean;
        schemaKeys: string[];
        sampleByteSize: number;
        score: number;
        health: 'active' | 'drifted';
        hits: number;
        failures: number;
        discoveredAtMs: number;
        lastUsedAtMs: number;
        lastLatencyMs: number;
        expiresAtMs: number;
    } | null;
    listRoutes: (workspaceId?: string) => ShadowApiRouteRecord[];
    clearWorkspaceRoutes: (workspaceId?: string) => number;
    exportSnapshot: () => ShadowApiRouteRecord[];
    hydrateSnapshot: (items?: ShadowApiRouteRecord[], nowMs?: number) => number;
    getStats: (workspaceId?: string) => {
        total: number;
        active: number;
        drifted: number;
        totalHits: number;
    };
};
//# sourceMappingURL=shadow-api.d.ts.map