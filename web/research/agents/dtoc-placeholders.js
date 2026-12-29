import { formatHash61Hex, hashString61, } from "../data/hashrope.js";
import { computeContentAddressedArtifactId, computeContentHashKey, } from "../data/persistent-thunk.js";
import { guardQuarantinedArtifactRead, } from "../security/capability-isolation.js";
import { classifySourceIfcLabel, } from "../security/security-core.js";
// ============================================================================
// Consolidated from src/research/agents/dtoc-placeholders.ts
// ============================================================================
/**
 * Reversible Tool-Output Placeholders (DTOC, arXiv:2609.26121)
 *
 * Replaces lossy rolling summaries and irreversible truncation with explicit,
 * reversible context management:
 *   1. Persist raw tool outputs in the run artifact store (`run_artifacts`).
 *   2. Insert compact, schema-aware placeholders (`[[DTOC:dtoc_...]]`) into the
 *      active prompt so reasoning retains exact structural awareness (keys, line
 *      count, shape, args digest, IFC label, artifact link).
 *   3. Capture tool outputs from folded/compacted middle turns so nothing is
 *      irreversibly lost during rolling or graph-based compaction.
 *   4. Allow one-step on-demand restoration (`restore_tool_output`) by
 *      placeholderId or artifactId—full payload or targeted jsonPath / line
 *      range / pattern slice—while respecting CaMeL quarantine & Fides IFC.
 *
 * Pure, runtime-agnostic TypeScript (zero Node/DOM globals).
 */
export const DTOC_VERSION = 1;
export const DTOC_TOOL_NAME = 'restore_tool_output';
export const DTOC_PLACEHOLDER_PREFIX = 'dtoc_';
export const DEFAULT_DTOC_INLINE_THRESHOLD_BYTES = 8192;
export const DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES = 512;
export const DEFAULT_DTOC_MAX_ENTRIES = 128;
export const DEFAULT_DTOC_RESTORE_MAX_CHARS = 16_000;
export const MAX_DTOC_RESTORE_CHARS = 40_000;
export const MAX_DTOC_FETCH_BYTES = 256_000;
export const DTOC_TOOL_NAME_SET = new Set([DTOC_TOOL_NAME]);
export function isDtocTool(toolName = '') {
    return DTOC_TOOL_NAME_SET.has(String(toolName || '').trim());
}
export const RESTORE_TOOL_OUTPUT_DECLARATION = {
    name: DTOC_TOOL_NAME,
    description: 'One-step on-demand restoration (DTOC) of a compressed or compacted tool output (`[[DTOC:dtoc_...]]` or `[[OFFLOAD:art_...]]`) from the run artifact store when later reasoning needs exact verbatim details. Restore by `placeholderId` or `artifactId`, optionally slicing by `jsonPath`, `startLine`..`endLine`, `pattern`, or `offsetChars`/`maxChars`.',
    parameters: {
        type: 'OBJECT',
        properties: {
            placeholderId: {
                type: 'STRING',
                description: 'The `dtoc_...` placeholder ID shown inside `[[DTOC:dtoc_...]]` or `<dtoc-placeholders>`.',
            },
            artifactId: {
                type: 'STRING',
                description: 'Optional `art...` artifact ID if restoring directly by artifact ID.',
            },
            jsonPath: {
                type: 'STRING',
                description: 'Optional JSON dot/bracket path or slice (e.g. `result.items[0:10]` or `data.rows`) to extract only that field.',
            },
            pattern: {
                type: 'STRING',
                description: 'Optional substring or `/regex/i` pattern to filter matching lines with surrounding context.',
            },
            startLine: {
                type: 'INTEGER',
                description: 'Optional 1-based start line for line-range restoration.',
            },
            endLine: {
                type: 'INTEGER',
                description: 'Optional 1-based end line (inclusive) for line-range restoration.',
            },
            offsetChars: {
                type: 'INTEGER',
                description: 'Character offset to start reading from when restoring by char window (default 0).',
            },
            maxChars: {
                type: 'INTEGER',
                description: 'Maximum characters to return (default 16000, max 40000).',
            },
            rehydrateIntoContext: {
                type: 'BOOLEAN',
                description: 'If true (default), records that this placeholder is actively restored in the current reasoning branch.',
            },
        },
    },
};
function clampCleanStr(val = '', maxLen = 240) {
    return String(val ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function estimateTokensFromBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b === 0)
        return 0;
    return Math.max(1, Math.ceil(b / 3.8));
}
export function extractArgsDigest(args = {}, maxLen = 140) {
    if (!args || typeof args !== 'object')
        return '';
    const preferredKeys = [
        'path',
        'filePath',
        'targetPath',
        'query',
        'q',
        'url',
        'topic',
        'topicScope',
        'section',
        'command',
        'cmd',
        'action',
        'id',
        'fileId',
        'artifactId',
        'placeholderId',
    ];
    const entries = [];
    const seen = new Set();
    for (const k of preferredKeys) {
        if (args[k] !== undefined && args[k] !== null && args[k] !== '') {
            seen.add(k);
            const val = typeof args[k] === 'string' ? args[k] : JSON.stringify(args[k]);
            entries.push(`${k}=${clampCleanStr(val, 64)}`);
        }
    }
    if (entries.length < 3) {
        for (const k of Object.keys(args).sort()) {
            if (seen.has(k) || args[k] === undefined || args[k] === null || args[k] === '')
                continue;
            const val = typeof args[k] === 'string' ? args[k] : JSON.stringify(args[k]);
            entries.push(`${k}=${clampCleanStr(val, 48)}`);
            if (entries.length >= 4)
                break;
        }
    }
    return entries.join(', ').slice(0, maxLen);
}
export function analyzeToolOutputStructure(serialized, parsedObj = undefined) {
    const raw = String(serialized || '');
    const lineCount = raw ? raw.split('\n').length : 0;
    let jsonVal = parsedObj !== undefined ? parsedObj : undefined;
    const trimmed = raw.trim();
    if (jsonVal === undefined && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
        try {
            jsonVal = JSON.parse(trimmed);
        }
        catch {
            jsonVal = undefined;
        }
    }
    if (jsonVal !== undefined && jsonVal !== null && typeof jsonVal === 'object') {
        const inner = !Array.isArray(jsonVal) &&
            jsonVal.result &&
            typeof jsonVal.result === 'object'
            ? jsonVal.result
            : jsonVal;
        if (Array.isArray(inner)) {
            const sampleKeys = inner[0] && typeof inner[0] === 'object' && !Array.isArray(inner[0])
                ? Object.keys(inner[0]).slice(0, 6).join(',')
                : typeof inner[0];
            return {
                format: 'json',
                lineCount,
                shapeSummary: clampCleanStr(`json array[${inner.length}]${sampleKeys ? ` itemKeys=[${sampleKeys}]` : ''}`, 200),
            };
        }
        const keys = Object.keys(inner);
        const keyDesc = keys.slice(0, 8).map(k => {
            const v = inner[k];
            if (Array.isArray(v))
                return `${k}[${v.length}]`;
            if (v && typeof v === 'object')
                return `${k}{${Object.keys(v).length}}`;
            if (typeof v === 'string' && v.length > 80)
                return `${k}(${v.length}c)`;
            return k;
        });
        const suffix = keys.length > 8 ? `,+${keys.length - 8}` : '';
        return {
            format: 'json',
            lineCount,
            shapeSummary: clampCleanStr(`json keys=[${keyDesc.join(',')}${suffix}]`, 200),
        };
    }
    if (/^\|.+\|\s*\n\s*\|(?:\s*:?-{2,}:?\s*\|)+/m.test(trimmed)) {
        return {
            format: 'table',
            lineCount,
            shapeSummary: clampCleanStr(`markdown table (${lineCount} lines)`, 200),
        };
    }
    const headings = trimmed
        .split('\n')
        .filter(l => /^#{1,3}\s+/.test(l.trim()))
        .slice(0, 4)
        .map(l => l.trim().replace(/^#+\s*/, '').slice(0, 36));
    if (headings.length > 0) {
        return {
            format: 'markdown',
            lineCount,
            shapeSummary: clampCleanStr(`markdown (${lineCount}L, headings=[${headings.join(' | ')}])`, 200),
        };
    }
    if (/^(?:import |export |function |class |def |const |let |async |package |SELECT )/m.test(trimmed)) {
        return {
            format: 'code',
            lineCount,
            shapeSummary: clampCleanStr(`code/log (${lineCount} lines, ${raw.length} chars)`, 200),
        };
    }
    return {
        format: 'text',
        lineCount,
        shapeSummary: clampCleanStr(`text (${lineCount} lines, ${raw.length} chars)`, 200),
    };
}
export function computeDtocPlaceholderId({ workspaceId = 'default', toolName = 'tool', contentHash = '', round = 0, turnIdx = 0, } = {}) {
    const seed = `DTOC:${String(workspaceId || 'default')}:${String(toolName || 'tool')}:${String(contentHash || '')}:${Number(round || 0)}:${Number(turnIdx || 0)}`;
    return `${DTOC_PLACEHOLDER_PREFIX}${formatHash61Hex(hashString61(seed)).slice(0, 12)}`;
}
export function formatDtocPlaceholderMarker({ placeholderId, artifactId, toolName = 'tool', bytes = 0, lineCount = 0, shapeSummary = '', argsDigest = '', quarantined = false, varHandle = '', }) {
    const argTxt = argsDigest ? `(${argsDigest})` : '';
    const shapeTxt = shapeSummary ? ` | ${shapeSummary}` : '';
    const secTxt = quarantined
        ? ` | CaMeL quarantined=${varHandle || 'cap_var'}`
        : ` | restore: ${DTOC_TOOL_NAME}(placeholderId="${placeholderId}")`;
    return (`[[DTOC:${placeholderId} | artifact=${artifactId} | ${toolName}${argTxt} | ${bytes}B | ${lineCount}L${shapeTxt}${secTxt}]]\n` +
        `[[OFFLOAD:${artifactId} | ${bytes} bytes | call ${DTOC_TOOL_NAME}(placeholderId="${placeholderId}") or read_run_artifact("${artifactId}") to inspect full output]]`);
}
function computeDtocStats(entries, order) {
    let activePlaceholders = 0;
    let compactedPlaceholders = 0;
    let restoredPlaceholders = 0;
    let totalRestorations = 0;
    let totalOriginalBytes = 0;
    let totalPlaceholderBytes = 0;
    for (const id of order) {
        const rec = entries[id];
        if (!rec)
            continue;
        if (rec.status === 'restored')
            restoredPlaceholders += 1;
        else if (rec.status === 'compacted_placeholder')
            compactedPlaceholders += 1;
        else
            activePlaceholders += 1;
        totalRestorations += Math.max(0, Number(rec.restoredCount || 0));
        totalOriginalBytes += Math.max(0, Number(rec.bytes || 0));
        totalPlaceholderBytes += Math.max(0, Number(rec.placeholderBytes || 0));
    }
    const bytesSaved = Math.max(0, totalOriginalBytes - totalPlaceholderBytes);
    return {
        totalPlaceholders: order.length,
        activePlaceholders,
        compactedPlaceholders,
        restoredPlaceholders,
        totalRestorations,
        totalOriginalBytes,
        totalPlaceholderBytes,
        bytesSaved,
        tokensSavedEst: estimateTokensFromBytes(bytesSaved),
    };
}
export function createEmptyDtocState() {
    return {
        version: DTOC_VERSION,
        entries: {},
        order: [],
        artifactToPlaceholder: {},
        stats: {
            totalPlaceholders: 0,
            activePlaceholders: 0,
            compactedPlaceholders: 0,
            restoredPlaceholders: 0,
            totalRestorations: 0,
            totalOriginalBytes: 0,
            totalPlaceholderBytes: 0,
            bytesSaved: 0,
            tokensSavedEst: 0,
        },
    };
}
function normalizeDtocRecord(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const placeholderId = clampCleanStr(raw.placeholderId || '', 64);
    const artifactId = clampCleanStr(raw.artifactId || '', 96);
    if (!placeholderId || !artifactId)
        return null;
    const statusRaw = String(raw.status || 'placeholder').toLowerCase();
    const status = statusRaw === 'restored'
        ? 'restored'
        : statusRaw === 'compacted_placeholder'
            ? 'compacted_placeholder'
            : 'placeholder';
    const formatRaw = String(raw.format || 'text').toLowerCase();
    const format = formatRaw === 'json' || formatRaw === 'markdown' || formatRaw === 'table' || formatRaw === 'code'
        ? formatRaw
        : 'text';
    const bytes = Math.max(0, Math.round(Number(raw.bytes) || 0));
    return {
        placeholderId,
        artifactId,
        contentHash: clampCleanStr(raw.contentHash || '', 96),
        runId: clampCleanStr(raw.runId || '', 96),
        workspaceId: clampCleanStr(raw.workspaceId || 'default', 64) || 'default',
        round: Math.max(0, Math.round(Number(raw.round) || 0)),
        turnIdx: Math.max(0, Math.round(Number(raw.turnIdx) || 0)),
        callId: clampCleanStr(raw.callId || '', 80),
        toolName: clampCleanStr(raw.toolName || 'tool', 80) || 'tool',
        argsDigest: clampCleanStr(raw.argsDigest || '', 160),
        format,
        bytes,
        placeholderBytes: Math.max(0, Math.round(Number(raw.placeholderBytes) || 0)),
        tokensEst: Math.max(0, Math.round(Number(raw.tokensEst) || estimateTokensFromBytes(bytes))),
        lineCount: Math.max(0, Math.round(Number(raw.lineCount) || 0)),
        shapeSummary: clampCleanStr(raw.shapeSummary || '', 220),
        headPreview: String(raw.headPreview || '').slice(0, 800),
        tailPreview: String(raw.tailPreview || '').slice(0, 400),
        status,
        restoredCount: Math.max(0, Math.round(Number(raw.restoredCount) || 0)),
        lastRestoredRound: raw.lastRestoredRound === null || raw.lastRestoredRound === undefined
            ? null
            : Math.max(0, Math.round(Number(raw.lastRestoredRound) || 0)),
        restoredAt: clampCleanStr(raw.restoredAt || '', 64),
        quarantined: Boolean(raw.quarantined),
        varHandle: clampCleanStr(raw.varHandle || '', 64),
        confidentiality: clampCleanStr(raw.confidentiality || 'internal', 40) || 'internal',
        integrity: clampCleanStr(raw.integrity || 'trusted_internal', 40) || 'trusted_internal',
        createdAt: clampCleanStr(raw.createdAt || '', 64) || new Date().toISOString(),
    };
}
export function normalizeDtocState(raw = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return createEmptyDtocState();
    }
    const rawEntries = raw.entries && typeof raw.entries === 'object' ? raw.entries : {};
    const rawOrder = Array.isArray(raw.order) ? raw.order : Object.keys(rawEntries);
    const dedupedOrder = [];
    const seen = new Set();
    for (const id of rawOrder) {
        const cleanId = clampCleanStr(id, 64);
        if (!cleanId || seen.has(cleanId) || !rawEntries[cleanId])
            continue;
        seen.add(cleanId);
        dedupedOrder.push(cleanId);
    }
    for (const k of Object.keys(rawEntries)) {
        const cleanId = clampCleanStr(k, 64);
        if (cleanId && !seen.has(cleanId)) {
            seen.add(cleanId);
            dedupedOrder.push(cleanId);
        }
    }
    const trimmedOrder = dedupedOrder.slice(-DEFAULT_DTOC_MAX_ENTRIES);
    const entries = {};
    const artifactToPlaceholder = {};
    const finalOrder = [];
    for (const id of trimmedOrder) {
        const rec = normalizeDtocRecord(rawEntries[id]);
        if (!rec)
            continue;
        entries[rec.placeholderId] = rec;
        artifactToPlaceholder[rec.artifactId] = rec.placeholderId;
        finalOrder.push(rec.placeholderId);
    }
    return {
        version: DTOC_VERSION,
        entries,
        order: finalOrder,
        artifactToPlaceholder,
        stats: computeDtocStats(entries, finalOrder),
    };
}
function upsertDtocRecord(state, rec) {
    const nextEntries = {
        ...state.entries,
        [rec.placeholderId]: rec,
    };
    const nextOrder = state.order.includes(rec.placeholderId)
        ? [...state.order]
        : [...state.order, rec.placeholderId];
    while (nextOrder.length > DEFAULT_DTOC_MAX_ENTRIES) {
        const evictedId = nextOrder.shift();
        delete nextEntries[evictedId];
    }
    const nextMap = {};
    for (const id of nextOrder) {
        const r = nextEntries[id];
        if (r?.artifactId)
            nextMap[r.artifactId] = r.placeholderId;
    }
    return {
        version: DTOC_VERSION,
        entries: nextEntries,
        order: nextOrder,
        artifactToPlaceholder: nextMap,
        stats: computeDtocStats(nextEntries, nextOrder),
    };
}
function buildCallArgsMap(messages = []) {
    const byCallId = new Map();
    for (let ti = 0; ti < messages.length; ti += 1) {
        const turn = messages[ti];
        const parts = Array.isArray(turn?.parts) ? turn.parts : [];
        for (const p of parts) {
            if (p?.functionCall?.name) {
                const key = p.functionCall.id
                    ? `id:${String(p.functionCall.id)}`
                    : `idx:${ti}:${String(p.functionCall.name)}`;
                byCallId.set(key, {
                    toolName: String(p.functionCall.name),
                    args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
                    round: Math.floor(ti / 2),
                });
            }
        }
    }
    return byCallId;
}
function findMatchingCallInfo(part, turnIdx, callMap) {
    const fr = part?.functionResponse;
    const callId = fr?.id ? String(fr.id) : '';
    if (callId && callMap.has(`id:${callId}`)) {
        const c = callMap.get(`id:${callId}`);
        return {
            argsDigest: extractArgsDigest(c.args),
            callId,
            round: c.round,
        };
    }
    const tName = String(fr?.name || '');
    for (let prev = turnIdx - 1; prev >= Math.max(0, turnIdx - 3); prev -= 1) {
        const key = `idx:${prev}:${tName}`;
        if (callMap.has(key)) {
            const c = callMap.get(key);
            return {
                argsDigest: extractArgsDigest(c.args),
                callId,
                round: c.round,
            };
        }
    }
    return { argsDigest: '', callId, round: Math.floor(turnIdx / 2) };
}
/**
 * Synchronous pass: compress large tool outputs / turn text parts inline into reversible
 * DTOC placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`) and emit unique artifact records.
 */
export function compressToolOutputsToPlaceholdersSync(loopContents = [], { thresholdBytes = DEFAULT_DTOC_INLINE_THRESHOLD_BYTES, runId = '', workspaceId = 'default', nextIdFn = null, contentAddressed = true, dtocState = null, round = 0, } = {}) {
    const capBytes = Math.max(1024, Number(thresholdBytes) || DEFAULT_DTOC_INLINE_THRESHOLD_BYTES);
    const isSequenceLike = loopContents &&
        typeof loopContents === 'object' &&
        typeof loopContents.toArray === 'function';
    const isWrapped = !Array.isArray(loopContents) &&
        !isSequenceLike &&
        loopContents &&
        typeof loopContents === 'object' &&
        Array.isArray(loopContents.messages);
    const messages = isSequenceLike
        ? loopContents.toArray()
        : Array.isArray(loopContents)
            ? loopContents
            : isWrapped
                ? loopContents.messages
                : [];
    let activeDtoc = normalizeDtocState(dtocState);
    const knownArtifactIds = new Set(Object.keys(activeDtoc.artifactToPlaceholder || {}));
    const callMap = buildCallArgsMap(messages);
    const artifacts = [];
    const placeholderIds = [];
    let offloadedCount = 0;
    let deduplicatedCount = 0;
    let savedBytes = 0;
    const updatedMessages = messages.map((turn, turnIdx) => {
        if (!turn || typeof turn !== 'object')
            return turn;
        const parts = Array.isArray(turn.parts) ? turn.parts : [];
        let turnMutated = false;
        const nextParts = parts.map((part, partIdx) => {
            if (!part || typeof part !== 'object')
                return part;
            if (part.functionResponse && typeof part.functionResponse === 'object') {
                const resp = part.functionResponse.response;
                let serialized = '';
                try {
                    serialized = typeof resp === 'string' ? resp : JSON.stringify(resp ?? {});
                }
                catch {
                    serialized = String(resp || '');
                }
                if (serialized.includes('[[OFFLOAD:') || serialized.includes('[[DTOC:'))
                    return part;
                if (resp &&
                    typeof resp === 'object' &&
                    (resp._masked === true || (resp.result && typeof resp.result === 'object' && resp.result.masked === true))) {
                    return part;
                }
                if (serialized.length <= capBytes)
                    return part;
                const toolName = String(part.functionResponse.name || 'tool');
                const callInfo = findMatchingCallInfo(part, turnIdx, callMap);
                const contentHash = computeContentHashKey(toolName, serialized);
                const artifactId = typeof nextIdFn === 'function'
                    ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
                    : contentAddressed !== false
                        ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
                        : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
                const existingResult = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object'
                    ? resp.result
                    : resp && typeof resp === 'object'
                        ? resp
                        : null;
                const varHandle = String(existingResult?.varHandle || '');
                const quarantined = Boolean(existingResult?.quarantined ||
                    varHandle.startsWith('$cap_var_') ||
                    artifactId.startsWith('capart_'));
                const structure = analyzeToolOutputStructure(serialized, existingResult || undefined);
                const placeholderId = activeDtoc.artifactToPlaceholder[artifactId] ||
                    computeDtocPlaceholderId({
                        workspaceId,
                        toolName,
                        contentHash,
                        round: Math.max(Number(round) || 0, callInfo.round),
                        turnIdx,
                    });
                const maxHead = serialized.length < 2800 ? Math.max(40, Math.floor(serialized.length * 0.14)) : 800;
                const maxTail = serialized.length < 2800 ? Math.max(24, Math.floor(serialized.length * 0.08)) : 400;
                const head = serialized.slice(0, Math.min(800, maxHead));
                const tail = serialized.slice(-Math.min(400, maxTail));
                const marker = formatDtocPlaceholderMarker({
                    placeholderId,
                    artifactId,
                    toolName,
                    bytes: serialized.length,
                    lineCount: structure.lineCount,
                    shapeSummary: structure.shapeSummary,
                    argsDigest: callInfo.argsDigest,
                    quarantined,
                    varHandle,
                });
                const preview = `${head}\n... ${marker} ...\n${tail}`;
                const compactMeta = {};
                if (existingResult) {
                    for (const k of ['ok', 'error', 'url', 'title', 'language', 'durationMs', 'path', 'runtime', 'denied']) {
                        if (existingResult[k] !== undefined)
                            compactMeta[k] = existingResult[k];
                    }
                }
                const replacementResponse = {
                    result: {
                        ...compactMeta,
                        offloaded: true,
                        reversiblePlaceholder: true,
                        placeholderId,
                        artifactId,
                        contentHash,
                        bytes: serialized.length,
                        lineCount: structure.lineCount,
                        shapeSummary: structure.shapeSummary,
                        preview,
                    },
                };
                const replacementLen = JSON.stringify(replacementResponse).length;
                if (replacementLen >= serialized.length) {
                    return part;
                }
                const ifcLbl = classifySourceIfcLabel(toolName);
                if (knownArtifactIds.has(artifactId)) {
                    deduplicatedCount += 1;
                }
                else {
                    knownArtifactIds.add(artifactId);
                    artifacts.push({
                        artifactId,
                        placeholderId,
                        contentHash,
                        workspaceId: String(workspaceId || 'default'),
                        runId: String(runId || ''),
                        toolName,
                        content: serialized,
                        bytes: serialized.length,
                        summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
                        confidentiality: ifcLbl.confidentiality,
                        integrity: ifcLbl.integrity,
                        ifcLabel: ifcLbl,
                    });
                }
                const rec = normalizeDtocRecord({
                    placeholderId,
                    artifactId,
                    contentHash,
                    runId,
                    workspaceId,
                    round: Math.max(Number(round) || 0, callInfo.round),
                    turnIdx,
                    callId: callInfo.callId,
                    toolName,
                    argsDigest: callInfo.argsDigest,
                    format: structure.format,
                    bytes: serialized.length,
                    placeholderBytes: preview.length,
                    tokensEst: estimateTokensFromBytes(serialized.length),
                    lineCount: structure.lineCount,
                    shapeSummary: structure.shapeSummary,
                    headPreview: head,
                    tailPreview: tail,
                    status: 'placeholder',
                    restoredCount: activeDtoc.entries[placeholderId]?.restoredCount || 0,
                    lastRestoredRound: activeDtoc.entries[placeholderId]?.lastRestoredRound ?? null,
                    restoredAt: activeDtoc.entries[placeholderId]?.restoredAt || '',
                    quarantined,
                    varHandle,
                    confidentiality: ifcLbl.confidentiality,
                    integrity: ifcLbl.integrity,
                });
                activeDtoc = upsertDtocRecord(activeDtoc, rec);
                placeholderIds.push(placeholderId);
                offloadedCount += 1;
                savedBytes += Math.max(0, serialized.length - replacementLen);
                turnMutated = true;
                return {
                    ...part,
                    functionResponse: {
                        ...part.functionResponse,
                        response: replacementResponse,
                    },
                };
            }
            if (typeof part.text === 'string' && !part.text.includes('[[OFFLOAD:') && !part.text.includes('[[DTOC:') && part.text.length > capBytes * 2) {
                const serialized = part.text;
                const toolName = String(turn.role || 'message');
                const contentHash = computeContentHashKey(toolName, serialized);
                const artifactId = typeof nextIdFn === 'function'
                    ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
                    : contentAddressed !== false
                        ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
                        : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
                const structure = analyzeToolOutputStructure(serialized);
                const placeholderId = activeDtoc.artifactToPlaceholder[artifactId] ||
                    computeDtocPlaceholderId({
                        workspaceId,
                        toolName,
                        contentHash,
                        round: Math.max(Number(round) || 0, Math.floor(turnIdx / 2)),
                        turnIdx,
                    });
                const marker = formatDtocPlaceholderMarker({
                    placeholderId,
                    artifactId,
                    toolName,
                    bytes: serialized.length,
                    lineCount: structure.lineCount,
                    shapeSummary: structure.shapeSummary,
                });
                const head = serialized.slice(0, 1200);
                const tail = serialized.slice(-400);
                const stub = `${head}\n... ${marker} ...\n${tail}`;
                const ifcLbl = { confidentiality: 'internal', integrity: 'trusted_internal' };
                if (knownArtifactIds.has(artifactId)) {
                    deduplicatedCount += 1;
                }
                else {
                    knownArtifactIds.add(artifactId);
                    artifacts.push({
                        artifactId,
                        placeholderId,
                        contentHash,
                        workspaceId: String(workspaceId || 'default'),
                        runId: String(runId || ''),
                        toolName,
                        content: serialized,
                        bytes: serialized.length,
                        summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
                        confidentiality: ifcLbl.confidentiality,
                        integrity: ifcLbl.integrity,
                        ifcLabel: ifcLbl,
                    });
                }
                const rec = normalizeDtocRecord({
                    placeholderId,
                    artifactId,
                    contentHash,
                    runId,
                    workspaceId,
                    round: Math.max(Number(round) || 0, Math.floor(turnIdx / 2)),
                    turnIdx,
                    toolName,
                    format: structure.format,
                    bytes: serialized.length,
                    placeholderBytes: stub.length,
                    tokensEst: estimateTokensFromBytes(serialized.length),
                    lineCount: structure.lineCount,
                    shapeSummary: structure.shapeSummary,
                    headPreview: head.slice(0, 800),
                    tailPreview: tail,
                    status: 'placeholder',
                    confidentiality: ifcLbl.confidentiality,
                    integrity: ifcLbl.integrity,
                });
                activeDtoc = upsertDtocRecord(activeDtoc, rec);
                placeholderIds.push(placeholderId);
                offloadedCount += 1;
                savedBytes += Math.max(0, serialized.length - stub.length);
                turnMutated = true;
                return { ...part, text: stub };
            }
            return part;
        });
        return turnMutated ? { ...turn, parts: nextParts } : turn;
    });
    const wrappedOut = isWrapped ? { ...loopContents, messages: updatedMessages } : updatedMessages;
    return {
        contents: wrappedOut,
        artifacts,
        placeholderIds: Array.from(new Set(placeholderIds)),
        dtocState: activeDtoc,
        offloadedCount,
        deduplicatedCount,
        savedBytes,
    };
}
/**
 * Compress large tool outputs / turn text parts inline into reversible DTOC
 * placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`) and optionally persist
 * deduplicated artifact records via `saveArtifactFn`.
 */
export function compressToolOutputsToPlaceholders(loopContents = [], options = {}) {
    const res = compressToolOutputsToPlaceholdersSync(loopContents, options);
    const saveFn = options?.saveArtifactFn;
    if (typeof saveFn === 'function') {
        return (async () => {
            for (const art of res.artifacts) {
                await saveFn(art);
            }
            return res;
        })();
    }
    return res;
}
/**
 * Render a compact `<dtoc-placeholders>` index block suitable for embedding in
 * compacted context anchors (`<session-summary>`) so every folded tool output
 * remains reversibly addressable in one step.
 */
export function renderDtocCompactionManifest(dtocState, placeholderIds = null, { maxItems = 18, maxChars = 2200 } = {}) {
    const state = normalizeDtocState(dtocState);
    const targetIds = Array.isArray(placeholderIds) ? placeholderIds : state.order;
    const seen = new Set();
    const lines = [];
    for (const id of targetIds.slice(-maxItems)) {
        if (seen.has(id))
            continue;
        seen.add(id);
        const rec = state.entries[id];
        if (!rec)
            continue;
        const argsTxt = rec.argsDigest ? `(${rec.argsDigest})` : '';
        const secTxt = rec.quarantined ? ` | CaMeL=${rec.varHandle || 'quarantined'}` : '';
        const statusTxt = rec.status === 'restored' ? ' [restored]' : '';
        lines.push(`- [${rec.placeholderId}] ${rec.toolName}${argsTxt} -> ${rec.bytes}B/${rec.lineCount}L | ${rec.shapeSummary} | artifact=${rec.artifactId}${secTxt}${statusTxt}`);
    }
    if (!lines.length)
        return '';
    const header = `<dtoc-placeholders count="${lines.length}" restoreTool="${DTOC_TOOL_NAME}">`;
    const intro = 'Reversible tool outputs preserved in artifact store (call restore_tool_output with placeholderId or artifactId for exact details):';
    const footer = '</dtoc-placeholders>';
    const charCap = Math.max(400, Number(maxChars) || 2200);
    const keptLines = [];
    let usedChars = header.length + intro.length + footer.length + 4;
    for (const ln of lines) {
        if (keptLines.length > 0 && usedChars + ln.length + 1 > charCap)
            break;
        keptLines.push(ln);
        usedChars += ln.length + 1;
    }
    return [
        `<dtoc-placeholders count="${keptLines.length}" restoreTool="${DTOC_TOOL_NAME}">`,
        intro,
        ...keptLines,
        footer,
    ].join('\n');
}
/**
 * Before rolling or ReCAP compaction folds/drops middle turns, capture every
 * non-trivial tool output inside `foldedTurns` as a persistent, reversible DTOC
 * placeholder in `run_artifacts` + `dtocState`, and generate `<dtoc-placeholders>`.
 */
export function captureFoldedToolOutputsAsPlaceholders({ foldedTurns = [], allTurns = [], dtocState = null, workspaceId = 'default', runId = '', round = 0, minBytes = DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, nextIdFn = null, contentAddressed = true, } = {}) {
    const capMinBytes = Math.max(128, Number(minBytes) || DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES);
    let activeDtoc = normalizeDtocState(dtocState);
    const fullContext = Array.isArray(allTurns) && allTurns.length ? allTurns : foldedTurns;
    const callMap = buildCallArgsMap(fullContext);
    const artifacts = [];
    const manifestIds = [];
    for (let i = 0; i < (Array.isArray(foldedTurns) ? foldedTurns.length : 0); i += 1) {
        const turn = foldedTurns[i];
        if (!turn || typeof turn !== 'object')
            continue;
        const parts = Array.isArray(turn.parts) ? turn.parts : [];
        const fullTurnIdx = fullContext.indexOf(turn) >= 0 ? fullContext.indexOf(turn) : i;
        for (let pi = 0; pi < parts.length; pi += 1) {
            const part = parts[pi];
            if (!part?.functionResponse || typeof part.functionResponse !== 'object')
                continue;
            const toolName = String(part.functionResponse.name || 'tool');
            if (toolName === DTOC_TOOL_NAME || toolName === 'read_run_artifact')
                continue;
            const resp = part.functionResponse.response;
            const existingResult = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object'
                ? resp.result
                : resp && typeof resp === 'object'
                    ? resp
                    : null;
            // Case 1: Already offloaded earlier into a placeholder/artifact — promote status to compacted_placeholder
            if (existingResult?.offloaded && existingResult?.artifactId) {
                const artId = String(existingResult.artifactId);
                const existingPid = String(existingResult.placeholderId || activeDtoc.artifactToPlaceholder[artId] || '');
                if (existingPid && activeDtoc.entries[existingPid]) {
                    const prevRec = activeDtoc.entries[existingPid];
                    const updatedRec = {
                        ...prevRec,
                        status: prevRec.status === 'restored' ? 'restored' : 'compacted_placeholder',
                    };
                    activeDtoc = upsertDtocRecord(activeDtoc, updatedRec);
                    manifestIds.push(existingPid);
                    continue;
                }
            }
            let serialized = '';
            try {
                serialized = typeof resp === 'string' ? resp : JSON.stringify(resp ?? {});
            }
            catch {
                serialized = String(resp || '');
            }
            if (!serialized || serialized.length < capMinBytes)
                continue;
            // If it already contains an [[OFFLOAD:artId]] marker without a DTOC record, link it
            const existingOffloadMatch = serialized.match(/\[\[OFFLOAD:([a-zA-Z0-9_-]{4,80})/);
            if (existingOffloadMatch?.[1] && activeDtoc.artifactToPlaceholder[existingOffloadMatch[1]]) {
                const pid = activeDtoc.artifactToPlaceholder[existingOffloadMatch[1]];
                const prevRec = activeDtoc.entries[pid];
                if (prevRec) {
                    activeDtoc = upsertDtocRecord(activeDtoc, {
                        ...prevRec,
                        status: prevRec.status === 'restored' ? 'restored' : 'compacted_placeholder',
                    });
                    manifestIds.push(pid);
                    continue;
                }
            }
            const callInfo = findMatchingCallInfo(part, fullTurnIdx, callMap);
            const contentHash = computeContentHashKey(toolName, serialized);
            const artifactId = typeof nextIdFn === 'function'
                ? nextIdFn('art', fullTurnIdx, pi, { contentHash, toolName, bytes: serialized.length })
                : contentAddressed !== false
                    ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
                    : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const varHandle = String(existingResult?.varHandle || '');
            const quarantined = Boolean(existingResult?.quarantined ||
                varHandle.startsWith('$cap_var_') ||
                artifactId.startsWith('capart_'));
            const structure = analyzeToolOutputStructure(serialized, existingResult || undefined);
            const placeholderId = activeDtoc.artifactToPlaceholder[artifactId] ||
                computeDtocPlaceholderId({
                    workspaceId,
                    toolName,
                    contentHash,
                    round: Math.max(Number(round) || 0, callInfo.round),
                    turnIdx: fullTurnIdx,
                });
            const ifcLbl = classifySourceIfcLabel(toolName);
            const rec = normalizeDtocRecord({
                placeholderId,
                artifactId,
                contentHash,
                runId,
                workspaceId,
                round: Math.max(Number(round) || 0, callInfo.round),
                turnIdx: fullTurnIdx,
                callId: callInfo.callId,
                toolName,
                argsDigest: callInfo.argsDigest,
                format: structure.format,
                bytes: serialized.length,
                placeholderBytes: 180,
                tokensEst: estimateTokensFromBytes(serialized.length),
                lineCount: structure.lineCount,
                shapeSummary: structure.shapeSummary,
                headPreview: serialized.slice(0, 400),
                tailPreview: serialized.slice(-200),
                status: 'compacted_placeholder',
                quarantined,
                varHandle,
                confidentiality: ifcLbl.confidentiality,
                integrity: ifcLbl.integrity,
            });
            if (!activeDtoc.entries[placeholderId]) {
                artifacts.push({
                    artifactId,
                    placeholderId,
                    contentHash,
                    workspaceId: String(workspaceId || 'default'),
                    runId: String(runId || ''),
                    toolName,
                    content: serialized,
                    bytes: serialized.length,
                    summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
                    confidentiality: ifcLbl.confidentiality,
                    integrity: ifcLbl.integrity,
                    ifcLabel: ifcLbl,
                });
            }
            activeDtoc = upsertDtocRecord(activeDtoc, rec);
            manifestIds.push(placeholderId);
        }
    }
    const manifestMarkdown = renderDtocCompactionManifest(activeDtoc, manifestIds);
    return {
        dtocState: activeDtoc,
        artifacts,
        placeholderIds: Array.from(new Set(manifestIds)),
        manifestMarkdown,
    };
}
/**
 * Offload an arbitrary text/JSON payload (such as an EPHEMERAL glob/grep/read dump)
 * into a content-addressed run artifact + reversible DTOC placeholder record.
 */
export function createDtocPointerForPayload({ payload = '', toolName = 'ephemeral_output', argsDigest = '', callId = '', turnIdx = 0, round = 0, workspaceId = 'default', runId = '', dtocState = null, status = 'compacted_placeholder', headChars = 160, tailChars = 80, nextIdFn = null, contentAddressed = true, } = {}) {
    let activeDtoc = normalizeDtocState(dtocState);
    let serialized = '';
    let parsedObj = undefined;
    if (typeof payload === 'string') {
        serialized = payload;
    }
    else {
        parsedObj = payload;
        try {
            serialized = JSON.stringify(payload ?? {});
        }
        catch {
            serialized = String(payload ?? '');
        }
    }
    const cleanTool = clampCleanStr(toolName || 'ephemeral_output', 80) || 'ephemeral_output';
    const contentHash = computeContentHashKey(cleanTool, serialized);
    const artifactId = typeof nextIdFn === 'function'
        ? String(nextIdFn('art', turnIdx, 0, { contentHash, toolName: cleanTool, bytes: serialized.length }))
        : contentAddressed !== false
            ? computeContentAddressedArtifactId({ workspaceId, toolName: cleanTool, payloadText: serialized })
            : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const placeholderId = activeDtoc.artifactToPlaceholder[artifactId] ||
        computeDtocPlaceholderId({
            workspaceId,
            toolName: cleanTool,
            contentHash,
            round: Math.max(0, Number(round) || 0),
            turnIdx: Math.max(0, Number(turnIdx) || 0),
        });
    const existing = activeDtoc.entries[placeholderId];
    const structure = analyzeToolOutputStructure(serialized, parsedObj);
    const head = serialized.slice(0, Math.max(40, Number(headChars) || 160));
    const tail = serialized.slice(-Math.max(20, Number(tailChars) || 80));
    const ifcLbl = classifySourceIfcLabel(cleanTool);
    const marker = formatDtocPlaceholderMarker({
        placeholderId,
        artifactId,
        toolName: cleanTool,
        bytes: serialized.length,
        lineCount: structure.lineCount,
        shapeSummary: structure.shapeSummary,
        argsDigest: clampCleanStr(argsDigest || '', 140),
    });
    const rec = normalizeDtocRecord({
        placeholderId,
        artifactId,
        contentHash,
        runId,
        workspaceId,
        round: Math.max(0, Number(round) || 0),
        turnIdx: Math.max(0, Number(turnIdx) || 0),
        callId: clampCleanStr(callId || '', 80),
        toolName: cleanTool,
        argsDigest: clampCleanStr(argsDigest || '', 160),
        format: structure.format,
        bytes: serialized.length,
        placeholderBytes: marker.length,
        tokensEst: estimateTokensFromBytes(serialized.length),
        lineCount: structure.lineCount,
        shapeSummary: structure.shapeSummary,
        headPreview: head,
        tailPreview: tail,
        status: existing?.status === 'restored' ? 'restored' : status,
        restoredCount: existing?.restoredCount || 0,
        lastRestoredRound: existing?.lastRestoredRound ?? null,
        restoredAt: existing?.restoredAt || '',
        quarantined: false,
        varHandle: '',
        confidentiality: ifcLbl.confidentiality,
        integrity: ifcLbl.integrity,
    });
    const deduplicated = Boolean(existing);
    const artifact = deduplicated
        ? null
        : {
            artifactId,
            placeholderId,
            contentHash,
            workspaceId: String(workspaceId || 'default'),
            runId: String(runId || ''),
            toolName: cleanTool,
            content: serialized,
            bytes: serialized.length,
            summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
            confidentiality: ifcLbl.confidentiality,
            integrity: ifcLbl.integrity,
            ifcLabel: ifcLbl,
        };
    activeDtoc = upsertDtocRecord(activeDtoc, rec);
    return {
        dtocState: activeDtoc,
        placeholderId,
        artifactId,
        contentHash,
        marker,
        record: rec,
        artifact,
        deduplicated,
        bytes: serialized.length,
        shapeSummary: structure.shapeSummary,
        lineCount: structure.lineCount,
    };
}
/**
 * Extract a targeted JSON dot/bracket path or slice (e.g., `result.items[0:5]`, `rows[2].name`)
 * from parsed JSON or raw JSON text.
 */
export function extractJsonPathValue(input, jsonPath = '') {
    const pathStr = String(jsonPath || '').trim();
    if (!pathStr)
        return { ok: false, error: 'jsonPath is empty' };
    let root = input;
    if (typeof root === 'string') {
        try {
            root = JSON.parse(root);
        }
        catch {
            return { ok: false, error: 'Artifact content is not valid JSON for jsonPath extraction.' };
        }
    }
    if (root === null || root === undefined || typeof root !== 'object') {
        return { ok: false, error: 'Artifact JSON root is not an object or array.' };
    }
    const tokenRe = /([^[.\]]+)|\[([^\]]+)\]/g;
    const segments = [];
    let m;
    while ((m = tokenRe.exec(pathStr)) !== null) {
        if (m[1]) {
            const key = m[1].trim();
            if (key === '$' || key === 'root')
                continue;
            segments.push({ kind: 'prop', key });
        }
        else if (m[2]) {
            const inner = m[2].trim().replace(/^['"]|['"]$/g, '');
            const sliceMatch = inner.match(/^(\d*):(\d*)$/);
            if (sliceMatch) {
                const start = sliceMatch[1] ? Number(sliceMatch[1]) : 0;
                const end = sliceMatch[2] ? Number(sliceMatch[2]) : undefined;
                segments.push({ kind: 'slice', start, end });
            }
            else if (/^-?\d+$/.test(inner)) {
                segments.push({ kind: 'index', index: Number(inner) });
            }
            else {
                segments.push({ kind: 'prop', key: inner });
            }
        }
    }
    let cur = root;
    for (let si = 0; si < segments.length; si += 1) {
        const seg = segments[si];
        if (cur === null || cur === undefined) {
            return { ok: false, error: `Path "${pathStr}" resolved to null/undefined before segment ${si + 1}.` };
        }
        if (seg.kind === 'prop') {
            if (typeof cur !== 'object') {
                return { ok: false, error: `Cannot access property "${seg.key}" on primitive value.` };
            }
            if (seg.key === '__proto__' || seg.key === 'constructor' || seg.key === 'prototype') {
                return { ok: false, error: `Forbidden prototype property "${seg.key}" at path "${pathStr}".` };
            }
            if (!Object.prototype.hasOwnProperty.call(cur, seg.key)) {
                // Convenience unwrap: if artifact wraps payload in `{ result: ... }`, fall through automatically on first prop
                if (si === 0 &&
                    Object.prototype.hasOwnProperty.call(cur, 'result') &&
                    cur.result &&
                    typeof cur.result === 'object' &&
                    Object.prototype.hasOwnProperty.call(cur.result, seg.key)) {
                    cur = cur.result[seg.key];
                    continue;
                }
                return { ok: false, error: `Property "${seg.key}" not found at path "${pathStr}".` };
            }
            cur = cur[seg.key];
        }
        else if (seg.kind === 'index') {
            if (!Array.isArray(cur)) {
                return { ok: false, error: `Index [${seg.index}] requires an array.` };
            }
            const idx = seg.index < 0 ? cur.length + seg.index : seg.index;
            if (idx < 0 || idx >= cur.length) {
                return { ok: false, error: `Index [${seg.index}] out of bounds (length ${cur.length}).` };
            }
            cur = cur[idx];
        }
        else if (seg.kind === 'slice') {
            if (!Array.isArray(cur)) {
                return { ok: false, error: `Slice [${seg.start}:${seg.end ?? ''}] requires an array.` };
            }
            cur = cur.slice(seg.start, seg.end);
        }
    }
    return { ok: true, value: cur };
}
export function sliceLinesWithRange(text, startLine, endLine) {
    const raw = String(text ?? '');
    if (!raw.length) {
        return { content: '', startLine: 0, endLine: 0, totalLines: 0 };
    }
    const lines = raw.split('\n');
    const totalLines = lines.length;
    const start = Math.max(1, Math.min(totalLines, Math.round(Number(startLine) || 1)));
    const hasExplicitEnd = endLine !== undefined && endLine !== null && Number.isFinite(Number(endLine));
    if (hasExplicitEnd && Number(endLine) <= 0) {
        return { content: '', startLine: start, endLine: 0, totalLines };
    }
    const defaultEnd = Math.min(totalLines, start + 199);
    const end = Math.max(start, Math.min(totalLines, Math.round(hasExplicitEnd ? Number(endLine) : defaultEnd)));
    const sliced = lines.slice(start - 1, end);
    return {
        content: sliced.join('\n'),
        startLine: start,
        endLine: end,
        totalLines,
    };
}
function isSafeRegexPattern(source) {
    if (!source || source.length > 120)
        return false;
    // Reject backreferences and lookarounds which enable exponential backtracking.
    if (/\\[1-9]|\\k<|\(\?[=!<]/.test(source))
        return false;
    const readRepeatingQuantifier = (idx) => {
        const ch = source[idx];
        if (ch === '+' || ch === '*') {
            let nextIdx = idx + 1;
            if (source[nextIdx] === '?' || source[nextIdx] === '+')
                nextIdx += 1;
            return { isRepeat: true, nextIdx };
        }
        if (ch === '{') {
            const m = source.slice(idx).match(/^\{(\d+)(?:,(\d*))?\}/);
            if (m) {
                const min = Number(m[1]);
                const hasComma = m[2] !== undefined;
                const max = m[2] === '' ? Infinity : hasComma ? Number(m[2]) : min;
                let nextIdx = idx + m[0].length;
                if (source[nextIdx] === '?' || source[nextIdx] === '+')
                    nextIdx += 1;
                return { isRepeat: max > 1 || min > 1, nextIdx };
            }
        }
        return { isRepeat: false, nextIdx: idx };
    };
    const stack = [{ hasRepeatQuantifier: false, hasAlternation: false }];
    let inCharClass = false;
    let wildcardRepeatCount = 0;
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (ch === '\\') {
            i += 1;
            continue;
        }
        if (inCharClass) {
            if (ch === ']')
                inCharClass = false;
            continue;
        }
        if (ch === '[') {
            inCharClass = true;
            continue;
        }
        if (ch === '(') {
            stack.push({ hasRepeatQuantifier: false, hasAlternation: false });
            continue;
        }
        if (ch === ')') {
            if (stack.length <= 1)
                return false;
            const frame = stack.pop();
            const quant = readRepeatingQuantifier(i + 1);
            if (quant.isRepeat) {
                if (frame.hasRepeatQuantifier || frame.hasAlternation)
                    return false;
                const parent = stack[stack.length - 1];
                parent.hasRepeatQuantifier = true;
                i = quant.nextIdx - 1;
            }
            else if (frame.hasRepeatQuantifier) {
                stack[stack.length - 1].hasRepeatQuantifier = true;
            }
            continue;
        }
        if (ch === '|') {
            stack[stack.length - 1].hasAlternation = true;
            continue;
        }
        if (ch === '.') {
            const quant = readRepeatingQuantifier(i + 1);
            if (quant.isRepeat) {
                wildcardRepeatCount += 1;
                if (wildcardRepeatCount > 2)
                    return false;
                stack[stack.length - 1].hasRepeatQuantifier = true;
                i = quant.nextIdx - 1;
            }
            continue;
        }
        if (ch === '+' || ch === '*' || ch === '{') {
            const quant = readRepeatingQuantifier(i);
            if (quant.nextIdx > i) {
                // Reject stacked quantifiers directly on the same atom (e.g. a++, a*+, a**).
                const after = source[quant.nextIdx];
                if (after === '+' || after === '*' || after === '{')
                    return false;
                if (quant.isRepeat) {
                    stack[stack.length - 1].hasRepeatQuantifier = true;
                }
                i = quant.nextIdx - 1;
            }
        }
    }
    return !inCharClass && stack.length === 1;
}
export function filterLinesByPattern(text, pattern, { contextLines = 2, maxMatches = 40 } = {}) {
    const lines = String(text || '').split('\n');
    const totalLines = lines.length;
    const rawPat = String(pattern || '').trim().slice(0, 160);
    if (!rawPat) {
        return { content: '', matchCount: 0, totalLines };
    }
    let matcher;
    const regexMatch = rawPat.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexMatch && isSafeRegexPattern(regexMatch[1])) {
        try {
            const flags = regexMatch[2].replace(/[gy]/g, '');
            const re = new RegExp(regexMatch[1], flags || 'i');
            matcher = (line) => re.test(line);
        }
        catch {
            const low = rawPat.toLowerCase();
            matcher = (line) => line.toLowerCase().includes(low);
        }
    }
    else {
        const low = rawPat.toLowerCase();
        matcher = (line) => line.toLowerCase().includes(low);
    }
    const rawMax = Number(maxMatches);
    const limit = Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : 40;
    if (limit === 0) {
        return { content: '', matchCount: 0, totalLines };
    }
    const matchedLineNums = [];
    for (let i = 0; i < lines.length; i += 1) {
        if (matcher(lines[i])) {
            matchedLineNums.push(i);
            if (matchedLineNums.length >= limit)
                break;
        }
    }
    if (!matchedLineNums.length) {
        return { content: '', matchCount: 0, totalLines };
    }
    const keep = new Set();
    const rawCtx = Number(contextLines);
    const ctx = Number.isFinite(rawCtx) ? Math.max(0, Math.min(4, Math.floor(rawCtx))) : 2;
    for (const idx of matchedLineNums) {
        for (let k = Math.max(0, idx - ctx); k <= Math.min(lines.length - 1, idx + ctx); k += 1) {
            keep.add(k);
        }
    }
    const sorted = Array.from(keep).sort((a, b) => a - b);
    const outLines = [];
    let prev = -2;
    for (const idx of sorted) {
        if (prev >= 0 && idx > prev + 1) {
            outLines.push('...');
        }
        outLines.push(`${idx + 1}: ${lines[idx]}`);
        prev = idx;
    }
    return {
        content: outLines.join('\n'),
        matchCount: matchedLineNums.length,
        totalLines,
    };
}
/**
 * One-step on-demand DTOC restoration handler (`restore_tool_output`).
 * Resolves `placeholderId` or `artifactId`, enforces CaMeL quarantine fail-closed,
 * fetches raw artifact content, applies optional targeted extraction, and updates
 * `dtocState` restoration telemetry.
 */
export async function resolveDtocRestoration({ dtocState = null, args = {}, fetchArtifactFn, capabilityVars = {}, runId = '', currentRound = 0, }) {
    const state = normalizeDtocState(dtocState);
    const rawPid = clampCleanStr(args?.placeholderId || '', 64);
    const rawArtId = clampCleanStr(args?.artifactId || '', 96);
    let record = null;
    if (rawPid && state.entries[rawPid]) {
        record = state.entries[rawPid];
    }
    else if (rawArtId && state.artifactToPlaceholder[rawArtId]) {
        record = state.entries[state.artifactToPlaceholder[rawArtId]] || null;
    }
    const targetArtifactId = rawArtId || record?.artifactId || '';
    const targetPlaceholderId = rawPid || record?.placeholderId || '';
    if (!targetArtifactId) {
        return {
            ok: false,
            placeholderId: targetPlaceholderId,
            artifactId: '',
            dtocState: state,
            error: rawPid
                ? `Placeholder "${rawPid}" was not found in active DTOC state. Provide a valid placeholderId or artifactId.`
                : 'Either placeholderId or artifactId is required.',
        };
    }
    // CaMeL quarantine check (fail-closed)
    const capGuard = guardQuarantinedArtifactRead({
        artifactId: targetArtifactId,
        capabilityVars,
    });
    if (capGuard.blocked) {
        return {
            ...(capGuard.result || {}),
            ok: false,
            blocked: true,
            quarantined: true,
            placeholderId: targetPlaceholderId,
            artifactId: targetArtifactId,
            dtocState: state,
        };
    }
    if (typeof fetchArtifactFn !== 'function') {
        return {
            ok: false,
            placeholderId: targetPlaceholderId,
            artifactId: targetArtifactId,
            dtocState: state,
            error: 'Artifact store reader is not configured.',
        };
    }
    const jsonPath = String(args?.jsonPath || '').trim();
    const pattern = String(args?.pattern || '').trim();
    const hasLineRange = args?.startLine !== undefined || args?.endLine !== undefined;
    const needsFullScan = Boolean(jsonPath || pattern || hasLineRange);
    const requestedOffset = Math.max(0, Math.round(Number(args?.offsetChars) || 0));
    const requestedMax = Math.max(256, Math.min(MAX_DTOC_RESTORE_CHARS, Math.round(Number(args?.maxChars) || DEFAULT_DTOC_RESTORE_MAX_CHARS)));
    const artRes = await fetchArtifactFn(targetArtifactId, {
        runId: String(runId || record?.runId || ''),
        offsetChars: needsFullScan ? 0 : requestedOffset,
        maxChars: needsFullScan ? MAX_DTOC_FETCH_BYTES : requestedMax,
        allowLargeSlice: true,
    });
    if (!artRes || !artRes.ok) {
        return {
            ok: false,
            placeholderId: targetPlaceholderId,
            artifactId: targetArtifactId,
            dtocState: state,
            error: String(artRes?.error || `Artifact "${targetArtifactId}" not found.`),
        };
    }
    const rawContent = String(artRes.content || '');
    let restoredContent = rawContent;
    let mode = artRes.hasMore ? 'char_slice' : 'full';
    let hasMore = Boolean(artRes.hasMore);
    let nextOffsetChars = artRes.nextOffsetChars ?? null;
    let extraMeta = {};
    if (jsonPath) {
        const jpRes = extractJsonPathValue(rawContent, jsonPath);
        if (!jpRes.ok) {
            return {
                ok: false,
                placeholderId: targetPlaceholderId,
                artifactId: targetArtifactId,
                dtocState: state,
                error: jpRes.error || `Failed to extract jsonPath "${jsonPath}"`,
            };
        }
        const serializedVal = typeof jpRes.value === 'string'
            ? jpRes.value
            : JSON.stringify(jpRes.value, null, 2);
        restoredContent = serializedVal.slice(0, requestedMax);
        hasMore = serializedVal.length > requestedMax;
        nextOffsetChars = hasMore ? requestedMax : null;
        mode = 'json_path';
        extraMeta = { jsonPath, extractedChars: serializedVal.length };
    }
    else if (hasLineRange) {
        const lr = sliceLinesWithRange(rawContent, args?.startLine, args?.endLine);
        restoredContent = lr.content.slice(0, requestedMax);
        hasMore = lr.content.length > requestedMax;
        nextOffsetChars = hasMore ? requestedMax : null;
        mode = 'line_range';
        extraMeta = { startLine: lr.startLine, endLine: lr.endLine, totalLines: lr.totalLines };
    }
    else if (pattern) {
        const pat = filterLinesByPattern(rawContent, pattern);
        restoredContent = pat.content.slice(0, requestedMax);
        hasMore = pat.content.length > requestedMax;
        nextOffsetChars = hasMore ? requestedMax : null;
        mode = 'pattern';
        extraMeta = { pattern, matchCount: pat.matchCount, totalLines: pat.totalLines };
    }
    const totalLines = rawContent ? rawContent.split('\n').length : (record?.lineCount || 0);
    const rehydrate = args?.rehydrateIntoContext !== false;
    let nextState = state;
    const resolvedPid = targetPlaceholderId || computeDtocPlaceholderId({
        workspaceId: record?.workspaceId || 'default',
        toolName: String(artRes.toolName || record?.toolName || 'tool'),
        contentHash: String(record?.contentHash || targetArtifactId),
        round: record?.round || 0,
        turnIdx: record?.turnIdx || 0,
    });
    if (record && rehydrate) {
        const updatedRec = {
            ...record,
            status: 'restored',
            restoredCount: (record.restoredCount || 0) + 1,
            lastRestoredRound: Math.max(0, Math.round(Number(currentRound) || 0)),
            restoredAt: new Date().toISOString(),
        };
        nextState = upsertDtocRecord(state, updatedRec);
    }
    else if (!record && rehydrate) {
        const structure = analyzeToolOutputStructure(rawContent);
        const synthesizedRec = normalizeDtocRecord({
            placeholderId: resolvedPid,
            artifactId: targetArtifactId,
            runId: String(runId || artRes.runId || ''),
            toolName: String(artRes.toolName || 'tool'),
            format: structure.format,
            bytes: Number(artRes.totalBytes || rawContent.length),
            placeholderBytes: 180,
            lineCount: structure.lineCount,
            shapeSummary: structure.shapeSummary,
            status: 'restored',
            restoredCount: 1,
            lastRestoredRound: Math.max(0, Math.round(Number(currentRound) || 0)),
            restoredAt: new Date().toISOString(),
            confidentiality: artRes.confidentiality || 'internal',
            integrity: artRes.integrity || 'trusted_internal',
        });
        if (synthesizedRec) {
            nextState = upsertDtocRecord(state, synthesizedRec);
        }
    }
    return {
        ok: true,
        restored: true,
        restoredComplete: !hasMore && (mode === 'full' || mode === 'json_path'),
        mode,
        placeholderId: resolvedPid,
        artifactId: targetArtifactId,
        toolName: String(artRes.toolName || record?.toolName || ''),
        argsDigest: record?.argsDigest || '',
        totalBytes: Number(artRes.totalBytes || rawContent.length),
        totalLines,
        offsetChars: needsFullScan ? 0 : requestedOffset,
        returnedChars: restoredContent.length,
        hasMore,
        nextOffsetChars,
        content: restoredContent,
        confidentiality: artRes.confidentiality || record?.confidentiality || 'internal',
        integrity: artRes.integrity || record?.integrity || 'trusted_internal',
        ifcLabel: artRes.ifcLabel || {
            confidentiality: artRes.confidentiality || record?.confidentiality || 'internal',
            integrity: artRes.integrity || record?.integrity || 'trusted_internal',
        },
        ...extraMeta,
        dtocState: nextState,
    };
}
/**
 * Loop compaction primitives, repeat-call guard, artifact offloading, and rolling summary helpers.
 */
//# sourceMappingURL=dtoc-placeholders.js.map