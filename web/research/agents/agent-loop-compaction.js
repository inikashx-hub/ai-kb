/**
 * Loop compaction primitives, repeat-call guard, artifact offloading, and rolling summary helpers.
 */
import { DEFAULT_MAX_RUN_STEPS } from './run-state.js';
import { appendRopeItem, computeRopeStats, concatRopes, createRopeStore, fromArrayToRope, ropeToArray, splitRope, } from '../data/hashrope.js';
import { concatSequences, createPersistentSequence, isPersistentSequence, isTransientSequence, splitSequence, } from '../data/transient-seq.js';
import { computeContentAddressedArtifactId, computeContentHashKey, } from '../data/persistent-thunk.js';
import { classifySourceIfcLabel } from '../security/fides-ifc.js';
export const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export const DEFAULT_REPEAT_THRESHOLD = 3;
export const DEFAULT_WORKER_SLICE_ROUNDS = 2;
export const DEFAULT_WORKER_ALARM_DELAY_MS = 50;
export const DEFAULT_OFFLOAD_THRESHOLD_BYTES = 8192;
export const DEFAULT_COMPACTION_TURN_THRESHOLD = 28;
export const DEFAULT_COMPACTION_BYTE_THRESHOLD = 96_000;
export const DEFAULT_COMPACTION_RECENT_TURNS = 10;
export const DEFAULT_COMPACTION_MODEL = 'gemini-3.5-flash-lite';
export const COMPACTION_FALLBACK_MODEL = 'gemini-4-hydrogen';
export const FREE_COMPACTION_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
];
export const DEFAULT_COMPACTION_TIMEOUT_MS = 50_000;
export const DEFAULT_MAX_CONTEXT_INPUT_TOKENS = 48_000;
export const READ_RUN_ARTIFACT_DECLARATION = {
    name: 'read_run_artifact',
    description: 'Read an offloaded large tool output stored as a run artifact (`[[OFFLOAD:artifactId ...]]`) when you need verbatim details beyond the inline digest.',
    parameters: {
        type: 'OBJECT',
        properties: {
            artifactId: { type: 'STRING', description: 'The artifactId shown inside [[OFFLOAD:artifactId ...]]' },
            offsetChars: { type: 'INTEGER', description: 'Character offset to start reading from (default 0)' },
            maxChars: { type: 'INTEGER', description: 'Maximum characters to return per page (default 8000, max 20000)' },
        },
        required: ['artifactId'],
    },
};
export const DECLASSIFY_RUN_ARTIFACT_DECLARATION = {
    name: 'declassify_run_artifact',
    description: 'Create a redacted, safe-to-egress summary artifact (`artdecl_*`) from a confidential run artifact or text snippet before passing summaries into external network or messaging sinks.',
    parameters: {
        type: 'OBJECT',
        properties: {
            artifactId: { type: 'STRING', description: 'Optional confidential source artifactId (or omit when providing summary text directly)' },
            summary: { type: 'STRING', description: 'Concise factual summary text to redact and declassify for safe external egress' },
            targetConfidentiality: { type: 'STRING', description: 'Target confidentiality level: external_connector or public (default external_connector)' },
            reason: { type: 'STRING', description: 'Short justification explaining why this redacted summary is safe to release' },
        },
        required: ['reason'],
    },
};
export { DEFAULT_MAX_RUN_STEPS };
/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export function stableJsonArgs(value, { maxStringLen = 2000, maxDepth = 8 } = {}, depth = 0) {
    if (value === null || value === undefined)
        return 'null';
    const t = typeof value;
    if (t === 'boolean' || t === 'number') {
        return Number.isFinite(value) || t === 'boolean' ? JSON.stringify(value) : 'null';
    }
    if (t === 'string') {
        const trimmed = value.length > maxStringLen ? value.slice(0, maxStringLen) : value;
        return JSON.stringify(trimmed);
    }
    if (depth >= maxDepth) {
        return JSON.stringify(String(value).slice(0, 200));
    }
    if (Array.isArray(value)) {
        const parts = value.slice(0, 64).map(item => stableJsonArgs(item, { maxStringLen, maxDepth }, depth + 1));
        return `[${parts.join(',')}]`;
    }
    if (t === 'object') {
        const keys = Object.keys(value)
            .filter(k => value[k] !== undefined)
            .sort();
        const parts = [];
        for (const k of keys.slice(0, 64)) {
            parts.push(`${JSON.stringify(k)}:${stableJsonArgs(value[k], { maxStringLen, maxDepth }, depth + 1)}`);
        }
        return `{${parts.join(',')}}`;
    }
    return JSON.stringify(String(value).slice(0, 200));
}
export function buildToolCallSignature(toolName = '', args = {}) {
    const name = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' ? args : {};
    return `${name}:${stableJsonArgs(safeArgs)}`;
}
export function normalizeRepeatHistory(rawHistory = [], windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS) {
    const cap = Math.max(1, Math.min(10, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
    if (!Array.isArray(rawHistory))
        return [];
    return rawHistory
        .slice(-cap)
        .map(roundSigs => Array.isArray(roundSigs)
        ? roundSigs.map(s => String(s || '').slice(0, 4200)).filter(Boolean).slice(0, 16)
        : [])
        .filter(arr => arr.length > 0);
}
/**
 * Inspect whether any `(toolName, stableJsonArgs)` in `calls` has repeated
 * consecutively across the sliding window of the last `windowRounds` rounds.
 */
export function evaluateRepeatToolCalls({ history = [], calls = [], windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS, threshold = DEFAULT_REPEAT_THRESHOLD, } = {}) {
    const win = Math.max(2, Math.min(8, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
    const reqCount = Math.max(2, Math.min(win, Number(threshold) || DEFAULT_REPEAT_THRESHOLD));
    const prevHistory = normalizeRepeatHistory(history, win);
    const currentSigs = [];
    const toolNameBySig = new Map();
    for (const fc of Array.isArray(calls) ? calls : []) {
        const toolName = String(fc?.name || fc?.toolName || '').trim();
        if (!toolName)
            continue;
        const sig = buildToolCallSignature(toolName, fc?.args || {});
        currentSigs.push(sig);
        toolNameBySig.set(sig, toolName);
    }
    const nextHistory = [...prevHistory, Array.from(new Set(currentSigs))].slice(-win);
    const counts = new Map();
    for (const roundSet of nextHistory) {
        for (const sig of new Set(roundSet)) {
            counts.set(sig, (counts.get(sig) || 0) + 1);
        }
    }
    let matchedSig = '';
    let matchedCount = 0;
    for (const sig of currentSigs) {
        const count = counts.get(sig) || 0;
        if (count >= reqCount && count > matchedCount) {
            matchedSig = sig;
            matchedCount = count;
        }
    }
    if (!matchedSig) {
        return {
            repeated: false,
            toolName: '',
            signature: '',
            count: 0,
            nextHistory,
            promptMessage: '',
        };
    }
    const toolName = toolNameBySig.get(matchedSig) || matchedSig.split(':')[0] || 'tool';
    return {
        repeated: true,
        toolName,
        signature: matchedSig,
        count: matchedCount,
        nextHistory,
        promptMessage: `Stopped repeated loop: "${toolName}" was invoked with identical arguments across ${matchedCount} consecutive rounds. Review the last error/output or provide updated instructions before retrying.`,
    };
}
export function createRepeatCallDetector({ windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS, threshold = DEFAULT_REPEAT_THRESHOLD, initialHistory = [], } = {}) {
    let history = normalizeRepeatHistory(initialHistory, windowRounds);
    return {
        checkAndRecord(calls = []) {
            const verdict = evaluateRepeatToolCalls({ history, calls, windowRounds, threshold });
            history = verdict.nextHistory;
            return verdict;
        },
        getHistory() {
            return history.map(r => [...r]);
        },
    };
}
function compactContentParts(parts = []) {
    if (!Array.isArray(parts))
        return [];
    return parts.map(p => {
        if (!p || typeof p !== 'object')
            return {};
        const out = {};
        if (typeof p.text === 'string')
            out.text = p.text.slice(0, 24000);
        if (p.functionCall)
            out.functionCall = { ...p.functionCall };
        if (p.functionResponse)
            out.functionResponse = { ...p.functionResponse };
        if (p.thoughtSignature)
            out.thoughtSignature = p.thoughtSignature;
        if (p.thought !== undefined)
            out.thought = p.thought;
        return out;
    });
}
export function compactLoopContents(loopContents = [], maxTurns = 36) {
    if (Array.isArray(loopContents)) {
        return loopContents.slice(-Math.max(4, Number(maxTurns) || 36)).map(c => ({
            role: String(c?.role || 'user'),
            parts: compactContentParts(c?.parts || []),
        }));
    }
    if (loopContents && typeof loopContents === 'object' && Array.isArray(loopContents.messages)) {
        return {
            ...loopContents,
            messages: loopContents.messages.slice(-Math.max(4, Number(maxTurns) || 36)).map((c) => ({
                role: String(c?.role || 'user'),
                parts: compactContentParts(c?.parts || []),
            })),
        };
    }
    return [];
}
export function estimateTextTokens(text = '') {
    const s = String(text || '');
    if (!s)
        return 0;
    return Math.max(1, Math.ceil(s.length / 3.8));
}
export function estimateTurnTokens(turn = {}) {
    if (!turn || typeof turn !== 'object')
        return 0;
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    let tokens = 12;
    for (const part of parts) {
        if (!part || typeof part !== 'object')
            continue;
        if (typeof part.text === 'string') {
            tokens += estimateTextTokens(part.text);
        }
        else if (part.functionCall) {
            try {
                tokens += estimateTextTokens(JSON.stringify(part.functionCall));
            }
            catch {
                tokens += 64;
            }
        }
        else if (part.functionResponse) {
            try {
                tokens += estimateTextTokens(JSON.stringify(part.functionResponse));
            }
            catch {
                tokens += 128;
            }
        }
        else {
            tokens += 16;
        }
    }
    return tokens;
}
export function unwrapMessagesContainer(loopContents = []) {
    if (isPersistentSequence(loopContents) || isTransientSequence(loopContents)) {
        return {
            isWrapped: false,
            container: null,
            messages: loopContents.toArray(),
            seq: isTransientSequence(loopContents) ? loopContents.snapshot() : loopContents,
        };
    }
    if (Array.isArray(loopContents)) {
        return {
            isWrapped: false,
            container: null,
            messages: loopContents,
            seq: null,
        };
    }
    if (loopContents && typeof loopContents === 'object' && Array.isArray(loopContents.messages)) {
        return {
            isWrapped: true,
            container: loopContents,
            messages: loopContents.messages,
            seq: null,
        };
    }
    if (loopContents && typeof loopContents === 'object' && (isPersistentSequence(loopContents.messages) || isTransientSequence(loopContents.messages))) {
        const seq = isTransientSequence(loopContents.messages)
            ? loopContents.messages.snapshot()
            : loopContents.messages;
        return {
            isWrapped: true,
            container: loopContents,
            messages: seq.toArray(),
            seq,
        };
    }
    return {
        isWrapped: false,
        container: null,
        messages: [],
        seq: null,
    };
}
export function wrapMessagesContainer(messages, { isWrapped, container }) {
    return isWrapped ? { ...container, messages } : messages;
}
export function estimateLoopContentsBytes(loopContents = []) {
    const { messages } = unwrapMessagesContainer(loopContents);
    let total = 0;
    for (const turn of messages) {
        if (!turn || typeof turn !== 'object')
            continue;
        try {
            total += JSON.stringify(turn).length;
        }
        catch {
            total += 512;
        }
    }
    return total;
}
function makeOffloadMarker(artifactId, bytes) {
    return `[[OFFLOAD:${artifactId} | ${bytes} bytes | call read_run_artifact("${artifactId}") to inspect full output]]`;
}
function defaultArtifactIdGen(prefix = 'art') {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
/**
 * Offload tool outputs / large turn parts exceeding `thresholdBytes` into externalizable
 * artifact records and replace inline payloads with head+tail digests + `[[OFFLOAD:...]]`.
 */
export function offloadLargeToolOutputs(loopContents = [], { thresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, runId = '', workspaceId = 'default', nextIdFn = null, contentAddressed = true, } = {}) {
    const capBytes = Math.max(1024, Number(thresholdBytes) || DEFAULT_OFFLOAD_THRESHOLD_BYTES);
    const { isWrapped, container, messages } = unwrapMessagesContainer(loopContents);
    const artifacts = [];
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
                if (serialized.includes('[[OFFLOAD:'))
                    return part;
                if (serialized.length <= capBytes)
                    return part;
                const toolName = String(part.functionResponse.name || 'tool');
                const contentHash = computeContentHashKey(toolName, serialized);
                const artifactId = typeof nextIdFn === 'function'
                    ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
                    : contentAddressed !== false
                        ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
                        : defaultArtifactIdGen('art');
                const head = serialized.slice(0, 800);
                const tail = serialized.slice(-400);
                const marker = makeOffloadMarker(artifactId, serialized.length);
                const preview = `${head}\n... ${marker} ...\n${tail}`;
                const existingResult = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object' ? resp.result : null;
                const compactMeta = {};
                if (existingResult) {
                    for (const k of ['ok', 'error', 'url', 'title', 'language', 'durationMs', 'path', 'runtime', 'denied']) {
                        if (existingResult[k] !== undefined)
                            compactMeta[k] = existingResult[k];
                    }
                }
                const ifcLbl = classifySourceIfcLabel(toolName);
                artifacts.push({
                    artifactId,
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
                savedBytes += Math.max(0, serialized.length - preview.length);
                turnMutated = true;
                return {
                    ...part,
                    functionResponse: {
                        ...part.functionResponse,
                        response: {
                            result: {
                                ...compactMeta,
                                offloaded: true,
                                artifactId,
                                contentHash,
                                bytes: serialized.length,
                                preview,
                            },
                        },
                    },
                };
            }
            if (typeof part.text === 'string' && !part.text.includes('[[OFFLOAD:') && part.text.length > capBytes * 2) {
                const serialized = part.text;
                const toolName = String(turn.role || 'message');
                const contentHash = computeContentHashKey(toolName, serialized);
                const artifactId = typeof nextIdFn === 'function'
                    ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
                    : contentAddressed !== false
                        ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
                        : defaultArtifactIdGen('art');
                const marker = makeOffloadMarker(artifactId, serialized.length);
                const stub = `${serialized.slice(0, 1200)}\n... ${marker} ...\n${serialized.slice(-400)}`;
                const ifcLbl = { confidentiality: 'internal', integrity: 'trusted_internal' };
                artifacts.push({
                    artifactId,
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
                savedBytes += Math.max(0, serialized.length - stub.length);
                turnMutated = true;
                return { ...part, text: stub };
            }
            return part;
        });
        return turnMutated ? { ...turn, parts: nextParts } : turn;
    });
    return {
        contents: wrapMessagesContainer(updatedMessages, { isWrapped, container }),
        artifacts,
        offloadedCount: artifacts.length,
        savedBytes,
    };
}
export function shouldCompactLoopHistory(loopContents = [], { turnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, byteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, } = {}) {
    const { messages } = unwrapMessagesContainer(loopContents);
    const turnCount = messages.length;
    const totalBytes = estimateLoopContentsBytes(messages);
    const maxTurns = Math.max(8, Number(turnThreshold) || DEFAULT_COMPACTION_TURN_THRESHOLD);
    const maxBytes = Math.max(12_000, Number(byteThreshold) || DEFAULT_COMPACTION_BYTE_THRESHOLD);
    if (turnCount > maxTurns) {
        return { shouldCompact: true, turnCount, totalBytes, reason: 'turn_threshold' };
    }
    if (totalBytes > maxBytes && turnCount > 6) {
        return { shouldCompact: true, turnCount, totalBytes, reason: 'byte_threshold' };
    }
    return { shouldCompact: false, turnCount, totalBytes, reason: 'within_budget' };
}
function summarizeTurnPartsPlain(turn = {}) {
    const role = String(turn?.role || 'user');
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const snippets = [];
    for (const p of parts) {
        if (!p || typeof p !== 'object')
            continue;
        if (typeof p.text === 'string' && p.text.trim()) {
            snippets.push(p.text.replace(/\s+/g, ' ').trim().slice(0, 500));
        }
        else if (p.functionCall?.name) {
            snippets.push(`call:${p.functionCall.name}(${stableJsonArgs(p.functionCall.args || {}, { maxStringLen: 160 })})`);
        }
        else if (p.functionResponse?.name) {
            let body = '';
            try {
                body = JSON.stringify(p.functionResponse.response ?? {});
            }
            catch {
                body = String(p.functionResponse.response || '');
            }
            snippets.push(`result:${p.functionResponse.name}=>${body.replace(/\s+/g, ' ').slice(0, 360)}`);
        }
    }
    return `[${role}] ${snippets.join(' | ').slice(0, 900)}`;
}
export function buildRollingSummaryPrompt({ previousSummary = '', middleTurns = [] } = {}) {
    const lines = (Array.isArray(middleTurns) ? middleTurns : []).map(summarizeTurnPartsPlain).filter(Boolean);
    return [
        'Update the compact rolling <session-summary> for an ongoing multi-step AI agent run.',
        'Preserve ONLY factual state needed to continue without losing progress:',
        '- Primary user goal and active constraints',
        '- Completed tool actions, verified facts, file paths, artifact IDs (`[[OFFLOAD:...]]`), URLs, and citation keys `[S#]`',
        '- Unresolved errors, blockers, or pending sub-tasks',
        'Be concise (max 350 words). Output ONLY plain text inside a single `<session-summary>...</session-summary>` block.',
        previousSummary ? `\nPrevious Summary:\n${String(previousSummary).trim().slice(0, 4000)}` : '',
        `\nNew Turns To Fold In (${lines.length}):\n${lines.join('\n').slice(0, 18000)}`,
    ].filter(Boolean).join('\n');
}
export function buildDeterministicFallbackSummary({ previousSummary = '', middleTurns = [] } = {}) {
    const prevClean = String(previousSummary || '')
        .replace(/^<session-summary>\s*/i, '')
        .replace(/\s*<\/session-summary>$/i, '')
        .trim();
    const lines = (Array.isArray(middleTurns) ? middleTurns : [])
        .slice(-14)
        .map(summarizeTurnPartsPlain)
        .filter(Boolean);
    const merged = [
        prevClean ? `Prior context:\n${prevClean.slice(0, 1800)}` : '',
        lines.length ? `Earlier steps (${middleTurns.length} turns):\n- ${lines.join('\n- ')}` : '',
    ].filter(Boolean).join('\n\n');
    return `<session-summary>\n${merged.slice(0, 3600)}\n</session-summary>`;
}
/**
 * Replace middle turns with a single rolling `<session-summary>` anchor while keeping the
 * opening user prompt and the most recent `keepRecentTurns` turns verbatim.
 */
export function applyRollingCompaction({ contents = [], contentsSeq = null, previousSummary = '', summaryText = '', keepRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, ropeStore = null, ropeRootHash = '', } = {}) {
    const { isWrapped, container, messages, seq: unwrappedSeq } = unwrapMessagesContainer(contents);
    const activeSeq = contentsSeq
        ? (isTransientSequence(contentsSeq) ? contentsSeq.snapshot() : contentsSeq)
        : (unwrappedSeq || createPersistentSequence(messages));
    const store = ropeStore || createRopeStore();
    const activeRoot = ropeRootHash && store.get(ropeRootHash)
        ? ropeRootHash
        : fromArrayToRope(store, messages);
    const recentCap = Math.max(4, Math.min(24, Number(keepRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS));
    if (messages.length <= recentCap + 2) {
        return {
            contents: wrapMessagesContainer(messages, { isWrapped, container }),
            contentsSeq: activeSeq,
            transientStats: activeSeq.getStats(),
            compacted: false,
            compactionSummary: previousSummary || '',
            foldedTurnCount: 0,
            ropeStore: store,
            ropeRootHash: activeRoot,
            hashropeStats: computeRopeStats(store, activeRoot, { mode: 'dual_write' }),
        };
    }
    let cutIdx = Math.max(1, messages.length - recentCap);
    while (cutIdx > 1) {
        const firstKept = messages[cutIdx];
        const hasFnResp = Array.isArray(firstKept?.parts) && firstKept.parts.some((p) => Boolean(p?.functionResponse));
        if (hasFnResp) {
            cutIdx -= 1;
        }
        else {
            break;
        }
    }
    if (cutIdx <= 1) {
        return {
            contents: wrapMessagesContainer(messages, { isWrapped, container }),
            contentsSeq: activeSeq,
            transientStats: activeSeq.getStats(),
            compacted: false,
            compactionSummary: previousSummary || '',
            foldedTurnCount: 0,
            ropeStore: store,
            ropeRootHash: activeRoot,
            hashropeStats: computeRopeStats(store, activeRoot, { mode: 'dual_write' }),
        };
    }
    const { left: headSeq, right: tailSeq } = splitSequence(activeSeq, cutIdx);
    const { leftHash: headRopeHash, rightHash: tailRopeHash } = splitRope(store, activeRoot, cutIdx);
    const rawHeadTurns = headSeq ? headSeq.toArray() : (headRopeHash ? ropeToArray(store, headRopeHash) : messages.slice(0, cutIdx));
    const tailTurns = tailSeq ? tailSeq.toArray() : (tailRopeHash ? ropeToArray(store, tailRopeHash) : messages.slice(cutIdx));
    const headTurns = rawHeadTurns.filter((t) => !(Array.isArray(t?.parts) && typeof t.parts[0]?.text === 'string' && (t.parts[0].text.startsWith('<session-summary>') || t.parts[0].text === 'Continuing task from compacted session state.')));
    const firstGoalTurn = headTurns[0] && headTurns[0].role === 'user' ? headTurns[0] : null;
    const middleTurns = firstGoalTurn ? headTurns.slice(1) : headTurns;
    const cleanSummary = String(summaryText || '').trim();
    const normalizedSummary = cleanSummary
        ? (cleanSummary.includes('<session-summary>') ? cleanSummary : `<session-summary>\n${cleanSummary}\n</session-summary>`)
        : buildDeterministicFallbackSummary({ previousSummary, middleTurns });
    let prefixRopeHash = '';
    const prefixMessages = [];
    if (firstGoalTurn) {
        prefixMessages.push(firstGoalTurn);
        prefixRopeHash = appendRopeItem(store, prefixRopeHash, firstGoalTurn);
    }
    if (tailTurns[0]?.role === 'model') {
        if (firstGoalTurn) {
            const bridgeTurn = {
                role: 'model',
                parts: [{ text: 'Continuing task from compacted session state.' }],
            };
            prefixMessages.push(bridgeTurn);
            prefixRopeHash = appendRopeItem(store, prefixRopeHash, bridgeTurn);
        }
        const summaryTurn = {
            role: 'user',
            parts: [{ text: `${normalizedSummary}` }],
        };
        prefixMessages.push(summaryTurn);
        prefixRopeHash = appendRopeItem(store, prefixRopeHash, summaryTurn);
    }
    else {
        const summaryTurn = {
            role: 'model',
            parts: [{ text: `${normalizedSummary}` }],
        };
        prefixMessages.push(summaryTurn);
        prefixRopeHash = appendRopeItem(store, prefixRopeHash, summaryTurn);
    }
    const nextSeq = concatSequences(createPersistentSequence(prefixMessages), tailSeq);
    const nextRootHash = concatRopes(store, prefixRopeHash, tailRopeHash);
    const nextMessages = nextSeq.toArray();
    return {
        contents: wrapMessagesContainer(nextMessages, { isWrapped, container }),
        contentsSeq: nextSeq,
        transientStats: nextSeq.getStats(),
        compacted: true,
        compactionSummary: normalizedSummary,
        foldedTurnCount: middleTurns.length,
        ropeStore: store,
        ropeRootHash: nextRootHash,
        hashropeStats: computeRopeStats(store, nextRootHash, { parentRootHash: activeRoot, mode: 'dual_write' }),
    };
}
//# sourceMappingURL=agent-loop-compaction.js.map