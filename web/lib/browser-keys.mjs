export const BROWSER_KEYS_STORAGE_KEY = 'ai_kb_browser_gemini_keys_v1';
export const DEFAULT_PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_TEXT_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

const XHIGH_CAPABLE_MODELS = new Set(['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon']);

export function parseBrowserApiKeys(rawText) {
  const parts = String(rawText || '')
    .split(/[\r\n,;]+/)
    .map(part => {
      const cleaned = part.trim();
      if (!cleaned || cleaned.startsWith('#')) return '';
      return cleaned.replace(/^['"]+|['"]+$/g, '').trim();
    })
    .filter(Boolean);

  const deduped = [];
  const seen = new Set();
  for (const key of parts) {
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(key);
    }
  }
  return deduped;
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 3)}…${s.slice(-2)}`;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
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

export function unwrapGeminiError(err) {
  let code = Number(err?.status ?? err?.statusCode ?? err?.code ?? 0) || 0;
  let statusText = String(err?.statusText || '').trim();
  let message = String(err?.message || (typeof err === 'string' ? err : '') || '').trim();
  const errName = String(err?.name || '').trim();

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
    } catch {
      break;
    }
    break;
  }

  if (!code) {
    const m = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (m) code = Number(m[1]);
  }
  if (!message && errName) message = errName;
  return { code, statusText, message, errName };
}

export function formatGeminiError(err, fallback = 'Gemini request failed') {
  const { code, message } = unwrapGeminiError(err);
  if (!message) return fallback;
  if (code) {
    return /^Gemini\s*\(\d+\):/i.test(message) ? message : `Gemini (${code}): ${message}`;
  }
  return message;
}

export function isModelUnavailableError(err) {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if (code === 404 || statusText.toUpperCase() === 'NOT_FOUND') return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  return /(is not found|not found for api version|model not found|not supported for generatecontent|no longer available|deprecated)/.test(
    combined
  );
}

export function isTransientModelError(err) {
  if (!err) return false;
  const { code, statusText, message, errName } = unwrapGeminiError(err);
  if ([429, 500, 502, 503, 504].includes(code)) return true;
  if (errName === 'TimeoutError' || errName === 'AbortError') return true;
  const combined = `${errName} ${statusText} ${message}`.toLowerCase();
  return /(unavailable|high demand|spikes in demand|overloaded|temporarily|try again|resource_exhausted|quota|rate limit|too many requests|service unavailable|deadline exceeded|timed out|timeout|aborted)/.test(
    combined
  );
}

export function isModelWideOverloadError(err) {
  if (!err) return false;
  const { code, statusText, message, errName } = unwrapGeminiError(err);
  if (code === 503 || code === 504 || errName === 'TimeoutError' || errName === 'AbortError') {
    return true;
  }
  const combined = `${errName} ${statusText} ${message}`.toLowerCase();
  return /(unavailable|high demand|spikes in demand|overloaded|timed out|timeout|service unavailable|deadline exceeded)/.test(
    combined
  );
}

export function isKeyAuthOrDisabledError(err) {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if (code === 401 || code === 403) return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  if (code === 400 && /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
    return true;
  }
  return /(permission_denied|unauthenticated|api key not valid|api_key_invalid|expired|service_disabled|has not been used in project|is disabled)/.test(
    combined
  );
}

export function shouldRotateGeminiKey(err) {
  if (!err) return false;
  const { code, statusText, message } = unwrapGeminiError(err);
  if ([401, 403, 429, 500, 502, 503, 504].includes(code)) return true;
  const combined = `${statusText} ${message}`.toLowerCase();
  if (code === 400 && /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
    return true;
  }
  return /(resource_exhausted|quota|rate limit|429|503|unavailable|high demand|overloaded|permission_denied|unauthenticated|api key not valid|api_key_invalid|expired)/.test(
    combined
  );
}

export function buildBrowserAttemptSequence({
  keys = [],
  workerOffset = 0,
  preferredKeyIndex = 0,
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels,
  skippedModels,
  cooldownPairs,
  disabledKeys,
} = {}) {
  const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
  const n = list.length;
  if (!n) return [];

  const skipSet = new Set(skippedModels || []);
  const cooldownSet = new Set(cooldownPairs || []);
  const disabledSet = new Set(disabledKeys || []);

  const stepOffset = Number.isInteger(workerOffset) && workerOffset > 0 ? workerOffset : 0;
  const start = (((preferredKeyIndex + stepOffset) % n) + n) % n;
  const ordered = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    ordered.push({ idx, apiKey: list[idx] });
  }

  const orderKeysForModel = (candidates, modelName) => {
    if ((!cooldownSet.size && !disabledSet.size) || candidates.length <= 1) return candidates;
    const healthy = [];
    const cooling = [];
    const disabled = [];
    for (const c of candidates) {
      if (disabledSet.has(c.idx)) disabled.push(c);
      else if (cooldownSet.has(`${modelName}:${c.idx}`)) cooling.push(c);
      else healthy.push(c);
    }
    const active = healthy.concat(cooling);
    return active.length > 0 ? active : disabled;
  };

  const attempts = [];
  const primaryOrdered = orderKeysForModel(ordered, primaryModel);
  for (let i = 0; i < primaryOrdered.length; i++) {
    attempts.push({
      model: primaryModel,
      isFallbackModel: false,
      idx: primaryOrdered[i].idx,
      apiKey: primaryOrdered[i].apiKey,
      delayMs: i === 0 ? 0 : 40,
    });
  }
  if (n === 1) {
    attempts.push({
      model: primaryModel,
      isFallbackModel: false,
      idx: primaryOrdered[0].idx,
      apiKey: primaryOrdered[0].apiKey,
      delayMs: 350,
    });
  }

  const resolvedFallbacks = Array.isArray(fallbackModels)
    ? fallbackModels
    : DEFAULT_FALLBACK_TEXT_MODELS;

  const seenModels = new Set([primaryModel]);
  for (const rawModel of resolvedFallbacks) {
    const model = String(rawModel || '').trim();
    if (!model || seenModels.has(model) || skipSet.has(model)) continue;
    seenModels.add(model);
    const modelKeys = orderKeysForModel(ordered, model);
    for (let i = 0; i < modelKeys.length; i++) {
      attempts.push({
        model,
        isFallbackModel: true,
        idx: modelKeys[i].idx,
        apiKey: modelKeys[i].apiKey,
        delayMs: i === 0 ? 120 : 180,
      });
    }
  }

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
  const failedSet = failedKeyIndices ? new Set(failedKeyIndices) : null;

  if (!unavailable && !transient && !rotatable) return -1;
  const isKeyAllowed = candidate => !failedSet || !failedSet.has(candidate.idx);

  if (unavailable) {
    return attempts.findIndex(
      (a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a)
    );
  }
  if (overload) {
    if (!step.isFallbackModel) {
      const sameModelNextKey = attempts.findIndex(
        (a, idx) => idx > currentPos && a.model === step.model && isKeyAllowed(a)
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
  return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
}

export function extractNonThoughtText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter(p => p && !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('');
}

export function buildBrowserGeminiUrl(model, method, apiKey, { useVertex = false } = {}) {
  const cleanModel = encodeURIComponent(String(model || DEFAULT_PRIMARY_TEXT_MODEL).trim());
  const cleanKey = encodeURIComponent(String(apiKey || '').trim());
  if (useVertex) {
    const suffix = method === 'streamGenerateContent' ? 'streamGenerateContent?alt=sse&key=' : `${method}?key=`;
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${cleanModel}:${suffix}${cleanKey}`;
  }
  const suffix = method === 'streamGenerateContent' ? 'streamGenerateContent?alt=sse&key=' : `${method}?key=`;
  return `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:${suffix}${cleanKey}`;
}

export function buildBrowserLiveWsUrl(apiKey) {
  const cleanKey = encodeURIComponent(String(apiKey || '').trim());
  return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${cleanKey}`;
}
