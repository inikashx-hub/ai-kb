import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  unwrapGeminiError,
  formatGeminiError,
  isModelUnavailableError,
  isTransientModelError,
  isModelWideOverloadError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
  type CascadeAttemptStep,
} from '../agents/gemini-cascade.js';

export const BROWSER_KEYS_STORAGE_KEY = 'ai_kb_browser_gemini_keys_v1';
export const BROWSER_TAVILY_KEY_STORAGE_KEY = 'ai_kb_browser_tavily_key_v1';
export const BROWSER_EXA_KEY_STORAGE_KEY = 'ai_kb_browser_exa_key_v1';

export {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  unwrapGeminiError,
  formatGeminiError,
  isModelUnavailableError,
  isTransientModelError,
  isModelWideOverloadError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  findNextCascadeIndex,
};

export function parseBrowserApiKeys(rawText?: string): string[] {
  const parts = String(rawText || '')
    .split(/[\r\n,;]+/)
    .map(part => {
      const cleaned = part.trim();
      if (!cleaned || cleaned.startsWith('#')) return '';
      return cleaned.replace(/^['"]+|['"]+$/g, '').trim();
    })
    .filter(Boolean);

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const key of parts) {
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(key);
    }
  }
  return deduped;
}

export function maskApiKey(key?: string): string {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 3)}…${s.slice(-2)}`;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

export interface BrowserAttemptOptions {
  keys?: string[];
  workerOffset?: number;
  preferredKeyIndex?: number;
  primaryModel?: string;
  fallbackModels?: string[];
  skippedModels?: Iterable<string>;
  cooldownPairs?: Iterable<string>;
  disabledKeys?: Iterable<number>;
}

export function buildBrowserAttemptSequence(opts: BrowserAttemptOptions = {}): CascadeAttemptStep[] {
  return buildTextModelAttemptSequence({
    keys: opts.keys ?? [],
    workerOffset: opts.workerOffset ?? 0,
    preferredKeyIndex: opts.preferredKeyIndex ?? 0,
    primaryModel: opts.primaryModel ?? DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: opts.fallbackModels,
    skippedModels: opts.skippedModels,
    cooldownPairs: opts.cooldownPairs,
    disabledKeys: opts.disabledKeys,
  });
}

export function extractNonThoughtText(parts: Array<{ thought?: boolean; text?: string } | null | undefined>): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p): p is { thought?: boolean; text: string } => Boolean(p && !p.thought && typeof p.text === 'string'))
    .map(p => p.text)
    .join('');
}

export function buildBrowserGeminiUrl(
  model: string,
  method: string,
  apiKey: string,
  { useVertex = false }: { useVertex?: boolean } = {}
): string {
  const cleanModel = encodeURIComponent(String(model || DEFAULT_PRIMARY_TEXT_MODEL).trim());
  const cleanKey = encodeURIComponent(String(apiKey || '').trim());
  const suffix = method === 'streamGenerateContent' ? 'streamGenerateContent?alt=sse&key=' : `${method}?key=`;
  if (useVertex) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${cleanModel}:${suffix}${cleanKey}`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:${suffix}${cleanKey}`;
}

export function buildBrowserLiveWsUrl(apiKey: string): string {
  const cleanKey = encodeURIComponent(String(apiKey || '').trim());
  return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${cleanKey}`;
}
