/**
 * Step 1: MCP Apps ui:// Study Artifacts & Bidirectional JSON-RPC Bridge
 *
 * Implements the io.modelcontextprotocol/ui extension contract:
 * - Tool metadata linking via _meta.ui.resourceUri (ui://study/<id>)
 * - text/html;profile=mcp-app interactive study widgets
 * - Typed bidirectional JSON-RPC 2.0 postMessage events:
 *   answer_submitted, node_clicked, request_hint, parameter_changed
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */
export * from './mcp-study-schema.js';
export * from './mcp-study-trace.js';
export * from './mcp-study-malleable.js';
export * from './mcp-study-pedagogy.js';
export * from './mcp-study-rav.js';
export * from './mcp-study-memory.js';
export * from './mcp-study-security.js';
export * from './mcp-study-ui-protocol.js';
export * from './mcp-study-ui-seeds.js';
export * from './mcp-study-ui-minify.js';
export * from './mcp-study-ui-render.js';
export * from './mcp-study-ui-store.js';
export interface StudyToolLookupEntryLike {
    connector?: {
        id?: string;
        name?: string;
        [key: string]: unknown;
    };
    tool?: {
        name?: string;
        [key: string]: unknown;
    };
    accessLevel?: string;
    qualifiedName?: string;
    [key: string]: unknown;
}
export interface StudyToolBundleLike<TDecl extends {
    name?: string;
} = {
    name?: string;
}> {
    declarations: TDecl[];
    toolLookup: Map<string, StudyToolLookupEntryLike>;
    routingTrace?: Record<string, unknown>;
}
export declare function isStudyArtifactWidgetToolName(toolName: string, entry?: StudyToolLookupEntryLike | null): boolean;
export declare function filterStudyArtifactToolsFromBundle<TDecl extends {
    name?: string;
} = {
    name?: string;
}>(mcpBundle: StudyToolBundleLike<TDecl> | null | undefined, visualArtifacts: boolean): StudyToolBundleLike<TDecl>;
export declare function extractStudyArtifactMetaFromToolResult(rawRes: unknown): {
    studyResourceUri?: string;
    studyArtifactId?: string;
    studyArtifactTitle?: string;
};
//# sourceMappingURL=mcp-study-ui-bridge.d.ts.map