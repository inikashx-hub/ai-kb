import type { GoogleGenAI } from '@google/genai';
import { acquireWarmBrowserContext } from '../../../server-browser.mjs';
import {
  type StudyArtifactSpec,
  type StudyRavClippedElement,
  type StudyRavDefectCode,
  type StudyRavDomDiagnostics,
  type StudyRavRectDiagnostic,
  type StudyRavReport,
  type StudyRavRevisionRecord,
  type StudyRavStageCapture,
  type StudyRavStageName,
  type StudyRavSummary,
  type StudyRavVisualOverrides,
  type StudyRavVlmReview,
  DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
  STUDY_RAV_MAX_REVISIONS,
  STUDY_RAV_PHASES,
  buildRavVlmCriticPrompt,
  checkSymbolLedgerConsistency,
  detectDomBoundingBoxOverlaps,
  evaluateStudyRavChecklist,
  parseRavVlmCriticResponse,
  planStudyRavRevisionPatch,
  renderStudyArtifactHtml,
  sanitizeStudyRavVisualOverrides,
} from '../../research/mcp/mcp-study-ui-bridge.js';

export interface RavRegistryBridge {
  getStudyArtifact?: (idOrUri: string) => StudyArtifactSpec | null;
  applyStudyRavRevision?: (
    idOrUri: string,
    input: {
      visualOverrides?: Partial<StudyRavVisualOverrides>;
      repairLedger?: boolean;
      rationale?: string;
      attempt?: number;
    }
  ) => {
    ok: boolean;
    error?: string;
    resourceUri?: string;
    repairedLedgerCount?: number;
    artifact?: StudyArtifactSpec;
  };
  recordStudyRavResult?: (
    idOrUri: string,
    summary: StudyRavSummary
  ) => { ok: boolean; error?: string; artifact?: StudyArtifactSpec };
  verifyStudyArtifactStatic?: (
    idOrUri: string,
    options?: {
      useVlm?: boolean;
      simulateDefect?: 'svg_crowding' | 'overflow' | 'ledger_drift' | null;
      maxRevisions?: number;
    }
  ) => StudyRavReport & { artifact?: StudyArtifactSpec };
  getStudyArtifactEvents?: (idOrUri?: string) => Array<Record<string, unknown>>;
}

interface CdpSessionClient {
  send: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<Record<string, unknown>>;
  eventListeners?: Set<(evt: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => void>;
}

interface RawBrowserProbe {
  viewportWidth: number;
  viewportHeight: number;
  scrollWidth: number;
  activeView: string;
  summaryText: string;
  interactiveCount: number;
  renderedLedgerCount: number;
  svgNodeCount: number;
  svgLabelCount: number;
  clippedElements: StudyRavClippedElement[];
  rects: StudyRavRectDiagnostic[];
}

interface CachedRavEntry {
  version: number;
  useVlm: boolean;
  report: StudyRavReport;
}

const MAX_RAV_CACHE_ENTRIES = 200;
const ravVerificationCache = new Map<string, CachedRavEntry>();

function setRavCacheEntry(key: string, entry: CachedRavEntry): void {
  if (ravVerificationCache.has(key)) {
    ravVerificationCache.delete(key);
  } else if (ravVerificationCache.size >= MAX_RAV_CACHE_ENTRIES) {
    const oldest = ravVerificationCache.keys().next().value;
    if (oldest !== undefined) ravVerificationCache.delete(oldest);
  }
  ravVerificationCache.set(key, entry);
}

export function invalidateRavCache(workspaceId: string, artifactId: string): void {
  ravVerificationCache.delete(`${workspaceId}:${artifactId}`);
}

export function clearRavCache(workspaceId = ''): void {
  if (!workspaceId) {
    ravVerificationCache.clear();
    return;
  }
  const prefix = `${workspaceId}:`;
  for (const key of ravVerificationCache.keys()) {
    if (key.startsWith(prefix)) ravVerificationCache.delete(key);
  }
}

function getCachedRavReport(workspaceId: string, artifact: StudyArtifactSpec, useVlm: boolean): StudyRavReport | null {
  const key = `${workspaceId}:${artifact.id}`;
  const hit = ravVerificationCache.get(key);
  if (!hit) return null;
  if (hit.version !== Number(artifact.version || 1)) return null;
  if (useVlm && !hit.useVlm) return null;
  return hit.report;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function injectAdversarialPreviewMarkup(
  html: string,
  defect: 'svg_crowding' | 'overflow' | 'ledger_drift' | null,
  attempt: number,
  overrides: StudyRavVisualOverrides
): string {
  if (!defect || attempt > 0) return html;
  if (defect === 'overflow' && !overrides.wrapTextCss) {
    return html.replace(
      '</style>',
      '  .head h1, .meta-line { white-space: nowrap !important; min-width: 1120px !important; }\n</style>'
    );
  }
  if (defect === 'svg_crowding' && overrides.svgHeight < 168) {
    return html.replace(
      /var\s+gap\s*=\s*Math\.round\([^)]*\)\s*;/,
      'var gap=-16;'
    );
  }
  return html;
}

const COLLECT_DOM_PROBE_SCRIPT = `(() => {
  const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 900);
  const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 760);
  const sw = Math.max(vw, document.documentElement.scrollWidth || 0, document.body ? document.body.scrollWidth : 0);
  const activeTab = document.querySelector('.view-tab.active');
  const activeView = activeTab ? (activeTab.getAttribute('data-view') || 'map') : 'map';
  const rects = [];
  const pushRect = (id, kind, label, node) => {
    if (!node || typeof node.getBoundingClientRect !== 'function') return;
    const r = node.getBoundingClientRect();
    if (!r || r.width < 2 || r.height < 2) return;
    rects.push({
      id: String(id),
      kind,
      label: String(label || '').replace(/\\s+/g, ' ').trim().slice(0, 48),
      x: Math.round(r.left * 10) / 10,
      y: Math.round(r.top * 10) / 10,
      width: Math.round(r.width * 10) / 10,
      height: Math.round(r.height * 10) / 10,
    });
  };

  document.querySelectorAll('#conceptGraphSvg g.kg-node').forEach((g, idx) => {
    const eid = g.getAttribute('data-entity-id') || ('node-' + idx);
    const box = g.querySelector('rect');
    const lbl = g.querySelector('text:last-of-type');
    pushRect('kg-' + eid, 'svg_node', lbl ? lbl.textContent : eid, box || g);
    if (lbl) pushRect('kg-' + eid + '::lbl', 'svg_label', lbl.textContent, lbl);
  });

  document.querySelectorAll('#vizSvg g.viz-series-btn').forEach((g, idx) => {
    const sid = g.getAttribute('data-entity-id') || ('series-' + idx);
    const bar = g.querySelector('rect.bar-fill');
    const lbl = g.querySelector('text');
    pushRect('bar-' + sid, 'chart_bar', lbl ? lbl.textContent : sid, bar || g);
  });

  document.querySelectorAll('#symbolLedgerGrid .ledger-item').forEach((el, idx) => {
    pushRect('led-' + idx, 'ledger_item', el.textContent, el);
  });

  document.querySelectorAll('.view-bar .view-tab').forEach((el, idx) => {
    pushRect('vtab-' + idx, 'tab', el.textContent, el);
  });

  const clipped = [];
  document.querySelectorAll('.view-tab, .node-btn, .ledger-item, .tab-btn, .meta-line, #artTitle, .contrast-col, .contrast-table th, .contrast-table td, .jit-callout-head, .trace-bar-label').forEach((el) => {
    const cs = window.getComputedStyle(el);
    if (!cs || cs.display === 'none' || cs.visibility === 'hidden') return;
    if (el.clientWidth > 12 && el.scrollWidth > el.clientWidth + 4 && clipped.length < 10) {
      clipped.push({
        selector: el.id ? ('#' + el.id) : ('.' + String(el.className || 'el').trim().split(/\\s+/)[0]),
        text: String(el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 64),
        scrollWidth: Math.round(el.scrollWidth),
        clientWidth: Math.round(el.clientWidth),
      });
    }
  });

  const activeNodeText = (document.getElementById('syncConceptLabel') && document.getElementById('syncConceptLabel').textContent) || '';
  const statsText = (document.getElementById('statsLine') && document.getElementById('statsLine').textContent) || '';
  const traceBadge = (document.getElementById('traceStepBadge') && document.getElementById('traceStepBadge').textContent) || '';
  const qPrompt = (document.getElementById('qPrompt') && document.getElementById('qPrompt').textContent) || '';
  const selectedOpt = (document.querySelector('#qOptions .opt-btn.selected') && document.querySelector('#qOptions .opt-btn.selected').textContent) || '';
  const hintBox = document.getElementById('hintBox');
  const hintText = hintBox && hintBox.style.display !== 'none' ? hintBox.textContent : '';

  return {
    viewportWidth: vw,
    viewportHeight: vh,
    scrollWidth: sw,
    activeView,
    summaryText: [activeView, activeNodeText, traceBadge, qPrompt.slice(0, 40), selectedOpt.slice(0, 24), hintText.slice(0, 40), statsText].filter(Boolean).join(' | '),
    interactiveCount: document.querySelectorAll('button, input, select, [role="button"]').length,
    renderedLedgerCount: document.querySelectorAll('#symbolLedgerGrid .ledger-item').length,
    svgNodeCount: document.querySelectorAll('#conceptGraphSvg g.kg-node').length,
    svgLabelCount: document.querySelectorAll('#conceptGraphSvg text').length,
    clippedElements: clipped,
    rects,
  };
})()`;

const SIMULATE_DURING_INTERACTION_SCRIPT = `(() => {
  const btns = document.querySelectorAll('#nodeGrid .node-btn');
  if (btns.length > 1) btns[1].click();
  const slider = document.querySelector('#paramWrap input[type="range"]');
  if (slider) {
    const nextVal = Math.min(Number(slider.max || 100), Number(slider.value || 0) + Number(slider.step || 1) * 2);
    slider.value = String(nextVal);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const tlTab = document.getElementById('viewTabTimeline');
  if (tlTab) tlTab.click();
  const nextBtn = document.getElementById('tlNextBtn');
  if (nextBtn) nextBtn.click();
  return true;
})()`;

const SIMULATE_AFTER_INTERACTION_SCRIPT = `(() => {
  const qTab = document.getElementById('viewTabQuiz');
  if (qTab) qTab.click();
  const hintBtn = document.getElementById('requestHintBtn');
  if (hintBtn) hintBtn.click();
  const opt = document.querySelector('#qOptions .opt-btn');
  if (opt) opt.click();
  return true;
})()`;

async function evaluateCdp(cdp: CdpSessionClient, sessionId: string, expression: string): Promise<unknown> {
  const res = await cdp.send(
    'Runtime.evaluate',
    {
      expression,
      returnByValue: true,
      awaitPromise: true,
    },
    sessionId
  );
  const exc = res?.exceptionDetails as { text?: string } | undefined;
  if (exc?.text) {
    throw new Error(exc.text);
  }
  const r = res?.result as { value?: unknown } | undefined;
  return r?.value;
}

function buildDiagnosticsFromProbe(probe: RawBrowserProbe, consoleErrors: string[]): StudyRavDomDiagnostics {
  const overlaps = detectDomBoundingBoxOverlaps(probe.rects || [], 1);
  return {
    viewportWidth: probe.viewportWidth || 900,
    viewportHeight: probe.viewportHeight || 760,
    scrollWidth: probe.scrollWidth || 900,
    overflowPx: Math.max(0, Math.round((probe.scrollWidth || 900) - (probe.viewportWidth || 900))),
    clippedElements: Array.isArray(probe.clippedElements) ? probe.clippedElements : [],
    overlappingPairs: overlaps,
    consoleErrors: [...consoleErrors],
    interactiveCount: Number(probe.interactiveCount || 0),
    renderedLedgerCount: Number(probe.renderedLedgerCount || 0),
    svgNodeCount: Number(probe.svgNodeCount || 0),
    svgLabelCount: Number(probe.svgLabelCount || 0),
  };
}

const VLM_FALLBACK_ORDER: ReadonlyArray<{
  model: string;
  thinkingLevel: 'minimal' | 'low';
  timeoutMs: number;
}> = [
  { model: 'gemini-helium', thinkingLevel: 'minimal', timeoutMs: 10000 },
  { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal', timeoutMs: 8000 },
];

const vlmCircuitState: {
  byModel: Record<string, { failures: number; openUntil: number }>;
} = { byModel: {} };

function resolveVlmChain(preferredModel?: string) {
  const pref = (preferredModel || '').trim();
  if (!pref) return VLM_FALLBACK_ORDER;
  const hit = VLM_FALLBACK_ORDER.find(t => t.model === pref);
  if (hit) {
    return [hit, ...VLM_FALLBACK_ORDER.filter(t => t.model !== pref)];
  }
  const thinkingLevel: 'minimal' | 'low' =
    pref.includes('helium') || pref.includes('lite') ? 'minimal' : 'low';
  return [{ model: pref, thinkingLevel, timeoutMs: 10000 }, ...VLM_FALLBACK_ORDER].slice(0, 2);
}

function recordModelOutcome(model: string, ok: boolean, transient: boolean): void {
  const cur = vlmCircuitState.byModel[model] || { failures: 0, openUntil: 0 };
  if (ok) {
    vlmCircuitState.byModel[model] = { failures: 0, openUntil: 0 };
    return;
  }
  if (!transient) return;
  const nextFailures = cur.failures + 1;
  vlmCircuitState.byModel[model] = {
    failures: nextFailures,
    openUntil: nextFailures >= 2 ? Date.now() + 60000 : 0,
  };
}

function isCircuitOpen(model: string): boolean {
  const cur = vlmCircuitState.byModel[model];
  if (!cur || !cur.openUntil) return false;
  if (Date.now() >= cur.openUntil) {
    vlmCircuitState.byModel[model] = { failures: 0, openUntil: 0 };
    return false;
  }
  return true;
}

async function runGeminiVlmCritic(opts: {
  getServerAiClient?: (() => Promise<GoogleGenAI | null>) | null;
  getGeminiApiKeys?: (() => string[]) | null;
  artifact: StudyArtifactSpec;
  captures: StudyRavStageCapture[];
  vlmModel?: string;
}): Promise<{ review: StudyRavVlmReview | null; error?: string }> {
  const keys = opts.getGeminiApiKeys ? opts.getGeminiApiKeys() : [];
  if (!keys.length || !opts.getServerAiClient) {
    return { review: null, error: 'Gemini API client or key unavailable.' };
  }
  const client = await opts.getServerAiClient().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[study-rav] getServerAiClient failed: ${msg.slice(0, 160)}`);
    return null;
  });
  if (!client) {
    return { review: null, error: 'Failed to initialize Gemini API client.' };
  }

  const promptText = buildRavVlmCriticPrompt(
    {
      uri: opts.artifact.uri,
      title: opts.artifact.title,
      topic: opts.artifact.topic,
      conceptCount: opts.artifact.concepts.length,
      ledgerSymbols: (opts.artifact.symbolLedger || []).map(s => `${s.symbol}(${s.colorToken})`),
    },
    opts.captures
  );

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: 'image/png'; data: string }
  > = [{ type: 'text', text: promptText }];

  for (const cap of opts.captures) {
    const b64 = String(cap.screenshotDataUrl || '').replace(/^data:image\/png;base64,/i, '');
    if (b64) {
      inputBlocks.push({ type: 'image', mime_type: 'image/png', data: b64 });
    }
  }

  const schema = {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['pass', 'revise'] },
      visualScore: { type: 'number' },
      summary: { type: 'string' },
      findings: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            checklistId: {
              type: 'string',
              enum: [
                'layout_clarity',
                'symbol_ledger_match',
                'interactive_state_changed',
                'pedagogical_flow',
                'zero_console_errors',
              ],
            },
            severity: { type: 'string', enum: ['high', 'medium', 'low'] },
            issue: { type: 'string' },
            fixSuggestion: { type: 'string' },
          },
          required: ['checklistId', 'severity', 'issue'],
        },
      },
    },
    required: ['verdict', 'visualScore', 'summary', 'findings'],
  };

  const errors: string[] = [];
  for (const tier of resolveVlmChain(opts.vlmModel)) {
    if (isCircuitOpen(tier.model)) {
      errors.push(`${tier.model}: circuit open`);
      continue;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Timeout after ${tier.timeoutMs}ms`));
        }, tier.timeoutMs);
      });
      const apiPromise = client.interactions.create(
        {
          model: tier.model,
          store: false,
          input: inputBlocks,
          generation_config: { thinking_level: tier.thinkingLevel },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
        },
        { signal: controller.signal } as unknown as Parameters<typeof client.interactions.create>[1]
      );
      const interaction = await Promise.race([apiPromise, timeoutPromise]);
      const outputText =
        typeof interaction.output_text === 'string' && interaction.output_text.trim()
          ? interaction.output_text
          : '';
      if (!outputText) {
        recordModelOutcome(tier.model, false, true);
        errors.push(`${tier.model}: empty response`);
        continue;
      }
      // Parse JSON strictly BEFORE recording circuit-breaker success.
      const parsedReview = parseRavVlmCriticResponse(outputText, tier.model);
      if (!parsedReview || !parsedReview.used) {
        recordModelOutcome(tier.model, false, true);
        errors.push(`${tier.model}: invalid JSON critic payload`);
        continue;
      }
      recordModelOutcome(tier.model, true, false);
      return { review: parsedReview };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /\b(429|500|502|503|504)\b|timeout|abort|service_unavailable|high demand|rate limit/i.test(msg);
      recordModelOutcome(tier.model, false, isTransient);
      errors.push(`${tier.model}: ${msg.slice(0, 120)}`);
      console.warn(`[study-rav] VLM critic (${tier.model}) failed; falling back: ${msg.slice(0, 160)}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return { review: null, error: errors.join(' | ') || 'All VLM critic attempts failed.' };
}

export async function runClosedLoopStudyRavVerification(opts: {
  workspaceId: string;
  artifactId: string;
  registryBridge: RavRegistryBridge;
  getServerAiClient?: (() => Promise<GoogleGenAI | null>) | null;
  getGeminiApiKeys?: (() => string[]) | null;
  useVlm?: boolean;
  vlmModel?: string;
  forceRav?: boolean;
  maxRevisions?: number;
  simulateDefect?: 'svg_crowding' | 'overflow' | 'ledger_drift' | null;
}): Promise<StudyRavReport & { artifact?: StudyArtifactSpec }> {
  const startedMs = Date.now();
  const useVlm = opts.useVlm !== false;
  const maxRevs = Math.max(0, Math.min(STUDY_RAV_MAX_REVISIONS, Number(opts.maxRevisions ?? STUDY_RAV_MAX_REVISIONS)));
  const simDefect = opts.simulateDefect || null;

  const initialArtifact = opts.registryBridge.getStudyArtifact?.(opts.artifactId) || null;
  if (!initialArtifact) {
    return opts.registryBridge.verifyStudyArtifactStatic!(opts.artifactId, {
      useVlm,
      simulateDefect: simDefect,
      maxRevisions: maxRevs,
    });
  }

  if (!opts.forceRav && !simDefect) {
    const cached = getCachedRavReport(opts.workspaceId, initialArtifact, useVlm);
    if (cached) {
      return { ...cached, artifact: initialArtifact };
    }
  }

  const lease = await acquireWarmBrowserContext({ timeoutMs: 8000, allowLoopbackForTest: true }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[study-rav] Chromium context acquisition failed, falling back to static probe: ${msg}`);
    return null;
  });

  if (!lease) {
    if (!opts.registryBridge.verifyStudyArtifactStatic) {
      throw new Error('Study artifact static RaV fallback unavailable.');
    }
    const staticReport = opts.registryBridge.verifyStudyArtifactStatic(opts.artifactId, {
      useVlm: false,
      simulateDefect: simDefect,
      maxRevisions: maxRevs,
    });
    if (staticReport.artifact && !simDefect) {
      setRavCacheEntry(`${opts.workspaceId}:${staticReport.artifact.id}`, {
        version: Number(staticReport.artifact.version || 1),
        useVlm: false,
        report: staticReport,
      });
    }
    return staticReport;
  }

  const cdp = lease.cdp as CdpSessionClient;
  const sessionId = String(lease.sessionId || '');
  const runtimeErrors: string[] = [];
  const consoleListener = (evt: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => {
    if (evt.sessionId && evt.sessionId !== sessionId) return;
    if (evt.method === 'Runtime.exceptionThrown') {
      const details = evt.params?.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
      const msg = details?.exception?.description || details?.text || 'Uncaught page exception';
      runtimeErrors.push(String(msg).slice(0, 180));
    } else if (evt.method === 'Runtime.consoleAPICalled' && evt.params?.type === 'error') {
      const args = Array.isArray(evt.params?.args) ? (evt.params.args as Array<{ value?: unknown; description?: string }>) : [];
      const msg = args.map(a => String(a?.value ?? a?.description ?? '')).filter(Boolean).join(' ') || 'Console error';
      runtimeErrors.push(msg.slice(0, 180));
    }
  };

  const revisions: StudyRavRevisionRecord[] = [];
  let latestCaptures: StudyRavStageCapture[] = [];
  let latestCritic = evaluateStudyRavChecklist({
    artifactTitle: initialArtifact.title,
    conceptCount: initialArtifact.concepts.length,
    hasTrace: Boolean(initialArtifact.trace),
    hasQuestion: Boolean(initialArtifact.questions?.length),
    hasPedagogyPlan: Boolean(initialArtifact.pedagogyPlan && initialArtifact.symbolLedger?.length),
    symbolConsistency: checkSymbolLedgerConsistency({
      symbolLedger: initialArtifact.symbolLedger,
      concepts: initialArtifact.concepts,
      steps: initialArtifact.steps,
      chartSeries: initialArtifact.chartSeries,
    }),
    captures: [],
  });
  let vlmReview: StudyRavVlmReview | null = null;
  let vlmError: string | undefined;
  let workingArtifact: StudyArtifactSpec = initialArtifact;

  try {
    cdp.eventListeners?.add(consoleListener);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 900, height: 760, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
    const frameTree = await cdp.send('Page.getFrameTree', {}, sessionId);
    const frameObj = (frameTree?.frameTree as { frame?: { id?: string } } | undefined)?.frame;
    const frameId = String(frameObj?.id || '');
    if (!frameId) {
      throw new Error('Could not resolve CDP main frame ID for RaV inspection.');
    }

    for (let attempt = 0; attempt <= maxRevs; attempt += 1) {
      workingArtifact = opts.registryBridge.getStudyArtifact?.(opts.artifactId) || workingArtifact;
      const storedOverrides = sanitizeStudyRavVisualOverrides(
        workingArtifact.visualOverrides,
        DEFAULT_STUDY_RAV_VISUAL_OVERRIDES
      );
      const overrides =
        attempt === 0 && (simDefect === 'overflow' || simDefect === 'svg_crowding')
          ? { ...DEFAULT_STUDY_RAV_VISUAL_OVERRIDES }
          : storedOverrides;
      if (attempt === 0 && (simDefect === 'overflow' || simDefect === 'svg_crowding')) {
        workingArtifact = { ...workingArtifact, visualOverrides: overrides };
      }
      if (attempt === 0 && simDefect === 'ledger_drift' && workingArtifact.concepts[0]) {
        workingArtifact = {
          ...workingArtifact,
          concepts: [
            { ...workingArtifact.concepts[0], symbol: 'DRIFT?', colorHex: '#000000' },
            ...workingArtifact.concepts.slice(1),
          ],
        };
      }
      const rawHtml = renderStudyArtifactHtml(workingArtifact, { bridgeNonce: 'rav-probe-nonce' });
      const htmlToRender = injectAdversarialPreviewMarkup(rawHtml, simDefect, attempt, overrides);

      runtimeErrors.length = 0;
      await cdp.send('Page.setDocumentContent', { frameId, html: htmlToRender }, sessionId);
      await evaluateCdp(
        cdp,
        sessionId,
        'Promise.resolve(document.fonts && document.fonts.ready).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))'
      );

      // Stage 1: Initial temporal capture
      const probeInitial = (await evaluateCdp(cdp, sessionId, COLLECT_DOM_PROBE_SCRIPT)) as RawBrowserProbe;
      const shotInitial = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const diagInitial = buildDiagnosticsFromProbe(probeInitial, runtimeErrors);

      // Stage 2: Simulated interaction (node click, slider change, timeline step)
      await evaluateCdp(cdp, sessionId, SIMULATE_DURING_INTERACTION_SCRIPT);
      await sleep(70);
      const probeDuring = (await evaluateCdp(cdp, sessionId, COLLECT_DOM_PROBE_SCRIPT)) as RawBrowserProbe;
      const shotDuring = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const diagDuring = buildDiagnosticsFromProbe(probeDuring, runtimeErrors);

      // Stage 3: Simulated quiz hint + answer selection
      await evaluateCdp(cdp, sessionId, SIMULATE_AFTER_INTERACTION_SCRIPT);
      await sleep(70);
      const probeAfter = (await evaluateCdp(cdp, sessionId, COLLECT_DOM_PROBE_SCRIPT)) as RawBrowserProbe;
      const shotAfter = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const diagAfter = buildDiagnosticsFromProbe(probeAfter, runtimeErrors);

      const nowIso = new Date().toISOString();
      const stageRows: Array<{
        stage: StudyRavStageName;
        label: string;
        probe: RawBrowserProbe;
        diag: StudyRavDomDiagnostics;
        shot: Record<string, unknown>;
        changed: boolean;
      }> = [
        {
          stage: 'initial',
          label: 'Before Interaction (Concept Map)',
          probe: probeInitial,
          diag: diagInitial,
          shot: shotInitial,
          changed: false,
        },
        {
          stage: 'during',
          label: 'During Interaction (Node + Trace Step)',
          probe: probeDuring,
          diag: diagDuring,
          shot: shotDuring,
          changed:
            probeDuring.activeView !== probeInitial.activeView ||
            probeDuring.summaryText !== probeInitial.summaryText,
        },
        {
          stage: 'after',
          label: 'After Interaction (Scaffolded Quiz)',
          probe: probeAfter,
          diag: diagAfter,
          shot: shotAfter,
          changed:
            probeAfter.activeView !== probeDuring.activeView ||
            probeAfter.summaryText !== probeDuring.summaryText,
        },
      ];

      latestCaptures = stageRows.map(item => ({
        stage: item.stage,
        label: item.label,
        activeView: item.probe.activeView,
        summaryText: item.probe.summaryText,
        stateChanged: item.changed,
        domDiagnostics: item.diag,
        screenshotDataUrl: item.shot?.data ? `data:image/png;base64,${String(item.shot.data)}` : '',
        capturedAt: nowIso,
      }));

      // Run optional Gemini multimodal VLM critic on the latest pass or first defect pass
      if (useVlm && (attempt === 0 || attempt === maxRevs)) {
        const vlmResult = await runGeminiVlmCritic({
          getServerAiClient: opts.getServerAiClient,
          getGeminiApiKeys: opts.getGeminiApiKeys,
          artifact: workingArtifact,
          captures: latestCaptures,
          vlmModel: opts.vlmModel,
        });
        vlmReview = vlmResult.review;
        vlmError = vlmResult.error;
      }

      const consistency = checkSymbolLedgerConsistency({
        symbolLedger: workingArtifact.symbolLedger,
        concepts: workingArtifact.concepts,
        steps: workingArtifact.steps,
        chartSeries: workingArtifact.chartSeries,
      });

      latestCritic = evaluateStudyRavChecklist({
        artifactTitle: workingArtifact.title,
        conceptCount: workingArtifact.concepts.length,
        hasTrace: Boolean(workingArtifact.trace?.snapshots?.length),
        hasQuestion: Boolean(workingArtifact.questions?.length),
        hasPedagogyPlan: Boolean(workingArtifact.pedagogyPlan && workingArtifact.symbolLedger?.length),
        visualOverrides: overrides,
        symbolConsistency: consistency,
        captures: latestCaptures,
        vlmReview,
      });

      if (latestCritic.passed || attempt >= maxRevs) {
        break;
      }

      const plan = planStudyRavRevisionPatch({
        attempt: attempt + 1,
        currentOverrides: overrides,
        defects: latestCritic.defects,
        conceptCount: workingArtifact.concepts.length,
      });
      if (!plan.shouldRevise || !opts.registryBridge.applyStudyRavRevision) {
        break;
      }
      const revised = opts.registryBridge.applyStudyRavRevision(workingArtifact.id, {
        visualOverrides: plan.nextOverrides,
        repairLedger: plan.repairLedger,
        rationale: plan.rationale,
        attempt: attempt + 1,
      });
      const simulatedDriftRepaired =
        attempt === 0 && simDefect === 'ledger_drift' && plan.repairLedger
          ? Math.max(1, Number(revised.repairedLedgerCount || 0))
          : Number(revised.repairedLedgerCount || 0);
      revisions.push({
        attempt: attempt + 1,
        patchId: `rav-patch-${attempt + 1}`,
        rationale: plan.rationale,
        targetDefects: [...plan.targetDefects],
        appliedOverrides: { ...plan.appliedDelta },
        repairedLedgerCount: simulatedDriftRepaired,
        ts: new Date().toISOString(),
      });
    }
  } finally {
    cdp.eventListeners?.delete(consoleListener);
    await lease.release().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[study-rav] Failed releasing browser lease cleanly: ${msg}`);
    });
  }

  const finalArtifact = opts.registryBridge.getStudyArtifact?.(opts.artifactId) || workingArtifact;
  const verifiedAt = new Date().toISOString();
  const summary: StudyRavSummary = {
    verified: true,
    passed: latestCritic.passed,
    runner: 'headless_chromium',
    vlmUsed: Boolean(vlmReview?.used),
    revisionCount: revisions.length,
    maxRevisions: maxRevs,
    overallScore: latestCritic.overallScore,
    specVersion: Number(finalArtifact.version || 1),
    domSummary: {
      maxOverflowPx: Math.max(...latestCaptures.map(c => c.domDiagnostics.overflowPx), 0),
      overlapCount: latestCaptures.reduce((n, c) => n + c.domDiagnostics.overlappingPairs.length, 0),
      clippedCount: latestCaptures.reduce((n, c) => n + c.domDiagnostics.clippedElements.length, 0),
      consoleErrorCount: latestCaptures.reduce((n, c) => n + c.domDiagnostics.consoleErrors.length, 0),
      interactiveStagesChanged: latestCaptures.filter(c => c.stage !== 'initial' && c.stateChanged).length,
    },
    checklist: latestCritic.checklist,
    revisions,
    verifiedAt,
  };

  opts.registryBridge.recordStudyRavResult?.(finalArtifact.id, summary);
  const updatedArtifact = opts.registryBridge.getStudyArtifact?.(finalArtifact.id) || finalArtifact;
  const finalReport: StudyRavReport & { artifact?: StudyArtifactSpec; vlmError?: string } = {
    ok: true,
    artifactId: updatedArtifact.id,
    resourceUri: updatedArtifact.uri,
    specVersion: Number(updatedArtifact.version || 1),
    phases: [...STUDY_RAV_PHASES],
    vlmSummary:
      vlmReview?.summary ||
      (vlmReview?.used
        ? 'Multimodal VLM visual critic evaluated temporal captures.'
        : vlmError
          ? `Deterministic check used (VLM error: ${vlmError})`
          : 'Headless Chromium temporal screenshots & DOM bounds verified (deterministic critic).'),
    ...(vlmError ? { vlmError } : {}),
    captures: latestCaptures,
    critic: latestCritic,
    durationMs: Math.max(1, Date.now() - startedMs),
    ...summary,
    artifact: updatedArtifact,
  };

  if (!simDefect) {
    setRavCacheEntry(`${opts.workspaceId}:${updatedArtifact.id}`, {
      version: Number(updatedArtifact.version || 1),
      useVlm: Boolean(vlmReview?.used),
      report: finalReport,
    });
  }

  return finalReport;
}
