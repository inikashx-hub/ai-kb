/**
 * Targeted dynamic retrieval controller, QBAT adaptive context budget allocation,
 * ContextPilot coordinator grounding stabilization, study remediation & search prompts.
 */
export declare function normalizeDynamicDraftQuery(rawText?: string): {
    raw: string;
    retrieveQuery: string;
    expandedQuery: string;
    slashCmd: string;
    isSlashCommand: boolean;
    shouldFastRetrieve: boolean;
    shouldHybridRetrieve: boolean;
    tokens: string[];
    effectiveLen: number;
};
export declare function computeAdaptiveContextBudget(queryText?: string, candidates?: any[], opts?: any): {
    tier: string;
    maxChars: number;
    perDocChars: number;
    perTopicRollupChars: number;
    perPinnedChars: number;
    maxRetrievedPacks: number;
    minRelativeScore: number;
    qbat?: any;
};
export declare function selectTargetCandidatesForWindow(candidates?: any[], budget?: any): any[];
export declare function createDynamicRetrievalController({ runRetrieve, onUpdate, onPhaseChange, fastDebounceMs, hybridDebounceMs, setTimeoutFn, clearTimeoutFn, }?: {
    runRetrieve?: (rawText: string, topicScope: string, opts: any) => Promise<any>;
    onUpdate?: (result: any, meta: {
        mode: string;
        seq: number;
        key: string;
        final: boolean;
    }) => void;
    onPhaseChange?: (state: any) => void;
    fastDebounceMs?: number;
    hybridDebounceMs?: number;
    setTimeoutFn?: typeof globalThis.setTimeout;
    clearTimeoutFn?: typeof globalThis.clearTimeout;
}): {
    onDraftChange: (rawText?: string, { topicScope, pinSig, intent, outcomeFilter, immediate, }?: {
        topicScope?: string;
        pinSig?: string;
        intent?: string;
        outcomeFilter?: string;
        immediate?: boolean;
    }) => Promise<{
        stale: boolean;
        result: any;
        error?: undefined;
    } | {
        stale: boolean;
        error: any;
        result: null;
    }> | {
        reused: boolean;
        key: string;
        scheduled?: undefined;
        seq?: undefined;
    } | {
        reused?: undefined;
        scheduled: boolean;
        key: string;
        seq: number;
    } | null;
    ensureReadyForSubmit: (rawText?: string, { topicScope, pinSig, intent, outcomeFilter, forceFresh, }?: {
        topicScope?: string;
        pinSig?: string;
        intent?: string;
        outcomeFilter?: string;
        forceFresh?: boolean;
    }) => Promise<any>;
    invalidate: () => void;
    dispose: () => void;
    getState: () => {
        seq: number;
        phase: string;
        currentKey: string;
        settledKey: string;
        hasSettledSnapshot: boolean;
        lastError: string;
    };
};
export declare function normalizeSearchBridgeQuery(raw?: string, maxWords?: number): string;
export declare function buildStudyRemediationPrompt(input?: any): string;
export declare function buildCoordinatorRetrievalGroundingWithIndex({ goal, searchResults, coherentUnits, weakTopics, topFocus, semanticClusters, conflicts, contextIndex, priorContextIndex, maxChars, }?: any): {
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
export declare function buildCoordinatorRetrievalGrounding({ goal, searchResults, coherentUnits, weakTopics, topFocus, semanticClusters, conflicts, contextIndex, priorContextIndex, maxChars, }?: any): string;
export declare function normalizeKbPathKey(raw?: string): string;
export declare function resolveLibraryPinTargetForKbResult(result?: any, catalogItems?: any[]): {
    id: any;
    item: any;
    isCatalogMatch: boolean;
};
export declare function buildSearchTutorSeedPrompt(item?: any, { query, matchedQuestions, sectionPreview }?: {
    query?: string;
    matchedQuestions?: any[];
    sectionPreview?: string;
}): string;
export declare function buildWeakRadarDispatchGoal(topTopics?: any[], mistakes?: any[], maxTopics?: number, activePack?: any): string;
export declare function buildTopicTutorSeedPrompt(topicCard?: any): string;
export declare function enrichWorkerTasksWithCoordinatorGrounding(tasks?: any[], groundingData?: any, availableTopics?: any[]): any[];
//# sourceMappingURL=retrieval-grounding.d.ts.map