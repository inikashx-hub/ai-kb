export declare function expandStage1GraphHops({ targetTopics, targetGeneral, allTopics, generalShards, topicGraph, loadedShards, activeExam, activeSearchSubj, activeSearchTopicKey, includeMisc, predicates, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, referenceDate, maxHopTopics, maxHopGeneral, minEdgeScore, }?: Record<string, any>): {
    targetTopics: any[];
    targetGeneral: any[];
    graphExpandedTopicKeys: any[];
    graphExpandedGeneralIds: any[];
    graphEdgeReasons: Record<string, string>;
    graphCorroborationByKey: Record<string, any>;
};
/**
 * O(1) Entity-to-Shard Bridge lookup (Bridge-RAG / hashed recall pointer pattern).
 * Probes query tokens, stems, currency variants, and adjacent hyphen/underscore bigrams
 * against catalog.entity_bridge to rescue shards missed by coarse FDE/title cutoffs.
 */
export declare function lookupEntityBridge({ entityBridge, qTokObj, rawQ, allTopics, eligibleGen, existingTopicKeys, existingGeneralIds, activeExam, activeSearchSubj, activeSearchTopicKey, includeMisc, predicates, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, referenceDate, maxBridgeTopics, maxBridgeGeneral, }?: Record<string, any>): {
    bridgeTopics: never[];
    bridgeGeneral: never[];
    bridgeExpandedTopicKeys: never[];
    bridgeExpandedGeneralIds: never[];
    bridgeReasons: {};
    bridgeTokensByTarget: {};
    matchedBridgeKeys: never[];
} | {
    bridgeTopics: any[];
    bridgeGeneral: any[];
    bridgeExpandedTopicKeys: any[];
    bridgeExpandedGeneralIds: any[];
    bridgeReasons: Record<string, string>;
    bridgeTokensByTarget: Record<string, string[]>;
    matchedBridgeKeys: string[];
};
export declare function resolveStage1FacetWeights({ intent, rawQ, qTokObj, facetWeights, }?: Record<string, any>): {
    weights: Record<string, number>;
    probeOrder: string[];
};
/**
 * Wide, borderline-aware Stage-1 shard router (prevents truncated rerank-count misses) + multi-facet FDE decoupling + O(1) entity bridge + 1-hop graph expansion.
 * Keeps top `minTopics` and dynamically expands up to `maxTopics` whenever FDE / lexical tail stays competitive.
 */
export declare function selectStage1Shards({ allTopics, generalShards, fdeEntries, fdeFacetIndexes, fdeTables, queryVecs, qTokObj, rawQ, sessLexByTopic, topicGraph, entityBridge, intent, facetWeights, activeExam, activeSearchSubj, activeSearchTopicKey, minTopics, maxTopics, includeMisc, predicates, policy, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, recencyBoost, recencyHalfLifeDays, referenceDate, expandGraph, maxHopTopics, maxBridgeTopics, maxBridgeGeneral, decodeEntryFde, clauseWeights, qbatConfig, qbatRole, }?: Record<string, any>): {
    targetTopics: any;
    targetGeneral: never[];
    bestClusterByTopic: Record<string, any>;
    fdeTopicScores: Record<string, number>;
    bestFacetByTopic: Record<string, string>;
    facetProbeOrder: string[];
    stage1FacetWeights: Record<string, number>;
    graphExpandedTopicKeys: never[];
    graphExpandedGeneralIds: never[];
    graphEdgeReasons: {};
    bridgeExpandedTopicKeys: never[];
    bridgeExpandedGeneralIds: never[];
    bridgeReasons: {};
    bridgeTokensByTarget: {};
    matchedBridgeKeys: never[];
    predicateStats: {
        topicsBefore: number;
        topicsAfter: any;
        generalBefore: number;
        generalAfter: any;
        prunedTopics: number;
        prunedGeneral: number;
        prunedShards: number;
        policyPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: null;
} | {
    targetTopics: any[];
    targetGeneral: any[];
    bestClusterByTopic: Record<string, any>;
    fdeTopicScores: Record<string, number>;
    bestFacetByTopic: Record<string, string>;
    facetProbeOrder: string[];
    stage1FacetWeights: Record<string, number>;
    graphExpandedTopicKeys: any[];
    graphExpandedGeneralIds: any[];
    graphEdgeReasons: Record<string, string>;
    bridgeExpandedTopicKeys: any[] | never[];
    bridgeExpandedGeneralIds: any[] | never[];
    bridgeReasons: Record<string, string> | {};
    bridgeTokensByTarget: Record<string, string[]> | {};
    matchedBridgeKeys: string[] | never[];
    predicateStats: {
        topicsBefore: number;
        topicsAfter: any;
        generalBefore: number;
        generalAfter: any;
        prunedTopics: number;
        prunedGeneral: number;
        prunedShards: number;
        policyPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: any;
} | {
    targetTopics: any[];
    targetGeneral: any;
    bestClusterByTopic: Record<string, any>;
    fdeTopicScores: Record<string, number>;
    bestFacetByTopic: Record<string, string>;
    facetProbeOrder: string[];
    stage1FacetWeights: Record<string, number>;
    graphExpandedTopicKeys: never[];
    graphExpandedGeneralIds: never[];
    graphEdgeReasons: {};
    bridgeExpandedTopicKeys: any[] | never[];
    bridgeExpandedGeneralIds: any[] | never[];
    bridgeReasons: Record<string, string> | {};
    bridgeTokensByTarget: Record<string, string[]> | {};
    matchedBridgeKeys: string[] | never[];
    predicateStats: {
        topicsBefore: number;
        topicsAfter: any;
        generalBefore: number;
        generalAfter: any;
        prunedTopics: number;
        prunedGeneral: number;
        prunedShards: number;
        policyPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: any;
};
export declare function computeSessionLexicalScores(sessions?: any[], qTokObj?: any): Record<string, number>;
export declare function formatFilterBorderlinePayload(borderline?: any[]): {
    id: string;
    title: any;
    subject: any;
    outcome: any;
    chamfer: number;
    bm25f: number;
    matchedQ: any;
    hooks: any;
    summary: string;
}[];
export declare function runHybridSearchPipeline(params?: Record<string, any>, adapters?: Record<string, any>): Promise<{
    query: string;
    qAnchor: string;
    qTokObj: import("./lexical.js").QueryTokenization;
    activeSearchSubj: string;
    activeSearchTopicKey: string;
    intent: string;
    intentProfile: import("./hierarchy.js").RetrievalIntentProfile;
    outcomeFilter: string[] | null;
    policyStats: {
        enforced: boolean;
        maxSensitivity: string;
        tenantId: string;
        stage1Blocked: number;
        stage2Blocked: number;
        stageABlocked: any;
        blockedCount: any;
        blockedByCode: Record<string, number>;
    };
    predicatePushdown: {
        activeFilters: string[];
        outcomeFilter: string[] | null;
        subjectMode: string;
        subjects: string[] | null;
        minDateMs: number;
        maxDateMs: number;
        recencyDays: number;
        recencyBoost: number;
        recencyHalfLifeDays: number;
        filterSelectivity: number;
        stage1: {
            topicsBefore: number;
            topicsAfter: any;
            generalBefore: number;
            generalAfter: any;
            prunedTopics: number;
            prunedGeneral: number;
            prunedShards: number;
            policyPrunedShards: number;
            policyBlockedByCode: Record<string, number>;
            fdeEntriesSkipped: number;
            filterSelectivity: number;
            hasFilter: boolean;
            activeFilters: any;
        };
        stage2PrunedByOutcome: number;
        stage2PrunedBySubject: number;
        stage2PrunedByTemporal: number;
        stage2PrunedByPolicy: number;
        stage2PrunedTotal: number;
        stageA: {
            predicatePruned: any;
            policyPruned: any;
            filterSelectivity: any;
            pcaPredicatePrunedLeaves: any;
        } | null;
    };
    hasVecs: boolean;
    allTopics: any;
    targetTopics: any[];
    targetGeneral: any[];
    graphTopicSet: Set<string>;
    graphGenSet: Set<string>;
    graphEdgeReasons: Record<string, string>;
    bridgeTopicSet: Set<string>;
    bridgeGenSet: Set<string>;
    bridgeReasons: Record<string, string>;
    matchedBridgeKeys: string[];
    bestFacetByTopic: Record<string, string>;
    facetProbeOrder: string[];
    stage1FacetWeights: Record<string, number>;
    totalScanned: number;
    flixStats: {
        flixUsed: boolean;
        flixShardsUsed: number;
        flixPredPruned: number;
        flixLexSkipped: number;
        flixBytesTotal: number;
    };
    siftBatch: {
        scored: any[];
        stats: {
            total: number;
            refined: number;
            pruned: number;
            predicatePruned: any;
            policyPruned: any;
            filterSelectivity: any;
            spikeDamped: number;
            riskPenalized: number;
            conformalUsed: boolean;
            earlyTerminated: boolean;
            earlyTerminationReason: string;
            earlyProbeWaves: number;
            earlyStoppedSkipped: number;
            tailPoolSize: number;
            tailSampled: number;
            htEffectiveCount: number;
            htMass: number;
            pcaShardsUsed: any;
            pcaPruned: any;
            pcaVecsPruned: any;
            pcaVecsTotal: any;
            pcaLeavesVisited: any;
            pcaLeavesTotal: any;
            pcaPredicatePrunedLeaves: any;
            slabSplitShardsUsed: any;
            slabRangeRequests: any;
            slabBytesFetched: any;
            slabBytesTotal: any;
            slabVecsHydrated: any;
        };
    };
    siftMaxStats: {
        total: number;
        refined: number;
        pruned: number;
        predicatePruned: any;
        policyPruned: any;
        filterSelectivity: any;
        spikeDamped: number;
        riskPenalized: number;
        conformalUsed: boolean;
        earlyTerminated: boolean;
        earlyTerminationReason: string;
        earlyProbeWaves: number;
        earlyStoppedSkipped: number;
        tailPoolSize: number;
        tailSampled: number;
        htEffectiveCount: number;
        htMass: number;
        pcaShardsUsed: any;
        pcaPruned: any;
        pcaVecsPruned: any;
        pcaVecsTotal: any;
        pcaLeavesVisited: any;
        pcaLeavesTotal: any;
        pcaPredicatePrunedLeaves: any;
        slabSplitShardsUsed: any;
        slabRangeRequests: any;
        slabBytesFetched: any;
        slabBytesTotal: any;
        slabVecsHydrated: any;
    } | null;
    candidates: any[];
    filterInfo: Record<string, any>;
    coherentUnits: any[];
    hierarchyPrior: import("./hierarchy.js").QueryGranularityIntent;
    diversityStats: {
        total: number;
        uniqueBuckets: number;
        diversityRatio: number;
        docTypes: Record<string, number>;
        granularities: Record<string, number>;
        outcomes: Record<string, number>;
    };
    conflicts: any[];
    residualHop: Record<string, any>;
    retrievalLabel: string;
    reusableState: any;
    mvcc: {
        version: any;
        shardsWithDeltas: number;
    } | null;
    qbat: {
        active: boolean;
        role: any;
        modeUsed: any;
        modeConfigured: any;
        tierLabel: any;
        features: any;
        prediction: any;
        searchBudget: any;
        earlyStopBudget: any;
        earlyTermination: {
            earlyTerminated: boolean;
            reason: string;
            probeWaves: number;
            skipped: number;
            filterSelectivity: number;
        } | null;
        contextBudget: any;
    } | null;
}>;
//# sourceMappingURL=pipeline.d.ts.map