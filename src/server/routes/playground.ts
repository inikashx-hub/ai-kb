import type { Express, Request, Response } from 'express';
import { formatGeminiError, unwrapGeminiError } from '../../../server-keys.mjs';
import {
    auditCiteGuardSentences,
    buildCacheSafeBlockLayout,
    buildEvidenceContextBlock,
    buildPeemJudgeSchema,
    buildPromptRewriteInstruction,
    estimateTokens,
    evaluatePeemHeuristic,
    getModelSpec,
    normalizeThinkingLevelForModel,
    type PlaygroundEvidenceChunk,
    type PlaygroundModelId,
} from '../../research/studio/playground-core.js';
import {
    ALLOWED_PATCH_PATHS,
    applyJsonPatchWithLog,
    buildTwoWayPatchTools,
    cloneSnapshot,
    type JsonPatchOp,
    type PatchConflict,
    type PatchLogEntry,
} from '../../research/studio/playground-patch.js';
import { computeCachePrefixKey } from '../../research/studio/playground-retire.js';
import {
    MCP_WEB_SINGLE_TOOL_NAME,
    buildBidirectionalContextBlock,
    buildMcpWebSingleToolSchema,
    handleMcpWebJsonRpc,
    sanitizeBidirectionalContext,
    sanitizeKnowledgePacks,
    type BidirectionalEditContext,
    type DuetSteeringSummary,
    type McpWebJsonRpcRequest,
    type McpWebKnowledgePackItem,
    type McpWebSnapshotLike,
    type McpWebToolCallRequest,
} from '../../research/studio/playground-mcp-web.js';
import {
    buildDimSteerRewriteGuidance,
    countActiveAxisSteers,
    normalizeDimSteerAxes,
} from '../../research/studio/playground-dimsteer.js';
import type { ServerRuntimeContext } from '../types.js';

interface RelayCallLogEntry {
    id: string;
    method: string;
    action: string;
    ok: boolean;
    timestamp: string;
}

interface RelayPendingCommand {
    commandId: string;
    request: McpWebToolCallRequest;
    createdAt: string;
}

interface PlaygroundMcpWebRelayState {
    revision: number;
    snapshot: McpWebSnapshotLike;
    history: PatchLogEntry[];
    knowledgePacks: McpWebKnowledgePackItem[];
    bidirectionalContext: BidirectionalEditContext | null;
    activeStreams: number;
    pendingDriveQueue: number;
    steering: DuetSteeringSummary | undefined;
    lastSyncedAt: string;
    pendingCommands: RelayPendingCommand[];
    callLog: RelayCallLogEntry[];
}

interface InteractionContentBlock {
    type?: string;
    text?: string;
}

interface InteractionStep {
    type?: string;
    summary?: InteractionContentBlock[];
    name?: string;
    id?: string;
    arguments?: unknown;
    call_id?: string;
    result?: string;
    content?: InteractionContentBlock[];
}

interface InteractionStreamEvent {
    event_type?: string;
    interaction?: { id?: string };
    delta?: { type?: string; text?: string; summary?: InteractionContentBlock[] };
}

interface InteractionResponse {
    id?: string;
    output_text?: string;
    steps?: InteractionStep[];
}

interface InteractionsClientLike {
    interactions?: {
        create?: (payload: Record<string, unknown>) => Promise<InteractionResponse | AsyncIterable<InteractionStreamEvent>>;
    };
}

const MAX_RELAY_WORKSPACES = 32;
const MAX_RELAY_COMMANDS = 16;
const MAX_RELAY_LOG = 24;
function resolveTurnBidirectionalContext(body: Record<string, unknown>, relay: PlaygroundMcpWebRelayState | null) {
    const fromBody = sanitizeBidirectionalContext(body.bidirectionalContext);
    const context = fromBody ?? relay?.bidirectionalContext ?? null;
    return {
        context,
        block: buildBidirectionalContextBlock(context),
    };
}
function recordRelayCall(relay: PlaygroundMcpWebRelayState, method: string, action: string, ok: boolean): void {
    relay.callLog.unshift({
        id: `mcall_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        method: method.slice(0, 48),
        action: action.slice(0, 48),
        ok,
        timestamp: new Date().toISOString(),
    });
    if (relay.callLog.length > MAX_RELAY_LOG) {
        relay.callLog.length = MAX_RELAY_LOG;
    }
}
function sanitizeEvidence(raw: unknown): PlaygroundEvidenceChunk[] {
    if (!Array.isArray(raw))
        return [];
    const out: PlaygroundEvidenceChunk[] = [];
    for (const item of raw.slice(0, 12)) {
        if (!item || typeof item !== 'object')
            continue;
        const rec = item as Record<string, unknown>;
        const id = String(rec.id || '').trim().slice(0, 80);
        const title = String(rec.title || id || 'Source').trim().slice(0, 160);
        const subject = String(rec.subject || 'KB').trim().slice(0, 80);
        const text = String(rec.text || '').trim().slice(0, 3200);
        if (!id || !text)
            continue;
        out.push({
            id,
            title,
            subject,
            text,
            url: typeof rec.url === 'string' ? rec.url.slice(0, 400) : undefined,
            sourceVersion: typeof rec.sourceVersion === 'string' ? rec.sourceVersion.slice(0, 64) : undefined,
            tokensEst: estimateTokens(`${title}\n${text}`),
        });
    }
    return out;
}
function parseOptionalJsonSchema(raw: unknown): { ok: true; schema?: Record<string, unknown> } | { ok: false; error: string } {
    if (typeof raw !== 'string' || !raw.trim())
        return { ok: true };
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, error: 'JSON schema must be an object with non-empty properties.' };
        }
        return { ok: true, schema: parsed as Record<string, unknown> };
    }
    catch (err) {
        return { ok: false, error: `Invalid JSON schema: ${err instanceof Error ? err.message : String(err)}` };
    }
}
function extractThoughtSummary(steps: unknown): string {
    if (!Array.isArray(steps))
        return '';
    const parts: string[] = [];
    for (const step of steps as InteractionStep[]) {
        if (step?.type !== 'thought' || !Array.isArray(step.summary))
            continue;
        const text = step.summary
            .filter((c) => c?.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text || '')
            .join('');
        if (text.trim())
            parts.push(text.trim());
    }
    return parts.join('\n\n').slice(0, 4000);
}
function resolveRequestedModel(rawModel: unknown): PlaygroundModelId {
    return getModelSpec(String(rawModel || 'gemini-helium')).id;
}
const DEFAULT_PLAYGROUND_REQUEST_TIMEOUT_MS = 25_000;
const MAX_STREAM_TRACKED_BRANCHES = 256;

interface StreamVersionTrackerEntry {
    inFlight: Set<number>;
    maxVersion: number;
}

class PlaygroundTimeoutError extends Error {
    code = 504;
    status = 504;
    constructor(timeoutMs: number) {
        super(`Playground Gemini request timed out after ${timeoutMs}ms.`);
        this.name = 'PlaygroundTimeoutError';
    }
}

class PlaygroundAbortedError extends Error {
    code = 499;
    status = 499;
    constructor() {
        super('Playground request aborted by client.');
        this.name = 'PlaygroundAbortedError';
    }
}

function callWithTimeoutAndAbort<T>(fn: () => Promise<T>, timeoutMs: number, abortSignal?: AbortSignal): Promise<T> {
    if (abortSignal?.aborted) {
        return Promise.reject(new PlaygroundAbortedError());
    }
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new PlaygroundAbortedError());
        };
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new PlaygroundTimeoutError(timeoutMs));
        }, timeoutMs);
        const cleanup = () => {
            clearTimeout(timer);
            if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        };
        if (abortSignal) {
            abortSignal.addEventListener('abort', onAbort, { once: true });
        }
        Promise.resolve()
            .then(fn)
            .then(
                (val) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve(val);
                },
                (err) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    reject(err);
                }
            );
    });
}

function sanitizeSyncSteering(raw: unknown): DuetSteeringSummary | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const s = raw as Record<string, unknown>;
    const validFocus = ['grounding', 'cost_latency', 'structure', 'export_aikb', 'prompt_craft'];
    const rawFocus = String(s.dominantFocus || 'prompt_craft');
    const dominantFocus = (validFocus.includes(rawFocus) ? rawFocus : 'prompt_craft') as DuetSteeringSummary['dominantFocus'];
    return {
        humanSignals: Math.max(0, Math.trunc(Number(s.humanSignals || 0)) || 0),
        agentSignals: Math.max(0, Math.trunc(Number(s.agentSignals || 0)) || 0),
        acceptedCount: Math.max(0, Math.trunc(Number(s.acceptedCount || 0)) || 0),
        dominantFocus,
        focusLabel: String(s.focusLabel || dominantFocus).trim().slice(0, 64),
        lastSignalDetail: String(s.lastSignalDetail || '').trim().slice(0, 140),
    };
}

function sanitizeSyncHistory(raw: unknown): PatchLogEntry[] {
    if (!Array.isArray(raw)) return [];
    const out: PatchLogEntry[] = [];
    for (const item of raw.slice(-30)) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if (!Number.isInteger(Number(rec.revision)) || !Array.isArray(rec.ops)) continue;
        out.push(item as PatchLogEntry);
    }
    return out;
}

function errorStatusCode(err: unknown): number {
    if (err instanceof PlaygroundTimeoutError) return 504;
    if (err instanceof PlaygroundAbortedError) return 499;
    const info = unwrapGeminiError(err);
    const code = Number(info?.code || 0);
    if (code >= 400 && code < 600)
        return code;
    return 502;
}
function formatPlaygroundUpstreamError(err: unknown, model: string): string {
    if (err instanceof PlaygroundTimeoutError) return err.message;
    if (err instanceof PlaygroundAbortedError) return err.message;
    const info = unwrapGeminiError(err);
    const code = Number(info?.code || 0);
    if (code === 400 || code === 403) {
        return `Gemini API key check needed (${code}) for ${model}. Check your key in Settings > Secrets.`;
    }
    if (code === 429) {
        return `Quota reached (429) for ${model}. Try Gemini Helium or select a billing-enabled key in Settings > Secrets.`;
    }
    return formatGeminiError(err) || (err instanceof Error ? err.message : `Upstream error calling ${model}`);
}
export function registerPlaygroundRoutes(app: Express, ctx: ServerRuntimeContext, opts: { requestTimeoutMs?: number } = {}): void {
    const requestTimeoutMs = typeof opts.requestTimeoutMs === 'number' && Number.isFinite(opts.requestTimeoutMs) && opts.requestTimeoutMs > 0
        ? Math.trunc(opts.requestTimeoutMs)
        : DEFAULT_PLAYGROUND_REQUEST_TIMEOUT_MS;
    const mcpWebRelays = new Map<string, PlaygroundMcpWebRelayState>();
    const streamVersionTrackers = new Map<string, StreamVersionTrackerEntry>();
    const streamVersionKey = (workspaceId: string, branchId: string) => `${workspaceId}:${branchId}`;
    const enterStreamVersion = (vKey: string, versionId: number): { ok: true } | { ok: false; activeVersionId: number } => {
        let entry = streamVersionTrackers.get(vKey);
        if (entry && entry.maxVersion > versionId) {
            return { ok: false, activeVersionId: entry.maxVersion };
        }
        if (!entry) {
            if (streamVersionTrackers.size >= MAX_STREAM_TRACKED_BRANCHES) {
                const oldestKey = streamVersionTrackers.keys().next().value;
                if (oldestKey) streamVersionTrackers.delete(oldestKey);
            }
            entry = { inFlight: new Set<number>(), maxVersion: versionId };
            streamVersionTrackers.set(vKey, entry);
        }
        entry.inFlight.add(versionId);
        entry.maxVersion = Math.max(entry.maxVersion, versionId);
        return { ok: true };
    };
    const isStreamSuperseded = (vKey: string, versionId: number): boolean => {
        const entry = streamVersionTrackers.get(vKey);
        return Boolean(entry && entry.maxVersion > versionId);
    };
    const getActiveMaxVersion = (vKey: string): number | undefined => streamVersionTrackers.get(vKey)?.maxVersion;
    const leaveStreamVersion = (vKey: string, versionId: number): void => {
        const entry = streamVersionTrackers.get(vKey);
        if (!entry) return;
        entry.inFlight.delete(versionId);
        if (entry.inFlight.size === 0) {
            streamVersionTrackers.delete(vKey);
        }
    };
    function getOrCreateRelay(workspaceId: string): PlaygroundMcpWebRelayState {
        const existing = mcpWebRelays.get(workspaceId);
        if (existing)
            return existing;
        if (mcpWebRelays.size >= MAX_RELAY_WORKSPACES) {
            const oldestKey = mcpWebRelays.keys().next().value;
            if (oldestKey)
                mcpWebRelays.delete(oldestKey);
        }
        const created: PlaygroundMcpWebRelayState = {
            revision: 0,
            snapshot: {},
            history: [],
            knowledgePacks: [],
            bidirectionalContext: null,
            activeStreams: 0,
            pendingDriveQueue: 0,
            steering: undefined,
            lastSyncedAt: '',
            pendingCommands: [],
            callLog: [],
        };
        mcpWebRelays.set(workspaceId, created);
        return created;
    }
    app.post('/api/playground/run', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok)
            return res.status(tenant.status || 401).json({ error: tenant.error });
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const prompt = String(body.prompt || '').trim().slice(0, 12000);
        if (!prompt) {
            return res.status(400).json({ error: 'Prompt text is required.' });
        }
        const systemInstruction = String(body.systemInstruction || '').trim().slice(0, 6000);
        const model = resolveRequestedModel(body.model);
        const thinkingLevel = normalizeThinkingLevelForModel(model, String(body.thinkingLevel || 'medium'));
        const structuredOutput = Boolean(body.structuredOutput);
        const jsonSchemaText = typeof body.jsonSchemaText === 'string' ? body.jsonSchemaText : '';
        const evidence = sanitizeEvidence(body.evidence);
        const seedRaw = body.seed;
        const seed = typeof seedRaw === 'number' && Number.isFinite(seedRaw) ? Math.trunc(seedRaw) : undefined;
        const schemaCheck: { ok: true; schema?: Record<string, unknown> } | { ok: false; error: string } = structuredOutput
            ? parseOptionalJsonSchema(jsonSchemaText)
            : { ok: true };
        if (!schemaCheck.ok) {
            return res.status(400).json({ error: schemaCheck.error });
        }
        const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
        if (!quota.allowed) {
            return res.status(quota.status || 429).json({
                error: quota.message || 'Quota limit reached.',
                code: quota.code,
            });
        }
        const keys = Array.isArray(quota.keys) ? quota.keys : [];
        if (keys.length === 0) {
            return res.status(503).json({
                error: 'No GEMINI_API_KEY configured on the server. Add your key in Settings > Secrets to run live Interactions API calls.',
                code: 'MISSING_GEMINI_API_KEY',
            });
        }
        const evidenceBlock = buildEvidenceContextBlock(evidence);
        const biTurn = resolveTurnBidirectionalContext(body, getOrCreateRelay(tenant.workspaceId));
        const volatileTask = biTurn.block ? `${biTurn.block}\n\nUser Task:\n${prompt}` : `User Task:\n${prompt}`;
        const inputText = evidenceBlock
            ? `${evidenceBlock}\n\n${volatileTask}`
            : biTurn.block
                ? volatileTask
                : prompt;
        const layout = buildCacheSafeBlockLayout({
            systemInstruction,
            structuredOutput,
            jsonSchemaText,
            evidence,
            prompt,
        });
        const branchId = body.branchId === 'B' ? 'B' : 'A';
        const hasVersionId = typeof body.versionId === 'number' && Number.isInteger(body.versionId) && body.versionId >= 1;
        const versionId = hasVersionId ? Math.trunc(Number(body.versionId)) : undefined;
        const vKey = streamVersionKey(tenant.workspaceId, branchId);
        let registeredVersion = false;
        if (versionId !== undefined) {
            const entered = enterStreamVersion(vKey, versionId);
            if (!entered.ok) {
                return res.status(409).json({
                    ok: false,
                    revoked: true,
                    branchId,
                    versionId,
                    activeVersionId: entered.activeVersionId,
                    error: `RETIRE version v${versionId} superseded on server by v${entered.activeVersionId}.`,
                });
            }
            registeredVersion = true;
        }
        const abortCtrl = new AbortController();
        const onAbort = () => abortCtrl.abort();
        req.on('close', onAbort);
        res.on('close', onAbort);
        const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
        const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
        let lastErr: unknown = null;
        try {
            for (const entry of orderedKeys) {
                if (abortCtrl.signal.aborted) {
                    lastErr = new PlaygroundAbortedError();
                    break;
                }
                if (versionId !== undefined && isStreamSuperseded(vKey, versionId)) {
                    return res.status(409).json({
                        ok: false,
                        revoked: true,
                        branchId,
                        versionId,
                        activeVersionId: getActiveMaxVersion(vKey),
                        error: `RETIRE version v${versionId} superseded on server.`,
                    });
                }
                const client = (await ctx.getServerAiClient({
                    slotIndex: entry.idx,
                    apiKey: entry.apiKey,
                })) as InteractionsClientLike;
                if (!client?.interactions?.create)
                    continue;
                const genConfig: Record<string, unknown> = { thinking_level: thinkingLevel };
                if (seed !== undefined)
                    genConfig.seed = seed;
                const payload: Record<string, unknown> = {
                    model,
                    input: inputText,
                    generation_config: genConfig,
                    store: false,
                };
                if (systemInstruction)
                    payload.system_instruction = systemInstruction;
                if (structuredOutput) {
                    payload.response_format = schemaCheck.schema
                        ? { type: 'text', mime_type: 'application/json', schema: schemaCheck.schema }
                        : { type: 'text', mime_type: 'application/json' };
                }
                const startedAt = Date.now();
                try {
                    const interaction = (await callWithTimeoutAndAbort(
                        () => client.interactions!.create!(payload) as Promise<InteractionResponse>,
                        requestTimeoutMs,
                        abortCtrl.signal
                    ));
                    if (versionId !== undefined && isStreamSuperseded(vKey, versionId)) {
                        return res.status(409).json({
                            ok: false,
                            revoked: true,
                            branchId,
                            versionId,
                            activeVersionId: getActiveMaxVersion(vKey),
                            error: `RETIRE version v${versionId} revoked before response commit.`,
                        });
                    }
                    const latencyMs = Date.now() - startedAt;
                    const text = String(interaction?.output_text ?? '').trim();
                    const thoughts = extractThoughtSummary(interaction?.steps);
                    const citeGuard = auditCiteGuardSentences(text, evidence);
                    const peem = evaluatePeemHeuristic(prompt, text, evidence, systemInstruction);
                    tracker.markSuccess(entry.idx);
                    return res.json({
                        ok: true,
                        interactionId: String(interaction?.id || ''),
                        versionId,
                        branchId,
                        model,
                        thinkingLevel,
                        text,
                        thoughts,
                        latencyMs,
                        outputTokensEst: estimateTokens(text),
                        citeGuard,
                        peem,
                        layout,
                    });
                }
                catch (err) {
                    lastErr = err;
                    if (err instanceof PlaygroundTimeoutError || err instanceof PlaygroundAbortedError) {
                        break;
                    }
                    const info = unwrapGeminiError(err);
                    if (info?.code === 400 || info?.code === 403 || info?.code === 404) {
                        break;
                    }
                }
            }
            if (abortCtrl.signal.aborted && !res.headersSent) {
                return res.status(499).end();
            }
            return res.status(errorStatusCode(lastErr)).json({
                error: formatPlaygroundUpstreamError(lastErr, model),
                model,
                thinkingLevel,
            });
        }
        finally {
            req.off('close', onAbort);
            res.off('close', onAbort);
            if (registeredVersion && versionId !== undefined) {
                leaveStreamVersion(vKey, versionId);
            }
        }
    });
    app.post('/api/playground/evaluate', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok)
            return res.status(tenant.status || 401).json({ error: tenant.error });
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const prompt = String(body.prompt || '').trim().slice(0, 8000);
        const responseText = String(body.responseText || '').trim().slice(0, 12000);
        const systemInstruction = String(body.systemInstruction || '').trim().slice(0, 4000);
        const evidence = sanitizeEvidence(body.evidence);
        if (!prompt || !responseText) {
            return res.status(400).json({ error: 'Both prompt and responseText are required for PEEM evaluation.' });
        }
        const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
        if (!quota.allowed) {
            return res.status(quota.status || 429).json({ error: quota.message || 'Quota limit reached.' });
        }
        const keys = Array.isArray(quota.keys) ? quota.keys : [];
        if (keys.length === 0) {
            return res.status(503).json({
                error: 'No GEMINI_API_KEY configured on the server. Add your key in Settings > Secrets for live PEEM judging.',
                code: 'MISSING_GEMINI_API_KEY',
            });
        }
        const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
        const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
        const model = 'gemini-3.5-flash-lite';
        const evidenceSummary = evidence.map((e) => `[${e.id}] ${e.title}: ${e.text.slice(0, 320)}`).join('\n');
        const judgeInput = [
            'Evaluate this prompt and response using the 9-axis PEEM rubric (arXiv:2603.10477).',
            'Prompt criteria (group: "prompt"): Clarity & Structure, Linguistic Quality, Fairness.',
            'Response criteria (group: "response"): Accuracy, Coherence, Relevance, Objectivity, Clarity, Conciseness.',
            'Score each axis 1 to 5 with one concise rationale.',
            systemInstruction ? `SYSTEM_INSTRUCTION:\n${systemInstruction}` : '',
            evidenceSummary ? `ATTACHED_EVIDENCE:\n${evidenceSummary}` : '',
            `PROMPT:\n${prompt}`,
            `RESPONSE:\n${responseText}`,
        ]
            .filter(Boolean)
            .join('\n\n');
        const abortCtrl = new AbortController();
        const onAbort = () => abortCtrl.abort();
        req.on('close', onAbort);
        res.on('close', onAbort);
        let lastErr: unknown = null;
        try {
            for (const entry of orderedKeys) {
                if (abortCtrl.signal.aborted) {
                    lastErr = new PlaygroundAbortedError();
                    break;
                }
                const client = (await ctx.getServerAiClient({
                    slotIndex: entry.idx,
                    apiKey: entry.apiKey,
                })) as InteractionsClientLike;
                if (!client?.interactions?.create)
                    continue;
                try {
                    const interaction = (await callWithTimeoutAndAbort(
                        () => client.interactions!.create!({
                            model,
                            input: judgeInput,
                            generation_config: { thinking_level: normalizeThinkingLevelForModel(model, 'low') },
                            response_format: {
                                type: 'text',
                                mime_type: 'application/json',
                                schema: buildPeemJudgeSchema(),
                            },
                            store: false,
                        }) as Promise<InteractionResponse>,
                        requestTimeoutMs,
                        abortCtrl.signal
                    ));
                    const raw = String(interaction?.output_text ?? '').trim();
                    let parsedUnknown: unknown;
                    try {
                        parsedUnknown = JSON.parse(raw);
                    }
                    catch {
                        return res.status(502).json({
                            error: 'Gemini evaluator returned malformed JSON report.',
                            model,
                        });
                    }
                    if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown) || !Array.isArray((parsedUnknown as Record<string, unknown>).axes)) {
                        return res.status(502).json({
                            error: 'Gemini evaluator returned invalid PEEM report structure.',
                            model,
                        });
                    }
                    const parsed = parsedUnknown as Record<string, unknown>;
                    const axes = parsed.axes as Array<Record<string, unknown>>;
                    const weakestAxes = [...axes].sort((a, b) => Number(a.score) - Number(b.score)).slice(0, 3);
                    const report = {
                        overallScore: Number(parsed.overall_score || 0),
                        promptMean: Number(parsed.prompt_mean || 0),
                        responseMean: Number(parsed.response_mean || 0),
                        axes,
                        weakestAxes,
                        mode: 'gemini_judge',
                    };
                    tracker.markSuccess(entry.idx);
                    return res.json({ ok: true, model, report });
                }
                catch (err) {
                    lastErr = err;
                    if (err instanceof PlaygroundTimeoutError || err instanceof PlaygroundAbortedError) {
                        break;
                    }
                    const info = unwrapGeminiError(err);
                    if (info?.code === 400 || info?.code === 403 || info?.code === 404)
                        break;
                }
            }
            if (abortCtrl.signal.aborted && !res.headersSent) {
                return res.status(499).end();
            }
            return res.status(errorStatusCode(lastErr)).json({
                error: formatPlaygroundUpstreamError(lastErr, model),
            });
        }
        finally {
            req.off('close', onAbort);
            res.off('close', onAbort);
        }
    });
    app.post('/api/playground/rewrite', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok)
            return res.status(tenant.status || 401).json({ error: tenant.error });
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const prompt = String(body.prompt || '').trim().slice(0, 8000);
        const systemInstruction = String(body.systemInstruction || '').trim().slice(0, 4000);
        const responseText = String(body.responseText || '').trim().slice(0, 8000);
        const evidence = sanitizeEvidence(body.evidence);
        if (!prompt) {
            return res.status(400).json({ error: 'Prompt text is required to rewrite.' });
        }
        const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
        if (!quota.allowed) {
            return res.status(quota.status || 429).json({ error: quota.message || 'Quota limit reached.' });
        }
        const keys = Array.isArray(quota.keys) ? quota.keys : [];
        if (keys.length === 0) {
            return res.status(503).json({
                error: 'No GEMINI_API_KEY configured on the server. Add your key in Settings > Secrets to use PEEM prompt rewriting.',
                code: 'MISSING_GEMINI_API_KEY',
            });
        }
        const report = evaluatePeemHeuristic(prompt, responseText, evidence, systemInstruction);
        const axisTargets = body.axisTargets ? normalizeDimSteerAxes(body.axisTargets) : null;
        const axisGuidance = axisTargets && countActiveAxisSteers(axisTargets) > 0
            ? buildDimSteerRewriteGuidance(axisTargets)
            : '';
        const rewriteSystem = axisGuidance
            ? `${buildPromptRewriteInstruction(report)}\n\n${axisGuidance}`
            : buildPromptRewriteInstruction(report);
        const biTurn = resolveTurnBidirectionalContext(body, getOrCreateRelay(tenant.workspaceId));
        const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
        const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
        const model = 'gemini-helium';
        const abortCtrl = new AbortController();
        const onAbort = () => abortCtrl.abort();
        req.on('close', onAbort);
        res.on('close', onAbort);
        let lastErr: unknown = null;
        try {
            for (const entry of orderedKeys) {
                if (abortCtrl.signal.aborted) {
                    lastErr = new PlaygroundAbortedError();
                    break;
                }
                const client = (await ctx.getServerAiClient({
                    slotIndex: entry.idx,
                    apiKey: entry.apiKey,
                })) as InteractionsClientLike;
                if (!client?.interactions?.create)
                    continue;
                try {
                    const interaction = (await callWithTimeoutAndAbort(
                        () => client.interactions!.create!({
                            model,
                            system_instruction: rewriteSystem,
                            input: biTurn.block ? `Original prompt:\n${prompt}\n\n${biTurn.block}` : `Original prompt:\n${prompt}`,
                            generation_config: { thinking_level: normalizeThinkingLevelForModel(model, 'low') },
                            store: false,
                        }) as Promise<InteractionResponse>,
                        requestTimeoutMs,
                        abortCtrl.signal
                    ));
                    const rewrittenPrompt = String(interaction?.output_text ?? '').trim();
                    tracker.markSuccess(entry.idx);
                    return res.json({
                        ok: true,
                        model,
                        rewrittenPrompt,
                        targetedAxes: report.weakestAxes.map((a) => a.axis),
                        axisTargets: axisTargets || undefined,
                    });
                }
                catch (err) {
                    lastErr = err;
                    if (err instanceof PlaygroundTimeoutError || err instanceof PlaygroundAbortedError) {
                        break;
                    }
                    const info = unwrapGeminiError(err);
                    if (info?.code === 400 || info?.code === 403 || info?.code === 404)
                        break;
                }
            }
            if (abortCtrl.signal.aborted && !res.headersSent) {
                return res.status(499).end();
            }
            return res.status(errorStatusCode(lastErr)).json({
                error: formatPlaygroundUpstreamError(lastErr, model),
            });
        }
        finally {
            req.off('close', onAbort);
            res.off('close', onAbort);
        }
    });
    app.post('/api/playground/agent-patch', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok)
            return res.status(tenant.status || 401).json({ error: tenant.error });
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const instruction = String(body.instruction || '').trim().slice(0, 4000);
        if (!instruction) {
            return res.status(400).json({ error: 'Instruction text is required for two-way state patching.' });
        }
        const rawSnapshot = body.snapshot;
        if (!rawSnapshot || typeof rawSnapshot !== 'object' || Array.isArray(rawSnapshot)) {
            return res.status(400).json({ error: 'Current Playground STATE_SNAPSHOT is required.' });
        }
        const initialRevision = Number.isInteger(Number(body.revision))
            ? Math.max(0, Math.trunc(Number(body.revision)))
            : 0;
        const rawHistory = Array.isArray(body.history) ? body.history.slice(-30) : [];
        const catalog: Array<{ id: string; title: string }> = Array.isArray(body.evidenceCatalog)
            ? body.evidenceCatalog
                .slice(0, 24)
                .map((item: unknown) => {
                if (!item || typeof item !== 'object')
                    return null;
                const rec = item as Record<string, unknown>;
                const id = String(rec.id || '').trim().slice(0, 80);
                const title = String(rec.title || id).trim().slice(0, 120);
                return id ? { id, title } : null;
            })
                .filter((x: { id: string; title: string } | null): x is { id: string; title: string } => Boolean(x))
            : [];
        const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
        if (!quota.allowed) {
            return res.status(quota.status || 429).json({
                error: quota.message || 'Quota limit reached.',
                code: quota.code,
            });
        }
        const keys = Array.isArray(quota.keys) ? quota.keys : [];
        if (keys.length === 0) {
            return res.status(503).json({
                error: 'No GEMINI_API_KEY configured on the server. Add your key in Settings > Secrets for live two-way agent patching.',
                code: 'MISSING_GEMINI_API_KEY',
            });
        }
        const model = resolveRequestedModel(body.model || 'gemini-helium');
        const tools = buildTwoWayPatchTools();
        const systemInstruction = [
            'You are a two-way Playground State Copilot operating over the AG-UI STATE_SNAPSHOT / RFC 6902 STATE_DELTA protocol.',
            'Use read_playground_state if you need to verify the current state, then call patch_playground_state with minimal atomic RFC 6902 ops.',
            `Allowed patch paths: ${ALLOWED_PATCH_PATHS.join(', ')} (plus numeric indices like /evidenceIds/0).`,
            'Valid model IDs: gemini-helium, gemini-3.5-flash-lite, gemini-4-hydrogen, gemini-4-neon, gemini-4-carbon, gemini-4-argon.',
            'Never mutate unsupported fields. After patching succeeds, summarize the exact changes in 1-2 short sentences.',
        ].join('\n');
        const snapshotStart = cloneSnapshot(rawSnapshot);
        const biTurn = resolveTurnBidirectionalContext(body, getOrCreateRelay(tenant.workspaceId));
        const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
        const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
        const abortCtrl = new AbortController();
        const onAbort = () => abortCtrl.abort();
        req.on('close', onAbort);
        res.on('close', onAbort);
        let lastErr: unknown = null;
        try {
        for (const entry of orderedKeys) {
            if (abortCtrl.signal.aborted) {
                lastErr = new PlaygroundAbortedError();
                break;
            }
            const client = (await ctx.getServerAiClient({
                slotIndex: entry.idx,
                apiKey: entry.apiKey,
            })) as InteractionsClientLike;
            if (!client?.interactions?.create)
                continue;
            let workingSnapshot = cloneSnapshot(snapshotStart);
            let workingRevision = initialRevision;
            const appliedOps: JsonPatchOp[] = [];
            const reverseOps: JsonPatchOp[] = [];
            const allConflicts: PatchConflict[] = [];
            const toolCalls: Array<{ name: string; ok: boolean; detail: string }> = [];
            let rationale = '';
            const userTurnParts = [
                `Current revision: ${initialRevision}`,
                `Available evidence IDs: ${catalog.map((c) => `${c.id} (${c.title})`).join(', ') || 'none'}`,
            ];
            if (biTurn.block) {
                userTurnParts.push(biTurn.block);
            }
            userTurnParts.push(`User request: ${instruction}`);
            const transcript: InteractionStep[] = [
                {
                    type: 'user_input',
                    content: [
                        {
                            type: 'text',
                            text: userTurnParts.join('\n\n'),
                        },
                    ],
                },
            ];
            try {
                let finalText = '';
                for (let turn = 0; turn < 3; turn += 1) {
                    const interaction = (await callWithTimeoutAndAbort(
                        () => client.interactions!.create!({
                            model,
                            system_instruction: systemInstruction,
                            input: turn === 0 ? (transcript[0].content?.[0]?.text ?? '') : transcript,
                            tools,
                            generation_config: { thinking_level: normalizeThinkingLevelForModel(model, 'low') },
                            store: false,
                        }) as Promise<InteractionResponse>,
                        requestTimeoutMs,
                        abortCtrl.signal
                    ));
                    const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
                    for (const st of steps) {
                        transcript.push(st);
                    }
                    const fnCalls = steps.filter((s) => s?.type === 'function_call');
                    if (fnCalls.length === 0) {
                        finalText = String(interaction?.output_text ?? '').trim();
                        break;
                    }
                    for (const call of fnCalls) {
                        const name = String(call.name || '');
                        const callId = String(call.id || `call-${turn}-${toolCalls.length}`);
                        const args: Record<string, unknown> = call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
                            ? (call.arguments as Record<string, unknown>)
                            : typeof call.arguments === 'string'
                                ? (() => {
                                    try {
                                        const parsedArgs = JSON.parse(call.arguments) as unknown;
                                        return parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)
                                            ? (parsedArgs as Record<string, unknown>)
                                            : {};
                                    }
                                    catch (parseErr) {
                                        void parseErr;
                                        return {};
                                    }
                                })()
                                : {};
                        let toolOutput: Record<string, unknown>;
                        if (name === 'read_playground_state') {
                            const includeOutputs = Boolean(args.includeOutputs);
                            const snap = cloneSnapshot(workingSnapshot);
                            if (!includeOutputs) {
                                snap.branchA.outputText = snap.branchA.outputText.slice(0, 240);
                                snap.branchB.outputText = snap.branchB.outputText.slice(0, 240);
                            }
                            toolOutput = {
                                revision: workingRevision,
                                snapshot: snap,
                                allowedPaths: ALLOWED_PATCH_PATHS,
                                availableEvidence: catalog,
                                bidirectionalContext: biTurn.context ?? undefined,
                            };
                            toolCalls.push({ name, ok: true, detail: `Read STATE_SNAPSHOT at rev ${workingRevision}` });
                        }
                        else if (name === 'patch_playground_state') {
                            const reqBase = Number.isInteger(Number(args.baseRevision))
                                ? Math.trunc(Number(args.baseRevision))
                                : workingRevision;
                            const patchRationale = String(args.rationale || instruction).trim().slice(0, 160);
                            const applied = applyJsonPatchWithLog({
                                snapshot: workingSnapshot,
                                currentRevision: workingRevision,
                                baseRevision: reqBase,
                                rawOps: args.ops,
                                actor: 'agent',
                                summary: patchRationale,
                                history: rawHistory,
                            });
                            if (applied.ok) {
                                workingSnapshot = applied.nextSnapshot;
                                workingRevision = applied.nextRevision;
                                appliedOps.push(...applied.appliedOps);
                                reverseOps.unshift(...applied.reverseOps);
                                rationale = patchRationale;
                                toolOutput = {
                                    ok: true,
                                    newRevision: workingRevision,
                                    appliedCount: applied.appliedOps.length,
                                    ops: applied.appliedOps,
                                };
                                toolCalls.push({
                                    name,
                                    ok: true,
                                    detail: `Validated ${applied.appliedOps.length} RFC 6902 op(s) → rev ${workingRevision}`,
                                });
                            }
                            else {
                                allConflicts.push(...applied.conflicts);
                                toolOutput = {
                                    ok: false,
                                    error: applied.error || 'Patch rejected by validator.',
                                    conflicts: applied.conflicts,
                                    currentRevision: workingRevision,
                                };
                                toolCalls.push({
                                    name,
                                    ok: false,
                                    detail: applied.error || 'Patch rejected',
                                });
                            }
                        }
                        else {
                            toolOutput = { ok: false, error: `Unknown tool "${name}".` };
                            toolCalls.push({ name, ok: false, detail: 'Unknown tool' });
                        }
                        transcript.push({
                            type: 'function_result',
                            call_id: callId,
                            name,
                            result: JSON.stringify(toolOutput),
                        });
                    }
                    if (interaction?.output_text && turn === 2) {
                        finalText = String(interaction.output_text).trim();
                    }
                }
                tracker.markSuccess(entry.idx);
                return res.json({
                    ok: true,
                    model,
                    assistantMessage: finalText || (appliedOps.length > 0 ? `Applied ${appliedOps.length} patch operation(s).` : 'No state changes required.'),
                    rationale: rationale || instruction.slice(0, 120),
                    baseRevision: initialRevision,
                    revision: workingRevision,
                    nextSnapshot: workingSnapshot,
                    ops: appliedOps,
                    reverseOps,
                    conflicts: allConflicts,
                    toolCalls,
                });
            }
            catch (err) {
                lastErr = err;
                if (err instanceof PlaygroundTimeoutError || err instanceof PlaygroundAbortedError) {
                    break;
                }
                const info = unwrapGeminiError(err);
                if (info?.code === 400 || info?.code === 403 || info?.code === 404)
                    break;
            }
        }
        if (abortCtrl.signal.aborted && !res.headersSent) {
            return res.status(499).end();
        }
        return res.status(errorStatusCode(lastErr)).json({
            error: formatPlaygroundUpstreamError(lastErr, model),
            model,
        });
        }
        finally {
            req.off('close', onAbort);
            res.off('close', onAbort);
        }
    });
    app.post('/api/playground/run-stream', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok) {
            res.status(tenant.status || 401).json({ error: tenant.error });
            return;
        }
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const prompt = String(body.prompt || '').trim().slice(0, 12000);
        if (!prompt) {
            res.status(400).json({ error: 'Prompt text is required.' });
            return;
        }
        const branchId = body.branchId === 'B' ? 'B' : 'A';
        const versionId = Number.isInteger(Number(body.versionId))
            ? Math.max(1, Math.trunc(Number(body.versionId)))
            : 1;
        const systemInstruction = String(body.systemInstruction || '').trim().slice(0, 6000);
        const model = resolveRequestedModel(body.model);
        const thinkingLevel = normalizeThinkingLevelForModel(model, String(body.thinkingLevel || 'medium'));
        const structuredOutput = Boolean(body.structuredOutput);
        const jsonSchemaText = typeof body.jsonSchemaText === 'string' ? body.jsonSchemaText : '';
        const evidence = sanitizeEvidence(body.evidence);
        const seedRaw = body.seed;
        const seed = typeof seedRaw === 'number' && Number.isFinite(seedRaw) ? Math.trunc(seedRaw) : undefined;
        const schemaCheck: { ok: true; schema?: Record<string, unknown> } | { ok: false; error: string } = structuredOutput
            ? parseOptionalJsonSchema(jsonSchemaText)
            : { ok: true };
        if (!schemaCheck.ok) {
            res.status(400).json({ error: schemaCheck.error });
            return;
        }
        const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
        if (!quota.allowed) {
            res.status(quota.status || 429).json({
                error: quota.message || 'Quota limit reached.',
                code: quota.code,
            });
            return;
        }
        const keys = Array.isArray(quota.keys) ? quota.keys : [];
        if (keys.length === 0) {
            res.status(503).json({
                error: 'No GEMINI_API_KEY configured on the server. Add your key in Settings > Secrets to run live versioned streaming.',
                code: 'MISSING_GEMINI_API_KEY',
            });
            return;
        }
        const prefixKey = computeCachePrefixKey({
            model,
            systemInstruction,
            structuredOutput,
            jsonSchemaText,
            evidenceIds: evidence.map((e) => e.id),
            evidenceVersions: evidence.map((e) => e.sourceVersion || ''),
            evidenceContents: evidence.map((e) => e.text),
        });
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof res.flushHeaders === 'function')
            res.flushHeaders();
        const abortCtrl = new AbortController();
        let clientClosed = false;
        const onClose = () => {
            clientClosed = true;
            abortCtrl.abort();
        };
        req.on('close', onClose);
        res.on('close', onClose);
        const writeEvent = (eventName: string, data: Record<string, unknown>) => {
            if (clientClosed || res.writableEnded)
                return;
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        const vKey = streamVersionKey(tenant.workspaceId, branchId);
        const entered = enterStreamVersion(vKey, versionId);
        if (!entered.ok) {
            writeEvent('revoked', {
                versionId,
                branchId,
                reason: 'superseded_on_server',
                activeVersionId: entered.activeVersionId,
            });
            req.off('close', onClose);
            res.off('close', onClose);
            if (!res.writableEnded)
                res.end();
            return;
        }
        const isSupersededOnServer = () => isStreamSuperseded(vKey, versionId);
        try {
            writeEvent('version', { versionId, branchId, prefixKey, model, thinkingLevel });
            const evidenceBlock = buildEvidenceContextBlock(evidence);
            const biTurn = resolveTurnBidirectionalContext(body, getOrCreateRelay(tenant.workspaceId));
            const volatileTask = biTurn.block ? `${biTurn.block}\n\nUser Task:\n${prompt}` : `User Task:\n${prompt}`;
            const inputText = evidenceBlock
                ? `${evidenceBlock}\n\n${volatileTask}`
                : biTurn.block
                    ? volatileTask
                    : prompt;
            const layout = buildCacheSafeBlockLayout({
                systemInstruction,
                structuredOutput,
                jsonSchemaText,
                evidence,
                prompt,
            });
            const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
            const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
            let lastErr: unknown = null;
            for (const entry of orderedKeys) {
                if (clientClosed)
                    break;
                if (isSupersededOnServer()) {
                    writeEvent('revoked', {
                        versionId,
                        branchId,
                        reason: 'superseded_on_server',
                        activeVersionId: getActiveMaxVersion(vKey),
                    });
                    if (!res.writableEnded)
                        res.end();
                    return;
                }
                const client = (await ctx.getServerAiClient({
                    slotIndex: entry.idx,
                    apiKey: entry.apiKey,
                })) as InteractionsClientLike;
                if (!client?.interactions?.create)
                    continue;
                const genConfig: Record<string, unknown> = { thinking_level: thinkingLevel };
                if (seed !== undefined)
                    genConfig.seed = seed;
                const payload: Record<string, unknown> = {
                    model,
                    input: inputText,
                    generation_config: genConfig,
                    stream: true,
                    store: false,
                };
                if (systemInstruction)
                    payload.system_instruction = systemInstruction;
                if (structuredOutput) {
                    payload.response_format = schemaCheck.schema
                        ? { type: 'text', mime_type: 'application/json', schema: schemaCheck.schema }
                        : { type: 'text', mime_type: 'application/json' };
                }
                const startedAt = Date.now();
                let firstTokenMs: number | undefined;
                let interactionId = '';
                let fullText = '';
                let thoughtText = '';
                try {
                    const streamUnknown = await callWithTimeoutAndAbort(
                        () => client.interactions!.create!(payload),
                        requestTimeoutMs,
                        abortCtrl.signal
                    );
                    const streamIterable = streamUnknown as AsyncIterable<InteractionStreamEvent>;
                    if (!streamIterable || typeof streamIterable[Symbol.asyncIterator] !== 'function') {
                        throw new Error('Upstream Interactions API did not return an async stream.');
                    }
                    let revokedOnServer = false;
                    const iter = streamIterable[Symbol.asyncIterator]();
                    while (true) {
                        const nextStep = await callWithTimeoutAndAbort(
                            () => iter.next(),
                            requestTimeoutMs,
                            abortCtrl.signal
                        );
                        if (nextStep.done) break;
                        const event = nextStep.value;
                        if (clientClosed) {
                            writeEvent('revoked', { versionId, branchId, reason: 'client_aborted' });
                            break;
                        }
                        if (isSupersededOnServer()) {
                            revokedOnServer = true;
                            writeEvent('revoked', {
                                versionId,
                                branchId,
                                reason: 'superseded_on_server',
                                activeVersionId: getActiveMaxVersion(vKey),
                            });
                            break;
                        }
                        if (event?.event_type === 'interaction.created' || event?.event_type === 'interaction.completed') {
                            if (event.interaction?.id)
                                interactionId = String(event.interaction.id);
                        }
                        else if (event?.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
                            const chunk = String(event.delta.text);
                            if (firstTokenMs === undefined)
                                firstTokenMs = Date.now() - startedAt;
                            fullText += chunk;
                            writeEvent('delta', { versionId, branchId, text: chunk });
                        }
                        else if (event?.event_type === 'step.delta' && event.delta?.type === 'thought' && Array.isArray(event.delta.summary)) {
                            const tChunk = event.delta.summary
                                .filter((c) => c?.type === 'text' && typeof c.text === 'string')
                                .map((c) => c.text || '')
                                .join('');
                            if (tChunk) {
                                thoughtText = `${thoughtText}${tChunk}`.slice(0, 4000);
                                writeEvent('thought', { versionId, branchId, text: tChunk });
                            }
                        }
                    }
                    if (clientClosed || revokedOnServer) {
                        if (!res.writableEnded)
                            res.end();
                        return;
                    }
                    const latencyMs = Date.now() - startedAt;
                    const cleanText = fullText.trim();
                    const citeGuard = auditCiteGuardSentences(cleanText, evidence);
                    const peem = evaluatePeemHeuristic(prompt, cleanText, evidence, systemInstruction);
                    tracker.markSuccess(entry.idx);
                    writeEvent('complete', {
                        versionId,
                        branchId,
                        prefixKey,
                        interactionId,
                        model,
                        thinkingLevel,
                        text: cleanText,
                        thoughts: thoughtText.trim(),
                        latencyMs,
                        firstTokenMs: firstTokenMs ?? latencyMs,
                        outputTokensEst: estimateTokens(cleanText),
                        citeGuard,
                        peem,
                        layout,
                    });
                    res.end();
                    return;
                }
                catch (err) {
                    if (clientClosed) {
                        if (!res.writableEnded)
                            res.end();
                        return;
                    }
                    lastErr = err;
                    if (err instanceof PlaygroundTimeoutError || err instanceof PlaygroundAbortedError) {
                        break;
                    }
                    const info = unwrapGeminiError(err);
                    if (info?.code === 400 || info?.code === 403 || info?.code === 404)
                        break;
                }
            }
            if (!clientClosed && !isSupersededOnServer()) {
                writeEvent('error', {
                    versionId,
                    branchId,
                    error: formatPlaygroundUpstreamError(lastErr, model),
                    status: errorStatusCode(lastErr),
                });
            }
            if (!res.writableEnded)
                res.end();
        }
        finally {
            req.off('close', onClose);
            res.off('close', onClose);
            leaveStreamVersion(vKey, versionId);
        }
    });
    app.get('/api/playground/mcp-web', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
        if (!tenant.ok) {
            res.status(tenant.status || 401).json({ error: tenant.error });
            return;
        }
        const relay = getOrCreateRelay(tenant.workspaceId);
        res.json({
            ok: true,
            toolName: MCP_WEB_SINGLE_TOOL_NAME,
            tool: buildMcpWebSingleToolSchema(),
            revision: relay.revision,
            activeStreams: relay.activeStreams,
            pendingDriveQueue: relay.pendingDriveQueue,
            pendingCommandsCount: relay.pendingCommands.length,
            knowledgePacksCount: relay.knowledgePacks.length,
            lastSyncedAt: relay.lastSyncedAt || null,
            steering: relay.steering || null,
            bidirectionalContext: relay.bidirectionalContext || null,
            recentCalls: relay.callLog.slice(0, 10),
        });
    });
    app.post('/api/playground/mcp-web/sync', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok) {
            res.status(tenant.status || 401).json({ error: tenant.error });
            return;
        }
        const body = (req.body && typeof req.body === 'object' ? req.body : {});
        const relay = getOrCreateRelay(tenant.workspaceId);
        const incomingRev = typeof body.revision === 'number' && Number.isInteger(body.revision) && body.revision >= 0
            ? body.revision
            : relay.revision;
        const hasPendingServerPatch = relay.pendingCommands.some((c) => c.request.action === 'patch_state');
        const pendingPatchPreserved = hasPendingServerPatch;
        const shouldAcceptSnapshot = !hasPendingServerPatch && (Boolean(body.force) || incomingRev >= relay.revision);
        if (shouldAcceptSnapshot) {
            if (typeof body.revision === 'number' && Number.isInteger(body.revision) && body.revision >= 0) {
                relay.revision = body.revision;
            }
            if (body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)) {
                relay.snapshot = cloneSnapshot(body.snapshot);
            }
            if (Array.isArray(body.patchHistory)) {
                relay.history = sanitizeSyncHistory(body.patchHistory);
            }
        }
        if (Array.isArray(body.knowledgePacks)) {
            relay.knowledgePacks = sanitizeKnowledgePacks(body.knowledgePacks);
        }
        if (body.bidirectionalContext !== undefined) {
            relay.bidirectionalContext = sanitizeBidirectionalContext(body.bidirectionalContext);
        }
        if (typeof body.activeStreams === 'number' && Number.isFinite(body.activeStreams)) {
            relay.activeStreams = Math.max(0, Math.floor(body.activeStreams));
        }
        if (typeof body.pendingDriveQueue === 'number' && Number.isFinite(body.pendingDriveQueue)) {
            relay.pendingDriveQueue = Math.max(0, Math.floor(body.pendingDriveQueue));
        }
        if (body.steering && typeof body.steering === 'object' && !Array.isArray(body.steering)) {
            relay.steering = sanitizeSyncSteering(body.steering);
        }
        relay.lastSyncedAt = new Date().toISOString();
        const drained = relay.pendingCommands.splice(0, relay.pendingCommands.length);
        res.json({
            ok: true,
            revision: relay.revision,
            pendingPatchPreserved,
            lastSyncedAt: relay.lastSyncedAt,
            knowledgePacksCount: relay.knowledgePacks.length,
            commands: drained,
            recentCalls: relay.callLog.slice(0, 10),
        });
    });
    app.post('/api/playground/mcp-web', async (req, res) => {
        const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok) {
            res.status(tenant.status || 401).json({ error: tenant.error });
            return;
        }
        const relay = getOrCreateRelay(tenant.workspaceId);
        const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as McpWebJsonRpcRequest;
        const method = String(payload.method || '').trim();
        const rpcResp = handleMcpWebJsonRpc(payload, {
            revision: relay.revision,
            snapshot: relay.snapshot,
            history: relay.history,
            knowledgePacks: relay.knowledgePacks,
            activeStreams: relay.activeStreams,
            pendingDriveQueue: relay.pendingDriveQueue,
            steering: relay.steering,
            recentEdits: relay.bidirectionalContext?.recentEdits,
        });
        if (method === 'tools/call') {
            const result = rpcResp.result as {
                action?: string;
                isError?: boolean;
                nextSnapshot?: McpWebSnapshotLike;
                nextRevision?: number;
                appliedEntry?: PatchLogEntry;
                normalizedRequest?: McpWebToolCallRequest;
            } | undefined;
            const action = result?.action || 'unknown';
            const ok = Boolean(rpcResp.result && !result?.isError);
            recordRelayCall(relay, method, action, ok);
            if (ok && result?.nextSnapshot && typeof result.nextRevision === 'number') {
                relay.snapshot = result.nextSnapshot;
                relay.revision = result.nextRevision;
                if (result.appliedEntry) {
                    relay.history = [...relay.history, result.appliedEntry].slice(-30);
                }
            }
            else if (ok && result?.normalizedRequest?.action === 'toggle_split') {
                relay.snapshot = {
                    ...relay.snapshot,
                    splitEnabled: Boolean(result.normalizedRequest.enabled),
                };
            }
            // Enqueue validated mutating single-tool actions for the live browser Playground view to apply.
            if (ok && result?.normalizedRequest && result.normalizedRequest.action !== 'read_state') {
                relay.pendingCommands.push({
                    commandId: `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                    request: result.normalizedRequest,
                    createdAt: new Date().toISOString(),
                });
                if (relay.pendingCommands.length > MAX_RELAY_COMMANDS) {
                    relay.pendingCommands.shift();
                }
            }
        }
        else {
            recordRelayCall(relay, method || 'invalid', '-', !rpcResp.error);
        }
        res.json(rpcResp);
    });
}
