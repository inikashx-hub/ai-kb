import { logSwallowed } from '../../error-log.js';
export function wrapNodeSqlite(db) {
    let txDepth = 0;
    let readDepth = 0;
    let spCounter = 0;
    return {
        all(sql, ...params) {
            return db.prepare(sql).all(...params);
        },
        get(sql, ...params) {
            return db.prepare(sql).get(...params) || null;
        },
        run(sql, ...params) {
            const info = db.prepare(sql).run(...params);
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
                    const out = fn();
                    db.exec('COMMIT');
                    return out;
                }
                catch (err) {
                    try {
                        db.exec('ROLLBACK');
                    }
                    catch (_err) {
                        logSwallowed('sql-adapters:L42', _err);
                    }
                    throw err;
                }
                finally {
                    txDepth = 0;
                }
            }
            const sp = `edge_sp_${++spCounter}`;
            db.exec(`SAVEPOINT ${sp}`);
            txDepth += 1;
            try {
                const out = fn();
                db.exec(`RELEASE SAVEPOINT ${sp}`);
                return out;
            }
            catch (err) {
                try {
                    db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L56', _err);
                }
                try {
                    db.exec(`RELEASE SAVEPOINT ${sp}`);
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L57', _err);
                }
                throw err;
            }
            finally {
                txDepth -= 1;
            }
        },
        readSnapshot(fn) {
            if (txDepth > 0 || readDepth > 0)
                return fn();
            db.exec('BEGIN');
            readDepth = 1;
            try {
                const out = fn();
                try {
                    db.exec('COMMIT');
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L69', _err);
                }
                return out;
            }
            catch (err) {
                try {
                    db.exec('ROLLBACK');
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L72', _err);
                }
                throw err;
            }
            finally {
                readDepth = 0;
            }
        },
    };
}
export function wrapDoSqlite(sqlStorage, storageCtx = null) {
    let txDepth = 0;
    let readDepth = 0;
    let spCounter = 0;
    const isTxBlocked = (err) => {
        const msg = String(err?.message || '').toLowerCase();
        return msg.includes('not authorized') || msg.includes('cannot start a transaction') || msg.includes('authorizer');
    };
    return {
        all(sql, ...params) {
            return sqlStorage.exec(sql, ...params).toArray();
        },
        get(sql, ...params) {
            const rows = sqlStorage.exec(sql, ...params).toArray();
            return rows.length ? rows[0] : null;
        },
        run(sql, ...params) {
            sqlStorage.exec(sql, ...params);
            return { changes: 1 };
        },
        exec(sql) {
            sqlStorage.exec(sql);
        },
        transaction(fn) {
            if (storageCtx && typeof storageCtx.transactionSync === 'function') {
                if (txDepth > 0)
                    return fn();
                txDepth += 1;
                try {
                    return storageCtx.transactionSync(fn);
                }
                finally {
                    txDepth -= 1;
                }
            }
            if (txDepth === 0 && readDepth === 0) {
                try {
                    sqlStorage.exec('BEGIN IMMEDIATE');
                }
                catch (err) {
                    if (isTxBlocked(err))
                        return fn();
                    sqlStorage.exec('BEGIN');
                }
                txDepth = 1;
                try {
                    const out = fn();
                    sqlStorage.exec('COMMIT');
                    return out;
                }
                catch (err) {
                    try {
                        sqlStorage.exec('ROLLBACK');
                    }
                    catch (_err) {
                        logSwallowed('sql-adapters:L127', _err);
                    }
                    throw err;
                }
                finally {
                    txDepth = 0;
                }
            }
            const sp = `do_sp_${++spCounter}`;
            try {
                sqlStorage.exec(`SAVEPOINT ${sp}`);
            }
            catch (err) {
                if (isTxBlocked(err))
                    return fn();
                throw err;
            }
            txDepth += 1;
            try {
                const out = fn();
                sqlStorage.exec(`RELEASE SAVEPOINT ${sp}`);
                return out;
            }
            catch (err) {
                try {
                    sqlStorage.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L146', _err);
                }
                try {
                    sqlStorage.exec(`RELEASE SAVEPOINT ${sp}`);
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L147', _err);
                }
                throw err;
            }
            finally {
                txDepth -= 1;
            }
        },
        readSnapshot(fn) {
            if (txDepth > 0 || readDepth > 0)
                return fn();
            if (storageCtx && typeof storageCtx.transactionSync === 'function') {
                return fn();
            }
            try {
                sqlStorage.exec('BEGIN');
            }
            catch (err) {
                if (isTxBlocked(err))
                    return fn();
                throw err;
            }
            readDepth = 1;
            try {
                const out = fn();
                try {
                    sqlStorage.exec('COMMIT');
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L167', _err);
                }
                return out;
            }
            catch (err) {
                try {
                    sqlStorage.exec('ROLLBACK');
                }
                catch (_err) {
                    logSwallowed('sql-adapters:L170', _err);
                }
                throw err;
            }
            finally {
                readDepth = 0;
            }
        },
    };
}
export function planSchedulerTick({ nowMs = Date.now(), lastDueCheckMs = 0, lastIngestMs = 0, lastConsolidateMs = 0, lastPrewarmMs = 0, lastUserActivityMs = 0, activeRunsCount = 0, dueCheckIntervalMs = 15_000, ingestIntervalMs = 120_000, consolidateIntervalMs = 300_000, consolidateIdleGapMs = 120_000, consolidateMaxDelayMs = 1_800_000, prewarmIntervalMs = 180_000, } = {}) {
    const runDueTimers = nowMs - lastDueCheckMs >= Math.max(5_000, Number(dueCheckIntervalMs) || 15_000);
    const runEventIngestion = nowMs - lastIngestMs >= Math.max(30_000, Number(ingestIntervalMs) || 120_000);
    const sinceConsolidate = nowMs - lastConsolidateMs;
    const consolidateDue = sinceConsolidate >= Math.max(60_000, Number(consolidateIntervalMs) || 300_000);
    const isOffPeakIdle = Number(activeRunsCount || 0) === 0 &&
        (Number(lastUserActivityMs || 0) <= 0 || nowMs - Number(lastUserActivityMs || 0) >= Math.max(15_000, Number(consolidateIdleGapMs) || 120_000));
    const consolidateForceOverdue = lastConsolidateMs > 0 && sinceConsolidate >= Math.max(300_000, Number(consolidateMaxDelayMs) || 1_800_000);
    const runKgConsolidation = consolidateDue && (isOffPeakIdle || consolidateForceOverdue);
    const runIdlePrewarm = nowMs - lastPrewarmMs >= Math.max(30_000, Number(prewarmIntervalMs) || 180_000);
    return {
        runDueTimers,
        runEventIngestion,
        runKgConsolidation,
        isOffPeakIdle,
        runIdlePrewarm,
        nextIntervalMs: Math.min(dueCheckIntervalMs, ingestIntervalMs),
    };
}
export function computeNextWorkflowDeadlineMs({ nowMs = Date.now(), minReminderMs = 0, minRoutineMs = 0, minFollowupMs = 0, lastIngestMs = 0, ingestIntervalMs = 120_000, lastConsolidateMs = 0, consolidateIntervalMs = 300_000, maxSleepMs = 60_000, minSleepMs = 50, } = {}) {
    const safeMaxSleep = Math.max(1000, Number(maxSleepMs) || 60_000);
    const safeMinSleep = Math.max(0, Number(minSleepMs) || 50);
    const ingestStep = Math.max(30_000, Number(ingestIntervalMs) || 120_000);
    const consolidateStep = Math.max(60_000, Number(consolidateIntervalMs) || 300_000);
    const candidates = [];
    if (Number.isFinite(Number(minReminderMs)) && Number(minReminderMs) > 0) {
        candidates.push({ reason: 'reminder', atMs: Number(minReminderMs) });
    }
    if (Number.isFinite(Number(minRoutineMs)) && Number(minRoutineMs) > 0) {
        candidates.push({ reason: 'routine', atMs: Number(minRoutineMs) });
    }
    if (Number.isFinite(Number(minFollowupMs)) && Number(minFollowupMs) > 0) {
        candidates.push({ reason: 'followup', atMs: Number(minFollowupMs) });
    }
    candidates.push({
        reason: 'ingest',
        atMs: lastIngestMs > 0 ? Number(lastIngestMs) + ingestStep : nowMs + ingestStep,
    });
    candidates.push({
        reason: 'consolidate',
        atMs: lastConsolidateMs > 0 ? Number(lastConsolidateMs) + consolidateStep : nowMs + consolidateStep,
    });
    candidates.sort((a, b) => a.atMs - b.atMs);
    const earliest = candidates[0] || { reason: 'idle', atMs: nowMs + safeMaxSleep };
    const rawDelay = earliest.atMs - nowMs;
    const delayMs = rawDelay <= safeMinSleep ? safeMinSleep : Math.min(safeMaxSleep, Math.round(rawDelay));
    return {
        reason: earliest.reason,
        targetAtMs: earliest.atMs,
        delayMs,
        wakeAtMs: nowMs + delayMs,
    };
}
//# sourceMappingURL=sql-adapters.js.map