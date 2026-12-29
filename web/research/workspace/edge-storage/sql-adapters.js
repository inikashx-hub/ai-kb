import { logSwallowed } from '../../error-log.js';
function assertSyncTxResult(out) {
    if (out !== null && typeof out === 'object' && typeof out.then === 'function') {
        throw new TypeError('SQL transaction callback must be synchronous (returned a thenable/Promise)');
    }
    return out;
}
const NODE_STMT_CACHE_LIMIT = 128;
function runWithSavepoint(exec, spName, fn, onEnter, onExit, logPrefix, canBypass) {
    try {
        exec(`SAVEPOINT ${spName}`);
    }
    catch (err) {
        if (canBypass && canBypass(err))
            return assertSyncTxResult(fn());
        throw err;
    }
    onEnter();
    try {
        const out = assertSyncTxResult(fn());
        exec(`RELEASE SAVEPOINT ${spName}`);
        return out;
    }
    catch (err) {
        let rbOk = false;
        try {
            exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            rbOk = true;
        }
        catch (_err) {
            logSwallowed(`${logPrefix}.sp.rollback`, _err);
        }
        if (rbOk) {
            try {
                exec(`RELEASE SAVEPOINT ${spName}`);
            }
            catch (_err) {
                logSwallowed(`${logPrefix}.sp.release`, _err);
            }
        }
        throw err;
    }
    finally {
        onExit();
    }
}
function runWithReadSnapshot(exec, fn, onEnter, onExit, logPrefix) {
    onEnter();
    let rolledBack = false;
    try {
        const out = assertSyncTxResult(fn());
        try {
            exec('COMMIT');
        }
        catch (commitErr) {
            logSwallowed(`${logPrefix}.snapshot.commit`, commitErr);
            rolledBack = true;
            try {
                exec('ROLLBACK');
            }
            catch (_rbErr) {
                logSwallowed(`${logPrefix}.snapshot.commit_rollback`, _rbErr);
            }
            throw commitErr;
        }
        return out;
    }
    catch (err) {
        if (!rolledBack) {
            try {
                exec('ROLLBACK');
            }
            catch (_err) {
                logSwallowed(`${logPrefix}.snapshot.rollback`, _err);
            }
        }
        throw err;
    }
    finally {
        onExit();
    }
}
export function wrapNodeSqlite(db) {
    let txDepth = 0;
    let readDepth = 0;
    let spCounter = 0;
    const execSql = (sql) => db.exec(sql);
    const stmtCache = new Map();
    const prepareCached = (sql) => {
        let stmt = stmtCache.get(sql);
        if (stmt) {
            stmtCache.delete(sql);
            stmtCache.set(sql, stmt);
            return stmt;
        }
        stmt = db.prepare(sql);
        if (stmtCache.size >= NODE_STMT_CACHE_LIMIT) {
            const oldestKey = stmtCache.keys().next().value;
            if (oldestKey !== undefined)
                stmtCache.delete(oldestKey);
        }
        stmtCache.set(sql, stmt);
        return stmt;
    };
    return {
        all(sql, ...params) {
            return prepareCached(sql).all(...params);
        },
        get(sql, ...params) {
            return prepareCached(sql).get(...params) || null;
        },
        run(sql, ...params) {
            const info = prepareCached(sql).run(...params);
            return { changes: Number(info?.changes ?? 0) };
        },
        exec(sql) {
            db.exec(sql);
        },
        transaction(fn) {
            if (txDepth === 0 && readDepth === 0) {
                db.exec('BEGIN IMMEDIATE');
                txDepth = 1;
                try {
                    const out = assertSyncTxResult(fn());
                    db.exec('COMMIT');
                    return out;
                }
                catch (err) {
                    try {
                        db.exec('ROLLBACK');
                    }
                    catch (_err) {
                        logSwallowed('sql-adapters:node.tx.rollback', _err);
                    }
                    throw err;
                }
                finally {
                    txDepth = 0;
                }
            }
            return runWithSavepoint(execSql, `edge_sp_${++spCounter}`, fn, () => { txDepth += 1; }, () => { txDepth -= 1; }, 'sql-adapters:node');
        },
        readSnapshot(fn) {
            if (txDepth > 0 || readDepth > 0)
                return assertSyncTxResult(fn());
            db.exec('BEGIN');
            return runWithReadSnapshot(execSql, fn, () => { readDepth = 1; }, () => { readDepth = 0; }, 'sql-adapters:node');
        },
    };
}
export function wrapDoSqlite(sqlStorage, storageCtx = null) {
    let txDepth = 0;
    let readDepth = 0;
    let spCounter = 0;
    const execSql = (sql) => sqlStorage.exec(sql);
    const isTxBlocked = (err) => {
        const msg = String(err?.message || '').toLowerCase();
        return msg.includes('not authorized') || msg.includes('authorizer');
    };
    const isAmbientTx = (err) => {
        const msg = String(err?.message || '').toLowerCase();
        return msg.includes('within a transaction');
    };
    const runSavepoint = (fn) => runWithSavepoint(execSql, `do_sp_${++spCounter}`, fn, () => { txDepth += 1; }, () => { txDepth -= 1; }, 'sql-adapters:do', isTxBlocked);
    return {
        all(sql, ...params) {
            return sqlStorage.exec(sql, ...params).toArray();
        },
        get(sql, ...params) {
            const cursor = sqlStorage.exec(sql, ...params);
            if (cursor && typeof cursor[Symbol.iterator] === 'function') {
                for (const row of cursor) {
                    return row ?? null;
                }
                return null;
            }
            const rows = cursor.toArray();
            return rows.length ? rows[0] : null;
        },
        run(sql, ...params) {
            const cursor = sqlStorage.exec(sql, ...params);
            const rawCount = cursor && typeof cursor.rowsWritten === 'number'
                ? cursor.rowsWritten
                : cursor && typeof cursor.changes === 'number'
                    ? cursor.changes
                    : 0;
            const changes = Number.isFinite(rawCount) ? Math.max(0, rawCount) : 0;
            return { changes };
        },
        exec(sql) {
            sqlStorage.exec(sql);
        },
        transaction(fn) {
            if (storageCtx && typeof storageCtx.transactionSync === 'function') {
                if (txDepth > 0) {
                    return runSavepoint(fn);
                }
                let ambientFallback = false;
                txDepth += 1;
                try {
                    return storageCtx.transactionSync(() => assertSyncTxResult(fn()));
                }
                catch (err) {
                    if (isAmbientTx(err)) {
                        ambientFallback = true;
                    }
                    else {
                        throw err;
                    }
                }
                finally {
                    txDepth -= 1;
                }
                if (ambientFallback) {
                    return runSavepoint(fn);
                }
            }
            if (txDepth === 0 && readDepth === 0) {
                try {
                    sqlStorage.exec('BEGIN IMMEDIATE');
                }
                catch (err) {
                    if (isTxBlocked(err))
                        return assertSyncTxResult(fn());
                    if (isAmbientTx(err))
                        return runSavepoint(fn);
                    try {
                        sqlStorage.exec('BEGIN');
                    }
                    catch (beginErr) {
                        if (isTxBlocked(beginErr))
                            return assertSyncTxResult(fn());
                        if (isAmbientTx(beginErr))
                            return runSavepoint(fn);
                        throw beginErr;
                    }
                }
                txDepth = 1;
                try {
                    const out = assertSyncTxResult(fn());
                    sqlStorage.exec('COMMIT');
                    return out;
                }
                catch (err) {
                    try {
                        sqlStorage.exec('ROLLBACK');
                    }
                    catch (_err) {
                        logSwallowed('sql-adapters:do.tx.rollback', _err);
                    }
                    throw err;
                }
                finally {
                    txDepth = 0;
                }
            }
            return runSavepoint(fn);
        },
        readSnapshot(fn) {
            if (txDepth > 0 || readDepth > 0)
                return assertSyncTxResult(fn());
            if (storageCtx && typeof storageCtx.transactionSync === 'function') {
                return assertSyncTxResult(fn());
            }
            try {
                sqlStorage.exec('BEGIN');
            }
            catch (err) {
                if (isTxBlocked(err))
                    return assertSyncTxResult(fn());
                if (isAmbientTx(err))
                    return runSavepoint(fn);
                throw err;
            }
            return runWithReadSnapshot(execSql, fn, () => { readDepth = 1; }, () => { readDepth = 0; }, 'sql-adapters:do');
        },
    };
}
function finiteOr(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}
function finitePositiveOr(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : fallback;
}
export function planSchedulerTick({ nowMs = Date.now(), lastDueCheckMs = 0, lastIngestMs = 0, lastConsolidateMs = 0, firstTickMs = 0, lastPrewarmMs = 0, lastUserActivityMs = 0, activeRunsCount = 0, dueCheckIntervalMs = 15_000, ingestIntervalMs = 120_000, consolidateIntervalMs = 300_000, consolidateIdleGapMs = 120_000, consolidateMaxDelayMs = 1_800_000, prewarmIntervalMs = 180_000, } = {}) {
    const safeNow = finiteOr(nowMs, Date.now());
    const safeLastDue = finiteOr(lastDueCheckMs, 0);
    const safeLastIngest = finiteOr(lastIngestMs, 0);
    const safeLastConsolidate = finiteOr(lastConsolidateMs, 0);
    const safeFirstTick = finiteOr(firstTickMs, 0);
    const safeLastPrewarm = finiteOr(lastPrewarmMs, 0);
    const safeLastActivity = finiteOr(lastUserActivityMs, 0);
    const safeActiveRuns = finiteOr(activeRunsCount, 0);
    const safeDueInterval = Math.max(5_000, finitePositiveOr(dueCheckIntervalMs, 15_000));
    const safeIngestInterval = Math.max(30_000, finitePositiveOr(ingestIntervalMs, 120_000));
    const runDueTimers = safeNow - safeLastDue >= safeDueInterval;
    const runEventIngestion = safeNow - safeLastIngest >= safeIngestInterval;
    const sinceConsolidate = safeLastConsolidate > 0
        ? safeNow - safeLastConsolidate
        : (safeFirstTick > 0 ? safeNow - safeFirstTick : safeNow);
    const consolidateDue = sinceConsolidate >= Math.max(60_000, finitePositiveOr(consolidateIntervalMs, 300_000));
    const isOffPeakIdle = safeActiveRuns === 0 &&
        (safeLastActivity <= 0 || safeNow - safeLastActivity >= Math.max(15_000, finitePositiveOr(consolidateIdleGapMs, 120_000)));
    const consolidateForceOverdue = (safeLastConsolidate > 0 || safeFirstTick > 0) &&
        sinceConsolidate >= Math.max(300_000, finitePositiveOr(consolidateMaxDelayMs, 1_800_000));
    const runKgConsolidation = consolidateDue && (isOffPeakIdle || consolidateForceOverdue);
    const runIdlePrewarm = safeNow - safeLastPrewarm >= Math.max(30_000, finitePositiveOr(prewarmIntervalMs, 180_000));
    return {
        runDueTimers,
        runEventIngestion,
        runKgConsolidation,
        isOffPeakIdle,
        runIdlePrewarm,
        nextIntervalMs: Math.min(safeDueInterval, safeIngestInterval),
    };
}
export function computeNextWorkflowDeadlineMs({ nowMs = Date.now(), minReminderMs = 0, minRoutineMs = 0, minFollowupMs = 0, lastIngestMs = 0, ingestIntervalMs = 120_000, lastConsolidateMs = 0, consolidateIntervalMs = 300_000, maxSleepMs = 60_000, minSleepMs = 50, } = {}) {
    const safeNow = finiteOr(nowMs, Date.now());
    const safeLastIngest = finiteOr(lastIngestMs, 0);
    const safeLastConsolidate = finiteOr(lastConsolidateMs, 0);
    const safeMaxSleep = Math.max(1000, finitePositiveOr(maxSleepMs, 60_000));
    const safeMinSleep = Math.max(0, finiteOr(minSleepMs, 50));
    const ingestStep = Math.max(30_000, finitePositiveOr(ingestIntervalMs, 120_000));
    const consolidateStep = Math.max(60_000, finitePositiveOr(consolidateIntervalMs, 300_000));
    let earliestReason = '';
    let earliestAtMs = Number.POSITIVE_INFINITY;
    const consider = (reason, atMs) => {
        if (atMs < earliestAtMs) {
            earliestReason = reason;
            earliestAtMs = atMs;
        }
    };
    const remMs = Number(minReminderMs);
    if (Number.isFinite(remMs) && remMs > 0)
        consider('reminder', remMs);
    const rtMs = Number(minRoutineMs);
    if (Number.isFinite(rtMs) && rtMs > 0)
        consider('routine', rtMs);
    const fuMs = Number(minFollowupMs);
    if (Number.isFinite(fuMs) && fuMs > 0)
        consider('followup', fuMs);
    consider('ingest', safeLastIngest > 0 ? safeLastIngest + ingestStep : safeNow + ingestStep);
    consider('consolidate', safeLastConsolidate > 0 ? safeLastConsolidate + consolidateStep : safeNow + consolidateStep);
    const reason = earliestReason || 'idle';
    const targetAtMs = Number.isFinite(earliestAtMs) ? earliestAtMs : safeNow + safeMaxSleep;
    const rawDelay = targetAtMs - safeNow;
    const delayMs = rawDelay <= safeMinSleep ? safeMinSleep : Math.min(safeMaxSleep, Math.round(rawDelay));
    return {
        reason,
        targetAtMs,
        delayMs,
        wakeAtMs: safeNow + delayMs,
    };
}
//# sourceMappingURL=sql-adapters.js.map