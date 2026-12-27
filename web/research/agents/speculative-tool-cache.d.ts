/**
 * Speculative Read-Only Tool Prefetch & Asteria Staticity TTL Cache
 *
 * Implements:
 * - Nichols et al. (2025) Speculative Tool Calls (arXiv:2512.15834)
 * - Ruan et al. (2025) Asteria Staticity-Aware Tool Caching (arXiv:2509.17360)
 */
export type AsteriaStaticityTier = 'static_immutable' | 'semi_static' | 'volatile' | 'non_cacheable';
export interface ToolCachePolicy {
    cacheable: boolean;
    tier: AsteriaStaticityTier;
    ttlMs: number;
    namespace: string;
}
export interface SpeculativePrefetchStep {
    toolName: string;
    args: Record<string, any>;
    reason: string;
}
export declare function classifyToolCachePolicy(toolName?: string, args?: any): ToolCachePolicy;
export declare function resolveMutationInvalidationNamespaces(toolName?: string): string[];
export declare function canonicalizeToolCacheKey(workspaceId?: string, toolName?: string, args?: any, opts?: {
    epoch?: number | string | null;
}): {
    key: string;
    canonicalArgsJson: string;
};
export interface SpeculativeToolCacheEntry {
    key: string;
    workspaceId: string;
    toolName: string;
    namespace: string;
    tier: AsteriaStaticityTier;
    ttlMs: number;
    cachedAtMs: number;
    expiresAtMs: number;
    speculative: boolean;
    sessionId?: string;
    epoch?: number;
    value: any;
}
export declare function createSpeculativeToolCache({ maxEntries, nowFn, }?: {
    maxEntries?: number;
    nowFn?: () => number;
}): {
    get: (workspaceId?: string, toolName?: string, args?: any, opts?: {
        epoch?: number | null;
    }) => {
        hit: boolean;
        entry: SpeculativeToolCacheEntry;
        ageMs: number;
        ttlRemainingMs: number;
    } | null;
    set: (workspaceId: string | undefined, toolName: string | undefined, args: any | undefined, value: any, opts?: {
        speculative?: boolean;
        ttlMs?: number;
        tier?: AsteriaStaticityTier;
        epoch?: number | null;
    }) => SpeculativeToolCacheEntry | null;
    getSessionEpoch: (workspaceId?: string, sessionId?: string) => number | null;
    setSessionEpoch: (workspaceId?: string, sessionId?: string, epoch?: number) => number;
    invalidateStaleEpoch: (workspaceId?: string, sessionId?: string, currentEpoch?: number) => number;
    registerPrefetchPromise: (workspaceId: string | undefined, toolName: string | undefined, args: any | undefined, factory: () => Promise<any>) => Promise<any> | null;
    awaitOrGet: (workspaceId?: string, toolName?: string, args?: any) => Promise<{
        hit: boolean;
        entry: SpeculativeToolCacheEntry;
        ageMs: number;
        ttlRemainingMs: number;
    } | null>;
    invalidateWorkspaceNamespace: (workspaceId: string | undefined, toolNameOrNamespaces: string | string[]) => number;
    invalidateWorkspace: (workspaceId?: string) => number;
    getStats: () => {
        size: number;
        inflight: number;
        maxEntries: number;
        hits: number;
        misses: number;
        expired: number;
        speculativeHits: number;
        prefetchesScheduled: number;
        invalidations: number;
    };
};
export declare function annotateCachedToolResult(rawResult: any, entry: SpeculativeToolCacheEntry, nowMs?: number): any;
export declare function planSpeculativePrefetchFollowups(toolName?: string, _args?: any, result?: any): SpeculativePrefetchStep[];
//# sourceMappingURL=speculative-tool-cache.d.ts.map