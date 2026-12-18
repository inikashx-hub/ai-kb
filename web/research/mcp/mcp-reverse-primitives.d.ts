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
//# sourceMappingURL=mcp-reverse-primitives.d.ts.map