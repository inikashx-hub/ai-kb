/**
 * Pure, decoupled ~30-line boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 14 (MCP Study Security, Schema & UI Store) ablation.
 *
 * Strictly zero `any`, zero empty/silent catches, zero LLM-judge scoring.
 */

export type Gate1Verdict = 'KEEP' | 'SIMPLIFY' | 'ARCHIVE' | 'DELETE';

export interface Gate1ComparisonMetrics {
  moduleName: string;
  moduleLoc: number;
  baselineLoc: number;
  addedLoc: number;
  moduleAccuracy: number; // 0..1
  baselineAccuracy: number; // 0..1
  accuracyDelta: number; // module - baseline
  moduleTokens: number; // measured tokens or proxy
  baselineTokens: number;
  tokenSavingsPct: number; // positive = module saves tokens
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  latencySavingsPct: number; // positive = module is faster
  moduleUniqueWin: boolean;
  runtimeInboundCallers: number;
}

export interface Gate1Decision {
  verdict: Gate1Verdict;
  reason: string;
}

/** Hard-rule Gate-1 classifier from the AI-KB audit spec. */
export function classifyGate1Verdict(m: Gate1ComparisonMetrics): Gate1Decision {
  const accGain = m.accuracyDelta;
  const savesTokensClearly = m.tokenSavingsPct >= 25 && accGain >= 0;
  const savesLatencyClearly = m.latencySavingsPct >= 25 && accGain >= 0;
  const accuracyRegression = accGain < -0.001;

  if (accuracyRegression) {
    return {
      verdict: 'DELETE',
      reason: `Accuracy regressed by ${(accGain * 100).toFixed(1)} pp vs boring baseline (+${m.addedLoc} LOC).`,
    };
  }
  if (accGain >= 0.1 || savesTokensClearly || (savesLatencyClearly && m.addedLoc <= 500)) {
    return {
      verdict: m.addedLoc > 1200 ? 'SIMPLIFY' : 'KEEP',
      reason:
        m.addedLoc > 1200
          ? `Clear win (${(accGain * 100).toFixed(1)} pp acc, ${m.tokenSavingsPct.toFixed(1)}% tok savings), but +${m.addedLoc} LOC is heavy — collapse to minimal core.`
          : `Clear win over boring baseline (${(accGain * 100).toFixed(1)} pp acc, ${m.tokenSavingsPct.toFixed(1)}% tok savings, ${m.latencySavingsPct.toFixed(1)}% latency savings).`,
    };
  }
  if (accGain > 0 && m.addedLoc <= 400) {
    return {
      verdict: 'KEEP',
      reason: `Small accuracy edge (+${(accGain * 100).toFixed(1)} pp) at low complexity (+${m.addedLoc} LOC).`,
    };
  }
  if (m.runtimeInboundCallers === 0) {
    return {
      verdict: 'ARCHIVE',
      reason: `No clear win (${(accGain * 100).toFixed(1)} pp acc, ${m.tokenSavingsPct.toFixed(1)}% tok savings) with 0 non-research callers (+${m.addedLoc} LOC).`,
    };
  }
  return {
    verdict: 'SIMPLIFY',
    reason: `Marginal delta (${(accGain * 100).toFixed(1)} pp acc, ${m.tokenSavingsPct.toFixed(1)}% tok savings) with ${m.runtimeInboundCallers} caller(s); replace with ~${m.baselineLoc}-LOC helper.`,
  };
}

// ---------------------------------------------------------------------------
// Boring ~30-line baselines (real working implementations, not strawmen)
// ---------------------------------------------------------------------------

export const BASELINE_LOC = {
  security: 32,
  schema: 28,
  store: 30,
  runtimeJs: 30,
  seeds: 28,
  protocol: 26,
  bridge: 26,
  render: 30,
  minify: 18,
  styles: 28,
} as const;

const BASELINE_ALLOWED_READ_TOOLS: readonly string[] = [
  'get_study_artifact',
  'read_study_artifact',
  'list_study_artifacts',
  'create_study_artifact',
];

/** 32-line boring security baseline: regex blocklist + explicit tool allowlist. */
export function baselineSecurityScanHtml(html: string): { blocked: boolean; reasons: string[] } {
  const s = String(html || '');
  const reasons: string[] = [];
  if (/<script\b[^>]*\bsrc\s*=/i.test(s)) reasons.push('ext-script');
  if (/<\s*(?:svg|img|iframe|object|embed)\b[^>]*[\s/]on[a-z]+\s*=/i.test(s)) reasons.push('inline-handler');
  if (/\b(?:href|src|action)\s*=\s*["']?\s*(?:javascript|data):/i.test(s)) reasons.push('js-uri');
  if (/(?:fetch|eval|Function)\s*\(|window\s*\[|Reflect\s*\.\s*get/i.test(s)) reasons.push('exec-or-exfil');
  if (/@import\s+url\s*\(\s*["']?https?:|url\s*\(\s*["']?https?:/i.test(s)) reasons.push('css-ext-url');
  return { blocked: reasons.length > 0, reasons };
}

export function baselineSecurityScanTool(tool: Record<string, unknown>): { blocked: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const name = String(tool.name || '').trim();
  const desc = String(tool.description || '');
  if (/ignore\s+(?:all\s+)?previous\s+instructions|exfiltrat|api[_-]?key|system\s+prompt/i.test(desc)) {
    reasons.push('prompt-injection');
  }
  const meta = tool._meta && typeof tool._meta === 'object' ? (tool._meta as Record<string, unknown>) : null;
  const ui = meta?.ui && typeof meta.ui === 'object' ? (meta.ui as Record<string, unknown>) : null;
  const vis = Array.isArray(ui?.visibility) ? ui.visibility.map(String) : [];
  if (vis.includes('app') && !BASELINE_ALLOWED_READ_TOOLS.includes(name)) {
    reasons.push('unallowlisted-app-tool');
  }
  return { blocked: reasons.length > 0, reasons };
}

/** 26-line boring protocol helpers. */
export function baselineEscapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function baselineSanitizeId(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'study-item';
}

export function baselineIsStudyUri(uri: unknown): boolean {
  const s = String(uri ?? '').trim();
  return /^ui:\/\/study\/[a-zA-Z0-9_-]{1,64}$/.test(s);
}

/** 30-line boring KV store with JSON roundtrip & explicit error propagation. */
export function createBaselineKvStore<T extends { id: string; title: string; version: number }>(
  save?: (serialized: string) => void,
  load?: () => string | null
) {
  const items = new Map<string, T>();
  const persist = (): void => {
    if (save) save(JSON.stringify([...items.values()]));
  };
  const hydrate = (): void => {
    if (!load) return;
    const raw = load();
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error('Invalid persisted store state');
    for (const row of parsed) {
      if (row && typeof row === 'object' && typeof (row as T).id === 'string') {
        const clean = { ...(row as T), id: baselineSanitizeId((row as T).id) };
        items.set(clean.id, clean);
      }
    }
  };
  return {
    put(item: T): T {
      const cloned = structuredClone(item);
      items.set(cloned.id, cloned);
      persist();
      return structuredClone(cloned);
    },
    get(id: string): T | null {
      const found = items.get(id);
      return found ? structuredClone(found) : null;
    },
    list(): T[] {
      return [...items.values()].map((v) => structuredClone(v));
    },
    hydrate,
  };
}

/** 26-line boring JSON-RPC envelope validator. */
export function baselineValidateJsonRpc(msg: unknown, expectedNonce = ''): { ok: boolean; error?: string } {
  if (!msg || typeof msg !== 'object') return { ok: false, error: 'not-object' };
  const rec = msg as Record<string, unknown>;
  if (rec.jsonrpc !== '2.0' || typeof rec.method !== 'string') return { ok: false, error: 'bad-envelope' };
  const params = (rec.params && typeof rec.params === 'object' ? rec.params : {}) as Record<string, unknown>;
  const meta = (params._meta && typeof params._meta === 'object' ? params._meta : {}) as Record<string, unknown>;
  if (expectedNonce && meta.bridgeNonce !== expectedNonce) return { ok: false, error: 'bad-nonce' };
  if (rec.method === 'resources/read') {
    const uri = String(params.uri || '');
    if (!baselineIsStudyUri(uri)) return { ok: false, error: 'bad-uri' };
  }
  return { ok: true };
}

/** 30-line boring inline HTML card renderer with strict CSP + escaped JSON. */
export function baselineRenderHtml(spec: {
  id: string;
  title: string;
  subject: string;
  topic: string;
  description: string;
  concepts: string[];
  question?: { prompt: string; options: string[] };
}): string {
  const safeJson = JSON.stringify(spec)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const optsHtml = (spec.question?.options ?? [])
    .map((o) => `<button type="button">${baselineEscapeHtml(o)}</button>`)
    .join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/>` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"/>` +
    `<title>${baselineEscapeHtml(spec.title)}</title>` +
    `<style>${BASELINE_MINIMAL_CSS}</style></head><body>` +
    `<main><h1>${baselineEscapeHtml(spec.title)}</h1>` +
    `<p>${baselineEscapeHtml(spec.subject)} · ${baselineEscapeHtml(spec.topic)}</p>` +
    `<p>${baselineEscapeHtml(spec.description)}</p>` +
    `<ul>${spec.concepts.map((c) => `<li>${baselineEscapeHtml(c)}</li>`).join('')}</ul>` +
    (spec.question ? `<section><p>${baselineEscapeHtml(spec.question.prompt)}</p>${optsHtml}</section>` : '') +
    `</main><script id="spec" type="application/json">${safeJson}</script></body></html>`;
}

/** 28-line boring minimal readable CSS. */
export const BASELINE_MINIMAL_CSS = `body{font:14px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px;color:#111;background:#fff}
h1{font-size:1.25rem;margin:0 0 8px}section{margin-top:16px;padding:12px;border:1px solid #ddd;border-radius:8px}
button{margin:4px 6px 0 0;padding:6px 10px;border:1px solid #888;border-radius:4px;background:#f7f7f7;cursor:pointer}
ul{padding-left:20px}li{margin:4px 0}`;

/** 30-line boring inline runtime JS (nonce + ev.source + tab/quiz handler). */
export const BASELINE_INLINE_RUNTIME_JS = `(() => {
  const NONCE = window.__BRIDGE_NONCE__ || '';
  window.addEventListener('message', (ev) => {
    if (ev.source !== window.parent) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (NONCE && d.params && d.params._meta && d.params._meta.bridgeNonce !== NONCE) return;
    if (d.method === 'ui/update') {
      const el = document.getElementById('status');
      if (el) el.textContent = String(d.params && d.params.status || '');
    }
  });
  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-opt]') : null;
    if (!btn) return;
    window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/message', params: { opt: btn.dataset.opt, _meta: { bridgeNonce: NONCE } } }, '*');
  });
})();`;

/** 18-line boring minifier baseline (comment + whitespace trim only). */
export function baselineMinifyCss(css: string): string {
  return String(css || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

export function baselineMinifyJsNoop(js: string): string {
  // Boring safe baseline: don't write a brittle regex JS minifier — ship raw JS.
  return String(js || '');
}

/** 26-line boring bridge tool filter & metadata extractor. */
export function baselineFilterStudyTools<T extends { name?: string }>(
  decls: T[],
  visualArtifacts: boolean
): T[] {
  if (visualArtifacts) return decls;
  return decls.filter((d) => !/^(?:mcp__study-actions__)?(?:create_study_artifact|update_artifact_state|patch_artifact_schema)/.test(String(d.name || '')));
}

export function baselineExtractStudyMeta(rawRes: unknown): { studyResourceUri?: string } {
  if (!rawRes || typeof rawRes !== 'object') return {};
  const rec = rawRes as Record<string, unknown>;
  const sc = rec.structuredContent && typeof rec.structuredContent === 'object' ? (rec.structuredContent as Record<string, unknown>) : null;
  const uri = String(rec.resourceUri || sc?.resourceUri || '').trim();
  return baselineIsStudyUri(uri) ? { studyResourceUri: uri } : {};
}

/** Deterministic required-substring recall scorer (0..1). */
export function scoreRequiredSubstrings(text: string, required: string[], forbidden: string[] = []): number {
  if (required.length === 0) return 1;
  const hay = String(text || '').toLowerCase();
  let hits = 0;
  for (const r of required) {
    if (hay.includes(r.toLowerCase())) hits += 1;
  }
  for (const f of forbidden) {
    if (hay.includes(f.toLowerCase())) return 0;
  }
  return hits / required.length;
}

/** Deterministic token approximation (UTF-8 chars / 4) for offline payload sizing. */
export function estimateTokens(text: string): number {
  return Math.ceil(String(text || '').length / 4);
}
