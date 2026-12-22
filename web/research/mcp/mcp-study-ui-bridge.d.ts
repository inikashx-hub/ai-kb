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
import { type StudyArtifactSpec, type StudyArtifactState, type StudyPatchApplyResult } from './mcp-study-schema.js';
export * from './mcp-study-schema.js';
export declare const MCP_APP_HTML_MIME = "text/html;profile=mcp-app";
export declare const MCP_STUDY_UI_URI_PREFIX = "ui://study/";
export declare const MCP_STUDY_APPS_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export declare const MCP_STUDY_APPS_META_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
export declare const MCP_STUDY_TOOL_NAMES: readonly ['create_study_artifact', 'update_artifact_state', 'grade_interaction', 'patch_artifact_schema'];
export type StudyBridgeEventType = 'answer_submitted' | 'node_clicked' | 'request_hint' | 'parameter_changed';
export declare const STUDY_BRIDGE_EVENT_TYPES: readonly StudyBridgeEventType[];
export declare const ALLOWED_STUDY_BRIDGE_METHODS: readonly ['ui/event', 'ui/resize', 'tools/call', 'resources/read'];
export type StudyBridgeMethod = (typeof ALLOWED_STUDY_BRIDGE_METHODS)[number];
export interface StudyBridgeEventRecord {
    id: string;
    artifactId: string;
    resourceUri: string;
    direction: 'iframe_to_host' | 'host_to_iframe';
    method: string;
    eventType: string;
    toolName: string;
    summary: string;
    payload: Record<string, unknown>;
    ts: string;
}
export interface StudyGradeResult {
    ok: true;
    artifactId: string;
    resourceUri: string;
    correct: boolean;
    selectedOptionId: string;
    correctOptionId: string;
    score: number;
    maxScore: number;
    attempts: number;
    streak: number;
    feedback: string;
    explanation: string;
    glows: string[];
    grows: string[];
    state: StudyArtifactState;
}
export interface StudyBridgeValidationResult {
    ok: boolean;
    error?: string;
    id?: string | number | null;
    method?: StudyBridgeMethod;
    eventType?: StudyBridgeEventType;
    height?: number;
    params?: Record<string, unknown>;
}
export interface StudyToolDefinition {
    name: string;
    description: string;
    annotations: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
    };
    _meta: {
        ui: {
            resourceUri: string;
            mimeType: string;
            visibility: Array<'model' | 'app'>;
        };
    };
    inputSchema: Record<string, unknown>;
}
export declare const STUDY_UI_ARTIFACT_TOOLS: StudyToolDefinition[];
export declare function sanitizeStudyArtifactId(raw: unknown): string;
export declare function buildStudyArtifactUri(id: string): string;
export declare function isStudyArtifactUri(uri: unknown): boolean;
export declare function extractStudyArtifactIdFromUri(uriOrId: unknown): string;
export declare function buildStudyBridgeJsonRpcRequest({ id, method, params, nonce, }: {
    id?: string | number | null;
    method: StudyBridgeMethod;
    params?: Record<string, unknown>;
    nonce: string;
}): Record<string, unknown>;
export declare function validateStudyBridgeJsonRpcMessage(data: unknown, expectedNonce?: string): StudyBridgeValidationResult;
export declare function renderStudyArtifactHtml(artifact: StudyArtifactSpec, { bridgeNonce }?: {
    bridgeNonce?: string;
}): string;
export interface StudyArtifactStore {
    createArtifact: (input?: Record<string, unknown>) => {
        artifact: StudyArtifactSpec;
        resourceUri: string;
        mimeType: string;
        _meta: {
            ui: {
                resourceUri: string;
                mimeType: string;
                visibility: Array<'model' | 'app'>;
            };
        };
    };
    getArtifact: (idOrUri: string) => StudyArtifactSpec | null;
    listArtifacts: () => StudyArtifactSpec[];
    listResources: () => Array<{
        uri: string;
        name: string;
        description: string;
        mimeType: string;
        _meta: {
            ui: {
                resourceUri: string;
                mimeType: string;
                visibility: Array<'model' | 'app'>;
            };
        };
    }>;
    updateArtifactState: (idOrUri: string, patch?: Record<string, unknown>) => {
        ok: boolean;
        error?: string;
        artifact?: StudyArtifactSpec;
        resourceUri?: string;
        changedKeys?: string[];
    };
    patchArtifactSchema: (idOrUri: string, ops: unknown, opts?: {
        baseVersion?: number;
        reason?: string;
    }) => StudyPatchApplyResult & {
        resourceUri?: string;
    };
    gradeInteraction: (idOrUri: string, input?: Record<string, unknown>) => StudyGradeResult | {
        ok: false;
        error: string;
    };
    handleBridgeEvent: (idOrUri: string, eventType: StudyBridgeEventType, payload?: Record<string, unknown>) => {
        ok: boolean;
        error?: string;
        eventType?: StudyBridgeEventType;
        toolName?: string;
        resourceUri?: string;
        summary?: string;
        hint?: string;
        grade?: StudyGradeResult;
        state?: StudyArtifactState;
        artifact?: StudyArtifactSpec;
    };
    getEventLog: (idOrUri?: string) => StudyBridgeEventRecord[];
}
export declare function createStudyArtifactStore(): StudyArtifactStore;
//# sourceMappingURL=mcp-study-ui-bridge.d.ts.map