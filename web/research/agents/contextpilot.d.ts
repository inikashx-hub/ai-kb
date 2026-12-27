/**
 * ContextPilot: Fast Long-Context Inference via Context Reuse
 * (arXiv:2511.03475)
 *
 * Maximizes KV-cache / Gemini implicit & explicit prefix-cache hit rates across
 * multi-turn agent loops and RAG prompts via:
 *   1. Immutable Prefix Zone vs. Tail Dynamic Delta Zone ordering
 *   2. Context Indexing & Admission-Order Locking
 *   3. Cross-Turn De-duplication Annotations
 *   4. Prefix Stability & Gemini `cachedContentTokenCount` Telemetry
 */
export declare const CONTEXTPILOT_VERSION = 1;
export declare const DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES = 160;
export declare const DEFAULT_DEDUP_MIN_BYTES = 260;
export declare function computePrefixHash61(payload: any): string;
/**
 * U-shaped ("Lost in the Middle", arXiv:2307.03172) positional reordering.
 * Places strongest items at primacy/recency edges (0 -> front, 1 -> back,
 * 2 -> second-from-front, 3 -> second-from-back, ...) and weakest in the middle.
 */
export declare function reorderLostInMiddle<T>(items?: T[]): T[];
export declare function normalizeSourceIdentity(src?: any, fallbackIdx?: number): string;
export declare function normalizeRetrievalHitKey(hit?: any, fallbackIdx?: number): string;
export declare function createContextPilotIndex(raw?: any): {
    version: number;
    nextCidSeq: number;
    systemPrefixHash: string;
    toolPrefixHash: string;
    messagePrefixHash: string;
    combinedPrefixHash: string;
    toolOrder: string[];
    sourceOrder: string[];
    blocks: any[];
    stats: {
        totalLookups: number;
        prefixHits: number;
        prefixMisses: number;
        deduplicatedBlocks: number;
        savedBytes: number;
        sharedPrefixTurns: number;
        lastRound: number;
        promptTokensTotal: number;
        cachedTokensTotal: number;
        lastCachedTokens: number;
        lastPromptTokens: number;
        kvCacheHitRatio: number;
    };
};
export declare function normalizeContextPilotIndex(raw?: any): {
    version: number;
    nextCidSeq: number;
    systemPrefixHash: string;
    toolPrefixHash: string;
    messagePrefixHash: string;
    combinedPrefixHash: string;
    toolOrder: string[];
    sourceOrder: string[];
    blocks: any[];
    stats: {
        totalLookups: number;
        prefixHits: number;
        prefixMisses: number;
        deduplicatedBlocks: number;
        savedBytes: number;
        sharedPrefixTurns: number;
        lastRound: number;
        promptTokensTotal: number;
        cachedTokensTotal: number;
        lastCachedTokens: number;
        lastPromptTokens: number;
        kvCacheHitRatio: number;
    };
};
/**
 * Stabilize tool declarations into an immutable prefix order:
 * - Declarations already in `priorOrder` remain in their exact prior indices.
 * - Any newly discovered declarations are sorted canonically and appended at the tail.
 */
export declare function canonicalizeToolDeclarations(declarations?: any[], priorOrder?: any[]): {
    declarations: any[];
    order: any[];
    prefixHash: string;
    preservedCount: number;
    appendedCount: number;
};
/**
 * Canonically order and deduplicate pinned project KB sources.
 */
export declare function canonicalizeProjectSources(sources?: any[], priorSourceOrder?: any[]): {
    sources: any[];
    sourceOrder: any[];
    prefixHash: string;
    deduplicatedCount: number;
};
/**
 * Two-Zone ContextPilot System Prompt Layout hardened with COMA structural partitioning.
 */
export declare function canonicalizeSystemPromptSections({ trustedPolicyParts, staticParts, instructions, sources, formatSourceBlock, dynamicSections, untrustedDynamicSections, priorSourceOrder, maxTotalChars, untrustedDynamicMaxChars, }?: any): {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: unknown;
    };
    sourceOrder: string[];
} | {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: {
            policyFloorProtected: boolean;
            maxTotalChars: number;
            trustedPolicyChars: number;
            trustedWorkspaceChars: number;
            untrustedDynamicChars: number;
            untrustedDynamicMaxChars: number;
        };
    };
    sourceOrder: any[];
};
/**
 * Index and canonically order candidate retrieval/grounding blocks.
 */
export declare function indexAndDeduplicateContextBlocks(blocks?: any[], priorContextIndex?: any, { round, turnIdx, preserveAdmissionOrder, lostInMiddleDelta }?: {
    lostInMiddleDelta?: boolean | undefined;
    preserveAdmissionOrder?: boolean | undefined;
    round?: number | undefined;
    turnIdx?: number | undefined;
}): {
    index: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    prefixEntries: any[];
    deltaEntries: any[];
    orderedEntries: any[];
    deduplicatedCount: number;
    savedBytes: number;
    lostInMiddleApplied: boolean;
    prefixStabilityRatio: number;
};
/**
 * Scan conversation turns (`{ role, parts }`) and deduplicate repeated large
 * tool-output / KB retrieval payloads across earlier prefix turns.
 */
export declare function deduplicateConversationContextTurns(turns?: any[], priorContextIndex?: any, { minBytes }?: {
    minBytes?: number | undefined;
}): {
    contents: any[];
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    deduplicatedBlocks: number;
    savedBytes: number;
};
/**
 * Stabilize coordinator retrieval grounding.
 */
export declare function stabilizeCoordinatorGrounding({ goal, searchResults, coherentUnits, weakTopics, topFocus, semanticClusters, conflicts, priorContextIndex, maxChars, }?: any): {
    text: string;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    stats: {
        prefixHitCount: number;
        deltaCount: number;
        deduplicatedCount: number;
        savedBytes: number;
        prefixHash: string;
        lostInMiddleApplied?: undefined;
    };
} | {
    text: string;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    stats: {
        prefixHitCount: number;
        deltaCount: number;
        deduplicatedCount: number;
        savedBytes: number;
        lostInMiddleApplied: boolean;
        prefixHash: string;
    };
};
/**
 * Track per-round local prefix-cache stability hits and upstream Gemini
 * `usageMetadata.cachedContentTokenCount` metrics.
 */
export declare function trackPrefixCacheTelemetry(priorContextIndex?: any, { systemPrefixHash, toolPrefixHash, messagePrefixHash, sharedPrefixTurns, usageMetadata, round, }?: any): {
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    localPrefixHit: boolean;
    kvCacheHitRatio: number;
};
//# sourceMappingURL=contextpilot.d.ts.map