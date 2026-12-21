/**
 * Pure proactive routine resilience helpers shared by Express Edge (`server-edge.mjs`)
 * and Cloudflare Worker Durable Object (`workers/worker-workspace/worker.mjs`).
 *
 * Zero Node.js or DOM imports so it stays compatible with both runtimes.
 */

export const ROUTINE_BACKOFF_BASE_MS = 120_000;
export const ROUTINE_BACKOFF_MAX_MS = 3_600_000;
export const ROUTINE_ERROR_PAUSE_THRESHOLD = 5;
export const ROUTINE_OVERLAP_WINDOW_MS = 15 * 60_000;
export const ROUTINE_OVERLAP_RETRY_MS = 60_000;
export const ROUTINE_MISSING_KEY_RETRY_MS = 15 * 60_000;

/**
 * Count leading consecutive failed runs from newest-first `routine_runs` rows.
 */
export function countConsecutiveFailedRoutineRuns(runs = []) {
  if (!Array.isArray(runs) || runs.length === 0) return 0;
  let count = 0;
  for (const run of runs) {
    const status = String(run?.status || '').trim().toLowerCase();
    if (status === 'failed' || status === 'error') {
      count += 1;
      continue;
    }
    if (status === 'running' || status === 'queued') {
      // Ignore in-flight rows ahead of prior settled runs.
      continue;
    }
    break;
  }
  return count;
}

/**
 * Bounded exponential backoff delay for failing scheduled routines.
 */
export function computeRoutineFailureBackoffMs(
  consecutiveFailures = 1,
  {
    baseMs = ROUTINE_BACKOFF_BASE_MS,
    maxMs = ROUTINE_BACKOFF_MAX_MS,
  } = {}
) {
  const safeBase = Math.max(5_000, Number(baseMs) || ROUTINE_BACKOFF_BASE_MS);
  const safeMax = Math.max(safeBase, Number(maxMs) || ROUTINE_BACKOFF_MAX_MS);
  const n = Math.max(1, Math.trunc(Number(consecutiveFailures) || 1));
  const exp = Math.min(8, n - 1);
  return Math.min(safeMax, Math.round(safeBase * (2 ** exp)));
}

/**
 * Decide next run time and status after a routine execution fails.
 */
export function computeRoutineFailureSchedule({
  runs = [],
  normalNextRunMs = 0,
  nowMs = Date.now(),
  baseMs = ROUTINE_BACKOFF_BASE_MS,
  maxMs = ROUTINE_BACKOFF_MAX_MS,
  pauseThreshold = ROUTINE_ERROR_PAUSE_THRESHOLD,
} = {}) {
  const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const safeNormal = Number.isFinite(Number(normalNextRunMs)) ? Number(normalNextRunMs) : 0;
  const consecutiveFailures = Math.max(1, countConsecutiveFailedRoutineRuns(runs));
  const backoffMs = computeRoutineFailureBackoffMs(consecutiveFailures, { baseMs, maxMs });
  const nextRunMs = Math.max(safeNormal, safeNow + backoffMs);
  const paused = consecutiveFailures >= Math.max(1, Math.trunc(Number(pauseThreshold) || ROUTINE_ERROR_PAUSE_THRESHOLD));
  return {
    consecutiveFailures,
    backoffMs,
    nextRunMs,
    lastStatus: paused ? 'error_paused' : 'error',
    paused,
  };
}

/**
 * Guard autonomous scheduler/alarm ticks from overlapping an already-running routine.
 * Manual and explicit event/webhook triggers are never suppressed by this guard.
 */
export function shouldSkipOverlappingRoutineRun({
  routine = null,
  recentRuns = [],
  triggerSource = 'manual',
  nowMs = Date.now(),
  overlapWindowMs = ROUTINE_OVERLAP_WINDOW_MS,
  retryDelayMs = ROUTINE_OVERLAP_RETRY_MS,
} = {}) {
  const src = String(triggerSource || '').trim().toLowerCase();
  if (src !== 'scheduler' && src !== 'alarm') {
    return { skip: false, reason: '', nextRetryMs: 0 };
  }
  const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const safeWindow = Math.max(30_000, Number(overlapWindowMs) || ROUTINE_OVERLAP_WINDOW_MS);
  const safeRetry = Math.max(15_000, Number(retryDelayMs) || ROUTINE_OVERLAP_RETRY_MS);

  const runningEntry = Array.isArray(recentRuns)
    ? recentRuns.find(run => {
        const st = String(run?.status || '').trim().toLowerCase();
        if (st !== 'running' && st !== 'queued') return false;
        const started = Number(run?.startedAtMs ?? run?.started_at_ms ?? 0);
        return started > 0 && (safeNow - started) < safeWindow;
      })
    : null;

  if (runningEntry) {
    return {
      skip: true,
      reason: 'overlap_running_entry',
      activeRunId: String(runningEntry?.runId ?? runningEntry?.run_id ?? ''),
      nextRetryMs: safeNow + safeRetry,
    };
  }

  const lastStatus = String(routine?.last_status ?? routine?.lastStatus ?? '').trim().toLowerCase();
  const lastRunMs = Date.parse(String(routine?.last_run_at ?? routine?.lastRunAt ?? ''));
  if (
    (lastStatus === 'running' || lastStatus === 'queued') &&
    Number.isFinite(lastRunMs) &&
    (safeNow - lastRunMs) < safeWindow
  ) {
    return {
      skip: true,
      reason: 'overlap_routine_status',
      activeRunId: '',
      nextRetryMs: safeNow + safeRetry,
    };
  }

  return { skip: false, reason: '', nextRetryMs: 0 };
}
