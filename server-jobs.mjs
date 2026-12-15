import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { makeThreadUid, normalizeToolCallRecord } from "./web/lib/project-core.mjs";
import { appendTraceStep } from "./web/lib/web-runner-core.mjs";
import { sanitizeCheckpointTokens } from "./web/lib/agent-runtime-core.mjs";
import { hydrateCheckpointLoopContents } from "./web/lib/agent-loop-core.mjs";
import { convertQuestionPlaceholdersToDollar } from "./server-postgres.mjs";

const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_JOB_TEXT_CHARS = 240_000;
const MAX_JOB_SOURCES = 28;
export const MAX_JOB_TOOLS = 96;
export const MAX_JOB_TRACE_STEPS = 128;
const CHUNK_PERSIST_INTERVAL_MS = 450;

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
    checkpoint: job.checkpoint ? {
      round: Number(job.checkpoint.round || 0),
      maxRounds: Number(job.checkpoint.maxRounds || 48),
      model: String(job.checkpoint.model || ""),
      taintedReasons: Array.isArray(job.checkpoint.taintedReasons) ? [...job.checkpoint.taintedReasons] : [],
      ropeRootHash: String(job.checkpoint.ropeRootHash || ""),
      hashropeStats: job.checkpoint.hashropeStats ? { ...job.checkpoint.hashropeStats } : null,
      checkpointedAt: String(job.checkpoint.checkpointedAt || ""),
    } : null,
    memoryTainted: Boolean(job.memoryTainted),
    taintReason: String(job.taintReason || ""),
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

  const writeQueues = new Map();
  const enqueuePgWrite = (jobId, fn) => {
    if (!isPg) return Promise.resolve();
    const k = String(jobId || "__global__");
    const prev = writeQueues.get(k) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.catch(() => {});
    writeQueues.set(k, tracked);
    tracked.finally(() => {
      if (writeQueues.get(k) === tracked) writeQueues.delete(k);
    });
    return next;
  };

  const flushPendingWrites = async () => {
    if (!isPg) return;
    while (writeQueues.size > 0) {
      await Promise.allSettled(Array.from(writeQueues.values()));
    }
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
    if (stmtUpsert) {
      try {
        stmtUpsert.run(...tuple);
      } catch {}
    }
    if (isPg) {
      void enqueuePgWrite(job.jobId, () => pgExec(PG_UPSERT_SQL, tuple)).catch(() => {});
    }
  };

  const persistJobAsync = async job => {
    if (!job) return;
    const tuple = jobToTuple(job);
    if (stmtUpsert) {
      try {
        stmtUpsert.run(...tuple);
      } catch {}
    }
    if (isPg) {
      await pgExec(PG_UPSERT_SQL, tuple);
    }
  };

  const deleteJobFromDb = jobId => {
    if (!jobId) return;
    if (stmtDelete) {
      try { stmtDelete.run(jobId); } catch {}
    }
    if (isPg) {
      void enqueuePgWrite(jobId, () => pgExec("DELETE FROM background_jobs WHERE job_id = ?", [jobId])).catch(() => {});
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
      if (checkpoint && typeof checkpoint === "object" && (Array.isArray(checkpoint.loopContents) || Boolean(checkpoint.ropeRootHash))) {
        const hydratedCp = hydrateCheckpointLoopContents(checkpoint);
        status = "paused_resumable";
        updatedAtMs = now;
        updatedAt = new Date(now).toISOString();
        pausedLoopState = {
          ...checkpoint,
          loopContents: hydratedCp.loopContents,
          ropeRootHash: hydratedCp.ropeRootHash || checkpoint.ropeRootHash || "",
          hashropeStats: hydratedCp.hashropeStats || checkpoint.hashropeStats || null,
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
        kind: r.kind === "synthesize" ? "synthesize" : "chat",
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
    } catch {}
  };

  hydrateFromDb();

  let unsubControl = null;
  if (coordinator && (coordinator.isDistributed || coordinator.isRemoteEnabled?.()) && typeof coordinator.subscribe === "function") {
    coordinator
      .subscribe("jobs:control", msg => {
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
            try { job.abortController?.abort(new Error("Cancelled by user")); } catch {}
          }
        }
      })
      .then(fn => { unsubControl = fn; })
      .catch(() => {});
  }

  const init = async () => {
    if (!isPg) return;
    try {
      const rows = await pgQuery("SELECT * FROM background_jobs ORDER BY updated_at_ms DESC LIMIT ?", [cap]);
      for (const r of rows) {
        const res = hydrateRowToJob(r, { recoverInterrupted: true });
        if (!res) continue;
        if (res.expired) {
          await pgExec("DELETE FROM background_jobs WHERE job_id = ?", [res.jobId]).catch(() => {});
          continue;
        }
        jobs.set(res.job.jobId, res.job);
        if (stmtUpsert) {
          try { stmtUpsert.run(...jobToTuple(res.job)); } catch {}
        }
        if (res.recovered) {
          await persistJobAsync(res.job).catch(() => {});
        }
      }
    } catch {}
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
      kind: kind === "synthesize" ? "synthesize" : "chat",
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
    const rows = await pgQuery("SELECT * FROM background_jobs WHERE job_id = ?", [id]);
    const r = rows?.[0];
    if (!r) return getJob(id);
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
    pendingToolAction: job.pendingToolAction ? { ...job.pendingToolAction } : null,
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
    const idSet = idFilter.length ? new Set(idFilter) : null;
    const out = [];
    for (const r of rows) {
      if (idSet && !idSet.has(r.job_id)) continue;
      const existing = jobs.get(r.job_id);
      const res = hydrateRowToJob(r, {
        recoverInterrupted: false,
        existingAbortController: existing?.abortController || null,
      });
      if (!res || res.expired) continue;
      jobs.set(res.job.jobId, res.job);
      out.push(formatJobSummary(res.job));
    }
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

  const resumeJobFromPause = (jobId, abortController = null) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || (job.status !== "queued" && job.status !== "waiting_approval" && job.status !== "paused_resumable" && job.status !== "paused_browser_takeover")) return null;
    const pausedLoopState = job.pausedLoopState || job.checkpoint;
    job.status = "running";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.abortController = abortController || new AbortController();
    touch(job);
    persistJob(job);
    return { job: serializePublicJob(job), pausedLoopState };
  };

  const resumeJobFromPauseAsync = async (jobId, abortController = null) => {
    const id = normalizeBackgroundJobId(jobId);
    if (!id) return null;
    if (isPg && !jobs.has(id)) {
      await getJobAsync(id);
    } else if (isPg) {
      await getJobAsync(id);
    }
    const res = resumeJobFromPause(id, abortController);
    if (res && isPg) {
      const liveJob = jobs.get(id);
      if (liveJob) await persistJobAsync(liveJob).catch(() => {});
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
    const rows = await pgQuery("SELECT * FROM background_jobs WHERE status = 'paused_resumable' ORDER BY updated_at_ms ASC LIMIT ?", [cap]);
    const out = [];
    for (const r of rows) {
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
      } catch {}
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

  const close = () => {
    if (typeof unsubControl === "function") {
      try { void unsubControl(); } catch {}
    }
    if (sqliteDb && !db) {
      try { sqliteDb.close(); } catch {}
    }
  };

  return {
    isPg,
    init,
    flushPendingWrites,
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
    resumeJobFromPause,
    resumeJobFromPauseAsync,
    getResumableJobs,
    getResumableJobsAsync,
    finishJob,
    failJob,
    cancelJob,
    cancelJobAsync,
    pruneExpired,
    close,
    size: () => jobs.size,
  };
}
