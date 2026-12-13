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

export const SANDBOX_MODES = new Set(['cloud_vm', 'browser_tier0']);
export const DEFAULT_SANDBOX_MODE = 'cloud_vm';
export const DEFAULT_MAX_RUN_STEPS = 16;
export const MAX_ALLOWED_RUN_STEPS = 24;
export const DEFAULT_RUN_SLICE_ROUNDS = 2;
export const DEFAULT_WORKER_ALARM_DELAY_MS = 50;

const ALLOWED_TRANSITIONS = new Map([
  ['queued', new Set(['running', 'cancelled', 'failed'])],
  ['running', new Set(['running', 'paused_approval', 'paused_browser_takeover', 'completed', 'failed', 'cancelled', 'budget_exceeded'])],
  ['paused_approval', new Set(['running', 'cancelled', 'failed'])],
  ['paused_browser_takeover', new Set(['running', 'cancelled', 'failed'])],
  ['completed', new Set([])],
  ['failed', new Set([])],
  ['cancelled', new Set([])],
  ['budget_exceeded', new Set([])],
]);

export function normalizeSandboxMode(raw = '') {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'browser_tier0' || clean === 'tier0' || clean === 'wasm' || clean === 'browser') {
    return 'browser_tier0';
  }
  return 'cloud_vm';
}

export function normalizeRunState(raw = '') {
  const clean = String(raw || '').trim().toLowerCase();
  return AGENT_RUN_STATES.includes(clean) ? clean : 'queued';
}

export function isTerminalRunState(state = '') {
  return TERMINAL_RUN_STATES.has(normalizeRunState(state));
}

export function canTransitionRunState(fromState = 'queued', toState = 'running') {
  const from = normalizeRunState(fromState);
  const to = normalizeRunState(toState);
  if (from === to) return true;
  const allowed = ALLOWED_TRANSITIONS.get(from);
  return Boolean(allowed && allowed.has(to));
}

export function clampMaxRunSteps(raw, fallback = DEFAULT_MAX_RUN_STEPS) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(4, Math.min(MAX_ALLOWED_RUN_STEPS, Math.round(num)));
}

export function clampSliceRounds(raw, fallback = DEFAULT_RUN_SLICE_ROUNDS) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(8, Math.round(num)));
}

/**
 * Determine whether another execution slice should be scheduled or budget is exhausted.
 */
export function planNextRunSlice({
  currentRound = 0,
  maxSteps = DEFAULT_MAX_RUN_STEPS,
  sliceRounds = DEFAULT_RUN_SLICE_ROUNDS,
  roundsExecutedInSlice = 0,
} = {}) {
  const clampedMax = clampMaxRunSteps(maxSteps);
  const nextRound = Math.max(0, Number(currentRound) || 0);
  if (nextRound >= clampedMax) {
    return {
      shouldContinue: false,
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

export function normalizeRunStepRecord(raw = {}, fallbackSeq = 1) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const seq = Math.max(1, Math.round(Number(obj.seq || fallbackSeq) || 1));
  return {
    seq,
    kind: String(obj.kind || 'step').slice(0, 32),
    round: Math.max(0, Math.round(Number(obj.round || 0) || 0)),
    toolName: String(obj.toolName || obj.name || '').slice(0, 80),
    status: String(obj.status || 'done').slice(0, 32),
    summary: String(obj.summary || '').slice(0, 320),
    durationMs: Math.max(0, Math.round(Number(obj.durationMs || 0) || 0)),
    createdAt: String(obj.createdAt || new Date().toISOString()),
  };
}

export function formatRunStatusBadge(state = 'queued') {
  const norm = normalizeRunState(state);
  if (norm === 'running') return { label: 'RUNNING', tone: 'ok' };
  if (norm === 'queued') return { label: 'QUEUED', tone: 'warn' };
  if (norm === 'paused_approval' || norm === 'paused_browser_takeover') {
    return { label: norm === 'paused_browser_takeover' ? 'BROWSER CONTROL' : 'APPROVAL PAUSED', tone: 'warn' };
  }
  if (norm === 'completed') return { label: 'COMPLETED', tone: 'ok' };
  if (norm === 'budget_exceeded') return { label: 'STEP BUDGET', tone: 'warn' };
  if (norm === 'cancelled') return { label: 'CANCELLED', tone: '' };
  return { label: 'FAILED', tone: 'err' };
}
