/**
 * Step 2: Partial-Trajectory Multi-Provider Model Escalation
 * - SWE-Router (arXiv:2607.00053): explore cheaply on `gemini-4-hydrogen` for 2–3 turns
 *   and escalate mid-trajectory only when concrete stall/complexity signals fire.
 * - ACRouter (arXiv:2606.22902): persist a lightweight JSON feedback log
 *   (task signature -> provider/model -> pass/fail/tokens) for Context -> Action -> Feedback routing.
 * - Thin zero-dependency provider adapters for Gemini, Anthropic Messages API, and OpenAI Chat Completions API.
 */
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
    rankedTargets: Array<EscalationTarget & {
        score: number;
        trials: number;
        passRate: number;
        avgTokens: number;
    }>;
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
export declare const ACROUTER_FEEDBACK_VERSION = 1;
export declare const DEFAULT_ACROUTER_MAX_ENTRIES = 240;
export declare const DEFAULT_EXPLORATION_MODEL = "gemini-4-hydrogen";
export declare const DEFAULT_MIN_EXPLORATION_TURNS = 2;
export declare const DEFAULT_MAX_FILES_BEFORE_ESCALATE = 3;
export declare const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
export declare const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export declare const DEFAULT_ANTHROPIC_ESCALATION_MODEL = "claude-sonnet-4-20250514";
export declare const DEFAULT_OPENAI_ESCALATION_MODEL = "gpt-4.1";
export declare const DEFAULT_GEMINI_ESCALATION_MODEL = "gemini-4-carbon";
export declare function validateExternalBaseUrl(rawUrl: string, fallbackUrl: string): string;
export declare function detectProviderForModel(model: string): EscalationProviderId;
export declare function stripProviderPrefix(model: string): string;
export declare function collectProviderApiKeys(env?: Record<string, any>): {
    anthropic: string;
    openai: string;
    hasGemini: boolean;
    anthropicModel: string;
    openaiModel: string;
    geminiEscalationModel: string;
    anthropicBaseUrl: string;
    openaiBaseUrl: string;
};
export declare function getAvailableEscalationTargets({ env, currentModel, includeGeminiEscalation, allowPaidGeminiEscalation, }?: {
    env?: Record<string, any>;
    currentModel?: string;
    includeGeminiEscalation?: boolean;
    allowPaidGeminiEscalation?: boolean;
}): EscalationTarget[];
/**
 * SWE-Router (arXiv:2607.00053): Extract stall & complexity signals from a partial multi-turn trajectory.
 */
export declare function extractPartialTrajectorySignals({ activeContents, traceSteps, round, maxFilesThreshold, }?: {
    activeContents?: any[];
    traceSteps?: any[];
    round?: number;
    maxFilesThreshold?: number;
}): PartialTrajectorySignals;
/**
 * Build a compact, deterministic task signature for ACRouter Context -> Action -> Feedback logging.
 */
export declare function buildTaskSignature({ taskQuery, signals, domainPackId, }?: {
    taskQuery?: string;
    signals?: PartialTrajectorySignals | null;
    domainPackId?: string;
}): {
    signature: string;
    bucket: string;
};
/**
 * ACRouter (arXiv:2606.22902): Tiny JSON experience log mapping
 * task signature -> provider/model -> pass/fail/tokens.
 */
export declare function createAcRouterFeedbackLog({ initialState, persistFn, nowFn, maxEntries, }?: {
    initialState?: Partial<AcRouterFeedbackSnapshot> | null;
    persistFn?: ((snapshot: AcRouterFeedbackSnapshot) => void) | null;
    nowFn?: () => number;
    maxEntries?: number;
}): {
    loadState: (raw: any) => void;
    toJSON: () => AcRouterFeedbackSnapshot;
    recordFeedback: (raw: Partial<AcRouterFeedbackEntry> & {
        model: string;
        pass: boolean;
    }) => AcRouterFeedbackEntry;
    rankTargets: ({ signature, bucket, candidates, }: {
        signature?: string;
        bucket?: string;
        candidates: EscalationTarget[];
    }) => {
        provider: EscalationProviderId;
        model: string;
        tier: 'explorer' | 'frontier' | 'escalation';
        priority: number;
        baseUrl?: string;
        apiKeyEnv?: string;
        score: number;
        trials: number;
        passRate: number;
        avgTokens: number;
    }[];
    getEntries: () => AcRouterFeedbackEntry[];
    getSummary: () => {
        version: number;
        totalEntries: number;
        byModel: Record<string, {
            trials: number;
            passes: number;
            totalTokens: number;
        }>;
    };
};
/**
 * Evaluate whether a running trajectory should stay on the cheap explorer (`gemini-4-hydrogen`)
 * or escalate mid-trajectory to the top ACRouter-ranked provider/model.
 */
export declare function evaluatePartialTrajectoryEscalation({ round, minExplorationTurns, explorationModel, currentModel, alreadyEscalated, activeContents, traceSteps, taskQuery, domainPackId, maxFilesThreshold, availableTargets, feedbackLog, }?: {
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
}): EscalationEvaluation;
export declare function toAnthropicMessagesPayload({ model, contents, systemInstruction, toolDeclarations, maxTokens, }: {
    model?: string;
    contents?: any[];
    systemInstruction?: string;
    toolDeclarations?: any[];
    maxTokens?: number;
}): Record<string, any>;
export declare function fromAnthropicResponse(json: any): {
    text: string;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, any>;
    }[];
    content: {
        role: string;
        parts: any[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
};
export declare function toOpenAiChatPayload({ model, contents, systemInstruction, toolDeclarations, maxTokens, }: {
    model?: string;
    contents?: any[];
    systemInstruction?: string;
    toolDeclarations?: any[];
    maxTokens?: number;
}): Record<string, any>;
export declare function fromOpenAiResponse(json: any): {
    text: any;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, any>;
    }[];
    content: {
        role: string;
        parts: any[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
};
export declare function accumulateUsageMetadata(acc: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
}, usageMetadata: any): {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
};
/**
 * Invoke Anthropic Messages API or OpenAI Chat Completions API via standard fetch.
 * Server-side only; never pass API keys from browser clients.
 */
export declare function invokeExternalProvider({ provider, model, apiKey, baseUrl, contents, systemInstruction, toolDeclarations, maxTokens, signal, timeoutMs, fetchFn, }: {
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
}): Promise<{
    text: any;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, any>;
    }[];
    content: {
        role: string;
        parts: any[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
    provider: "anthropic" | "openai";
    model: string;
}>;
//# sourceMappingURL=provider-escalation.d.ts.map