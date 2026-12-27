import { stripHtmlComments, } from "../studio-core.js";
import { detectCrossSourceContradictions, } from "../../data/search/index.js";
import { isSafePreviewImageDataUrl, } from "../../security/security-core.js";
import { extractTrackTags, formatProjectSourcePromptHeader, makeThreadUid, mergeToolSources, parseMemoryNotesFromResponse, parseWaitRequestFromResponse, } from "../project-helpers.js";
import { appendRopeItem, computeRopeStats, concatRopes, createRopeStore, exportRopeDelta, fromArrayToRope, hydrateRopeFromSnapshot, sliceRope, } from "../../data/hashrope.js";
import { normalizeToolCalls, upsertToolCallEvent, } from "./routing-tools.js";
import { normalizeThreadAttachmentsList } from "./chat-attachments.js";
import { buildGroundedPromptExport, mergeExternalAndSliceConflicts, parseArtifactsFromResponse, parseTrackTagFields, pickPreservedSourceSignals, } from "./artifacts-memory.js";
export const THREAD_STATUS_ORDER = ['running', 'ready_review', 'waiting', 'idle', 'resolved'];
export const THREAD_STATUS_META = {
    running: { label: 'Running', shortLabel: 'Running', tagClass: 'accent' },
    ready_review: { label: 'Ready for Review', shortLabel: 'Review', tagClass: 'hit' },
    waiting: { label: 'Waiting on You', shortLabel: 'Waiting', tagClass: 'warn' },
    idle: { label: 'Idle', shortLabel: 'Idle', tagClass: '' },
    resolved: { label: 'Resolved', shortLabel: 'Resolved', tagClass: 'hit' },
};
const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
export function isValidJobId(rawId) {
    return VALID_JOB_ID_RE.test(String(rawId || '').trim());
}
export const VALID_WORKERS_DEV_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.workers\.dev$/i;
export const EDGE_RELAY_BAD_CHARS_RE = /[\0\r\n\\]|%(?:2e|2f|5c|00)/i;
export function normalizeEdgeRelayUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s || EDGE_RELAY_BAD_CHARS_RE.test(s))
        return '';
    try {
        const parsed = new URL(s);
        const proto = parsed.protocol.toLowerCase();
        const host = parsed.hostname.toLowerCase();
        if (parsed.username || parsed.password)
            return '';
        const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
        const isAllowedWorkersDev = proto === 'https:' &&
            VALID_WORKERS_DEV_HOST_RE.test(host) &&
            (!parsed.port || parsed.port === '443');
        if (!isAllowedWorkersDev && !isLoopback) {
            return '';
        }
        if (proto !== 'https:' && proto !== 'http:') {
            return '';
        }
        parsed.hash = '';
        parsed.search = '';
        let href = parsed.toString().replace(/\/+$/, '');
        href = href.replace(/\/jobs$/i, '');
        return href;
    }
    catch {
        return '';
    }
}
const BLOCKED_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function sanitizeNestedJsonValue(value, depth = 0, seen = new WeakSet()) {
    if (value === null || value === undefined)
        return value;
    const t = typeof value;
    if (t === 'boolean')
        return value;
    if (t === 'number')
        return Number.isFinite(value) ? value : 0;
    if (t === 'string')
        return String(value).slice(0, 2000);
    if (t !== 'object')
        return undefined;
    const obj = value;
    if (seen.has(obj) || depth >= 6)
        return undefined;
    seen.add(obj);
    if (Array.isArray(obj)) {
        const out = [];
        for (const item of obj.slice(0, 24)) {
            const cleaned = sanitizeNestedJsonValue(item, depth + 1, seen);
            if (cleaned !== undefined)
                out.push(cleaned);
        }
        return out;
    }
    const out = {};
    let count = 0;
    for (const key of Object.keys(obj)) {
        if (count >= 32)
            break;
        if (BLOCKED_JSON_KEYS.has(key))
            continue;
        const safeKey = key.slice(0, 80);
        if (!safeKey || BLOCKED_JSON_KEYS.has(safeKey))
            continue;
        const cleaned = sanitizeNestedJsonValue(obj[key], depth + 1, seen);
        if (cleaned !== undefined) {
            out[safeKey] = cleaned;
            count += 1;
        }
    }
    return out;
}
function sanitizeNestedJsonObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return {};
    const cleaned = sanitizeNestedJsonValue(value, 0, new WeakSet());
    return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {};
}
function sanitizePendingToolAction(pta) {
    if (!pta || typeof pta !== 'object' || (!pta.toolName && !pta.rawToolName && !pta.approvalId)) {
        return null;
    }
    const cat = String(pta.category || '').trim().toLowerCase();
    const safePreview = isSafePreviewImageDataUrl(pta.previewImage || '') ? String(pta.previewImage).trim() : '';
    const browserSessionId = String(pta.browserSessionId || '').trim().slice(0, 120);
    const choiceOptions = Array.isArray(pta.choiceOptions)
        ? pta.choiceOptions
            .filter((o) => o && (o.id || o.label))
            .slice(0, 6)
            .map((o) => ({
            id: String(o.id || o.label || '').trim().slice(0, 80),
            label: String(o.label || o.id || '').trim().slice(0, 120),
            ...(o.description ? { description: String(o.description).trim().slice(0, 240) } : {}),
            ...(o.argsPatch && typeof o.argsPatch === 'object' && !Array.isArray(o.argsPatch)
                ? { argsPatch: sanitizeNestedJsonObject(o.argsPatch) }
                : {}),
            ...(o.isDefault ? { isDefault: true } : {}),
        }))
        : null;
    const rawPr = pta.previewReceipt && typeof pta.previewReceipt === 'object' && !Array.isArray(pta.previewReceipt)
        ? pta.previewReceipt
        : null;
    const previewReceipt = rawPr
        ? {
            receiptVersion: String(rawPr.receiptVersion || 'secureclaw.preview.v1').slice(0, 48),
            toolName: String(rawPr.toolName || pta.toolName || '').slice(0, 64),
            category: String(rawPr.category || cat || 'mcp').slice(0, 40),
            diffSummary: String(rawPr.diffSummary || '').slice(0, 500),
            ...(rawPr.target ? { target: String(rawPr.target).slice(0, 200) } : {}),
            ...(Array.isArray(rawPr.recipients) ? { recipients: rawPr.recipients.slice(0, 10).map((r) => String(r || '').slice(0, 140)) } : {}),
            ...(rawPr.previewArgs && typeof rawPr.previewArgs === 'object'
                ? { previewArgs: sanitizeNestedJsonObject(rawPr.previewArgs) }
                : {}),
            ...(rawPr.argDigestSha256
                ? { argDigestSha256: String(rawPr.argDigestSha256).replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 64) }
                : {}),
            ...(rawPr.commitDigestSha256
                ? { commitDigestSha256: String(rawPr.commitDigestSha256).replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 64) }
                : {}),
            ...(rawPr.externalStateEpoch ? { externalStateEpoch: String(rawPr.externalStateEpoch).slice(0, 128) } : {}),
            ...(typeof rawPr.requiresPasskey === 'boolean' ? { requiresPasskey: rawPr.requiresPasskey } : {}),
            ...(rawPr.verdicts && typeof rawPr.verdicts === 'object'
                ? { verdicts: sanitizeNestedJsonObject(rawPr.verdicts) }
                : {}),
            ...(rawPr.generatedAt ? { generatedAt: String(rawPr.generatedAt).slice(0, 64) } : {}),
        }
        : null;
    return {
        approvalId: String(pta.approvalId || '').slice(0, 80),
        callId: String(pta.callId || '').slice(0, 80),
        ...(cat === 'browser' || cat === 'workspace' || cat === 'mcp' || cat === 'sandbox' || cat === 'credential_injection' || cat === 'browser_http_fallback' || cat === 'mcp_reverse_checkpoint' || cat === 'evpi_clarification' || cat === 'coding_pr' || cat === 'coding_worktree' || cat === 'preference_choice'
            ? { category: cat }
            : {}),
        ...(pta.kind ? { kind: String(pta.kind).slice(0, 48) } : {}),
        ...(pta.localEvpiClarification ? { localEvpiClarification: true } : {}),
        ...(pta.preferenceKind ? { preferenceKind: String(pta.preferenceKind).slice(0, 64) } : {}),
        ...(pta.originalPrompt ? { originalPrompt: String(pta.originalPrompt).slice(0, 2000) } : {}),
        ...(pta.topicScope ? { topicScope: String(pta.topicScope).slice(0, 120) } : {}),
        ...(typeof pta.preferArtifact === 'boolean' ? { preferArtifact: pta.preferArtifact } : {}),
        ...(pta.checkpointKind ? { checkpointKind: String(pta.checkpointKind).slice(0, 48) } : {}),
        ...(pta.origin ? { origin: String(pta.origin).slice(0, 200) } : {}),
        ...(typeof pta.originAttested === 'boolean' ? { originAttested: pta.originAttested } : {}),
        ...(pta.untrustedDataTag ? { untrustedDataTag: String(pta.untrustedDataTag).slice(0, 4000) } : {}),
        ...(pta.requestedSchema && typeof pta.requestedSchema === 'object' && !Array.isArray(pta.requestedSchema)
            ? { requestedSchema: sanitizeNestedJsonObject(pta.requestedSchema) }
            : {}),
        ...(Array.isArray(pta.requestedFields) ? { requestedFields: sanitizeNestedJsonValue(pta.requestedFields) } : {}),
        ...(typeof pta.driftDetected === 'boolean' ? { driftDetected: pta.driftDetected } : {}),
        ...(typeof pta.requiresInput === 'boolean' ? { requiresInput: pta.requiresInput } : {}),
        ...(pta.approvalCategory ? { approvalCategory: String(pta.approvalCategory).slice(0, 40) } : {}),
        ...(pta.title ? { title: String(pta.title).slice(0, 160) } : {}),
        ...(pta.detail ? { detail: String(pta.detail).slice(0, 400) } : {}),
        ...(pta.question ? { question: String(pta.question).slice(0, 240) } : {}),
        ...(pta.choiceQuestion ? { choiceQuestion: String(pta.choiceQuestion).slice(0, 240) } : {}),
        ...(pta.isClientSandbox ? { isClientSandbox: true } : {}),
        ...(pta.language ? { language: String(pta.language).slice(0, 24) } : {}),
        ...(browserSessionId ? { browserSessionId } : {}),
        ...(pta.sessionId ? { sessionId: String(pta.sessionId).slice(0, 120) } : {}),
        ...(pta.url ? { url: String(pta.url).slice(0, 500) } : {}),
        serverId: String(pta.serverId || '').slice(0, 48),
        serverName: String(pta.serverName || pta.serverId || 'MCP Server').slice(0, 80),
        ...(pta.slot ? { slot: String(pta.slot).slice(0, 40) } : {}),
        ...(pta.slotLabel ? { slotLabel: String(pta.slotLabel).slice(0, 64) } : {}),
        toolName: String(pta.toolName || pta.rawToolName || '').slice(0, 64),
        rawToolName: String(pta.rawToolName || pta.toolName || '').slice(0, 64),
        args: sanitizeNestedJsonObject(pta.args),
        ...(pta.inputSchema && typeof pta.inputSchema === 'object' && !Array.isArray(pta.inputSchema)
            ? { inputSchema: sanitizeNestedJsonObject(pta.inputSchema) }
            : {}),
        summary: String(pta.summary || '').slice(0, 320),
        jobId: String(pta.jobId || '').slice(0, 64),
        ...(pta.runId ? { runId: String(pta.runId).slice(0, 80) } : {}),
        runtime: String(pta.runtime || 'express').slice(0, 24),
        ...(pta.mode ? { mode: String(pta.mode).slice(0, 24) } : {}),
        ...(pta.riskLevel ? { riskLevel: String(pta.riskLevel).slice(0, 24) } : {}),
        ...(pta.dlpWarning ? { dlpWarning: String(pta.dlpWarning).slice(0, 400) } : {}),
        ...(Array.isArray(pta.dlpFindings) ? { dlpFindings: sanitizeNestedJsonValue(pta.dlpFindings.slice(0, 12)) } : {}),
        ...(typeof pta.promotionEligible === 'boolean' ? { promotionEligible: pta.promotionEligible } : {}),
        ...(pta.hardBlocked ? { hardBlocked: true } : {}),
        ...(pta.hardBlockCategory ? { hardBlockCategory: String(pta.hardBlockCategory).slice(0, 40) } : {}),
        ...(pta.hardBlockCategoryLabel ? { hardBlockCategoryLabel: String(pta.hardBlockCategoryLabel).slice(0, 80) } : {}),
        ...(pta.hardBlockReason ? { hardBlockReason: String(pta.hardBlockReason).slice(0, 320) } : {}),
        ...(pta.argDigestSha256
            ? { argDigestSha256: String(pta.argDigestSha256).replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 64) }
            : {}),
        ...(pta.commitDigestSha256
            ? { commitDigestSha256: String(pta.commitDigestSha256).replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 64) }
            : {}),
        ...(pta.externalStateEpoch ? { externalStateEpoch: String(pta.externalStateEpoch).slice(0, 128) } : {}),
        ...(Array.isArray(pta.effectClasses)
            ? { effectClasses: pta.effectClasses.map((x) => String(x || '').trim().slice(0, 48)).filter(Boolean).slice(0, 12) }
            : {}),
        ...(pta.capabilityScope && typeof pta.capabilityScope === 'object' && !Array.isArray(pta.capabilityScope)
            ? { capabilityScope: sanitizeNestedJsonObject(pta.capabilityScope) }
            : {}),
        ...(pta.networkPolicy ? { networkPolicy: String(pta.networkPolicy).slice(0, 32) } : {}),
        ...(pta.tainted ? { tainted: true } : {}),
        ...(Array.isArray(pta.taintReasons)
            ? { taintReasons: pta.taintReasons.map((x) => String(x || '').trim().slice(0, 140)).filter(Boolean).slice(0, 8) }
            : {}),
        ...(pta.requiresPasskey ? { requiresPasskey: true } : {}),
        ...(pta.passkeyEnrollmentRequired ? { passkeyEnrollmentRequired: true } : {}),
        ...(pta.requiresEndorsement ? { requiresEndorsement: true } : {}),
        ...(pta.requiresDeclassification ? { requiresDeclassification: true } : {}),
        ...(pta.progentReauth ? { progentReauth: true } : {}),
        ...(pta.progentViolation ? { progentViolation: String(pta.progentViolation).slice(0, 64) } : {}),
        ...(pta.unconditionalBlock ? { unconditionalBlock: true } : {}),
        ...(pta.prohibitedFinancialRail ? { prohibitedFinancialRail: String(pta.prohibitedFinancialRail).slice(0, 64) } : {}),
        ...(pta.prohibitedRailReason ? { prohibitedRailReason: String(pta.prohibitedRailReason).slice(0, 320) } : {}),
        ...(pta.paymentIntent && typeof pta.paymentIntent === 'object' && !Array.isArray(pta.paymentIntent)
            ? { paymentIntent: sanitizeNestedJsonObject(pta.paymentIntent) }
            : {}),
        ...(pta.paymentIntentDigestSha256
            ? { paymentIntentDigestSha256: String(pta.paymentIntentDigestSha256).replace(/[^a-f0-9]/gi, '').toLowerCase().slice(0, 64) }
            : {}),
        ...(Array.isArray(pta.candidateEntries) ? { candidateEntries: sanitizeNestedJsonValue(pta.candidateEntries.slice(0, 12)) } : {}),
        ...(pta.taintSuspendedRule && typeof pta.taintSuspendedRule === 'object'
            ? {
                taintSuspendedRule: {
                    id: String(pta.taintSuspendedRule.id || '').slice(0, 48),
                    label: String(pta.taintSuspendedRule.label || '').slice(0, 140),
                },
            }
            : {}),
        ...(pta.taintSuspendedReason ? { taintSuspendedReason: String(pta.taintSuspendedReason).slice(0, 320) } : {}),
        ...(pta.verdicts && typeof pta.verdicts === 'object' ? { verdicts: sanitizeNestedJsonObject(pta.verdicts) } : {}),
        ...(choiceOptions && choiceOptions.length ? { choiceOptions } : {}),
        ...(previewReceipt ? { previewReceipt } : {}),
        ...(safePreview ? { previewImage: safePreview } : {}),
    };
}
export function ensureThreadSchema(rawThread, opts = {}) {
    const th = rawThread && typeof rawThread === 'object' ? rawThread : {};
    const role = th.role === 'coordinator' ? 'coordinator' : 'worker';
    const rawStatus = THREAD_STATUS_ORDER.includes(th.status) ? th.status : 'idle';
    const normalizeInterrupted = Boolean(opts.normalizeInterrupted);
    const validBgJobId = isValidJobId(th.bgJobId) ? String(th.bgJobId).trim() : '';
    const validBgJobStatus = [
        'running',
        'waiting_approval',
        'paused_browser_takeover',
        'paused_resumable',
        'done',
        'error',
        'cancelled',
    ].includes(th.bgJobStatus)
        ? th.bgJobStatus
        : '';
    const hasRecoverableBgJob = Boolean(validBgJobId && validBgJobStatus === 'running');
    const hasWaitingApprovalBgJob = Boolean(validBgJobId &&
        (validBgJobStatus === 'waiting_approval' ||
            validBgJobStatus === 'paused_browser_takeover' ||
            validBgJobStatus === 'paused_resumable'));
    const status = normalizeInterrupted && !hasRecoverableBgJob && rawStatus === 'running'
        ? 'idle'
        : hasRecoverableBgJob
            ? 'running'
            : hasWaitingApprovalBgJob
                ? 'waiting'
                : rawStatus;
    const keepBg = !normalizeInterrupted || hasRecoverableBgJob || hasWaitingApprovalBgJob;
    const bgJobId = keepBg ? validBgJobId : '';
    const bgJobStatus = keepBg ? validBgJobStatus : '';
    const bgJobEndpoint = bgJobId ? normalizeEdgeRelayUrl(th.bgJobEndpoint) : '';
    let nodes = Array.isArray(th.nodes) ? th.nodes.filter((n) => n && n.id).map((n) => ({ ...n })) : null;
    let activeRootId = typeof th.activeRootId === 'string' ? th.activeRootId : '';
    if (!nodes) {
        nodes = [];
        const legacy = Array.isArray(th.messages) ? th.messages : [];
        let prevId = null;
        for (let i = 0; i < legacy.length; i++) {
            const m = legacy[i];
            if (!m)
                continue;
            const nid = String(m.id || makeThreadUid('n'));
            const node = {
                id: nid,
                parentId: prevId,
                role: m.role === 'user' ? 'user' : 'model',
                text: String(m.text || ''),
                isStreaming: false,
                isError: Boolean(m.isError),
                fallbackPrompt: m.fallbackPrompt || '',
                sources: Array.isArray(m.sources) ? m.sources : undefined,
                toolCalls: Array.isArray(m.toolCalls) ? normalizeToolCalls(m.toolCalls, true) : undefined,
                activeChildId: '',
            };
            if (prevId && nodes.length) {
                nodes[nodes.length - 1].activeChildId = nid;
            }
            else if (i === 0) {
                activeRootId = nid;
            }
            nodes.push(node);
            prevId = nid;
        }
    }
    else {
        for (const n of nodes) {
            const nodeJobId = isValidJobId(n.bgJobId) ? String(n.bgJobId).trim() : '';
            const keepNodeStream = Boolean(hasRecoverableBgJob && nodeJobId && nodeJobId === bgJobId);
            if (normalizeInterrupted && n.isStreaming && !keepNodeStream)
                n.isStreaming = false;
            else
                n.isStreaming = keepNodeStream ? true : Boolean(n.isStreaming);
            if (nodeJobId && (!normalizeInterrupted || keepNodeStream))
                n.bgJobId = nodeJobId;
            else
                delete n.bgJobId;
            if (Array.isArray(n.toolCalls)) {
                n.toolCalls = normalizeToolCalls(n.toolCalls, normalizeInterrupted && !keepNodeStream);
            }
            if (Array.isArray(n.attachments) && n.attachments.length) {
                const cleanAtts = normalizeThreadAttachmentsList(n.attachments);
                if (cleanAtts.length)
                    n.attachments = cleanAtts;
                else
                    delete n.attachments;
            }
        }
        if (!activeRootId) {
            const firstRoot = nodes.find(n => n.parentId === null || !n.parentId);
            activeRootId = firstRoot ? firstRoot.id : '';
        }
    }
    const rawClar = th.clarification && typeof th.clarification === 'object' ? th.clarification : null;
    const pendingToolAction = sanitizePendingToolAction(rawClar?.pendingToolAction);
    const directPendingApproval = sanitizePendingToolAction(th.pendingApproval);
    const rawClarChoiceOptions = Array.isArray(rawClar?.choiceOptions)
        ? rawClar.choiceOptions
            .filter((o) => o && (o.id || o.label))
            .slice(0, 6)
            .map((o) => ({
            id: String(o.id || o.label || '').trim().slice(0, 80),
            label: String(o.label || o.id || '').trim().slice(0, 120),
            ...(o.description ? { description: String(o.description).trim().slice(0, 240) } : {}),
            ...(o.argsPatch && typeof o.argsPatch === 'object' && !Array.isArray(o.argsPatch) ? { argsPatch: o.argsPatch } : {}),
            ...(o.isDefault ? { isDefault: true } : {}),
        }))
        : null;
    const clarKind = rawClar?.kind === 'preference_choice' ||
        rawClar?.kind === 'mcp_write_approval' ||
        rawClar?.kind === 'mcp_reverse_checkpoint' ||
        rawClar?.kind === 'client_tool_request' ||
        rawClar?.kind === 'browser_takeover' ||
        rawClar?.kind === 'paused_resumable'
        ? rawClar.kind
        : 'clarification';
    const clarification = rawClar && (rawClar.question || pendingToolAction || clarKind !== 'clarification')
        ? {
            kind: clarKind,
            ...(rawClar.checkpointKind ? { checkpointKind: String(rawClar.checkpointKind).slice(0, 48) } : {}),
            ...(rawClar.origin ? { origin: String(rawClar.origin).slice(0, 200) } : {}),
            ...(typeof rawClar.originAttested === 'boolean' ? { originAttested: rawClar.originAttested } : {}),
            ...(rawClar.untrustedDataTag ? { untrustedDataTag: String(rawClar.untrustedDataTag).slice(0, 4000) } : {}),
            ...(rawClar.requestedSchema && typeof rawClar.requestedSchema === 'object' && !Array.isArray(rawClar.requestedSchema)
                ? { requestedSchema: rawClar.requestedSchema }
                : {}),
            ...(Array.isArray(rawClar.requestedFields) ? { requestedFields: rawClar.requestedFields } : {}),
            ...(typeof rawClar.driftDetected === 'boolean' ? { driftDetected: rawClar.driftDetected } : {}),
            ...(typeof rawClar.requiresInput === 'boolean' ? { requiresInput: rawClar.requiresInput } : {}),
            ...(rawClar.approvalCategory ? { approvalCategory: String(rawClar.approvalCategory).slice(0, 40) } : {}),
            ...(rawClar.category ? { category: String(rawClar.category).slice(0, 48) } : {}),
            ...(rawClar.localEvpiClarification ? { localEvpiClarification: true } : {}),
            ...(rawClar.preferenceKind ? { preferenceKind: String(rawClar.preferenceKind).slice(0, 64) } : {}),
            ...(rawClar.originalPrompt ? { originalPrompt: String(rawClar.originalPrompt).slice(0, 2000) } : {}),
            ...(rawClar.topicScope ? { topicScope: String(rawClar.topicScope).slice(0, 120) } : {}),
            ...(typeof rawClar.preferArtifact === 'boolean' ? { preferArtifact: rawClar.preferArtifact } : {}),
            ...(rawClar.jobId ? { jobId: String(rawClar.jobId).slice(0, 64) } : {}),
            ...(rawClar.sessionId ? { sessionId: String(rawClar.sessionId).slice(0, 120) } : {}),
            ...(rawClar.runId ? { runId: String(rawClar.runId).slice(0, 80) } : {}),
            ...(rawClar.url ? { url: String(rawClar.url).slice(0, 500) } : {}),
            question: String(rawClar.question || pendingToolAction?.question || '').slice(0, 240),
            options: Array.isArray(rawClar.options)
                ? rawClar.options.map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean).slice(0, 6)
                : [],
            ...(rawClarChoiceOptions && rawClarChoiceOptions.length ? { choiceOptions: rawClarChoiceOptions } : {}),
            detail: String(rawClar.detail || pendingToolAction?.detail || '').slice(0, 400),
            modelNodeId: String(rawClar.modelNodeId || ''),
            resolvedAnswer: String(rawClar.resolvedAnswer || '').slice(0, 600),
            ...(pendingToolAction ? { pendingToolAction } : {}),
        }
        : null;
    const pendingApproval = directPendingApproval || (pendingToolAction ? { ...pendingToolAction } : null);
    const rawRopeRoot = typeof th.ropeRootHash === 'string' ? String(th.ropeRootHash).trim().slice(0, 128) : '';
    const rawRopeParentRoot = typeof th.ropeParentRootHash === 'string' ? String(th.ropeParentRootHash).trim().slice(0, 128) : '';
    const rawRopeNodes = th.ropeNodes && typeof th.ropeNodes === 'object' && !Array.isArray(th.ropeNodes) ? th.ropeNodes : null;
    const rawHashropeStats = th.hashropeStats && typeof th.hashropeStats === 'object' && !Array.isArray(th.hashropeStats) ? { ...th.hashropeStats } : null;
    if (!nodes.length && rawRopeRoot && rawRopeNodes) {
        const hydrated = hydrateRopeFromSnapshot({
            rootHash: rawRopeRoot,
            ropeNodes: rawRopeNodes,
        });
        if (hydrated.items.length > 0) {
            let prevId = null;
            for (let i = 0; i < hydrated.items.length; i++) {
                const item = hydrated.items[i] || {};
                const itemRole = item.role === 'user' ? 'user' : 'model';
                const nid = makeThreadUid(itemRole === 'user' ? 'u' : 'm');
                const node = {
                    id: nid,
                    parentId: prevId,
                    role: itemRole,
                    text: String(item.text || ''),
                    isStreaming: false,
                    isError: Boolean(item.isError),
                    fallbackPrompt: item.fallbackPrompt || '',
                    sources: Array.isArray(item.sources) ? item.sources : undefined,
                    toolCalls: Array.isArray(item.toolCalls) ? normalizeToolCalls(item.toolCalls, true) : undefined,
                    activeChildId: '',
                };
                if (prevId && nodes.length) {
                    nodes[nodes.length - 1].activeChildId = nid;
                }
                else if (i === 0) {
                    activeRootId = nid;
                }
                nodes.push(node);
                prevId = nid;
            }
        }
    }
    return {
        id: String(th.id || makeThreadUid('thread')),
        title: String(th.title || (role === 'coordinator' ? 'Project Coordinator' : 'Study Worker')),
        role,
        status,
        parentId: String(th.parentId || ''),
        batchId: String(th.batchId || ''),
        batchGoal: String(th.batchGoal || ''),
        pendingAutoSynth: Boolean(th.pendingAutoSynth),
        bgJobId,
        bgJobEndpoint,
        bgJobStatus,
        clarification,
        ...(pendingApproval ? { pendingApproval } : {}),
        topicScope: String(th.topicScope || ''),
        pinned: Boolean(th.pinned),
        ...(th.temporary ? { temporary: true } : {}),
        unread: Boolean(th.unread),
        ...(th.targetRole ? { targetRole: String(th.targetRole).trim().toLowerCase().slice(0, 32) } : {}),
        ...(th.routineId ? { routineId: String(th.routineId).trim().slice(0, 64) } : {}),
        ...(th.latestRunId ? { latestRunId: String(th.latestRunId).trim().slice(0, 80) } : {}),
        ...(Number.isFinite(Number(th.runCount)) && Number(th.runCount) > 0 ? { runCount: Math.max(0, Number(th.runCount)) } : {}),
        updatedAt: String(th.updatedAt || ''),
        ...(th.org && typeof th.org === 'object'
            ? {
                org: {
                    subject: String(th.org.subject || '').trim().slice(0, 48),
                    folder: String(th.org.folder || '').trim().slice(0, 64),
                    tags: Array.isArray(th.org.tags)
                        ? th.org.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean).slice(0, 8)
                        : [],
                    archived: Boolean(th.org.archived),
                    pinned: Boolean(th.org.pinned ?? th.pinned),
                    notes: String(th.org.notes || '').trim().slice(0, 240),
                },
            }
            : {}),
        nodes,
        activeRootId,
        ...(typeof th.compactionSummary === 'string' && th.compactionSummary.trim()
            ? { compactionSummary: String(th.compactionSummary).trim().slice(0, 8000) }
            : {}),
        ...(Array.isArray(th.checkpoints) && th.checkpoints.length
            ? {
                checkpoints: th.checkpoints
                    .filter((c) => c && typeof c === 'object' && c.checkpointId)
                    .slice(-30)
                    .map((c) => ({
                    checkpointId: String(c.checkpointId || '').trim().slice(0, 80),
                    ...(c.sessionId ? { sessionId: String(c.sessionId).slice(0, 64) } : {}),
                    ...(c.threadId ? { threadId: String(c.threadId).slice(0, 80) } : {}),
                    turnIndex: Math.max(0, Math.floor(Number(c.turnIndex) || 0)),
                    nodeCount: Math.max(0, Math.floor(Number(c.nodeCount) || 0)),
                    lastNodeId: String(c.lastNodeId || '').slice(0, 80),
                    label: String(c.label || `Turn ${c.turnIndex || 0}`).replace(/\s+/g, ' ').trim().slice(0, 120),
                    ...(c.gitCommit ? { gitCommit: String(c.gitCommit).slice(0, 64) } : {}),
                    ...(c.gitBranch ? { gitBranch: String(c.gitBranch).slice(0, 80) } : {}),
                    ...(typeof c.worktreeDirty === 'boolean' ? { worktreeDirty: c.worktreeDirty } : {}),
                    createdAt: String(c.createdAt || ''),
                })),
            }
            : {}),
        ...(rawRopeRoot ? { ropeRootHash: rawRopeRoot } : {}),
        ...(rawRopeParentRoot ? { ropeParentRootHash: rawRopeParentRoot } : {}),
        ...(rawRopeNodes ? { ropeNodes: rawRopeNodes } : {}),
        ...(rawHashropeStats ? { hashropeStats: rawHashropeStats } : {}),
        sideMessages: Array.isArray(th.sideMessages)
            ? th.sideMessages
                .filter((sm) => sm && typeof sm === 'object')
                .slice(-60)
                .map((sm) => ({
                id: String(sm.id || makeThreadUid('sm')).slice(0, 80),
                role: sm.role === 'user' || sm.role === 'model' ? sm.role : 'model',
                text: String(sm.text || '').slice(0, 4000),
                ...(sm.createdAt ? { createdAt: String(sm.createdAt).slice(0, 64) } : {}),
                ...(sm.modelUsed ? { modelUsed: String(sm.modelUsed).slice(0, 80) } : {}),
                ...(sm.fallbackFrom ? { fallbackFrom: String(sm.fallbackFrom).slice(0, 80) } : {}),
                ...(sm.effectiveThinkingLevel ? { effectiveThinkingLevel: String(sm.effectiveThinkingLevel).slice(0, 24) } : {}),
                ...(sm.isError ? { isError: true } : {}),
                isStreaming: normalizeInterrupted ? false : Boolean(sm.isStreaming),
                ...(Array.isArray(sm.sources) ? { sources: sm.sources.slice(0, 24) } : {}),
                ...(Array.isArray(sm.toolCalls) ? { toolCalls: normalizeToolCalls(sm.toolCalls, normalizeInterrupted) } : {}),
            }))
            : [],
    };
}
export function ensureCoordinatorThread(rawThreads, todayStr = '', opts = {}) {
    const normalized = (Array.isArray(rawThreads) ? rawThreads : []).map(t => ensureThreadSchema(t, opts));
    let coord = normalized.find(t => t.role === 'coordinator');
    if (!coord) {
        coord = ensureThreadSchema({
            id: 'thread-coordinator',
            title: 'Project Coordinator',
            role: 'coordinator',
            status: 'idle',
            updatedAt: todayStr,
            nodes: [],
        });
        normalized.unshift(coord);
    }
    return normalized;
}
export function getActiveThreadNodes(rawThread) {
    const thread = ensureThreadSchema(rawThread);
    if (!thread.nodes.length)
        return [];
    const byId = new Map();
    const childrenByParent = new Map();
    for (const n of thread.nodes) {
        byId.set(n.id, n);
        const pid = n.parentId || '__root__';
        if (!childrenByParent.has(pid))
            childrenByParent.set(pid, []);
        childrenByParent.get(pid).push(n);
    }
    const roots = childrenByParent.get('__root__') || [];
    let cur = roots.length
        ? byId.get(thread.activeRootId) || roots[roots.length - 1]
        : byId.get(thread.activeRootId) || thread.nodes[0];
    if (roots.length && cur && cur.parentId) {
        const walkGuard = new Set();
        while (cur && cur.parentId && !walkGuard.has(cur.id)) {
            walkGuard.add(cur.id);
            const parent = byId.get(cur.parentId);
            if (!parent)
                break;
            cur = parent;
        }
        if (!cur || cur.parentId) {
            cur = roots[roots.length - 1];
        }
    }
    const path = [];
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
        guard.add(cur.id);
        const pid = cur.parentId || '__root__';
        const siblings = childrenByParent.get(pid) || [cur];
        const branchIndex = Math.max(0, siblings.findIndex(s => s.id === cur.id));
        path.push({
            ...cur,
            branchIndex,
            branchCount: siblings.length,
        });
        const kids = childrenByParent.get(cur.id) || [];
        if (!kids.length)
            break;
        const next = (cur.activeChildId && byId.get(cur.activeChildId)) || kids[kids.length - 1];
        cur = kids.some(k => k.id === next.id) ? next : kids[kids.length - 1];
    }
    return path;
}
function stripOversizedLeafPayloads(deltaNodes = {}, maxPayloadBytes = 16_384) {
    const out = {};
    const entries = Array.isArray(deltaNodes)
        ? deltaNodes.map(n => [String(n?.hash || ''), n])
        : Object.entries(deltaNodes || {});
    for (const [h, node] of entries) {
        if (!node || typeof node !== 'object')
            continue;
        const key = String(node.hash || h || '').trim();
        if (!key)
            continue;
        if (node.kind === 'leaf' && Number(node.byteLength || 0) > maxPayloadBytes) {
            const { item: _dropItem, payload: _drop, ...compact } = node;
            out[key] = compact;
        }
        else {
            out[key] = node;
        }
    }
    return out;
}
function buildThreadRopeEnvelope(thread, activePath, { store = null, rootHash = '', parentRootHash = '', parentStore = null } = {}) {
    const activeStore = store || createRopeStore(thread?.ropeNodes || null);
    const path = Array.isArray(activePath) ? activePath : getActiveThreadNodes(thread);
    const effRoot = rootHash || fromArrayToRope(activeStore, path);
    if (!effRoot) {
        return {
            ropeRootHash: '',
            ropeParentRootHash: parentRootHash || thread?.ropeParentRootHash || '',
            ropeNodes: {},
            hashropeStats: computeRopeStats(activeStore, '', { mode: 'empty' }),
        };
    }
    const exported = exportRopeDelta(activeStore, effRoot, { includeLeafPayloads: true });
    const effParentRoot = parentRootHash || thread?.ropeParentRootHash || '';
    const stats = computeRopeStats(activeStore, effRoot, {
        parentRootHash: effParentRoot,
        parentStore: parentStore || activeStore,
        mode: 'dual_write',
    });
    return {
        ropeRootHash: exported.rootHash,
        ropeParentRootHash: effParentRoot,
        ropeNodes: stripOversizedLeafPayloads(exported.nodes),
        hashropeStats: stats,
    };
}
export function getThreadHashropeStats(rawThread, allThreads = []) {
    const thread = ensureThreadSchema(rawThread || {});
    const path = getActiveThreadNodes(thread);
    const list = Array.isArray(allThreads) ? allThreads : [];
    const parentThread = thread.parentId ? list.find(t => t && t.id === thread.parentId) : null;
    if (!path.length && !thread.ropeRootHash) {
        return {
            prefixHash: '00000000',
            subtreeHash: '0000000000000000',
            totalTurns: 0,
            byteLength: 0,
            tokenEst: 0,
            height: 0,
            uniqueNodes: 0,
            uniqueLeaves: 0,
            totalLogicalNodes: 0,
            sharedNodes: 0,
            sharedPrefixTurns: 0,
            dedupedBytes: 0,
            parentPrefixHash: '',
            mode: 'empty',
        };
    }
    const hasDualWrite = Boolean(thread.ropeRootHash && thread.ropeNodes && Object.keys(thread.ropeNodes).length > 0);
    const store = createRopeStore(thread.ropeNodes || null);
    let rootHash = hasDualWrite ? thread.ropeRootHash : '';
    if (!rootHash || !store.get(rootHash)) {
        rootHash = fromArrayToRope(store, path);
    }
    let parentStore = null;
    let parentRootHash = thread.ropeParentRootHash || '';
    if (parentThread) {
        const parentEnsured = ensureThreadSchema(parentThread);
        const parentPath = getActiveThreadNodes(parentEnsured);
        if (parentPath.length > 0 || parentEnsured.ropeRootHash) {
            parentStore = createRopeStore(parentEnsured.ropeNodes || null);
            if (parentEnsured.ropeRootHash && parentStore.get(parentEnsured.ropeRootHash)) {
                parentRootHash = parentEnsured.ropeRootHash;
            }
            else {
                parentRootHash = fromArrayToRope(parentStore, parentPath);
            }
        }
    }
    return computeRopeStats(store, rootHash, {
        parentRootHash,
        parentStore: parentStore || store,
        mode: hasDualWrite ? 'dual_write' : 'json_fallback',
    });
}
export function appendTurnPairToThread(rawThread, { userText, modelText = '', sources = [], toolCalls = [], attachments = [], isStreaming = true, isError = false, fallbackPrompt = '', }) {
    const thread = ensureThreadSchema(rawThread);
    const path = getActiveThreadNodes(thread);
    const last = path.length ? path[path.length - 1] : null;
    const parentId = last ? last.id : null;
    const cleanAttachments = normalizeThreadAttachmentsList(attachments);
    const userNode = {
        id: makeThreadUid('u'),
        parentId,
        role: 'user',
        text: String(userText || ''),
        ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
        isStreaming: false,
        isError: false,
        activeChildId: '',
    };
    const modelNode = {
        id: makeThreadUid('m'),
        parentId: userNode.id,
        role: 'model',
        text: String(modelText || ''),
        isStreaming: Boolean(isStreaming),
        isError: Boolean(isError),
        fallbackPrompt: String(fallbackPrompt || ''),
        sources: Array.isArray(sources) ? sources : undefined,
        toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
        activeChildId: '',
    };
    userNode.activeChildId = modelNode.id;
    if (last) {
        const parentNode = thread.nodes.find((n) => n.id === last.id);
        if (parentNode)
            parentNode.activeChildId = userNode.id;
    }
    else {
        thread.activeRootId = userNode.id;
    }
    thread.nodes.push(userNode, modelNode);
    const store = createRopeStore(thread.ropeNodes || null);
    let nextRoot = thread.ropeRootHash && store.get(thread.ropeRootHash) ? thread.ropeRootHash : fromArrayToRope(store, path);
    nextRoot = appendRopeItem(store, nextRoot, userNode);
    nextRoot = appendRopeItem(store, nextRoot, modelNode);
    const env = buildThreadRopeEnvelope(thread, [...path, userNode, modelNode], { store, rootHash: nextRoot });
    thread.ropeRootHash = env.ropeRootHash;
    if (env.ropeParentRootHash)
        thread.ropeParentRootHash = env.ropeParentRootHash;
    thread.ropeNodes = env.ropeNodes;
    thread.hashropeStats = env.hashropeStats;
    return { thread, userNode, modelNode };
}
export function branchFromUserNode(rawThread, targetUserNodeId, newUserText, { sources = [], toolCalls = [], modelText = '', isStreaming = true } = {}) {
    const thread = ensureThreadSchema(rawThread);
    const target = thread.nodes.find((n) => n.id === targetUserNodeId && n.role === 'user');
    if (!target) {
        return appendTurnPairToThread(thread, { userText: newUserText, modelText, sources, toolCalls, isStreaming });
    }
    const prevPath = getActiveThreadNodes(thread);
    const targetPathIdx = prevPath.findIndex(n => n.id === target.id);
    const userNode = {
        id: makeThreadUid('u'),
        parentId: target.parentId || null,
        role: 'user',
        text: String(newUserText || ''),
        isStreaming: false,
        isError: false,
        activeChildId: '',
    };
    const modelNode = {
        id: makeThreadUid('m'),
        parentId: userNode.id,
        role: 'model',
        text: String(modelText || ''),
        isStreaming: Boolean(isStreaming),
        isError: false,
        sources: Array.isArray(sources) ? sources : undefined,
        toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
        activeChildId: '',
    };
    userNode.activeChildId = modelNode.id;
    if (!target.parentId) {
        thread.activeRootId = userNode.id;
    }
    else {
        const parentNode = thread.nodes.find((n) => n.id === target.parentId);
        if (parentNode)
            parentNode.activeChildId = userNode.id;
    }
    thread.nodes.push(userNode, modelNode);
    const store = createRopeStore(thread.ropeNodes || null);
    const baseRoot = thread.ropeRootHash && store.get(thread.ropeRootHash) ? thread.ropeRootHash : fromArrayToRope(store, prevPath);
    let prefixRoot = '';
    if (targetPathIdx > 0) {
        prefixRoot = sliceRope(store, baseRoot, 0, targetPathIdx);
    }
    else if (targetPathIdx < 0) {
        prefixRoot = fromArrayToRope(store, getActiveThreadNodes(thread).slice(0, -2));
    }
    let nextRoot = appendRopeItem(store, prefixRoot, userNode);
    nextRoot = appendRopeItem(store, nextRoot, modelNode);
    const env = buildThreadRopeEnvelope(thread, getActiveThreadNodes(thread), { store, rootHash: nextRoot });
    thread.ropeRootHash = env.ropeRootHash;
    if (env.ropeParentRootHash)
        thread.ropeParentRootHash = env.ropeParentRootHash;
    thread.ropeNodes = env.ropeNodes;
    thread.hashropeStats = env.hashropeStats;
    return { thread, userNode, modelNode };
}
export function retryFromModelNode(rawThread, targetModelNodeId, { sources = [], toolCalls = [], modelText = '', isStreaming = true } = {}) {
    const thread = ensureThreadSchema(rawThread);
    const targetModel = thread.nodes.find((n) => n.id === targetModelNodeId && n.role === 'model');
    if (!targetModel || !targetModel.parentId)
        return null;
    const parentUser = thread.nodes.find((n) => n.id === targetModel.parentId);
    if (!parentUser)
        return null;
    const prevPath = getActiveThreadNodes(thread);
    const parentIdx = prevPath.findIndex(n => n.id === parentUser.id);
    const modelNode = {
        id: makeThreadUid('m'),
        parentId: parentUser.id,
        role: 'model',
        text: String(modelText || ''),
        isStreaming: Boolean(isStreaming),
        isError: false,
        sources: Array.isArray(sources) ? sources : targetModel.sources,
        toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
        activeChildId: '',
    };
    parentUser.activeChildId = modelNode.id;
    thread.nodes.push(modelNode);
    const store = createRopeStore(thread.ropeNodes || null);
    const baseRoot = thread.ropeRootHash && store.get(thread.ropeRootHash) ? thread.ropeRootHash : fromArrayToRope(store, prevPath);
    const prefixRoot = parentIdx >= 0 ? sliceRope(store, baseRoot, 0, parentIdx + 1) : fromArrayToRope(store, getActiveThreadNodes(thread).slice(0, -1));
    const nextRoot = appendRopeItem(store, prefixRoot, modelNode);
    const env = buildThreadRopeEnvelope(thread, getActiveThreadNodes(thread), { store, rootHash: nextRoot });
    thread.ropeRootHash = env.ropeRootHash;
    if (env.ropeParentRootHash)
        thread.ropeParentRootHash = env.ropeParentRootHash;
    thread.ropeNodes = env.ropeNodes;
    thread.hashropeStats = env.hashropeStats;
    return { thread, userNode: parentUser, modelNode };
}
export function switchNodeBranch(rawThread, nodeId, delta) {
    const thread = ensureThreadSchema(rawThread);
    const target = thread.nodes.find((n) => n.id === nodeId);
    if (!target)
        return thread;
    const siblings = thread.nodes.filter((n) => (n.parentId || null) === (target.parentId || null));
    if (siblings.length <= 1)
        return thread;
    const curIdx = siblings.findIndex((s) => s.id === target.id);
    const nextIdx = Math.max(0, Math.min(siblings.length - 1, curIdx + Number(delta || 0)));
    const chosen = siblings[nextIdx];
    if (!chosen)
        return thread;
    const prevPath = getActiveThreadNodes(thread);
    const store = createRopeStore(thread.ropeNodes || null);
    const prevRoot = thread.ropeRootHash && store.get(thread.ropeRootHash) ? thread.ropeRootHash : fromArrayToRope(store, prevPath);
    if (!target.parentId) {
        thread.activeRootId = chosen.id;
    }
    else {
        const parent = thread.nodes.find((n) => n.id === target.parentId);
        if (parent)
            parent.activeChildId = chosen.id;
    }
    const nextPath = getActiveThreadNodes(thread);
    const branchIdx = nextPath.findIndex(n => n.id === chosen.id);
    let nextRoot = '';
    if (branchIdx > 0 && prevRoot) {
        const prefixRoot = sliceRope(store, prevRoot, 0, branchIdx);
        const suffixRoot = fromArrayToRope(store, nextPath.slice(branchIdx));
        nextRoot = concatRopes(store, prefixRoot, suffixRoot);
    }
    else {
        nextRoot = fromArrayToRope(store, nextPath);
    }
    const env = buildThreadRopeEnvelope(thread, nextPath, { store, rootHash: nextRoot });
    thread.ropeRootHash = env.ropeRootHash;
    if (env.ropeParentRootHash)
        thread.ropeParentRootHash = env.ropeParentRootHash;
    thread.ropeNodes = env.ropeNodes;
    thread.hashropeStats = env.hashropeStats;
    return thread;
}
export function forkThreadFromNode(rawThread, upToNodeId = '', newTitle = '', todayStr = '') {
    const source = ensureThreadSchema(rawThread);
    const activePath = getActiveThreadNodes(source);
    const stopIdx = upToNodeId ? activePath.findIndex(n => n.id === upToNodeId) : activePath.length - 1;
    const slice = stopIdx >= 0 ? activePath.slice(0, stopIdx + 1) : activePath;
    const sharedStore = createRopeStore(source.ropeNodes || null);
    const sourceRootHash = source.ropeRootHash && sharedStore.get(source.ropeRootHash) ? source.ropeRootHash : fromArrayToRope(sharedStore, activePath);
    const forkedRootHash = sourceRootHash && slice.length > 0 ? sliceRope(sharedStore, sourceRootHash, 0, slice.length) : '';
    const newNodes = [];
    let prevId = null;
    for (const n of slice) {
        const clonedId = makeThreadUid(n.role === 'user' ? 'u' : 'm');
        const cloned = {
            id: clonedId,
            parentId: prevId,
            role: n.role,
            text: n.text,
            isStreaming: false,
            isError: Boolean(n.isError),
            fallbackPrompt: n.fallbackPrompt || '',
            sources: n.sources ? n.sources.map((s) => ({ ...s })) : undefined,
            toolCalls: n.toolCalls ? normalizeToolCalls(n.toolCalls, true) : undefined,
            activeChildId: '',
        };
        if (prevId && newNodes.length) {
            newNodes[newNodes.length - 1].activeChildId = clonedId;
        }
        newNodes.push(cloned);
        prevId = clonedId;
    }
    const exportedFork = forkedRootHash
        ? exportRopeDelta(sharedStore, forkedRootHash, { includeLeafPayloads: true })
        : { rootHash: '', nodes: {} };
    const forkStats = computeRopeStats(sharedStore, forkedRootHash, {
        parentRootHash: sourceRootHash,
        parentStore: sharedStore,
        mode: forkedRootHash ? 'dual_write' : 'empty',
    });
    return ensureThreadSchema({
        id: makeThreadUid('fork'),
        title: String(newTitle || `Fork: ${source.title}`).slice(0, 56),
        role: 'worker',
        status: 'idle',
        parentId: source.id,
        topicScope: source.topicScope || '',
        pinned: false,
        unread: false,
        updatedAt: todayStr || source.updatedAt,
        activeRootId: newNodes[0]?.id || '',
        nodes: newNodes,
        ...(exportedFork.rootHash ? { ropeRootHash: exportedFork.rootHash } : {}),
        ...(sourceRootHash ? { ropeParentRootHash: sourceRootHash } : {}),
        ...(Object.keys(exportedFork.nodes).length ? { ropeNodes: stripOversizedLeafPayloads(exportedFork.nodes) } : {}),
        hashropeStats: forkStats,
        sideMessages: [],
    });
}
export function organizeThreadOverview(threads, runtimeRunningIds = new Set()) {
    const list = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
    const coordinator = list.find(t => t.role === 'coordinator') || null;
    const workers = list.filter(t => t.role !== 'coordinator');
    const buckets = new Map();
    for (const st of THREAD_STATUS_ORDER)
        buckets.set(st, []);
    for (const w of workers) {
        const isBgRunning = Boolean(w.bgJobId && w.bgJobStatus === 'running');
        const effStatus = runtimeRunningIds.has(w.id) || isBgRunning ? 'running' : w.status;
        if (buckets.has(effStatus))
            buckets.get(effStatus).push({ ...w, effectiveStatus: effStatus });
        else
            buckets.get('idle').push({ ...w, effectiveStatus: 'idle' });
    }
    for (const arr of buckets.values()) {
        arr.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
    }
    const groups = THREAD_STATUS_ORDER.map(st => ({
        status: st,
        ...THREAD_STATUS_META[st],
        threads: buckets.get(st) || [],
    })).filter(g => g.threads.length > 0);
    return {
        coordinator,
        groups,
        workerCount: workers.length,
        pinnedWorkers: workers.filter(w => w.pinned),
    };
}
export function parseSlashCommand(inputText) {
    const trimmed = String(inputText || '').trim();
    if (!trimmed.startsWith('/')) {
        return { cmd: 'chat', arg: trimmed };
    }
    const m = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
    if (!m)
        return { cmd: 'chat', arg: trimmed };
    const cmd = m[1].toLowerCase();
    const arg = (m[2] || '').trim();
    if (cmd === 'btw' ||
        cmd === 'fork' ||
        cmd === 'dispatch' ||
        cmd === 'resolve' ||
        cmd === 'steer' ||
        cmd === 'web' ||
        cmd === 'code' ||
        cmd === 'diff' ||
        cmd === 'test' ||
        cmd === 'plan' ||
        cmd === 'compact' ||
        cmd === 'context' ||
        cmd === 'rewind' ||
        cmd === 'clear' ||
        cmd === 'undo' ||
        cmd === 'rules' ||
        cmd === 'lsp' ||
        cmd === 'goal' ||
        cmd === 'loop' ||
        cmd === 'code-review' ||
        cmd === 'security-review' ||
        cmd === 'ship' ||
        cmd === 'hooks' ||
        cmd === 'skills' ||
        cmd === 'skill-doctor' ||
        cmd === 'plugin' ||
        cmd === 'team' ||
        cmd === 'permissions' ||
        cmd === 'sandbox' ||
        cmd === 'mode' ||
        cmd === 'teleport' ||
        cmd === 'resume' ||
        cmd === 'tasks' ||
        cmd === 'cli' ||
        cmd === 'ide') {
        return { cmd, arg };
    }
    if (cmd === 'bg' || cmd === 'jobs') {
        return { cmd: 'tasks', arg };
    }
    if (cmd === 'review' || cmd === 'stack') {
        return { cmd: 'code-review', arg: cmd === 'stack' && !arg.includes('--stack') ? `--stack ${arg}`.trim() : arg };
    }
    if (cmd === 'security' || cmd === 'sec') {
        return { cmd: 'security-review', arg };
    }
    if (cmd === 'plugins') {
        return { cmd: 'plugin', arg };
    }
    if (cmd === 'handoff') {
        return { cmd: 'teleport', arg };
    }
    if (cmd === 'hook') {
        return { cmd: 'hooks', arg };
    }
    if (cmd === 'synthesize' || cmd === 'synth') {
        return { cmd: 'synthesize', arg };
    }
    return { cmd: 'chat', arg: trimmed };
}
export function buildWorkerSteerDirective({ workerThread, directiveText, } = {}) {
    const cleanDir = String(directiveText || '').trim();
    if (!cleanDir)
        return '';
    const w = workerThread && typeof workerThread === 'object' ? workerThread : {};
    if (w.status === 'waiting' && w.clarification?.question) {
        return `Clarification answer for "${w.clarification.question}":\n${cleanDir}\n\nProceed cleanly with the task using this preference and cite loaded sources ([S1], [S2], ...).`;
    }
    return `Steering refinement for "${w.title || 'Worker'}":\n${cleanDir}\n\nUpdate and sharpen your response directly from this guidance while preserving [S1]/[S2] citations.`;
}
export function parseMultiTaskInput(rawText) {
    const txt = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!txt)
        return [];
    let segments = [];
    if (txt.includes('||')) {
        segments = txt.split('||');
    }
    else {
        const lines = txt.split('\n').map(l => l.trim()).filter(Boolean);
        segments = lines.length >= 2 ? lines : [txt];
    }
    return segments
        .map(seg => seg.replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, '').trim())
        .filter(Boolean)
        .slice(0, 8)
        .map((prompt, idx) => {
        const colonIdx = prompt.indexOf(':');
        const hasShortLabel = colonIdx > 2 && colonIdx <= 36;
        const title = hasShortLabel
            ? prompt.slice(0, colonIdx).trim()
            : prompt.slice(0, 42).trim() + (prompt.length > 42 ? '…' : '');
        return {
            title: title || `Worker ${idx + 1}`,
            prompt,
            topicScope: '',
            preferArtifact: /table|sheet|matrix|cheat|quiz|drill|html|summary/i.test(prompt),
        };
    });
}
export function summarizeBatchProgress(threads, runtimeRunningIds = new Set(), batchId = '') {
    const list = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
    const workers = list.filter(t => {
        if (t.role === 'coordinator')
            return false;
        if (batchId)
            return t.batchId === batchId;
        return true;
    });
    let running = 0;
    let readyReview = 0;
    let waiting = 0;
    let idle = 0;
    let resolved = 0;
    for (const w of workers) {
        const isBgRunning = Boolean(w.bgJobId && w.bgJobStatus === 'running');
        const eff = runtimeRunningIds.has(w.id) || isBgRunning ? 'running' : w.status;
        if (eff === 'running')
            running += 1;
        else if (eff === 'ready_review')
            readyReview += 1;
        else if (eff === 'waiting')
            waiting += 1;
        else if (eff === 'resolved')
            resolved += 1;
        else
            idle += 1;
    }
    const total = workers.length;
    const settled = readyReview + waiting + resolved;
    const allSettled = total > 0 && running === 0 && (readyReview + waiting > 0 || settled === total);
    return {
        total,
        running,
        readyReview,
        waiting,
        idle,
        resolved,
        settled,
        allSettled,
        workers,
    };
}
export function buildSynthesisContext({ threads = [], batchId = '', goal = '', workerIds = [], focus = '', journey = null, semanticClusters = [], masteryDocs = [], retrievalSources = [], externalConflicts = [], retrievalQuery = '', projectMemory = '', instructions = '', maxChars = 36000, maxEvidenceSources = 8, } = {}) {
    const normalized = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
    const allWorkers = normalized.filter(t => t.role !== 'coordinator');
    const explicitSet = new Set(Array.isArray(workerIds) ? workerIds.filter(Boolean) : []);
    let selected = [];
    if (explicitSet.size) {
        selected = allWorkers.filter(w => explicitSet.has(w.id));
    }
    else if (batchId) {
        selected = allWorkers.filter(w => w.batchId === batchId);
    }
    else {
        selected = allWorkers.filter(w => {
            if (w.status === 'resolved')
                return false;
            const nodes = getActiveThreadNodes(w);
            return nodes.some(n => n.role === 'model' && !n.isStreaming && String(n.text || '').trim());
        });
        if (!selected.length) {
            selected = allWorkers.filter(w => getActiveThreadNodes(w).some(n => n.role === 'model' && String(n.text || '').trim()));
        }
    }
    selected = selected.slice(0, 6);
    const perWorkerCap = Math.max(1800, Math.floor((maxChars - 6000) / Math.max(1, selected.length)));
    const workersIncluded = [];
    const allMemoryNotes = [];
    const allTrackTags = [];
    const allArtifactRefs = [];
    const collectedWorkerSources = [];
    const seenMem = new Set();
    const seenTrack = new Set();
    const matchedTopicScopes = new Set();
    for (const w of selected) {
        if (w.topicScope)
            matchedTopicScopes.add(w.topicScope);
        const activeNodes = getActiveThreadNodes(w);
        const userTurns = activeNodes.filter(n => n.role === 'user').map(n => String(n.text || '').trim()).filter(Boolean);
        const modelTurns = activeNodes.filter(n => n.role === 'model' && !n.isStreaming);
        const lastModel = modelTurns.length ? modelTurns[modelTurns.length - 1] : null;
        const rawReply = String(lastModel?.text || '').trim();
        if (Array.isArray(lastModel?.sources)) {
            for (const ws of lastModel.sources) {
                if (ws && typeof ws === 'object' && String(ws.text || '').trim()) {
                    collectedWorkerSources.push({
                        ...ws,
                        ...pickPreservedSourceSignals(ws),
                    });
                }
            }
        }
        const memParsed = parseMemoryNotesFromResponse(rawReply);
        for (const note of memParsed.notes) {
            const key = note.toLowerCase();
            if (!seenMem.has(key)) {
                seenMem.add(key);
                allMemoryNotes.push(note);
            }
        }
        const tracks = extractTrackTags(memParsed.cleanText);
        for (const tr of tracks) {
            if (!seenTrack.has(tr)) {
                seenTrack.add(tr);
                allTrackTags.push(tr);
            }
        }
        const artParsed = parseArtifactsFromResponse(memParsed.cleanText, `synth-${w.id}`);
        const workerArtifacts = artParsed.artifacts.map(a => ({
            title: a.title,
            type: a.type,
            excerpt: a.content.slice(0, 900),
        }));
        workerArtifacts.forEach(a => allArtifactRefs.push({ workerTitle: w.title, title: a.title, type: a.type }));
        const cleanReply = parseWaitRequestFromResponse(artParsed.cleanText).cleanText;
        let bodyText = cleanReply.replace(/\[\[ARTIFACT:[^|\]]+\|([^|\]]+)\|([^\]]+)\]\]/g, '[Generated Artifact: $1 ($2)]');
        if (bodyText.length > perWorkerCap) {
            bodyText = bodyText.slice(0, Math.max(400, perWorkerCap - 24)).trimEnd() + '\n...[truncated]';
        }
        const waitNote = w.status === 'waiting' && w.clarification?.question
            ? `\n[BLOCKED — Waiting on user clarification: "${w.clarification.question}"]`
            : '';
        workersIncluded.push({
            id: w.id,
            title: w.title,
            status: w.status,
            topicScope: w.topicScope || '',
            isError: Boolean(lastModel?.isError),
            clarificationQuestion: w.clarification?.question || '',
            promptSummary: userTurns.slice(-1)[0] || w.title,
            outputText: (bodyText || '(No worker output yet)') + waitNote,
            artifacts: workerArtifacts,
            trackTags: tracks,
        });
    }
    const radarLines = [];
    if (journey && typeof journey === 'object') {
        const topTopics = Array.isArray(journey.top_topics) ? journey.top_topics.slice(0, 8) : [];
        const normConf = (raw) => {
            const low = String(raw || '').trim().toLowerCase();
            if (!low || /^<.*>$/.test(low))
                return '';
            return low.startsWith('hi') ? 'High' : low.startsWith('med') || low.startsWith('mid') ? 'Med' : low.startsWith('lo') ? 'Low' : '';
        };
        const confRank = (c) => (c === 'High' ? 2 : c === 'Med' ? 1 : 0);
        const canonKey = (raw) => String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const allMistakes = Array.isArray(journey.mistakes) ? journey.mistakes : [];
        const nowMs = Date.now();
        const hcByKey = new Map();
        const latestMsByKey = new Map();
        const lastCorrectMsByKey = new Map();
        const accuracyByKey = new Map();
        for (const m of allMistakes) {
            const k = canonKey(`${m?.subject || 'General'} -> ${m?.topic || 'General'}`);
            if (normConf(m?.conf || m?.confidence) === 'High')
                hcByKey.set(k, (hcByKey.get(k) || 0) + 1);
            const ts = m?.date ? Date.parse(String(m.date)) : NaN;
            if (Number.isFinite(ts) && ts > (latestMsByKey.get(k) || 0))
                latestMsByKey.set(k, ts);
        }
        const topicStatsMap = journey?.topicStats && typeof journey.topicStats === 'object' ? journey.topicStats : null;
        if (topicStatsMap) {
            for (const [rawKey, rawStat] of Object.entries(topicStatsMap)) {
                const k = canonKey(rawKey);
                if (!k || !rawStat || typeof rawStat !== 'object')
                    continue;
                const explicitAcc = Number(rawStat.accuracyPct);
                const correctN = Number(rawStat.correct || 0);
                const totalN = Number(rawStat.total || (correctN + Number(rawStat.wrong || 0)));
                if (Number.isFinite(explicitAcc) && explicitAcc >= 0 && explicitAcc <= 100) {
                    accuracyByKey.set(k, explicitAcc);
                }
                else if (totalN > 0) {
                    accuracyByKey.set(k, (Math.max(0, correctN) / totalN) * 100);
                }
                const lcTs = rawStat.lastCorrectDate ? Date.parse(String(rawStat.lastCorrectDate)) : NaN;
                if (Number.isFinite(lcTs) && lcTs > (lastCorrectMsByKey.get(k) || 0))
                    lastCorrectMsByKey.set(k, lcTs);
            }
        }
        const normalizedTopTopics = topTopics
            .map((item) => {
            if (Array.isArray(item)) {
                return [String(item[0] || '').trim(), Math.max(1, Number(item[1]) || 1)];
            }
            if (typeof item === 'string') {
                return [item.trim(), 1];
            }
            if (item && typeof item === 'object') {
                return [
                    String(item.topic || item.label || item.key || item.name || '').trim(),
                    Math.max(1, Number(item.count ?? item.value ?? 1) || 1),
                ];
            }
            return ['', 1];
        })
            .filter(([k]) => Boolean(k));
        const rankedFocus = normalizedTopTopics
            .map(([k, v]) => {
            const cnt = Math.max(1, Number(v) || 1);
            const ck = canonKey(String(k || ''));
            const hc = hcByKey.get(ck) || 0;
            const lastMs = lastCorrectMsByKey.get(ck) ?? latestMsByKey.get(ck);
            const ageDays = lastMs ? Math.max(0, Math.min(30, (nowMs - lastMs) / 86_400_000)) : 7;
            const priority = Number((cnt * (1 + ageDays / 14) * (hc > 0 ? 1.35 : 1)).toFixed(1));
            const acc = accuracyByKey.get(ck);
            const tier = acc !== undefined
                ? acc < 50
                    ? 'Worked + Faded Step'
                    : acc <= 80
                        ? 'Mains Trap + Hint Cue'
                        : 'Prelims Cold Sprint'
                : cnt >= 3 || hc >= 2
                    ? 'Worked + Faded Step'
                    : cnt === 2 || hc === 1
                        ? 'Mains Trap + Hint Cue'
                        : 'Prelims Cold Sprint';
            return { label: String(k), priority, tier };
        })
            .sort((a, b) => b.priority - a.priority)
            .slice(0, 2);
        if (rankedFocus.length) {
            radarLines.push('Top 2 Focus (TutorLLM Priority): ' +
                rankedFocus.map((f) => `${f.label} [Score: ${f.priority} · ${f.tier}]`).join(' | '));
        }
        const mistakes = [...allMistakes]
            .sort((a, b) => (confRank(normConf(b?.conf || b?.confidence)) - confRank(normConf(a?.conf || a?.confidence))) || String(b?.date || '').localeCompare(String(a?.date || '')))
            .slice(0, 6);
        if (normalizedTopTopics.length) {
            radarLines.push('Recurring weak topics: ' + normalizedTopTopics.slice(0, 6).map(([k, v]) => `${k} (${v})`).join(', '));
        }
        for (const m of mistakes) {
            const conf = normConf(m?.conf || m?.confidence);
            const confSuffix = conf ? ` · Conf: ${conf}` : '';
            radarLines.push(`- [${m.subject || 'Study'} / ${m.topic || 'General'}${confSuffix}] ${m.error || 'Gap'}: ${m.action || ''}`);
        }
    }
    const radarContext = radarLines.join('\n').slice(0, 1800);
    const clusterLines = [];
    const scopeList = Array.from(matchedTopicScopes);
    const titleWords = workersIncluded.map(w => String(w.title).toLowerCase()).join(' ');
    for (const cl of Array.isArray(semanticClusters) ? semanticClusters : []) {
        const label = String(cl?.label || cl?.title || cl?.cluster || '').trim();
        const topics = Array.isArray(cl?.topics) ? cl.topics : [];
        const hitsScope = scopeList.some(sc => topics.some((t) => String(t).includes(sc)) || label.toLowerCase().includes(sc.split('/').pop() || ''));
        const hitsTitle = label && titleWords.includes(label.toLowerCase().slice(0, 8));
        if (hitsScope || hitsTitle || (!scopeList.length && clusterLines.length < 3)) {
            const takeaway = String(cl?.takeaway || cl?.summary || '').trim().slice(0, 220);
            if (label)
                clusterLines.push(`- ${label}${takeaway ? `: ${takeaway}` : ''}`);
        }
        if (clusterLines.length >= 4)
            break;
    }
    const clusterContext = clusterLines.join('\n').slice(0, 1400);
    const masteryLines = [];
    for (const doc of Array.isArray(masteryDocs) ? masteryDocs : []) {
        if (!doc || !doc.topic_key)
            continue;
        if (matchedTopicScopes.size && !matchedTopicScopes.has(doc.topic_key))
            continue;
        const clean = stripHtmlComments(doc.markdown || '').trim();
        if (clean) {
            masteryLines.push(`[L1 Mastery · ${doc.topic_label || doc.topic_key}]\n${clean.slice(0, 1400)}`);
        }
        if (masteryLines.length >= 3)
            break;
    }
    const masteryContext = masteryLines.join('\n\n').slice(0, 3200);
    const effectiveGoal = String(goal || workersIncluded.find(w => w.promptSummary)?.promptSummary || 'Synthesize parallel worker study outputs').trim();
    const promptParts = ['### COORDINATOR SYNTHESIS BRIEF', `Original Objective: ${effectiveGoal}`];
    if (focus && String(focus).trim()) {
        promptParts.push(`User Synthesis Focus: ${String(focus).trim()}`);
    }
    if (radarContext) {
        promptParts.push('', '### WEAK AREAS & MISTAKE RADAR (5-LAYER TRACKER)', radarContext);
    }
    if (clusterContext) {
        promptParts.push('', '### SEMANTIC CLUSTER LINKS', clusterContext);
    }
    if (masteryContext) {
        promptParts.push('', '### MATCHED L1 TOPIC MASTERY ANCHORS', masteryContext);
    }
    promptParts.push('', `### PARALLEL WORKER OUTPUTS (${workersIncluded.length})`);
    workersIncluded.forEach((w, idx) => {
        promptParts.push(`\n#### Worker ${idx + 1}: ${w.title} [status: ${w.status}${w.topicScope ? ` | topic: ${w.topicScope}` : ''}]`, `Task Prompt: ${w.promptSummary}`, w.outputText);
        if (w.artifacts.length) {
            promptParts.push(`Produced Artifacts: ` + w.artifacts.map((a) => `"${a.title}" (${a.type})`).join(', '), ...w.artifacts.map((a) => `[Artifact Excerpt: ${a.title}]\n${a.excerpt}`));
        }
    });
    const normalizedRetrievalSources = (Array.isArray(retrievalSources) ? retrievalSources : [])
        .filter(s => s && typeof s === 'object' && String(s.text || '').trim())
        .map(s => ({ ...s, ...pickPreservedSourceSignals(s) }));
    const seededRetrievalForMerge = normalizedRetrievalSources.map((s, idx) => ({ ...s, citeKey: `S${idx + 1}` }));
    const workerForMerge = collectedWorkerSources.map(s => ({ ...s, citeKey: '' }));
    const mergedEvidence = mergeToolSources(seededRetrievalForMerge, workerForMerge);
    const includedSources = mergedEvidence.allSources.slice(0, Math.max(1, Number(maxEvidenceSources) || 8));
    const synthConflictQuery = [effectiveGoal, focus, retrievalQuery, ...workersIncluded.map(w => w.title)]
        .filter(Boolean)
        .join(' ')
        .trim();
    const sliceConflicts = includedSources.length >= 2
        ? detectCrossSourceContradictions(includedSources, synthConflictQuery, {
            ignoreQueryFilter: !synthConflictQuery,
            maxConflicts: 4,
        })
        : [];
    const synthConflicts = mergeExternalAndSliceConflicts(sliceConflicts, externalConflicts, includedSources, 4);
    if (includedSources.length) {
        promptParts.push('', '### RETRIEVED KB EVIDENCE & CITATIONS (CITE AS [S#])');
        for (const s of includedSources) {
            const header = formatProjectSourcePromptHeader(s, { includeCategory: true });
            const snippet = stripHtmlComments(s.text || '').replace(/\s+\n/g, '\n').trim().slice(0, 620);
            promptParts.push(header, snippet);
        }
    }
    if (synthConflicts.length) {
        promptParts.push('', '### CROSS-SOURCE CONFLICTS TO RESOLVE IN SYNTHESIS');
        for (const cf of synthConflicts) {
            promptParts.push(`- [${cf.topicLabel || 'Divergence'}] ${cf.recencyNote || ''}`.trim());
        }
    }
    if (allMemoryNotes.length) {
        promptParts.push('', '### NEW MEMORY TAKEAWAYS EMITTED BY WORKERS', ...allMemoryNotes.map(n => `- ${n}`));
    }
    if (allTrackTags.length) {
        promptParts.push('', '### [TRACK] LOGS EMITTED BY WORKERS', ...allTrackTags);
    }
    const promptText = promptParts.join('\n').slice(0, maxChars);
    const fallbackPrompt = buildGroundedPromptExport({
        instructions,
        projectMemory,
        sources: includedSources,
        conflicts: synthConflicts,
        question: promptText,
    });
    return {
        goal: effectiveGoal,
        synthesisQuery: synthConflictQuery,
        workersIncluded,
        workerCount: workersIncluded.length,
        workerIds: workersIncluded.map(w => w.id),
        includedSources,
        conflicts: synthConflicts,
        memoryNotes: allMemoryNotes,
        trackTags: allTrackTags,
        artifactRefs: allArtifactRefs,
        radarContext,
        clusterContext,
        masteryContext,
        promptText,
        fallbackPrompt,
    };
}
export function buildSynthesisVerificationQuery({ goal = '', focus = '', threads = [], batchId = '', workerIds = [], } = {}) {
    const normalized = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
    const allWorkers = normalized.filter(t => t.role !== 'coordinator');
    const explicitSet = new Set(Array.isArray(workerIds) ? workerIds.filter(Boolean) : []);
    const selected = explicitSet.size
        ? allWorkers.filter(w => explicitSet.has(w.id))
        : batchId
            ? allWorkers.filter(w => w.batchId === batchId)
            : allWorkers.filter(w => w.status !== 'resolved').slice(0, 6);
    const chunks = [];
    if (goal && String(goal).trim())
        chunks.push(String(goal).trim());
    if (focus && String(focus).trim())
        chunks.push(String(focus).trim());
    for (const w of selected.slice(0, 4)) {
        if (w.title)
            chunks.push(w.title);
        if (w.topicScope)
            chunks.push((String(w.topicScope).split('/').pop() || '').replace(/-/g, ' '));
        const activeNodes = getActiveThreadNodes(w);
        const lastModel = [...activeNodes].reverse().find(n => n.role === 'model' && !n.isStreaming);
        const tracks = extractTrackTags(lastModel?.text || '');
        for (const tr of tracks.slice(0, 2)) {
            const f = parseTrackTagFields(tr);
            if (f.topic && f.topic !== 'General')
                chunks.push(f.topic);
        }
    }
    const seen = new Set();
    const words = [];
    for (const chunk of chunks) {
        for (const tok of String(chunk || '').replace(/[^a-zA-Z0-9.%/-]+/g, ' ').trim().split(/\s+/)) {
            if (!tok || tok.length < 2)
                continue;
            const low = tok.toLowerCase();
            if (seen.has(low))
                continue;
            seen.add(low);
            words.push(tok);
            if (words.join(' ').length >= 220)
                break;
        }
        if (words.join(' ').length >= 220)
            break;
    }
    return words.join(' ').slice(0, 240).trim();
}
export function isThreadBackgroundActive(rawThread) {
    if (!rawThread || typeof rawThread !== 'object')
        return false;
    return Boolean(isValidJobId(rawThread.bgJobId) && rawThread.bgJobStatus === 'running');
}
export function applyBackgroundJobToThread(rawThread, targetNodeId, jobSnap, opts = {}) {
    const thread = ensureThreadSchema(rawThread);
    const snap = jobSnap && typeof jobSnap === 'object' ? jobSnap : null;
    if (!snap) {
        return { thread, modelNode: null, settled: false, completedCleanly: false };
    }
    const snapJobId = isValidJobId(snap.jobId) ? String(snap.jobId).trim() : thread.bgJobId;
    let modelNode = null;
    if (targetNodeId) {
        modelNode = thread.nodes.find((n) => n.id === targetNodeId && n.role === 'model') || null;
    }
    if (!modelNode && snapJobId) {
        modelNode = [...thread.nodes].reverse().find((n) => n.role === 'model' && n.bgJobId === snapJobId) || null;
    }
    if (!modelNode) {
        const activeNodes = getActiveThreadNodes(thread);
        const activeModel = [...activeNodes].reverse().find(n => n.role === 'model');
        if (activeModel) {
            modelNode = thread.nodes.find((n) => n.id === activeModel.id) || null;
        }
    }
    if (!modelNode) {
        return { thread, modelNode: null, settled: snap.status !== 'running', completedCleanly: false };
    }
    if (snap.modelUsed)
        modelNode.modelUsed = String(snap.modelUsed).slice(0, 80);
    if (snap.fallbackFrom !== undefined)
        modelNode.fallbackFrom = String(snap.fallbackFrom || '').slice(0, 80);
    if (snap.effectiveThinkingLevel)
        modelNode.effectiveThinkingLevel = String(snap.effectiveThinkingLevel).slice(0, 24);
    if (snap.memoryTainted !== undefined)
        modelNode.memoryTainted = Boolean(snap.memoryTainted);
    if (snap.taintReason)
        modelNode.taintReason = String(snap.taintReason).slice(0, 240);
    if (Array.isArray(snap.addedSources) && snap.addedSources.length > 0) {
        const merged = mergeToolSources(modelNode.sources || [], snap.addedSources);
        modelNode.sources = merged.allSources;
    }
    if (Array.isArray(snap.toolCalls) && snap.toolCalls.length > 0) {
        let curCalls = Array.isArray(modelNode.toolCalls) ? [...modelNode.toolCalls] : [];
        for (const tc of snap.toolCalls) {
            curCalls = upsertToolCallEvent(curCalls, tc);
        }
        modelNode.toolCalls = curCalls;
    }
    if (Array.isArray(snap.traceSteps) && snap.traceSteps.length > 0) {
        const curTrace = Array.isArray(modelNode.traceSteps) ? [...modelNode.traceSteps] : [];
        for (const st of snap.traceSteps) {
            if (!st || typeof st !== 'object')
                continue;
            const idx = curTrace.findIndex(x => x.id === st.id);
            if (idx >= 0)
                curTrace[idx] = { ...curTrace[idx], ...st };
            else
                curTrace.push(st);
        }
        modelNode.traceSteps = curTrace.slice(-40);
    }
    const snapStatus = String(snap.status || 'running').toLowerCase();
    const snapText = typeof snap.text === 'string' ? snap.text : '';
    if (snapStatus === 'running') {
        if (snapText) {
            modelNode.text = snapText;
        }
        modelNode.isStreaming = true;
        modelNode.isError = false;
        modelNode.bgJobId = snapJobId;
        thread.status = 'running';
        thread.bgJobId = snapJobId;
        thread.bgJobStatus = 'running';
        return { thread, modelNode, settled: false, completedCleanly: false };
    }
    if (snapStatus === 'waiting_approval') {
        if (snapText) {
            modelNode.text = snapText;
        }
        modelNode.isStreaming = false;
        modelNode.isError = false;
        modelNode.bgJobId = snapJobId;
        thread.bgJobId = snapJobId;
        thread.bgJobStatus = 'waiting_approval';
        if (opts.endpointBase)
            thread.bgJobEndpoint = opts.endpointBase;
        thread.status = 'waiting';
        const pendingTool = sanitizePendingToolAction(snap.pendingToolAction || snap.clarification?.pendingToolAction);
        const isPrefChoice = Boolean(snap.clarification?.kind === 'preference_choice' ||
            pendingTool?.kind === 'preference_choice' ||
            (Array.isArray(pendingTool?.choiceOptions) && pendingTool.choiceOptions.length >= 2));
        thread.clarification = snap.clarification
            ? {
                ...snap.clarification,
                ...(pendingTool ? { pendingToolAction: pendingTool } : {}),
            }
            : {
                kind: isPrefChoice ? 'preference_choice' : 'mcp_write_approval',
                question: pendingTool
                    ? pendingTool.question || `Allow external connector action "${pendingTool.toolName}" on ${pendingTool.serverName || pendingTool.serverId}?`
                    : 'Approve external MCP write action before continuing.',
                detail: pendingTool
                    ? pendingTool.detail || `Review or edit JSON arguments before executing on ${pendingTool.runtime === 'worker' ? 'Cloudflare Worker' : 'Express server'}.`
                    : 'Review arguments below.',
                options: isPrefChoice
                    ? (pendingTool?.choiceOptions || []).map((o) => String(o?.label || o?.id || '').trim()).filter(Boolean).slice(0, 6)
                    : [],
                ...(isPrefChoice && Array.isArray(pendingTool?.choiceOptions) ? { choiceOptions: pendingTool.choiceOptions } : {}),
                modelNodeId: modelNode.id,
                resolvedAnswer: '',
                ...(pendingTool ? { pendingToolAction: pendingTool } : {}),
            };
        thread.pendingApproval = pendingTool || sanitizePendingToolAction(thread.pendingApproval) || null;
        if (!opts.isThreadActive) {
            thread.unread = true;
        }
        return { thread, modelNode, settled: true, waitingApproval: true, completedCleanly: false };
    }
    if (snapStatus === 'paused_browser_takeover') {
        if (snapText) {
            modelNode.text = snapText;
        }
        modelNode.isStreaming = false;
        modelNode.isError = false;
        modelNode.bgJobId = snapJobId;
        thread.bgJobId = snapJobId;
        thread.bgJobStatus = 'paused_browser_takeover';
        if (opts.endpointBase)
            thread.bgJobEndpoint = opts.endpointBase;
        thread.status = 'waiting';
        const rawPendingTool = snap.pendingToolAction || snap.clarification?.pendingToolAction || null;
        const sanitizedPendingTool = sanitizePendingToolAction(rawPendingTool);
        const pendingTool = sanitizedPendingTool || {};
        const sessionId = String(pendingTool.sessionId || snap.sessionId || '');
        const runId = String(pendingTool.runId || snap.runId || '');
        const targetUrl = String(pendingTool.url || '');
        thread.clarification = snap.clarification
            ? {
                ...snap.clarification,
                pendingToolAction: { ...pendingTool, sessionId, runId, url: targetUrl },
            }
            : {
                kind: 'browser_takeover',
                sessionId,
                runId,
                jobId: snapJobId,
                url: targetUrl,
                question: `Paused at login or 2FA wall${targetUrl ? ` (${targetUrl})` : ''}. Take Control in Privacy Mode to sign in, then hand back to resume.`,
                detail: 'Browser Privacy Mode never logs passwords or keystrokes.',
                options: [],
                modelNodeId: modelNode.id,
                resolvedAnswer: '',
                pendingToolAction: { ...pendingTool, sessionId, runId, url: targetUrl },
            };
        if (!opts.isThreadActive) {
            thread.unread = true;
        }
        return { thread, modelNode, settled: true, waitingTakeover: true, completedCleanly: false };
    }
    if (snapStatus === 'paused_resumable') {
        if (snapText) {
            modelNode.text = snapText;
        }
        modelNode.isStreaming = false;
        modelNode.isError = false;
        modelNode.bgJobId = snapJobId;
        thread.bgJobId = snapJobId;
        thread.bgJobStatus = 'paused_resumable';
        if (opts.endpointBase)
            thread.bgJobEndpoint = opts.endpointBase;
        thread.status = 'waiting';
        thread.clarification = snap.clarification || {
            kind: 'paused_resumable',
            jobId: snapJobId,
            question: 'Background run paused cleanly at a checkpoint and can resume from the last completed tool round.',
            detail: 'Click Resume Run to continue.',
            options: [],
            modelNodeId: modelNode.id,
            resolvedAnswer: '',
        };
        return { thread, modelNode, settled: true, pausedResumable: true, completedCleanly: false };
    }
    thread.bgJobId = '';
    thread.bgJobStatus = '';
    thread.bgJobEndpoint = '';
    thread.pendingApproval = null;
    delete modelNode.bgJobId;
    modelNode.isStreaming = false;
    if (snapStatus === 'done') {
        modelNode.isError = false;
        modelNode.text = snapText.trim() || 'No response text received.';
        const memParsed = parseMemoryNotesFromResponse(modelNode.text);
        const waitParsed = parseWaitRequestFromResponse(memParsed.cleanText);
        if (thread.role === 'worker') {
            if (waitParsed.waitRequest) {
                thread.status = 'waiting';
                thread.clarification = {
                    ...waitParsed.waitRequest,
                    modelNodeId: modelNode.id,
                    resolvedAnswer: '',
                };
            }
            else {
                thread.clarification = null;
                thread.status = 'ready_review';
            }
            if (!opts.isThreadActive) {
                thread.unread = true;
            }
        }
        else {
            thread.status = 'idle';
        }
        if (Array.isArray(modelNode.toolCalls)) {
            modelNode.toolCalls = normalizeToolCalls(modelNode.toolCalls, true);
        }
        return { thread, modelNode, settled: true, completedCleanly: true };
    }
    if (snapStatus === 'cancelled') {
        modelNode.isError = false;
        if (snapText.trim()) {
            modelNode.text = snapText;
        }
        else if (!modelNode.text || modelNode.text.includes('Running in background') || modelNode.text.includes('Retrieving study sources')) {
            modelNode.text = 'Background job stopped.';
        }
        thread.status = 'idle';
        return { thread, modelNode, settled: true, completedCleanly: false };
    }
    modelNode.isError = true;
    modelNode.text = String(snap.error || snapText || 'Background job failed.').slice(0, 2000);
    thread.status = thread.role === 'worker' ? 'waiting' : 'idle';
    return { thread, modelNode, settled: true, completedCleanly: false };
}
export function pickWorkerToReduce(threads = [], activeId = '') {
    const list = Array.isArray(threads) ? threads : [];
    const workers = list.filter(t => t && t.role !== 'coordinator');
    if (!workers.length)
        return null;
    const tiers = [
        (t) => t.status !== 'running' && (!Array.isArray(t.nodes) || t.nodes.length === 0),
        (t) => t.status === 'resolved',
        (t) => t.status !== 'running',
    ];
    for (const predicate of tiers) {
        const matches = workers.filter(predicate);
        if (!matches.length)
            continue;
        const nonActive = matches.find(t => t.id !== activeId);
        return nonActive || matches[0];
    }
    return null;
}
export function removeWorkersFromList(threads = [], removeIds = [], activeId = '') {
    const list = Array.isArray(threads) ? threads : [];
    const idSet = new Set((Array.isArray(removeIds) ? removeIds : [removeIds]).map(x => String(x || '')).filter(Boolean));
    const removedThreads = [];
    const nextThreads = [];
    for (const t of list) {
        if (!t)
            continue;
        if (t.role !== 'coordinator' && idSet.has(t.id)) {
            removedThreads.push(t);
        }
        else {
            nextThreads.push(t);
        }
    }
    let nextActiveId = String(activeId || '');
    if (!nextThreads.some(t => t.id === nextActiveId)) {
        const coord = nextThreads.find(t => t.role === 'coordinator');
        nextActiveId = (coord && coord.id) || nextThreads[0]?.id || '';
    }
    return { nextThreads, removedThreads, nextActiveId };
}
export function clearResolvedWorkers(threads = [], activeId = '') {
    const list = Array.isArray(threads) ? threads : [];
    const resolvedIds = list.filter(t => t && t.role !== 'coordinator' && t.status === 'resolved').map(t => t.id);
    return removeWorkersFromList(list, resolvedIds, activeId);
}
export function removeCustomArtifactById(artifacts = [], targetId = '') {
    const list = Array.isArray(artifacts) ? artifacts : [];
    const cleanId = String(targetId || '');
    if (!cleanId)
        return { nextArtifacts: [...list], removedArtifact: null };
    let removedArtifact = null;
    const nextArtifacts = [];
    for (const art of list) {
        if (art && art.id === cleanId && !removedArtifact) {
            removedArtifact = art;
        }
        else if (art) {
            nextArtifacts.push(art);
        }
    }
    return { nextArtifacts, removedArtifact };
}
export function removeSavedTrackEntry(entries = [], targetRaw = '') {
    const list = Array.isArray(entries) ? entries : [];
    const key = String(targetRaw || '');
    if (!key)
        return { nextEntries: [...list], removedEntry: null };
    let removedEntry = null;
    const nextEntries = [];
    for (const item of list) {
        if (item && item.raw === key && !removedEntry) {
            removedEntry = item;
        }
        else if (item) {
            nextEntries.push(item);
        }
    }
    return { nextEntries, removedEntry };
}
export function resolveSplitPaneThread(threads = [], primaryThreadId = '', preferredSplitId = '') {
    const list = Array.isArray(threads) ? threads : [];
    if (list.length < 2)
        return null;
    if (preferredSplitId && preferredSplitId !== primaryThreadId) {
        const found = list.find(t => t.id === preferredSplitId);
        if (found)
            return found;
    }
    const primary = list.find(t => t.id === primaryThreadId);
    if (primary?.role !== 'coordinator') {
        const coord = list.find(t => t.role === 'coordinator' && t.id !== primaryThreadId);
        if (coord)
            return coord;
    }
    return list.find(t => t.id !== primaryThreadId) || null;
}
export function resolveSideMessageSources(sideMsg = null, fallbackSources = []) {
    if (sideMsg && Array.isArray(sideMsg.sources) && sideMsg.sources.length) {
        return sideMsg.sources;
    }
    return Array.isArray(fallbackSources) ? fallbackSources : [];
}
export function buildConversationMessagesFromNodes(nodes = [], latestUserText = '', excludeNodeIds = []) {
    const skip = new Set((Array.isArray(excludeNodeIds) ? excludeNodeIds : []).map(id => String(id || '')));
    const out = [];
    for (const n of Array.isArray(nodes) ? nodes : []) {
        if (!n || skip.has(String(n.id || '')))
            continue;
        const text = String(n.text || '').trim();
        if (!text)
            continue;
        const role = n.role === 'user' ? 'user' : 'model';
        if (out.length && out[out.length - 1].role === role) {
            out[out.length - 1] = { role, text: `${out[out.length - 1].text}\n\n${text}` };
        }
        else {
            out.push({ role, text });
        }
    }
    const latest = String(latestUserText || '').trim();
    if (latest) {
        const last = out[out.length - 1];
        if (!last || last.role !== 'user' || last.text !== latest) {
            if (last && last.role === 'user') {
                out[out.length - 1] = { role: 'user', text: `${last.text}\n\n${latest}` };
            }
            else {
                out.push({ role: 'user', text: latest });
            }
        }
    }
    return out;
}
//# sourceMappingURL=thread-dag.js.map