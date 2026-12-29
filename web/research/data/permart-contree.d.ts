/**
 * Pure runtime-agnostic Versioned Epoch Map & Shard Delta Registry.
 * Zero Node/DOM globals — safe in browsers, Workers, and Node.js.
 * Note: retains `PermArtTree` and `createPermArtShardRegistry` names for
 * backward compatibility with study-chats and Worker callers.
 */
export interface PermArtOp<T = unknown> {
    op: 'set' | 'delete';
    key: string;
    value: T | undefined;
}
export interface PermArtMutation<T = unknown> {
    op?: string;
    deleted?: boolean;
    key?: string;
    value?: T;
}
export interface PermArtEpoch<T = unknown> {
    epoch: number;
    atMs: number;
    ops: Map<string, PermArtOp<T>>;
    count: number;
}
export interface PermArtSnapshot<T = unknown> {
    version: number;
    epoch: number;
    root: number;
    get: (key: string) => T | undefined;
    has: (key: string) => boolean;
    entries: () => IterableIterator<[string, T]>;
    values: () => IterableIterator<T>;
    keys: () => IterableIterator<string>;
    readonly size: number;
    release: () => void;
}
export interface PermArtShardDoc {
    doc_id?: unknown;
    url?: unknown;
    id?: unknown;
    vec?: unknown;
    embedding?: unknown;
    _mvccEpoch?: number;
    [key: string]: unknown;
}
export interface PermArtShardState {
    epoch: number;
    deletedKeys: string[];
    upserts: Record<string, {
        item: PermArtShardDoc;
        epoch: number;
    }>;
}
export interface PermArtShardDelta {
    idxPath?: unknown;
    shardId?: unknown;
    id?: unknown;
    path?: unknown;
    upserts?: PermArtShardDoc[];
    deletes?: Array<string | PermArtShardDoc>;
    updatedAtMs?: unknown;
    reason?: unknown;
}
export interface PermArtBaseShard {
    items?: PermArtShardDoc[];
    _mvcc?: boolean;
    _mvccEpoch?: number;
    _liveVecsByDocKey?: Map<string, Float32Array>;
    [key: string]: unknown;
}
export declare class PermArtTree<T = unknown> {
    deltaCap: number;
    maxHistoryEpochs: number;
    epoch: number;
    baseMap: Map<string, T>;
    baseEpoch: number;
    epochs: PermArtEpoch<T>[];
    activeReaders: Map<number, number>;
    constructor({ deltaCap, maxHistoryEpochs }?: {
        deltaCap?: number;
        maxHistoryEpochs?: number;
    });
    applyBatch(mutations?: PermArtMutation<T>[], { nowMs }?: {
        nowMs?: number;
    }): {
        epoch: number;
        applied: number;
    };
    _materializeMapAtEpoch(targetEpoch?: number): Map<string, T>;
    beginSnapshot(requestedEpoch?: number | null): PermArtSnapshot<T>;
    rangeScan({ snapshot, version, prefix, limit, }?: {
        snapshot?: PermArtSnapshot<T> | null;
        version?: number | null;
        prefix?: string;
        limit?: number;
    }): {
        key: string;
        value: T;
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
export interface PermArtDeltaLogEntry {
    epoch: number;
    idxPath: string;
    shardId: string;
    op: 'delete' | 'delta';
    upserts: number;
    deletes: number;
    reason: string;
    updatedAt: string;
    updatedAtMs: number;
}
export declare function createPermArtShardRegistry({ maxRecentDeltas }?: {
    maxRecentDeltas?: number;
}): {
    applyShardDelta(delta?: PermArtShardDelta): {
        ok: boolean;
        epoch: number;
        delta: PermArtDeltaLogEntry;
    };
    beginSnapshot(requestedEpoch?: number | null): PermArtSnapshot<PermArtShardState>;
    materializeShardSnapshot(shardPath?: string, baseShard?: PermArtBaseShard | null, snapshot?: Partial<PermArtSnapshot<PermArtShardState>> | null): PermArtBaseShard | null;
    consolidate(opts?: {
        pruneOldEpochs?: boolean;
    }): {
        consolidated: number;
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        ok: boolean;
    };
    getRecentDeltas(limit?: number): PermArtDeltaLogEntry[];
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