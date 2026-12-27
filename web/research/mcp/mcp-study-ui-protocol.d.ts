import { type StudyArtifactProvenance, type StudyArtifactSpec, type StudyArtifactState, type StudyProvenanceMcpContext } from './mcp-study-schema.js';
import { type StudyMisconceptionTag, type StudyScaffoldingState } from './mcp-study-pedagogy.js';
import { type StudyMemoryEvent } from './mcp-study-memory.js';
export declare const MCP_APP_HTML_MIME = "text/html;profile=mcp-app";
export declare const MCP_STUDY_UI_URI_PREFIX = "ui://study/";
export declare const MCP_STUDY_APPS_CSP: string;
export declare const MCP_STUDY_APPS_META_CSP: string;
export declare const MCP_STUDY_TOOL_NAMES: readonly ['create_study_artifact', 'update_artifact_state', 'grade_interaction', 'patch_artifact_schema', 'compute_step_trace', 'update_malleable_controls', 'plan_study_pedagogy', 'escalate_scaffolding', 'verify_study_artifact', 'record_memory_event', 'get_memory_state', 'create_contrast_artifact', 'inspect_artifact_security'];
export type StudyBridgeEventType = 'answer_submitted' | 'node_clicked' | 'step_clicked' | 'series_clicked' | 'provenance_selected' | 'view_changed' | 'slide_changed' | 'trace_scrubbed' | 'malleable_controls_changed' | 'symbol_selected' | 'scaffold_escalated' | 'request_hint' | 'parameter_changed';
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
    provenance?: StudyArtifactProvenance | null;
    mcpContext?: StudyProvenanceMcpContext | null;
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
    attemptCount: number;
    hintTier: number;
    misconceptionTag: StudyMisconceptionTag;
    scaffolding?: StudyScaffoldingState;
    streak: number;
    feedback: string;
    explanation: string;
    glows: string[];
    grows: string[];
    provenance?: StudyArtifactProvenance | null;
    mcpContext?: StudyProvenanceMcpContext | null;
    memoryEvent?: StudyMemoryEvent;
    contrastArtifact?: StudyArtifactSpec;
    contrastResourceUri?: string;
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
export declare function escapeHtmlSafe(val: unknown): string;
export declare function cleanText(val: unknown, maxLen: number): string;
export declare function sanitizeStudyArtifactId(raw: unknown): string;
export declare function buildStudyArtifactUri(id: string): string;
export declare function isStudyArtifactUri(uri: unknown): boolean;
export declare function extractStudyArtifactIdFromUri(uriOrId: unknown): string;
//# sourceMappingURL=mcp-study-ui-protocol.d.ts.map