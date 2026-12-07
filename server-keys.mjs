function splitKeyValues(raw) {
  return String(raw || '')
    .split(/[\r\n,;]+/)
    .map(part => part.trim().replace(/^['"]+|['"]+$/g, '').trim())
    .filter(Boolean);
}

export function collectGeminiApiKeys(env = process.env) {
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

export function shouldRotateGeminiKey(err) {
  if (!err) return false;
  const status = Number(err.status ?? err.statusCode ?? err.code ?? 0);
  const msg = String(err.message || err || '').toLowerCase();
  if ([401, 403, 429, 500, 502, 503, 504].includes(status)) return true;
  if (
    status === 400 &&
    /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(msg)
  ) {
    return true;
  }
  return /(resource_exhausted|quota|rate limit|429|permission_denied|unauthenticated|api key not valid|api_key_invalid|expired)/.test(
    msg
  );
}
