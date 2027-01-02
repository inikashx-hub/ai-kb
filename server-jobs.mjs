import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { makeThreadUid, normalizeToolCallRecord } from "./web/lib/project-core.mjs";
import { appendTraceStep } from "./web/lib/web-runner-core.mjs";
import { sanitizeCheckpointTokens } from "./web/lib/agent-runtime-core.mjs";
import { hydrateCheckpointLoopContents } from "./web/lib/agent-loop-core.mjs";
import { convertQuestionPlaceholdersToDollar } from "./server-postgres.mjs";
import { logSwallowed } from './lib/error-log.mjs';

const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_JOB_TEXT_CHARS = 240_000;
const MAX_JOB_SOURCES = 28;
export const MAX_JOB_TOOLS = 96;
export const MAX_JOB_TRACE_STEPS = 128;
const CHUNK_PERSIST_INTERVAL_MS = 450;
const ALLOWED_JOB_KINDS = new Set(["chat", "synthesize", "code_exec_bg", "async_mcp"]);
const normalizeJobKind = kind => (ALLOWED_JOB_KINDS.has(String(kind || "")) ? String(kind) : "chat");

export function isValidBackgroundJobId(jobId) {
  return VALID_JOB_ID_RE.test(String(jobId || "").trim());
}

export function normalizeBackgroundJobId(jobId) {
  const s = String(jobId || "").trim();
  return VALID_JOB_ID_RE.test(s) ? s : "";
}

function serializePublicJob(job) {
  if (!job) return null;
  return {
    jobId: job.jobId,
    workspaceId: job.workspaceId || "default",
    actorUserId: job.actorUserId || "",
    kind: job.kind,
    status: job.status,
    text: job.text,
    modelUsed: job.modelUsed,
    effectiveThinkingLevel: job.effectiveThinkingLevel,
    fallbackFrom: job.fallbackFrom,
    requestedThinkingLevel: job.requestedThinkingLevel,
    toolCalls: job.toolCalls.map(t => ({ ...t })),
    traceSteps: (job.traceSteps || []).map(s => ({ ...s })),
    addedSources: job.addedSources.map(s => ({ ...s })),
    pendingToolAction: job.pendingToolAction ? { ...job.pendingToolAction } : null,
    interactionId: String(job.checkpoint?.interactionId || ""),
    checkpoint: job.checkpoint ? {
      round: Number(job.checkpoint.round || 0),
      maxRounds: Number(job.checkpoint.maxRounds || 48),
      model: String(job.checkpoint.model || ""),
      interactionId: String(job.checkpoint.interactionId || ""),
      mode: String(job.checkpoint.mode || ""),
      taintedReasons: Array.isArray(job.checkpoint.taintedReasons) ? [...job.checkpoint.taintedReasons] : [],
      ropeRootHash: String(job.checkpoint.ropeRootHash || ""),
      hashropeStats: job.checkpoint.hashropeStats ? { ...job.checkpoint.hashropeStats } : null,
      checkpointedAt: String(job.checkpoint.checkpointedAt || ""),
    } : null,
    memoryTainted: Boolean(job.memoryTainted),
    taintReason: String(job.taintReason || ""),
    retryCount: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.retryCount) || 0)),
    maxRetries: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.maxRetries) || 0)),
    nextRetryAtMs: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.nextRetryAtMs) || 0)),
    nextRetryAt: String(job.checkpoint?.cooldown?.nextRetryAt || ""),
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "object") return raw;
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createBackgroundJobStore({
  maxJobs = null,
  ttlMs = 30 * 60 * 1000,
  nowFn = () => Date.now(),
  db = null,
  dbPath = "",
  pgPool = null,
  tenantDb = null,
  coordinator = null,
} = {}) {
  const isPg = Boolean(
    (pgPool && typeof pgPool.query === "function") ||
    (tenantDb && tenantDb.mode === "postgres")
  );
  const cap = maxJobs !== null && maxJobs !== undefined
    ? Math.max(2, Math.min(2000, Number(maxJobs) || 32))
    : (isPg ? 256 : 32);
  const ttl = Math.max(1000, Number(ttlMs) || 30 * 60 * 1000);
  const jobs = new Map();
  const lastChunkPersistAt = new Map();

  let sqliteDb = db || null;
  if (!sqliteDb && dbPath) {
    if (dbPath !== ":memory:") {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
    sqliteDb = new DatabaseSync(dbPath);
  }

  let stmtUpsert = null;
  let stmtDelete = null;
  if (sqliteDb) {
    sqliteDb.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS background_jobs (
        job_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        text TEXT NOT NULL,
        model_used TEXT NOT NULL,
        effective_thinking_level TEXT NOT NULL,
        fallback_from TEXT NOT NULL,
        requested_thinking_level TEXT NOT NULL,
        tool_calls_json TEXT NOT NULL,
        trace_steps_json TEXT NOT NULL,
        added_sources_json TEXT NOT NULL,
        pending_tool_json TEXT NOT NULL DEFAULT '',
        paused_state_json TEXT NOT NULL DEFAULT '',
        checkpoint_json TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        actor_user_id TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS pg_sync_outbox (
        outbox_id INTEGER PRIMARY KEY AUTOINCREMENT,
        op_type TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        created_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_pg_sync_outbox_entity ON pg_sync_outbox (entity_key, outbox_id);
    `);

    const cols = sqliteDb.prepare("PRAGMA table_info(background_jobs)").all();
    if (!cols.some(c => c.name === "checkpoint_json")) {
      sqliteDb.exec("ALTER TABLE background_jobs ADD COLUMN checkpoint_json TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.some(c => c.name === "workspace_id")) {
      sqliteDb.exec("ALTER TABLE background_jobs ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'default'");
    }
    if (!cols.some(c => c.name === "actor_user_id")) {
      sqliteDb.exec("ALTER TABLE background_jobs ADD COLUMN actor_user_id TEXT NOT NULL DEFAULT ''");
    }

    stmtUpsert = sqliteDb.prepare(`
      INSERT INTO background_jobs (
        job_id, kind, status, text, model_used, effective_thinking_level, fallback_from,
        requested_thinking_level, tool_calls_json, trace_steps_json, added_sources_json,
        pending_tool_json, paused_state_json, checkpoint_json, error, created_at, updated_at, updated_at_ms,
        workspace_id, actor_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(job_id) DO UPDATE SET
        kind = excluded.kind,
        status = excluded.status,
        text = excluded.text,
        model_used = excluded.model_used,
        effective_thinking_level = excluded.effective_thinking_level,
        fallback_from = excluded.fallback_from,
        requested_thinking_level = excluded.requested_thinking_level,
        tool_calls_json = excluded.tool_calls_json,
        trace_steps_json = excluded.trace_steps_json,
        added_sources_json = excluded.added_sources_json,
        pending_tool_json = excluded.pending_tool_json,
        paused_state_json = excluded.paused_state_json,
        checkpoint_json = excluded.checkpoint_json,
        error = excluded.error,
        updated_at = excluded.updated_at,
        updated_at_ms = excluded.updated_at_ms,
        workspace_id = excluded.workspace_id,
        actor_user_id = excluded.actor_user_id
    `);
    stmtDelete = sqliteDb.prepare("DELETE FROM background_jobs WHERE job_id = ?");
  }

  const pgQuery = async (sqlText, params = []) => {
    if (!isPg) return [];
    if (tenantDb && tenantDb.mode === "postgres") {
      return tenantDb.query(sqlText, params);
    }
    const res = await pgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return res.rows || [];
  };

  const pgExec = async (sqlText, params = []) => {
    if (!isPg) return { changes: 0 };
    if (tenantDb && tenantDb.mode === "postgres") {
      return tenantDb.exec(sqlText, params);
    }
    const res = await pgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return { changes: Number(res.rowCount || 0) };
  };

  let sqliteTxDepth = 0;
  let sqliteSpCounter = 0;
  let afterCommitCallbacks = [];

  const onAfterCommit = cb => {
    if (typeof cb !== "function") return;
    if (sqliteTxDepth > 0) {
      afterCommitCallbacks.push(cb);
    } else {
      cb();
    }
  };

  const runSqliteTx = fn => {
    if (!sqliteDb) return fn();
    if (sqliteTxDepth === 0) {
      sqliteDb.exec("BEGIN IMMEDIATE");
      sqliteTxDepth = 1;
      try {
        const res = fn();
        sqliteDb.exec("COMMIT");
        const cbs = afterCommitCallbacks;
        afterCommitCallbacks = [];
        sqliteTxDepth = 0;
        for (const cb of cbs) {
          try { cb(); } catch (_err) { logSwallowed('server-jobs:L226', _err); }
        }
        return res;
      } catch (err) {
        afterCommitCallbacks = [];
        try { sqliteDb.exec("ROLLBACK"); } catch (_err) { logSwallowed('server-jobs:L231', _err); }
        sqliteTxDepth = 0;
        throw err;
      }
    }
    const sp = `jobs_sp_${++sqliteSpCounter}`;
    const savedLen = afterCommitCallbacks.length;
    sqliteDb.exec(`SAVEPOINT ${sp}`);
    sqliteTxDepth += 1;
    try {
      const res = fn();
      sqliteDb.exec(`RELEASE SAVEPOINT ${sp}`);
      sqliteTxDepth -= 1;
      return res;
    } catch (err) {
      afterCommitCallbacks.length = savedLen;
      try { sqliteDb.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('server-jobs:L247', _err); }
      try { sqliteDb.exec(`RELEASE SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('server-jobs:L248', _err); }
      sqliteTxDepth -= 1;
      throw err;
    }
  };

  const enqueueSyncOutbox = (opType, entityKey, payloadObj, { coalesceAllForEntity = false } = {}) => {
    if (!sqliteDb) return;
    const cleanOp = String(opType || "job_sql").slice(0, 64);
    const cleanKey = String(entityKey || "__global__").slice(0, 128);
    if (coalesceAllForEntity) {
      sqliteDb.prepare("DELETE FROM pg_sync_outbox WHERE entity_key = ?").run(cleanKey);
    }
    sqliteDb
      .prepare(
        `INSERT INTO pg_sync_outbox (op_type, entity_key, payload_json, attempts, last_error, created_at_ms)
         VALUES (?, ?, ?, 0, '', ?)`
      )
      .run(cleanOp, cleanKey, JSON.stringify(payloadObj || {}), nowFn());
  };

  let outboxDrainInFlight = null;
  let outboxDrainRequested = false;
  let outboxRetryFailedRequested = false;
  let storeClosed = false;

  const drainPgOutbox = async ({ retryFailed = true, batchLimit = 64 } = {}) => {
    if (storeClosed || !isPg || !sqliteDb) {
      return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
    }
    if (outboxDrainInFlight) {
      outboxDrainRequested = true;
      if (retryFailed) outboxRetryFailedRequested = true;
      return outboxDrainInFlight;
    }

    let effectiveRetryFailed = Boolean(retryFailed);
    let drainPromise = null;
    drainPromise = (async () => {
      try {
        await Promise.resolve();
        if (storeClosed) return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
        let flushed = 0;
        let failed = 0;
        let lastError = "";
        do {
          outboxDrainRequested = false;
          if (outboxRetryFailedRequested) {
            effectiveRetryFailed = true;
            outboxRetryFailedRequested = false;
          }
          while (!storeClosed) {
            const rows = sqliteDb
              .prepare("SELECT outbox_id, op_type, entity_key, payload_json, attempts FROM pg_sync_outbox ORDER BY outbox_id ASC LIMIT ?")
              .all(batchLimit);
            if (!rows.length) break;
            let hitError = false;
            for (const row of rows) {
              if (!effectiveRetryFailed && Number(row.attempts || 0) > 0) {
                hitError = true;
                break;
              }
              const payload = safeJsonParse(row.payload_json, {});
              try {
                if (payload?.sql) {
                  await pgExec(payload.sql, Array.isArray(payload.params) ? payload.params : []);
                }
                sqliteDb.prepare("DELETE FROM pg_sync_outbox WHERE outbox_id = ?").run(row.outbox_id);
                flushed += 1;
              } catch (err) {
                failed += 1;
                lastError = String(err?.message || err || "PG outbox sync failed").slice(0, 500);
                try {
                  sqliteDb
                    .prepare("UPDATE pg_sync_outbox SET attempts = attempts + 1, last_error = ? WHERE outbox_id = ?")
                    .run(lastError, row.outbox_id);
                } catch (_err) { logSwallowed('server-jobs:L324', _err); }
                hitError = true;
                break;
              }
            }
            if (hitError) break;
          }
        } while (!storeClosed && (outboxDrainRequested || outboxRetryFailedRequested));
        if (storeClosed) return { flushed, failed, pendingCount: 0, lastError };
        const pendingCount = Number(sqliteDb.prepare("SELECT COUNT(*) AS c FROM pg_sync_outbox").get()?.c || 0);
        return { flushed, failed, pendingCount, lastError };
      } finally {
        if (outboxDrainInFlight === drainPromise) {
          outboxDrainInFlight = null;
        }
      }
    })();

    outboxDrainInFlight = drainPromise;
    return drainPromise;
  };

  const memoryWriteQueues = new Map();
  const enqueueMemoryPgWrite = (jobId, fn) => {
    if (!isPg) return Promise.resolve();
    const k = String(jobId || "__global__");
    const prev = memoryWriteQueues.get(k) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.catch(() => {});
    memoryWriteQueues.set(k, tracked);
    tracked.finally(() => {
      if (memoryWriteQueues.get(k) === tracked) memoryWriteQueues.delete(k);
    });
    return next;
  };

  const scheduleOutboxDrain = () => {
    if (!isPg || !sqliteDb) return;
    if (outboxDrainInFlight) {
      outboxDrainRequested = true;
      return;
    }
    void drainPgOutbox({ retryFailed: false }).catch(() => {});
  };

  const flushPendingWrites = async () => {
    if (!isPg) return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
    if (sqliteDb) {
      return drainPgOutbox({ retryFailed: true });
    }
    while (memoryWriteQueues.size > 0) {
      await Promise.allSettled(Array.from(memoryWriteQueues.values()));
    }
    return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
  };

  const getOutboxStats = () => {
    if (!sqliteDb) return { pendingCount: 0, failedCount: 0, totalAttempts: 0, oldestCreatedAtMs: null };
    const row = sqliteDb
      .prepare(
        `SELECT
           COUNT(*) AS pending_count,
           SUM(CASE WHEN attempts > 0 THEN 1 ELSE 0 END) AS failed_count,
           COALESCE(SUM(attempts), 0) AS total_attempts,
           MIN(created_at_ms) AS oldest_created_at_ms
         FROM pg_sync_outbox`
      )
      .get();
    return {
      pendingCount: Number(row?.pending_count || 0),
      failedCount: Number(row?.failed_count || 0),
      totalAttempts: Number(row?.total_attempts || 0),
      oldestCreatedAtMs: row?.oldest_created_at_ms ? Number(row.oldest_created_at_ms) : null,
    };
  };

  const hasPendingOutboxForEntity = entityKey => {
    if (!sqliteDb || !entityKey) return false;
    try {
      return Boolean(sqliteDb.prepare("SELECT 1 FROM pg_sync_outbox WHERE entity_key = ? LIMIT 1").get(String(entityKey)));
    } catch (_err) { logSwallowed('server-jobs:L404', _err); return false; }
  };

  const getPendingOutboxEntitySet = () => {
    if (!sqliteDb) return new Set();
    try {
      const rows = sqliteDb.prepare("SELECT DISTINCT entity_key FROM pg_sync_outbox").all();
      return new Set(rows.map(r => String(r.entity_key || "")));
    } catch {
      return new Set();
    }
  };

  const ensureOutboxDrainedForAsync = async ({ retryFailed = false } = {}) => {
    if (storeClosed || !isPg) {
      return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
    }
    if (sqliteDb) {
      if (outboxDrainInFlight || sqliteDb.prepare("SELECT 1 FROM pg_sync_outbox LIMIT 1").get()) {
        return drainPgOutbox({ retryFailed }).catch(() => ({ flushed: 0, failed: 1, pendingCount: 1, lastError: "" }));
      }
      return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
    }
    while (memoryWriteQueues.size > 0) {
      await Promise.allSettled(Array.from(memoryWriteQueues.values()));
    }
    return { flushed: 0, failed: 0, pendingCount: 0, lastError: "" };
  };

  const jobToTuple = job => {
    const safePending = job.pendingToolAction ? sanitizeCheckpointTokens(job.pendingToolAction) : null;
    const safePaused = job.pausedLoopState ? sanitizeCheckpointTokens(job.pausedLoopState) : null;
    const safeCp = job.checkpoint ? sanitizeCheckpointTokens(job.checkpoint) : null;
    return [
      job.jobId,
      job.kind,
      job.status,
      job.text,
      job.modelUsed,
      job.effectiveThinkingLevel,
      job.fallbackFrom,
      job.requestedThinkingLevel,
      JSON.stringify(job.toolCalls || []),
      JSON.stringify(job.traceSteps || []),
      JSON.stringify(job.addedSources || []),
      safePending ? JSON.stringify(safePending) : "",
      safePaused ? JSON.stringify(safePaused) : "",
      safeCp ? JSON.stringify(safeCp) : "",
      job.error || "",
      job.createdAt,
      job.updatedAt,
      Number(job.updatedAtMs) || nowFn(),
      String(job.workspaceId || "default").slice(0, 48),
      String(job.actorUserId || "").slice(0, 80),
    ];
  };

  const PG_UPSERT_SQL = `
    INSERT INTO background_jobs (
      job_id, kind, status, text, model_used, effective_thinking_level, fallback_from,
      requested_thinking_level, tool_calls_json, trace_steps_json, added_sources_json,
      pending_tool_json, paused_state_json, checkpoint_json, error, created_at, updated_at, updated_at_ms,
      workspace_id, actor_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(job_id) DO UPDATE SET
      kind = excluded.kind,
      status = excluded.status,
      text = excluded.text,
      model_used = excluded.model_used,
      effective_thinking_level = excluded.effective_thinking_level,
      fallback_from = excluded.fallback_from,
      requested_thinking_level = excluded.requested_thinking_level,
      tool_calls_json = excluded.tool_calls_json,
      trace_steps_json = excluded.trace_steps_json,
      added_sources_json = excluded.added_sources_json,
      pending_tool_json = excluded.pending_tool_json,
      paused_state_json = excluded.paused_state_json,
      checkpoint_json = excluded.checkpoint_json,
      error = excluded.error,
      updated_at = excluded.updated_at,
      updated_at_ms = excluded.updated_at_ms,
      workspace_id = excluded.workspace_id,
      actor_user_id = excluded.actor_user_id
  `;

  const persistJob = job => {
    if (!job) return;
    const tuple = jobToTuple(job);
    if (sqliteDb && stmtUpsert) {
      try {
        runSqliteTx(() => {
          stmtUpsert.run(...tuple);
          if (isPg) {
            enqueueSyncOutbox(
              "job_upsert",
              job.jobId,
              { sql: PG_UPSERT_SQL, params: tuple },
              { coalesceAllForEntity: true }
            );
          }
        });
        onAfterCommit(() => scheduleOutboxDrain());
      } catch (_err) { logSwallowed('server-jobs:L508', _err); }
    } else if (isPg) {
      void enqueueMemoryPgWrite(job.jobId, () => pgExec(PG_UPSERT_SQL, tuple)).catch(() => {});
    }
  };

  const persistJobAsync = async job => {
    if (!job) return;
    const tuple = jobToTuple(job);
    if (stmtUpsert) {
      try {
        stmtUpsert.run(...tuple);
      } catch (_err) { logSwallowed('server-jobs:L520', _err); }
    }
    if (isPg) {
      await pgExec(PG_UPSERT_SQL, tuple);
    }
  };

  const deleteJobFromDb = jobId => {
    if (!jobId) return;
    if (sqliteDb && stmtDelete) {
      try {
        runSqliteTx(() => {
          stmtDelete.run(jobId);
          if (isPg) {
            enqueueSyncOutbox(
              "job_delete",
              jobId,
              { sql: "DELETE FROM background_jobs WHERE job_id = ?", params: [jobId] },
              { coalesceAllForEntity: true }
            );
          }
        });
        onAfterCommit(() => scheduleOutboxDrain());
      } catch (_err) { logSwallowed('server-jobs:L543', _err); }
    } else if (isPg) {
      void enqueueMemoryPgWrite(jobId, () => pgExec("DELETE FROM background_jobs WHERE job_id = ?", [jobId])).catch(() => {});
    }
  };

  const hydrateRowToJob = (r, { recoverInterrupted = true, existingAbortController = null } = {}) => {
    const now = nowFn();
    const jobId = normalizeBackgroundJobId(r.job_id);
    if (!jobId) return null;
    let status = String(r.status || "error");
    let error = String(r.error || "");
    let updatedAt = String(r.updated_at || new Date(now).toISOString());
    let updatedAtMs = Number(r.updated_at_ms) || now;
    let pendingToolAction = safeJsonParse(r.pending_tool_json, null);
    let pausedLoopState = safeJsonParse(r.paused_state_json, null);
    const checkpoint = safeJsonParse(r.checkpoint_json, null);
    let toolCalls = safeJsonParse(r.tool_calls_json, []);
    const traceSteps = safeJsonParse(r.trace_steps_json, []);
    const addedSources = safeJsonParse(r.added_sources_json, []);
    if (!Array.isArray(toolCalls)) toolCalls = [];

    if (recoverInterrupted && status === "running") {
      if (
        checkpoint &&
        typeof checkpoint === "object" &&
        (Array.isArray(checkpoint.loopContents) || Boolean(checkpoint.ropeRootHash) || Boolean(checkpoint.interactionId))
      ) {
        const hasLoopPayload = Array.isArray(checkpoint.loopContents) || Boolean(checkpoint.ropeRootHash);
        const hydratedCp = hasLoopPayload ? hydrateCheckpointLoopContents(checkpoint) : null;
        status = "paused_resumable";
        updatedAtMs = now;
        updatedAt = new Date(now).toISOString();
        pausedLoopState = {
          ...checkpoint,
          ...(hydratedCp
            ? {
                loopContents: hydratedCp.loopContents,
                ropeRootHash: hydratedCp.ropeRootHash || checkpoint.ropeRootHash || "",
                hashropeStats: hydratedCp.hashropeStats || checkpoint.hashropeStats || null,
              }
            : {}),
        };
        toolCalls = toolCalls.map(t => (t.status === "running" ? { ...t, status: "done" } : t));
      } else {
        status = "error";
        error = error || "Interrupted by server restart before completion.";
        updatedAtMs = now;
        updatedAt = new Date(now).toISOString();
        pendingToolAction = null;
        pausedLoopState = null;
        toolCalls = toolCalls.map(t =>
          t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "error" } : t
        );
      }
    }

    const isActive =
      status === "running" ||
      status === "queued" ||
      status === "waiting_approval" ||
      status === "paused_resumable" ||
      status === "paused_browser_takeover";
    if (!isActive && now - updatedAtMs > ttl) {
      return { expired: true, jobId };
    }

    return {
      expired: false,
      recovered: recoverInterrupted && r.status === "running" && (status === "error" || status === "paused_resumable"),
      job: {
        jobId,
        workspaceId: String(r.workspace_id || "default"),
        actorUserId: String(r.actor_user_id || ""),
        kind: normalizeJobKind(r.kind),
        status,
        text: String(r.text || ""),
        modelUsed: String(r.model_used || ""),
        effectiveThinkingLevel: String(r.effective_thinking_level || "HIGH"),
        fallbackFrom: String(r.fallback_from || ""),
        requestedThinkingLevel: String(r.requested_thinking_level || "HIGH"),
        toolCalls,
        traceSteps: Array.isArray(traceSteps) ? traceSteps : [],
        addedSources: Array.isArray(addedSources) ? addedSources : [],
        pendingToolAction,
        pausedLoopState,
        checkpoint: checkpoint && typeof checkpoint === "object" ? checkpoint : null,
        memoryTainted: Boolean(checkpoint?.taintedReasons?.length),
        taintReason: Array.isArray(checkpoint?.taintedReasons) ? checkpoint.taintedReasons.join("; ").slice(0, 180) : "",
        error,
        createdAt: String(r.created_at || updatedAt),
        updatedAt,
        updatedAtMs,
        abortController: existingAbortController || new AbortController(),
      },
    };
  };

  const hydrateFromDb = () => {
    if (!sqliteDb) return;
    try {
      const rows = sqliteDb
        .prepare("SELECT * FROM background_jobs ORDER BY updated_at_ms DESC LIMIT ?")
        .all(cap);
      for (const r of rows) {
        const res = hydrateRowToJob(r, { recoverInterrupted: true });
        if (!res) continue;
        if (res.expired) {
          deleteJobFromDb(res.jobId);
          continue;
        }
        jobs.set(res.job.jobId, res.job);
        if (res.recovered) {
          persistJob(res.job);
        }
      }
    } catch (_err) { logSwallowed('server-jobs:L650', _err); }
  };

  hydrateFromDb();

  let unsubControl = null;
  let controlSubPromise = null;
  if (coordinator && (coordinator.isDistributed || coordinator.isRemoteEnabled?.()) && typeof coordinator.subscribe === "function") {
    controlSubPromise = Promise.resolve(
      coordinator.subscribe("jobs:control", msg => {
        if (!msg || typeof msg !== "object") return;
        if (msg.originReplicaId && coordinator.replicaId && msg.originReplicaId === coordinator.replicaId) return;
        if (msg.action === "cancel") {
          const id = normalizeBackgroundJobId(msg.jobId);
          const job = id ? jobs.get(id) : null;
          if (job && isActiveStatus(job.status)) {
            job.status = "cancelled";
            job.pendingToolAction = null;
            job.pausedLoopState = null;
            job.toolCalls = job.toolCalls.map(t =>
              t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "error" } : t
            );
            try { job.abortController?.abort(new Error("Cancelled by user")); } catch (_err) { logSwallowed('server-jobs:L672', _err); }
          }
        }
      })
    )
      .then(fn => { unsubControl = fn; })
      .catch(() => {});
  }

  const init = async () => {
    if (controlSubPromise) {
      await controlSubPromise.catch(() => {});
    }
    if (!isPg) return;
    try {
      await drainPgOutbox({ retryFailed: true });
      const rows = await pgQuery("SELECT * FROM background_jobs ORDER BY updated_at_ms DESC LIMIT ?", [cap]);
      for (const r of rows) {
        if (sqliteDb) {
          const hasPending = sqliteDb
            .prepare("SELECT 1 FROM pg_sync_outbox WHERE entity_key = ? LIMIT 1")
            .get(r.job_id);
          if (hasPending) continue;
        }
        const res = hydrateRowToJob(r, { recoverInterrupted: true });
        if (!res) continue;
        if (res.expired) {
          await pgExec("DELETE FROM background_jobs WHERE job_id = ?", [res.jobId]).catch(() => {});
          continue;
        }
        jobs.set(res.job.jobId, res.job);
        if (stmtUpsert) {
          try { stmtUpsert.run(...jobToTuple(res.job)); } catch (_err) { logSwallowed('server-jobs:L704', _err); }
        }
        if (res.recovered) {
          await persistJobAsync(res.job).catch(() => {});
        }
      }
    } catch (_err) { logSwallowed('server-jobs:L710', _err); }
  };

  const isActiveStatus = status =>
    status === "running" || status === "queued" || status === "waiting_approval" || status === "paused_resumable" || status === "paused_browser_takeover";

  const pruneExpired = () => {
    const now = nowFn();
    for (const [id, job] of jobs.entries()) {
      if (!isActiveStatus(job.status) && now - job.updatedAtMs > ttl) {
        jobs.delete(id);
        lastChunkPersistAt.delete(id);
        deleteJobFromDb(id);
      }
    }
  };

  const evictIfAtCapacity = () => {
    pruneExpired();
    if (jobs.size < cap) return;
    let candidateKey = "";
    let candidateTs = Infinity;
    for (const [id, job] of jobs.entries()) {
      if (!isActiveStatus(job.status) && job.updatedAtMs < candidateTs) {
        candidateTs = job.updatedAtMs;
        candidateKey = id;
      }
    }
    if (candidateKey) {
      jobs.delete(candidateKey);
      lastChunkPersistAt.delete(candidateKey);
      deleteJobFromDb(candidateKey);
    }
  };

  const createJob = ({
    jobId = "",
    workspaceId = "default",
    actorUserId = "",
    kind = "chat",
    requestedThinkingLevel = "HIGH",
    primaryModel = "",
    status = "running",
    abortController = null,
  } = {}) => {
    evictIfAtCapacity();
    let finalId = normalizeBackgroundJobId(jobId);
    if (!finalId || jobs.has(finalId)) {
      finalId = makeThreadUid("job");
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const initialStatus = status === "queued" ? "queued" : "running";
    const job = {
      jobId: finalId,
      workspaceId: String(workspaceId || "default").slice(0, 48),
      actorUserId: String(actorUserId || "").slice(0, 80),
      kind: normalizeJobKind(kind),
      status: initialStatus,
      text: "",
      modelUsed: String(primaryModel || "").slice(0, 80),
      effectiveThinkingLevel: String(requestedThinkingLevel || "HIGH").slice(0, 24),
      fallbackFrom: "",
      requestedThinkingLevel: String(requestedThinkingLevel || "HIGH").slice(0, 24),
      toolCalls: [],
      traceSteps: [],
      addedSources: [],
      pendingToolAction: null,
      pausedLoopState: null,
      checkpoint: null,
      memoryTainted: false,
      taintReason: "",
      error: "",
      createdAt: iso,
      updatedAt: iso,
      updatedAtMs: nowMs,
      abortController: abortController || new AbortController(),
    };
    jobs.set(finalId, job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const touch = job => {
    const nowMs = nowFn();
    job.updatedAtMs = nowMs;
    job.updatedAt = new Date(nowMs).toISOString();
  };

  const getJob = jobId => {
    pruneExpired();
    const id = normalizeBackgroundJobId(jobId);
    if (!id) return null;
    const job = jobs.get(id);
    return serializePublicJob(job);
  };

  const getJobAsync = async jobId => {
    pruneExpired();
    const id = normalizeBackgroundJobId(jobId);
    if (!id) return null;
    if (!isPg) return getJob(id);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) {
      const local = getJob(id);
      if (local) return local;
    }
    const rows = await pgQuery("SELECT * FROM background_jobs WHERE job_id = ?", [id]);
    const r = rows?.[0];
    if (!r) return getJob(id);
    if (hasPendingOutboxForEntity(id)) {
      const local = getJob(id);
      if (local) return local;
    }
    const existing = jobs.get(id);
    const res = hydrateRowToJob(r, {
      recoverInterrupted: false,
      existingAbortController: existing?.abortController || null,
    });
    if (!res || res.expired) return null;
    jobs.set(id, res.job);
    return serializePublicJob(res.job);
  };

  const formatJobSummary = job => ({
    jobId: job.jobId,
    workspaceId: job.workspaceId || "default",
    actorUserId: job.actorUserId || "",
    kind: job.kind,
    status: job.status,
    modelUsed: job.modelUsed,
    effectiveThinkingLevel: job.effectiveThinkingLevel,
    textLength: job.text.length,
    toolCount: job.toolCalls.length,
    traceCount: (job.traceSteps || []).length,
    traceSteps: (job.traceSteps || []).slice(-10).map(s => ({ ...s })),
    interactionId: String(job.checkpoint?.interactionId || ""),
    pendingToolAction: job.pendingToolAction ? { ...job.pendingToolAction } : null,
    retryCount: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.retryCount) || 0)),
    maxRetries: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.maxRetries) || 0)),
    nextRetryAtMs: Math.max(0, Math.floor(Number(job.checkpoint?.cooldown?.nextRetryAtMs) || 0)),
    nextRetryAt: String(job.checkpoint?.cooldown?.nextRetryAt || ""),
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  });

  const listJobs = (ids = [], { workspaceId = "" } = {}) => {
    pruneExpired();
    const idFilter = Array.isArray(ids) && ids.length
      ? new Set(ids.map(normalizeBackgroundJobId).filter(Boolean))
      : null;
    const cleanWs = String(workspaceId || "").trim();
    const out = [];
    for (const job of jobs.values()) {
      if (idFilter && !idFilter.has(job.jobId)) continue;
      if (cleanWs && String(job.workspaceId || "default") !== cleanWs) continue;
      out.push(formatJobSummary(job));
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return out;
  };

  const listJobsAsync = async (ids = [], { workspaceId = "" } = {}) => {
    if (!isPg) return listJobs(ids, { workspaceId });
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    const idFilter = Array.isArray(ids) && ids.length
      ? ids.map(normalizeBackgroundJobId).filter(Boolean)
      : [];
    const cleanWs = String(workspaceId || "").trim();
    let rows;
    if (cleanWs) {
      rows = await pgQuery(
        "SELECT * FROM background_jobs WHERE workspace_id = ? ORDER BY updated_at_ms DESC LIMIT ?",
        [cleanWs, cap]
      );
    } else {
      rows = await pgQuery("SELECT * FROM background_jobs ORDER BY updated_at_ms DESC LIMIT ?", [cap]);
    }
    const pendingKeys = getPendingOutboxEntitySet();
    const idSet = idFilter.length ? new Set(idFilter) : null;
    const out = [];
    const seen = new Set();
    for (const r of rows) {
      if (idSet && !idSet.has(r.job_id)) continue;
      seen.add(r.job_id);
      const existing = jobs.get(r.job_id);
      if (pendingKeys.has(r.job_id) && existing) {
        out.push(formatJobSummary(existing));
        continue;
      }
      const res = hydrateRowToJob(r, {
        recoverInterrupted: false,
        existingAbortController: existing?.abortController || null,
      });
      if (!res || res.expired) continue;
      jobs.set(res.job.jobId, res.job);
      out.push(formatJobSummary(res.job));
    }
    for (const key of pendingKeys) {
      if (seen.has(key)) continue;
      if (idSet && !idSet.has(key)) continue;
      const existing = jobs.get(key);
      if (!existing) continue;
      if (cleanWs && String(existing.workspaceId || "default") !== cleanWs) continue;
      out.push(formatJobSummary(existing));
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return out;
  };

  const getAbortSignal = jobId => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    return job?.abortController?.signal || null;
  };

  const setMeta = (jobId, meta = {}) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "running") return null;
    if (meta.model) job.modelUsed = String(meta.model).slice(0, 80);
    if (meta.fallbackFrom !== undefined) job.fallbackFrom = String(meta.fallbackFrom || "").slice(0, 80);
    if (meta.thinkingLevel) job.effectiveThinkingLevel = String(meta.thinkingLevel).slice(0, 24);
    if (meta.requestedThinkingLevel) job.requestedThinkingLevel = String(meta.requestedThinkingLevel).slice(0, 24);
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const appendChunk = (jobId, chunk) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "running") return null;
    const textChunk = String(chunk || "");
    if (!textChunk) return serializePublicJob(job);
    if (job.text.length < MAX_JOB_TEXT_CHARS) {
      const remaining = MAX_JOB_TEXT_CHARS - job.text.length;
      job.text += textChunk.slice(0, remaining);
    }
    touch(job);
    const lastAt = lastChunkPersistAt.get(id) || 0;
    if (job.updatedAtMs - lastAt >= CHUNK_PERSIST_INTERVAL_MS) {
      lastChunkPersistAt.set(id, job.updatedAtMs);
      persistJob(job);
    }
    return serializePublicJob(job);
  };

  const upsertTraceStep = (jobId, step) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || !isActiveStatus(job.status) || !step) return null;
    job.traceSteps = appendTraceStep(job.traceSteps || [], step, MAX_JOB_TRACE_STEPS);
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const upsertToolEvent = (jobId, evt) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || !isActiveStatus(job.status) || !evt) return null;
    const norm = normalizeToolCallRecord(evt);
    if (!norm) return serializePublicJob(job);
    const idx = job.toolCalls.findIndex(t => t.id === norm.id);
    if (idx >= 0) {
      job.toolCalls[idx] = { ...job.toolCalls[idx], ...norm };
    } else if (job.toolCalls.length < MAX_JOB_TOOLS) {
      job.toolCalls.push(norm);
    }
    job.traceSteps = appendTraceStep(job.traceSteps || [], evt, MAX_JOB_TRACE_STEPS);
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const appendSources = (jobId, sources) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || !isActiveStatus(job.status) || !Array.isArray(sources)) return null;
    const seen = new Set(job.addedSources.map(s => String(s.citeKey || s.id || "")));
    for (const s of sources) {
      if (!s || job.addedSources.length >= MAX_JOB_SOURCES) break;
      const key = String(s.citeKey || s.id || "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      job.addedSources.push({
        citeKey: String(s.citeKey || "").slice(0, 12),
        id: String(s.id || "").slice(0, 120),
        title: String(s.title || "Source").slice(0, 160),
        category: String(s.category || "KB").slice(0, 48),
        url: String(s.url || "").slice(0, 400),
        relPath: String(s.relPath || "").slice(0, 240),
        text: String(s.text || "").slice(0, 12000),
      });
    }
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const checkpointJob = (jobId, checkpoint = null) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || !isActiveStatus(job.status) || !checkpoint || typeof checkpoint !== "object") return null;
    job.checkpoint = checkpoint;
    if (checkpoint.model) job.modelUsed = String(checkpoint.model).slice(0, 80);
    if (checkpoint.thinkingLevel) job.effectiveThinkingLevel = String(checkpoint.thinkingLevel).slice(0, 24);
    if (Array.isArray(checkpoint.taintedReasons) && checkpoint.taintedReasons.length > 0) {
      job.memoryTainted = true;
      job.taintReason = Array.from(new Set(checkpoint.taintedReasons)).join("; ").slice(0, 180);
    }
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const pauseJobForApproval = (jobId, { pendingToolAction = null, pausedLoopState = null, meta = null } = {}) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "running") return null;
    if (meta && typeof meta === "object") {
      if (meta.model) job.modelUsed = String(meta.model).slice(0, 80);
      if (meta.fallbackFrom !== undefined) job.fallbackFrom = String(meta.fallbackFrom || "").slice(0, 80);
      if (meta.thinkingLevel) job.effectiveThinkingLevel = String(meta.thinkingLevel).slice(0, 24);
    }
    job.status = "waiting_approval";
    job.pendingToolAction = pendingToolAction ? { ...pendingToolAction } : null;
    job.pausedLoopState = pausedLoopState || null;
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const pauseJobForBrowserTakeover = (jobId, { pendingToolAction = null, checkpoint = null, meta = null } = {}) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "running") return null;
    if (meta && typeof meta === "object") {
      if (meta.model) job.modelUsed = String(meta.model).slice(0, 80);
      if (meta.fallbackFrom !== undefined) job.fallbackFrom = String(meta.fallbackFrom || "").slice(0, 80);
      if (meta.thinkingLevel) job.effectiveThinkingLevel = String(meta.thinkingLevel).slice(0, 24);
    }
    job.status = "paused_browser_takeover";
    job.pendingToolAction = pendingToolAction ? { ...pendingToolAction } : null;
    if (checkpoint && typeof checkpoint === "object") {
      job.checkpoint = { ...checkpoint };
      job.pausedLoopState = { ...checkpoint };
    }
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const resumeJobFromPause = (jobId, abortController = null, opts = {}) => {
    const { fallbackCheckpoint = null, allowRecoverFromRun = false } = opts && typeof opts === "object" ? opts : {};
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job) return null;
    const normalStatuses =
      job.status === "queued" ||
      job.status === "waiting_approval" ||
      job.status === "paused_resumable" ||
      job.status === "paused_browser_takeover";
    const resolvedFallback = fallbackCheckpoint && typeof fallbackCheckpoint === "object" ? fallbackCheckpoint : null;
    const pausedLoopState = job.pausedLoopState || job.checkpoint || resolvedFallback;
    const canRecoverStaleRunning =
      allowRecoverFromRun &&
      (job.status === "running" || job.status === "error") &&
      Boolean(pausedLoopState);
    if (!normalStatuses && !canRecoverStaleRunning) return null;
    if (!pausedLoopState && job.status !== "queued") return null;
    if (resolvedFallback && !job.checkpoint) {
      job.checkpoint = resolvedFallback;
      if (resolvedFallback.model) job.modelUsed = String(resolvedFallback.model).slice(0, 80);
      if (resolvedFallback.thinkingLevel) job.effectiveThinkingLevel = String(resolvedFallback.thinkingLevel).slice(0, 24);
    }
    const isCooldownRetry = job.status === "queued" && Boolean(job.checkpoint?.cooldown?.retryCount);
    if (isCooldownRetry) {
      job.text = "";
      job.toolCalls = [];
      job.traceSteps = [];
    }
    job.status = "running";
    job.error = "";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.abortController = abortController || new AbortController();
    touch(job);
    persistJob(job);
    return { job: serializePublicJob(job), pausedLoopState };
  };

  const resumeJobFromPauseAsync = async (jobId, abortController = null, opts = {}) => {
    const id = normalizeBackgroundJobId(jobId);
    if (!id) return null;
    if (isPg && !hasPendingOutboxForEntity(id)) {
      await getJobAsync(id);
    }
    const res = resumeJobFromPause(id, abortController, opts);
    if (res && isPg) {
      if (sqliteDb) {
        await drainPgOutbox({ retryFailed: false }).catch(() => {});
      } else {
        const liveJob = jobs.get(id);
        if (liveJob) await persistJobAsync(liveJob).catch(() => {});
      }
    }
    return res;
  };

  const getResumableJobs = () => {
    const out = [];
    for (const job of jobs.values()) {
      if (job.status === "paused_resumable" && (job.checkpoint || job.pausedLoopState)) {
        out.push({
          jobId: job.jobId,
          workspaceId: job.workspaceId || "default",
          checkpoint: job.checkpoint || job.pausedLoopState,
          job: serializePublicJob(job),
        });
      }
    }
    return out;
  };

  const getResumableJobsAsync = async () => {
    if (!isPg) return getResumableJobs();
    await ensureOutboxDrainedForAsync({ retryFailed: true });
    const rows = await pgQuery("SELECT * FROM background_jobs WHERE status = 'paused_resumable' ORDER BY updated_at_ms ASC LIMIT ?", [cap]);
    const pendingKeys = getPendingOutboxEntitySet();
    const out = [];
    const seen = new Set();
    for (const r of rows) {
      seen.add(r.job_id);
      if (pendingKeys.has(r.job_id) && jobs.has(r.job_id)) {
        const j = jobs.get(r.job_id);
        if (j.status === "paused_resumable" && (j.checkpoint || j.pausedLoopState)) {
          out.push({
            jobId: j.jobId,
            workspaceId: j.workspaceId || "default",
            checkpoint: j.checkpoint || j.pausedLoopState,
            job: serializePublicJob(j),
          });
        }
        continue;
      }
      const res = hydrateRowToJob(r, { recoverInterrupted: false });
      if (!res || res.expired) continue;
      jobs.set(res.job.jobId, res.job);
      if (res.job.checkpoint || res.job.pausedLoopState) {
        out.push({
          jobId: res.job.jobId,
          workspaceId: res.job.workspaceId || "default",
          checkpoint: res.job.checkpoint || res.job.pausedLoopState,
          job: serializePublicJob(res.job),
        });
      }
    }
    for (const key of pendingKeys) {
      if (seen.has(key)) continue;
      const j = jobs.get(key);
      if (j && j.status === "paused_resumable" && (j.checkpoint || j.pausedLoopState)) {
        out.push({
          jobId: j.jobId,
          workspaceId: j.workspaceId || "default",
          checkpoint: j.checkpoint || j.pausedLoopState,
          job: serializePublicJob(j),
        });
      }
    }
    return out;
  };

  const finishJob = (jobId, finalMeta = null) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "running") return serializePublicJob(job);
    if (finalMeta && typeof finalMeta === "object") {
      if (finalMeta.model) job.modelUsed = String(finalMeta.model).slice(0, 80);
      if (finalMeta.fallbackFrom !== undefined) job.fallbackFrom = String(finalMeta.fallbackFrom || "").slice(0, 80);
      if (finalMeta.thinkingLevel) job.effectiveThinkingLevel = String(finalMeta.thinkingLevel).slice(0, 24);
      if (finalMeta.requestedThinkingLevel) job.requestedThinkingLevel = String(finalMeta.requestedThinkingLevel).slice(0, 24);
      if (finalMeta.memoryTainted) job.memoryTainted = true;
      if (finalMeta.taintReason) job.taintReason = String(finalMeta.taintReason).slice(0, 180);
    }
    job.status = "done";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.toolCalls = job.toolCalls.map(t => (t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "done" } : t));
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const scheduleJobRetry = (jobId, { retryCount = 1, maxRetries = 6, nextRetryAtMs = 0, nextRetryAt = "", error = "" } = {}) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job) return null;
    if (job.status === "cancelled" || job.status === "done") return null;
    const cleanErr = String(error || "Temporary upstream error; retrying after cooldown.").slice(0, 1200);
    const tsMs = Math.max(nowFn(), Math.floor(Number(nextRetryAtMs) || 0));
    const tsIso = nextRetryAt || new Date(tsMs).toISOString();
    const prevCp = job.checkpoint && typeof job.checkpoint === "object" ? { ...job.checkpoint } : {};
    job.checkpoint = {
      ...prevCp,
      cooldown: {
        retryCount: Math.max(1, Math.floor(Number(retryCount) || 1)),
        maxRetries: Math.max(1, Math.floor(Number(maxRetries) || 6)),
        nextRetryAtMs: tsMs,
        nextRetryAt: tsIso,
        lastError: cleanErr.slice(0, 600),
      },
    };
    job.status = "queued";
    job.pendingToolAction = null;
    job.error = cleanErr;
    job.toolCalls = job.toolCalls.map(t => (t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "done" } : t));
    job.abortController = new AbortController();
    touch(job);
    persistJob(job);
    return { job: serializePublicJob(job), checkpoint: job.checkpoint };
  };

  const failJob = (jobId, errMsg) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job) return null;
    if (job.status === "cancelled") return serializePublicJob(job);
    job.status = "error";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.error = String(errMsg || "Background job failed.").slice(0, 1200);
    job.toolCalls = job.toolCalls.map(t => (t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "error" } : t));
    touch(job);
    persistJob(job);
    return serializePublicJob(job);
  };

  const cancelJob = jobId => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job) return null;
    if (isActiveStatus(job.status)) {
      job.status = "cancelled";
      job.pendingToolAction = null;
      job.pausedLoopState = null;
      job.toolCalls = job.toolCalls.map(t => (t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "error" } : t));
      try {
        job.abortController?.abort(new Error("Cancelled by user"));
      } catch (_err) { logSwallowed('server-jobs:L1221', _err); }
      touch(job);
      persistJob(job);
      if (coordinator && (coordinator.isDistributed || coordinator.isRemoteEnabled?.()) && typeof coordinator.publish === "function") {
        void coordinator.publish("jobs:control", {
          action: "cancel",
          jobId: id,
          originReplicaId: coordinator.replicaId || "",
        }).catch(() => {});
      }
    }
    return serializePublicJob(job);
  };

  const cancelJobAsync = async jobId => {
    const id = normalizeBackgroundJobId(jobId);
    if (!id) return null;
    if (isPg && !jobs.has(id)) {
      await getJobAsync(id);
    }
    const res = cancelJob(id);
    if (isPg && jobs.has(id)) {
      await persistJobAsync(jobs.get(id)).catch(() => {});
    }
    if (coordinator && (coordinator.isDistributed || coordinator.isRemoteEnabled?.()) && typeof coordinator.publish === "function") {
      await coordinator.publish("jobs:control", {
        action: "cancel",
        jobId: id,
        originReplicaId: coordinator.replicaId || "",
      }).catch(() => {});
    }
    return res;
  };

  const pauseAllRunningJobsForShutdown = () => {
    const pausedIds = [];
    for (const [id, job] of jobs.entries()) {
      if (job.status !== "running") continue;
      if (job.checkpoint && typeof job.checkpoint === "object") {
        const hydratedCp = hydrateCheckpointLoopContents(job.checkpoint);
        job.pausedLoopState = {
          ...job.checkpoint,
          loopContents: hydratedCp.loopContents,
          ropeRootHash: hydratedCp.ropeRootHash || job.checkpoint.ropeRootHash || "",
          hashropeStats: hydratedCp.hashropeStats || job.checkpoint.hashropeStats || null,
        };
      }
      job.status = "paused_resumable";
      job.error = "";
      job.pendingToolAction = null;
      job.toolCalls = job.toolCalls.map(t => (t.status === "running" ? { ...t, status: "done" } : t));
      try {
        job.abortController?.abort(new Error("Server shutting down; checkpointed for auto-resume"));
      } catch (err) {
        console.warn("[server-jobs] abort during shutdown warning:", err?.message || err);
      }
      touch(job);
      persistJob(job);
      pausedIds.push(id);
    }
    return pausedIds;
  };

  const close = () => {
    storeClosed = true;
    if (typeof unsubControl === "function") {
      try { void unsubControl(); } catch (_err) { logSwallowed('server-jobs:L1287', _err); }
    }
    if (sqliteDb && !db) {
      try { sqliteDb.close(); } catch (_err) { logSwallowed('server-jobs:L1290', _err); }
    }
  };

  return {
    isPg,
    init,
    flushPendingWrites,
    replayPgOutbox: () => drainPgOutbox({ retryFailed: true }),
    getOutboxStats,
    getRetentionConfig: () => ({ maxJobs: cap, ttlMs: ttl }),
    createJob,
    getJob,
    getJobAsync,
    listJobs,
    listJobsAsync,
    getAbortSignal,
    setMeta,
    appendChunk,
    upsertTraceStep,
    upsertToolEvent,
    appendSources,
    checkpointJob,
    pauseJobForApproval,
    pauseJobForBrowserTakeover,
    pauseAllRunningJobsForShutdown,
    resumeJobFromPause,
    resumeJobFromPauseAsync,
    getResumableJobs,
    getResumableJobsAsync,
    finishJob,
    scheduleJobRetry,
    failJob,
    cancelJob,
    cancelJobAsync,
    pruneExpired,
    close,
    size: () => jobs.size,
  };
}
