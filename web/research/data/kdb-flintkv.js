/**
 * Pure runtime-agnostic SQLite transaction & snapshot read helpers for Durable Objects & node:sqlite.
 * Handles nested calls safely and gracefully falls back when driver doesn't support explicit transactions.
 */
import { logSwallowed } from '../error-log.js';
export { createSnapshotIterator } from './transient-seq.js';
const activeTxDepth = new WeakMap();
export function executeSqlBatchTx(sql, fn) {
    if (typeof fn !== 'function') {
        throw new TypeError('executeSqlBatchTx requires fn to be a function');
    }
    if (!sql || typeof sql.exec !== 'function') {
        return fn();
    }
    const depth = activeTxDepth.get(sql) || 0;
    if (depth > 0) {
        return fn();
    }
    let began = false;
    try {
        sql.exec('BEGIN IMMEDIATE');
        began = true;
    }
    catch (beginImmErr) {
        logSwallowed('kdb-flintkv:begin-immediate', beginImmErr);
        try {
            sql.exec('BEGIN');
            began = true;
        }
        catch (beginErr) {
            logSwallowed('kdb-flintkv:begin-fallback', beginErr);
            began = false;
        }
    }
    activeTxDepth.set(sql, depth + 1);
    let rolledBack = false;
    try {
        const result = fn();
        if (began) {
            try {
                sql.exec('COMMIT');
            }
            catch (commitErr) {
                rolledBack = true;
                try {
                    sql.exec('ROLLBACK');
                }
                catch (rollbackErr) {
                    logSwallowed('kdb-flintkv:commit-rollback', rollbackErr);
                }
                throw commitErr;
            }
        }
        return result;
    }
    catch (err) {
        if (began && !rolledBack) {
            try {
                sql.exec('ROLLBACK');
            }
            catch (rollbackErr) {
                logSwallowed('kdb-flintkv:rollback', rollbackErr);
            }
        }
        throw err;
    }
    finally {
        if (depth === 0)
            activeTxDepth.delete(sql);
        else
            activeTxDepth.set(sql, depth);
    }
}
export function executeSqlReadSnapshot(sql, fn) {
    if (typeof fn !== 'function') {
        throw new TypeError('executeSqlReadSnapshot requires fn to be a function');
    }
    if (!sql || typeof sql.exec !== 'function') {
        return fn();
    }
    const depth = activeTxDepth.get(sql) || 0;
    if (depth > 0) {
        return fn();
    }
    let began = false;
    try {
        sql.exec('BEGIN');
        began = true;
    }
    catch (beginErr) {
        logSwallowed('kdb-flintkv:read-begin', beginErr);
        began = false;
    }
    activeTxDepth.set(sql, depth + 1);
    let failed = false;
    try {
        return fn();
    }
    catch (err) {
        failed = true;
        throw err;
    }
    finally {
        if (began) {
            if (failed) {
                try {
                    sql.exec('ROLLBACK');
                }
                catch (rollbackErr) {
                    logSwallowed('kdb-flintkv:read-rollback', rollbackErr);
                }
            }
            else {
                try {
                    sql.exec('COMMIT');
                }
                catch (commitErr) {
                    logSwallowed('kdb-flintkv:read-commit', commitErr);
                    try {
                        sql.exec('ROLLBACK');
                    }
                    catch (rollbackErr) {
                        logSwallowed('kdb-flintkv:read-rollback', rollbackErr);
                    }
                }
            }
        }
        if (depth === 0)
            activeTxDepth.delete(sql);
        else
            activeTxDepth.set(sql, depth);
    }
}
//# sourceMappingURL=kdb-flintkv.js.map