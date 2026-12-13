/**
 * Shared Agent Tool-Loop State Machine for Express (`server.js`) and Cloudflare Worker (`worker.mjs`).
 * Provides:
 * - Deterministic `stableJsonArgs` & `(toolName, stableJsonArgs)` repeat-hash loop detector
 * - Per-round checkpoint builder (`loopContents`, `citedSources`, `taintedReasons`, `round`)
 * - Worker slice execution planner (1-2 rounds per `ctx.waitUntil` slice + 50ms alarm)
 */

import {
  DEFAULT_MAX_RUN_STEPS,
  clampMaxRunSteps,
  clampSliceRounds,
  planNextRunSlice,
} from './run-state-core.mjs';

export const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export const DEFAULT_REPEAT_THRESHOLD = 3;
export const DEFAULT_WORKER_SLICE_ROUNDS = 2;
export const DEFAULT_WORKER_ALARM_DELAY_MS = 50;

/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export function stableJsonArgs(value, { maxStringLen = 2000, maxDepth = 8 } = {}, depth = 0) {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'boolean' || t === 'number') {
    return Number.isFinite(value) || t === 'boolean' ? JSON.stringify(value) : 'null';
  }
  if (t === 'string') {
    const trimmed = value.length > maxStringLen ? value.slice(0, maxStringLen) : value;
    return JSON.stringify(trimmed);
  }
  if (depth >= maxDepth) {
    return JSON.stringify(String(value).slice(0, 200));
  }
  if (Array.isArray(value)) {
    const parts = value.slice(0, 64).map(item => stableJsonArgs(item, { maxStringLen, maxDepth }, depth + 1));
    return `[${parts.join(',')}]`;
  }
  if (t === 'object') {
    const keys = Object.keys(value)
      .filter(k => value[k] !== undefined)
      .sort();
    const parts = [];
    for (const k of keys.slice(0, 64)) {
      parts.push(`${JSON.stringify(k)}:${stableJsonArgs(value[k], { maxStringLen, maxDepth }, depth + 1)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(String(value).slice(0, 200));
}

export function buildToolCallSignature(toolName = '', args = {}) {
  const name = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' ? args : {};
  return `${name}:${stableJsonArgs(safeArgs)}`;
}

export function normalizeRepeatHistory(rawHistory = [], windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS) {
  const cap = Math.max(1, Math.min(10, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .slice(-cap)
    .map(roundSigs =>
      Array.isArray(roundSigs)
        ? roundSigs.map(s => String(s || '').slice(0, 4200)).filter(Boolean).slice(0, 16)
        : []
    )
    .filter(arr => arr.length > 0);
}

/**
 * Inspect whether any `(toolName, stableJsonArgs)` in `calls` has repeated
 * consecutively across the sliding window of the last `windowRounds` rounds
 * (including the current round).
 */
export function evaluateRepeatToolCalls({
  history = [],
  calls = [],
  windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS,
  threshold = DEFAULT_REPEAT_THRESHOLD,
} = {}) {
  const win = Math.max(2, Math.min(8, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
  const reqCount = Math.max(2, Math.min(win, Number(threshold) || DEFAULT_REPEAT_THRESHOLD));
  const prevHistory = normalizeRepeatHistory(history, win);

  const currentSigs = [];
  const toolNameBySig = new Map();
  for (const fc of Array.isArray(calls) ? calls : []) {
    const toolName = String(fc?.name || fc?.toolName || '').trim();
    if (!toolName) continue;
    const sig = buildToolCallSignature(toolName, fc?.args || {});
    currentSigs.push(sig);
    toolNameBySig.set(sig, toolName);
  }

  const nextHistory = [...prevHistory, Array.from(new Set(currentSigs))].slice(-win);
  const counts = new Map();
  for (const roundSet of nextHistory) {
    for (const sig of new Set(roundSet)) {
      counts.set(sig, (counts.get(sig) || 0) + 1);
    }
  }

  let matchedSig = '';
  let matchedCount = 0;
  for (const sig of currentSigs) {
    const count = counts.get(sig) || 0;
    if (count >= reqCount && count > matchedCount) {
      matchedSig = sig;
      matchedCount = count;
    }
  }

  if (!matchedSig) {
    return {
      repeated: false,
      toolName: '',
      signature: '',
      count: 0,
      nextHistory,
      promptMessage: '',
    };
  }

  const toolName = toolNameBySig.get(matchedSig) || matchedSig.split(':')[0] || 'tool';
  return {
    repeated: true,
    toolName,
    signature: matchedSig,
    count: matchedCount,
    nextHistory,
    promptMessage: `Stopped repeated loop: "${toolName}" was invoked with identical arguments across ${matchedCount} consecutive rounds. Review the last error/output or provide updated instructions before retrying.`,
  };
}

export function createRepeatCallDetector({
  windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS,
  threshold = DEFAULT_REPEAT_THRESHOLD,
  initialHistory = [],
} = {}) {
  let history = normalizeRepeatHistory(initialHistory, windowRounds);
  return {
    checkAndRecord(calls = []) {
      const verdict = evaluateRepeatToolCalls({ history, calls, windowRounds, threshold });
      history = verdict.nextHistory;
      return verdict;
    },
    getHistory() {
      return history.map(r => [...r]);
    },
  };
}

function compactContentParts(parts = []) {
  if (!Array.isArray(parts)) return [];
  return parts.map(p => {
    if (!p || typeof p !== 'object') return {};
    const out = {};
    if (typeof p.text === 'string') out.text = p.text.slice(0, 24000);
    if (p.functionCall) out.functionCall = { ...p.functionCall };
    if (p.functionResponse) out.functionResponse = { ...p.functionResponse };
    if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
    if (p.thought !== undefined) out.thought = p.thought;
    return out;
  });
}

export function compactLoopContents(loopContents = [], maxTurns = 36) {
  if (Array.isArray(loopContents)) {
    return loopContents.slice(-Math.max(4, Number(maxTurns) || 36)).map(c => ({
      role: String(c?.role || 'user'),
      parts: compactContentParts(c?.parts || []),
    }));
  }
  if (loopContents && typeof loopContents === 'object' && Array.isArray(loopContents.messages)) {
    return {
      ...loopContents,
      messages: loopContents.messages.slice(-Math.max(4, Number(maxTurns) || 36)).map(c => ({
        role: String(c?.role || 'user'),
        parts: compactContentParts(c?.parts || []),
      })),
    };
  }
  return [];
}

/**
 * Build a portable per-round checkpoint object stored on `jobs` & `agent_runs`
 * after EVERY tool round (so Express restarts and Worker alarms resume from the
 * exact last completed round rather than losing progress).
 */
export function buildLoopCheckpoint({
  jobId = '',
  runId = '',
  kind = 'chat',
  threadId = '',
  targetNodeId = '',
  model = '',
  requestedPrimaryModel = '',
  thinkingLevel = 'HIGH',
  requestedLevel = 'HIGH',
  workerOffset = 0,
  threadRole = 'worker',
  topicScope = '',
  filterEnabled = true,
  enableTools = true,
  allowedConnectors = [],
  systemInstruction = '',
  loopContents = [],
  citedSources = [],
  taintedReasons = [],
  toolCalls = [],
  traceSteps = [],
  addedSources = [],
  recentCallSignatures = [],
  workspaceId = 'default',
  sandboxMode = 'cloud_vm',
  isAutonomous = false,
  isBackground = false,
  round = 0,
  maxRounds = DEFAULT_MAX_RUN_STEPS,
  sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS,
  fallbackModels = [],
  partialText = '',
  updatedAt = '',
} = {}) {
  return {
    version: 2,
    jobId: String(jobId || ''),
    runId: String(runId || ''),
    kind: kind === 'synthesize' ? 'synthesize' : 'chat',
    threadId: String(threadId || ''),
    targetNodeId: String(targetNodeId || ''),
    model: String(model || requestedPrimaryModel || ''),
    requestedPrimaryModel: String(requestedPrimaryModel || model || ''),
    thinkingLevel: String(thinkingLevel || 'HIGH'),
    requestedLevel: String(requestedLevel || thinkingLevel || 'HIGH'),
    workerOffset: Number(workerOffset || 0),
    threadRole: String(threadRole || 'worker'),
    topicScope: String(topicScope || ''),
    filterEnabled: filterEnabled !== false,
    enableTools: enableTools !== false,
    allowedConnectors: Array.isArray(allowedConnectors) ? [...allowedConnectors] : [],
    systemInstruction: String(systemInstruction || '').slice(0, 60_000),
    loopContents: compactLoopContents(loopContents),
    citedSources: Array.isArray(citedSources) ? citedSources.slice(0, 32).map(s => ({ ...s })) : [],
    taintedReasons: Array.isArray(taintedReasons) ? Array.from(new Set(taintedReasons)).slice(0, 24) : [],
    toolCalls: Array.isArray(toolCalls) ? toolCalls.slice(0, 48).map(t => ({ ...t })) : [],
    traceSteps: Array.isArray(traceSteps) ? traceSteps.slice(0, 60).map(s => ({ ...s })) : [],
    addedSources: Array.isArray(addedSources) ? addedSources.slice(0, 32).map(s => ({ ...s })) : [],
    recentCallSignatures: normalizeRepeatHistory(recentCallSignatures),
    workspaceId: String(workspaceId || 'default'),
    sandboxMode: String(sandboxMode || 'cloud_vm'),
    isAutonomous: Boolean(isAutonomous),
    isBackground: Boolean(isBackground),
    round: Math.max(0, Math.round(Number(round) || 0)),
    maxRounds: clampMaxRunSteps(maxRounds),
    sliceRounds: clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS),
    fallbackModels: Array.isArray(fallbackModels) ? [...fallbackModels] : [],
    partialText: String(partialText || '').slice(0, 120_000),
    checkpointedAt: updatedAt || new Date().toISOString(),
  };
}

/**
 * Plan Worker slice execution (defaults to 1-2 rounds per waitUntil slice + 50ms alarm).
 */
export function planWorkerSliceExecution({
  round = 0,
  maxRounds = DEFAULT_MAX_RUN_STEPS,
  roundsExecutedInSlice = 0,
  sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS,
  alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS,
  nowMs = Date.now(),
} = {}) {
  const clampedSlice = Math.max(1, Math.min(2, clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS)));
  const plan = planNextRunSlice({
    currentRound: round,
    maxSteps: maxRounds,
    sliceRounds: clampedSlice,
    roundsExecutedInSlice,
  });
  const delay = Math.max(10, Math.min(5000, Number(alarmDelayMs) || DEFAULT_WORKER_ALARM_DELAY_MS));
  return {
    ...plan,
    sliceRounds: clampedSlice,
    alarmDelayMs: delay,
    nextAlarmAtMs: plan.pauseForSlice ? nowMs + delay : 0,
  };
}
