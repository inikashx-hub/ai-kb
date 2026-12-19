/**
 * Step 2: Partial-Trajectory Multi-Provider Model Escalation
 * - SWE-Router (arXiv:2607.00053): explore cheaply on `gemini-4-hydrogen` for 2–3 turns
 *   and escalate mid-trajectory only when concrete stall/complexity signals fire.
 * - ACRouter (arXiv:2606.22902): persist a lightweight JSON feedback log
 *   (task signature -> provider/model -> pass/fail/tokens) for Context -> Action -> Feedback routing.
 * - Thin zero-dependency provider adapters for Gemini, Anthropic Messages API, and OpenAI Chat Completions API.
 */

import { DEFAULT_PRIMARY_TEXT_MODEL } from './gemini-cascade.js';

export type EscalationProviderId = 'gemini' | 'anthropic' | 'openai';

export interface EscalationTarget {
  provider: EscalationProviderId;
  model: string;
  tier: 'explorer' | 'frontier' | 'escalation';
  priority: number;
  baseUrl?: string;
  apiKeyEnv?: string;
}

export interface PartialTrajectorySignals {
  round: number;
  editAttemptCount: number;
  editFailureCount: number;
  consecutiveEditFailures: number;
  repeatedEditFailures: boolean;
  stackTraceSizes: number[];
  maxStackTraceLines: number;
  growingStackTrace: boolean;
  filesTouched: string[];
  filesTouchedCount: number;
  filesRead: string[];
  filesReadCount: number;
  failingTests: boolean;
  testFailureCount: number;
  recentErrorCount: number;
  triggeredReasons: string[];
}

export interface EscalationEvaluation {
  phase: 'explore' | 'continue' | 'escalate' | 'already_escalated' | 'no_target';
  shouldEscalate: boolean;
  round: number;
  minExplorationTurns: number;
  explorationModel: string;
  target: EscalationTarget | null;
  rankedTargets: Array<EscalationTarget & { score: number; trials: number; passRate: number; avgTokens: number }>;
  reasons: string[];
  signals: PartialTrajectorySignals;
  taskSignature: string;
  taskBucket: string;
}

export interface AcRouterFeedbackEntry {
  ts: number;
  signature: string;
  bucket: string;
  provider: EscalationProviderId;
  model: string;
  pass: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  rounds: number;
  escalated: boolean;
  reasons: string[];
}

export interface AcRouterFeedbackSnapshot {
  version: number;
  maxEntries: number;
  updatedAtMs: number;
  entries: AcRouterFeedbackEntry[];
}

export const ACROUTER_FEEDBACK_VERSION = 1;
export const DEFAULT_ACROUTER_MAX_ENTRIES = 240;
export const DEFAULT_EXPLORATION_MODEL = DEFAULT_PRIMARY_TEXT_MODEL; // gemini-4-hydrogen
export const DEFAULT_MIN_EXPLORATION_TURNS = 2;
export const DEFAULT_MAX_FILES_BEFORE_ESCALATE = 3;

export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const DEFAULT_ANTHROPIC_ESCALATION_MODEL = 'claude-sonnet-4-20250514';
export const DEFAULT_OPENAI_ESCALATION_MODEL = 'gpt-4.1';
export const DEFAULT_GEMINI_ESCALATION_MODEL = 'gemini-4-carbon';

const EDIT_TOOL_RE = /^(?:code_edit_file|code_apply_patch|code_write_file|code_lsp_rename|vm_edit_file|vm_write_file|edit_file|write_file|apply_patch|patch)$/i;
const EXEC_OR_DIAG_TOOL_RE = /^(?:code_exec|code_diagnostics|vm_exec|run_command|sandbox_exec|run_tests?)$/i;
const READ_TOOL_RE = /^(?:code_read_file|vm_read_file|read_file)$/i;
const TEST_FAIL_TEXT_RE = /\b(FAIL(?:ED|URE)?|AssertionError|ERR_TEST_FAILURE|pytest.*failed|Tests?:\s*\d+\s*failed|error TS\d+|SyntaxError|ReferenceError|TypeError|exit(?:ed with)?\s+code\s+[1-9]|not ok\s+\d+)\b/i;
const STACK_LINE_RE = /(?:^\s*at\s+.+\(.+:\d+:\d+\)|^\s*at\s+\S+:\d+:\d+|^\s*File\s+".+",\s+line\s+\d+|^\s*Traceback\s+\(most recent call last\)|^\s*Caused by:|Error: .+\n\s+at )/m;

function clampInt(val: any, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeSchemaTypes(node: any): any {
  if (node === null || node === undefined) return node;
  if (Array.isArray(node)) return node.map(normalizeSchemaTypes);
  if (typeof node !== 'object') return node;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        nextProps[pk] = normalizeSchemaTypes(pv);
      }
      out[k] = nextProps;
    } else if (k === 'items') {
      out[k] = normalizeSchemaTypes(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function validateExternalBaseUrl(rawUrl: string, fallbackUrl: string): string {
  const candidate = String(rawUrl || '').trim();
  if (!candidate) return fallbackUrl;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return fallbackUrl;
  }
  if (parsed.protocol !== 'https:') {
    return fallbackUrl;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return fallbackUrl;
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function detectProviderForModel(model: string): EscalationProviderId {
  const m = String(model || '').trim().toLowerCase();
  if (m.startsWith('claude-') || m.startsWith('anthropic/')) return 'anthropic';
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') || m.startsWith('openai/')) {
    return 'openai';
  }
  return 'gemini';
}

export function stripProviderPrefix(model: string): string {
  return String(model || '').trim().replace(/^(?:anthropic|openai|gemini)\//i, '');
}

export function collectProviderApiKeys(env: Record<string, any> = {}): {
  anthropic: string;
  openai: string;
  hasGemini: boolean;
  anthropicModel: string;
  openaiModel: string;
  geminiEscalationModel: string;
  anthropicBaseUrl: string;
  openaiBaseUrl: string;
} {
  const src = env || {};
  const anthropic = String(src.ANTHROPIC_API_KEY || '').trim();
  const openai = String(src.OPENAI_API_KEY || '').trim();
  const hasGemini = Boolean(
    String(src.GEMINI_API_KEY || '').trim() ||
    String(src.GEMINI_API_KEYS || '').trim() ||
    Object.keys(src).some(k => /^GEMINI_API_KEY_\d+$/.test(k) && String(src[k] || '').trim())
  );
  return {
    anthropic,
    openai,
    hasGemini,
    anthropicModel: stripProviderPrefix(src.ANTHROPIC_ESCALATION_MODEL || DEFAULT_ANTHROPIC_ESCALATION_MODEL),
    openaiModel: stripProviderPrefix(src.OPENAI_ESCALATION_MODEL || DEFAULT_OPENAI_ESCALATION_MODEL),
    geminiEscalationModel: stripProviderPrefix(src.GEMINI_ESCALATION_MODEL || DEFAULT_GEMINI_ESCALATION_MODEL),
    anthropicBaseUrl: validateExternalBaseUrl(src.ANTHROPIC_BASE_URL || '', DEFAULT_ANTHROPIC_BASE_URL),
    openaiBaseUrl: validateExternalBaseUrl(src.OPENAI_BASE_URL || '', DEFAULT_OPENAI_BASE_URL),
  };
}

export function getAvailableEscalationTargets({
  env = {},
  currentModel = DEFAULT_EXPLORATION_MODEL,
  includeGeminiEscalation = true,
  allowPaidGeminiEscalation = false,
}: {
  env?: Record<string, any>;
  currentModel?: string;
  includeGeminiEscalation?: boolean;
  allowPaidGeminiEscalation?: boolean;
} = {}): EscalationTarget[] {
  const cfg = collectProviderApiKeys(env);
  const targets: EscalationTarget[] = [];
  const curLow = String(currentModel || '').trim().toLowerCase();

  if (cfg.anthropic && cfg.anthropicModel.toLowerCase() !== curLow) {
    targets.push({
      provider: 'anthropic',
      model: cfg.anthropicModel,
      tier: 'frontier',
      priority: 1,
      baseUrl: cfg.anthropicBaseUrl,
      apiKeyEnv: 'ANTHROPIC_API_KEY',
    });
  }
  if (cfg.openai && cfg.openaiModel.toLowerCase() !== curLow) {
    targets.push({
      provider: 'openai',
      model: cfg.openaiModel,
      tier: 'frontier',
      priority: 2,
      baseUrl: cfg.openaiBaseUrl,
      apiKeyEnv: 'OPENAI_API_KEY',
    });
  }
  if (
    includeGeminiEscalation &&
    allowPaidGeminiEscalation &&
    cfg.hasGemini &&
    cfg.geminiEscalationModel &&
    cfg.geminiEscalationModel.toLowerCase() !== curLow
  ) {
    targets.push({
      provider: 'gemini',
      model: cfg.geminiEscalationModel,
      tier: 'escalation',
      priority: 3,
      apiKeyEnv: 'GEMINI_API_KEY',
    });
  }
  return targets;
}

function extractPathsFromPatchText(patchText: string): string[] {
  const found: string[] = [];
  const text = String(patchText || '');
  if (!text) return found;
  const patterns = [
    /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$/gm,
    /^(?:\+\+\+|---)\s+[ab]\/(.+)$/gm,
    /^diff --git\s+a\/(.+?)\s+b\/(.+)$/gm,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const p = String(m[2] || m[1] || '').trim();
      if (p && p !== '/dev/null') found.push(p);
    }
  }
  return found;
}

function measureStackTrace(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  if (!STACK_LINE_RE.test(s)) return 0;
  const lines = s.split(/\r?\n/);
  let traceLines = 0;
  for (const line of lines) {
    if (
      /^\s*at\s+/.test(line) ||
      /^\s*File\s+".+",\s+line\s+\d+/.test(line) ||
      /Traceback|Caused by:|Error:|Exception:|TypeError:|ReferenceError:|SyntaxError:|AssertionError:/.test(line)
    ) {
      traceLines += 1;
    }
  }
  return traceLines > 0 ? traceLines : 0;
}

function extractResultText(resObj: any): string {
  if (typeof resObj === 'string') return resObj;
  if (!resObj || typeof resObj !== 'object') return '';
  const pieces = [
    resObj.error,
    resObj.stderr,
    resObj.stdout,
    resObj.output,
    resObj.message,
    resObj.summary,
  ].filter(Boolean);
  if (Array.isArray(resObj.diagnostics) && resObj.diagnostics.length > 0) {
    pieces.push(
      resObj.diagnostics
        .slice(0, 12)
        .map((d: any) => String(d?.message || d?.text || JSON.stringify(d)))
        .join('\n')
    );
  }
  if (pieces.length > 0) return pieces.map(String).join('\n');
  try {
    return JSON.stringify(resObj).slice(0, 4000);
  } catch {
    return '';
  }
}

function isToolResultError(toolName: string, resObj: any): boolean {
  if (!resObj) return false;
  if (typeof resObj === 'string') return TEST_FAIL_TEXT_RE.test(resObj);
  if (typeof resObj !== 'object') return false;
  if (resObj.ok === false || resObj.error || resObj.gated || resObj.minimalEditRejected) return true;
  if (typeof resObj.exitCode === 'number' && resObj.exitCode !== 0) return true;
  if (EXEC_OR_DIAG_TOOL_RE.test(toolName)) {
    if (Array.isArray(resObj.diagnostics) && resObj.diagnostics.length > 0) return true;
    const text = extractResultText(resObj);
    if (TEST_FAIL_TEXT_RE.test(text)) return true;
  }
  return false;
}

/**
 * SWE-Router (arXiv:2607.00053): Extract stall & complexity signals from a partial multi-turn trajectory.
 */
export function extractPartialTrajectorySignals({
  activeContents = [],
  traceSteps = [],
  round = 0,
  maxFilesThreshold = DEFAULT_MAX_FILES_BEFORE_ESCALATE,
}: {
  activeContents?: any[];
  traceSteps?: any[];
  round?: number;
  maxFilesThreshold?: number;
} = {}): PartialTrajectorySignals {
  const turns = Array.isArray(activeContents) ? activeContents : [];
  const filesTouchedSet = new Set<string>();
  const filesReadSet = new Set<string>();
  const stackTraceSizes: number[] = [];

  let editAttemptCount = 0;
  let editFailureCount = 0;
  let consecutiveEditFailures = 0;
  let maxConsecutiveEditFailures = 0;
  let failingTests = false;
  let testFailureCount = 0;
  let recentErrorCount = 0;

  for (const turn of turns) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    for (const part of parts) {
      if (part?.functionCall) {
        const name = String(part.functionCall.name || '').trim();
        const args = part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {};
        if (EDIT_TOOL_RE.test(name)) {
          editAttemptCount += 1;
          const directPath = String(args.path || args.filePath || args.relPath || '').trim();
          if (directPath) filesTouchedSet.add(directPath);
          if (args.patch || args.diff) {
            for (const p of extractPathsFromPatchText(String(args.patch || args.diff || ''))) {
              filesTouchedSet.add(p);
            }
          }
        } else if (READ_TOOL_RE.test(name)) {
          const directPath = String(args.path || args.filePath || args.relPath || '').trim();
          if (directPath) filesReadSet.add(directPath);
        }
      }
      if (part?.functionResponse) {
        const fr = part.functionResponse;
        const name = String(fr.name || '').trim();
        const resObj = fr.response?.result ?? fr.response ?? null;
        const isErr = isToolResultError(name, resObj);
        const rawText = extractResultText(resObj);
        const traceLines = isErr || EXEC_OR_DIAG_TOOL_RE.test(name) ? measureStackTrace(rawText) : 0;
        if (traceLines > 0) {
          stackTraceSizes.push(traceLines);
        }

        if (isErr) {
          recentErrorCount += 1;
          if (EDIT_TOOL_RE.test(name)) {
            editFailureCount += 1;
            consecutiveEditFailures += 1;
            if (consecutiveEditFailures > maxConsecutiveEditFailures) {
              maxConsecutiveEditFailures = consecutiveEditFailures;
            }
          }
          if (EXEC_OR_DIAG_TOOL_RE.test(name)) {
            failingTests = true;
            testFailureCount += 1;
          }
        } else if (EDIT_TOOL_RE.test(name)) {
          consecutiveEditFailures = 0;
        }
      }
    }
  }

  if (Array.isArray(traceSteps)) {
    for (const step of traceSteps.slice(-16)) {
      if (!step || typeof step !== 'object') continue;
      const toolName = String(step.toolName || step.name || '').trim();
      if (step.status === 'error') {
        recentErrorCount += 1;
        if (EDIT_TOOL_RE.test(toolName) && editFailureCount === 0) {
          editFailureCount += 1;
          maxConsecutiveEditFailures = Math.max(maxConsecutiveEditFailures, 1);
        }
        if (EXEC_OR_DIAG_TOOL_RE.test(toolName) || TEST_FAIL_TEXT_RE.test(String(step.summary || ''))) {
          failingTests = true;
          testFailureCount += 1;
        }
      }
    }
  }

  const maxStackTraceLines = stackTraceSizes.length > 0 ? Math.max(...stackTraceSizes) : 0;
  let growingStackTrace = false;
  if (stackTraceSizes.length >= 2) {
    const last = stackTraceSizes[stackTraceSizes.length - 1];
    const prev = stackTraceSizes[stackTraceSizes.length - 2];
    if (last > prev || (last >= 12 && stackTraceSizes.length >= 2)) {
      growingStackTrace = true;
    }
  }

  const filesTouched = Array.from(filesTouchedSet);
  const filesRead = Array.from(filesReadSet);
  const repeatedEditFailures = editFailureCount >= 2 || maxConsecutiveEditFailures >= 2;
  const triggeredReasons: string[] = [];
  if (repeatedEditFailures) {
    triggeredReasons.push(`repeated_edit_failures:${editFailureCount}`);
  }
  if (growingStackTrace) {
    triggeredReasons.push(`growing_stack_trace:${stackTraceSizes.join('->')}`);
  }
  if (filesTouched.length > maxFilesThreshold) {
    triggeredReasons.push(`files_touched:${filesTouched.length}>${maxFilesThreshold}`);
  }
  if (failingTests) {
    triggeredReasons.push(`failing_tests:${testFailureCount}`);
  }

  return {
    round: clampInt(round, 0, 1000, 0),
    editAttemptCount,
    editFailureCount,
    consecutiveEditFailures: maxConsecutiveEditFailures,
    repeatedEditFailures,
    stackTraceSizes,
    maxStackTraceLines,
    growingStackTrace,
    filesTouched,
    filesTouchedCount: filesTouched.length,
    filesRead,
    filesReadCount: filesRead.length,
    failingTests,
    testFailureCount,
    recentErrorCount,
    triggeredReasons,
  };
}

/**
 * Build a compact, deterministic task signature for ACRouter Context -> Action -> Feedback logging.
 */
export function buildTaskSignature({
  taskQuery = '',
  signals = null,
  domainPackId = 'coding',
}: {
  taskQuery?: string;
  signals?: PartialTrajectorySignals | null;
  domainPackId?: string;
} = {}): { signature: string; bucket: string } {
  const pack = String(domainPackId || 'coding').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || 'coding';
  const tags: string[] = [];
  if (signals?.repeatedEditFailures) tags.push('edit_fail');
  if (signals?.growingStackTrace) tags.push('stack_grow');
  if ((signals?.filesTouchedCount || 0) > DEFAULT_MAX_FILES_BEFORE_ESCALATE) tags.push('multi_file');
  if (signals?.failingTests) tags.push('test_fail');
  if (!tags.length) tags.push('general');

  const bucket = `${pack}|${tags.sort().join('+')}`;

  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'what', 'how',
    'can', 'will', 'please', 'make', 'fix', 'bug', 'code', 'file', 'files', 'add', 'update',
    'need', 'help', 'using', 'only', 'just', 'your', 'our', 'are', 'was', 'were', 'not',
  ]);
  const tokens = String(taskQuery || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !stop.has(t));
  const uniqueTokens: string[] = [];
  for (const t of tokens) {
    if (!uniqueTokens.includes(t)) uniqueTokens.push(t);
    if (uniqueTokens.length >= 4) break;
  }
  const tokPart = uniqueTokens.length > 0 ? uniqueTokens.sort().join('-') : 'task';
  const signature = `${bucket}|${tokPart}`.slice(0, 120);
  return { signature, bucket };
}

/**
 * ACRouter (arXiv:2606.22902): Tiny JSON experience log mapping
 * task signature -> provider/model -> pass/fail/tokens.
 */
export function createAcRouterFeedbackLog({
  initialState = null,
  persistFn = null,
  nowFn = () => Date.now(),
  maxEntries = DEFAULT_ACROUTER_MAX_ENTRIES,
}: {
  initialState?: Partial<AcRouterFeedbackSnapshot> | null;
  persistFn?: ((snapshot: AcRouterFeedbackSnapshot) => void) | null;
  nowFn?: () => number;
  maxEntries?: number;
} = {}) {
  const cap = clampInt(maxEntries, 20, 2000, DEFAULT_ACROUTER_MAX_ENTRIES);
  const entries: AcRouterFeedbackEntry[] = [];

  const sanitizeEntry = (raw: any): AcRouterFeedbackEntry | null => {
    if (!raw || typeof raw !== 'object') return null;
    const model = String(raw.model || '').trim().slice(0, 120);
    if (!model) return null;
    const provider = (
      raw.provider === 'anthropic' || raw.provider === 'openai' || raw.provider === 'gemini'
        ? raw.provider
        : detectProviderForModel(model)
    ) as EscalationProviderId;
    const inputTokens = Math.max(0, Math.round(Number(raw.inputTokens || 0)));
    const outputTokens = Math.max(0, Math.round(Number(raw.outputTokens || 0)));
    const totalTokens = Math.max(inputTokens + outputTokens, Math.round(Number(raw.totalTokens || 0)));
    return {
      ts: Number(raw.ts || nowFn()) || nowFn(),
      signature: String(raw.signature || 'coding|general|task').slice(0, 120),
      bucket: String(raw.bucket || 'coding|general').slice(0, 80),
      provider,
      model,
      pass: Boolean(raw.pass),
      inputTokens,
      outputTokens,
      totalTokens,
      rounds: clampInt(raw.rounds, 0, 200, 0),
      escalated: Boolean(raw.escalated),
      reasons: Array.isArray(raw.reasons) ? raw.reasons.slice(0, 6).map(r => String(r).slice(0, 80)) : [],
    };
  };

  const toJSON = (): AcRouterFeedbackSnapshot => ({
    version: ACROUTER_FEEDBACK_VERSION,
    maxEntries: cap,
    updatedAtMs: nowFn(),
    entries: entries.slice(-cap),
  });

  const persist = () => {
    if (typeof persistFn === 'function') {
      try {
        persistFn(toJSON());
      } catch {}
    }
  };

  const loadState = (raw: any) => {
    if (!raw || typeof raw !== 'object') return;
    entries.length = 0;
    const list = Array.isArray(raw.entries) ? raw.entries : [];
    for (const item of list.slice(-cap)) {
      const clean = sanitizeEntry(item);
      if (clean) entries.push(clean);
    }
  };

  if (initialState) loadState(initialState);

  const recordFeedback = (raw: Partial<AcRouterFeedbackEntry> & { model: string; pass: boolean }) => {
    const clean = sanitizeEntry({ ...raw, ts: raw.ts ?? nowFn() });
    if (!clean) return null;
    entries.push(clean);
    while (entries.length > cap) entries.shift();
    persist();
    return clean;
  };

  const getStatsForTarget = (targetKey: string, signature: string, bucket: string) => {
    const exact = entries.filter(e => `${e.provider}:${e.model}` === targetKey && e.signature === signature);
    const scoped = exact.length > 0
      ? exact
      : entries.filter(e => `${e.provider}:${e.model}` === targetKey && e.bucket === bucket);
    const trials = scoped.length;
    if (trials === 0) {
      return { trials: 0, passes: 0, passRate: 0.5, avgTokens: 0, scope: 'cold' as const };
    }
    const passes = scoped.filter(e => e.pass).length;
    const totalToks = scoped.reduce((sum, e) => sum + e.totalTokens, 0);
    // Laplace-smoothed pass rate so 1/1 doesn't wildly dominate 9/10
    const passRate = (passes + 1) / (trials + 2);
    return {
      trials,
      passes,
      passRate: Number(passRate.toFixed(4)),
      avgTokens: Math.round(totalToks / trials),
      scope: exact.length > 0 ? ('signature' as const) : ('bucket' as const),
    };
  };

  const rankTargets = ({
    signature = '',
    bucket = '',
    candidates = [] as EscalationTarget[],
  }: {
    signature?: string;
    bucket?: string;
    candidates: EscalationTarget[];
  }) => {
    const scored = (Array.isArray(candidates) ? candidates : []).map(cand => {
      const key = `${cand.provider}:${cand.model}`;
      const st = getStatsForTarget(key, signature, bucket);
      const tokenPenalty = st.avgTokens > 0 ? Math.min(0.08, (st.avgTokens / 120_000) * 0.08) : 0;
      const priorityBias = Math.max(0, 0.04 - (Number(cand.priority || 1) - 1) * 0.015);
      const scopeBoost = st.scope === 'signature' ? 0.03 : 0;
      const score = st.passRate + scopeBoost + priorityBias - tokenPenalty;
      return {
        ...cand,
        score: Number(score.toFixed(4)),
        trials: st.trials,
        passRate: st.passRate,
        avgTokens: st.avgTokens,
      };
    });
    scored.sort((a, b) => b.score - a.score || a.priority - b.priority);
    return scored;
  };

  return {
    loadState,
    toJSON,
    recordFeedback,
    rankTargets,
    getEntries: () => entries.slice(),
    getSummary: () => {
      const byModel: Record<string, { trials: number; passes: number; totalTokens: number }> = {};
      for (const e of entries) {
        const key = `${e.provider}:${e.model}`;
        if (!byModel[key]) byModel[key] = { trials: 0, passes: 0, totalTokens: 0 };
        byModel[key].trials += 1;
        if (e.pass) byModel[key].passes += 1;
        byModel[key].totalTokens += e.totalTokens;
      }
      return {
        version: ACROUTER_FEEDBACK_VERSION,
        totalEntries: entries.length,
        byModel,
      };
    },
  };
}

/**
 * Evaluate whether a running trajectory should stay on the cheap explorer (`gemini-4-hydrogen`)
 * or escalate mid-trajectory to the top ACRouter-ranked provider/model.
 */
export function evaluatePartialTrajectoryEscalation({
  round = 0,
  minExplorationTurns = DEFAULT_MIN_EXPLORATION_TURNS,
  explorationModel = DEFAULT_EXPLORATION_MODEL,
  currentModel = DEFAULT_EXPLORATION_MODEL,
  alreadyEscalated = false,
  activeContents = [],
  traceSteps = [],
  taskQuery = '',
  domainPackId = 'coding',
  maxFilesThreshold = DEFAULT_MAX_FILES_BEFORE_ESCALATE,
  availableTargets = [],
  feedbackLog = null,
}: {
  round?: number;
  minExplorationTurns?: number;
  explorationModel?: string;
  currentModel?: string;
  alreadyEscalated?: boolean;
  activeContents?: any[];
  traceSteps?: any[];
  taskQuery?: string;
  domainPackId?: string;
  maxFilesThreshold?: number;
  availableTargets?: EscalationTarget[];
  feedbackLog?: ReturnType<typeof createAcRouterFeedbackLog> | null;
} = {}): EscalationEvaluation {
  const minTurns = clampInt(minExplorationTurns, 1, 5, DEFAULT_MIN_EXPLORATION_TURNS);
  const cleanRound = clampInt(round, 0, 1000, 0);
  const signals = extractPartialTrajectorySignals({
    activeContents,
    traceSteps,
    round: cleanRound,
    maxFilesThreshold,
  });
  const { signature: taskSignature, bucket: taskBucket } = buildTaskSignature({
    taskQuery,
    signals,
    domainPackId,
  });
  const rankedTargets = feedbackLog
    ? feedbackLog.rankTargets({ signature: taskSignature, bucket: taskBucket, candidates: availableTargets })
    : [...availableTargets]
        .sort((a, b) => a.priority - b.priority)
        .map(t => ({ ...t, score: 0.5, trials: 0, passRate: 0.5, avgTokens: 0 }));

  if (alreadyEscalated || detectProviderForModel(currentModel) !== 'gemini' && currentModel !== explorationModel) {
    return {
      phase: 'already_escalated',
      shouldEscalate: false,
      round: cleanRound,
      minExplorationTurns: minTurns,
      explorationModel,
      target: null,
      rankedTargets,
      reasons: signals.triggeredReasons,
      signals,
      taskSignature,
      taskBucket,
    };
  }

  // Always keep the first 2–3 exploratory turns on the fast/cheap explorer model
  if (cleanRound < minTurns) {
    return {
      phase: 'explore',
      shouldEscalate: false,
      round: cleanRound,
      minExplorationTurns: minTurns,
      explorationModel,
      target: null,
      rankedTargets,
      reasons: [],
      signals,
      taskSignature,
      taskBucket,
    };
  }

  if (signals.triggeredReasons.length === 0) {
    return {
      phase: 'continue',
      shouldEscalate: false,
      round: cleanRound,
      minExplorationTurns: minTurns,
      explorationModel,
      target: null,
      rankedTargets,
      reasons: [],
      signals,
      taskSignature,
      taskBucket,
    };
  }

  const target = rankedTargets[0] || null;
  if (!target) {
    return {
      phase: 'no_target',
      shouldEscalate: false,
      round: cleanRound,
      minExplorationTurns: minTurns,
      explorationModel,
      target: null,
      rankedTargets,
      reasons: signals.triggeredReasons,
      signals,
      taskSignature,
      taskBucket,
    };
  }

  return {
    phase: 'escalate',
    shouldEscalate: true,
    round: cleanRound,
    minExplorationTurns: minTurns,
    explorationModel,
    target,
    rankedTargets,
    reasons: signals.triggeredReasons,
    signals,
    taskSignature,
    taskBucket,
  };
}

function resolveCallIdForSequence(contents: any[]) {
  // Build deterministic call IDs so Anthropic tool_use/tool_result and OpenAI tool_calls/tool match cleanly
  const callIdQueue: Array<{ id: string; name: string }> = [];
  const nextSynthetic = (() => {
    let seq = 0;
    return () => `call_esc_${++seq}`;
  })();
  return {
    registerCall(rawId: any, name: string): string {
      const id = String(rawId || '').trim() || nextSynthetic();
      callIdQueue.push({ id, name: String(name || 'tool') });
      return id;
    },
    consumeCallId(rawId: any, name: string): string {
      const explicit = String(rawId || '').trim();
      if (explicit) {
        const idx = callIdQueue.findIndex(c => c.id === explicit);
        if (idx >= 0) callIdQueue.splice(idx, 1);
        return explicit;
      }
      const matchIdx = callIdQueue.findIndex(c => c.name === name);
      if (matchIdx >= 0) {
        return callIdQueue.splice(matchIdx, 1)[0].id;
      }
      return callIdQueue.shift()?.id || nextSynthetic();
    },
  };
  void contents;
}

export function toAnthropicMessagesPayload({
  model = DEFAULT_ANTHROPIC_ESCALATION_MODEL,
  contents = [],
  systemInstruction = '',
  toolDeclarations = [],
  maxTokens = 4096,
}: {
  model?: string;
  contents?: any[];
  systemInstruction?: string;
  toolDeclarations?: any[];
  maxTokens?: number;
}) {
  const idTracker = resolveCallIdForSequence(contents);
  const messages: Array<{ role: 'user' | 'assistant'; content: any[] }> = [];
  const pushBlock = (role: 'user' | 'assistant', blocks: any[]) => {
    if (!blocks.length) return;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      messages.push({ role, content: [...blocks] });
    }
  };

  for (const turn of Array.isArray(contents) ? contents : []) {
    const role: 'user' | 'assistant' = turn?.role === 'model' || turn?.role === 'assistant' ? 'assistant' : 'user';
    const blocks: any[] = [];
    for (const part of Array.isArray(turn?.parts) ? turn.parts : []) {
      if (typeof part?.text === 'string' && part.text.length > 0) {
        blocks.push({ type: 'text', text: part.text });
      } else if (part?.functionCall) {
        const name = String(part.functionCall.name || '').trim();
        const id = idTracker.registerCall(part.functionCall.id, name);
        blocks.push({
          type: 'tool_use',
          id,
          name,
          input: part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {},
        });
      } else if (part?.functionResponse) {
        const name = String(part.functionResponse.name || '').trim();
        const id = idTracker.consumeCallId(part.functionResponse.id, name);
        const rawRes = part.functionResponse.response?.result ?? part.functionResponse.response ?? {};
        blocks.push({
          type: 'tool_result',
          tool_use_id: id,
          content: typeof rawRes === 'string' ? rawRes : JSON.stringify(rawRes),
        });
      }
    }
    pushBlock(role, blocks);
  }

  const tools = (Array.isArray(toolDeclarations) ? toolDeclarations : [])
    .filter(d => d?.name)
    .map(d => ({
      name: String(d.name),
      description: String(d.description || ''),
      input_schema: normalizeSchemaTypes(d.parameters || { type: 'object', properties: {} }),
    }));

  const payload: Record<string, any> = {
    model: stripProviderPrefix(model),
    max_tokens: clampInt(maxTokens, 256, 16384, 4096),
    messages,
  };
  if (String(systemInstruction || '').trim()) {
    payload.system = String(systemInstruction);
  }
  if (tools.length > 0) {
    payload.tools = tools;
  }
  return payload;
}

export function fromAnthropicResponse(json: any) {
  const blocks = Array.isArray(json?.content) ? json.content : [];
  const textParts: string[] = [];
  const functionCalls: Array<{ id: string; name: string; args: Record<string, any> }> = [];
  const geminiParts: any[] = [];

  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
      geminiParts.push({ text: block.text });
    } else if (block?.type === 'tool_use' && block.name) {
      const args = block.input && typeof block.input === 'object' ? block.input : {};
      const fc = {
        id: String(block.id || ''),
        name: String(block.name),
        args,
      };
      functionCalls.push(fc);
      geminiParts.push({ functionCall: fc });
    }
  }

  const inputTokens = Math.max(0, Math.round(Number(json?.usage?.input_tokens || 0)));
  const outputTokens = Math.max(0, Math.round(Number(json?.usage?.output_tokens || 0)));
  return {
    text: textParts.join(''),
    functionCalls,
    content: { role: 'model', parts: geminiParts },
    usageMetadata: {
      promptTokenCount: inputTokens,
      candidatesTokenCount: outputTokens,
      totalTokenCount: inputTokens + outputTokens,
    },
  };
}

export function toOpenAiChatPayload({
  model = DEFAULT_OPENAI_ESCALATION_MODEL,
  contents = [],
  systemInstruction = '',
  toolDeclarations = [],
  maxTokens = 4096,
}: {
  model?: string;
  contents?: any[];
  systemInstruction?: string;
  toolDeclarations?: any[];
  maxTokens?: number;
}) {
  const idTracker = resolveCallIdForSequence(contents);
  const messages: any[] = [];
  if (String(systemInstruction || '').trim()) {
    messages.push({ role: 'system', content: String(systemInstruction) });
  }

  for (const turn of Array.isArray(contents) ? contents : []) {
    const isModel = turn?.role === 'model' || turn?.role === 'assistant';
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const textChunks: string[] = [];
    const toolCalls: any[] = [];
    const toolResults: any[] = [];

    for (const part of parts) {
      if (typeof part?.text === 'string' && part.text.length > 0) {
        textChunks.push(part.text);
      } else if (part?.functionCall) {
        const name = String(part.functionCall.name || '').trim();
        const id = idTracker.registerCall(part.functionCall.id, name);
        toolCalls.push({
          id,
          type: 'function',
          function: {
            name,
            arguments: JSON.stringify(
              part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {}
            ),
          },
        });
      } else if (part?.functionResponse) {
        const name = String(part.functionResponse.name || '').trim();
        const id = idTracker.consumeCallId(part.functionResponse.id, name);
        const rawRes = part.functionResponse.response?.result ?? part.functionResponse.response ?? {};
        toolResults.push({
          role: 'tool',
          tool_call_id: id,
          content: typeof rawRes === 'string' ? rawRes : JSON.stringify(rawRes),
        });
      }
    }

    if (isModel) {
      if (textChunks.length > 0 || toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: textChunks.length > 0 ? textChunks.join('\n') : null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        });
      }
    } else {
      if (toolResults.length > 0) {
        messages.push(...toolResults);
      }
      if (textChunks.length > 0) {
        messages.push({ role: 'user', content: textChunks.join('\n') });
      }
    }
  }

  const tools = (Array.isArray(toolDeclarations) ? toolDeclarations : [])
    .filter(d => d?.name)
    .map(d => ({
      type: 'function',
      function: {
        name: String(d.name),
        description: String(d.description || ''),
        parameters: normalizeSchemaTypes(d.parameters || { type: 'object', properties: {} }),
      },
    }));

  const payload: Record<string, any> = {
    model: stripProviderPrefix(model),
    messages,
    max_tokens: clampInt(maxTokens, 256, 16384, 4096),
  };
  if (tools.length > 0) {
    payload.tools = tools;
  }
  return payload;
}

export function fromOpenAiResponse(json: any) {
  const msg = json?.choices?.[0]?.message || {};
  const text = typeof msg.content === 'string' ? msg.content : '';
  const geminiParts: any[] = [];
  if (text) geminiParts.push({ text });
  const functionCalls: Array<{ id: string; name: string; args: Record<string, any> }> = [];

  for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
    const fn = tc?.function;
    if (!fn?.name) continue;
    let args: Record<string, any> = {};
    try {
      const parsed = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : fn.arguments;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed;
    } catch {
      args = {};
    }
    const fc = {
      id: String(tc.id || ''),
      name: String(fn.name),
      args,
    };
    functionCalls.push(fc);
    geminiParts.push({ functionCall: fc });
  }

  const inputTokens = Math.max(0, Math.round(Number(json?.usage?.prompt_tokens || 0)));
  const outputTokens = Math.max(0, Math.round(Number(json?.usage?.completion_tokens || 0)));
  const totalTokens = Math.max(inputTokens + outputTokens, Math.round(Number(json?.usage?.total_tokens || 0)));
  return {
    text,
    functionCalls,
    content: { role: 'model', parts: geminiParts },
    usageMetadata: {
      promptTokenCount: inputTokens,
      candidatesTokenCount: outputTokens,
      totalTokenCount: totalTokens,
    },
  };
}

export function accumulateUsageMetadata(
  acc: { inputTokens: number; outputTokens: number; totalTokens: number },
  usageMetadata: any
) {
  if (!usageMetadata || typeof usageMetadata !== 'object') return acc;
  const inTok = Math.max(0, Math.round(Number(usageMetadata.promptTokenCount ?? usageMetadata.input_tokens ?? 0)));
  const outTok = Math.max(0, Math.round(Number(usageMetadata.candidatesTokenCount ?? usageMetadata.output_tokens ?? 0)));
  const totTok = Math.max(
    inTok + outTok,
    Math.round(Number(usageMetadata.totalTokenCount ?? usageMetadata.total_tokens ?? 0))
  );
  acc.inputTokens += inTok;
  acc.outputTokens += outTok;
  acc.totalTokens += totTok;
  return acc;
}

/**
 * Invoke Anthropic Messages API or OpenAI Chat Completions API via standard fetch.
 * Server-side only; never pass API keys from browser clients.
 */
export async function invokeExternalProvider({
  provider,
  model,
  apiKey,
  baseUrl = '',
  contents = [],
  systemInstruction = '',
  toolDeclarations = [],
  maxTokens = 4096,
  signal = undefined,
  timeoutMs = 60_000,
  fetchFn = globalThis.fetch,
}: {
  provider: Exclude<EscalationProviderId, 'gemini'>;
  model: string;
  apiKey: string;
  baseUrl?: string;
  contents?: any[];
  systemInstruction?: string;
  toolDeclarations?: any[];
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof globalThis.fetch;
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw Object.assign(new Error(`Missing API key for escalation provider "${provider}"`), {
      status: 401,
      provider,
    });
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Global fetch is unavailable for external provider invocation');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    ctrl.abort(Object.assign(new Error(`${provider} (${model}) request timed out`), { name: 'TimeoutError', status: 504 }));
  }, Math.max(1000, Math.min(180_000, Number(timeoutMs) || 60_000)));

  const onOuterAbort = () => ctrl.abort(signal?.reason || new Error('Request aborted'));
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw Object.assign(new Error(`${provider} request aborted`), { name: 'AbortError', status: 504 });
    }
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  try {
    let url = '';
    let headers: Record<string, string> = {};
    let bodyPayload: Record<string, any> = {};

    if (provider === 'anthropic') {
      const root = validateExternalBaseUrl(baseUrl, DEFAULT_ANTHROPIC_BASE_URL);
      url = `${root}/v1/messages`;
      headers = {
        'Content-Type': 'application/json',
        'x-api-key': cleanKey,
        'anthropic-version': '2023-06-01',
      };
      bodyPayload = toAnthropicMessagesPayload({ model, contents, systemInstruction, toolDeclarations, maxTokens });
    } else if (provider === 'openai') {
      const root = validateExternalBaseUrl(baseUrl, DEFAULT_OPENAI_BASE_URL);
      url = root.endsWith('/chat/completions') ? root : `${root}/chat/completions`;
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      };
      bodyPayload = toOpenAiChatPayload({ model, contents, systemInstruction, toolDeclarations, maxTokens });
    } else {
      throw new Error(`Unsupported external provider "${provider}"`);
    }

    const resp = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload),
      signal: ctrl.signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      const snippet = errBody.replace(/\s+/g, ' ').slice(0, 260);
      throw Object.assign(
        new Error(`${provider} (${model}) returned HTTP ${resp.status}${snippet ? `: ${snippet}` : ''}`),
        { status: resp.status, provider }
      );
    }

    const json = await resp.json();
    const parsed = provider === 'anthropic' ? fromAnthropicResponse(json) : fromOpenAiResponse(json);
    return {
      ...parsed,
      provider,
      model: stripProviderPrefix(model),
    };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}
