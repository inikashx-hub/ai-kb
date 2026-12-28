/**
 * MCP-Web Declarative UI Surfaces & AttestMCP ui:// Sandbox Renderer
 * (Step 3: arXiv MCP-Web — Lekschas & Reif)
 *
 * Compiles small declarative frontend state & action schemas into MCP tools
 * (with automatic compact-index fallback for large schemas) and renders
 * ui:// resources into CSP-locked srcdoc HTML compatible with __AIKB_BRIDGE__.
 *
 * Pure zero-dependency TypeScript.
 */
export declare const MCP_APP_JSON_MIME = "application/vnd.mcp-app+json";
export declare const MCP_APPS_SANDBOX_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export declare const MCP_APPS_SANDBOX_META_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
export interface McpWebSurfaceAction {
    name: string;
    title: string;
    description: string;
    argsSchema?: Record<string, any>;
    presetArgs?: Record<string, any>;
}
export interface McpWebSurfaceSpec {
    surfaceId: string;
    uiUri: string;
    title: string;
    description: string;
    defaultState: Record<string, any>;
    state?: Record<string, any>;
    stateSchema: Record<string, any>;
    actions: McpWebSurfaceAction[];
}
export declare const DEFAULT_MCP_WEB_SURFACES: McpWebSurfaceSpec[];
export declare function isMcpUiResourceUri(uri?: string): boolean;
export declare function isMcpAppsUiContent(rawRes: any): boolean;
export declare function canRenderMcpAppsUi(conn?: any, uri?: string): {
    allowed: boolean;
    code: string;
    reason: string;
};
export declare function compileMcpWebSurfaceTools(surfaces?: McpWebSurfaceSpec[], { forceCompactIndex, largeThresholdBytes, }?: {
    forceCompactIndex?: boolean;
    largeThresholdBytes?: number;
}): {
    mode: 'full';
    tools: any[];
    surfaceIndex: any[];
    schemaBytes: number;
    fullSchemaBytes: number;
} | {
    mode: 'compact_index';
    tools: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                surfaceId: {
                    type: string;
                    enum: any[];
                };
                actionName: {
                    type: string;
                };
                args: {
                    type: string;
                };
            };
            required: string[];
        };
        _mcpWeb: {
            kind: string;
            surfaceCount: number;
        };
    }[];
    surfaceIndex: any[];
    schemaBytes: number;
    fullSchemaBytes: number;
};
export declare function applyDeclarativeUiAction(surface: McpWebSurfaceSpec & {
    state?: Record<string, any>;
}, actionName?: string, args?: Record<string, any>, curState?: Record<string, any>): {
    ok: boolean;
    actionName?: string;
    state?: Record<string, any>;
    changedKeys?: string[];
    error?: string;
};
export declare function renderMcpUiResourceToSrcdoc(surfaceOrResource: any, { uri, bridgeNonce, initialState, parentOrigin, }?: {
    uri?: string;
    bridgeNonce?: string;
    initialState?: Record<string, any> | null;
    parentOrigin?: string;
}): {
    uri: string;
    surfaceId: string;
    title: string;
    kind: 'declarative_surface';
    csp: string;
    srcdoc: string;
} | {
    surfaceId?: undefined;
    uri: string;
    title: string;
    kind: 'connector_ui';
    csp: string;
    srcdoc: string;
};
export * from './mcp-study-ui-bridge.js';
//# sourceMappingURL=mcp-apps-ui.d.ts.map