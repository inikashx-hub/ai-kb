import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { makeThreadUid, normalizeToolCallRecord } from "./web/lib/project-core.mjs";
import { appendTraceStep } from "./web/lib/web-runner-core.mjs";
import { sanitizeCheckpointTokens } from "./web/lib/agent-runtime-core.mjs";

const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_JOB_TEXT_CHARS = 240_000;
const MAX_JOB_SOURCES = 28;
const MAX_JOB_TOOLS = 24;
const MAX_JOB_TRACE_STEPS = 40;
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
      maxRounds: Number(job.checkpoint.maxRounds || 16),
      model: String(job.checkpoint.model || ""),
      taintedReasons: Array.isArray(job.checkpoint.taintedReasons) ? [...job.checkpoint.taintedReasons] : [],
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
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createBackgroundJobStore({
  maxJobs = 32,
  ttlMs = 30 * 60 * 1000,
  nowFn = () => Date.now(),
  db = null,
  dbPath = "",
} = {}) {
  const cap = Math.max(2, Math.min(200, Number(maxJobs) || 32));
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

  const persistJob = job => {
    if (!stmtUpsert || !job) return;
    try {
      const safePending = job.pendingToolAction ? sanitizeCheckpointTokens(job.pendingToolAction) : null;
      const safePaused = job.pausedLoopState ? sanitizeCheckpointTokens(job.pausedLoopState) : null;
      const safeCp = job.checkpoint ? sanitizeCheckpointTokens(job.checkpoint) : null;
      stmtUpsert.run(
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
        String(job.actorUserId || "").slice(0, 80)
      );
    } catch {}
  };

  const deleteJobFromDb = jobId => {
    if (!stmtDelete || !jobId) return;
    try {
      stmtDelete.run(jobId);
    } catch {}
  };

  const hydrateFromDb = () => {
    if (!sqliteDb) return;
    try {
      const now = nowFn();
      const rows = sqliteDb
        .prepare("SELECT * FROM background_jobs ORDER BY updated_at_ms DESC LIMIT ?")
        .all(cap);
      for (const r of rows) {
        const jobId = normalizeBackgroundJobId(r.job_id);
        if (!jobId) continue;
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

        // Hydrate interrupted running jobs from their last per-round checkpoint instead of failing them.
        if (status === "running") {
          if (checkpoint && typeof checkpoint === "object" && Array.isArray(checkpoint.loopContents)) {
            status = "paused_resumable";
            updatedAtMs = now;
            updatedAt = new Date(now).toISOString();
            pausedLoopState = checkpoint;
            toolCalls = toolCalls.map(t =>
              t.status === "running" ? { ...t, status: "done" } : t
            );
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

        const isActive = status === "queued" || status === "waiting_approval" || status === "paused_resumable" || status === "paused_browser_takeover";
        if (!isActive && now - updatedAtMs > ttl) {
          deleteJobFromDb(jobId);
          continue;
        }

        const hydrated = {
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
          abortController: new AbortController(),
        };
        jobs.set(jobId, hydrated);
        if ((status === "error" || status === "paused_resumable") && r.status === "running") {
          persistJob(hydrated);
        }
      }
    } catch {}
  };

  hydrateFromDb();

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
    // Only evict oldest settled job; never evict or abort running/queued/paused jobs.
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
      out.push({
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

  const getResumableJobs = () => {
    const out = [];
    for (const job of jobs.values()) {
      if (job.status === "paused_resumable" && (job.checkpoint || job.pausedLoopState)) {
        out.push({
          jobId: job.jobId,
          checkpoint: job.checkpoint || job.pausedLoopState,
          job: serializePublicJob(job),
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
    }
    return serializePublicJob(job);
  };

  const close = () => {
    if (sqliteDb && !db) {
      try { sqliteDb.close(); } catch {}
    }
  };

  return {
    createJob,
    getJob,
    listJobs,
    getAbortSignal,
    setMeta,
    appendChunk,
    upsertToolEvent,
    upsertTraceStep,
    appendSources,
    checkpointJob,
    pauseJobForApproval,
    pauseJobForBrowserTakeover,
    resumeJobFromPause,
    getResumableJobs,
    finishJob,
    failJob,
    cancelJob,
    pruneExpired,
    close,
    size: () => jobs.size,
  };
}
