/**
 * MCP-Web Single-Tool Bridge (arXiv:2612.19621 — Lekschas & Reif, Dec 2026)
 * + DuetUI Bidirectional Context Loop (arXiv:2509.13444 — Xu et al., Sep 2025).
 *
 * Exposes the Playground's reactive state, RFC 6902 patch actions, Drive append
 * queue, and RETIRE stream controls through ONE unified MCP tool schema
 * (`playground_mcp_web`) so human GUI edits and external MCP clients share the
 * exact same state. Every manual edit feeds back as implicit DuetUI context
 * that synthesizes task-oriented micro-module proposals.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
export type McpWebAction = (typeof MCP_WEB_ACTIONS)[number];
export type DuetSignalKind = 'prompt_edit' | 'prefix_edit' | 'model_switch' | 'thinking_change' | 'recall_tune' | 'schema_toggle' | 'branch_run' | 'stream_revoke' | 'drive_queue' | 'patch_undo' | 'agent_accept' | 'agent_dismiss';
export type DuetFocusArea = 'grounding' | 'cost_latency' | 'structure' | 'export_aikb' | 'prompt_craft';
export interface DuetContextSignal {
    id: string;
    kind: DuetSignalKind;
    actor: 'human' | 'agent';
    detail: string;
    timestamp: string;
}
export interface DuetContextLoopState {
    signals: DuetContextSignal[];
    dismissedModuleIds: string[];
    acceptedCount: number;
    customModules: DuetTaskModule[];
}
export interface DuetPatchOp {
    op: 'replace' | 'add' | 'remove' | 'test';
    path: string;
    value?: unknown;
}
export interface DuetTaskModule {
    id: string;
    title: string;
    focus: DuetFocusArea;
    rationale: string;
    ctaLabel: string;
    actionType: 'patch' | 'queue_aikb' | 'set_tab' | 'toggle_split';
    branchId?: 'A' | 'B';
    targetTab?: string;
    patchOps?: DuetPatchOp[];
    source: 'synthesized' | 'mcp_agent';
}
export interface DuetSteeringSummary {
    humanSignals: number;
    agentSignals: number;
    acceptedCount: number;
    dominantFocus: DuetFocusArea;
    focusLabel: string;
    lastSignalDetail: string;
}
export interface McpWebKnowledgePackItem {
    id: string;
    title: string;
    subject?: string;
    tokensEst?: number;
    attached?: boolean;
}
export interface BidirectionalRecentEdit {
    revision: number;
    actor: string;
    summary: string;
    paths?: string[];
}
export interface BidirectionalEditContext {
    revision?: number;
    steering?: DuetSteeringSummary | null;
    recentEdits?: BidirectionalRecentEdit[];
    recentSignals?: Array<{
        kind: DuetSignalKind;
        actor: 'human' | 'agent';
        detail: string;
    }>;
}
export interface McpWebToolCallRequest {
    action: McpWebAction;
    baseRevision?: number;
    ops?: DuetPatchOp[];
    branchId?: 'A' | 'B';
    enabled?: boolean;
    tab?: string;
    summary?: string;
    includeOutputs?: boolean;
    packQuery?: string;
    module?: Partial<DuetTaskModule>;
}
export interface McpWebToolCallResult {
    content: Array<{
        type: 'text';
        text: string;
    }>;
    isError: boolean;
    action?: McpWebAction;
    normalizedRequest?: McpWebToolCallRequest;
    nextSnapshot?: PlaygroundSharedSnapshot;
    nextRevision?: number;
    appliedEntry?: PatchLogEntry;
    conflicts?: PatchConflict[];
}
export interface McpWebJsonRpcRequest {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
}
export interface McpWebJsonRpcResponse {
    jsonrpc: '2.0';
    id: string | number | null;
    result?: unknown;
    error?: {
        code: number;
        message: string;
    };
}
export interface McpWebSnapshotLike {
    systemInstruction?: string;
    prompt?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    targetRecall?: number;
    useCacheWeaver?: boolean;
    seedText?: string;
    splitEnabled?: boolean;
    evidenceIds?: string[];
    rubricFocus?: string[];
    dimSteerAxes?: {
        conciseness?: number;
        citationStrictness?: number;
        trapDepth?: number;
        formality?: number;
    };
    branchA?: {
        model?: string;
        thinkingLevel?: string;
        outputText?: string;
    };
    branchB?: {
        model?: string;
        thinkingLevel?: string;
        outputText?: string;
    };
}
export interface McpWebExecutionContext {
    revision: number;
    snapshot: McpWebSnapshotLike;
    history?: readonly PatchLogEntry[];
    knowledgePacks?: readonly McpWebKnowledgePackItem[];
    activeStreams?: number;
    pendingDriveQueue?: number;
    steering?: DuetSteeringSummary;
    recentEdits?: readonly BidirectionalRecentEdit[];
}
export interface McpWebToolSchema {
    name: string;
    description: string;
    inputSchema: {
        type: 'object';
        properties: Record<string, unknown>;
        required: string[];
        additionalProperties: boolean;
    };
}
import type { PatchConflict, PatchLogEntry, PlaygroundSharedSnapshot } from './playground-patch.js';
export declare const MCP_WEB_SINGLE_TOOL_NAME = "playground_mcp_web";
export declare const MCP_WEB_PROTOCOL_VERSION = "2025-11-25";
export declare const MCP_WEB_ACTIONS: readonly ['read_state', 'patch_state', 'queue_for_aikb', 'toggle_split', 'stop_stream', 'set_tab', 'emit_duet_module'];
export declare function buildMcpWebSingleToolSchema(): McpWebToolSchema;
export declare function validateMcpWebRequest(raw: unknown): {
    ok: true;
    request: McpWebToolCallRequest;
} | {
    ok: false;
    error: string;
};
export declare function executeMcpWebToolCall(args: unknown, context: McpWebExecutionContext): McpWebToolCallResult;
export declare function handleMcpWebJsonRpc(payload: McpWebJsonRpcRequest | null | undefined, context: McpWebExecutionContext): McpWebJsonRpcResponse;
export declare function createDuetContextLoop(): DuetContextLoopState;
export declare function sanitizeDuetContextLoop(raw: unknown): DuetContextLoopState;
export declare function recordDuetSignal(loop: DuetContextLoopState, signal: Partial<DuetContextSignal> & {
    kind: DuetSignalKind;
    actor: 'human' | 'agent';
}): DuetContextLoopState;
export declare function dismissDuetModule(loop: DuetContextLoopState, moduleId: string): DuetContextLoopState;
export declare function registerMcpDuetModule(loop: DuetContextLoopState, module: Partial<DuetTaskModule>): DuetContextLoopState;
export declare function computeDuetSteeringSummary(loop: DuetContextLoopState): DuetSteeringSummary;
export declare function synthesizeDuetModules(params: {
    snapshot: McpWebSnapshotLike;
    loop: DuetContextLoopState;
    pendingDriveQueue?: number;
    activeStreams?: number;
}): DuetTaskModule[];
export declare function sanitizeKnowledgePacks(raw: unknown): McpWebKnowledgePackItem[];
export declare function sanitizeBidirectionalContext(raw: unknown): BidirectionalEditContext | null;
/**
 * Formats recent direct UI edits and DuetUI steering focus into a bounded,
 * cache-safe volatile suffix block injected on the next Gemini API turn.
 */
export declare function buildBidirectionalContextBlock(ctx: BidirectionalEditContext | null | undefined): string;
export declare function mapDimSteerAxisToDuetKind(axisId: string): DuetSignalKind;
export declare function buildMcpWebBridgeSnippet(endpointUrl: string): string;
//# sourceMappingURL=playground-mcp-web.d.ts.map