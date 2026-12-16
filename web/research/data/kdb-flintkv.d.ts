/**
 * Pure runtime-agnostic SQLite transaction & snapshot read helpers for Durable Objects & node:sqlite.
 * Handles nested calls safely and gracefully falls back when driver doesn't support explicit transactions.
 */
export declare function createSnapshotIterator<T = any>(items?: Iterable<T>): {
    readonly length: number;
    toArray(): any[];
    [Symbol.iterator](): Iterator<T>;
};
export declare function executeSqlBatchTx<R = any>(sql: any, fn: () => R): R;
export declare function executeSqlReadSnapshot<R = any>(sql: any, fn: () => R): R;
//# sourceMappingURL=kdb-flintkv.d.ts.map