import { resolveTemporalQuerySpec } from "./tiger-graph.js";
import { traverseRememGraphSync } from "./remem-episodic.js";
import { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, KG_EPISODE_VEC_DIM, KG_ENTITY_TYPES, KG_SOURCE_KINDS, createKgHash, computeStableJsonDigest, encodeInt8B64, computeLocalEpisodeEmbedding256, quantizeEpisodeVec256, makeEntityKey, normalizeKgEntity, normalizeKgEdge, normalizeKgEpisode, extractGraphUpdatesFromChatTurn, extractGraphUpdatesFromWorkspaceDoc, extractGraphUpdatesFromIngestedEvent, extractGraphUpdatesFromBrowserSession, extractGraphUpdatesFromTrackerState } from "./kg-extractors.js";
import { type KgSqlAdapter, type KgSqlRow } from "./kg-store-schema.js";
export type KgTemporalSpec = ReturnType<typeof resolveTemporalQuerySpec>;
export interface KgVersionedEntity {
    key: string;
    type: string;
    label: string;
    summary: string;
    sourceKind: string;
    salience: number;
    mentionCount: number;
    lastSeenMs: number;
    validFromMs: number;
    validToMs: number | null;
    versionCount?: number;
    score?: number;
}
export interface KgVersionedEdge {
    id: string;
    fromKey: string;
    toKey: string;
    relation: string;
    weight: number;
    sourceKind: string;
    lastSeenMs: number;
    validFromMs: number;
    validToMs: number | null;
}
export interface KgScoredEpisode {
    id: string;
    sourceKind: string;
    sourceRef: string;
    title: string;
    summary: string;
    entityKeys: string[];
    salience: number;
    taintStatus: string;
    taintedReason: string;
    occurredAtMs: number;
    authoredByRunId: string;
    authoredByStepSeq: number;
    authorRole: string;
    trustRole: string;
    maxTrustRole: string;
    selfAuthored: boolean;
    provenanceHash: string;
    evidenceHash: string;
    provenanceVerified: boolean;
    vecKind: string;
    b1Score?: number;
    vecScore?: number;
    score?: number;
    endorsedBy?: string;
    endorsedAt?: string;
}
export interface KgEntityRef {
    key: string;
    type: string;
    label: string;
    summary: string;
}
export interface KgEdgeRef {
    fromKey: string;
    toKey: string;
    relation: string;
}
export interface KgSpikeEntry {
    key: string;
    type: string;
    label: string;
    summary: string;
    baselineCount: number;
    targetCount: number;
    deltaCount: number;
    spikeRatio: number;
    baselineSalience: number;
    targetSalience: number;
}
export interface KgWindowEntityStat {
    key: string;
    type: string;
    label: string;
    summary: string;
    salience: number;
    versionMentions: number;
    episodeCount: number;
    scoreSum: number;
}
export interface TimeComparisonResult {
    snapshotSeq: number;
    baseline: {
        temporalSpec: KgTemporalSpec;
        episodeTotal: number;
        topEpisodes: KgScoredEpisode[];
        entities: KgVersionedEntity[];
    };
    target: {
        temporalSpec: KgTemporalSpec;
        episodeTotal: number;
        topEpisodes: KgScoredEpisode[];
        entities: KgVersionedEntity[];
    };
    spiked: KgSpikeEntry[];
    resolved: KgSpikeEntry[];
    persisted: KgSpikeEntry[];
    comparisonSummary: string;
}
export type KgEpisodicTimelineSyncResult = ReturnType<typeof traverseRememGraphSync> & {
    snapshotSeq: number;
    temporalSpec: KgTemporalSpec;
};
export interface QueryGraphContextResult {
    entities: KgVersionedEntity[];
    edges: KgVersionedEdge[];
    episodes: KgScoredEpisode[];
    contextText: string;
    temporalSpec: KgTemporalSpec;
    snapshotSeq: number;
    temporalComparison?: TimeComparisonResult | null;
    episodicTimeline?: KgEpisodicTimelineSyncResult | null;
    vectorSearchStats: Record<string, unknown>;
}
export { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, KG_EPISODE_VEC_DIM, KG_ENTITY_TYPES, KG_SOURCE_KINDS, createKgHash, computeStableJsonDigest, encodeInt8B64, computeLocalEpisodeEmbedding256, quantizeEpisodeVec256, makeEntityKey, normalizeKgEntity, normalizeKgEdge, normalizeKgEpisode, extractGraphUpdatesFromChatTurn, extractGraphUpdatesFromWorkspaceDoc, extractGraphUpdatesFromIngestedEvent, extractGraphUpdatesFromBrowserSession, extractGraphUpdatesFromTrackerState, };
export declare function createKnowledgeGraphStore({ sql, makeUid, getExistingMemoryText, }: {
    sql: KgSqlAdapter;
    makeUid?: (p?: string) => string;
    getExistingMemoryText?: (() => string) | null;
}): {
    ensureSchema: () => void;
    ensureTigerIndex: () => import("./tiger-graph.js").TigerTemporalGraphIndex;
    getSnapshotSeq: () => number;
    computeAndRecordSourceDiff: ({ sourceKind, sourceKey, stateObj, nowMs, }?: {
        sourceKind?: string;
        sourceKey?: string;
        stateObj?: Record<string, unknown>;
        nowMs?: number;
    }) => {
        changed: boolean;
        isNew: boolean;
        changedFields: string[];
        prevDigest: string;
        nextDigest: string;
    };
    upsertGraphUpdates: ({ entities, edges, episodes, runId, stepSeq, authorRole, stepEvidenceHash, selfAuthored, predictCalibrate, bypassPredictCalibrate, minNoveltyThreshold, existingMemoryText, nowMs, }?: {
        entities?: Array<Record<string, unknown>>;
        edges?: Array<Record<string, unknown>>;
        episodes?: Array<Record<string, unknown>>;
        runId?: string;
        stepSeq?: number;
        authorRole?: string;
        stepEvidenceHash?: string;
        selfAuthored?: boolean;
        predictCalibrate?: boolean;
        bypassPredictCalibrate?: boolean;
        minNoveltyThreshold?: number;
        existingMemoryText?: string;
        nowMs?: number;
    }) => {
        entityUpserts: number;
        edgeUpserts: number;
        episodeUpserts: number;
        quarantinedAdded: number;
        escalationBlockedCount: number;
        predictCalibrateSkippedCount: number;
        snapshotSeq: number;
    };
    retireGraphFact: ({ entityKey, edgeId, validToMs }?: {
        entityKey?: string;
        edgeId?: string;
        validToMs?: number;
    }) => {
        ok: boolean;
        retiredEntities: number;
        retiredEdges: number;
        validToMs: number;
        snapshotSeq: number;
    };
    getEntityHistory: ({ entityKey, edgeId, limit }?: {
        entityKey?: string;
        edgeId?: string;
        limit?: number;
    }) => {
        entityVersions: {
            versionId: string;
            key: string;
            type: string;
            label: string;
            summary: string;
            sourceKind: string;
            salience: number;
            mentionCount: number;
            validFromMs: number;
            validToMs: number | null;
        }[];
        edgeVersions: {
            versionId: string;
            edgeId: string;
            fromKey: string;
            toKey: string;
            relation: string;
            weight: number;
            sourceKind: string;
            validFromMs: number;
            validToMs: number | null;
        }[];
    };
    updateEpisodeEmbedding: ({ episodeId, vec, vecKind, nowMs, }?: {
        episodeId?: string;
        vec?: ArrayLike<number> | null;
        vecKind?: string;
        nowMs?: number;
    }) => {
        ok: boolean;
        error: string;
        episodeId?: undefined;
        vecKind?: undefined;
        vecDim?: undefined;
        snapshotSeq?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        episodeId: string;
        vecKind: string;
        vecDim: number;
        snapshotSeq: number;
    };
    indexEpisodicGistsAndFacts: ({ maxEpisodes, nowMs }?: {
        maxEpisodes?: number;
        nowMs?: number;
    }) => {
        episodesIndexed: number;
        factsIndexed: number;
        causalLinksIndexed: number;
        ok: boolean;
        snapshotSeq: number;
    };
    getEpisodeFactsAndLinks: ({ episodeId, includeQuarantined, limit, }?: {
        episodeId?: string;
        includeQuarantined?: boolean;
        limit?: number;
    }) => {
        ok: boolean;
        error: string;
        quarantined?: undefined;
        episode?: undefined;
        facts?: undefined;
        outgoingLinks?: undefined;
        incomingLinks?: undefined;
    } | {
        ok: boolean;
        quarantined: boolean;
        error: string;
        episode?: undefined;
        facts?: undefined;
        outgoingLinks?: undefined;
        incomingLinks?: undefined;
    } | {
        quarantined?: undefined;
        error?: undefined;
        ok: boolean;
        episode: {
            id: unknown;
            title: {};
            summary: {};
            occurredAtMs: number;
            eventDateIso: {};
            durationMs: number;
            outcomeTag: {};
            metricValue: number | null;
            gistText: {};
            taintStatus: string;
        };
        facts: {
            id: string;
            episodeId: string;
            subjectKey: string;
            subjectLabel: string;
            predicate: string;
            objectKey: string;
            objectLabel: string;
            factText: string;
            occurredAtMs: number;
            durationMs: number;
            outcomeTag: string;
            metricValue: number | null;
            confidence: number;
            taintStatus: string;
        }[];
        outgoingLinks: KgSqlRow[];
        incomingLinks: KgSqlRow[];
    };
    queryEpisodicTimelineSync: (opts?: Record<string, unknown>) => any;
    queryEpisodicTimeline: (opts?: Record<string, unknown>) => Promise<any>;
    queryRelevantGraphContext: (opts?: Record<string, unknown>) => QueryGraphContextResult;
    compareGraphTimeWindows: ({ baselineWindow, targetWindow, query, topicScope, sourceKind, entityTypes, limit, nowMs, }?: {
        baselineWindow?: Record<string, unknown>;
        targetWindow?: Record<string, unknown>;
        query?: string;
        topicScope?: string;
        sourceKind?: string;
        entityTypes?: string[] | null;
        limit?: number;
        nowMs?: number;
    }) => TimeComparisonResult;
    listGraphSnapshot: (opts?: Record<string, unknown>) => {
        snapshotSeq: number;
        entities: KgVersionedEntity[];
        edges: KgVersionedEdge[];
        episodes: KgScoredEpisode[];
        temporalSpec: {
            hasFilter: boolean;
            mode: string;
            asOfMs: number;
            startMs: number;
            endMs: number | null;
            label: string;
            nowMs?: undefined;
        } | {
            hasFilter: boolean;
            mode: string;
            asOfMs: number;
            startMs: number;
            endMs: number | null;
            label: string;
            nowMs: number;
        };
        truncated: {
            entities: boolean;
            edges: boolean;
            episodes: boolean;
            any: boolean;
        };
        stats: {
            entityCount: number;
            edgeCount: number;
            episodeCount: number;
            quarantinedCount: number;
            vectorizedCount: number;
            entityVersionCount: number;
            edgeVersionCount: number;
            tigerEdgeCount: number;
            factCount: number;
            causalLinkCount: number;
            bySource: Record<string, number>;
            truncated: boolean;
        };
    };
    iterateGraphSnapshot: (opts?: Record<string, unknown>) => {
        snapshotSeq: number;
        length: number;
        toArray(): any[];
        next(): IteratorResult<Record<string, unknown>, any>;
        reset(): void;
        kind: string;
        [Symbol.iterator](): /*elided*/ any;
    };
    resolveQuarantinedEpisode: ({ episodeId, action, endorsedBy, endorsementId, }?: {
        episodeId?: string;
        action?: string;
        endorsedBy?: string;
        endorsementId?: string;
    }) => {
        ok: boolean;
        error: string;
        tampered?: undefined;
        action?: undefined;
        episodeId?: undefined;
        taintStatus?: undefined;
        summary?: undefined;
        sourceKind?: undefined;
        trustRole?: undefined;
        provenanceHash?: undefined;
        endorsed?: undefined;
        endorsedBy?: undefined;
        endorsedAt?: undefined;
        snapshotSeq?: undefined;
        episode?: undefined;
    } | {
        ok: boolean;
        action: string;
        episodeId: string;
        snapshotSeq: number;
        tampered?: undefined;
        error?: undefined;
        taintStatus?: undefined;
        summary?: undefined;
        sourceKind?: undefined;
        trustRole?: undefined;
        provenanceHash?: undefined;
        endorsed?: undefined;
        endorsedBy?: undefined;
        endorsedAt?: undefined;
        episode?: undefined;
    } | {
        ok: boolean;
        tampered: boolean;
        error: string;
        action?: undefined;
        episodeId?: undefined;
        taintStatus?: undefined;
        summary?: undefined;
        sourceKind?: undefined;
        trustRole?: undefined;
        provenanceHash?: undefined;
        endorsed?: undefined;
        endorsedBy?: undefined;
        endorsedAt?: undefined;
        snapshotSeq?: undefined;
        episode?: undefined;
    } | {
        tampered?: undefined;
        error?: undefined;
        ok: boolean;
        action: string;
        episodeId: string;
        taintStatus: string;
        summary: unknown;
        sourceKind: unknown;
        trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        provenanceHash: string;
        endorsed: boolean;
        endorsedBy: string;
        endorsedAt: string;
        snapshotSeq: number;
        episode: {
            id: string;
            episodeId: string;
            taintStatus: string;
            trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            provenanceHash: string;
            endorsed: boolean;
            endorsedBy: string;
            endorsedAt: string;
        };
    };
    projectMemorySummary: ({ existingMemory, maxChars }?: {
        existingMemory?: string;
        maxChars?: number;
    }) => string;
    pruneOldRecords: ({ maxSnapshots, maxEpisodes, maxEntities }?: {
        maxSnapshots?: number;
        maxEpisodes?: number;
        maxEntities?: number;
    }) => {
        ok: boolean;
        snapshotSeq: number;
    };
    runSleepMaintenance: ({ nowMs, existingMemory, maxActiveEpisodes, maxSnapshots, maxEntities, minUtility, halfLifeDays, gracePeriodDays, maxChars, }?: {
        nowMs?: number;
        existingMemory?: string;
        maxActiveEpisodes?: number;
        maxSnapshots?: number;
        maxEntities?: number;
        minUtility?: number;
        halfLifeDays?: number;
        gracePeriodDays?: number;
        maxChars?: number;
    }) => {
        ok: boolean;
        consolidatedMemory: string;
        lightMem: {
            summaryText: string;
            recentEvents: string[];
            temporalTrajectory: string[];
            behavioralRegularity: string[];
            includedCount: number;
            excludedQuarantinedCount: number;
        };
        forgottenCount: number;
        retainedCount: number;
        forgetIds: string[];
        snapshotSeq: number;
    };
};
//# sourceMappingURL=knowledge-graph.d.ts.map