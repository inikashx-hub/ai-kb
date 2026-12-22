// Routine execution resilience: overlap guards, missing-key deferral, and failure backoff schedules.

export const ROUTINE_MISSING_KEY_RETRY_MS = 15 * 60 * 1000;
const DEFAULT_RUNNING_STALE_MS = 20 * 60 * 1000;
const BASE_BACKOFF_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

export function shouldSkipOverlappingRoutineRun({
  routine = null,
  recentRuns = [],
  triggerSource = 'schedule',
  nowMs = Date.now(),
  staleMs = DEFAULT_RUNNING_STALE_MS,
} = {}) {
  const manual = triggerSource === 'manual';
  if (manual && routine?.allowConcurrentManual) {
    return { skip: false, reason: '', activeRunId: '', nextRetryMs: nowMs };
  }
  const active = (Array.isArray(recentRuns) ? recentRuns : []).find(run => {
    if (!run || typeof run !== 'object') return false;
    const status = String(run.status || '').toLowerCase();
    if (status !== 'running' && status !== 'queued' && status !== 'in_progress') return false;
    const startedMs = Number(run.started_ms ?? run.startedMs ?? Date.parse(String(run.started_at || run.created_at || '')));
    if (Number.isFinite(startedMs) && startedMs > 0 && nowMs - startedMs > staleMs) {
      return false;
    }
    return true;
  });
  if (!active) {
    return { skip: false, reason: '', activeRunId: '', nextRetryMs: nowMs };
  }
  return {
    skip: true,
    reason: 'active_run_in_flight',
    activeRunId: String(active.id || ''),
    nextRetryMs: nowMs + 60_000,
  };
}

export function computeRoutineFailureSchedule({
  runs = [],
  normalNextRunMs = Date.now() + 60 * 60 * 1000,
  nowMs = Date.now(),
} = {}) {
  const list = Array.isArray(runs) ? runs : [];
  let consecutiveFailures = 0;
  for (const run of list) {
    const status = String(run?.status || '').toLowerCase();
    if (status === 'error' || status === 'failed' || status === 'timeout') {
      consecutiveFailures++;
    } else if (status === 'ok' || status === 'done' || status === 'succeeded' || status === 'completed') {
      break;
    }
  }
  if (consecutiveFailures <= 0) {
    return {
      consecutiveFailures: 0,
      lastStatus: 'ok',
      backoffMs: 0,
      nextRunMs: Math.max(normalNextRunMs, nowMs + 60_000),
    };
  }
  const exp = Math.min(6, Math.max(0, consecutiveFailures - 1));
  const backoffMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, exp));
  const lastStatus = consecutiveFailures >= 3 ? 'backoff_error' : 'error';
  return {
    consecutiveFailures,
    lastStatus,
    backoffMs,
    nextRunMs: Math.max(normalNextRunMs, nowMs + backoffMs),
  };
}
