import { type TwoWayElicitationField } from './mcp-bidirectional-bridge.js';
export declare const MCP_REVERSE_METHODS: readonly ['notifications/resources/updated', 'notifications/tools/list_changed', 'resources/subscribe', 'resources/unsubscribe', 'elicitation/create', 'sampling/createMessage'];
export type McpReverseMethod = (typeof MCP_REVERSE_METHODS)[number];
export declare const MAX_REVERSE_SUBSCRIPTIONS = 24;
export declare const MAX_SAMPLING_HISTORY = 25;
export declare const MAX_SAMPLING_TOKENS_CAP = 1200;
export interface ReverseResourceSubscription {
    subscriptionId: string;
    sourceConnectorId: string;
    sourceConnectorName: string;
    resourceUriPattern: string;
    targetConnectorId: string;
    targetConnectorName: string;
    targetAction: 'elicitation_confirm' | 'read_sync' | 'sampling_transform_confirm';
    transformPrompt: string;
    transformPromptFlagged?: boolean;
    enabled: boolean;
    hitCount: number;
    lastTriggeredAt: string;
    createdAt: string;
}
export interface SamplingMessageItem {
    role: 'user' | 'assistant';
    text: string;
}
export interface NormalizedSamplingRequest {
    systemPrompt: string;
    messages: SamplingMessageItem[];
    maxTokens: number;
    temperature: number;
    modelHint: string;
    includeContext: 'none' | 'thisServer' | 'allServers';
    injectionFlagged: boolean;
    injectionReasons: string[];
    rawCharCount: number;
}
export interface SamplingHistoryRecord {
    samplingId: string;
    connectorId: string;
    connectorName: string;
    targetAudience: string;
    originAttested: boolean;
    authVerifiedBy: string;
    modelUsed: string;
    status: 'completed' | 'blocked' | 'unconfigured';
    injectionFlagged: boolean;
    injectionReasons: string[];
    promptPreview: string;
    responsePreview: string;
    maxTokens: number;
    createdAt: string;
}
export interface ParsedReverseRpcEnvelope {
    ok: boolean;
    id: string | number | null;
    isNotification: boolean;
    method: McpReverseMethod | '';
    params: Record<string, any>;
    errorCode?: number;
    errorMessage?: string;
}
export declare function parseReverseJsonRpcEnvelope(raw: any): ParsedReverseRpcEnvelope;
export declare function normalizeReverseSubscription(raw?: any, { sourceConnector, targetConnector, nowIso, }?: {
    sourceConnector?: any;
    targetConnector?: any;
    nowIso?: string;
}): ReverseResourceSubscription;
export declare function matchResourcePattern(pattern?: string, uri?: string): boolean;
export declare function matchReverseSubscriptions(subscriptions?: ReverseResourceSubscription[], sourceConnectorId?: string, resourceUri?: string): ReverseResourceSubscription[];
export declare function normalizeReverseElicitationParams(params?: any, connector?: any, allowLocalhost?: boolean): {
    elicitationId: string;
    message: string;
    callbackUrl: string;
    requestedSchema: Record<string, any>;
    requestedFields: TwoWayElicitationField[];
    injectionFlagged: boolean;
    injectionReasons: string[];
};
export declare function validateElicitationResponseContent(requestedSchemaOrFields: any, content?: any): {
    ok: boolean;
    normalized: Record<string, any>;
    errors: string[];
};
export declare function normalizeReverseSamplingRequest(params?: any, connector?: any): {
    ok: true;
    request: NormalizedSamplingRequest;
} | {
    ok: false;
    error: string;
};
export declare function buildOriginIsolatedSamplingPrompt(normalized: NormalizedSamplingRequest, connector?: any): {
    systemInstruction: string;
    contents: Array<{
        role: 'user' | 'model';
        parts: Array<{
            text: string;
        }>;
    }>;
};
export declare function buildSamplingResultPayload({ text, model, connector, injectionFlagged, injectionReasons, }: {
    text?: string;
    model?: string;
    connector?: any;
    injectionFlagged?: boolean;
    injectionReasons?: string[];
}): {
    role: 'assistant';
    content: {
        type: 'text';
        text: string;
    };
    model: string;
    stopReason: 'endTurn';
    _meta: {
        originAttested: boolean;
        targetAudience: string;
        injectionFlagged: boolean;
        injectionReasons: string[];
    };
};
export declare function summarizeReversePrimitivesOverview({ connectors, subscriptions, samplingHistory, sseSubscriberCount, }?: {
    connectors?: any[];
    subscriptions?: ReverseResourceSubscription[];
    samplingHistory?: SamplingHistoryRecord[];
    sseSubscriberCount?: number;
}): {
    activeSubscriptionCount: number;
    totalSubscriptionCount: number;
    samplingCount: number;
    blockedSamplingCount: number;
    reverseNotificationCount: any;
    driftFlaggedCount: number;
    sseSubscriberCount: number;
    subscriptions: ReverseResourceSubscription[];
    samplingHistory: SamplingHistoryRecord[];
};
export type ServerInitiatedRequestKind = 'elicitation/create' | 'sampling/createMessage' | 'input_required';
export interface ServerInitiatedCheckpointEnvelope {
    envelopeId: string;
    kind: ServerInitiatedRequestKind;
    connectorId: string;
    connectorName: string;
    toolName: string;
    rawToolName: string;
    callId: string;
    taskId: string;
    elicitationId: string;
    rpcId: string | number | null;
    origin: string;
    targetAudience: string;
    originAttested: boolean;
    driftDetected: boolean;
    callbackUrl: string;
    title: string;
    message: string;
    untrustedDataTag: string;
    injectionFlagged: boolean;
    injectionReasons: string[];
    requestedSchema: Record<string, any>;
    requestedFields: TwoWayElicitationField[];
    samplingRequest: NormalizedSamplingRequest | null;
    isolatedSamplingPrompt: {
        systemInstruction: string;
        contents: Array<{
            role: 'user' | 'model';
            parts: Array<{
                text: string;
            }>;
        }>;
    } | null;
    createdAt: string;
}
export declare function coerceFieldsToJsonSchema(schemaOrFields: any, fallbackTitle?: string): Record<string, any>;
export declare function normalizeServerInitiatedCheckpointEnvelope({ kind, payload, connector, toolName, rawToolName, callId, taskId, elicitationId, rpcId, rawRes, allowLocalhost, nowIso, }: {
    kind: ServerInitiatedRequestKind;
    payload?: any;
    connector?: any;
    toolName?: string;
    rawToolName?: string;
    callId?: string;
    taskId?: string;
    elicitationId?: string;
    rpcId?: string | number | null;
    rawRes?: any;
    allowLocalhost?: boolean;
    nowIso?: string;
}): ServerInitiatedCheckpointEnvelope;
export declare function detectServerInitiatedCheckpointFromToolResult(rawRes: any, connector?: any, { toolName, rawToolName, callId, allowLocalhost, }?: {
    toolName?: string;
    rawToolName?: string;
    callId?: string;
    allowLocalhost?: boolean;
}): {
    kind: ServerInitiatedRequestKind;
    envelope: ServerInitiatedCheckpointEnvelope;
} | null;
export declare function buildUnifiedBlockingCheckpointApproval({ callId, envelope, toolName, rawToolName, args, connector, runtime, jobId, runId, }: {
    callId?: string;
    envelope: ServerInitiatedCheckpointEnvelope;
    toolName?: string;
    rawToolName?: string;
    args?: Record<string, any>;
    connector?: any;
    runtime?: string;
    jobId?: string;
    runId?: string;
}): {
    kind: string;
    checkpointKind: ServerInitiatedRequestKind;
    question: string;
    detail: string;
    options: string[];
    requiresInput: boolean;
    pendingToolAction: {
        approvalId: string;
        callId: string;
        kind: string;
        checkpointKind: ServerInitiatedRequestKind;
        category: string;
        runtime: string;
        jobId?: string | undefined;
        runId?: string | undefined;
        serverId: string;
        serverName: string;
        toolName: string;
        rawToolName: string;
        args: Record<string, any>;
        title: string;
        question: string;
        summary: string;
        detail: string;
        origin: string;
        targetAudience: string;
        originAttested: boolean;
        driftDetected: boolean;
        untrustedDataTag: string;
        injectionFlagged: boolean;
        injectionReasons: string[];
        tainted: boolean;
        taintReasons: string[];
        requiresPasskey: boolean;
        requiresInput: boolean;
        requestedSchema: Record<string, any>;
        requestedFields: TwoWayElicitationField[];
        checkpointEnvelope: ServerInitiatedCheckpointEnvelope;
    };
};
export declare function resolveServerInitiatedCheckpointSubmission(envelope: ServerInitiatedCheckpointEnvelope | any, submission?: {
    action?: string;
    content?: any;
}): {
    ok: boolean;
    action: 'accept' | 'decline' | 'cancel';
    content: Record<string, any> | null;
    errors: string[];
    untrustedBoundaryAck: boolean;
};
//# sourceMappingURL=mcp-reverse-primitives.d.ts.map