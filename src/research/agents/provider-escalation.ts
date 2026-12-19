export type EscalationProvider = 'gemini' | 'anthropic' | 'openai';

export interface EscalationTarget {
  provider: EscalationProvider;
  model: string;
  baseUrl?: string;
  tier?: 'standard' | 'frontier';
}

export function detectProviderForModel(model = ''): EscalationProvider {
  const m = String(model || '').trim().toLowerCase();
  if (m.includes('claude') || m.includes('sonnet') || m.includes('opus') || m.includes('haiku')) {
    return 'anthropic';
  }
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') || m.includes('codex')) {
    return 'openai';
  }
  return 'gemini';
}

export function getAvailableEscalationTargets(env: Record<string, any> = {}): EscalationTarget[] {
  const targets: EscalationTarget[] = [];
  if (env.ANTHROPIC_API_KEY) {
    targets.push({
      provider: 'anthropic',
      model: String(env.ANTHROPIC_ESCALATION_MODEL || 'claude-sonnet-4-5'),
      baseUrl: String(env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'),
      tier: 'frontier',
    });
  }
  if (env.OPENAI_API_KEY) {
    targets.push({
      provider: 'openai',
      model: String(env.OPENAI_ESCALATION_MODEL || 'gpt-4.1'),
      baseUrl: String(env.OPENAI_BASE_URL || 'https://api.openai.com'),
      tier: 'frontier',
    });
  }
  return targets;
}

export function accumulateUsageMetadata(
  acc: { inputTokens: number; outputTokens: number; totalTokens: number },
  usage: any = null
) {
  if (!acc || !usage || typeof usage !== 'object') return acc;
  const input = Number(usage.promptTokenCount ?? usage.inputTokens ?? usage.input_tokens ?? 0);
  const output = Number(usage.candidatesTokenCount ?? usage.outputTokens ?? usage.output_tokens ?? 0);
  const total = Number(usage.totalTokenCount ?? usage.totalTokens ?? usage.total_tokens ?? (input + output));
  acc.inputTokens += Number.isFinite(input) ? input : 0;
  acc.outputTokens += Number.isFinite(output) ? output : 0;
  acc.totalTokens += Number.isFinite(total) ? total : 0;
  return acc;
}

export function createAcRouterFeedbackLog(maxEntries = 400) {
  const entries: any[] = [];
  const cap = Math.max(20, Number(maxEntries) || 400);
  return {
    record(entry: any) {
      const rec = { ...entry, at: entry?.at || new Date().toISOString() };
      entries.push(rec);
      if (entries.length > cap) entries.splice(0, entries.length - cap);
      return rec;
    },
    list() {
      return entries.slice();
    },
    getStats() {
      const total = entries.length;
      const passed = entries.filter(e => e?.pass).length;
      return { total, passed, passRate: total > 0 ? passed / total : 0 };
    },
  };
}

export function evaluatePartialTrajectoryEscalation(input: {
  round?: number;
  minExplorationTurns?: number;
  currentModel?: string;
  alreadyEscalated?: boolean;
  traceSteps?: any[];
  taskQuery?: string;
  domainPackId?: string;
  availableTargets?: EscalationTarget[];
  excludedTargetKeys?: Set<string>;
} = {}) {
  const round = Number(input.round || 0);
  const minExplore = Number(input.minExplorationTurns ?? 2);
  const taskSignature = `${input.domainPackId || 'coding'}|${String(input.taskQuery || '').slice(0, 48).replace(/\s+/g, '_')}`;
  const taskBucket = `${input.domainPackId || 'coding'}|general`;

  if (round < minExplore && !input.alreadyEscalated) {
    return { phase: 'explore', shouldEscalate: false, target: null, reasons: [], taskSignature, taskBucket };
  }
  if (input.alreadyEscalated) {
    return { phase: 'escalated', shouldEscalate: false, target: null, reasons: [], taskSignature, taskBucket };
  }

  const steps = Array.isArray(input.traceSteps) ? input.traceSteps : [];
  const recentErrors = steps.slice(-4).filter(s => s?.status === 'error' || s?.status === 'blocked').length;
  const reasons: string[] = [];
  if (recentErrors >= 2) reasons.push('repeated_tool_errors');
  if (round >= 6 && steps.length >= 6) reasons.push('long_horizon_stall');

  const excluded = input.excludedTargetKeys || new Set<string>();
  const targets = (Array.isArray(input.availableTargets) ? input.availableTargets : []).filter(
    t => !excluded.has(`${t.provider}:${t.model}`)
  );

  if (reasons.length > 0 && targets.length > 0) {
    return {
      phase: 'escalate',
      shouldEscalate: true,
      target: targets[0],
      rankedTargets: targets,
      reasons,
      signals: { recentErrors, round },
      taskSignature,
      taskBucket,
    };
  }
  return {
    phase: 'continue',
    shouldEscalate: false,
    target: null,
    reasons: [],
    signals: { recentErrors, round },
    taskSignature,
    taskBucket,
  };
}
