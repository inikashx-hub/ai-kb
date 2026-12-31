export declare const LIVE_BANKING_WEB_SHARD_ID = "live-banking-web";
export declare const LIVE_BANKING_WEB_SHARD_PATH = "_ai_bundles/idx/general/live-banking-web.json";
export interface BiTemporalFact {
    factKey: string;
    label: string;
    value: string;
    unit: string;
    validFrom: string;
    validTo?: string;
    recordedAt: string;
    sourceUrl?: string;
    sourceTitle?: string;
    confidence: number;
}
export interface BiTemporalSupersessionEdge {
    id?: string;
    edgeId?: string;
    factKey: string;
    label?: string;
    supersedes_id?: string;
    new_fact_id?: string;
    old_value?: string;
    new_value?: string;
    unit?: string;
    numeric_delta?: number;
    valid_from?: string;
    valid_to?: string;
    ingested_at?: string;
    older_url?: string;
    newer_url?: string;
    older_date?: string;
    newer_date?: string;
    isTemporalSupersession?: boolean;
    newerDateIso?: string;
    olderDateIso?: string;
    newerValue?: string;
    olderValue?: string;
    newerSourceUrl?: string;
    olderSourceUrl?: string;
    reason?: string;
}
export interface ConsolidatedDeltaSlab {
    slabVersion: number;
    consolidatedAt: string;
    updatedAt: string;
    items: Record<string, unknown>[];
    supersessions: BiTemporalSupersessionEdge[];
    itemCount: number;
    docCount: number;
    verifiedDocCount: number;
    embeddedCount: number;
    muveraFdeCount: number;
    lshBucketCount: number;
    pcaSummary: {
        hasCentroid: boolean;
        sampleCount: number;
        residualVariance: number;
    };
    residualTree: Record<string, {
        baseConceptKey: string;
        docIds: string[];
        updatedAt: string;
    }>;
    shardDescriptor: Record<string, unknown>;
}
export declare function normalizeFactKey(topic: string, unit?: string): string;
export declare function normalizeTemporalDateIso(raw: unknown, fallback?: string): string;
export declare function detectHistoricalComparisonIntent(query: string): boolean;
export declare function extractBiTemporalFactsFromText(textOrInput: string | {
    text?: string;
    url?: string;
    title?: string;
    publishedDate?: string;
    ingestedAt?: string;
}, metaArg?: {
    url?: string;
    title?: string;
    publishedDate?: string;
    ingestedAt?: string;
}): BiTemporalFact[];
export interface BiTemporalFactQueryResult {
    intent: 'current' | 'historical_comparison';
    supersededCount: number;
    facts: Array<Record<string, unknown>>;
    comparisonPairs: Array<{
        factKey: string;
        from: Record<string, unknown>;
        to: Record<string, unknown>;
        numericDelta: number | null;
    }>;
}
export declare function filterBiTemporalFactsForQuery(facts?: BiTemporalFact[], query?: string, opts?: {
    asOfDate?: string;
    includeSuperseded?: boolean;
}): BiTemporalFact[];
export declare function filterBiTemporalFactsForQuery(input: {
    facts?: Array<Record<string, unknown>>;
    query?: string;
    asOfDate?: string;
    includeSuperseded?: boolean;
}): BiTemporalFactQueryResult;
export declare function buildBiTemporalSupersessionPlan(input?: {
    existingFacts?: BiTemporalFact[];
    incomingFacts?: BiTemporalFact[];
    edges?: BiTemporalSupersessionEdge[];
    facts?: Array<Record<string, unknown>>;
    existingFactsById?: Record<string, Record<string, unknown>>;
    conflictEdges?: Array<Record<string, unknown>>;
    nowMs?: number;
    nowIso?: string;
    reason?: string;
}): {
    edges: BiTemporalSupersessionEdge[];
    supersededKeys: string[];
    invalidatedFacts: Array<Record<string, unknown>>;
    upsertedFacts: Array<Record<string, unknown>>;
    nextFactsById: Record<string, Record<string, unknown>>;
    invalidatedUrls: string[];
    invalidatedFactKeys: string[];
    invalidatedTopicTerms: string[];
};
export declare function buildBiTemporalSupersessionShardItems(edgesOrInput?: BiTemporalSupersessionEdge[] | {
    plan?: {
        edges?: BiTemporalSupersessionEdge[];
        invalidatedFacts?: Array<Record<string, unknown>>;
        upsertedFacts?: Array<Record<string, unknown>>;
    };
    nowIso?: string;
}): Array<Record<string, unknown>>;
export declare function shouldConsolidateWebDeltas(input?: {
    deltaCount?: number;
    pendingDeltaCount?: number;
    indexedCount?: number;
    pendingDeltas?: unknown[];
    threshold?: number;
    policy?: {
        consolidateDeltaThreshold?: number;
    };
}): {
    shouldConsolidate: boolean;
    reason: string;
    pendingDeltaCount: number;
    threshold: number;
};
export declare function buildConsolidatedDeltaSlab(input?: {
    items?: Array<Record<string, unknown>>;
    existingEntriesByDocId?: Record<string, unknown>;
    prevSlabVersion?: number;
    nowMs?: number;
    baseSlab?: Partial<ConsolidatedDeltaSlab> | null;
    deltas?: Array<Record<string, unknown>>;
    supersessions?: BiTemporalSupersessionEdge[];
}): ConsolidatedDeltaSlab;
export declare function planBankingIndexDelta(input?: {
    hits?: Array<Record<string, unknown>>;
    existingUrls?: string[];
}): {
    addItems: Array<Record<string, unknown>>;
    skippedDuplicates: number;
};
export declare function planVerifiedWebPassagePromotion(input?: {
    verdicts?: Array<Record<string, unknown>>;
    hits?: Array<Record<string, unknown>>;
    passages?: Array<Record<string, unknown>>;
    fullTextByUrl?: Record<string, string>;
    vecsByUrl?: Record<string, number[]>;
    conflictedUrls?: string[];
    fdeTables?: unknown;
    catalogTopics?: Array<Record<string, unknown>>;
    existingEntriesByDocId?: Record<string, Record<string, unknown>>;
    query?: string;
    backend?: string;
    reason?: string;
    nowIso?: string;
    nowMs?: number;
    minScore?: number;
    minConfidence?: number;
    policy?: Record<string, unknown>;
}): {
    promoted: Array<Record<string, unknown>>;
    heldBack: Array<Record<string, unknown>>;
    upserts: Array<Record<string, unknown>>;
    skipped: Array<{
        url: string;
        docId?: string;
        reason: string;
    }>;
    rejected: Array<{
        url: string;
        reason: string;
    }>;
    nextEntriesByDocId: Record<string, Record<string, unknown>>;
    residualLinks: Array<{
        docId: string;
        baseTopicKey: string;
        baseConceptKey: string;
    }>;
    idxPath: string;
    shardId: string;
    reason: string;
    shardDescriptor: Record<string, unknown>;
    withEmbeddingsCount: number;
    withMuveraFdeCount: number;
    withLshCount: number;
};
//# sourceMappingURL=web-search-ingest.d.ts.map