export interface ChatLoopDeps {
    getLocalEdge: () => any;
    getServerJobStore: () => any;
    getServerRunStore: () => any;
    getServerEgressProxy: () => any;
    getServerSandbox: () => any;
    getDockerSandboxAdapter: () => any;
    getBrowserSessionRuntime: () => any;
    getCodingManager: () => any;
    getConnectedBrowserClientWs: () => Set<any>;
    getMcpRegistryForWorkspace: (workspaceId?: string) => any;
    getMcpRegistryForWorkspaceAsync: (workspaceId?: string) => Promise<any>;
    getCooldownTrackerForWorkspace: (workspaceId?: string) => any;
    getPilotRouterForWorkspace: (workspaceId?: string) => any;
    getCscrRouterForWorkspace: (workspaceId?: string) => any;
    getThunkPoolForWorkspace: (workspaceId?: string) => any;
    getSpeculativeCacheForWorkspace?: (workspaceId?: string) => any;
    getPlanCacheForWorkspace?: (workspaceId?: string) => any;
    getSleepComputeForWorkspace?: (workspaceId?: string) => any;
    triggerWorkspaceSleepComputeAsync?: (workspaceId?: string, opts?: any) => Promise<any>;
    getOrderedKeyEntries: (keys: string[], offset?: number, cooldownTracker?: any) => any[];
    getServerAiClient: (opts?: any) => Promise<any>;
    ensureCredentialBrokerStarted: () => Promise<any>;
    getCredentialBroker: () => any;
    embedClausesServer: (clauses: string[], opts?: any) => Promise<number[][]>;
    filterCandidatesServer: (opts?: any) => Promise<any>;
    resolveActiveDomainPack: (requestedId?: string, workspaceId?: string) => any;
    buildTutorSystemPrompt: (opts?: any) => string;
    readQuotaTodaySnapshot: () => any;
    resolveExpressRuntimeAdapter: (toolCtx?: any) => any;
    dispatchBrowserClientToolOverWs: (approval: any, timeoutMs?: number, workspaceId?: string) => Promise<any>;
    cacheBrowserPreview: (url?: string, dataUrl?: string) => void;
    toolApproval: {
        sanitizeExpressInboundToolText: (opts?: any) => Promise<any>;
        resolveExpressCapabilityArtifactText: (artifactId?: string, toolCtx?: any) => Promise<string>;
        quarantineAndExtractExpressToolOutput: (opts?: any) => Promise<any>;
        enrichApprovalWithStructuralPolicy: (approval: any, toolName: string, args: any, opts?: any, toolCtx?: any) => Promise<any>;
        evaluateAutoModeClassifier?: (opts?: any) => Promise<any>;
        checkToolRequiresApproval: (fc: any, mcpBundle: any, toolCtx: any) => Promise<any>;
    };
}
export type DynamicRecord = Record<string, unknown>;
export interface FinalizeMcpResult {
    cited: {
        addedSources?: Array<{
            citeKey?: string;
            [key: string]: unknown;
        }>;
        [key: string]: unknown;
    };
    mcpToolResult: {
        error?: unknown;
        denied?: unknown;
        ok?: unknown;
        varHandle?: unknown;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export interface SummarizeHistoryArgs {
    prompt?: string;
    models?: string[];
    keys?: string[];
    isAborted?: () => boolean;
}
export interface FinalizeMcpArgs {
    mcpEntry: {
        connector: unknown;
        tool: unknown;
        accessLevel?: string;
    };
    rawToolCallName: string;
    rawRes: unknown;
    toolCtx: unknown;
    extraMeta?: DynamicRecord | null;
    suppressSourcesUpdate?: boolean;
}
export interface SingleToolCallArgs {
    fc: unknown;
    mcpLookup: Map<string, unknown>;
    toolCtx: unknown;
    callbacks: unknown;
    forceMcpDecision?: DynamicRecord | null;
    stepSeq?: number;
    [key: string]: unknown;
}

