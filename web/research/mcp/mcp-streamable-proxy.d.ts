export declare const PROXY_EXECUTION_TIERS: readonly ['direct', 'confirm', 'sandbox'];
export type ProxyExecutionTier = (typeof PROXY_EXECUTION_TIERS)[number];
export declare function normalizeProxyExecutionTier(raw: unknown, connectorOrFallback?: {
    proxyExecutionTier?: unknown;
    writePolicy?: unknown;
    transport?: unknown;
} | ProxyExecutionTier | null): ProxyExecutionTier;
export interface ProxyExecutionPlanInput {
    connector?: Record<string, unknown> | null;
    method?: string;
    toolMeta?: Record<string, unknown> | null;
    rawToolName?: string;
    args?: Record<string, unknown>;
    requestedTier?: unknown;
    confirmed?: boolean;
    accessLevel?: 'read' | 'write';
}
export interface ProxyExecutionPlan {
    decision: 'execute' | 'confirm_required' | 'block';
    tier: ProxyExecutionTier;
    sandboxed: boolean;
    confirmed: boolean;
    reason: string;
    confirmChallenge: {
        tier: 'confirm';
        serverId: string;
        serverName: string;
        method: string;
        toolName: string;
        accessLevel: 'read' | 'write';
        args: Record<string, unknown>;
        message: string;
    } | null;
}
export interface McpToolAccessLike {
    name?: string;
    annotations?: {
        destructiveHint?: boolean;
        readOnlyHint?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export declare function classifyMcpToolAccess(tool?: McpToolAccessLike): 'read' | 'write';
export declare function resolveProxyExecutionPlan(input?: ProxyExecutionPlanInput): ProxyExecutionPlan;
export interface JsonRpcPendingEntry<T = unknown> {
    idKey: string;
    rpcId: string | number;
    method: string;
    createdAtMs: number;
    resolve: (value: T) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout> | null;
    abortCleanup: (() => void) | null;
}
export interface JsonRpcMultiplexerOptions {
    defaultTimeoutMs?: number;
    maxLineBufferBytes?: number;
    onServerMessage?: (msg: Record<string, unknown>) => void;
    onMalformedLine?: (line: string, err: unknown) => void;
}
export interface JsonRpcMultiplexerStats {
    activeCount: number;
    allocatedCount: number;
    resolvedCount: number;
    timedOutCount: number;
    abortedCount: number;
    serverMessagesCount: number;
    outOfOrderCount: number;
}
export interface JsonRpcMultiplexer {
    readonly pendingMap: Map<string, JsonRpcPendingEntry>;
    allocateId: () => number;
    register: <T = unknown>(rpcId: string | number, opts?: {
        method?: string;
        timeoutMs?: number;
        signal?: AbortSignal | null;
    }) => Promise<T>;
    dispatch: <T = unknown>(writeFn: (wireJson: string, id: string | number) => void, req: {
        id?: string | number;
        method: string;
        params?: Record<string, unknown>;
        timeoutMs?: number;
        isNotification?: boolean;
        signal?: AbortSignal | null;
    }) => Promise<T | null>;
    feedMessage: (msg: unknown) => boolean;
    feedLine: (line: string) => boolean;
    feedChunk: (chunk: string | {
        toString: (enc: string) => string;
    }) => number;
    rejectAll: (reason?: string) => number;
    size: () => number;
    getStats: () => JsonRpcMultiplexerStats;
}
export declare function createJsonRpcIdMultiplexer(options?: JsonRpcMultiplexerOptions): JsonRpcMultiplexer;
export interface NormalizedUnifiedProxyRequestItem {
    id: string | number | null;
    isNotification: boolean;
    isRestMode: boolean;
    serverId: string;
    method: string;
    params: Record<string, unknown>;
    executionTier: ProxyExecutionTier | '';
    confirmed: boolean;
    sessionId: string;
}
export interface ParsedUnifiedProxyPayload {
    ok: boolean;
    isBatch: boolean;
    items: NormalizedUnifiedProxyRequestItem[];
    error?: {
        code: number;
        message: string;
        id: string | number | null;
    };
}
export declare function parseUnifiedProxyRequest(rawBody: unknown, context?: {
    routeServerId?: string;
    queryServerId?: string;
    headerServerId?: string;
    headerExecutionTier?: string;
    headerConfirmed?: string | boolean;
    headerSessionId?: string;
}): ParsedUnifiedProxyPayload;
export declare function formatUnifiedProxyResponse({ id, isRestMode, result, error, executionMeta, }: {
    id?: string | number | null;
    isRestMode?: boolean;
    result?: unknown;
    error?: {
        code: number;
        message: string;
        data?: unknown;
    } | null;
    executionMeta?: Record<string, unknown> | null;
}): {
    jsonrpc: string;
    id: string | number | null;
    error: {
        code: number;
        message: string;
        data?: unknown;
    };
    _meta?: Record<string, unknown> | undefined;
} | {
    jsonrpc: string;
    id: string | number | null;
    error: {
        code: number;
        message: string;
        data?: unknown;
    };
    _meta?: Record<string, unknown> | undefined;
    ok: boolean;
} | {
    jsonrpc: string;
    id: string | number | null;
    result: unknown;
} | {
    jsonrpc: string;
    id: string | number | null;
    result: unknown;
    ok: boolean;
    _meta?: Record<string, unknown> | undefined;
};
//# sourceMappingURL=mcp-streamable-proxy.d.ts.map