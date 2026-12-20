/**
 * Pure runtime-agnostic Entity & Episodic Knowledge Graph + SQLite State-Diffing core.
 * Zero Node/DOM globals — runs identically on Express (node:sqlite), Cloudflare Durable Objects,
 * browser previews, and unit test suites.
 */
import { TigerTemporalGraphIndex } from './tiger-graph.js';
import { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME } from './remem-episodic.js';
export { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME };
export declare const KG_EPISODE_VEC_DIM = 256;
export declare const KG_ENTITY_TYPES: string[];
export declare const KG_SOURCE_KINDS: string[];
export declare function createKgHash(text?: string): string;
export declare function computeStableJsonDigest(obj: any): string;
export declare function encodeInt8B64(vec: any): {
    b64: string;
    scale: number;
    dim: number;
};
export declare function computeLocalEpisodeEmbedding256(text?: string): Float32Array;
export declare function quantizeEpisodeVec256(vec: any): {
    unit: null;
    vecB1: string;
    vecI8: string;
    vecScale: number;
    vecDim: number;
} | {
    unit: Float32Array<ArrayBufferLike>;
    vecB1: string;
    vecI8: string;
    vecScale: number;
    vecDim: number;
};
export declare function makeEntityKey(type?: string, name?: string): string;
export declare function normalizeKgEntity(raw?: Record<string, any>, nowMs?: number): {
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
    meta: any;
};
export declare function normalizeKgEdge(raw?: Record<string, any>, nowMs?: number): {
    id: string;
    fromKey: string;
    toKey: string;
    relation: string;
    weight: number;
    sourceKind: string;
    lastSeenMs: number;
    validFromMs: number;
    validToMs: number | null;
} | null;
export declare function normalizeKgEpisode(raw?: Record<string, any>, nowMs?: number): {
    id: string;
    contentHash: string;
    sourceKind: string;
    sourceRef: string;
    title: string;
    summary: string;
    entityKeys: string[];
    salience: number;
    taintStatus: string;
    taintedReason: string;
    occurredAtMs: number;
    eventDateIso: string;
    durationMs: number;
    outcomeTag: string;
    metricValue: number | null;
    metricUnit: string;
    gistText: string;
    authoredByRunId: any;
    authoredByStepSeq: any;
    authorRole: any;
    trustRole: any;
    maxTrustRole: any;
    selfAuthored: any;
    provenanceHash: any;
    stepEvidenceHash: any;
    evidenceHash: any;
    endorsed: any;
    endorsedBy: any;
    endorsedAt: any;
    provenanceRecord: any;
    vecB1: string;
    vecI8: string;
    vecScale: number;
    vecKind: string;
    vecDim: number;
} | null;
export declare function extractGraphUpdatesFromChatTurn({ thread, userText, assistantText, memoryNotes, trackTags, tainted, taintedReason, runId, stepSeq, authorRole, claimedTrustRole, stepEvidenceHash, selfAuthored, nowMs, }?: Record<string, any>): {
    entities: any[];
    edges: any[];
    episodes: any[];
};
export declare function extractGraphUpdatesFromWorkspaceDoc({ keyPath, content, digest, nowMs, }?: Record<string, any>): {
    entities: any[];
    edges: any[];
    episodes: any[];
};
export declare function extractGraphUpdatesFromIngestedEvent({ event, tier1Entities, tainted, taintedReason, runId, stepSeq, authorRole, claimedTrustRole, stepEvidenceHash, selfAuthored, nowMs, }?: Record<string, any>): {
    entities: any[];
    edges: any[];
    episodes: any[];
};
export declare function extractGraphUpdatesFromBrowserSession({ session, nowMs }?: Record<string, any>): {
    entities: any[];
    edges: any[];
    episodes: any[];
};
export declare function extractGraphUpdatesFromTrackerState({ mistakes, mocks, topTopics, nowMs, }?: Record<string, any>): {
    entities: any[];
    edges: any[];
    episodes: any[];
};
export declare function createKnowledgeGraphStore({ sql, makeUid, getExistingMemoryText, }: {
    sql: any;
    makeUid?: (p?: string) => string;
    getExistingMemoryText?: (() => string) | null;
}): {
    ensureSchema: () => void;
    ensureTigerIndex: () => TigerTemporalGraphIndex;
    getSnapshotSeq: () => number;
    computeAndRecordSourceDiff: ({ sourceKind, sourceKey, stateObj, nowMs }?: Record<string, any>) => {
        changed: boolean;
        isNew: boolean;
        changedFields: string[];
        prevDigest: string;
        nextDigest: string;
    };
    upsertGraphUpdates: ({ entities, edges, episodes, runId, stepSeq, authorRole, stepEvidenceHash, selfAuthored, predictCalibrate, bypassPredictCalibrate, minNoveltyThreshold, existingMemoryText, nowMs, }?: Record<string, any>) => {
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
        entityVersions: any;
        edgeVersions: any;
    };
    updateEpisodeEmbedding: ({ episodeId, vec, vecKind, nowMs, }?: Record<string, any>) => {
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
        episodesIndexed: any;
        factsIndexed: number;
        causalLinksIndexed: number;
        ok: boolean;
        snapshotSeq: number;
    };
    getEpisodeFactsAndLinks: ({ episodeId, includeQuarantined, limit }?: Record<string, any>) => {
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
            id: any;
            title: any;
            summary: any;
            occurredAtMs: number;
            eventDateIso: any;
            durationMs: number;
            outcomeTag: any;
            metricValue: number | null;
            gistText: any;
            taintStatus: string;
        };
        facts: any;
        outgoingLinks: any;
        incomingLinks: any;
    };
    queryEpisodicTimelineSync: (opts?: Record<string, any>) => any;
    queryEpisodicTimeline: (opts?: Record<string, any>) => Promise<any>;
    queryRelevantGraphContext: (opts?: Record<string, any>) => {
        entities: any;
        edges: any;
        episodes: any[];
        contextText: string;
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
        snapshotSeq: number;
        temporalComparison?: any;
        episodicTimeline?: any;
        vectorSearchStats: Record<string, any>;
    };
    compareGraphTimeWindows: ({ baselineWindow, targetWindow, query, topicScope, sourceKind, entityTypes, limit, nowMs, }?: Record<string, any>) => {
        snapshotSeq: number;
        baseline: {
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
            episodeTotal: any;
            topEpisodes: any[];
            entities: any;
        };
        target: {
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
            episodeTotal: any;
            topEpisodes: any[];
            entities: any;
        };
        spiked: any[];
        resolved: any[];
        persisted: any[];
        comparisonSummary: string;
    };
    listGraphSnapshot: (opts?: Record<string, any>) => {
        snapshotSeq: number;
        entities: any;
        edges: any;
        episodes: any;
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
        stats: {
            entityCount: any;
            edgeCount: any;
            episodeCount: any;
            quarantinedCount: number;
            vectorizedCount: number;
            entityVersionCount: number;
            edgeVersionCount: number;
            tigerEdgeCount: number;
            factCount: number;
            causalLinkCount: number;
            bySource: Record<string, number>;
        };
    };
    iterateGraphSnapshot: (opts?: Record<string, any>) => {
        snapshotSeq: number;
        length: number;
        toArray(): any[];
        next(): IteratorResult<any, any>;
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
        summary: any;
        sourceKind: any;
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