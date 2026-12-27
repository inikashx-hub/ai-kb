export type EscalationProvider = 'gemini' | 'anthropic' | 'openai';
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
export interface AcRouterFeedbackEntry {
    signature?: string;
    bucket?: string;
    provider?: string;
    model?: string;
    pass?: boolean;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    escalated?: boolean;
    at?: string;
}
export interface PartialTrajectorySignals {
    round: number;
    recentErrors: number;
    repeatedEditFailures: boolean;
    editFailureCount: number;
    failingTests: boolean;
    growingStackTrace: boolean;
    filesTouchedCount: number;
    filesTouched: string[];
    filesReadCount?: number;
    filesRead?: string[];
}
export interface GeminiContentPart {
    text?: string;
    inlineData?: {
        mimeType?: string;
        data?: string;
    };
    functionCall?: {
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
    };
    functionResponse?: {
        id?: string;
        name?: string;
        response?: Record<string, unknown>;
    };
}
export interface GeminiTurn {
    role?: string;
    parts?: GeminiContentPart[];
}
export interface ToolDeclarationLike {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
}
export declare function validateExternalBaseUrl(rawUrl?: string, fallbackUrl?: string): string;
export declare function detectProviderForModel(model?: string): EscalationProvider;
export declare function collectProviderApiKeys(env?: Record<string, unknown>): {
    geminiKey: string;
    anthropicKey: string;
    openaiKey: string;
    hasGemini: boolean;
    hasAnthropic: boolean;
    hasOpenai: boolean;
    anthropicModel: string;
    openaiModel: string;
    geminiEscalationModel: string;
    anthropicBaseUrl: string;
    openaiBaseUrl: string;
};
interface GetTargetsOptions {
    env?: Record<string, unknown>;
    currentModel?: string;
    allowPaidGeminiEscalation?: boolean;
}
export declare function getAvailableEscalationTargets(envOrOpts?: Record<string, unknown> | GetTargetsOptions): EscalationTarget[];
export declare function toAnthropicMessagesPayload(opts: {
    model: string;
    contents?: GeminiTurn[];
    systemInstruction?: string;
    toolDeclarations?: ToolDeclarationLike[];
    maxTokens?: number;
}): {
    model: string;
    max_tokens: number;
    system?: string | undefined;
    messages: {
        role: 'user' | 'assistant';
        content: Array<Record<string, unknown>>;
    }[];
    tools?: {
        name: string;
        description: string;
        input_schema: Record<string, unknown>;
    }[] | undefined;
};
export declare function fromAnthropicResponse(json?: Record<string, unknown>): {
    text: string;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, unknown>;
    }[];
    content: {
        role: string;
        parts: GeminiContentPart[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
};
export declare function toOpenAiChatPayload(opts: {
    model: string;
    contents?: GeminiTurn[];
    systemInstruction?: string;
    toolDeclarations?: ToolDeclarationLike[];
}): {
    model: string;
    messages: Record<string, unknown>[];
    tools?: {
        type: string;
        function: {
            name: string;
            description: string;
            parameters: Record<string, unknown>;
        };
    }[] | undefined;
};
export declare function fromOpenAiResponse(json?: Record<string, unknown>): {
    text: string;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, unknown>;
        argsParseError?: boolean;
        rawArguments?: string;
    }[];
    content: {
        role: string;
        parts: GeminiContentPart[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
};
export declare function invokeExternalProvider(opts: {
    provider: 'anthropic' | 'openai';
    model: string;
    apiKey: string;
    baseUrl?: string;
    contents?: GeminiTurn[];
    systemInstruction?: string;
    toolDeclarations?: ToolDeclarationLike[];
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
}): Promise<{
    text: string;
    functionCalls: {
        id: string;
        name: string;
        args: Record<string, unknown>;
    }[];
    content: {
        role: string;
        parts: GeminiContentPart[];
    };
    usageMetadata: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
}>;
export declare function accumulateUsageMetadata(acc: EscalationUsageAcc, usage?: Record<string, unknown> | null): EscalationUsageAcc;
export declare function buildTaskSignature(input?: {
    taskQuery?: string;
    signals?: Partial<PartialTrajectorySignals>;
    domainPackId?: string;
}): {
    signature: string;
    bucket: string;
    flags: string[];
};
export declare function extractPartialTrajectorySignals(input?: {
    activeContents?: GeminiTurn[];
    traceSteps?: Array<{
        status?: string;
    }>;
    round?: number;
}): PartialTrajectorySignals;
export declare function createAcRouterFeedbackLog(maxEntries?: number, initialEntries?: AcRouterFeedbackEntry[]): {
    record(entry: AcRouterFeedbackEntry): AcRouterFeedbackEntry;
    list(): AcRouterFeedbackEntry[];
    getEntries(): AcRouterFeedbackEntry[];
    rankTargets(opts?: {
        signature?: string;
        bucket?: string;
        candidates?: EscalationTarget[];
    }): EscalationTarget[];
    getStats(): {
        total: number;
        passed: number;
        passRate: number;
    };
};
export declare function evaluatePartialTrajectoryEscalation(input?: {
    round?: number;
    minExplorationTurns?: number;
    currentModel?: string;
    alreadyEscalated?: boolean;
    traceSteps?: Array<{
        status?: string;
    }>;
    activeContents?: GeminiTurn[];
    taskQuery?: string;
    domainPackId?: string;
    availableTargets?: EscalationTarget[];
    excludedTargetKeys?: Set<string>;
}): {
    phase: string;
    shouldEscalate: boolean;
    target: null;
    reasons: string[];
    signals: PartialTrajectorySignals;
    taskSignature: string;
    taskBucket: string;
    rankedTargets?: undefined;
} | {
    phase: string;
    shouldEscalate: boolean;
    target: EscalationTarget;
    rankedTargets: EscalationTarget[];
    reasons: string[];
    signals: PartialTrajectorySignals;
    taskSignature: string;
    taskBucket: string;
};
export {};
//# sourceMappingURL=provider-escalation.d.ts.map