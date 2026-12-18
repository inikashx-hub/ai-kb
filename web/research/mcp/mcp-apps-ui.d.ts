export declare const MCP_APP_HTML_MIME = "text/html;profile=mcp-app";
export declare const MCP_APP_JSON_MIME = "application/vnd.mcp-app+json";
export declare const DEFAULT_COMPACT_SCHEMA_THRESHOLD_BYTES = 6144;
export declare const DEFAULT_MAX_FULL_UI_TOOLS = 10;
export interface McpWebActionSpec {
    name: string;
    description: string;
    readOnlyHint?: boolean;
    inputSchema: {
        type: 'object';
        properties: Record<string, any>;
        required?: string[];
    };
}
export interface McpWebSurfaceSpec {
    surfaceId: string;
    uiUri: string;
    title: string;
    description: string;
    connectorId?: string;
    stateSchema: {
        type: 'object';
        properties: Record<string, any>;
    };
    actions: McpWebActionSpec[];
    defaultState: Record<string, any>;
}
export interface CompiledMcpWebSurfaceIndexEntry {
    surfaceId: string;
    uiUri: string;
    title: string;
    stateKeys: string[];
    actions: Array<{
        name: string;
        required: string[];
        readOnly: boolean;
    }>;
}
export interface CompiledMcpWebToolsResult {
    mode: 'full' | 'compact_index';
    tools: any[];
    surfaceIndex: CompiledMcpWebSurfaceIndexEntry[];
    schemaBytes: number;
    fullSchemaBytes: number;
    compactIndexBytes: number;
    thresholdBytes: number;
}
export declare const DEFAULT_MCP_WEB_SURFACES: McpWebSurfaceSpec[];
export declare function isMcpUiResourceUri(uri?: string): boolean;
export declare function isMcpAppsUiMime(mimeType?: string): boolean;
export declare function isMcpAppsUiContent(resourceOrBlock?: any): boolean;
export declare function canRenderMcpAppsUi(connector?: any, uri?: string): {
    allowed: boolean;
    code: string;
    reason: string;
};
export declare function compileMcpWebSurfaceTools(surfaces?: McpWebSurfaceSpec[], opts?: {
    compactThresholdBytes?: number;
    maxFullTools?: number;
    forceCompactIndex?: boolean;
}): CompiledMcpWebToolsResult;
export declare function applyDeclarativeUiAction(surface: McpWebSurfaceSpec, actionName: string, rawArgs?: Record<string, any>, currentState?: Record<string, any>): {
    ok: boolean;
    error?: string;
    surfaceId: string;
    actionName: string;
    state: Record<string, any>;
    changedKeys: string[];
};
export declare function buildDeclarativeSurfaceWidgetHtml(surface: McpWebSurfaceSpec, liveState?: Record<string, any>): string;
export declare function renderMcpUiResourceToSrcdoc(input: any, opts?: {
    title?: string;
    uri?: string;
    bridgeNonce?: string;
    initialState?: any;
}): {
    ok: boolean;
    uri: string;
    title: string;
    mimeType: string;
    csp: string;
    srcdoc: string;
    kind: 'html_mcp_app' | 'declarative_surface' | 'text_preview';
};
//# sourceMappingURL=mcp-apps-ui.d.ts.map