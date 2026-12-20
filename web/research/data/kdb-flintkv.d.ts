/**
 * Pure runtime-agnostic SQLite transaction & snapshot read helpers for Durable Objects & node:sqlite.
 * Handles nested calls safely and gracefully falls back when driver doesn't support explicit transactions.
 */
export { createSnapshotIterator } from './transient-seq.js';
export declare function executeSqlBatchTx<R = any>(sql: any, fn: () => R): R;
export declare function executeSqlReadSnapshot<R = any>(sql: any, fn: () => R): R;
//# sourceMappingURL=kdb-flintkv.d.ts.map