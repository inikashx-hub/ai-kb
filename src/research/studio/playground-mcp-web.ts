// Restored from compiled artifact: dist/research/studio/playground-mcp-web.js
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
import { ALLOWED_PATCH_PATHS, applyJsonPatchWithLog, cloneSnapshot, sanitizeJsonPatchOps } from './playground-patch.js';
import type { JsonPatchOpKind, PatchConflict, PatchLogEntry, PlaygroundSharedSnapshot } from './playground-patch.js';
export const MCP_WEB_SINGLE_TOOL_NAME = 'playground_mcp_web';
const MCP_WEB_PROTOCOL_VERSION = '2025-11-25';
const MCP_WEB_ACTIONS = ['read_state', 'patch_state', 'queue_for_aikb', 'toggle_split', 'stop_stream', 'set_tab', 'emit_duet_module'] as const;
const MAX_DUET_SIGNALS = 24;
const MAX_CUSTOM_MODULES = 6;
const ALLOWED_TABS = ['peem', 'state', 'sted', 'cache', 'export', 'drive', 'papers'];
const VALID_ACTIONS = new Set<string>(MCP_WEB_ACTIONS);
const FOCUS_LABELS: Record<DuetFocusArea, string> = {
    grounding: 'Grounding & Recall',
    cost_latency: 'Cost & Latency',
    structure: 'Structured Output',
    export_aikb: 'Drive & ai-kb',
    prompt_craft: 'Prompt Craft',
};
export function buildMcpWebSingleToolSchema(): McpWebToolSchema {
    return {
        name: MCP_WEB_SINGLE_TOOL_NAME,
        description: 'Unified MCP-Web single-tool bridge (arXiv:2612.19621) over the live Playground reactive state, Knowledge Packs, RFC 6902 patch actions, Drive append queue, RETIRE stream controls, and DuetUI task modules (arXiv:2509.13444).',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    type: 'string',
                    enum: [...MCP_WEB_ACTIONS],
                    description: 'Single multiplexed operation to inspect or mutate the active Playground state.',
                },
                baseRevision: {
                    type: 'integer',
                    minimum: 0,
                    description: 'Current state revision number (required for patch_state).',
                },
                ops: {
                    type: 'array',
                    description: 'RFC 6902 patch operations when action is patch_state.',
                    items: { type: 'object' },
                },
                branchId: {
                    type: 'string',
                    enum: ['A', 'B'],
                    description: 'Target branch for stop_stream or queue_for_aikb.',
                },
                enabled: {
                    type: 'boolean',
                    description: 'Target boolean value for toggle_split.',
                },
                tab: {
                    type: 'string',
                    enum: [...ALLOWED_TABS],
                    description: 'Inspector tab ID for set_tab.',
                },
                summary: {
                    type: 'string',
                    description: 'Short plain-English rationale recorded in the patch log and DuetUI loop.',
                },
                includeOutputs: {
                    type: 'boolean',
                    description: 'When false/omitted on read_state, truncates long branch outputs (>600 chars) to save context tokens.',
                },
                packQuery: {
                    type: 'string',
                    description: 'Optional substring filter for knowledgePacks in read_state.',
                },
                module: {
                    type: 'object',
                    description: 'Optional DuetUI task module descriptor when action is emit_duet_module.',
                },
            },
            required: ['action'],
            additionalProperties: false,
        },
    };
}
export function validateMcpWebRequest(raw: unknown): { ok: true; request: McpWebToolCallRequest } | { ok: false; error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, error: 'Arguments must be a JSON object.' };
    }
    const obj = raw as Record<string, unknown>;
    const action = String(obj.action || '').trim();
    if (!VALID_ACTIONS.has(action)) {
        return {
            ok: false,
            error: `Unsupported action "${action || '(empty)'}". Expected one of: ${MCP_WEB_ACTIONS.join(', ')}.`,
        };
    }
    const typedAction = action as McpWebAction;
    const req: McpWebToolCallRequest = { action: typedAction };
    if (obj.summary !== undefined) {
        req.summary = String(obj.summary || '').trim().slice(0, 180);
    }
    if (typedAction === 'read_state') {
        if (obj.includeOutputs !== undefined) {
            req.includeOutputs = Boolean(obj.includeOutputs);
        }
        if (obj.packQuery !== undefined) {
            req.packQuery = String(obj.packQuery || '').trim().slice(0, 80);
        }
    }
    if (typedAction === 'patch_state') {
        if (typeof obj.baseRevision !== 'number' || !Number.isInteger(obj.baseRevision) || obj.baseRevision < 0) {
            return { ok: false, error: 'patch_state requires a non-negative integer baseRevision.' };
        }
        if (!Array.isArray(obj.ops) || obj.ops.length === 0 || obj.ops.length > 20) {
            return { ok: false, error: 'patch_state requires between 1 and 20 RFC 6902 ops.' };
        }
        const cleanOps: DuetPatchOp[] = [];
        for (const rawOp of obj.ops) {
            if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
                return { ok: false, error: 'Each patch op must be an object with op and path.' };
            }
            const o = rawOp as Record<string, unknown>;
            const kind = String(o.op || '').trim();
            const path = String(o.path || '').trim();
            if ((kind !== 'replace' && kind !== 'add' && kind !== 'remove' && kind !== 'test') || !path.startsWith('/')) {
                return { ok: false, error: `Invalid patch op (${kind}) or path (${path}).` };
            }
            cleanOps.push(kind === 'remove'
                ? { op: 'remove', path }
                : { op: kind as JsonPatchOpKind, path, value: o.value });
        }
        req.baseRevision = obj.baseRevision;
        req.ops = cleanOps;
    }
    if (typedAction === 'stop_stream' || typedAction === 'queue_for_aikb') {
        if (obj.branchId !== 'A' && obj.branchId !== 'B') {
            return { ok: false, error: `${typedAction} requires branchId "A" or "B".` };
        }
        req.branchId = obj.branchId;
    }
    if (typedAction === 'toggle_split') {
        if (typeof obj.enabled !== 'boolean') {
            return { ok: false, error: 'toggle_split requires a boolean enabled field.' };
        }
        req.enabled = obj.enabled;
    }
    if (typedAction === 'set_tab') {
        const tab = String(obj.tab || '').trim().toLowerCase();
        if (!ALLOWED_TABS.includes(tab)) {
            return { ok: false, error: `Unknown tab "${tab}". Allowed: ${ALLOWED_TABS.join(', ')}.` };
        }
        req.tab = tab;
    }
    if (typedAction === 'emit_duet_module') {
        if (!obj.module || typeof obj.module !== 'object' || Array.isArray(obj.module)) {
            return { ok: false, error: 'emit_duet_module requires a module object with title and ctaLabel.' };
        }
        const m = obj.module as Record<string, unknown>;
        const title = String(m.title || '').trim().slice(0, 72);
        const ctaLabel = String(m.ctaLabel || 'Apply').trim().slice(0, 32);
        if (!title) {
            return { ok: false, error: 'emit_duet_module module.title is required.' };
        }
        const actionType = (['patch', 'queue_aikb', 'set_tab', 'toggle_split'].includes(String(m.actionType))
            ? String(m.actionType)
            : 'set_tab') as DuetTaskModule['actionType'];
        let validatedPatchOps: DuetPatchOp[] | undefined;
        if (actionType === 'patch' || m.patchOps !== undefined) {
            const checked = sanitizeJsonPatchOps(m.patchOps);
            if (!checked.ok) {
                return { ok: false, error: `Invalid module.patchOps: ${checked.error}` };
            }
            validatedPatchOps = checked.ops;
        }
        req.module = {
            id: String(m.id || `mcp_${Date.now().toString(36)}`).slice(0, 64),
            title,
            focus: (['grounding', 'cost_latency', 'structure', 'export_aikb', 'prompt_craft'].includes(String(m.focus))
                ? String(m.focus)
                : 'prompt_craft') as DuetFocusArea,
            rationale: String(m.rationale || 'Proposed via MCP-Web bridge.').trim().slice(0, 180),
            ctaLabel,
            actionType,
            branchId: m.branchId === 'B' ? 'B' : 'A',
            targetTab: ALLOWED_TABS.includes(String(m.targetTab || '')) ? String(m.targetTab) : 'state',
            patchOps: validatedPatchOps,
            source: 'mcp_agent',
        };
    }
    return { ok: true, request: req };
}
function truncateOutputPreview(text: string, includeOutputs: boolean): string {
    if (includeOutputs || text.length <= 600)
        return text;
    return `${text.slice(0, 480)}\n...[truncated ${text.length - 480} chars; pass includeOutputs: true for full text]`;
}
export function executeMcpWebToolCall(args: unknown, context: McpWebExecutionContext): McpWebToolCallResult {
    const validated = validateMcpWebRequest(args);
    if (!validated.ok) {
        return {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: validated.error || 'Invalid request' }) }],
        };
    }
    const req = validated.request;
    const normalizedSnapshot = cloneSnapshot(context.snapshot);
    if (req.action === 'read_state') {
        const includeOutputs = Boolean(req.includeOutputs);
        const readSnapshot = cloneSnapshot(normalizedSnapshot);
        readSnapshot.branchA.outputText = truncateOutputPreview(readSnapshot.branchA.outputText, includeOutputs);
        readSnapshot.branchB.outputText = truncateOutputPreview(readSnapshot.branchB.outputText, includeOutputs);
        const allPacks = context.knowledgePacks ?? [];
        const query = (req.packQuery || '').toLowerCase();
        const filteredPacks = query
            ? allPacks.filter((p) => {
                const haystack = `${p.id} ${p.title} ${p.subject || ''}`.toLowerCase();
                return haystack.includes(query);
            })
            : allPacks;
        const attachedPacks = allPacks.filter((p) => p.attached);
        return {
            isError: false,
            action: req.action,
            normalizedRequest: req,
            content: [
                {
                    type: 'text',
                    text: JSON.stringify({
                        ok: true,
                        tool: MCP_WEB_SINGLE_TOOL_NAME,
                        revision: context.revision,
                        activeStreams: context.activeStreams ?? 0,
                        pendingDriveQueue: context.pendingDriveQueue ?? 0,
                        steering: context.steering ?? null,
                        recentEdits: context.recentEdits ?? [],
                        knowledgePacksSummary: {
                            total: allPacks.length,
                            returned: filteredPacks.length,
                            attachedCount: attachedPacks.length,
                            attachedTokensEst: attachedPacks.reduce((sum, p) => sum + (Number.isFinite(p.tokensEst) ? Math.max(0, Number(p.tokensEst)) : 0), 0),
                        },
                        knowledgePacks: filteredPacks,
                        allowedPatchPaths: ALLOWED_PATCH_PATHS,
                        snapshot: readSnapshot,
                    }),
                },
            ],
        };
    }
    if (req.action === 'patch_state') {
        const baseRev = typeof req.baseRevision === 'number' ? req.baseRevision : context.revision;
        const history = context.history ?? [];
        const activeRevs = new Set(history.filter((entry) => !entry.undone).map((entry) => entry.revision));
        let hasExactHistoryRange = baseRev === context.revision;
        if (!hasExactHistoryRange && baseRev >= 0 && baseRev < context.revision) {
            hasExactHistoryRange = true;
            for (let rev = baseRev + 1; rev <= context.revision; rev += 1) {
                if (!activeRevs.has(rev)) {
                    hasExactHistoryRange = false;
                    break;
                }
            }
        }
        if (baseRev !== context.revision && !hasExactHistoryRange) {
            const staleConflict = {
                path: '/',
                reason: `Stale baseRevision ${baseRev} (current revision is ${context.revision}). Call read_state first.`,
                expectedBaseRevision: baseRev,
                actualRevision: context.revision,
            };
            return {
                isError: true,
                action: req.action,
                conflicts: [staleConflict],
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            ok: false,
                            error: staleConflict.reason,
                            conflicts: [staleConflict],
                            currentRevision: context.revision,
                        }),
                    },
                ],
            };
        }
        const applied = applyJsonPatchWithLog({
            snapshot: normalizedSnapshot,
            currentRevision: context.revision,
            baseRevision: baseRev,
            rawOps: req.ops,
            actor: 'agent',
            summary: req.summary || 'MCP-Web patch_state',
            history,
        });
        if (!applied.ok) {
            return {
                isError: true,
                action: req.action,
                conflicts: applied.conflicts,
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            ok: false,
                            error: applied.error || 'Patch rejected by playground-patch validator.',
                            conflicts: applied.conflicts,
                            currentRevision: context.revision,
                        }),
                    },
                ],
            };
        }
        const appliedOps = applied.appliedOps.filter((op) => op.op === 'add' || op.op === 'replace' || op.op === 'remove' || op.op === 'test');
        return {
            isError: false,
            action: req.action,
            normalizedRequest: {
                ...req,
                ops: appliedOps,
            },
            nextSnapshot: applied.nextSnapshot,
            nextRevision: applied.nextRevision,
            appliedEntry: applied.entry,
            content: [
                {
                    type: 'text',
                    text: JSON.stringify({
                        ok: true,
                        accepted: true,
                        action: req.action,
                        revision: applied.nextRevision,
                        appliedOps: applied.appliedOps,
                        snapshot: applied.nextSnapshot,
                        request: { ...req, ops: appliedOps },
                    }),
                },
            ],
        };
    }
    return {
        isError: false,
        action: req.action,
        normalizedRequest: req,
        content: [
            {
                type: 'text',
                text: JSON.stringify({
                    ok: true,
                    accepted: true,
                    action: req.action,
                    request: req,
                }),
            },
        ],
    };
}
export function handleMcpWebJsonRpc(payload: McpWebJsonRpcRequest | null | undefined, context: McpWebExecutionContext): McpWebJsonRpcResponse {
    const id = payload?.id !== undefined ? payload.id : null;
    const method = String(payload?.method || '').trim();
    if (method === 'ping' || method === 'notifications/initialized') {
        return {
            jsonrpc: '2.0',
            id,
            result: {},
        };
    }
    if (method === 'initialize') {
        return {
            jsonrpc: '2.0',
            id,
            result: {
                protocolVersion: MCP_WEB_PROTOCOL_VERSION,
                capabilities: { tools: { listChanged: false } },
                serverInfo: {
                    name: 'ai-kb-playground-mcp-web',
                    version: '1.0.0',
                },
                instructions: 'Call playground_mcp_web with action=read_state before mutating via patch_state (using baseRevision from read_state).',
            },
        };
    }
    if (method === 'tools/list') {
        return {
            jsonrpc: '2.0',
            id,
            result: {
                tools: [buildMcpWebSingleToolSchema()],
            },
        };
    }
    if (method === 'tools/call') {
        const params: Record<string, unknown> = payload?.params && typeof payload.params === 'object' ? payload.params : {};
        const toolName = String(params.name || '').trim();
        if (toolName !== MCP_WEB_SINGLE_TOOL_NAME) {
            return {
                jsonrpc: '2.0',
                id,
                error: {
                    code: -32602,
                    message: `Unknown tool "${toolName}". This MCP-Web bridge exposes only "${MCP_WEB_SINGLE_TOOL_NAME}".`,
                },
            };
        }
        const result = executeMcpWebToolCall(params.arguments ?? {}, context);
        return {
            jsonrpc: '2.0',
            id,
            result,
        };
    }
    return {
        jsonrpc: '2.0',
        id,
        error: {
            code: -32601,
            message: `Method not found: ${method || '(empty)'}`,
        },
    };
}
export function createDuetContextLoop(): DuetContextLoopState {
    return { signals: [], dismissedModuleIds: [], acceptedCount: 0, customModules: [] };
}
function normalizeDuetSignalEntry(raw: unknown, fallbackId?: string): DuetContextSignal | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const sig = raw as Record<string, unknown>;
    const kind = String(sig.kind || '').trim();
    if (!(VALID_SIGNAL_KINDS as readonly string[]).includes(kind)) return null;
    return {
        id: String(sig.id || fallbackId || 'duet_0').slice(0, 64),
        kind: kind as DuetSignalKind,
        actor: sig.actor === 'agent' ? 'agent' : 'human',
        detail: String(sig.detail || kind).trim().slice(0, 110),
        timestamp: typeof sig.timestamp === 'string' ? sig.timestamp.slice(0, 40) : new Date().toISOString(),
    };
}
export function sanitizeDuetContextLoop(raw: unknown): DuetContextLoopState {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return createDuetContextLoop();
    const obj = raw as Record<string, unknown>;
    const signals: DuetContextSignal[] = [];
    if (Array.isArray(obj.signals)) {
        for (const item of obj.signals.slice(0, MAX_DUET_SIGNALS)) {
            const norm = normalizeDuetSignalEntry(item, `duet_${signals.length}`);
            if (norm) signals.push(norm);
        }
    }
    const dismissedModuleIds = Array.isArray(obj.dismissedModuleIds)
        ? obj.dismissedModuleIds.map((x) => String(x || '').trim().slice(0, 64)).filter(Boolean).slice(-20)
        : [];
    const acceptedRaw = Number(obj.acceptedCount);
    const acceptedCount = Number.isInteger(acceptedRaw) && acceptedRaw >= 0 ? acceptedRaw : 0;
    let nextLoop: DuetContextLoopState = {
        signals,
        dismissedModuleIds,
        acceptedCount,
        customModules: [],
    };
    if (Array.isArray(obj.customModules)) {
        for (const mod of obj.customModules.slice(0, MAX_CUSTOM_MODULES).reverse()) {
            if (!mod || typeof mod !== 'object' || Array.isArray(mod))
                continue;
            const m = mod as Record<string, unknown>;
            const actionType = (['patch', 'queue_aikb', 'set_tab', 'toggle_split'].includes(String(m.actionType))
                ? String(m.actionType)
                : 'set_tab') as DuetTaskModule['actionType'];
            let cleanOps: DuetPatchOp[] | undefined;
            if (actionType === 'patch') {
                const checked = sanitizeJsonPatchOps(m.patchOps);
                if (!checked.ok)
                    continue;
                cleanOps = checked.ops;
            }
            nextLoop = registerMcpDuetModule(nextLoop, {
                id: typeof m.id === 'string' ? m.id : undefined,
                title: typeof m.title === 'string' ? m.title : undefined,
                focus: (['grounding', 'cost_latency', 'structure', 'export_aikb', 'prompt_craft'].includes(String(m.focus))
                    ? String(m.focus)
                    : 'prompt_craft') as DuetFocusArea,
                rationale: typeof m.rationale === 'string' ? m.rationale : undefined,
                ctaLabel: typeof m.ctaLabel === 'string' ? m.ctaLabel : undefined,
                actionType,
                branchId: m.branchId === 'B' ? 'B' : 'A',
                targetTab: typeof m.targetTab === 'string' && ALLOWED_TABS.includes(m.targetTab) ? m.targetTab : 'state',
                patchOps: cleanOps,
            });
        }
        nextLoop.dismissedModuleIds = dismissedModuleIds;
    }
    return nextLoop;
}
export function recordDuetSignal(loop: DuetContextLoopState, signal: Partial<DuetContextSignal> & { kind: DuetSignalKind; actor: 'human' | 'agent' }): DuetContextLoopState {
    const entry: DuetContextSignal = {
        id: signal.id || `duet_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        kind: signal.kind,
        actor: signal.actor,
        detail: String(signal.detail || signal.kind).trim().slice(0, 110),
        timestamp: signal.timestamp || new Date().toISOString(),
    };
    const nextAccepted = signal.kind === 'agent_accept' ? loop.acceptedCount + 1 : loop.acceptedCount;
    return {
        ...loop,
        acceptedCount: nextAccepted,
        signals: [entry, ...loop.signals].slice(0, MAX_DUET_SIGNALS),
    };
}
export function dismissDuetModule(loop: DuetContextLoopState, moduleId: string): DuetContextLoopState {
    const id = String(moduleId || '').trim();
    if (!id)
        return loop;
    const dismissed = loop.dismissedModuleIds.includes(id)
        ? loop.dismissedModuleIds
        : [...loop.dismissedModuleIds, id].slice(-20);
    const customModules = loop.customModules.filter((m) => m.id !== id);
    return recordDuetSignal({ ...loop, dismissedModuleIds: dismissed, customModules }, { kind: 'agent_dismiss', actor: 'human', detail: `Dismissed module: ${id}` });
}
export function registerMcpDuetModule(loop: DuetContextLoopState, module: Partial<DuetTaskModule>): DuetContextLoopState {
    if (!module.title)
        return loop;
    const id = String(module.id || `mcp_${Date.now().toString(36)}`).slice(0, 64);
    const normalized: DuetTaskModule = {
        id,
        title: String(module.title).slice(0, 72),
        focus: module.focus || 'prompt_craft',
        rationale: String(module.rationale || 'Proposed via MCP-Web bridge.').slice(0, 180),
        ctaLabel: String(module.ctaLabel || 'Apply').slice(0, 32),
        actionType: module.actionType || 'set_tab',
        branchId: module.branchId === 'B' ? 'B' : 'A',
        targetTab: module.targetTab || 'state',
        patchOps: module.patchOps,
        source: 'mcp_agent',
    };
    return {
        ...loop,
        dismissedModuleIds: loop.dismissedModuleIds.filter((d) => d !== id),
        customModules: [normalized, ...loop.customModules.filter((m) => m.id !== id)].slice(0, MAX_CUSTOM_MODULES),
    };
}
function classifySignalFocus(kind: DuetSignalKind): DuetFocusArea {
    if (kind === 'recall_tune' || kind === 'prefix_edit')
        return 'grounding';
    if (kind === 'thinking_change' || kind === 'model_switch' || kind === 'stream_revoke')
        return 'cost_latency';
    if (kind === 'schema_toggle')
        return 'structure';
    if (kind === 'drive_queue')
        return 'export_aikb';
    return 'prompt_craft';
}
export function computeDuetSteeringSummary(loop: DuetContextLoopState): DuetSteeringSummary {
    let humanSignals = 0;
    let agentSignals = 0;
    const counts: Record<DuetFocusArea, number> = {
        grounding: 0,
        cost_latency: 0,
        structure: 0,
        export_aikb: 0,
        prompt_craft: 0,
    };
    for (const sig of loop.signals) {
        if (sig.actor === 'human')
            humanSignals += 1;
        else
            agentSignals += 1;
        if (sig.kind !== 'agent_accept' && sig.kind !== 'agent_dismiss') {
            const f = classifySignalFocus(sig.kind);
            counts[f] += 1;
        }
    }
    let dominantFocus: DuetFocusArea = 'prompt_craft';
    let bestCount = 0;
    for (const [focus, count] of Object.entries(counts) as [DuetFocusArea, number][]) {
        if (count > bestCount) {
            bestCount = count;
            dominantFocus = focus;
        }
    }
    return {
        humanSignals,
        agentSignals,
        acceptedCount: loop.acceptedCount,
        dominantFocus,
        focusLabel: FOCUS_LABELS[dominantFocus],
        lastSignalDetail: loop.signals[0]?.detail || 'No manual edits captured yet',
    };
}
export function synthesizeDuetModules(params: { snapshot: McpWebSnapshotLike; loop: DuetContextLoopState; pendingDriveQueue?: number; activeStreams?: number }): DuetTaskModule[] {
    const { snapshot, loop } = params;
    const dismissed = new Set(loop.dismissedModuleIds);
    const candidates: DuetTaskModule[] = [...loop.customModules];
    const recall = typeof snapshot.targetRecall === 'number' ? snapshot.targetRecall : 0.9;
    const hasOutputA = Boolean(snapshot.branchA?.outputText?.trim());
    const thinkA = snapshot.branchA?.thinkingLevel || 'medium';
    const thinkB = snapshot.branchB?.thinkingLevel || 'high';
    const recentKinds = new Set(loop.signals.slice(0, 6).map((s) => s.kind));
    if ((recentKinds.has('recall_tune') || recall >= 0.88) && !dismissed.has('duet_lean_recall')) {
        candidates.push({
            id: 'duet_lean_recall',
            title: 'Tighten Conformal Recall to 80%',
            focus: 'grounding',
            rationale: recentKinds.has('recall_tune')
                ? 'You tuned recall recently — test an 80% threshold to cut low-score prefix tokens.'
                : 'High recall (88%+) keeps extra context; testing 80% can trim noise while preserving key citations.',
            ctaLabel: 'Set 80%',
            actionType: 'patch',
            patchOps: [{ op: 'replace', path: '/targetRecall', value: 0.8 }],
            source: 'synthesized',
        });
    }
    if (thinkA === thinkB && !dismissed.has('duet_compare_think')) {
        candidates.push({
            id: 'duet_compare_think',
            title: 'Split Thinking Depth (A: low vs B: high)',
            focus: 'cost_latency',
            rationale: 'Both branches use the same thinking level — spread them to spot overthinking flips.',
            ctaLabel: 'Apply Split',
            actionType: 'patch',
            patchOps: [
                { op: 'replace', path: '/branchA/thinkingLevel', value: 'low' },
                { op: 'replace', path: '/branchB/thinkingLevel', value: 'high' },
            ],
            source: 'synthesized',
        });
    }
    if (!snapshot.useCacheWeaver && !dismissed.has('duet_enable_cacheweaver')) {
        candidates.push({
            id: 'duet_enable_cacheweaver',
            title: 'Enable CacheWeaver Prefix Ordering',
            focus: 'cost_latency',
            rationale: 'Re-enabling CacheWeaver stabilizes the static prefix across volatile prompt edits.',
            ctaLabel: 'Enable',
            actionType: 'patch',
            patchOps: [{ op: 'replace', path: '/useCacheWeaver', value: true }],
            source: 'synthesized',
        });
    }
    if (!snapshot.structuredOutput && (recentKinds.has('prompt_edit') || recentKinds.has('schema_toggle')) && !dismissed.has('duet_try_schema')) {
        candidates.push({
            id: 'duet_try_schema',
            title: 'Test Structured JSON Mode',
            focus: 'structure',
            rationale: 'Active prompt crafting benefits from a schema check using STED consistency scoring.',
            ctaLabel: 'Enable JSON',
            actionType: 'patch',
            patchOps: [{ op: 'replace', path: '/structuredOutput', value: true }],
            source: 'synthesized',
        });
    }
    if (hasOutputA && (params.pendingDriveQueue ?? 0) === 0 && !dismissed.has('duet_queue_aikb')) {
        candidates.push({
            id: 'duet_queue_aikb',
            title: 'Queue Branch A for ai-kb',
            focus: 'export_aikb',
            rationale: 'Branch A has output ready — stage clean markdown with your append ai-kb marker.',
            ctaLabel: 'Queue A',
            actionType: 'queue_aikb',
            branchId: 'A',
            source: 'synthesized',
        });
    }
    if ((params.activeStreams ?? 0) > 0 && !dismissed.has('duet_inspect_retire')) {
        candidates.push({
            id: 'duet_inspect_retire',
            title: 'Inspect Active RETIRE Stream',
            focus: 'cost_latency',
            rationale: 'A live stream is active — open Cache tab to track version warmth and stale drops.',
            ctaLabel: 'Open Cache',
            actionType: 'set_tab',
            targetTab: 'cache',
            source: 'synthesized',
        });
    }
    const deduped: DuetTaskModule[] = [];
    const seen = new Set<string>();
    for (const mod of candidates) {
        if (seen.has(mod.id) || dismissed.has(mod.id))
            continue;
        seen.add(mod.id);
        deduped.push(mod);
        if (deduped.length >= 3)
            break;
    }
    return deduped;
}
export function sanitizeKnowledgePacks(raw: unknown): McpWebKnowledgePackItem[] {
    if (!Array.isArray(raw))
        return [];
    const out: McpWebKnowledgePackItem[] = [];
    for (const item of raw.slice(0, 64)) {
        if (!item || typeof item !== 'object' || Array.isArray(item))
            continue;
        const rec = item as Record<string, unknown>;
        const id = String(rec.id || '').trim().slice(0, 80);
        if (!id)
            continue;
        const title = String(rec.title || id).trim().slice(0, 140);
        const subject = typeof rec.subject === 'string' ? rec.subject.trim().slice(0, 64) : undefined;
        const tokensEstRaw = Number(rec.tokensEst);
        const tokensEst = Number.isFinite(tokensEstRaw) && tokensEstRaw >= 0 ? Math.trunc(tokensEstRaw) : undefined;
        const attached = typeof rec.attached === 'boolean' ? rec.attached : undefined;
        out.push({ id, title, subject, tokensEst, attached });
    }
    return out;
}
const VALID_SIGNAL_KINDS: readonly DuetSignalKind[] = [
    'prompt_edit', 'prefix_edit', 'model_switch', 'thinking_change', 'recall_tune', 'schema_toggle',
    'branch_run', 'stream_revoke', 'drive_queue', 'patch_undo', 'agent_accept', 'agent_dismiss',
];
export function sanitizeBidirectionalContext(raw: unknown): BidirectionalEditContext | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const parseStrictNonNegInt = (val: unknown): number | undefined => {
        if (typeof val === 'number') return Number.isInteger(val) && val >= 0 ? val : undefined;
        if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number.parseInt(val.trim(), 10);
        return undefined;
    };
    const safeCount = (val: unknown): number => {
        const n = typeof val === 'number' ? val : (typeof val === 'string' && val.trim() !== '' ? Number(val) : NaN);
        return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
    };
    const revision = parseStrictNonNegInt(obj.revision);
    let steering: DuetSteeringSummary | null = null;
    if (obj.steering && typeof obj.steering === 'object' && !Array.isArray(obj.steering)) {
        const s = obj.steering as Record<string, unknown>;
        const rawFocus = String(s.dominantFocus || 'prompt_craft');
        const dominantFocus = (['grounding', 'cost_latency', 'structure', 'export_aikb', 'prompt_craft'].includes(rawFocus) ? rawFocus : 'prompt_craft') as DuetFocusArea;
        steering = {
            humanSignals: safeCount(s.humanSignals),
            agentSignals: safeCount(s.agentSignals),
            acceptedCount: safeCount(s.acceptedCount),
            dominantFocus,
            focusLabel: String(s.focusLabel || FOCUS_LABELS[dominantFocus]).trim().slice(0, 48),
            lastSignalDetail: String(s.lastSignalDetail || '').trim().slice(0, 120),
        };
    }
    const recentEdits: BidirectionalRecentEdit[] = [];
    if (Array.isArray(obj.recentEdits)) {
        for (const item of obj.recentEdits.slice(0, 6)) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const e = item as Record<string, unknown>;
            const summary = String(e.summary || '').trim().slice(0, 140);
            if (!summary) continue;
            recentEdits.push({
                revision: parseStrictNonNegInt(e.revision) ?? 0,
                actor: String(e.actor || 'user').trim().slice(0, 16),
                summary,
                paths: Array.isArray(e.paths) ? e.paths.map((p) => String(p).trim().slice(0, 64)).filter(Boolean).slice(0, 6) : undefined,
            });
        }
    }
    const recentSignals: Array<{ kind: DuetSignalKind; actor: 'human' | 'agent'; detail: string }> = [];
    if (Array.isArray(obj.recentSignals)) {
        for (const item of obj.recentSignals.slice(0, 6)) {
            const norm = normalizeDuetSignalEntry(item);
            if (norm) recentSignals.push({ kind: norm.kind, actor: norm.actor, detail: norm.detail });
        }
    }
    if (!steering && recentEdits.length === 0 && recentSignals.length === 0 && revision === undefined) return null;
    return {
        revision,
        steering,
        recentEdits,
        recentSignals,
    };
}
/**
 * Formats recent direct UI edits and DuetUI steering focus into a bounded,
 * cache-safe volatile suffix block injected on the next Gemini API turn.
 */
export function buildBidirectionalContextBlock(ctx: BidirectionalEditContext | null | undefined): string {
    if (!ctx)
        return '';
    const edits = Array.isArray(ctx.recentEdits) ? ctx.recentEdits : [];
    const signals = Array.isArray(ctx.recentSignals) ? ctx.recentSignals : [];
    const humanSignals = signals.filter((s) => s.actor === 'human');
    const hasSteeringSignals = Boolean(ctx.steering && (ctx.steering.humanSignals > 0 || ctx.steering.agentSignals > 0));
    if (edits.length === 0 && humanSignals.length === 0 && !hasSteeringSignals) {
        return '';
    }
    const escapeBidiTag = (raw: string) =>
        String(raw || '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<!--/g, '')
            .replace(/\[\/?Bidirectional Context Loop[^\n\]]*\]?/gi, '[escaped-context-tag]');
    const lines = ['[Bidirectional Context Loop — Latest Direct User Edits]'];
    const headerParts: string[] = [];
    if (typeof ctx.revision === 'number')
        headerParts.push(`Active Revision: Rev ${ctx.revision}`);
    if (ctx.steering?.focusLabel)
        headerParts.push(`Dominant Steering Focus: ${escapeBidiTag(ctx.steering.focusLabel)}`);
    if (headerParts.length > 0)
        lines.push(headerParts.join(' | '));
    if (edits.length > 0) {
        lines.push('Recent Direct Edits:');
        for (const edit of edits.slice(0, 5)) {
            const pathTag = edit.paths && edit.paths.length > 0 ? ` [${edit.paths.map((p) => escapeBidiTag(p)).join(', ')}]` : '';
            lines.push(`- Rev ${edit.revision} (${edit.actor}): ${escapeBidiTag(edit.summary)}${pathTag}`);
        }
    }
    if (humanSignals.length > 0) {
        lines.push('Recent Direct UI Signals:');
        for (const sig of humanSignals.slice(0, 4)) {
            lines.push(`- [${sig.actor}] ${sig.kind}: ${escapeBidiTag(sig.detail)}`);
        }
    }
    const body = lines.slice(0, 1).concat(lines.slice(1)).join('\n');
    const footer = '[/Bidirectional Context Loop]';
    const maxBodyLen = Math.max(0, 1200 - footer.length - 1);
    return `${body.slice(0, maxBodyLen)}\n${footer}`;
}
export function mapDimSteerAxisToDuetKind(axisId: string): DuetSignalKind {
    return axisId === 'citationStrictness' ? 'recall_tune' : 'prompt_edit';
}
export function buildMcpWebBridgeSnippet(endpointUrl: string): string {
    return JSON.stringify({
        mcpServers: {
            'ai-kb-playground': {
                url: endpointUrl,
                transport: 'http-jsonrpc',
                singleTool: MCP_WEB_SINGLE_TOOL_NAME,
            },
        },
    }, null, 2);
}
