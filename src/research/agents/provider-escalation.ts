/**
 * Pure runtime-agnostic provider detection, usage accumulation, and
 * partial-trajectory escalation routing (SWE-Router / ACRouter pattern).
 */

export type ModelProviderId = 'google' | 'anthropic' | 'openai' | 'external';

export interface EscalationTarget {
  provider: 'anthropic' | 'openai';
  model: string;
  tier: 'frontier' | 'balanced';
  baseUrl?: string;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export function detectProviderForModel(model = ''): ModelProviderId {
  const m = String(model || '').trim().toLowerCase();
  if (!m) return 'google';
  if (m.includes('claude') || m.includes('anthropic')) return 'anthropic';
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') || m.includes('openai') || m.includes('codex')) {
    return 'openai';
  }
  if (m.includes('gemini') || m.includes('learnlm') || m.includes('gemma')) return 'google';
  return 'external';
}

export function accumulateUsageMetadata(
  totals: UsageTotals,
  usageMetadata: Record<string, any> | null | undefined
): UsageTotals {
  if (!usageMetadata || typeof usageMetadata !== 'object') return totals;
  const inTok = Number(usageMetadata.promptTokenCount ?? usageMetadata.inputTokens ?? usageMetadata.input_tokens ?? 0);
  const outTok = Number(usageMetadata.candidatesTokenCount ?? usageMetadata.outputTokens ?? usageMetadata.output_tokens ?? 0);
  const totTok = Number(usageMetadata.totalTokenCount ?? usageMetadata.totalTokens ?? usageMetadata.total_tokens ?? (inTok + outTok));
  if (Number.isFinite(inTok) && inTok > 0) totals.inputTokens += Math.round(inTok);
  if (Number.isFinite(outTok) && outTok > 0) totals.outputTokens += Math.round(outTok);
  if (Number.isFinite(totTok) && totTok > 0) totals.totalTokens += Math.round(totTok);
  return totals;
}

export function getAvailableEscalationTargets(
  env: Record<string, any> = {},
  _currentModel = ''
): EscalationTarget[] {
  const targets: EscalationTarget[] = [];
  if (env?.ANTHROPIC_API_KEY) {
    targets.push({
      provider: 'anthropic',
      model: String(env.ANTHROPIC_ESCALATION_MODEL || 'claude-sonnet-4-20250514'),
      tier: 'frontier',
      ...(env.ANTHROPIC_BASE_URL ? { baseUrl: String(env.ANTHROPIC_BASE_URL) } : {}),
    });
  }
  if (env?.OPENAI_API_KEY) {
    targets.push({
      provider: 'openai',
      model: String(env.OPENAI_ESCALATION_MODEL || 'gpt-4.1'),
      tier: 'frontier',
      ...(env.OPENAI_BASE_URL ? { baseUrl: String(env.OPENAI_BASE_URL) } : {}),
    });
  }
  return targets;
}

export interface FeedbackEntry {
  signature: string;
  bucket: string;
  provider: string;
  model: string;
  pass: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  rounds: number;
  escalated: boolean;
  reasons: string[];
  ts: string;
}

export function createAcRouterFeedbackLog(initialEntries: FeedbackEntry[] = []) {
  const entries: FeedbackEntry[] = Array.isArray(initialEntries) ? [...initialEntries] : [];
  return {
    record(entry: Omit<FeedbackEntry, 'ts'> & { ts?: string }) {
      const full: FeedbackEntry = {
        ...entry,
        ts: entry.ts || new Date().toISOString(),
      };
      entries.push(full);
      if (entries.length > 500) entries.splice(0, entries.length - 500);
      return full;
    },
    getEntries() {
      return [...entries];
    },
    summarize() {
      const total = entries.length;
      const passed = entries.filter(e => e.pass).length;
      return {
        total,
        passed,
        passRate: total ? Number((passed / total).toFixed(3)) : 0,
      };
    },
    exportState() {
      return [...entries];
    },
  };
}

export function evaluatePartialTrajectoryEscalation({
  round = 0,
  minExplorationTurns = 2,
  alreadyEscalated = false,
  traceSteps = [],
  taskQuery = '',
  domainPackId = '',
  availableTargets = [],
  excludedTargetKeys = new Set<string>(),
}: {
  round?: number;
  minExplorationTurns?: number;
  alreadyEscalated?: boolean;
  traceSteps?: any[];
  taskQuery?: string;
  domainPackId?: string;
  availableTargets?: EscalationTarget[];
  excludedTargetKeys?: Set<string> | string[];
} = {}) {
  const excluded = excludedTargetKeys instanceof Set
    ? excludedTargetKeys
    : new Set(Array.isArray(excludedTargetKeys) ? excludedTargetKeys : []);
  const sig = `${domainPackId || 'coding'}|${String(taskQuery || '').toLowerCase().slice(0, 48)}`;
  const bucket = `${domainPackId || 'coding'}|general`;

  if (round < minExplorationTurns) {
    return {
      phase: 'explore',
      shouldEscalate: false,
      target: null,
      reasons: [],
      signals: {},
      taskSignature: sig,
      taskBucket: bucket,
      rankedTargets: [],
    };
  }

  const steps = Array.isArray(traceSteps) ? traceSteps : [];
  const recent = steps.slice(-8);
  const failureCount = recent.filter(s => s?.ok === false || s?.status === 'error' || /fail|error/i.test(String(s?.summary || ''))).length;
  const reasons: string[] = [];
  if (failureCount >= 3) reasons.push('repeated_tool_failures');
  if (round >= 10 && failureCount >= 1) reasons.push('long_stalled_trajectory');

  const rankedTargets = (Array.isArray(availableTargets) ? availableTargets : []).filter(
    t => !excluded.has(`${t.provider}:${t.model}`)
  );

  const shouldEscalate = !alreadyEscalated && reasons.length > 0 && rankedTargets.length > 0;
  return {
    phase: shouldEscalate ? 'escalate' : 'continue',
    shouldEscalate,
    target: shouldEscalate ? rankedTargets[0] : null,
    reasons,
    signals: { failureCount, round },
    taskSignature: sig,
    taskBucket: bucket,
    rankedTargets,
  };
}
