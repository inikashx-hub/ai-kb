/**
 * AeroSketch Longitudinal Covariance & Frequent-Directions Sketch Store.
 * Pure runtime-agnostic 6D streaming analytics for study/retrieval telemetry
 * and QBAT hardness-latency-mistake correlation.
 */
export declare function buildObservationFromQuotaToday(quotaToday?: Record<string, any>, tsMs?: number): {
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
    sql: any;
}): {
    ensureSchema: () => void;
    resetMemoryCache: () => void;
    record: (rawObs?: {}, { streamKey, tsMs }?: {
        streamKey?: string | undefined;
        tsMs?: number | undefined;
    }) => {
        ok: boolean;
        recorded: number;
        stats: {
            streamKey: any;
            engine: any;
            dim: 6;
            totalSamples: any;
            tailSize: any;
            blockCount: any;
            minTsMs: any;
            maxTsMs: any;
        };
    };
    recordBatch: (observations?: any[], { streamKey }?: {
        streamKey?: string | undefined;
    }) => {
        ok: boolean;
        recorded: number;
        stats: {
            streamKey: any;
            engine: any;
            dim: 6;
            totalSamples: any;
            tailSize: any;
            blockCount: any;
            minTsMs: any;
            maxTsMs: any;
        };
    };
    mergeSnapshot: (snapshot?: any, { streamKey }?: {
        streamKey?: string | undefined;
    }) => {
        ok: boolean;
        mergedTailCount: any;
        mergedBlockCount: any;
        stats: {
            streamKey: any;
            engine: any;
            dim: 6;
            totalSamples: any;
            tailSize: any;
            blockCount: any;
            minTsMs: any;
            maxTsMs: any;
        };
    };
    query: ({ streamKey, fromMs, toMs, windowMs, comparePrevMs, }?: {
        streamKey?: string;
        fromMs?: number | null;
        toMs?: number | null;
        windowMs?: number | null;
        comparePrevMs?: number | null;
    }) => {
        streamKey: any;
        stats: {
            streamKey: any;
            engine: any;
            dim: 6;
            totalSamples: any;
            tailSize: any;
            blockCount: any;
            minTsMs: any;
            maxTsMs: any;
        };
        summary: {
            empty: boolean;
            sampleCount: number;
            means: {
                [k: string]: number;
            };
            mins: {
                [k: string]: number;
            };
            maxs: {
                [k: string]: number;
            };
            stddevs: {
                [k: string]: number;
            };
            pairs: {
                queryHardness__retrievalLatencyMs?: undefined;
                mistakeRate__queryHardness?: undefined;
                mistakeRate__quotaPressure?: undefined;
            };
        } | {
            empty: boolean;
            sampleCount: number;
            means: {
                [k: string]: number;
            };
            mins: {
                [k: string]: number;
            };
            maxs: {
                [k: string]: number;
            };
            stddevs: {
                [k: string]: number;
            };
            pairs: {
                queryHardness__retrievalLatencyMs: {
                    correlation: number;
                    slopeBPerA: number;
                    covariance: number;
                };
                mistakeRate__queryHardness: {
                    correlation: number;
                    slopeBPerA: number;
                    covariance: number;
                };
                mistakeRate__quotaPressure: {
                    correlation: number;
                    slopeBPerA: number;
                    covariance: number;
                };
            };
        };
        previousSummary?: any;
        recentSamples: any;
    };
    listStreams: () => any;
};
//# sourceMappingURL=aerosketch.d.ts.map