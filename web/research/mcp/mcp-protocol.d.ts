export declare const MCP_PROTOCOL_LATEST = "2026-07-28";
export declare const MCP_PROTOCOL_LEGACY = "2025-03-26";
export declare const MCP_EXT_ASYNC_TASKS = "io.modelcontextprotocol/tasks";
export declare const MCP_EXT_UI_APPS = "io.modelcontextprotocol/ui";
export declare function normalizeMcpProtocolVersion(rawVer?: string, fallback?: string): string;
export declare function enforceAttestedExtensionPolicy(profile?: any, { attested, driftDetected }?: {
    attested?: boolean;
    driftDetected?: boolean;
}): any;
export declare function normalizeMcpProtocolProfile(raw?: any, { transport, attested, driftDetected, nowIso, }?: {
    transport?: string;
    attested?: boolean;
    driftDetected?: boolean;
    nowIso?: string;
}): any;
export declare function parseInitializeProtocolProfile(initResult?: any, { transport, requestedVersion, existingOptIn, attested, driftDetected, nowIso, }?: {
    transport?: string;
    requestedVersion?: string;
    existingOptIn?: boolean;
    attested?: boolean;
    driftDetected?: boolean;
    nowIso?: string;
}): any;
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
    customHeaders?: Record<string, any>;
    authToken?: string;
}): Headers;
export declare function isProtocolVersionMismatchError(errOrMsg: any): boolean;
export declare function shouldSkipInitializePerCall(conn?: any): boolean;
export declare function isValidMcpTaskId(taskId?: string): boolean;
export declare function extractMcpTaskHandle(payload?: any): {
    taskId: string;
    status: string;
    pollIntervalMs: number;
    statusMessage: string;
};
export declare function normalizeMcpTaskRecord(raw?: any): {
    taskId: string;
    connectorId: string;
    connectorName: string;
    toolName: string;
    status: string;
    statusMessage: string;
    pollInterval: number;
    requestedSchema?: any;
    requestedFields?: any;
    elicitation?: any;
    samplingRequest?: any;
    pollCount?: number | undefined;
    _scs?: any;
    createdAt: string;
    updatedAt: string;
};
export declare function executeWithAsyncTaskPolling({ connectorId, connectorName, toolName, signal, maxPolls, maxWallMs, defaultIntervalMs, onTaskUpdate, invokeInitial, pollTask, cancelTask, sharedContextStore, scsThresholdBytes, }: {
    connectorId?: string;
    connectorName?: string;
    toolName?: string;
    signal?: AbortSignal | null;
    maxPolls?: number;
    maxWallMs?: number;
    defaultIntervalMs?: number;
    onTaskUpdate?: ((record: any) => void) | null;
    invokeInitial: () => Promise<any>;
    pollTask: (taskId: string) => Promise<any>;
    cancelTask?: ((taskId: string) => Promise<any>) | null;
    sharedContextStore?: {
        offloadPollUpdate?: (opts: any) => any;
    } | null;
    scsThresholdBytes?: number;
}): Promise<{
    result: any;
    task: null;
} | {
    result: any;
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: any;
        requestedFields?: any;
        elicitation?: any;
        samplingRequest?: any;
        pollCount?: number | undefined;
        _scs?: any;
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
        requestedSchema?: any;
        requestedFields?: any;
        elicitation?: any;
        samplingRequest?: any;
        pollCount?: number | undefined;
        _scs?: any;
        createdAt: string;
        updatedAt: string;
    };
    inputRequired: boolean;
    scsPointer?: any;
} | {
    result: any;
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: any;
        requestedFields?: any;
        elicitation?: any;
        samplingRequest?: any;
        pollCount?: number | undefined;
        _scs?: any;
        createdAt: string;
        updatedAt: string;
    };
    scsPointer?: any;
} | {
    result: any;
    task: {
        taskId: string;
        connectorId: string;
        connectorName: string;
        toolName: string;
        status: string;
        statusMessage: string;
        pollInterval: number;
        requestedSchema?: any;
        requestedFields?: any;
        elicitation?: any;
        samplingRequest?: any;
        _scs?: any;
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
        requestedSchema?: any;
        requestedFields?: any;
        elicitation?: any;
        samplingRequest?: any;
        _scs?: any;
        createdAt: string;
        updatedAt: string;
        pollCount: number;
    };
    scsPointer?: any;
}>;
export * from './mcp-apps-ui.js';
//# sourceMappingURL=mcp-protocol.d.ts.map