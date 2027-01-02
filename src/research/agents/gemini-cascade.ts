import {
  classifyRoundStepRole,
  createCscrRouter,
} from "./cascade-routers.js";
import {
  computeQuotaPressureSnapshot,
  type QuotaPressureSnapshot,
} from "./quota-pressure.js";
import {
  accumulateUsageMetadata,
  detectProviderForModel,
} from "./gemini-usage.js";
import { logSwallowed } from "../error-log.js";

export {
  computeQuotaPressureSnapshot,
  type QuotaPressureSnapshot,
  accumulateUsageMetadata,
  detectProviderForModel,
};



export const DEFAULT_PRIMARY_TEXT_MODEL = 'gemini-helium';

export const DEFAULT_FALLBACK_TEXT_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

export const FREE_TEXT_MODELS = [
  DEFAULT_PRIMARY_TEXT_MODEL,
  ...DEFAULT_FALLBACK_TEXT_MODELS,
];

export const INTERACTIVE_FAST_TEXT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  DEFAULT_PRIMARY_TEXT_MODEL,
];

export const DEFAULT_INTERACTIVE_ATTEMPT_TIMEOUT_MS = 12_000;
export const DEFAULT_FRONTIER_ATTEMPT_TIMEOUT_MS = 35_000;
export const MIN_THINKING_OUTPUT_TOKENS = 256;

export function getInteractiveFastPathModels(skippedModels?: Set<string> | Iterable<string>): string[] {
  const skip = toIterableSet(skippedModels);
  const healthy = INTERACTIVE_FAST_TEXT_MODELS.filter(m => !skip.has(m));
  return healthy.length > 0 ? healthy : [...INTERACTIVE_FAST_TEXT_MODELS];
}

const XHIGH_CAPABLE_MODELS: readonly string[] = Object.freeze([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-helium',
]);

export function isFreeTierGeminiModel(model: string): boolean {
  const clean = String(model || '').trim().toLowerCase();
  return FREE_TEXT_MODELS.includes(clean);
}

function splitKeyValues(raw: unknown): string[] {
  return String(raw || '')
    .split(/[\r\n,;]+/)
    .map(part => part.trim().replace(/^['"]+|['"]+$/g, '').trim())
    .filter(Boolean);
}

export function isVertexExpressKey(apiKey: string): boolean {
  return String(apiKey || '').trim().startsWith('AQ.');
}

export function resolveThinkingLevelForModel(requestedLevel: string, model: string): string {
  return resolveThinkingPolicyForModel(requestedLevel, model).effectiveLevel;
}

export function resolveThinkingPolicyForModel(requestedLevel: string, model: string): {
  requestedLevel: string;
  effectiveLevel: string;
  adjusted: boolean;
  reason: string;
} {
  const upper = String(requestedLevel || 'HIGH').trim().toUpperCase();
  const normalized = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(upper)
    ? upper
    : 'HIGH';
  const targetModel = String(model || '').trim().toLowerCase();
  if (normalized === 'XHIGH' && !XHIGH_CAPABLE_MODELS.includes(targetModel)) {
    return {
      requestedLevel: normalized,
      effectiveLevel: 'HIGH',
      adjusted: true,
      reason: 'xhigh_clamped_to_high',
    };
  }
  if (normalized === 'MINIMAL' && /^gemini-4-/.test(targetModel)) {
    return {
      requestedLevel: normalized,
      effectiveLevel: 'LOW',
      adjusted: true,
      reason: 'minimal_upgraded_to_low_for_frontier_model',
    };
  }
  return {
    requestedLevel: normalized,
    effectiveLevel: normalized,
    adjusted: false,
    reason: 'exact',
  };
}

/**
 * Guard against thinking-token starvation on short outputs (e.g., maxOutputTokens: 16 returning text: "").
 * For short MINIMAL/LOW classifier or probe calls on Flash/Flash-Lite, disables thinking budget (0).
 * Otherwise enforces a minimum output token floor so visible answer tokens are not starved.
 */
export function resolveThinkingConfigForModel({
  requestedLevel = 'HIGH',
  model = DEFAULT_PRIMARY_TEXT_MODEL,
  maxOutputTokens,
  shortTask = false,
}: {
  requestedLevel?: string;
  model?: string;
  maxOutputTokens?: number;
  shortTask?: boolean;
} = {}): {
  thinkingLevel: string;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  adjusted: boolean;
  reason: string;
} {
  const policy = resolveThinkingPolicyForModel(requestedLevel, model);
  const cleanModel = String(model || '').trim().toLowerCase();
  const isFlashFamily = /flash/.test(cleanModel) && cleanModel !== 'gemini-helium' && !/^gemini-4-/.test(cleanModel);
  const rawMax = maxOutputTokens !== undefined && maxOutputTokens !== null ? Number(maxOutputTokens) : NaN;
  const hasExplicitMax = Number.isFinite(rawMax) && rawMax > 0;
  const isShortCall = shortTask || (hasExplicitMax && rawMax <= 64);

  if (isShortCall && isFlashFamily && (policy.effectiveLevel === 'MINIMAL' || policy.effectiveLevel === 'LOW')) {
    return {
      thinkingLevel: policy.effectiveLevel,
      thinkingBudget: 0,
      ...(hasExplicitMax ? { maxOutputTokens: Math.round(rawMax) } : {}),
      adjusted: true,
      reason: 'thinking_disabled_for_short_flash_call',
    };
  }

  if (hasExplicitMax && rawMax < MIN_THINKING_OUTPUT_TOKENS && policy.effectiveLevel !== 'MINIMAL') {
    return {
      thinkingLevel: policy.effectiveLevel,
      maxOutputTokens: MIN_THINKING_OUTPUT_TOKENS,
      adjusted: true,
      reason: 'max_output_tokens_floored_for_thinking',
    };
  }

  return {
    thinkingLevel: policy.effectiveLevel,
    ...(hasExplicitMax ? { maxOutputTokens: Math.round(rawMax) } : {}),
    adjusted: policy.adjusted,
    reason: policy.reason,
  };
}

export function collectGeminiApiKeys(env: Record<string, unknown> = {}): string[] {
  const src = env || {};
  const ordered: string[] = [];

  for (const baseName of ['GEMINI_API_KEY', 'GEMINI_API_KEYS']) {
    if (src[baseName]) {
      ordered.push(...splitKeyValues(src[baseName]));
    }
  }

  const numbered: Array<[number, unknown]> = [];
  for (const [k, v] of Object.entries(src)) {
    const match = /^GEMINI_API_KEY_(\d+)$/.exec(k);
    if (match && v) {
      numbered.push([Number(match[1]), v]);
    }
  }
  numbered.sort((a, b) => a[0] - b[0]);
  for (const [, v] of numbered) {
    ordered.push(...splitKeyValues(v));
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const key of ordered) {
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(key);
    }
  }
  return deduped;
}

interface GeminiErrorShape {
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
  statusText?: unknown;
  message?: unknown;
  name?: unknown;
}

export function unwrapGeminiError(err: unknown): {
  code: number;
  statusText: string;
  message: string;
  errName: string;
} {
  const e = err && typeof err === 'object' ? (err as GeminiErrorShape) : null;
  let code = Number(e?.status ?? e?.statusCode ?? e?.code ?? 0) || 0;
  let statusText = String(e?.statusText || '').trim();
  let message = String(e?.message || (typeof err === 'string' ? err : '') || '').trim();
  const errName = String(e?.name || '').trim();

  for (let depth = 0; depth < 4 && message; depth++) {
    const trimmed = message.trim();
    const braceIdx = trimmed.indexOf('{');
    if (!trimmed.startsWith('{') && braceIdx === -1) break;
    const candidate = trimmed.startsWith('{') ? trimmed : trimmed.slice(braceIdx);
    try {
      const parsed = JSON.parse(candidate);
      const inner = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
      if (inner && typeof inner === 'object') {
        if (!code && Number(inner.code)) code = Number(inner.code);
        if (!statusText && typeof inner.status === 'string') statusText = inner.status.trim();
        if (typeof inner.message === 'string' && inner.message.trim() && inner.message.trim() !== message) {
          message = inner.message.trim();
          continue;
        }
      }
    } catch (parseErr) {
      logSwallowed('gemini-cascade:unwrapGeminiError', parseErr);
      break;
    }
    break;
  }

  if (!code) {
    const m = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (m) code = Number(m[1]);
  }

  if (!message && errName) {
    message = errName;
  }

  return { code, statusText, message, errName };
}

export function formatGeminiError(err: unknown, fallback = 'Gemini request failed'): string {
  const { code, message } = unwrapGeminiError(err);
  if (!message) return fallback;
  if (code) {
    return /^Gemini\s*\(\d+\):/i.test(message) ? message : `Gemini (${code}): ${message}`;
  }
  return message;
}

export function isModelUnavailableError(err: unknown): boolean {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if (code === 404 || statusText.toUpperCase() === 'NOT_FOUND') return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  return /(is not found|not found for api version|model not found|not supported for generatecontent|no longer available|deprecated)/.test(
    combined
  );
}

export function isTransientModelError(err: unknown): boolean {
  if (!err) return false;
  const { code, statusText, message, errName } = unwrapGeminiError(err);
  if ([429, 500, 502, 503, 504].includes(code)) return true;
  if (errName === 'TimeoutError' || errName === 'AbortError') return true;
  const combined = `${errName} ${statusText} ${message}`.toLowerCase();
  return /(unavailable|high demand|spikes in demand|overloaded|temporarily|try again|resource_exhausted|quota|rate limit|too many requests|service unavailable|deadline exceeded|etimedout|econnreset|timed out|timeout|aborted)/.test(
    combined
  );
}

export function isModelWideOverloadError(err: unknown): boolean {
  if (!err) return false;
  const { code, statusText, message, errName } = unwrapGeminiError(err);
  if (code === 503 || code === 504 || code === 20 || errName === 'TimeoutError' || errName === 'AbortError') {
    return true;
  }
  const combined = `${errName} ${statusText} ${message}`.toLowerCase();
  return /(unavailable|high demand|spikes in demand|overloaded|timed out|timeout|aborted|service unavailable|deadline exceeded)/.test(
    combined
  );
}

export function isKeyAuthOrDisabledError(err: unknown): boolean {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if (code === 401 || code === 403) return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  if (
    code === 400 &&
    /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)
  ) {
    return true;
  }
  return /(permission_denied|unauthenticated|api key not valid|api_key_invalid|expired|service_disabled|has not been used in project|is disabled)/.test(
    combined
  );
}

export function shouldRotateGeminiKey(err: unknown): boolean {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if ([401, 403, 429, 500, 502, 503, 504].includes(code)) return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  if (
    code === 400 &&
    /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)
  ) {
    return true;
  }
  return /(resource_exhausted|quota|rate limit|429|503|unavailable|high demand|overloaded|permission_denied|unauthenticated|api key not valid|api_key_invalid|expired)/.test(
    combined
  );
}

export interface CascadeAttemptStep {
  model: string;
  isFallbackModel: boolean;
  isFallback: boolean;
  idx: number;
  apiKey: string;
  delayMs: number;
  proactiveRouted?: boolean;
  requestedPrimaryModel?: string;
  [key: string]: unknown;
}

export interface BuildTextModelAttemptSequenceOptions {
  keys?: string[];
  workerOffset?: number;
  preferredKeyIndex?: number;
  primaryModel?: string;
  fallbackModels?: string[];
  fallbackModel?: string;
  skippedModels?: Set<string> | Iterable<string>;
  cooldownPairs?: Set<string> | Iterable<string>;
  disabledKeys?: Set<number> | Iterable<number>;
  retrySingleKeyPrimary?: boolean;
}

function toIterableSet<T>(raw: Set<T> | Iterable<T> | null | undefined): Set<T> {
  if (raw instanceof Set) return new Set<T>(raw);
  if (raw != null && typeof raw !== 'string' && typeof (raw as Iterable<T>)[Symbol.iterator] === 'function') {
    return new Set<T>(Array.from(raw));
  }
  return new Set<T>();
}

export function buildTextModelAttemptSequence({
  keys = [],
  workerOffset = 0,
  preferredKeyIndex = 0,
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels,
  fallbackModel,
  skippedModels,
  cooldownPairs,
  disabledKeys,
  retrySingleKeyPrimary = true,
}: BuildTextModelAttemptSequenceOptions = {}): CascadeAttemptStep[] {
  const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
  const n = list.length;
  if (!n) return [];

  const skipSet = toIterableSet(skippedModels);
  const cooldownSet = toIterableSet(cooldownPairs);
  const disabledSet = toIterableSet(disabledKeys);

  const stepOffset = Number.isInteger(workerOffset) && workerOffset > 0 ? workerOffset : 0;
  const prefIdx = Number.isInteger(preferredKeyIndex) && preferredKeyIndex >= 0 ? preferredKeyIndex : 0;
  const start = (((prefIdx + stepOffset) % n) + n) % n;
  const ordered: Array<{ idx: number; apiKey: string }> = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    ordered.push({ idx, apiKey: list[idx] });
  }

  const orderKeysForModel = (candidates: Array<{ idx: number; apiKey: string }>, modelName: string) => {
    if ((!cooldownSet.size && !disabledSet.size) || candidates.length <= 1) return candidates;
    const healthy: Array<{ idx: number; apiKey: string }> = [];
    const cooling: Array<{ idx: number; apiKey: string }> = [];
    const disabled: Array<{ idx: number; apiKey: string }> = [];
    for (const c of candidates) {
      if (disabledSet.has(c.idx)) {
        disabled.push(c);
      } else if (cooldownSet.has(`${modelName}:${c.idx}`)) {
        cooling.push(c);
      } else {
        healthy.push(c);
      }
    }
    const active = healthy.concat(cooling);
    return active.length > 0 ? active : disabled;
  };

  const cleanPrimaryModel = String(primaryModel || DEFAULT_PRIMARY_TEXT_MODEL).trim() || DEFAULT_PRIMARY_TEXT_MODEL;

  const attempts: CascadeAttemptStep[] = [];
  const primaryOrdered = orderKeysForModel(ordered, cleanPrimaryModel);
  const primaryAttempts: CascadeAttemptStep[] = [];
  for (let i = 0; i < primaryOrdered.length; i++) {
    primaryAttempts.push({
      model: cleanPrimaryModel,
      isFallbackModel: false,
      isFallback: false,
      idx: primaryOrdered[i].idx,
      apiKey: primaryOrdered[i].apiKey,
      delayMs: i === 0 ? 0 : 40,
    });
  }
  let resolvedFallbacks: string[];
  if (Array.isArray(fallbackModels)) {
    resolvedFallbacks = fallbackModels;
  } else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
    resolvedFallbacks = [fallbackModel.trim()];
  } else {
    resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
  }

  const fallbackAttempts: CascadeAttemptStep[] = [];
  const seenModels = new Set<string>([cleanPrimaryModel]);
  for (const rawModel of resolvedFallbacks) {
    const model = String(rawModel || '').trim();
    if (!model || seenModels.has(model) || skipSet.has(model)) continue;
    seenModels.add(model);
    const modelKeys = orderKeysForModel(ordered, model);
    for (let i = 0; i < modelKeys.length; i++) {
      fallbackAttempts.push({
        model,
        isFallbackModel: true,
        isFallback: true,
        idx: modelKeys[i].idx,
        apiKey: modelKeys[i].apiKey,
        delayMs: i === 0 ? 120 : 180,
      });
    }
  }

  if (n === 1 && (retrySingleKeyPrimary || fallbackAttempts.length === 0)) {
    primaryAttempts.push({
      model: cleanPrimaryModel,
      isFallbackModel: false,
      isFallback: false,
      idx: primaryOrdered[0].idx,
      apiKey: primaryOrdered[0].apiKey,
      delayMs: 350,
    });
  }

  const shouldSkipPrimary = skipSet.has(cleanPrimaryModel) && fallbackAttempts.length > 0;
  if (!shouldSkipPrimary) {
    attempts.push(...primaryAttempts);
  }
  attempts.push(...fallbackAttempts);

  return attempts;
}

export function findNextCascadeIndex(
  attempts: CascadeAttemptStep[],
  currentPos: number,
  err: unknown,
  failedKeyIndices: Set<number> | number[] | null = null
): number {
  if (!Array.isArray(attempts) || currentPos < 0 || currentPos >= attempts.length) {
    return -1;
  }
  const step = attempts[currentPos];
  const unavailable = isModelUnavailableError(err);
  const overload = isModelWideOverloadError(err);
  const transient = isTransientModelError(err);
  const rotatable = shouldRotateGeminiKey(err);
  const authDisabled = isKeyAuthOrDisabledError(err);
  const failedSet =
    failedKeyIndices instanceof Set
      ? failedKeyIndices
      : Array.isArray(failedKeyIndices)
        ? new Set(failedKeyIndices)
        : null;

  if (!unavailable && !transient && !rotatable) {
    return -1;
  }

  const isKeyAllowed = (candidate: CascadeAttemptStep) => !failedSet || !failedSet.has(candidate.idx);

  if (unavailable) {
    if (isVertexExpressKey(step.apiKey)) {
      const sameModelNonVertex = attempts.findIndex(
        (a, idx) =>
          idx > currentPos &&
          a.model === step.model &&
          !isVertexExpressKey(a.apiKey) &&
          isKeyAllowed(a)
      );
      if (sameModelNonVertex !== -1) return sameModelNonVertex;
    }
    return attempts.findIndex(
      (a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a)
    );
  }

  if (overload) {
    if (!step.isFallbackModel) {
      const sameModelNextKey = attempts.findIndex(
        (a, idx) =>
          idx > currentPos &&
          a.model === step.model &&
          (a.idx !== step.idx || a.apiKey !== step.apiKey) &&
          isKeyAllowed(a)
      );
      if (sameModelNextKey !== -1) return sameModelNextKey;
    }
    return attempts.findIndex(
      (a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a)
    );
  }

  if (authDisabled && failedSet) {
    return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
  }

  if (!transient) {
    return attempts.findIndex(
      (a, idx) => idx > currentPos && a.model === step.model && isKeyAllowed(a)
    );
  }

  // On single-key transient 429/500/502/503/504, skip duplicate same-key/same-model retry when a fallback model exists.
  const distinctCandidate = attempts.findIndex(
    (a, idx) =>
      idx > currentPos &&
      isKeyAllowed(a) &&
      (a.model !== step.model || a.idx !== step.idx || a.apiKey !== step.apiKey)
  );
  if (distinctCandidate !== -1) {
    return distinctCandidate;
  }

  return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
}

/**
 * Shared failure transition for server cascade callers:
 * - Delegates cooldown bookkeeping to `tracker.recordFailure(...)` (preserving primary/fallback/404/403/429 semantics).
 * - On the first model-wide overload (`503`/`504`/timeout) of the primary model, puts the primary model on
 *   cooldown and jumps directly to the next fallback model instead of stalling on remaining keys of the same model.
 * - Falls back to `findNextCascadeIndex` for key-specific errors (`429`/`401`/`403`), `404`, fallback models,
 *   or when no alternate model remains.
 */
export function advanceCascadeOnFailure({
  attempts,
  currentPos,
  err,
  tracker,
  requestDisabledKeys,
  primaryOverloadCooldownTtlMs = 45_000,
}: {
  attempts: CascadeAttemptStep[];
  currentPos: number;
  err: unknown;
  tracker: Pick<
    ReturnType<typeof createCooldownTracker>,
    'recordFailure' | 'markFallbackOverloaded' | 'setPreferredKeyIndex'
  >;
  requestDisabledKeys: Set<number>;
  primaryOverloadCooldownTtlMs?: number;
}): number {
  const step = attempts[currentPos];
  if (!step) return -1;
  tracker.recordFailure(step, err, attempts.slice(currentPos + 1), requestDisabledKeys);

  let nextPos = -1;
  if (!step.isFallbackModel && isModelWideOverloadError(err)) {
    const nextFallbackIdx = attempts.findIndex(
      (a, idx) =>
        idx > currentPos &&
        a.model !== step.model &&
        !requestDisabledKeys.has(a.idx)
    );
    if (nextFallbackIdx !== -1) {
      tracker.markFallbackOverloaded(step.model, primaryOverloadCooldownTtlMs);
      nextPos = nextFallbackIdx;
    }
  }
  if (nextPos === -1) {
    nextPos = findNextCascadeIndex(attempts, currentPos, err, requestDisabledKeys);
  }
  if (nextPos !== -1) {
    tracker.setPreferredKeyIndex(attempts[nextPos].idx);
  }
  return nextPos;
}


/**
 * Stateful cooldown tracker designed to persist via SQLite `runtime_kv_state`
 * across Cloudflare Durable Object alarms/wake-ups and Express restarts.
 */
export interface CooldownTrackerState {
  preferredKeyIndex?: number;
  poolSignature?: string;
  unavailableModels?: Record<string, number>;
  overloadedFallbackModels?: Record<string, number>;
  pairCooldowns?: Record<string, number>;
  disabledKeyCooldowns?: Record<string, number>;
  updatedAtMs?: number;
}

export function createCooldownTracker({
  initialState = null,
  persistFn = null,
  nowFn = () => Date.now(),
  unavailableModelTtlMs = 10 * 60 * 1000,
  overloadCooldownTtlMs = 90 * 1000,
  primaryOverloadCooldownTtlMs = Math.min(overloadCooldownTtlMs, 45 * 1000),
  keyQuotaCooldownTtlMs = 2 * 60 * 1000,
  disabledKeyCooldownTtlMs = 60 * 60 * 1000,
}: {
  initialState?: CooldownTrackerState | null;
  persistFn?: ((state: CooldownTrackerState) => void) | null;
  nowFn?: () => number;
  unavailableModelTtlMs?: number;
  overloadCooldownTtlMs?: number;
  primaryOverloadCooldownTtlMs?: number;
  keyQuotaCooldownTtlMs?: number;
  disabledKeyCooldownTtlMs?: number;
} = {}) {
  let preferredKeyIndex = 0;
  let poolSignature = '';
  let sortedPoolSignature = '';
  let lastOrderedKeys: string[] = [];
  const unavailableModels = new Map<string, number>();
  const overloadedFallbackModels = new Map<string, number>();
  const pairCooldowns = new Map<string, number>();
  const disabledKeyCooldowns = new Map<number, number>();

  const pruneMap = <K>(map: Map<K, number>, now: number): boolean => {
    let changed = false;
    for (const [k, exp] of map.entries()) {
      if (!(Number(exp) > now)) {
        map.delete(k);
        changed = true;
      }
    }
    return changed;
  };

  const serialize = () => {
    const now = nowFn();
    pruneMap(unavailableModels, now);
    pruneMap(overloadedFallbackModels, now);
    pruneMap(pairCooldowns, now);
    pruneMap(disabledKeyCooldowns, now);
    return {
      preferredKeyIndex,
      poolSignature,
      unavailableModels: Object.fromEntries(unavailableModels.entries()),
      overloadedFallbackModels: Object.fromEntries(overloadedFallbackModels.entries()),
      pairCooldowns: Object.fromEntries(pairCooldowns.entries()),
      disabledKeyCooldowns: Object.fromEntries(disabledKeyCooldowns.entries()),
      updatedAtMs: now,
    };
  };

  const persist = () => {
    if (typeof persistFn === 'function') {
      try {
        persistFn(serialize());
      } catch (err) {
        logSwallowed('gemini-cascade:persist', err);
      }
    }
  };

  const loadState = (state: unknown) => {
    if (!state || typeof state !== 'object') return;
    const s = state as CooldownTrackerState;
    const now = nowFn();
    if (Number.isInteger(s.preferredKeyIndex) && Number(s.preferredKeyIndex) >= 0) {
      preferredKeyIndex = Number(s.preferredKeyIndex);
    }
    if (typeof s.poolSignature === 'string') {
      poolSignature = s.poolSignature;
      lastOrderedKeys = poolSignature ? poolSignature.split('\n') : [];
      sortedPoolSignature = lastOrderedKeys.length ? [...lastOrderedKeys].sort().join('\n') : '';
    }
    const hydrateMap = <K>(target: Map<K, number>, rawObj: unknown, keyNumeric: boolean) => {
      target.clear();
      if (!rawObj || typeof rawObj !== 'object') return;
      for (const [k, v] of Object.entries(rawObj as Record<string, unknown>)) {
        const exp = Number(v || 0);
        if (!Number.isFinite(exp) || exp <= now) continue;
        if (keyNumeric) {
          const numKey = Number(k);
          if (!Number.isInteger(numKey) || numKey < 0) continue;
          target.set(numKey as K, exp);
        } else {
          target.set(k as K, exp);
        }
      }
    };
    hydrateMap(unavailableModels, s.unavailableModels, false);
    hydrateMap(overloadedFallbackModels, s.overloadedFallbackModels, false);
    hydrateMap(pairCooldowns, s.pairCooldowns, false);
    hydrateMap(disabledKeyCooldowns, s.disabledKeyCooldowns, true);
  };

  if (initialState) loadState(initialState);

  const syncKeys = (keys: string[] = []) => {
    const cleanList = Array.isArray(keys) ? keys : [];
    const sig = cleanList.join('\n');
    if (sig === poolSignature) return;

    const nextSortedSig = [...cleanList].sort().join('\n');
    const oldIndexByKey = new Map<string, number[]>();
    for (let oldIdx = 0; oldIdx < lastOrderedKeys.length; oldIdx++) {
      const key = lastOrderedKeys[oldIdx];
      let bucket = oldIndexByKey.get(key);
      if (!bucket) {
        bucket = [];
        oldIndexByKey.set(key, bucket);
      }
      bucket.push(oldIdx);
    }
    const cursorByKey = new Map<string, number>();
    const oldToNewIdx = new Map<number, number>();
    for (let newIdx = 0; newIdx < cleanList.length; newIdx++) {
      const key = cleanList[newIdx];
      const bucket = oldIndexByKey.get(key);
      if (!bucket) continue;
      const cursor = cursorByKey.get(key) || 0;
      if (cursor < bucket.length) {
        oldToNewIdx.set(bucket[cursor], newIdx);
        cursorByKey.set(key, cursor + 1);
      }
    }

    const remappedDisabled = Array.from(disabledKeyCooldowns.entries());
    disabledKeyCooldowns.clear();
    for (const [oldIdx, exp] of remappedDisabled) {
      const mapped = oldToNewIdx.get(oldIdx);
      if (mapped !== undefined) disabledKeyCooldowns.set(mapped, exp);
    }
    const remappedPairs = Array.from(pairCooldowns.entries());
    pairCooldowns.clear();
    for (const [pairKey, exp] of remappedPairs) {
      const sep = pairKey.lastIndexOf(':');
      if (sep === -1) continue;
      const model = pairKey.slice(0, sep);
      const oldIdx = Number(pairKey.slice(sep + 1));
      const mapped = oldToNewIdx.get(oldIdx);
      if (mapped !== undefined) pairCooldowns.set(`${model}:${mapped}`, exp);
    }

    const isSamePoolReorder =
      sortedPoolSignature &&
      nextSortedSig === sortedPoolSignature &&
      lastOrderedKeys.length === cleanList.length &&
      cleanList.length > 0;

    if (isSamePoolReorder) {
      preferredKeyIndex = oldToNewIdx.get(preferredKeyIndex) ?? 0;
    } else {
      preferredKeyIndex = oldToNewIdx.get(preferredKeyIndex) ?? 0;
      if (cleanList.length > 0 && preferredKeyIndex >= cleanList.length) {
        preferredKeyIndex = 0;
      }
      sortedPoolSignature = nextSortedSig;
    }

    // Always preserve model-wide cooldowns (unavailableModels / overloadedFallbackModels)
    // across key-list updates so newly added keys do not immediately re-probe known-dead models.
    poolSignature = sig;
    lastOrderedKeys = [...cleanList];
    persist();
  };

  const getSkippedModels = (): Set<string> => {
    const now = nowFn();
    const skipped = new Set<string>();
    let changed = pruneMap(unavailableModels, now);
    changed = pruneMap(overloadedFallbackModels, now) || changed;
    for (const k of unavailableModels.keys()) skipped.add(k);
    for (const k of overloadedFallbackModels.keys()) skipped.add(k);
    if (changed) persist();
    return skipped;
  };

  const getCooldownPairs = (): Set<string> => {
    const now = nowFn();
    const changed = pruneMap(pairCooldowns, now);
    if (changed) persist();
    return new Set(pairCooldowns.keys());
  };

  const getDisabledKeySet = (keys: string[] | null = null): Set<number> => {
    if (Array.isArray(keys)) syncKeys(keys);
    const now = nowFn();
    const changed = pruneMap(disabledKeyCooldowns, now);
    if (changed) persist();
    return new Set(disabledKeyCooldowns.keys());
  };

  const markKeyDisabled = (idx: number) => {
    if (!Number.isInteger(idx) || idx < 0) return;
    disabledKeyCooldowns.set(idx, nowFn() + disabledKeyCooldownTtlMs);
    persist();
  };

  const clearKeyDisabled = (idx: number) => {
    if (!Number.isInteger(idx) || idx < 0) return;
    if (disabledKeyCooldowns.delete(idx)) {
      persist();
    }
  };

  const markPairCooldown = (model: string, idx: number) => {
    const cleanModel = String(model || '').trim();
    if (!cleanModel || !Number.isInteger(idx) || idx < 0) return;
    pairCooldowns.set(`${cleanModel}:${idx}`, nowFn() + keyQuotaCooldownTtlMs);
    persist();
  };

  const markModelUnavailable = (model: string) => {
    const cleanModel = String(model || '').trim();
    if (!cleanModel) return;
    unavailableModels.set(cleanModel, nowFn() + unavailableModelTtlMs);
    persist();
  };

  const markFallbackOverloaded = (model: string, ttlMs = overloadCooldownTtlMs) => {
    const cleanModel = String(model || '').trim();
    if (!cleanModel) return;
    const rawTtl = Number(ttlMs);
    const boundedTtl = Number.isFinite(rawTtl) && rawTtl > 0
      ? Math.max(1000, Math.min(24 * 60 * 60 * 1000, Math.round(rawTtl)))
      : overloadCooldownTtlMs;
    overloadedFallbackModels.set(cleanModel, nowFn() + boundedTtl);
    persist();
  };

  const markSuccess = (idx: number) => {
    let changed = false;
    if (Number.isInteger(idx) && idx >= 0) {
      if (disabledKeyCooldowns.delete(idx)) changed = true;
      if (preferredKeyIndex !== idx) {
        preferredKeyIndex = idx;
        changed = true;
      }
    }
    if (changed) persist();
  };

  const setPreferredKeyIndex = (idx: number) => {
    if (!Number.isInteger(idx) || idx < 0) return;
    if (preferredKeyIndex !== idx) {
      preferredKeyIndex = idx;
      persist();
    }
  };

  const recordFailure = (
    step: CascadeAttemptStep,
    err: unknown,
    remainingAttempts: CascadeAttemptStep[] = [],
    requestDisabledKeys: Set<number> | null = null
  ) => {
    if (!step) return;
    if (isModelUnavailableError(err)) {
      const hasNonVertexSameModel = remainingAttempts.some(
        a =>
          a.model === step.model &&
          !isVertexExpressKey(a.apiKey) &&
          !(requestDisabledKeys && requestDisabledKeys.has(a.idx))
      );
      if (!isVertexExpressKey(step.apiKey) || !hasNonVertexSameModel) {
        markModelUnavailable(step.model);
      }
    } else if (isKeyAuthOrDisabledError(err)) {
      markKeyDisabled(step.idx);
      if (requestDisabledKeys) requestDisabledKeys.add(step.idx);
    } else if (isModelWideOverloadError(err)) {
      if (step.isFallbackModel) {
        markFallbackOverloaded(step.model, overloadCooldownTtlMs);
      } else {
        const hasAlternateKeyForPrimary = remainingAttempts.some(
          a =>
            a.model === step.model &&
            (a.idx !== step.idx || a.apiKey !== step.apiKey) &&
            !(requestDisabledKeys && requestDisabledKeys.has(a.idx))
        );
        const hasFallbackModel = remainingAttempts.some(
          a =>
            a.model !== step.model &&
            !(requestDisabledKeys && requestDisabledKeys.has(a.idx))
        );
        if (!hasAlternateKeyForPrimary && hasFallbackModel) {
          markFallbackOverloaded(step.model, primaryOverloadCooldownTtlMs);
        }
      }
    } else if (shouldRotateGeminiKey(err)) {
      markPairCooldown(step.model, step.idx);
    }
  };

  return {
    syncKeys,
    loadState,
    toJSON: serialize,
    getPreferredKeyIndex: () => preferredKeyIndex,
    setPreferredKeyIndex,
    getSkippedModels,
    getCooldownPairs,
    getDisabledKeySet,
    markKeyDisabled,
    clearKeyDisabled,
    markPairCooldown,
    markModelUnavailable,
    markFallbackOverloaded,
    markSuccess,
    recordFailure,
  };
}

export interface PlanProactiveCascadeOptions extends BuildTextModelAttemptSequenceOptions {
  routingMode?: 'auto' | 'deterministic' | 'adaptive';
  latencyMode?: 'default' | 'interactive' | 'background_quality';
  pinPrimaryModel?: boolean;
  banditRouter?: ReturnType<typeof import('./cascade-routers.js').createPilotBanditRouter> | null;
  cscrRouter?: ReturnType<typeof createCscrRouter> | null;
  enableStepRoleRouting?: boolean;
  routingContext?: ReturnType<typeof import('./cascade-routers.js').extractRoutingContextVector> | null;
  qbatFeatures?: Record<string, unknown> | null;
  taskQuery?: string;
  round?: number;
  isFinalSynthesis?: boolean;
  hasToolResults?: boolean;
  promptChars?: number;
  toolCount?: number;
  threadRole?: string;
  quotaSummary?: Record<string, unknown> | null;
  quotaToday?: Record<string, unknown> | null;
  activeContents?: unknown[];
  traceSteps?: unknown[];
  toolDeclarations?: unknown[];
}

interface CascadeRoutingDecisionShape {
  selectedModel?: string;
  orderedModels?: string[];
  switchedFromPrimary?: boolean;
  decisionReason?: string;
  hardnessScore?: number;
  quotaPressure?: number;
  effectiveDual?: number;
  stepRole?: string | null;
  cscrMargin?: number;
  [key: string]: unknown;
}

/**
 * Lean single-user deterministic cascade policy (replaces online LinUCB/CSCR math on hot path).
 * - Preserves frontier/primary for final synthesis, planning, code tasks, or error recovery (unless quota is nearly exhausted).
 * - Routes routine intermediate tool-output/JSON parsing rounds to the fast fallback when available.
 */
export function selectDeterministicModelCascade({
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  skippedModels,
  round = 0,
  isFinalSynthesis = false,
  hasToolResults = false,
  quotaPressure = 0,
  stepRole = null,
  hasErrorSignal = false,
  latencyMode = 'default',
  pinPrimaryModel = false,
}: {
  primaryModel?: string;
  fallbackModels?: string[];
  skippedModels?: unknown;
  round?: number;
  isFinalSynthesis?: boolean;
  hasToolResults?: boolean;
  quotaPressure?: number;
  stepRole?: string | null;
  hasErrorSignal?: boolean;
  latencyMode?: 'default' | 'interactive' | 'background_quality';
  pinPrimaryModel?: boolean;
}) {
  const skipped = new Set<string>(
    Array.from(toIterableSet(skippedModels as Set<unknown> | Iterable<unknown> | null | undefined)).map((m) => String(m))
  );
  const allCandidates = Array.from(new Set([primaryModel, ...fallbackModels].filter(Boolean)));
  const available = allCandidates.filter((m) => !skipped.has(m));
  const pool = available.length > 0 ? available : allCandidates;
  const liteCandidate =
    pool.find((m) => m !== primaryModel && /flash-lite/i.test(m)) ||
    pool.find((m) => m !== primaryModel) ||
    primaryModel;

  const normalizedRole =
    stepRole ||
    (isFinalSynthesis
      ? 'aggregation_synthesis'
      : hasErrorSignal
        ? 'error_recovery'
        : hasToolResults && round > 0
          ? 'tool_output_parsing'
          : 'planning');

  const keepPrimaryPinned = Boolean(pinPrimaryModel || latencyMode === 'background_quality');
  const highQuotaPressure = quotaPressure >= 0.85;
  const primaryIsAlreadyLite = /flash-lite/i.test(primaryModel);
  const interactiveFastFirst = latencyMode === 'interactive' && !isFinalSynthesis && !hasErrorSignal;
  const preferLite =
    !keepPrimaryPinned &&
    !primaryIsAlreadyLite &&
    liteCandidate !== primaryModel &&
    !hasErrorSignal &&
    (highQuotaPressure || interactiveFastFirst || (!isFinalSynthesis && normalizedRole === 'tool_output_parsing'));

  const selectedModel = keepPrimaryPinned
    ? (primaryModel || pool[0])
    : preferLite
      ? liteCandidate
      : (pool.includes(primaryModel) ? primaryModel : pool[0]);
  const orderedModels = [selectedModel, ...pool.filter((m) => m !== selectedModel)];
  const decisionReason = keepPrimaryPinned
    ? 'pinned_primary_background_quality'
    : preferLite
      ? (highQuotaPressure
          ? 'deterministic_quota_conserve'
          : interactiveFastFirst
            ? 'deterministic_interactive_fast_first'
            : 'deterministic_tool_parse_lite')
      : `deterministic_${normalizedRole}`;

  return {
    selectedModel,
    orderedModels,
    switchedFromPrimary: selectedModel !== primaryModel,
    decisionReason,
    stepRole: normalizedRole,
    quotaPressure,
  };
}

/**
 * Proactive Cascade Planner (supports deterministic single-user policy or optional bandit/CSCR routers).
 */
export function planProactiveModelCascade({
  keys = [],
  workerOffset = 0,
  preferredKeyIndex = 0,
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels,
  fallbackModel,
  skippedModels,
  cooldownPairs,
  disabledKeys,
  routingMode,
  latencyMode = 'default',
  pinPrimaryModel = false,
  banditRouter = null,
  cscrRouter = null,
  enableStepRoleRouting = false,
  routingContext = null,
  qbatFeatures = null,
  taskQuery = '',
  round = 0,
  isFinalSynthesis = false,
  hasToolResults = false,
  promptChars = 0,
  toolCount = 0,
  threadRole = 'worker',
  quotaSummary = null,
  quotaToday = null,
  activeContents = [],
  traceSteps = [],
  toolDeclarations = [],
}: PlanProactiveCascadeOptions = {}) {
  let resolvedFallbacks: string[];
  if (Array.isArray(fallbackModels)) {
    resolvedFallbacks = fallbackModels;
  } else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
    resolvedFallbacks = [fallbackModel.trim()];
  } else {
    resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
  }

  let selectedPrimary = primaryModel;
  let orderedFallbacks = resolvedFallbacks;
  let routingDecision: CascadeRoutingDecisionShape | null = null;
  let stepRoleInfo: ReturnType<typeof classifyRoundStepRole> | null = null;
  let cscrDecision: ReturnType<ReturnType<typeof createCscrRouter>['routeStep']> | null = null;

  const effectiveRoutingMode =
    pinPrimaryModel || latencyMode === 'background_quality'
      ? 'deterministic'
      : routingMode ??
        (banditRouter || cscrRouter || enableStepRoleRouting ? 'auto' : 'deterministic');

  if (effectiveRoutingMode === 'deterministic' || (effectiveRoutingMode === 'auto' && latencyMode === 'interactive' && !banditRouter && !cscrRouter && !enableStepRoleRouting)) {
    const quotaSnap =
      routingContext?.quotaSnapshot ||
      computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
    const det = selectDeterministicModelCascade({
      primaryModel,
      fallbackModels: resolvedFallbacks,
      skippedModels,
      round,
      isFinalSynthesis,
      hasToolResults,
      quotaPressure: quotaSnap.pressure,
      latencyMode,
      pinPrimaryModel,
    });
    selectedPrimary = det.selectedModel;
    orderedFallbacks = det.orderedModels.slice(1);
    routingDecision = {
      selectedModel: selectedPrimary,
      orderedModels: det.orderedModels,
      switchedFromPrimary: det.switchedFromPrimary,
      decisionReason: det.decisionReason,
      hardnessScore: isFinalSynthesis ? 0.8 : 0.35,
      quotaPressure: quotaSnap.pressure,
      effectiveDual: 0,
      stepRole: det.stepRole,
    };
  } else {
    const useStepRole = Boolean(
      enableStepRoleRouting ||
        (cscrRouter && typeof cscrRouter.routeStep === 'function')
    );

    if (useStepRole) {
      const typedContents = activeContents as NonNullable<Parameters<typeof classifyRoundStepRole>[0]>['activeContents'];
      const typedTraceSteps = traceSteps as NonNullable<Parameters<typeof classifyRoundStepRole>[0]>['traceSteps'];
      stepRoleInfo = classifyRoundStepRole({
        round,
        activeContents: typedContents,
        traceSteps: typedTraceSteps,
        taskQuery,
        qbatFeatures,
        isFinalSynthesis,
        toolDeclarations,
        threadRole,
      });
      const quotaSnap =
        routingContext?.quotaSnapshot ||
        computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
      const cscrInst =
        cscrRouter && typeof cscrRouter.routeStep === 'function'
          ? cscrRouter
          : createCscrRouter();
      cscrDecision = cscrInst.routeStep({
        primaryModel,
        fallbackModels: resolvedFallbacks,
        skippedModels,
        stepRoleInfo,
        round,
        activeContents: typedContents,
        taskQuery,
        qbatFeatures,
        isFinalSynthesis,
        promptChars,
        toolCount: toolCount || (Array.isArray(toolDeclarations) ? toolDeclarations.length : 0),
        quotaPressure: quotaSnap.pressure,
        threadRole,
        toolDeclarations,
      });
    }

    if (banditRouter && typeof banditRouter.selectModelCascade === 'function') {
      routingDecision = banditRouter.selectModelCascade({
        primaryModel,
        fallbackModels: resolvedFallbacks,
        skippedModels,
        routingContext,
        qbatFeatures,
        taskQuery,
        round,
        isFinalSynthesis,
        hasToolResults,
        promptChars,
        toolCount,
        threadRole,
        quotaSummary,
        quotaToday,
        stepRoleInfo,
        cscrDecision,
      });
      if (Array.isArray(routingDecision?.orderedModels) && routingDecision.orderedModels.length > 0) {
        selectedPrimary = routingDecision.orderedModels[0];
        orderedFallbacks = routingDecision.orderedModels.slice(1);
      }
    } else if (cscrDecision && Array.isArray(cscrDecision.orderedModels) && cscrDecision.orderedModels.length > 0) {
      const preferFrontier = Boolean(stepRoleInfo?.forceEscalate || stepRoleInfo?.recommendedTier === 'frontier');
      if (preferFrontier && cscrDecision.orderedModels.includes(primaryModel)) {
        selectedPrimary = primaryModel;
        orderedFallbacks = cscrDecision.orderedModels.filter((m: string) => m !== primaryModel);
      } else if (stepRoleInfo?.allowDowngrade) {
        selectedPrimary = cscrDecision.orderedModels[0];
        orderedFallbacks = cscrDecision.orderedModels.slice(1);
      }
      const orderedModels = [selectedPrimary, ...orderedFallbacks];
      const switchedFromPrimary = selectedPrimary !== primaryModel;
      routingDecision = {
        selectedModel: selectedPrimary,
        orderedModels,
        switchedFromPrimary,
        decisionReason: preferFrontier
          ? (stepRoleInfo?.forceEscalate ? 'router_r1_error_escalation' : `router_r1_${stepRoleInfo?.stepRole || 'frontier'}`)
          : `router_r1_cscr_${stepRoleInfo?.stepRole || 'adaptive'}`,
        hardnessScore: routingContext?.hardnessScore ?? 0.4,
        quotaPressure: routingContext?.quotaPressure ?? 0,
        effectiveDual: 0,
        stepRole: stepRoleInfo?.stepRole || null,
        cscrMargin: cscrDecision.margin,
      };
    }
  }

  const attempts = buildTextModelAttemptSequence({
    keys,
    workerOffset,
    preferredKeyIndex,
    primaryModel: selectedPrimary,
    fallbackModels: orderedFallbacks,
    skippedModels,
    cooldownPairs,
    disabledKeys,
    retrySingleKeyPrimary: latencyMode !== 'interactive',
  });

  if ((routingDecision?.switchedFromPrimary || selectedPrimary !== primaryModel) && attempts.length > 0) {
    for (const a of attempts) {
      a.proactiveRouted = a.model === selectedPrimary;
      a.requestedPrimaryModel = primaryModel;
    }
  }

  return {
    selectedModel: selectedPrimary,
    requestedPrimaryModel: primaryModel,
    orderedModels: routingDecision?.orderedModels || [primaryModel, ...resolvedFallbacks],
    attempts,
    routingDecision,
    stepRole: stepRoleInfo?.stepRole || null,
    stepRoleInfo,
    cscrDecision,
  };
}
