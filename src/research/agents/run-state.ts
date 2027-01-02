/**
 * Pure durable agent run state machine, checkpoint step normalizers,
 * slice continuation planner, and Cloud Sandbox mode constants.
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */

export const AGENT_RUN_STATES = [
  'queued',
  'running',
  'paused_approval',
  'paused_browser_takeover',
  'paused_resumable',
  'completed',
  'failed',
  'cancelled',
  'budget_exceeded',
];

export const TERMINAL_RUN_STATES = new Set([
  'completed',
  'failed',
  'cancelled',
  'budget_exceeded',
]);

export const RUN_EVENT_TYPES = {
  CREATED: 'run_created',
  QUEUED: 'run_queued',
  STEP: 'run_step',
  MODEL_FALLBACK: 'model_fallback',
  CONTEXT_COMPACTED: 'context_compacted',
  PAUSED: 'run_paused',
  RESUMED: 'run_resumed',
  STATE: 'run_state',
  SETTLED: 'run_settled',
};

export const SANDBOX_MODES = new Set(['cloud_vm', 'browser_tier0']);
export const DEFAULT_SANDBOX_MODE = 'cloud_vm';
export const DEFAULT_MAX_RUN_STEPS = 48;
export const MAX_ALLOWED_RUN_STEPS = 128;
export const DEFAULT_RUN_SLICE_ROUNDS = 4;
export const DEFAULT_WORKER_ALARM_DELAY_MS = 50;
export const DEFAULT_MAX_CONCURRENT_RUNS = 8;
export const DEFAULT_STALE_HEARTBEAT_MS = 90_000;

export const DEFAULT_MAX_COOLDOWN_RETRIES = 6;
export const DEFAULT_COOLDOWN_BASE_MS = 15_000;
export const DEFAULT_COOLDOWN_MAX_MS = 300_000;

const ALLOWED_TRANSITIONS = new Map<string, Set<string>>([
  ['queued', new Set(['running', 'paused_resumable', 'cancelled', 'failed'])],
  ['running', new Set(['running', 'queued', 'paused_approval', 'paused_browser_takeover', 'paused_resumable', 'completed', 'failed', 'cancelled', 'budget_exceeded'])],
  ['paused_approval', new Set(['running', 'queued', 'paused_resumable', 'cancelled', 'failed'])],
  ['paused_browser_takeover', new Set(['running', 'queued', 'paused_resumable', 'cancelled', 'failed'])],
  ['paused_resumable', new Set(['running', 'queued', 'cancelled', 'failed'])],
  ['completed', new Set([])],
  ['failed', new Set([])],
  ['cancelled', new Set([])],
  ['budget_exceeded', new Set([])],
]);

export interface JobCooldownMeta {
  retryCount: number;
  maxRetries: number;
  nextRetryAtMs: number;
  nextRetryAt: string;
  lastError: string;
}

export function readJobCooldownMeta(checkpoint: unknown): JobCooldownMeta | null {
  if (!checkpoint || typeof checkpoint !== 'object') return null;
  const cd = (checkpoint as { cooldown?: unknown }).cooldown;
  if (!cd || typeof cd !== 'object') return null;
  const rec = cd as Record<string, unknown>;
  const retryCount = Math.max(0, Math.floor(Number(rec.retryCount) || 0));
  const maxRetries = Math.max(0, Math.floor(Number(rec.maxRetries) || 0));
  const nextRetryAtMs = Math.max(0, Math.floor(Number(rec.nextRetryAtMs) || 0));
  const nextRetryAt = nextRetryAtMs > 0 ? new Date(nextRetryAtMs).toISOString() : String(rec.nextRetryAt || '');
  const lastError = String(rec.lastError || '').slice(0, 600);
  if (!retryCount && !nextRetryAtMs && !lastError) return null;
  return { retryCount, maxRetries, nextRetryAtMs, nextRetryAt, lastError };
}

export function extractRetryAfterMs(errOrMsg: unknown): number {
  if (errOrMsg && typeof errOrMsg === 'object') {
    const rec = errOrMsg as Record<string, unknown>;
    const msVal = Number(rec.retryAfterMs);
    if (Number.isFinite(msVal) && msVal > 0) {
      return Math.max(1_000, Math.min(600_000, Math.round(msVal)));
    }
    const secVal = Number(rec.retryAfter);
    if (Number.isFinite(secVal) && secVal > 0) {
      return Math.max(1_000, Math.min(600_000, Math.round(secVal * 1_000)));
    }
  }
  const text =
    errOrMsg instanceof Error
      ? errOrMsg.message
      : typeof errOrMsg === 'string'
        ? errOrMsg
        : '';
  const match = text.match(/retry(?:\s+after|\s+in)?\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min|minutes)?/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = String(match[2] || 's').toLowerCase();
  const mult = unit.startsWith('ms') ? 1 : unit.startsWith('m') ? 60_000 : 1_000;
  return Math.max(1_000, Math.min(600_000, Math.round(amount * mult)));
}

export function isRetryableJobError(errOrMsg: unknown): boolean {
  let code = 0;
  let text = '';
  if (errOrMsg && typeof errOrMsg === 'object') {
    const rec = errOrMsg as Record<string, unknown>;
    code = Number(rec.status || rec.code || 0);
    if (typeof rec.message === 'string') text = rec.message;
    else if (errOrMsg instanceof Error) text = errOrMsg.message;
  } else {
    text = String(errOrMsg || '');
  }
  if ([400, 401, 403, 404].includes(code)) return false;
  if ([408, 429, 500, 502, 503, 504].includes(code)) return true;
  const low = text.toLowerCase();
  if (!low) return false;
  if (
    low.includes('api key not valid') ||
    low.includes('invalid api key') ||
    low.includes('permission denied') ||
    low.includes('not configured') ||
    low.includes('cancelled by user')
  ) {
    return false;
  }
  return (
    /\b(408|429|500|502|503|504)\b/.test(low) ||
    low.includes('high demand') ||
    low.includes('unavailable') ||
    low.includes('overloaded') ||
    low.includes('rate limit') ||
    low.includes('resource_exhausted') ||
    low.includes('quota exceeded') ||
    low.includes('timeout') ||
    low.includes('timed out') ||
    low.includes('temporarily') ||
    low.includes('econnreset') ||
    low.includes('etimedout') ||
    low.includes('fetch failed') ||
    low.includes('socket hang up') ||
    low.includes('error in input stream')
  );
}

export function computeCooldownDelayMs(
  retryAttempt: number,
  errOrMsg: unknown = '',
  opts: { baseMs?: number; maxMs?: number; jitterFn?: () => number } = {}
): number {
  const attempt = Math.max(1, Math.floor(Number(retryAttempt) || 1));
  const baseMs = Math.max(1_000, Math.min(120_000, Number(opts.baseMs) || DEFAULT_COOLDOWN_BASE_MS));
  const maxMs = Math.max(baseMs, Math.min(600_000, Number(opts.maxMs) || DEFAULT_COOLDOWN_MAX_MS));
  const expMs = Math.min(maxMs, baseMs * Math.pow(2, attempt - 1));
  const jitterRaw = typeof opts.jitterFn === 'function' ? opts.jitterFn() : Math.random();
  const jitter = Math.max(0, Math.min(1, Number.isFinite(jitterRaw) ? jitterRaw : 0));
  const jittered = Math.round(expMs * (0.85 + jitter * 0.3));
  const retryAfterMs = extractRetryAfterMs(errOrMsg);
  return Math.max(1_000, Math.min(maxMs, Math.max(jittered, retryAfterMs)));
}

export function planJobCooldownRetry(input: {
  err?: unknown;
  errMsg?: string;
  retryCount?: number;
  maxRetries?: number;
  nowMs?: number;
  cancelled?: boolean;
  baseMs?: number;
  maxMs?: number;
  jitterFn?: () => number;
}) {
  const retryCount = Math.max(0, Math.floor(Number(input.retryCount) || 0));
  const maxRetries = Math.max(
    0,
    Math.min(12, input.maxRetries !== undefined ? Math.floor(Number(input.maxRetries) || 0) : DEFAULT_MAX_COOLDOWN_RETRIES)
  );
  if (input.cancelled) {
    return { shouldRetry: false, nextRetryCount: retryCount, maxRetries, delayMs: 0, nextRetryAtMs: 0, nextRetryAt: '', reason: 'cancelled' };
  }
  if (retryCount >= maxRetries) {
    return { shouldRetry: false, nextRetryCount: retryCount, maxRetries, delayMs: 0, nextRetryAtMs: 0, nextRetryAt: '', reason: 'max_retries_exhausted' };
  }
  const probe = input.err !== undefined ? input.err : input.errMsg || '';
  if (!isRetryableJobError(probe) && !isRetryableJobError(input.errMsg || '')) {
    return { shouldRetry: false, nextRetryCount: retryCount, maxRetries, delayMs: 0, nextRetryAtMs: 0, nextRetryAt: '', reason: 'non_retryable' };
  }
  const nextRetryCount = retryCount + 1;
  const delayMs = computeCooldownDelayMs(nextRetryCount, probe || input.errMsg || '', {
    baseMs: input.baseMs,
    maxMs: input.maxMs,
    jitterFn: input.jitterFn,
  });
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const nextRetryAtMs = nowMs + delayMs;
  return {
    shouldRetry: true,
    nextRetryCount,
    maxRetries,
    delayMs,
    nextRetryAtMs,
    nextRetryAt: new Date(nextRetryAtMs).toISOString(),
    reason: 'transient_cooldown',
  };
}

export function normalizeSandboxMode(raw = ''): 'cloud_vm' | 'browser_tier0' {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'browser_tier0' || clean === 'tier0' || clean === 'wasm' || clean === 'browser') {
    return 'browser_tier0';
  }
  return 'cloud_vm';
}

export function normalizeRunState(raw = ''): string {
  const clean = String(raw || '').trim().toLowerCase();
  return AGENT_RUN_STATES.includes(clean) ? clean : 'queued';
}

export function isTerminalRunState(state = ''): boolean {
  return TERMINAL_RUN_STATES.has(normalizeRunState(state));
}

export function isPausedRunState(state = ''): boolean {
  const norm = normalizeRunState(state);
  return norm === 'paused_approval' || norm === 'paused_browser_takeover' || norm === 'paused_resumable';
}

export function canTransitionRunState(fromState = 'queued', toState = 'running'): boolean {
  const from = normalizeRunState(fromState);
  const to = normalizeRunState(toState);
  if (from === to) return true;
  const allowed = ALLOWED_TRANSITIONS.get(from);
  return Boolean(allowed && allowed.has(to));
}

export interface RunHeartbeatTarget {
  status?: string;
  heartbeatMs?: number | string;
  heartbeat_ms?: number | string;
  updatedAtMs?: number | string;
  updated_at_ms?: number | string;
}

export interface RunHeartbeatOptions {
  nowMs?: number;
  staleAfterMs?: number | string | null;
  hasActiveController?: boolean;
  hasScheduledSlice?: boolean;
}

export interface RunQueueCandidate {
  status?: string;
  queueSeq?: number | string | null;
  queue_seq?: number | string | null;
  updatedAtMs?: number | string | null;
  updated_at_ms?: number | string | null;
  createdAt?: string | number | null;
  created_at?: string | number | null;
  [key: string]: unknown;
}

export interface RunSlicePlanInput {
  currentRound?: number | string;
  maxSteps?: number | string;
  sliceRounds?: number | string;
  roundsExecutedInSlice?: number;
}

export interface RunStepRecordInput {
  seq?: number | string;
  kind?: string;
  round?: number | string;
  toolName?: string;
  name?: string;
  status?: string;
  summary?: string;
  durationMs?: number | string;
  createdAt?: string;
}

export function clampMaxRunSteps(raw: unknown, fallback = DEFAULT_MAX_RUN_STEPS): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(4, Math.min(MAX_ALLOWED_RUN_STEPS, Math.round(num)));
}

export function clampSliceRounds(raw: unknown, fallback = DEFAULT_RUN_SLICE_ROUNDS): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(8, Math.round(num)));
}

/**
 * Determine whether a run marked `running` should be considered orphaned
 * after an isolate eviction, crash, or stale heartbeat.
 *
 * Passing a finite numeric `staleAfterMs <= 0` intentionally acts as a
 * force-stale override (used by Worker DO `onBoot` orphan reaping) when
 * no active controller or scheduled slice is attached.
 */
export function isRunStaleHeartbeat(
  run: RunHeartbeatTarget | null | undefined = {},
  {
    nowMs = Date.now(),
    staleAfterMs = DEFAULT_STALE_HEARTBEAT_MS,
    hasActiveController = false,
    hasScheduledSlice = false,
  }: RunHeartbeatOptions = {}
): boolean {
  if (normalizeRunState(run?.status) !== 'running') return false;
  if (hasActiveController) return false;
  if (hasScheduledSlice) return false;
  const hasExplicitStaleMs =
    staleAfterMs !== undefined &&
    staleAfterMs !== null &&
    (typeof staleAfterMs !== 'string' || staleAfterMs.trim() !== '');
  if (hasExplicitStaleMs) {
    const parsedStaleMs = Number(staleAfterMs);
    if (Number.isFinite(parsedStaleMs) && parsedStaleMs <= 0) {
      return true;
    }
  }
  const beatCandidates = [run?.heartbeatMs, run?.heartbeat_ms, run?.updatedAtMs, run?.updated_at_ms];
  let lastBeat = 0;
  for (const rawBeat of beatCandidates) {
    if (rawBeat === undefined || rawBeat === null || rawBeat === '') continue;
    const n = Number(rawBeat);
    if (Number.isFinite(n) && n > 0) {
      lastBeat = n;
      break;
    }
  }
  if (!lastBeat) return true;
  const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  return effectiveNowMs - lastBeat >= Math.max(1000, Number(staleAfterMs) || DEFAULT_STALE_HEARTBEAT_MS);
}

/**
 * Select waiting runs to admit into active execution slots in FIFO order,
 * prioritizing crash-recovered `paused_resumable` runs ahead of fresh `queued` runs.
 */
export function selectRunnableQueueCandidates<T extends RunQueueCandidate = RunQueueCandidate>(
  runs: T[] = [],
  { maxConcurrent = DEFAULT_MAX_CONCURRENT_RUNS, nowMs }: { maxConcurrent?: number | string | null; nowMs?: number } = {}
) {
  const effectiveNowMs = Number.isFinite(nowMs) ? Number(nowMs) : Date.now();
  const parsedMax =
    typeof maxConcurrent === 'number' || (typeof maxConcurrent === 'string' && maxConcurrent.trim() !== '')
      ? Number(maxConcurrent)
      : NaN;
  const cap = Number.isFinite(parsedMax)
    ? Math.max(0, Math.min(32, Math.round(parsedMax)))
    : DEFAULT_MAX_CONCURRENT_RUNS;
  const list = Array.isArray(runs) ? runs : [];
  let activeCount = 0;
  let nextCooldownWakeAtMs = 0;
  const resumable: T[] = [];
  const queued: T[] = [];

  for (const r of list) {
    const st = normalizeRunState(r?.status);
    if (st === 'running') {
      activeCount += 1;
    } else if (st === 'paused_resumable' || st === 'queued') {
      const cd = readJobCooldownMeta((r as { checkpoint?: unknown } | null | undefined)?.checkpoint);
      if (cd && cd.nextRetryAtMs > effectiveNowMs) {
        if (!nextCooldownWakeAtMs || cd.nextRetryAtMs < nextCooldownWakeAtMs) {
          nextCooldownWakeAtMs = cd.nextRetryAtMs;
        }
        continue;
      }
      if (st === 'paused_resumable') {
        resumable.push(r);
      } else {
        queued.push(r);
      }
    }
  }

  const availableSlots = Math.max(0, cap - activeCount);
  if (availableSlots <= 0) {
    return { activeCount, availableSlots: 0, selected: [] as T[], nextCooldownWakeAtMs };
  }

  const readSeq = (r: T): number | null => {
    const raw = r?.queueSeq ?? r?.queue_seq;
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const readTs = (r: T): number => {
    const rawNum = r?.updatedAtMs ?? r?.updated_at_ms;
    if (rawNum !== undefined && rawNum !== null && rawNum !== '') {
      const n = Number(rawNum);
      if (Number.isFinite(n)) return n;
    }
    const rawCreated = r?.createdAt ?? r?.created_at;
    if (typeof rawCreated === 'number' && Number.isFinite(rawCreated)) {
      return rawCreated;
    }
    const createdStr = String(rawCreated || '').trim();
    if (!createdStr) return 0;
    const directNum = Number(createdStr);
    if (Number.isFinite(directNum) && /^\d{10,16}$/.test(createdStr)) {
      return directNum;
    }
    const parsed = Date.parse(createdStr);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const byOrderAsc = (a: T, b: T) => {
    const seqA = readSeq(a);
    const seqB = readSeq(b);
    if (seqA !== null && seqB !== null) {
      if (seqA !== seqB) return seqA - seqB;
    } else if (seqA !== null || seqB !== null) {
      return seqA !== null ? -1 : 1;
    }
    return readTs(a) - readTs(b);
  };

  resumable.sort(byOrderAsc);
  queued.sort(byOrderAsc);
  const selected = [...resumable, ...queued].slice(0, availableSlots);
  return {
    activeCount,
    availableSlots,
    selected,
    nextCooldownWakeAtMs,
  };
}

/**
 * Determine whether another execution slice should be scheduled or budget is exhausted.
 */
export function planNextRunSlice({
  currentRound = 0,
  maxSteps = DEFAULT_MAX_RUN_STEPS,
  sliceRounds = DEFAULT_RUN_SLICE_ROUNDS,
  roundsExecutedInSlice = 0,
}: RunSlicePlanInput = {}) {
  const clampedMax = clampMaxRunSteps(maxSteps);
  const parsedRound = Number(currentRound);
  const nextRound = parsedRound === Infinity
    ? clampedMax
    : Number.isFinite(parsedRound)
      ? Math.max(0, Math.round(parsedRound))
      : 0;
  if (nextRound >= clampedMax) {
    return {
      shouldContinue: false,
      pauseForSlice: false,
      reason: 'budget_exceeded',
      nextRound,
      maxSteps: clampedMax,
    };
  }
  const sliceLimit = clampSliceRounds(sliceRounds);
  const remaining = clampedMax - nextRound;
  if (roundsExecutedInSlice >= sliceLimit && remaining > 0) {
    return {
      shouldContinue: true,
      pauseForSlice: true,
      reason: 'slice_checkpoint',
      nextRound,
      maxSteps: clampedMax,
      roundsInNextSlice: Math.min(sliceLimit, remaining),
    };
  }
  return {
    shouldContinue: true,
    pauseForSlice: false,
    reason: 'within_slice',
    nextRound,
    maxSteps: clampedMax,
    roundsInNextSlice: Math.min(sliceLimit, remaining),
  };
}

export function normalizeRunStepRecord(raw: RunStepRecordInput | null | undefined = {}, fallbackSeq = 1) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const rawSeq = Number(obj.seq ?? fallbackSeq);
  const seq = Number.isFinite(rawSeq) ? Math.max(1, Math.round(rawSeq)) : 1;
  const rawRound = Number(obj.round ?? 0);
  const round = Number.isFinite(rawRound) ? Math.max(0, Math.round(rawRound)) : 0;
  const rawDuration = Number(obj.durationMs ?? 0);
  const durationMs = Number.isFinite(rawDuration) ? Math.max(0, Math.round(rawDuration)) : 0;
  return {
    seq,
    kind: String(obj.kind || 'step').slice(0, 32),
    round,
    toolName: String(obj.toolName || obj.name || '').slice(0, 80),
    status: String(obj.status || 'done').slice(0, 32),
    summary: String(obj.summary || '').slice(0, 320),
    durationMs,
    createdAt: String(obj.createdAt || new Date().toISOString()),
  };
}

export function formatRunStatusBadge(state = 'queued') {
  const norm = normalizeRunState(state);
  if (norm === 'running') return { label: 'RUNNING', tone: 'ok' };
  if (norm === 'queued') return { label: 'QUEUED', tone: 'warn' };
  if (norm === 'paused_resumable') return { label: 'RESUMABLE', tone: 'warn' };
  if (norm === 'paused_approval' || norm === 'paused_browser_takeover') {
    return { label: norm === 'paused_browser_takeover' ? 'BROWSER CONTROL' : 'APPROVAL PAUSED', tone: 'warn' };
  }
  if (norm === 'completed') return { label: 'COMPLETED', tone: 'ok' };
  if (norm === 'budget_exceeded') return { label: 'STEP BUDGET', tone: 'warn' };
  if (norm === 'cancelled') return { label: 'CANCELLED', tone: '' };
  return { label: 'FAILED', tone: 'err' };
}
