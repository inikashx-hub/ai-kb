/**
 * Minimal Gemini-only usage accounting & shared tool/model types.
 * Replaced `provider-escalation.ts` (1,019 LOC) when running AI-KB in Gemini-only mode.
 */

export type EscalationProvider = 'gemini';

export const DEFAULT_EXPLORATION_MODEL = 'gemini-4-hydrogen';

export interface EscalationTarget {
  provider: EscalationProvider;
  model: string;
  baseUrl?: string;
  tier?: 'standard' | 'frontier';
  priority?: number;
  passRate?: number;
  attempts?: number;
}

export interface EscalationUsageAcc {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ToolDeclarationLike {
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export function detectProviderForModel(_model = ''): EscalationProvider {
  return 'gemini';
}

export function accumulateUsageMetadata(
  acc: EscalationUsageAcc,
  usage: Record<string, unknown> | null = null
): EscalationUsageAcc {
  if (!acc || !usage || typeof usage !== 'object') return acc;
  const rawInput = Number(usage.promptTokenCount ?? usage.inputTokens ?? usage.input_tokens ?? 0);
  const rawOutput = Number(usage.candidatesTokenCount ?? usage.outputTokens ?? usage.output_tokens ?? 0);
  const input = Number.isFinite(rawInput) && rawInput > 0 ? rawInput : 0;
  const output = Number.isFinite(rawOutput) && rawOutput > 0 ? rawOutput : 0;
  const rawTotal = usage.totalTokenCount ?? usage.totalTokens ?? usage.total_tokens;
  const sum = input + output;
  const parsedTotal = rawTotal !== undefined && rawTotal !== null ? Number(rawTotal) : sum;
  const total =
    Number.isFinite(parsedTotal) && (parsedTotal > 0 || (parsedTotal === 0 && sum === 0))
      ? parsedTotal
      : sum;
  acc.inputTokens += input;
  acc.outputTokens += output;
  acc.totalTokens += total;
  return acc;
}
