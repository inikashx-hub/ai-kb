/**
 * TiGER (Temporal & In-Graph Episodic Retrieval) Core.
 * Pure runtime-agnostic temporal interval math, natural-language comparison
 * cue detection, and hybrid HNSW-like proximity + temporal bridge graph index.
 */
export declare const TIGER_GRAPH_ACTIVATE_THRESHOLD = 240;
export declare function normalizeTemporalInterval({ validFromMs, validToMs, fallbackMs, }?: {
    validFromMs?: number | string;
    validToMs?: number | string | null;
    fallbackMs?: number;
}): {
    validFromMs: number;
    validToMs: number | null;
};
export declare function intervalOverlapsWindow(validFromMs: number | string, validToMs: number | string | null | undefined, startMs?: number, endMs?: number | null): boolean;
export declare function resolveTemporalQuerySpec(opts?: Record<string, any>, nowMs?: number): {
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
export declare function detectTemporalComparisonCue(query?: string, nowMs?: number): {
    isComparison: boolean;
    baselineWindow: null;
    targetWindow: null;
} | {
    isComparison: boolean;
    baselineWindow: {
        startMs: number;
        endMs: number;
        label: string;
    };
    targetWindow: {
        startMs: number;
        endMs: number;
        label: string;
    };
};
export declare class TigerTemporalGraphIndex {
    maxNeighbors: number;
    temporalWindowMs: number;
    nodes: Map<string, any>;
    private _decodedFloatCache;
    constructor({ maxNeighbors, temporalWindowMs }?: {
        maxNeighbors?: number;
        temporalWindowMs?: number;
    });
    clear(): void;
    _getDecodedVec(node: any): Float32Array<ArrayBufferLike> | null;
    _nodeSimilarity(a: any, b: any): number;
    hydrate({ nodes, edges }?: {
        nodes?: any[];
        edges?: any[];
    }): void;
    _connectNode(node: any, dirtySources: Set<string>): void;
    upsertNode(rawNode: any, { reconnect }?: {
        reconnect?: boolean;
    }): {
        dirtySourceIds: string[];
    };
    removeNode(id: string): boolean;
    rebuildAllEdges(): string[];
    search({ localQVec, localQB1, denseQVec, denseQB1, startMs, endMs, sourceKind, includeQuarantined, b1PruneThreshold, queryTokens, topEntKeys, limit, nowMs, }?: Record<string, any>): {
        results: any[];
        stats: {
            indexMode: string;
            totalNodes: number;
            rangeCandidates: number;
            tierBRefined: number;
            prunedByB1: number;
        };
    };
}
//# sourceMappingURL=tiger-graph.d.ts.map