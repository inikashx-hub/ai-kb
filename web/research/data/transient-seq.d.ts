/**
 * Pure runtime-agnostic Transient/Persistent Sequence & Snapshot Iteration primitives.
 * Supports O(1) batched mutation via TransientSequence and freeze/thaw copy-on-write snapshots.
 */
export declare function isPersistentSequence(val: any): boolean;
export declare function isTransientSequence(val: any): boolean;
export declare function createSnapshotIterator<T = any>(items?: Iterable<T>, { snapshotSeq, reverse }?: {
    snapshotSeq?: number;
    reverse?: boolean;
}): {
    snapshotSeq: number;
    readonly length: number;
    toArray(): any[];
    next(): IteratorResult<T>;
    reset(): void;
    [Symbol.iterator](): Iterator<T>;
};
export declare function snapshotThreadNodes(threadOrNodes?: any): {
    activeRootId: string;
    nodesSeq: any;
    sideSeq: any;
};
export declare function createPersistentSequence<T = any>(initialItems?: any): any;
export declare function createTransientSequence<T = any>(initialItems?: any): any;
export declare function concatSequences(seqA: any, seqB: any): any;
export declare function splitSequence(seq: any, index?: number): any;
export declare function createSnapshotMap<K = any, V = any>(initialEntries?: Iterable<readonly [K, V]> | null): any;
//# sourceMappingURL=transient-seq.d.ts.map