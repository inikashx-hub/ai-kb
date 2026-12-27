/**
 * Minimal Gemini-only usage accounting & shared tool/model types.
 * Replaced `provider-escalation.ts` (1,019 LOC) when running AI-KB in Gemini-only mode.
 */
export type EscalationProvider = 'gemini';
export declare const DEFAULT_EXPLORATION_MODEL = "gemini-4-hydrogen";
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
export declare function detectProviderForModel(_model?: string): EscalationProvider;
export declare function accumulateUsageMetadata(acc: EscalationUsageAcc, usage?: Record<string, unknown> | null): EscalationUsageAcc;
//# sourceMappingURL=gemini-usage.d.ts.map