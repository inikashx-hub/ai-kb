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
    updatedAt: string;
    items: Record<string, unknown>[];
    supersessions: BiTemporalSupersessionEdge[];
    itemCount: number;
}
export declare function normalizeFactKey(topic: string, unit?: string): string;
export declare function normalizeTemporalDateIso(raw: unknown, fallback?: string): string;
export declare function detectHistoricalComparisonIntent(query: string): boolean;
export declare function extractBiTemporalFactsFromText(text: string, meta?: {
    url?: string;
    title?: string;
    publishedDate?: string;
}): BiTemporalFact[];
export declare function filterBiTemporalFactsForQuery(facts?: BiTemporalFact[], query?: string, opts?: {
    asOfDate?: string;
    includeSuperseded?: boolean;
}): BiTemporalFact[];
export declare function buildBiTemporalSupersessionPlan(input?: {
    existingFacts?: BiTemporalFact[];
    incomingFacts?: BiTemporalFact[];
    edges?: BiTemporalSupersessionEdge[];
}): {
    edges: BiTemporalSupersessionEdge[];
    supersededKeys: string[];
};
export declare function buildBiTemporalSupersessionShardItems(edges?: BiTemporalSupersessionEdge[]): Array<Record<string, unknown>>;
export declare function shouldConsolidateWebDeltas(input: {
    deltaCount?: number;
    pendingDeltas?: unknown[];
    threshold?: number;
}): boolean;
export declare function buildConsolidatedDeltaSlab(input?: {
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
    passages?: Array<Record<string, unknown>>;
    minScore?: number;
}): {
    promoted: Array<Record<string, unknown>>;
    heldBack: Array<Record<string, unknown>>;
};
//# sourceMappingURL=web-search-ingest.d.ts.map