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
import { type StudyArtifactProvenance, type StudyArtifactSpec, type StudyArtifactState, type StudyPatchApplyResult, type StudyPatchHistoryEntry, type StudyProvenanceMcpContext } from './mcp-study-schema.js';
import { type ComputeStepTraceInput, type StudyExecutionTrace } from './mcp-study-trace.js';
import { type StudyMalleableControls } from './mcp-study-malleable.js';
import { type StudyMisconceptionTag, type StudyPedagogyPlan, type StudyScaffoldingStage, type StudyScaffoldingState, type StudySymbolConsistencyReport, type StudySymbolLedgerEntry } from './mcp-study-pedagogy.js';
import { type StudyRavReport, type StudyRavSummary, type StudyRavVisualOverrides } from './mcp-study-rav.js';
import { type StudyConfusionPair, type StudyContrastSpec, type StudyJitCallout, type StudyMemoryEvent, type StudyMemoryEventInput, type StudyMemorySnapshot } from './mcp-study-memory.js';
import { type StudySecurityReport } from './mcp-study-security.js';
export * from './mcp-study-schema.js';
export * from './mcp-study-trace.js';
export * from './mcp-study-malleable.js';
export * from './mcp-study-pedagogy.js';
export * from './mcp-study-rav.js';
export * from './mcp-study-memory.js';
export * from './mcp-study-security.js';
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
export declare function minifyStudyInlineCss(rawCss: string): string;
export declare function minifyStudyInlineJs(rawJs: string): string;
export declare function renderStudyArtifactHtml(artifact: StudyArtifactSpec, { bridgeNonce, allowlistScriptOrigins, allowlistConnectOrigins, }?: {
    bridgeNonce?: string;
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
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
        provenance?: StudyArtifactProvenance | null;
        mcpContext?: StudyProvenanceMcpContext | null;
        state?: StudyArtifactState;
        artifact?: StudyArtifactSpec;
    };
    computeStepTrace: (input: ComputeStepTraceInput & {
        artifactId?: string;
        commit?: boolean;
    }) => {
        ok: boolean;
        error?: string;
        trace?: StudyExecutionTrace;
        resourceUri?: string;
        artifact?: StudyArtifactSpec;
    };
    updateMalleableControls: (idOrUri: string, controlsPatch?: Record<string, unknown>, opts?: {
        baseVersion?: number;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        prevVersion?: number;
        version?: number;
        controls?: StudyMalleableControls;
        changed?: boolean;
        changedPaths?: string[];
        historyEntry?: StudyPatchHistoryEntry;
        summary?: string;
        artifact?: StudyArtifactSpec;
    };
    planStudyPedagogy: (idOrUri: string, input?: {
        learningObjective?: string;
        symbolLedger?: unknown[];
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        symbolLedger?: StudySymbolLedgerEntry[];
        pedagogyPlan?: StudyPedagogyPlan;
        consistency?: StudySymbolConsistencyReport;
        artifact?: StudyArtifactSpec;
    };
    escalateScaffolding: (idOrUri: string, input?: {
        action?: 'request_hint' | 'wrong_attempt' | 'correct_attempt' | 'set_stage';
        targetStage?: StudyScaffoldingStage;
        selectedOptionId?: string;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        scaffolding?: StudyScaffoldingState;
        state?: StudyArtifactState;
        artifact?: StudyArtifactSpec;
    };
    applyRavRevision: (idOrUri: string, input: {
        visualOverrides?: Partial<StudyRavVisualOverrides>;
        repairLedger?: boolean;
        rationale?: string;
        attempt?: number;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        repairedLedgerCount?: number;
        artifact?: StudyArtifactSpec;
    };
    recordRavResult: (idOrUri: string, summary: StudyRavSummary) => {
        ok: boolean;
        error?: string;
        artifact?: StudyArtifactSpec;
    };
    verifyArtifactStatic: (idOrUri: string, options?: {
        useVlm?: boolean;
        simulateDefect?: 'svg_crowding' | 'overflow' | 'ledger_drift' | null;
        maxRevisions?: number;
    }) => StudyRavReport & {
        artifact?: StudyArtifactSpec;
    };
    recordMemoryEvent: (input: StudyMemoryEventInput & {
        autoContrast?: boolean;
    }) => {
        ok: boolean;
        error?: string;
        event: StudyMemoryEvent;
        snapshot: StudyMemorySnapshot;
        contrastArtifact?: StudyArtifactSpec;
        contrastResourceUri?: string;
        jitCallouts: StudyJitCallout[];
    };
    getMemorySnapshot: (idOrUri?: string) => StudyMemorySnapshot & {
        jitCallouts: StudyJitCallout[];
        contrastArtifacts: StudyArtifactSpec[];
    };
    createContrastArtifact: (input?: {
        artifactId?: string;
        conceptAId?: string;
        conceptBId?: string;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        contrastSpec?: StudyContrastSpec;
        artifact?: StudyArtifactSpec;
        pair?: StudyConfusionPair | null;
    };
    getJitCalloutsForArtifact: (idOrUri: string) => StudyJitCallout[];
    inspectArtifactSecurity: (input?: {
        artifactId?: string;
        allowlistScriptOrigins?: ReadonlyArray<string>;
        allowlistConnectOrigins?: ReadonlyArray<string>;
        probeHtml?: string;
        probeTools?: ReadonlyArray<Record<string, unknown>>;
        simulatePoisoning?: boolean;
    }) => StudySecurityReport & {
        artifactId?: string;
        resourceUri?: string;
    };
    getEventLog: (idOrUri?: string) => StudyBridgeEventRecord[];
    exportPersistedState: () => StudyArtifactPersistedState;
    hydratePersistedState: (state: StudyArtifactPersistedState | null | undefined) => void;
}
export interface StudyArtifactPersistedState {
    version: number;
    artifacts?: StudyArtifactSpec[];
    memoryEvents?: StudyMemoryEvent[];
    eventLog?: StudyBridgeEventRecord[];
    updatedAt?: string;
}
export interface StudyArtifactStoreOptions {
    persistence?: {
        loadState?: () => StudyArtifactPersistedState | null | undefined;
        saveState?: (state: StudyArtifactPersistedState) => void;
    };
}
export declare function createStudyArtifactStore(options?: StudyArtifactStoreOptions): StudyArtifactStore;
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