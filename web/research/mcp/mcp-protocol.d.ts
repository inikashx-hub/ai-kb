export declare const MCP_PROTOCOL_LATEST = "2026-07-28";
export declare const MCP_PROTOCOL_LEGACY = "2025-03-26";
export declare const MCP_EXT_ASYNC_TASKS = "io.modelcontextprotocol/tasks";
export declare const MCP_EXT_UI_APPS = "io.modelcontextprotocol/ui";
export declare const MIN_MCP_POLL_INTERVAL_MS = 25;
export declare const MAX_MCP_POLL_INTERVAL_MS = 30000;
export declare function clampMcpPollIntervalMs(raw: unknown, fallback?: number): number;
export declare function normalizeMcpProtocolVersion(rawVer?: string, fallback?: string): string;
export interface McpProtocolExtensions {
    asyncTasks?: boolean;
    mcpAppsAdvertised?: boolean;
    mcpAppsOptIn?: boolean;
    [key: string]: unknown;
}
export interface McpProtocolProfileInput {
    protocolVersion?: string;
    stateless?: boolean;
    handshakeMode?: string;
    extensions?: McpProtocolExtensions;
    negotiatedAt?: string;
    [key: string]: unknown;
}
export interface McpInitializeResultInput {
    protocolVersion?: string;
    capabilities?: {
        stateless?: boolean;
        sessions?: boolean;
        stateful?: boolean;
        tasks?: unknown;
        ui?: unknown;
        extensions?: Record<string, unknown>;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export interface McpTaskPayloadInput {
    taskId?: string;
    id?: string;
    connectorId?: string;
    connectorName?: string;
    toolName?: string;
    status?: string;
    statusMessage?: string;
    message?: string;
    pollIntervalMs?: number;
    pollInterval?: number;
    requestedSchema?: Record<string, unknown>;
    requestedFields?: unknown[];
    elicitation?: {
        requestedSchema?: Record<string, unknown>;
        [key: string]: unknown;
    };
    samplingRequest?: Record<string, unknown>;
    pollCount?: number;
    _scs?: Record<string, unknown>;
    createdAt?: string;
    updatedAt?: string;
    result?: unknown;
    [key: string]: unknown;
}
export interface McpAsyncInvokeResult {
    task?: McpTaskPayloadInput;
    result?: unknown;
    content?: unknown[];
    requestedSchema?: Record<string, unknown>;
    message?: string;
    [key: string]: unknown;
}
export interface McpTaskScsOutcome {
    pointer?: {
        uri: string;
        versionedUri: string;
        revision: number;
        [key: string]: unknown;
    };
    unchanged?: boolean;
    delta?: {
        summary?: string;
        [key: string]: unknown;
    };
    bytesOriginal?: number;
    bytesPointer?: number;
    bytesSaved?: number;
    compactStatusMessage?: string;
    [key: string]: unknown;
}
export declare function enforceAttestedExtensionPolicy(profile?: McpProtocolProfileInput, { attested, driftDetected }?: {
    attested?: boolean;
    driftDetected?: boolean;
}): {
    protocolVersion?: string;
    stateless?: boolean;
    handshakeMode?: string;
    negotiatedAt?: string;
    extensions: {
        asyncTasks: boolean;
        mcpAppsAdvertised: boolean;
        mcpAppsOptIn: boolean;
    };
};
export declare function normalizeMcpProtocolProfile(raw?: McpProtocolProfileInput, { transport, attested, driftDetected, nowIso, }?: {
    transport?: string;
    attested?: boolean;
    driftDetected?: boolean;
    nowIso?: string;
}): {
    protocolVersion?: string;
    stateless?: boolean;
    handshakeMode?: string;
    negotiatedAt?: string;
    extensions: {
        asyncTasks: boolean;
        mcpAppsAdvertised: boolean;
        mcpAppsOptIn: boolean;
    };
};
export declare function parseInitializeProtocolProfile(initResult?: McpInitializeResultInput, { transport, requestedVersion, existingOptIn, attested, driftDetected, nowIso, }?: {
    transport?: string;
    requestedVersion?: string;
    existingOptIn?: boolean;
    attested?: boolean;
    driftDetected?: boolean;
    nowIso?: string;
}): {
    protocolVersion?: string;
    stateless?: boolean;
    handshakeMode?: string;
    negotiatedAt?: string;
    extensions: {
        asyncTasks: boolean;
        mcpAppsAdvertised: boolean;
        mcpAppsOptIn: boolean;
    };
};
export declare function buildMcpInitializeParams({ clientName, clientVersion, preferVersion, includeExtensions, }?: {
    clientName?: string;
    clientVersion?: string;
    preferVersion?: string;
    includeExtensions?: boolean;
}): {
    protocolVersion: string;
    capabilities: {
        extensions: {
            "io.modelcontextprotocol/tasks": {};
            "io.modelcontextprotocol/ui": {};
        };
    } | {
        extensions?: undefined;
    };
    clientInfo: {
        name: string;
        version: string;
    };
};
export declare function buildMcpRequestHeaders({ protocolVersion, sessionId, customHeaders, authToken, }?: {
    protocolVersion?: string;
    sessionId?: string;
    customHeaders?: Record<string, unknown>;
    authToken?: string;
}): Headers;
export declare function isProtocolVersionMismatchError(errOrMsg: unknown): boolean;
export declare function shouldSkipInitializePerCall(conn?: {
    transport?: string;
    protocolProfile?: McpProtocolProfileInput | null;
}): boolean;
export declare function isValidMcpTaskId(taskId?: string): boolean;
export declare function extractMcpTaskHandle(payload?: McpTaskPayloadInput & {
    task?: McpTaskPayloadInput;
}): {
    taskId: string;
    status: string;
    pollIntervalMs: number;
    statusMessage: string;
};
export declare function normalizeMcpTaskRecord(raw?: McpTaskPayloadInput): {
    taskId: string;
    connectorId: string;
    connectorName: string;
    toolName: string;
    status: string;
    statusMessage: string;
    pollInterval: number;
    requestedSchema?: Record<string, unknown> | undefined;
    requestedFields?: unknown[] | undefined;
    elicitation?: {
        [key: string]: unknown;
        requestedSchema?: Record<string, unknown>;
    } | undefined;
    samplingRequest?: Record<string, unknown> | undefined;
    pollCount?: number | undefined;
    _scs?: Record<string, unknown> | undefined;
    createdAt: string;
    updatedAt: string;
};
export declare function executeWithAsyncTaskPolling({ connectorId, connectorName, toolName, signal, maxPolls, maxWallMs, defaultIntervalMs, onTaskUpdate, invokeInitial, pollTask, cancelTask, onError, sharedContextStore, scsThresholdBytes, }: {
    connectorId?: string;
    connectorName?: string;
    toolName?: string;
    signal?: AbortSignal | null;
    maxPolls?: number;
    maxWallMs?: number;
    defaultIntervalMs?: number;
    onTaskUpdate?: ((record: ReturnType<typeof normalizeMcpTaskRecord>) => void) | null;
    invokeInitial: () => Promise<McpAsyncInvokeResult>;
    pollTask: (taskId: string) => Promise<McpAsyncInvokeResult & McpTaskPayloadInput>;
    cancelTask?: ((taskId: string) => Promise<unknown>) | null;
    onError?: ((stage: "offload_poll" | "cancel_task", err: unknown, taskId: string) => void) | null;
    sharedContextStore?: {
        offloadPollUpdate?: (opts: Record<string, unknown>) => McpTaskScsOutcome;
    } | null;
    scsThresholdBytes?: number;
}): Promise<{
    result: McpAsyncInvokeResult;
    task: null;
} | {
    result: {
        result?: unknown;
        requestedSchema?: Record<string, unknown>;
        content: unknown[];
        task: {
            id?: string;
            message?: string;
            pollIntervalMs?: number;
            requestedSchema?: Record<string, unknown>;
            requestedFields?: unknown[];
            elicitation?: {
                requestedSchema?: Record<string, unknown>;
                [key: string]: unknown;
            };
            samplingRequest?: Record<string, unknown>;
            pollCount?: number;
            _scs?: Record<string, unknown>;
            result?: unknown;
            taskId: string;
            connectorId: string;
            connectorName: string;
            toolName: string;
            status: string;
            statusMessage: string;
            pollInterval: number;
            createdAt: string;
            updatedAt: string;
        };
        inputRequired: boolean;
        _scs?: {
            [key: string]: unknown;
            uri: string;
            versionedUri: string;
            revision: number;
        } | undefined;
        message: string;
    };
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        pollCount?: number | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
    };
    taskRecord: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        pollCount?: number | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
    };
    inputRequired: boolean;
    scsPointer?: {
        [key: string]: unknown;
        uri: string;
        versionedUri: string;
        revision: number;
    } | undefined;
} | {
    result: {};
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        pollCount?: number | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
    };
    scsPointer?: {
        [key: string]: unknown;
        uri: string;
        versionedUri: string;
        revision: number;
    } | undefined;
} | {
    result: {
        taskId?: string;
        id?: string;
        connectorId?: string;
        connectorName?: string;
        toolName?: string;
        status?: string;
        statusMessage?: string;
        pollIntervalMs?: number;
        pollInterval?: number;
        requestedFields?: unknown[];
        elicitation?: {
            requestedSchema?: Record<string, unknown>;
            [key: string]: unknown;
        };
        samplingRequest?: Record<string, unknown>;
        pollCount?: number;
        _scs?: Record<string, unknown>;
        createdAt?: string;
        updatedAt?: string;
        result?: unknown;
        requestedSchema?: Record<string, unknown>;
        content: unknown[];
        task: {
            id?: string;
            message?: string;
            pollIntervalMs?: number;
            requestedSchema?: Record<string, unknown>;
            requestedFields?: unknown[];
            elicitation?: {
                requestedSchema?: Record<string, unknown>;
                [key: string]: unknown;
            };
            samplingRequest?: Record<string, unknown>;
            _scs?: Record<string, unknown>;
            result?: unknown;
            taskId: string;
            connectorId: string;
            connectorName: string;
            toolName: string;
            status: string;
            statusMessage: string;
            pollInterval: number;
            createdAt: string;
            updatedAt: string;
            pollCount: number;
        };
        inputRequired: boolean;
        message: string;
    };
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
        pollCount: number;
    };
    taskRecord: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
        pollCount: number;
    };
    inputRequired: boolean;
    scsPointer?: {
        [key: string]: unknown;
        uri: string;
        versionedUri: string;
        revision: number;
    } | undefined;
} | {
    result: {};
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
        pollCount: number;
    };
    taskRecord: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: Record<string, unknown> | undefined;
        requestedFields?: unknown[] | undefined;
        elicitation?: {
            [key: string]: unknown;
            requestedSchema?: Record<string, unknown>;
        } | undefined;
        samplingRequest?: Record<string, unknown> | undefined;
        _scs?: Record<string, unknown> | undefined;
        createdAt: string;
        updatedAt: string;
        pollCount: number;
    };
    scsPointer?: {
        [key: string]: unknown;
        uri: string;
        versionedUri: string;
        revision: number;
    } | undefined;
}>;
export * from './mcp-apps-ui.js';
//# sourceMappingURL=mcp-protocol.d.ts.map