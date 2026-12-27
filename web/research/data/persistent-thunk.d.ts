/**
 * Pure runtime-agnostic Persistent Memoization Thunk Pool for artifact offloading and compaction summaries.
 * Zero Node/DOM globals.
 */
export declare function computeContentHashKey(toolName?: string, payloadText?: string): string;
export declare function computeContentAddressedArtifactId({ workspaceId, toolName, payloadText, }?: {
    workspaceId?: string;
    toolName?: string;
    payloadText?: string;
}): string;
export declare function computeSummaryThunkKey({ previousSummary, middleTurns, model, compactorModel, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    model?: string;
    compactorModel?: string;
}): string;
export declare function createPersistentThunkPool({ onQuotaCharge, maxEntries, }?: {
    onQuotaCharge?: ((info: any) => any) | null;
    maxEntries?: number;
}): {
    resolveOffload({ contentKey, byteWeight, creditCost, saveFn, }?: {
        contentKey?: string;
        byteWeight?: number;
        creditCost?: number;
        saveFn?: (() => any) | null;
    }): Promise<{
        hit: boolean;
        value: any;
    }>;
    resolveSummary({ summaryKey, creditCost, byteWeight, quotaSpec, computeFn, }?: {
        summaryKey?: string;
        creditCost?: number;
        byteWeight?: number;
        quotaSpec?: any;
        computeFn?: (() => any) | null;
    }): Promise<{
        hit: boolean;
        creditCharged: number;
        value: any;
    }>;
    getStats(): {
        offloadHits: number;
        offloadMisses: number;
        offloadCacheSize: number;
        summaryHits: number;
        summaryMisses: number;
        summaryCacheSize: number;
        bytesSaved: number;
        creditsCharged: number;
    };
};
//# sourceMappingURL=persistent-thunk.d.ts.map