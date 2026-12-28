import { type HippoPprMeta, type HippoPprPassageScore } from "./hipporag-ppr.js";
export declare function expandStage1GraphHops({ targetTopics, targetGeneral, allTopics, generalShards, topicGraph, loadedShards, activeExam, activeSearchSubj, activeSearchTopicKey, includeMisc, predicates, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, referenceDate, exam, examFilter, stage, stages, stageFilter, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, maxHopTopics, maxHopGeneral, minEdgeScore, entityBridge, bipartiteGraph, seedEntities, promptPrfEntities, query, rawQ, qTokObj, intent, enablePpr, pprAlpha, pprMaxIterations, pprChainTransitionShare, }?: Record<string, any>): {
    targetTopics: any[];
    targetGeneral: any[];
    graphExpandedTopicKeys: any[];
    graphExpandedGeneralIds: any[];
    graphEdgeReasons: Record<string, string>;
    graphCorroborationByKey: Record<string, any>;
    pprScoresByKey: Record<string, number>;
    pprTraceByKey: Record<string, HippoPprPassageScore>;
    pprEntityScores: Record<string, number>;
    pprMeta: HippoPprMeta;
};
/**
 * O(1) Entity-to-Shard Bridge lookup (Bridge-RAG / hashed recall pointer pattern).
 * Probes query tokens, stems, currency variants, and adjacent hyphen/underscore bigrams
 * against catalog.entity_bridge to rescue shards missed by coarse FDE/title cutoffs.
 */
export declare function lookupEntityBridge({ entityBridge, qTokObj, rawQ, allTopics, eligibleGen, existingTopicKeys, existingGeneralIds, activeExam, activeSearchSubj, activeSearchTopicKey, includeMisc, predicates, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, referenceDate, exam, examFilter, stage, stages, stageFilter, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, maxBridgeTopics, maxBridgeGeneral, }?: Record<string, any>): {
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
export declare function selectStage1Shards({ allTopics, generalShards, fdeEntries, fdeFacetIndexes, fdeTables, queryVecs, qTokObj, rawQ, sessLexByTopic, topicGraph, entityBridge, intent, facetWeights, activeExam, activeSearchSubj, activeSearchTopicKey, minTopics, maxTopics, includeMisc, predicates, policy, outcomeFilter, subjectFilter, dateFrom, dateTo, recencyDays, recencyBoost, recencyHalfLifeDays, referenceDate, exam, examFilter, stage, stages, stageFilter, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict, expandGraph, maxHopTopics, maxHopGeneral, maxBridgeTopics, maxBridgeGeneral, decodeEntryFde, clauseWeights, qbatConfig, qbatRole, query, bipartiteGraph, seedEntities, promptPrfEntities, enablePpr, pprAlpha, }?: Record<string, any>): {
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
        curriculumPrunedTopics: number;
        curriculumPrunedGeneral: number;
        curriculumPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: null;
    pprScoresByKey?: undefined;
    pprEntityScores?: undefined;
    pprMeta?: undefined;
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
    pprScoresByKey: Record<string, number>;
    pprEntityScores: Record<string, number>;
    pprMeta: HippoPprMeta;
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
        curriculumPrunedTopics: number;
        curriculumPrunedGeneral: number;
        curriculumPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: any;
} | {
    pprScoresByKey?: undefined;
    pprEntityScores?: undefined;
    pprMeta?: undefined;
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
        curriculumPrunedTopics: number;
        curriculumPrunedGeneral: number;
        curriculumPrunedShards: number;
        policyBlockedByCode: Record<string, number>;
        fdeEntriesSkipped: number;
        filterSelectivity: number;
        hasFilter: boolean;
        activeFilters: any;
    };
    qbat: any;
};
//# sourceMappingURL=fde-stage1.d.ts.map