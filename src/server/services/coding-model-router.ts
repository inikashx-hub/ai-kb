import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
} from '../../research/agents/gemini-cascade.js';
import {
  detectProviderForModel,
  getAvailableEscalationTargets,
  type EscalationProvider,
  type EscalationTarget,
} from '../../research/agents/provider-escalation.js';

export type CodingModelTier = 'fast' | 'frontier';

export type CriticVerdict = 'APPROVE' | 'REVISE' | 'BLOCK';

export interface CodingModelTierConfig {
  fastModel: string;
  fastProvider: EscalationProvider;
  frontierModel: string;
  frontierProvider: EscalationProvider;
  criticTarget: EscalationTarget | null;
  largeEditLinesThreshold: number;
  criticMinDiffLines: number;
  criticMinFilesChanged: number;
  allowCrossProviderToolTurns: boolean;
}

export interface ResolveCodingModelTiersOptions {
  primaryModel?: string;
  fastModel?: string;
  frontierModel?: string;
  criticModel?: string;
  criticProvider?: EscalationProvider;
  env?: Record<string, string | undefined>;
  largeEditLinesThreshold?: number;
  criticMinDiffLines?: number;
  criticMinFilesChanged?: number;
  allowCrossProviderToolTurns?: boolean;
}

export interface CodingTurnToolCallLike {
  name: string;
  args?: Record<string, unknown>;
}

export interface CodingTurnToolResultLike {
  name: string;
  ok?: boolean;
  output?: string;
  error?: string;
}

export interface CodingTurnRoutingInput {
  round: number;
  taskText?: string;
  planMode?: boolean;
  lastToolCalls?: CodingTurnToolCallLike[];
  lastToolResults?: CodingTurnToolResultLike[];
  consecutiveFailures?: number;
  failedTestDetected?: boolean;
  lastDiffLines?: number;
  forceFrontier?: boolean;
  previousTier?: CodingModelTier | null;
}

export interface CodingTurnRouteDecision {
  round: number;
  tier: CodingModelTier;
  provider: EscalationProvider;
  model: string;
  reason: string;
  signals: string[];
  escalated: boolean;
  deescalated: boolean;
}

export interface CodingTurnRoutingSummary {
  fastModel: string;
  frontierModel: string;
  criticModel: string | null;
  criticProvider: EscalationProvider | null;
  totalTurns: number;
  fastTurns: number;
  frontierTurns: number;
  escalations: number;
  deescalations: number;
  fastTurnRatio: number;
  decisions: Array<{
    round: number;
    tier: CodingModelTier;
    model: string;
    provider: EscalationProvider;
    reason: string;
  }>;
}

export interface CodingDiffSummaryInput {
  patch?: string;
  filesChanged?: string[];
  additions?: number;
  deletions?: number;
  hadFailures?: boolean;
  verificationPassed?: boolean;
}

export interface CriticGateDecision {
  shouldRun: boolean;
  reason: string;
  riskScore: number;
  riskReasons: string[];
  diffLines: number;
  filesCount: number;
  criticTarget: EscalationTarget | null;
  writerProvider: EscalationProvider;
}

export interface CriticReviewResult {
  ran: boolean;
  skippedReason?: string;
  provider?: EscalationProvider;
  model?: string;
  verdict: CriticVerdict;
  summary: string;
  findings: string[];
  riskScore: number;
  riskReasons: string[];
}

export interface GeminiContentPartLike {
  text?: string;
  functionCall?: {
    name?: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name?: string;
    response?: Record<string, unknown>;
  };
}

export interface GeminiContentLike {
  role?: string;
  parts?: GeminiContentPartLike[];
}

const ROUTINE_READ_TOOL_RE =
  /^(?:code_read_file|code_glob|code_grep|code_diff|code_session_start|read_file|glob|grep|list_files)$/i;
const SMALL_EDIT_TOOL_RE = /^(?:code_edit_file|code_write_file|code_apply_patch)$/i;
const INSPECT_READ_ACTION_RE =
  /^(?:diagnostics|localize|lsp_symbols|lsp_hover|lsp_definition|lsp_references|task_status|task_logs)$/i;
const EXEC_TOOL_RE = /^(?:code_exec|vm_exec)$/i;

const FAILURE_OUTPUT_RE =
  /(?:\bFAIL(?:ED|URE)?\b|\bAssertionError\b|\bSyntaxError\b|\bTypeError\b|\bReferenceError\b|\berror\s+TS\d+\b|exit(?:\s+code)?[:=\s]+[1-9]\d*|non-zero|Traceback \(most recent call last\)|pre-commit syntax gate rejected|admission gate rolled back)/i;

const FRONTIER_TASK_RE =
  /\b(?:plan|architect|architecture|design|refactor|migrate|migration|debug|root\s*cause|intermittent|race\s+condition|deadlock|memory\s+leak|regression|security|auth|crypto|sandbox|multi[- ]file|ambiguous|why\s+(?:is|does|did|are)|failing\s+tests?)\b/i;

const FAST_TASK_RE =
  /\b(?:read|list|find|glob|grep|search|locate|summari[sz]e|explain\s+(?:this|the)\s+(?:file|line|log)|parse\s+(?:test|log)|rename\s+typo|fix\s+typo|update\s+comment|minor\s+edit)\b/i;

const HIGH_RISK_PATH_RE =
  /(?:auth|oauth|session|token|secret|credential|crypto|cipher|jwt|permission|policy|acl|rbac|sandbox|security|firewall|egress|billing|payment|stripe|migration|schema|firestore\.rules|package\.json|package-lock\.json|pnpm-lock\.yaml|server-coding\.mjs|execution-security|\.env)/i;

export const DEFAULT_LARGE_EDIT_LINES_THRESHOLD = 80;
export const DEFAULT_CRITIC_MIN_DIFF_LINES = 60;
export const DEFAULT_CRITIC_MIN_FILES_CHANGED = 3;
const DEFAULT_MAX_CRITIC_DIFF_CHARS = 16_000;

function pickFastDefaultModel(fallbackModels: readonly string[] = DEFAULT_FALLBACK_TEXT_MODELS): string {
  const flashCandidate = fallbackModels.find(m => /(?:flash|lite)/i.test(m));
  return flashCandidate || fallbackModels[0] || 'gemini-3.8-flash';
}

function getEnvValue(env: Record<string, string | undefined>, key: string): string {
  return String(env[key] || '').trim();
}

/**
 * Resolves the fast/frontier coding tiers and an independent cross-family critic target.
 * Critic is always chosen from a different model family than the writer (returns null if unavailable).
 */
export function resolveCodingModelTiers(opts: ResolveCodingModelTiersOptions = {}): CodingModelTierConfig {
  const env = opts.env || (typeof process !== 'undefined' ? process.env : {});
  const primaryModel = String(opts.primaryModel || '').trim() || DEFAULT_PRIMARY_TEXT_MODEL;
  const frontierModel =
    String(opts.frontierModel || '').trim() ||
    getEnvValue(env, 'CODING_FRONTIER_MODEL') ||
    primaryModel;
  const fastModel =
    String(opts.fastModel || '').trim() ||
    getEnvValue(env, 'CODING_FAST_MODEL') ||
    pickFastDefaultModel();

  const frontierProvider = detectProviderForModel(frontierModel);
  const fastProvider = detectProviderForModel(fastModel);

  const explicitCriticModel = String(opts.criticModel || '').trim() || getEnvValue(env, 'CODING_CRITIC_MODEL');
  const availableTargets = getAvailableEscalationTargets(env);

  let criticTarget: EscalationTarget | null = null;
  if (explicitCriticModel) {
    const provider = opts.criticProvider || detectProviderForModel(explicitCriticModel);
    if (provider !== frontierProvider) {
      const matched = availableTargets.find(t => t.provider === provider);
      criticTarget = {
        provider,
        model: explicitCriticModel,
        ...(matched?.baseUrl ? { baseUrl: matched.baseUrl } : {}),
        tier: 'frontier',
      };
    }
  } else {
    criticTarget = availableTargets.find(t => t.provider !== frontierProvider) || null;
  }

  return {
    fastModel,
    fastProvider,
    frontierModel,
    frontierProvider,
    criticTarget,
    largeEditLinesThreshold: Math.max(
      10,
      Math.floor(Number(opts.largeEditLinesThreshold) || DEFAULT_LARGE_EDIT_LINES_THRESHOLD)
    ),
    criticMinDiffLines: Math.max(
      1,
      Math.floor(Number(opts.criticMinDiffLines) || DEFAULT_CRITIC_MIN_DIFF_LINES)
    ),
    criticMinFilesChanged: Math.max(
      1,
      Math.floor(Number(opts.criticMinFilesChanged) || DEFAULT_CRITIC_MIN_FILES_CHANGED)
    ),
    allowCrossProviderToolTurns: Boolean(opts.allowCrossProviderToolTurns),
  };
}

function estimateEditCallLines(call: CodingTurnToolCallLike): number {
  const args = call.args || {};
  let maxLines = 0;
  for (const key of ['content', 'newText', 'patch']) {
    const value = args[key];
    if (typeof value === 'string' && value.length > 0) {
      const lines = value.split(/\r?\n/).length;
      if (lines > maxLines) maxLines = lines;
    }
  }
  return maxLines;
}

function isRoutineInspectAction(call: CodingTurnToolCallLike): boolean {
  if (call.name !== 'code_inspect') return false;
  const action = String(call.args?.action || '').trim();
  return INSPECT_READ_ACTION_RE.test(action);
}

function hasFailureInToolResults(results: CodingTurnToolResultLike[]): {
  anyFailed: boolean;
  failedTestOrExec: boolean;
  signals: string[];
} {
  let anyFailed = false;
  let failedTestOrExec = false;
  const signals: string[] = [];

  for (const res of results) {
    const combined = `${res.error || ''}\n${res.output || ''}`.slice(0, 6000);
    const isExec = EXEC_TOOL_RE.test(res.name);
    if (res.ok === false) {
      anyFailed = true;
      signals.push(`tool_failed:${res.name}`);
      if (isExec) failedTestOrExec = true;
    }
    if (FAILURE_OUTPUT_RE.test(combined)) {
      if (isExec) {
        failedTestOrExec = true;
        signals.push(`failed_test_or_exec:${res.name}`);
      } else if (res.ok === false) {
        signals.push(`failure_signal:${res.name}`);
      }
    }
  }

  return { anyFailed, failedTestOrExec, signals };
}

/**
 * Deterministic turn-by-turn coding router (Fusion / Perplexity style):
 * - Fast/cheap model for read, glob, grep, test-log parsing, and small edits.
 * - Frontier reasoning model for planning, ambiguous debugging, large edits, and failed-test recovery.
 * - Automatically de-escalates back to fast on subsequent routine turns.
 */
export function routeCodingTurn(
  input: CodingTurnRoutingInput,
  config: CodingModelTierConfig
): CodingTurnRouteDecision {
  const round = Math.max(1, Math.floor(Number(input.round) || 1));
  const taskText = String(input.taskText || '').trim();
  const calls = Array.isArray(input.lastToolCalls) ? input.lastToolCalls : [];
  const results = Array.isArray(input.lastToolResults) ? input.lastToolResults : [];
  const prevTier = input.previousTier ?? null;
  const signals: string[] = [];

  const selectDecision = (tier: CodingModelTier, reason: string): CodingTurnRouteDecision => {
    const targetModel = tier === 'frontier' ? config.frontierModel : config.fastModel;
    const targetProvider = tier === 'frontier' ? config.frontierProvider : config.fastProvider;
    // When cross-provider tool turns are disabled (e.g., provider lacks native function-calling adapter),
    // keep tool rounds on the Gemini family while honoring fast vs frontier tier selection.
    const mustStayGemini = !config.allowCrossProviderToolTurns && targetProvider !== 'gemini';
    const model = mustStayGemini
      ? tier === 'frontier'
        ? DEFAULT_PRIMARY_TEXT_MODEL
        : pickFastDefaultModel()
      : targetModel;
    const provider = mustStayGemini ? 'gemini' : targetProvider;
    return {
      round,
      tier,
      provider,
      model,
      reason,
      signals,
      escalated: prevTier === 'fast' && tier === 'frontier',
      deescalated: prevTier === 'frontier' && tier === 'fast',
    };
  };

  if (input.forceFrontier) {
    signals.push('force_frontier');
    return selectDecision('frontier', 'explicit_frontier_override');
  }

  if (input.planMode && round === 1) {
    signals.push('plan_mode');
    return selectDecision('frontier', 'plan_mode_reasoning');
  }

  const consecutiveFailures = Math.max(0, Number(input.consecutiveFailures) || 0);
  if (consecutiveFailures >= 1) {
    signals.push(`consecutive_failures:${consecutiveFailures}`);
    return selectDecision('frontier', 'failed_tool_recovery');
  }

  if (input.failedTestDetected) {
    signals.push('failed_test_detected');
    return selectDecision('frontier', 'failed_test_recovery');
  }

  const resultAnalysis = hasFailureInToolResults(results);
  if (resultAnalysis.failedTestOrExec) {
    signals.push(...resultAnalysis.signals);
    return selectDecision('frontier', 'failed_test_recovery');
  }
  if (resultAnalysis.anyFailed) {
    signals.push(...resultAnalysis.signals);
    return selectDecision('frontier', 'tool_error_recovery');
  }

  let maxEditLines = Math.max(0, Number(input.lastDiffLines) || 0);
  let hasPlanningInspect = false;
  let allRoutine = calls.length > 0;
  let sawReadOrParse = false;
  let sawSmallEdit = false;

  for (const call of calls) {
    if (call.name === 'code_inspect') {
      const action = String(call.args?.action || '').trim().toLowerCase();
      if (action === 'plan' || action === 'ultracode_scale' || action === 'verify_patch') {
        hasPlanningInspect = true;
        allRoutine = false;
        signals.push(`inspect:${action}`);
      } else if (isRoutineInspectAction(call)) {
        sawReadOrParse = true;
      } else {
        allRoutine = false;
      }
      continue;
    }
    if (ROUTINE_READ_TOOL_RE.test(call.name)) {
      sawReadOrParse = true;
      continue;
    }
    if (SMALL_EDIT_TOOL_RE.test(call.name)) {
      const lines = estimateEditCallLines(call);
      if (lines > maxEditLines) maxEditLines = lines;
      if (lines < config.largeEditLinesThreshold) {
        sawSmallEdit = true;
      } else {
        allRoutine = false;
      }
      continue;
    }
    if (EXEC_TOOL_RE.test(call.name)) {
      // Clean exec output (no failure signals detected above) can be parsed/summarized by fast model.
      sawReadOrParse = true;
      continue;
    }
    allRoutine = false;
  }

  if (maxEditLines >= config.largeEditLinesThreshold) {
    signals.push(`large_edit:${maxEditLines}`);
    return selectDecision('frontier', 'large_edit_reasoning');
  }

  if (hasPlanningInspect) {
    return selectDecision('frontier', 'planning_or_deep_debug');
  }

  if (round === 1) {
    if (taskText && FRONTIER_TASK_RE.test(taskText)) {
      signals.push('complex_task_prompt');
      return selectDecision('frontier', 'initial_planning_or_debugging');
    }
    if (taskText && FAST_TASK_RE.test(taskText)) {
      signals.push('routine_task_prompt');
      return selectDecision('fast', 'routine_initial_lookup_or_small_edit');
    }
    signals.push('default_fast_start');
    return selectDecision('fast', 'fast_start_exploration');
  }

  if (allRoutine) {
    if (sawSmallEdit) {
      signals.push('small_edit');
      return selectDecision('fast', 'small_edit_followthrough');
    }
    if (sawReadOrParse) {
      signals.push('routine_read_or_parse');
      return selectDecision('fast', 'read_search_or_log_parsing');
    }
  }

  signals.push('routine_followup');
  return selectDecision('fast', 'routine_followup');
}

/**
 * Extracts previous-round tool calls and responses from Gemini-formatted `contents`
 * so `managed-agent-harness.ts` can drive turn-by-turn routing directly.
 */
export function extractLastRoundToolActivity(contents: readonly GeminiContentLike[] = []): {
  lastToolCalls: CodingTurnToolCallLike[];
  lastToolResults: CodingTurnToolResultLike[];
} {
  const lastToolCalls: CodingTurnToolCallLike[] = [];
  const lastToolResults: CodingTurnToolResultLike[] = [];

  for (let i = contents.length - 1; i >= 0; i--) {
    const turn = contents[i];
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const responses = parts.filter(p => p?.functionResponse && p.functionResponse.name);
    if (responses.length > 0 && lastToolResults.length === 0) {
      for (const p of responses) {
        const resp = p.functionResponse?.response || {};
        const ok =
          resp.ok === false
            ? false
            : typeof resp.exitCode === 'number'
              ? resp.exitCode === 0
              : true;
        const output =
          typeof resp.output === 'string'
            ? resp.output
            : typeof resp.stdout === 'string'
              ? `${resp.stdout}\n${typeof resp.stderr === 'string' ? resp.stderr : ''}`
              : JSON.stringify(resp);
        lastToolResults.push({
          name: String(p.functionResponse?.name || ''),
          ok,
          output: output.slice(0, 6000),
          ...(typeof resp.error === 'string' ? { error: resp.error } : {}),
        });
      }
      continue;
    }
    const calls = parts.filter(p => p?.functionCall && p.functionCall.name);
    if (calls.length > 0) {
      for (const p of calls) {
        lastToolCalls.push({
          name: String(p.functionCall?.name || ''),
          args: p.functionCall?.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
        });
      }
      break;
    }
    if (lastToolResults.length > 0) break;
  }

  return { lastToolCalls, lastToolResults };
}

/**
 * Stateful wrapper around `routeCodingTurn` for live loops and telemetry.
 */
export function createCodingTurnRouter(opts: ResolveCodingModelTiersOptions & {
  taskText?: string;
  planMode?: boolean;
} = {}) {
  const config = resolveCodingModelTiers(opts);
  const decisions: CodingTurnRouteDecision[] = [];
  let previousTier: CodingModelTier | null = null;
  let fastTurns = 0;
  let frontierTurns = 0;
  let escalations = 0;
  let deescalations = 0;

  return {
    config,
    routeTurn(partial: Omit<CodingTurnRoutingInput, 'previousTier'> & { previousTier?: CodingModelTier | null }): CodingTurnRouteDecision {
      const decision = routeCodingTurn(
        {
          ...partial,
          taskText: partial.taskText ?? opts.taskText,
          planMode: partial.planMode ?? opts.planMode,
          previousTier: partial.previousTier !== undefined ? partial.previousTier : previousTier,
        },
        config
      );
      previousTier = decision.tier;
      decisions.push(decision);
      if (decision.tier === 'fast') fastTurns += 1;
      else frontierTurns += 1;
      if (decision.escalated) escalations += 1;
      if (decision.deescalated) deescalations += 1;
      return decision;
    },
    getSummary(): CodingTurnRoutingSummary {
      const totalTurns = decisions.length;
      return {
        fastModel: config.fastModel,
        frontierModel: config.frontierModel,
        criticModel: config.criticTarget?.model || null,
        criticProvider: config.criticTarget?.provider || null,
        totalTurns,
        fastTurns,
        frontierTurns,
        escalations,
        deescalations,
        fastTurnRatio: totalTurns > 0 ? Number((fastTurns / totalTurns).toFixed(3)) : 0,
        decisions: decisions.map(d => ({
          round: d.round,
          tier: d.tier,
          model: d.model,
          provider: d.provider,
          reason: d.reason,
        })),
      };
    },
  };
}

/**
 * Computes whether an independent cross-family critic pass on the final diff is justified
 * by diff size, file breadth, risky paths, or prior test/command failures.
 */
export function evaluateFinalDiffCriticGate(
  diff: CodingDiffSummaryInput,
  config: CodingModelTierConfig,
  writerModel = ''
): CriticGateDecision {
  const writerProvider = detectProviderForModel(writerModel || config.frontierModel);
  const patch = String(diff.patch || '').trim();
  const filesChanged = Array.isArray(diff.filesChanged)
    ? diff.filesChanged.map(f => String(f || '').trim()).filter(Boolean)
    : [];
  const additions = Math.max(0, Number(diff.additions) || 0);
  const deletions = Math.max(0, Number(diff.deletions) || 0);
  const diffLines = additions + deletions;
  const filesCount = filesChanged.length;
  const riskReasons: string[] = [];
  let riskScore = 0;

  if (!patch && diffLines === 0 && filesCount === 0) {
    return {
      shouldRun: false,
      reason: 'empty_diff',
      riskScore: 0,
      riskReasons,
      diffLines: 0,
      filesCount: 0,
      criticTarget: null,
      writerProvider,
    };
  }

  if (diffLines >= config.criticMinDiffLines) {
    riskScore += 2;
    riskReasons.push(`large_diff:${diffLines}_lines`);
  }
  if (filesCount >= config.criticMinFilesChanged) {
    riskScore += 2;
    riskReasons.push(`multi_file:${filesCount}_files`);
  }
  const highRiskFiles = filesChanged.filter(f => HIGH_RISK_PATH_RE.test(f));
  if (highRiskFiles.length > 0) {
    riskScore += 3;
    riskReasons.push(`high_risk_paths:${highRiskFiles.slice(0, 3).join(',')}`);
  }
  if (diff.hadFailures) {
    riskScore += 1;
    riskReasons.push('had_failure_recovery');
  }
  if (diff.verificationPassed === false) {
    riskScore += 2;
    riskReasons.push('verification_not_passing');
  }

  if (riskReasons.length === 0) {
    return {
      shouldRun: false,
      reason: 'low_risk_small_diff',
      riskScore,
      riskReasons,
      diffLines,
      filesCount,
      criticTarget: null,
      writerProvider,
    };
  }

  const target = config.criticTarget;
  if (!target || target.provider === writerProvider) {
    return {
      shouldRun: false,
      reason: 'no_independent_model_family_configured',
      riskScore,
      riskReasons,
      diffLines,
      filesCount,
      criticTarget: null,
      writerProvider,
    };
  }

  return {
    shouldRun: true,
    reason: 'diff_risk_justified',
    riskScore,
    riskReasons,
    diffLines,
    filesCount,
    criticTarget: target,
    writerProvider,
  };
}

export function buildCriticPrompt(params: {
  taskText: string;
  filesChanged: string[];
  patch: string;
  riskReasons: string[];
  hadFailures?: boolean;
}): string {
  const truncatedPatch =
    params.patch.length > DEFAULT_MAX_CRITIC_DIFF_CHARS
      ? `${params.patch.slice(0, DEFAULT_MAX_CRITIC_DIFF_CHARS)}\n\n[...diff truncated at ${DEFAULT_MAX_CRITIC_DIFF_CHARS} chars]`
      : params.patch;
  return [
    'You are an independent code review critic inspecting a final git diff produced by a different model family.',
    'Focus ONLY on concrete defects: logic bugs, regressions, security flaws, broken invariants, or unhandled failure paths.',
    'Respond using this exact format:',
    'VERDICT: APPROVE | REVISE | BLOCK',
    'SUMMARY: <one concise sentence>',
    'FINDINGS:',
    '- <finding or "None">',
    '',
    `Task: ${String(params.taskText || '').trim().slice(0, 1200)}`,
    `Changed files (${params.filesChanged.length}): ${params.filesChanged.slice(0, 25).join(', ') || 'unknown'}`,
    `Risk triggers: ${params.riskReasons.join(', ') || 'none'}`,
    `Prior failure recovery: ${params.hadFailures ? 'yes' : 'no'}`,
    '',
    '```diff',
    truncatedPatch,
    '```',
  ].join('\n');
}

export function parseCriticVerdict(rawText: string): {
  verdict: CriticVerdict;
  summary: string;
  findings: string[];
} {
  const text = String(rawText || '').trim();
  const verdictMatch = text.match(/\bVERDICT\s*:\s*(APPROVE|REVISE|BLOCK)\b/i);
  const verdictRaw = verdictMatch ? verdictMatch[1].toUpperCase() : 'APPROVE';
  const verdict: CriticVerdict =
    verdictRaw === 'BLOCK' ? 'BLOCK' : verdictRaw === 'REVISE' ? 'REVISE' : 'APPROVE';

  const summaryMatch = text.match(/\bSUMMARY\s*:\s*(.+)/i);
  const summary = summaryMatch
    ? summaryMatch[1].trim().slice(0, 320)
    : text.split(/\r?\n/)[0]?.trim().slice(0, 320) || `Critic returned ${verdict}.`;

  const findings: string[] = [];
  const findingsIdx = text.search(/\bFINDINGS\s*:/i);
  if (findingsIdx >= 0) {
    const tail = text.slice(findingsIdx).replace(/^\s*FINDINGS\s*:\s*/i, '');
    for (const line of tail.split(/\r?\n/)) {
      const cleaned = line.replace(/^\s*[-*•]\s+/, '').trim();
      if (!cleaned || /^none\.?$/i.test(cleaned)) continue;
      if (cleaned.startsWith('```')) break;
      findings.push(cleaned.slice(0, 280));
      if (findings.length >= 10) break;
    }
  }

  return { verdict, summary, findings };
}
