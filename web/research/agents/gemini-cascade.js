import { classifyRoundStepRole, computeQuotaPressureSnapshot, createCscrRouter, } from "./cascade-routers.js";
import { logSwallowed } from "../error-log.js";
export * from "./cascade-routers.js";
export const DEFAULT_PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_TEXT_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
];
export const FREE_TEXT_MODELS = [
    DEFAULT_PRIMARY_TEXT_MODEL,
    ...DEFAULT_FALLBACK_TEXT_MODELS,
];
const XHIGH_CAPABLE_MODELS = new Set(['gemini-4-hydrogen']);
export function isFreeTierGeminiModel(model) {
    const clean = String(model || '').trim().toLowerCase();
    return FREE_TEXT_MODELS.includes(clean);
}
function splitKeyValues(raw) {
    return String(raw || '')
        .split(/[\r\n,;]+/)
        .map(part => part.trim().replace(/^['"]+|['"]+$/g, '').trim())
        .filter(Boolean);
}
export function isVertexExpressKey(apiKey) {
    return String(apiKey || '').trim().startsWith('AQ.');
}
export function resolveThinkingLevelForModel(requestedLevel, model) {
    const upper = String(requestedLevel || 'HIGH').trim().toUpperCase();
    const normalized = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(upper)
        ? upper
        : 'HIGH';
    const targetModel = String(model || '').trim();
    if (normalized === 'XHIGH' && !XHIGH_CAPABLE_MODELS.has(targetModel)) {
        return 'HIGH';
    }
    if (normalized === 'MINIMAL' && XHIGH_CAPABLE_MODELS.has(targetModel)) {
        return 'LOW';
    }
    return normalized;
}
export function collectGeminiApiKeys(env = {}) {
    const src = env || {};
    const ordered = [];
    for (const baseName of ['GEMINI_API_KEY', 'GEMINI_API_KEYS']) {
        if (src[baseName]) {
            ordered.push(...splitKeyValues(src[baseName]));
        }
    }
    const numbered = [];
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
    const deduped = [];
    const seen = new Set();
    for (const key of ordered) {
        if (!seen.has(key)) {
            seen.add(key);
            deduped.push(key);
        }
    }
    return deduped;
}
export function unwrapGeminiError(err) {
    const e = err && typeof err === 'object' ? err : null;
    let code = Number(e?.status ?? e?.statusCode ?? e?.code ?? 0) || 0;
    let statusText = String(e?.statusText || '').trim();
    let message = String(e?.message || (typeof err === 'string' ? err : '') || '').trim();
    const errName = String(e?.name || '').trim();
    for (let depth = 0; depth < 4 && message; depth++) {
        const trimmed = message.trim();
        const braceIdx = trimmed.indexOf('{');
        if (!trimmed.startsWith('{') && braceIdx === -1)
            break;
        const candidate = trimmed.startsWith('{') ? trimmed : trimmed.slice(braceIdx);
        try {
            const parsed = JSON.parse(candidate);
            const inner = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
            if (inner && typeof inner === 'object') {
                if (!code && Number(inner.code))
                    code = Number(inner.code);
                if (!statusText && typeof inner.status === 'string')
                    statusText = inner.status.trim();
                if (typeof inner.message === 'string' && inner.message.trim() && inner.message.trim() !== message) {
                    message = inner.message.trim();
                    continue;
                }
            }
        }
        catch (parseErr) {
            logSwallowed('gemini-cascade:unwrapGeminiError', parseErr);
            break;
        }
        break;
    }
    if (!code) {
        const m = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
        if (m)
            code = Number(m[1]);
    }
    if (!message && errName) {
        message = errName;
    }
    return { code, statusText, message, errName };
}
export function formatGeminiError(err, fallback = 'Gemini request failed') {
    const { code, message } = unwrapGeminiError(err);
    if (!message)
        return fallback;
    if (code) {
        return /^Gemini\s*\(\d+\):/i.test(message) ? message : `Gemini (${code}): ${message}`;
    }
    return message;
}
export function isModelUnavailableError(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if (code === 404 || statusText.toUpperCase() === 'NOT_FOUND')
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    return /(is not found|not found for api version|model not found|not supported for generatecontent|no longer available|deprecated)/.test(combined);
}
export function isTransientModelError(err) {
    if (!err)
        return false;
    const { code, statusText, message, errName } = unwrapGeminiError(err);
    if ([429, 500, 502, 503, 504].includes(code))
        return true;
    if (errName === 'TimeoutError' || errName === 'AbortError')
        return true;
    const combined = `${errName} ${statusText} ${message}`.toLowerCase();
    return /(unavailable|high demand|spikes in demand|overloaded|temporarily|try again|resource_exhausted|quota|rate limit|too many requests|service unavailable|deadline exceeded|etimedout|econnreset|timed out|timeout|aborted)/.test(combined);
}
export function isModelWideOverloadError(err) {
    if (!err)
        return false;
    const { code, statusText, message, errName } = unwrapGeminiError(err);
    if (code === 503 || code === 504 || errName === 'TimeoutError' || errName === 'AbortError') {
        return true;
    }
    const combined = `${errName} ${statusText} ${message}`.toLowerCase();
    return /(unavailable|high demand|spikes in demand|overloaded|timed out|timeout|service unavailable|deadline exceeded)/.test(combined);
}
export function isKeyAuthOrDisabledError(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if (code === 401 || code === 403)
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    if (code === 400 &&
        /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
        return true;
    }
    return /(permission_denied|unauthenticated|api key not valid|api_key_invalid|expired|service_disabled|has not been used in project|is disabled)/.test(combined);
}
export function shouldRotateGeminiKey(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if ([401, 403, 429, 500, 502, 503, 504].includes(code))
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    if (code === 400 &&
        /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
        return true;
    }
    return /(resource_exhausted|quota|rate limit|429|503|unavailable|high demand|overloaded|permission_denied|unauthenticated|api key not valid|api_key_invalid|expired)/.test(combined);
}
function toIterableSet(raw) {
    if (raw instanceof Set)
        return new Set(raw);
    if (raw != null && typeof raw !== 'string' && typeof raw[Symbol.iterator] === 'function') {
        return new Set(Array.from(raw));
    }
    return new Set();
}
export function buildTextModelAttemptSequence({ keys = [], workerOffset = 0, preferredKeyIndex = 0, primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, } = {}) {
    const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
    const n = list.length;
    if (!n)
        return [];
    const skipSet = toIterableSet(skippedModels);
    const cooldownSet = toIterableSet(cooldownPairs);
    const disabledSet = toIterableSet(disabledKeys);
    const stepOffset = Number.isInteger(workerOffset) && workerOffset > 0 ? workerOffset : 0;
    const prefIdx = Number.isInteger(preferredKeyIndex) && preferredKeyIndex >= 0 ? preferredKeyIndex : 0;
    const start = (((prefIdx + stepOffset) % n) + n) % n;
    const ordered = [];
    for (let i = 0; i < n; i++) {
        const idx = (start + i) % n;
        ordered.push({ idx, apiKey: list[idx] });
    }
    const orderKeysForModel = (candidates, modelName) => {
        if ((!cooldownSet.size && !disabledSet.size) || candidates.length <= 1)
            return candidates;
        const healthy = [];
        const cooling = [];
        const disabled = [];
        for (const c of candidates) {
            if (disabledSet.has(c.idx)) {
                disabled.push(c);
            }
            else if (cooldownSet.has(`${modelName}:${c.idx}`)) {
                cooling.push(c);
            }
            else {
                healthy.push(c);
            }
        }
        const active = healthy.concat(cooling);
        return active.length > 0 ? active : disabled;
    };
    const attempts = [];
    const primaryOrdered = orderKeysForModel(ordered, primaryModel);
    const primaryAttempts = [];
    for (let i = 0; i < primaryOrdered.length; i++) {
        primaryAttempts.push({
            model: primaryModel,
            isFallbackModel: false,
            isFallback: false,
            idx: primaryOrdered[i].idx,
            apiKey: primaryOrdered[i].apiKey,
            delayMs: i === 0 ? 0 : 40,
        });
    }
    if (n === 1) {
        primaryAttempts.push({
            model: primaryModel,
            isFallbackModel: false,
            isFallback: false,
            idx: primaryOrdered[0].idx,
            apiKey: primaryOrdered[0].apiKey,
            delayMs: 350,
        });
    }
    let resolvedFallbacks;
    if (Array.isArray(fallbackModels)) {
        resolvedFallbacks = fallbackModels;
    }
    else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
        resolvedFallbacks = [fallbackModel.trim()];
    }
    else {
        resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
    }
    const fallbackAttempts = [];
    const seenModels = new Set([primaryModel]);
    for (const rawModel of resolvedFallbacks) {
        const model = String(rawModel || '').trim();
        if (!model || seenModels.has(model) || skipSet.has(model))
            continue;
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
    const shouldSkipPrimary = skipSet.has(primaryModel) && fallbackAttempts.length > 0;
    if (!shouldSkipPrimary) {
        attempts.push(...primaryAttempts);
    }
    attempts.push(...fallbackAttempts);
    return attempts;
}
export function findNextCascadeIndex(attempts, currentPos, err, failedKeyIndices = null) {
    if (!Array.isArray(attempts) || currentPos < 0 || currentPos >= attempts.length) {
        return -1;
    }
    const step = attempts[currentPos];
    const unavailable = isModelUnavailableError(err);
    const overload = isModelWideOverloadError(err);
    const transient = isTransientModelError(err);
    const rotatable = shouldRotateGeminiKey(err);
    const authDisabled = isKeyAuthOrDisabledError(err);
    const failedSet = failedKeyIndices instanceof Set
        ? failedKeyIndices
        : Array.isArray(failedKeyIndices)
            ? new Set(failedKeyIndices)
            : null;
    if (!unavailable && !transient && !rotatable) {
        return -1;
    }
    const isKeyAllowed = (candidate) => !failedSet || !failedSet.has(candidate.idx);
    if (unavailable) {
        if (isVertexExpressKey(step.apiKey)) {
            const sameModelNonVertex = attempts.findIndex((a, idx) => idx > currentPos &&
                a.model === step.model &&
                !isVertexExpressKey(a.apiKey) &&
                isKeyAllowed(a));
            if (sameModelNonVertex !== -1)
                return sameModelNonVertex;
        }
        return attempts.findIndex((a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a));
    }
    if (overload) {
        if (!step.isFallbackModel) {
            const sameModelNextKey = attempts.findIndex((a, idx) => idx > currentPos &&
                a.model === step.model &&
                (a.idx !== step.idx || a.apiKey !== step.apiKey) &&
                isKeyAllowed(a));
            if (sameModelNextKey !== -1)
                return sameModelNextKey;
        }
        return attempts.findIndex((a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a));
    }
    if (authDisabled && failedSet) {
        return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
    }
    if (!transient) {
        return attempts.findIndex((a, idx) => idx > currentPos && a.model === step.model && isKeyAllowed(a));
    }
    return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
}
export function createCooldownTracker({ initialState = null, persistFn = null, nowFn = () => Date.now(), unavailableModelTtlMs = 10 * 60 * 1000, overloadCooldownTtlMs = 90 * 1000, primaryOverloadCooldownTtlMs = Math.min(overloadCooldownTtlMs, 45 * 1000), keyQuotaCooldownTtlMs = 2 * 60 * 1000, disabledKeyCooldownTtlMs = 60 * 60 * 1000, } = {}) {
    let preferredKeyIndex = 0;
    let poolSignature = '';
    let sortedPoolSignature = '';
    let lastOrderedKeys = [];
    const unavailableModels = new Map();
    const overloadedFallbackModels = new Map();
    const pairCooldowns = new Map();
    const disabledKeyCooldowns = new Map();
    const pruneMap = (map, now) => {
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
            }
            catch (err) {
                logSwallowed('gemini-cascade:persist', err);
            }
        }
    };
    const loadState = (state) => {
        if (!state || typeof state !== 'object')
            return;
        const s = state;
        const now = nowFn();
        if (Number.isInteger(s.preferredKeyIndex) && Number(s.preferredKeyIndex) >= 0) {
            preferredKeyIndex = Number(s.preferredKeyIndex);
        }
        if (typeof s.poolSignature === 'string') {
            poolSignature = s.poolSignature;
            lastOrderedKeys = poolSignature ? poolSignature.split('\n') : [];
            sortedPoolSignature = lastOrderedKeys.length ? [...lastOrderedKeys].sort().join('\n') : '';
        }
        const hydrateMap = (target, rawObj, keyNumeric) => {
            target.clear();
            if (!rawObj || typeof rawObj !== 'object')
                return;
            for (const [k, v] of Object.entries(rawObj)) {
                const exp = Number(v || 0);
                if (!Number.isFinite(exp) || exp <= now)
                    continue;
                if (keyNumeric) {
                    const numKey = Number(k);
                    if (!Number.isInteger(numKey) || numKey < 0)
                        continue;
                    target.set(numKey, exp);
                }
                else {
                    target.set(k, exp);
                }
            }
        };
        hydrateMap(unavailableModels, s.unavailableModels, false);
        hydrateMap(overloadedFallbackModels, s.overloadedFallbackModels, false);
        hydrateMap(pairCooldowns, s.pairCooldowns, false);
        hydrateMap(disabledKeyCooldowns, s.disabledKeyCooldowns, true);
    };
    if (initialState)
        loadState(initialState);
    const syncKeys = (keys = []) => {
        const cleanList = Array.isArray(keys) ? keys : [];
        const sig = cleanList.join('\n');
        if (sig === poolSignature)
            return;
        const nextSortedSig = [...cleanList].sort().join('\n');
        if (sortedPoolSignature &&
            nextSortedSig === sortedPoolSignature &&
            lastOrderedKeys.length === cleanList.length &&
            cleanList.length > 0) {
            // Same key pool reordered: remap per-key cooldown indices so cooldowns follow each key.
            const usedOldIndices = new Set();
            const oldToNewIdx = new Map();
            for (let newIdx = 0; newIdx < cleanList.length; newIdx++) {
                const oldIdx = lastOrderedKeys.findIndex((k, idx) => !usedOldIndices.has(idx) && k === cleanList[newIdx]);
                if (oldIdx !== -1) {
                    usedOldIndices.add(oldIdx);
                    oldToNewIdx.set(oldIdx, newIdx);
                }
            }
            const remappedDisabled = Array.from(disabledKeyCooldowns.entries());
            disabledKeyCooldowns.clear();
            for (const [oldIdx, exp] of remappedDisabled) {
                const mapped = oldToNewIdx.get(oldIdx);
                if (mapped !== undefined)
                    disabledKeyCooldowns.set(mapped, exp);
            }
            const remappedPairs = Array.from(pairCooldowns.entries());
            pairCooldowns.clear();
            for (const [pairKey, exp] of remappedPairs) {
                const sep = pairKey.lastIndexOf(':');
                if (sep === -1)
                    continue;
                const model = pairKey.slice(0, sep);
                const oldIdx = Number(pairKey.slice(sep + 1));
                const mapped = oldToNewIdx.get(oldIdx);
                if (mapped !== undefined)
                    pairCooldowns.set(`${model}:${mapped}`, exp);
            }
            preferredKeyIndex = oldToNewIdx.get(preferredKeyIndex) ?? 0;
            poolSignature = sig;
            lastOrderedKeys = [...cleanList];
            persist();
            return;
        }
        disabledKeyCooldowns.clear();
        pairCooldowns.clear();
        overloadedFallbackModels.clear();
        unavailableModels.clear();
        poolSignature = sig;
        sortedPoolSignature = nextSortedSig;
        lastOrderedKeys = [...cleanList];
        if (cleanList.length > 0 && preferredKeyIndex >= cleanList.length) {
            preferredKeyIndex = 0;
        }
        persist();
    };
    const getSkippedModels = () => {
        const now = nowFn();
        const skipped = new Set();
        let changed = pruneMap(unavailableModels, now);
        changed = pruneMap(overloadedFallbackModels, now) || changed;
        for (const k of unavailableModels.keys())
            skipped.add(k);
        for (const k of overloadedFallbackModels.keys())
            skipped.add(k);
        if (changed)
            persist();
        return skipped;
    };
    const getCooldownPairs = () => {
        const now = nowFn();
        const changed = pruneMap(pairCooldowns, now);
        if (changed)
            persist();
        return new Set(pairCooldowns.keys());
    };
    const getDisabledKeySet = (keys = null) => {
        if (Array.isArray(keys))
            syncKeys(keys);
        const now = nowFn();
        const changed = pruneMap(disabledKeyCooldowns, now);
        if (changed)
            persist();
        return new Set(disabledKeyCooldowns.keys());
    };
    const markKeyDisabled = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        disabledKeyCooldowns.set(idx, nowFn() + disabledKeyCooldownTtlMs);
        persist();
    };
    const clearKeyDisabled = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        if (disabledKeyCooldowns.delete(idx)) {
            persist();
        }
    };
    const markPairCooldown = (model, idx) => {
        if (!model || !Number.isInteger(idx) || idx < 0)
            return;
        pairCooldowns.set(`${model}:${idx}`, nowFn() + keyQuotaCooldownTtlMs);
        persist();
    };
    const markModelUnavailable = (model) => {
        if (!model || model === DEFAULT_PRIMARY_TEXT_MODEL || model === 'gemini-3.1-flash-lite')
            return;
        unavailableModels.set(model, nowFn() + unavailableModelTtlMs);
        persist();
    };
    const markFallbackOverloaded = (model, ttlMs = overloadCooldownTtlMs) => {
        if (!model || model === 'gemini-3.1-flash-lite')
            return;
        const rawTtl = Number(ttlMs);
        const boundedTtl = Number.isFinite(rawTtl) && rawTtl > 0
            ? Math.max(1000, Math.min(24 * 60 * 60 * 1000, Math.round(rawTtl)))
            : overloadCooldownTtlMs;
        overloadedFallbackModels.set(model, nowFn() + boundedTtl);
        persist();
    };
    const markSuccess = (idx) => {
        let changed = false;
        if (Number.isInteger(idx) && idx >= 0) {
            if (disabledKeyCooldowns.delete(idx))
                changed = true;
            if (preferredKeyIndex !== idx) {
                preferredKeyIndex = idx;
                changed = true;
            }
        }
        if (changed)
            persist();
    };
    const setPreferredKeyIndex = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        if (preferredKeyIndex !== idx) {
            preferredKeyIndex = idx;
            persist();
        }
    };
    const recordFailure = (step, err, remainingAttempts = [], requestDisabledKeys = null) => {
        if (!step)
            return;
        if (isModelUnavailableError(err)) {
            const hasNonVertexSameModel = remainingAttempts.some(a => a.model === step.model &&
                !isVertexExpressKey(a.apiKey) &&
                !(requestDisabledKeys && requestDisabledKeys.has(a.idx)));
            if (!isVertexExpressKey(step.apiKey) || !hasNonVertexSameModel) {
                markModelUnavailable(step.model);
            }
        }
        else if (isKeyAuthOrDisabledError(err)) {
            markKeyDisabled(step.idx);
            if (requestDisabledKeys)
                requestDisabledKeys.add(step.idx);
        }
        else if (isModelWideOverloadError(err)) {
            if (step.isFallbackModel) {
                markFallbackOverloaded(step.model, overloadCooldownTtlMs);
            }
            else {
                const hasAlternateKeyForPrimary = remainingAttempts.some(a => a.model === step.model &&
                    (a.idx !== step.idx || a.apiKey !== step.apiKey) &&
                    !(requestDisabledKeys && requestDisabledKeys.has(a.idx)));
                const hasFallbackModel = remainingAttempts.some(a => a.model !== step.model &&
                    !(requestDisabledKeys && requestDisabledKeys.has(a.idx)));
                if (!hasAlternateKeyForPrimary && hasFallbackModel) {
                    markFallbackOverloaded(step.model, primaryOverloadCooldownTtlMs);
                }
            }
        }
        else if (shouldRotateGeminiKey(err)) {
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
/**
 * Proactive PILOT + ParetoBandit Cascade Planner.
 */
export function planProactiveModelCascade({ keys = [], workerOffset = 0, preferredKeyIndex = 0, primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, banditRouter = null, cscrRouter = null, enableStepRoleRouting = false, routingContext = null, qbatFeatures = null, taskQuery = '', round = 0, isFinalSynthesis = false, hasToolResults = false, promptChars = 0, toolCount = 0, threadRole = 'worker', quotaSummary = null, quotaToday = null, activeContents = [], traceSteps = [], toolDeclarations = [], } = {}) {
    let resolvedFallbacks;
    if (Array.isArray(fallbackModels)) {
        resolvedFallbacks = fallbackModels;
    }
    else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
        resolvedFallbacks = [fallbackModel.trim()];
    }
    else {
        resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
    }
    let selectedPrimary = primaryModel;
    let orderedFallbacks = resolvedFallbacks;
    let routingDecision = null;
    let stepRoleInfo = null;
    let cscrDecision = null;
    const useStepRole = Boolean(enableStepRoleRouting ||
        (cscrRouter && typeof cscrRouter.routeStep === 'function'));
    if (useStepRole) {
        stepRoleInfo = classifyRoundStepRole({
            round,
            activeContents,
            traceSteps,
            taskQuery,
            qbatFeatures,
            isFinalSynthesis,
            toolDeclarations,
            threadRole,
        });
        const quotaSnap = routingContext?.quotaSnapshot ||
            computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
        const cscrInst = cscrRouter && typeof cscrRouter.routeStep === 'function'
            ? cscrRouter
            : createCscrRouter();
        cscrDecision = cscrInst.routeStep({
            primaryModel,
            fallbackModels: resolvedFallbacks,
            skippedModels,
            stepRoleInfo,
            round,
            activeContents,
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
    }
    else if (cscrDecision && Array.isArray(cscrDecision.orderedModels) && cscrDecision.orderedModels.length > 0) {
        const preferFrontier = Boolean(stepRoleInfo?.forceEscalate || stepRoleInfo?.recommendedTier === 'frontier');
        if (preferFrontier && cscrDecision.orderedModels.includes(primaryModel)) {
            selectedPrimary = primaryModel;
            orderedFallbacks = cscrDecision.orderedModels.filter((m) => m !== primaryModel);
        }
        else if (stepRoleInfo?.allowDowngrade) {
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
    const attempts = buildTextModelAttemptSequence({
        keys,
        workerOffset,
        preferredKeyIndex,
        primaryModel: selectedPrimary,
        fallbackModels: orderedFallbacks,
        skippedModels,
        cooldownPairs,
        disabledKeys,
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
//# sourceMappingURL=gemini-cascade.js.map