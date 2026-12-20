/**
 * Pure runtime-agnostic PermArt / ConTree MVCC Epoch Tree & Delta Registry.
 * Zero Node/DOM globals — safe in browsers, Workers, and Node.js.
 */
export interface PermArtOp {
    op: 'set' | 'delete';
    key: string;
    value: any;
}
export interface PermArtEpoch {
    epoch: number;
    atMs: number;
    ops: Map<string, PermArtOp>;
    count: number;
}
export declare class PermArtTree {
    deltaCap: number;
    maxHistoryEpochs: number;
    epoch: number;
    baseMap: Map<string, any>;
    epochs: PermArtEpoch[];
    activeReaders: Map<number, number>;
    constructor({ deltaCap, maxHistoryEpochs }?: {
        deltaCap?: number;
        maxHistoryEpochs?: number;
    });
    applyBatch(mutations?: any[], { nowMs }?: {
        nowMs?: number;
    }): {
        epoch: number;
        applied: number;
    };
    _materializeMapAtEpoch(targetEpoch?: number): Map<string, any>;
    beginSnapshot(requestedEpoch?: number | null): {
        version: number;
        epoch: number;
        root: number;
        get: (key: string) => any;
        has: (key: string) => boolean;
        entries: () => MapIterator<[string, any]>;
        values: () => MapIterator<any>;
        keys: () => MapIterator<string>;
        readonly size: number;
        release: () => void;
    };
    rangeScan({ snapshot, version, prefix, limit, }?: {
        snapshot?: any;
        version?: number | null;
        prefix?: string;
        limit?: number;
    }): {
        key: string;
        value: any;
    }[];
    consolidate({ pruneOldEpochs }?: {
        pruneOldEpochs?: boolean | undefined;
    }): {
        consolidated: number;
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
    };
    getStats(): {
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        activeReaders: number;
        deltaCap: number;
    };
}
export declare function createPermArtShardRegistry({ maxRecentDeltas }?: {
    maxRecentDeltas?: number;
}): {
    applyShardDelta(delta?: any): {
        ok: boolean;
        epoch: number;
        delta: {
            epoch: number;
            idxPath: string;
            shardId: string;
            op: string;
            upserts: any;
            deletes: any;
            reason: string;
            updatedAt: string;
            updatedAtMs: number;
        };
    };
    beginSnapshot(requestedEpoch?: number | null): {
        version: number;
        epoch: number;
        root: number;
        get: (key: string) => any;
        has: (key: string) => boolean;
        entries: () => MapIterator<[string, any]>;
        values: () => MapIterator<any>;
        keys: () => MapIterator<string>;
        readonly size: number;
        release: () => void;
    };
    materializeShardSnapshot(shardPath?: string, baseShard?: any, snapshot?: any): any;
    consolidate(opts?: {
        pruneOldEpochs?: boolean;
    }): {
        consolidated: number;
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        ok: boolean;
    };
    getRecentDeltas(limit?: number): any[];
    getStats(): {
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        activeReaders: number;
        deltaCap: number;
        recentDeltaCount: number;
    };
};
//# sourceMappingURL=permart-contree.d.ts.map