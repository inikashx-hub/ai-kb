/**
 * Bounded 6D Telemetry Rollup & Correlation Store.
 * Pure runtime-agnostic rolling window (with mean-block compaction) for
 * study/retrieval telemetry and QBAT hardness-latency-mistake correlation.
 * Note: retains the `aerosketch-fd-v1` engine tag and `aerosketch_streams`
 * table name for backward compatibility with existing Worker/DO contracts.
 */
declare const DIMS: readonly ['mistakeRate', 'queryHardness', 'retrievalLatencyMs', 'budgetUtil', 'quotaPressure', 'selectivityInv'];
type DimKey = (typeof DIMS)[number];
type DimMetrics = Record<DimKey, number>;
export interface SqlRow {
    [key: string]: unknown;
}
export interface AeroSqlAdapter {
    exec?: (sql: string) => unknown;
    all: (sql: string, ...params: unknown[]) => SqlRow[];
    get: (sql: string, ...params: unknown[]) => SqlRow | undefined | null;
    run: (sql: string, ...params: unknown[]) => unknown;
}
export interface AeroSample {
    tsMs: number;
    vec: number[];
    topic: string;
    source: string;
}
export interface AeroBlock {
    count: number;
    minTsMs: number;
    maxTsMs: number;
    meanVec: number[];
}
export interface AeroSketchState {
    version: number;
    engine: string;
    streamKey: string;
    dim: number;
    totalIngested: number;
    minTsMs: number;
    maxTsMs: number;
    blocks: AeroBlock[];
    tailBuffer: AeroSample[];
}
export interface AeroPairMetric {
    correlation: number;
    slopeBPerA: number;
    covariance: number;
}
export interface AeroSummary {
    empty: boolean;
    sampleCount: number;
    means: DimMetrics;
    mins: DimMetrics;
    maxs: DimMetrics;
    stddevs: DimMetrics;
    pairs: Record<string, AeroPairMetric>;
}
export interface AeroObservationInput {
    tsMs?: number;
    vec?: unknown[];
    mistakeRate?: unknown;
    queryHardness?: unknown;
    retrievalLatencyMs?: unknown;
    avgLatencyMs?: unknown;
    budgetUtil?: unknown;
    quotaPressure?: unknown;
    selectivityInv?: unknown;
    topic?: unknown;
    source?: unknown;
    usedToday?: unknown;
    used?: unknown;
    interactiveCalls?: unknown;
    dailyCap?: unknown;
    cap?: unknown;
}
export interface AeroSnapshotInput {
    streamKey?: unknown;
    blocks?: Array<{
        count?: unknown;
        minTsMs?: unknown;
        maxTsMs?: unknown;
        meanVec?: unknown[];
    }>;
    tailBuffer?: AeroObservationInput[];
}
export declare function buildObservationFromQuotaToday(quotaToday?: AeroObservationInput, tsMs?: number): {
    tsMs: number;
    mistakeRate: number;
    queryHardness: number;
    retrievalLatencyMs: number;
    budgetUtil: number;
    quotaPressure: number;
    selectivityInv: number;
    topic: string;
    source: string;
};
export declare function createSqlAeroSketchStore({ sql }: {
    sql: AeroSqlAdapter;
}): {
    ensureSchema: () => void;
    resetMemoryCache: () => void;
    record: (rawObs?: AeroObservationInput, { streamKey, tsMs }?: {
        streamKey?: string | undefined;
        tsMs?: number | undefined;
    }) => {
        ok: boolean;
        recorded: number;
        stats: {
            streamKey: string;
            engine: string;
            dim: 6;
            totalSamples: number;
            tailSize: number;
            blockCount: number;
            minTsMs: number;
            maxTsMs: number;
        };
    };
    recordBatch: (observations?: AeroObservationInput[], { streamKey }?: {
        streamKey?: string | undefined;
    }) => {
        ok: boolean;
        recorded: number;
        stats: {
            streamKey: string;
            engine: string;
            dim: 6;
            totalSamples: number;
            tailSize: number;
            blockCount: number;
            minTsMs: number;
            maxTsMs: number;
        };
    };
    mergeSnapshot: (snapshot?: AeroSnapshotInput, { streamKey }?: {
        streamKey?: string | undefined;
    }) => {
        ok: boolean;
        mergedTailCount: number;
        mergedBlockCount: number;
        stats: {
            streamKey: string;
            engine: string;
            dim: 6;
            totalSamples: number;
            tailSize: number;
            blockCount: number;
            minTsMs: number;
            maxTsMs: number;
        };
    };
    query: ({ streamKey, fromMs, toMs, windowMs, comparePrevMs, }?: {
        streamKey?: string;
        fromMs?: number | null;
        toMs?: number | null;
        windowMs?: number | null;
        comparePrevMs?: number | null;
    }) => {
        streamKey: string;
        stats: {
            streamKey: string;
            engine: string;
            dim: 6;
            totalSamples: number;
            tailSize: number;
            blockCount: number;
            minTsMs: number;
            maxTsMs: number;
        };
        summary: AeroSummary;
        previousSummary?: AeroSummary | undefined;
        recentSamples: AeroSample[];
    };
    listStreams: () => {
        streamKey: string;
        dim: number;
        totalSamples: number;
        minTsMs: number;
        maxTsMs: number;
        updatedAt: string;
    }[];
};
export {};
//# sourceMappingURL=aerosketch.d.ts.map