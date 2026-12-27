// Routine execution resilience: overlap guards, missing-key deferral, and failure backoff schedules.

export const ROUTINE_MISSING_KEY_RETRY_MS = 15 * 60 * 1000;
export const ROUTINE_BACKOFF_BASE_MS = 5 * 60 * 1000;
export const ROUTINE_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
export const ROUTINE_ERROR_PAUSE_THRESHOLD = 3;
const DEFAULT_RUNNING_STALE_MS = 20 * 60 * 1000;

export function countConsecutiveFailedRoutineRuns(runs = []) {
  const list = Array.isArray(runs) ? runs : [];
  let consecutiveFailures = 0;
  for (const run of list) {
    const status = String(run?.status || '').toLowerCase();
    if (status === 'running' || status === 'queued' || status === 'in_progress') {
      continue;
    }
    if (status === 'error' || status === 'failed' || status === 'timeout') {
      consecutiveFailures++;
    } else if (status === 'ok' || status === 'done' || status === 'succeeded' || status === 'completed') {
      break;
    }
  }
  return consecutiveFailures;
}

export function computeRoutineFailureBackoffMs(consecutiveFailures = 0) {
  const count = Math.floor(Number(consecutiveFailures) || 0);
  if (count <= 0) return 0;
  const exp = Math.min(20, Math.max(0, count - 1));
  return Math.min(ROUTINE_BACKOFF_MAX_MS, ROUTINE_BACKOFF_BASE_MS * Math.pow(2, exp));
}

export function shouldSkipOverlappingRoutineRun({
  routine = null,
  recentRuns = [],
  triggerSource = 'schedule',
  nowMs = Date.now(),
  staleMs = DEFAULT_RUNNING_STALE_MS,
} = {}) {
  const isManual = triggerSource === 'manual';
  const isWebhook = triggerSource === 'github_webhook' || triggerSource === 'webhook';
  if ((isManual && routine?.allowConcurrentManual !== false) || isWebhook) {
    return { skip: false, reason: '', activeRunId: '', nextRetryMs: nowMs };
  }
  const active = (Array.isArray(recentRuns) ? recentRuns : []).find(run => {
    if (!run || typeof run !== 'object') return false;
    const status = String(run.status || '').toLowerCase();
    if (status !== 'running' && status !== 'queued' && status !== 'in_progress') return false;
    const startedMs = Number(
      run.startedAtMs ??
        run.started_ms ??
        run.startedMs ??
        Date.parse(String(run.startedAt || run.started_at || run.created_at || ''))
    );
    if (Number.isFinite(startedMs) && startedMs > 0 && nowMs - startedMs >= staleMs) {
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
    activeRunId: String(active.runId || active.id || ''),
    nextRetryMs: nowMs + 60_000,
  };
}

export function computeRoutineFailureSchedule({
  runs = [],
  normalNextRunMs = Date.now() + 60 * 60 * 1000,
  nowMs = Date.now(),
  errorPauseThreshold = ROUTINE_ERROR_PAUSE_THRESHOLD,
} = {}) {
  const consecutiveFailures = countConsecutiveFailedRoutineRuns(runs);
  if (consecutiveFailures <= 0) {
    return {
      consecutiveFailures: 0,
      paused: false,
      lastStatus: 'ok',
      backoffMs: 0,
      nextRunMs: Math.max(normalNextRunMs, nowMs + 60_000),
    };
  }
  const backoffMs = computeRoutineFailureBackoffMs(consecutiveFailures);
  const paused = consecutiveFailures >= errorPauseThreshold;
  const lastStatus = paused ? 'error_paused' : 'error';
  return {
    consecutiveFailures,
    paused,
    lastStatus,
    backoffMs,
    nextRunMs: Math.max(normalNextRunMs, nowMs + backoffMs),
  };
}
