import { makeThreadUid, normalizeToolCallRecord } from "./web/lib/project-core.mjs";
import { appendTraceStep } from "./web/lib/web-runner-core.mjs";

const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_JOB_TEXT_CHARS = 240_000;
const MAX_JOB_SOURCES = 28;
const MAX_JOB_TOOLS = 24;
const MAX_JOB_TRACE_STEPS = 40;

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
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function createBackgroundJobStore({
  maxJobs = 32,
  ttlMs = 30 * 60 * 1000,
  nowFn = () => Date.now(),
} = {}) {
  const cap = Math.max(2, Math.min(200, Number(maxJobs) || 32));
  const ttl = Math.max(1000, Number(ttlMs) || 30 * 60 * 1000);
  const jobs = new Map();

  const isActiveStatus = status => status === "running" || status === "waiting_approval";

  const pruneExpired = () => {
    const now = nowFn();
    for (const [id, job] of jobs.entries()) {
      if (!isActiveStatus(job.status) && now - job.updatedAtMs > ttl) {
        jobs.delete(id);
      }
    }
  };

  const evictIfAtCapacity = () => {
    pruneExpired();
    if (jobs.size < cap) return;
    // Prefer evicting oldest settled job first, otherwise oldest job
    let candidateKey = "";
    let candidateTs = Infinity;
    for (const [id, job] of jobs.entries()) {
      if (!isActiveStatus(job.status) && job.updatedAtMs < candidateTs) {
        candidateTs = job.updatedAtMs;
        candidateKey = id;
      }
    }
    if (!candidateKey) {
      for (const [id, job] of jobs.entries()) {
        if (job.updatedAtMs < candidateTs) {
          candidateTs = job.updatedAtMs;
          candidateKey = id;
        }
      }
    }
    if (candidateKey) {
      const victim = jobs.get(candidateKey);
      if (victim?.status === "running") {
        try {
          victim.abortController?.abort(new Error("Evicted by capacity limit"));
        } catch {}
      }
      jobs.delete(candidateKey);
    }
  };

  const createJob = ({
    jobId = "",
    kind = "chat",
    requestedThinkingLevel = "HIGH",
    primaryModel = "",
    abortController = null,
  } = {}) => {
    evictIfAtCapacity();
    let finalId = normalizeBackgroundJobId(jobId);
    if (!finalId || jobs.has(finalId)) {
      finalId = makeThreadUid("job");
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const job = {
      jobId: finalId,
      kind: kind === "synthesize" ? "synthesize" : "chat",
      status: "running",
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
      error: "",
      createdAt: iso,
      updatedAt: iso,
      updatedAtMs: nowMs,
      abortController: abortController || new AbortController(),
    };
    jobs.set(finalId, job);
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

  const listJobs = (ids = []) => {
    pruneExpired();
    const idFilter = Array.isArray(ids) && ids.length
      ? new Set(ids.map(normalizeBackgroundJobId).filter(Boolean))
      : null;
    const out = [];
    for (const job of jobs.values()) {
      if (idFilter && !idFilter.has(job.jobId)) continue;
      out.push({
        jobId: job.jobId,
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
    return serializePublicJob(job);
  };

  const upsertTraceStep = (jobId, step) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || !isActiveStatus(job.status) || !step) return null;
    job.traceSteps = appendTraceStep(job.traceSteps || [], step, MAX_JOB_TRACE_STEPS);
    touch(job);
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
    return serializePublicJob(job);
  };

  const resumeJobFromPause = (jobId, abortController = null) => {
    const id = normalizeBackgroundJobId(jobId);
    const job = id ? jobs.get(id) : null;
    if (!job || job.status !== "waiting_approval") return null;
    const pausedLoopState = job.pausedLoopState;
    job.status = "running";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.abortController = abortController || new AbortController();
    touch(job);
    return { job: serializePublicJob(job), pausedLoopState };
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
    }
    job.status = "done";
    job.pendingToolAction = null;
    job.pausedLoopState = null;
    job.toolCalls = job.toolCalls.map(t => (t.status === "running" || t.status === "waiting_approval" ? { ...t, status: "done" } : t));
    touch(job);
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
    }
    return serializePublicJob(job);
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
    pauseJobForApproval,
    resumeJobFromPause,
    finishJob,
    failJob,
    cancelJob,
    pruneExpired,
    size: () => jobs.size,
  };
}
