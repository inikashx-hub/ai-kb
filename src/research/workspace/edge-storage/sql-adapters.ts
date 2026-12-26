import { logSwallowed } from '../../error-log.js';
/**
 * Universal SQLite adapters (Node node:sqlite DatabaseSync & Cloudflare DO ctx.storage.sql)
 * plus workflow scheduler tick & alarm deadline planners.
 */

export interface SqlAdapter {
  all(sql: string, ...params: any[]): any[];
  get(sql: string, ...params: any[]): any;
  run(sql: string, ...params: any[]): { changes: number };
  exec(sql: string): void;
  transaction<T>(fn: () => T): T;
  readSnapshot<T>(fn: () => T): T;
}

export function wrapNodeSqlite(db: any): SqlAdapter {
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
        } catch (err) {
          try { db.exec('ROLLBACK'); } catch (_err) { logSwallowed('sql-adapters:L42', _err); }
          throw err;
        } finally {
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
      } catch (err) {
        try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('sql-adapters:L56', _err); }
        try { db.exec(`RELEASE SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('sql-adapters:L57', _err); }
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    readSnapshot(fn) {
      if (txDepth > 0 || readDepth > 0) return fn();
      db.exec('BEGIN');
      readDepth = 1;
      try {
        const out = fn();
        try { db.exec('COMMIT'); } catch (_err) { logSwallowed('sql-adapters:L69', _err); }
        return out;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch (_err) { logSwallowed('sql-adapters:L72', _err); }
        throw err;
      } finally {
        readDepth = 0;
      }
    },
  };
}

export function wrapDoSqlite(sqlStorage: any, storageCtx: any = null): SqlAdapter {
  let txDepth = 0;
  let readDepth = 0;
  let spCounter = 0;
  const isTxBlocked = (err: any) => {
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
      const cursor = sqlStorage.exec(sql, ...params);
      const rawCount =
        cursor && typeof cursor.rowsWritten === 'number'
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
        if (txDepth > 0) return fn();
        txDepth += 1;
        try {
          return storageCtx.transactionSync(fn);
        } finally {
          txDepth -= 1;
        }
      }
      if (txDepth === 0 && readDepth === 0) {
        try {
          sqlStorage.exec('BEGIN IMMEDIATE');
        } catch (err) {
          if (isTxBlocked(err)) return fn();
          sqlStorage.exec('BEGIN');
        }
        txDepth = 1;
        try {
          const out = fn();
          sqlStorage.exec('COMMIT');
          return out;
        } catch (err) {
          try { sqlStorage.exec('ROLLBACK'); } catch (_err) { logSwallowed('sql-adapters:L127', _err); }
          throw err;
        } finally {
          txDepth = 0;
        }
      }
      const sp = `do_sp_${++spCounter}`;
      try {
        sqlStorage.exec(`SAVEPOINT ${sp}`);
      } catch (err) {
        if (isTxBlocked(err)) return fn();
        throw err;
      }
      txDepth += 1;
      try {
        const out = fn();
        sqlStorage.exec(`RELEASE SAVEPOINT ${sp}`);
        return out;
      } catch (err) {
        try { sqlStorage.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('sql-adapters:L146', _err); }
        try { sqlStorage.exec(`RELEASE SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('sql-adapters:L147', _err); }
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    readSnapshot(fn) {
      if (txDepth > 0 || readDepth > 0) return fn();
      if (storageCtx && typeof storageCtx.transactionSync === 'function') {
        return fn();
      }
      try {
        sqlStorage.exec('BEGIN');
      } catch (err) {
        if (isTxBlocked(err)) return fn();
        throw err;
      }
      readDepth = 1;
      try {
        const out = fn();
        try { sqlStorage.exec('COMMIT'); } catch (_err) { logSwallowed('sql-adapters:L167', _err); }
        return out;
      } catch (err) {
        try { sqlStorage.exec('ROLLBACK'); } catch (_err) { logSwallowed('sql-adapters:L170', _err); }
        throw err;
      } finally {
        readDepth = 0;
      }
    },
  };
}

export function planSchedulerTick({
  nowMs = Date.now(),
  lastDueCheckMs = 0,
  lastIngestMs = 0,
  lastConsolidateMs = 0,
  lastPrewarmMs = 0,
  lastUserActivityMs = 0,
  activeRunsCount = 0,
  dueCheckIntervalMs = 15_000,
  ingestIntervalMs = 120_000,
  consolidateIntervalMs = 300_000,
  consolidateIdleGapMs = 120_000,
  consolidateMaxDelayMs = 1_800_000,
  prewarmIntervalMs = 180_000,
} = {}) {
  const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const safeLastDue = Number.isFinite(Number(lastDueCheckMs)) ? Number(lastDueCheckMs) : 0;
  const safeLastIngest = Number.isFinite(Number(lastIngestMs)) ? Number(lastIngestMs) : 0;
  const safeLastConsolidate = Number.isFinite(Number(lastConsolidateMs)) ? Number(lastConsolidateMs) : 0;
  const safeLastPrewarm = Number.isFinite(Number(lastPrewarmMs)) ? Number(lastPrewarmMs) : 0;
  const safeLastActivity = Number.isFinite(Number(lastUserActivityMs)) ? Number(lastUserActivityMs) : 0;
  const safeActiveRuns = Number.isFinite(Number(activeRunsCount)) ? Number(activeRunsCount) : 0;
  const safeDueInterval = Math.max(5_000, Number(dueCheckIntervalMs) || 15_000);
  const safeIngestInterval = Math.max(30_000, Number(ingestIntervalMs) || 120_000);

  const runDueTimers = safeNow - safeLastDue >= safeDueInterval;
  const runEventIngestion = safeNow - safeLastIngest >= safeIngestInterval;
  const sinceConsolidate = safeNow - safeLastConsolidate;
  const consolidateDue = sinceConsolidate >= Math.max(60_000, Number(consolidateIntervalMs) || 300_000);
  const isOffPeakIdle =
    safeActiveRuns === 0 &&
    (safeLastActivity <= 0 || safeNow - safeLastActivity >= Math.max(15_000, Number(consolidateIdleGapMs) || 120_000));
  const consolidateForceOverdue =
    safeLastConsolidate > 0 && sinceConsolidate >= Math.max(300_000, Number(consolidateMaxDelayMs) || 1_800_000);
  const runKgConsolidation = consolidateDue && (isOffPeakIdle || consolidateForceOverdue);
  const runIdlePrewarm = safeNow - safeLastPrewarm >= Math.max(30_000, Number(prewarmIntervalMs) || 180_000);
  return {
    runDueTimers,
    runEventIngestion,
    runKgConsolidation,
    isOffPeakIdle,
    runIdlePrewarm,
    nextIntervalMs: Math.min(safeDueInterval, safeIngestInterval),
  };
}

export function computeNextWorkflowDeadlineMs({
  nowMs = Date.now(),
  minReminderMs = 0,
  minRoutineMs = 0,
  minFollowupMs = 0,
  lastIngestMs = 0,
  ingestIntervalMs = 120_000,
  lastConsolidateMs = 0,
  consolidateIntervalMs = 300_000,
  maxSleepMs = 60_000,
  minSleepMs = 50,
} = {}) {
  const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const safeLastIngest = Number.isFinite(Number(lastIngestMs)) ? Number(lastIngestMs) : 0;
  const safeLastConsolidate = Number.isFinite(Number(lastConsolidateMs)) ? Number(lastConsolidateMs) : 0;
  const safeMaxSleep = Math.max(1000, Number(maxSleepMs) || 60_000);
  const rawMinSleep = Number(minSleepMs);
  const safeMinSleep = Number.isFinite(rawMinSleep) ? Math.max(0, rawMinSleep) : 50;
  const ingestStep = Math.max(30_000, Number(ingestIntervalMs) || 120_000);
  const consolidateStep = Math.max(60_000, Number(consolidateIntervalMs) || 300_000);

  const candidates: Array<{ reason: string; atMs: number }> = [];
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
    atMs: safeLastIngest > 0 ? safeLastIngest + ingestStep : safeNow + ingestStep,
  });
  candidates.push({
    reason: 'consolidate',
    atMs: safeLastConsolidate > 0 ? safeLastConsolidate + consolidateStep : safeNow + consolidateStep,
  });

  candidates.sort((a, b) => a.atMs - b.atMs);
  const earliest = candidates[0] || { reason: 'idle', atMs: safeNow + safeMaxSleep };
  const rawDelay = earliest.atMs - safeNow;
  const delayMs = rawDelay <= safeMinSleep ? safeMinSleep : Math.min(safeMaxSleep, Math.round(rawDelay));
  return {
    reason: earliest.reason,
    targetAtMs: earliest.atMs,
    delayMs,
    wakeAtMs: safeNow + delayMs,
  };
}
