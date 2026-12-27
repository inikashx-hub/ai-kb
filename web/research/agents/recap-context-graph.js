/**
 * ReCAP: Persistent Context Graphs for Efficient Memory Compaction in LLM Agents
 * (arXiv:2609.40118)
 */
import { canonicalStringify, formatHash61Hex, hashString61, } from '../data/hashrope.js';
import { COMPRESSION_PARTITIONS, classifyTurnCompressionPartition, computeIsolatedCompressionBudgets, sanitizeUntrustedCompressionSnippet, } from '../security/coma-budget.js';
export const RECAP_GRAPH_VERSION = 1;
export const DEFAULT_RECAP_MAX_NODES = 240;
export const DEFAULT_RECAP_MAX_EDGES = 960;
export const RECAP_EDGE_TYPES = Object.freeze({
    CALL_RESPONSE: 'call_response',
    ERROR_REPAIR: 'error_repair',
    ARTIFACT_REF: 'artifact_ref',
    FILE_RESOURCE: 'file_resource',
    GOAL_ANCHOR: 'goal_anchor',
    STEP_CORRESPONDENCE: 'step_correspondence',
});
export const RECAP_NODE_KINDS = Object.freeze({
    GOAL: 'goal',
    USER_FOLLOWUP: 'user_followup',
    REASONING: 'reasoning',
    TOOL_CALL: 'tool_call',
    TOOL_RESPONSE: 'tool_response',
    ERROR_RESPONSE: 'error_response',
    REPAIR_CALL: 'repair_call',
    REPAIR_RESPONSE: 'repair_response',
    ARTIFACT_OFFLOAD: 'artifact_offload',
    SUMMARY_ANCHOR: 'summary_anchor',
});
const STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'have',
    'will', 'are', 'was', 'were', 'been', 'being', 'not', 'but', 'can', 'could',
    'should', 'would', 'about', 'what', 'when', 'where', 'which', 'how', 'why',
    'all', 'any', 'each', 'more', 'most', 'some', 'such', 'only', 'then', 'than',
    'also', 'just', 'like', 'make', 'made', 'use', 'used', 'using', 'true', 'false',
    'null', 'undefined', 'result', 'error', 'data', 'json', 'text', 'args', 'name',
    'user', 'model', 'tool', 'file', 'path', 'call', 'note',
]);
const OFFLOAD_ARTIFACT_RE = /\[\[OFFLOAD:([a-zA-Z0-9_-]{4,80})/g;
const DTOC_PLACEHOLDER_ID_RE = /\[\[DTOC:(dtoc_[a-zA-Z0-9_-]{4,64})/g;
const DTOC_INLINE_ID_RE = /\b(dtoc_[a-zA-Z0-9_-]{4,64})\b/g;
const ARTIFACT_ID_RE = /\b(art(?:decl)?[-_][a-zA-Z0-9_-]{4,72})\b/g;
const FILE_PATH_TEXT_RE = /(?:^|[\s'"`(])(\.?\.?\/?(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,10})(?=$|[:\s'"`),;])/g;
function clampStr(val = '', maxLen = 240) {
    return String(val ?? '')
        .replace(/[\x00-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function tokenizeKeywords(text = '', maxTokens = 24) {
    const clean = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_./-]+/g, ' ');
    const counts = new Map();
    for (const raw of clean.split(/\s+/)) {
        const tok = raw.replace(/^[_./-]+|[_./-]+$/g, '');
        if (tok.length < 3 || tok.length > 48)
            continue;
        if (STOPWORDS.has(tok))
            continue;
        if (/^\d+$/.test(tok))
            continue;
        counts.set(tok, (counts.get(tok) || 0) + 1);
    }
    return Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, maxTokens)
        .map(([tok]) => tok);
}
export function computeTurnDigest61(turn = {}) {
    const h = hashString61(`RECAP_TURN:${canonicalStringify(turn || {})}`);
    return formatHash61Hex(h);
}
function estimateTurnByteLength(turn = {}) {
    try {
        return JSON.stringify(turn).length;
    }
    catch {
        return 256;
    }
}
function estimateTurnTokenCount(turn = {}) {
    const bytes = estimateTurnByteLength(turn);
    return Math.max(8, Math.ceil(bytes / 3.8));
}
function safeJsonStr(val, maxLen = 4000) {
    try {
        return (typeof val === 'string' ? val : JSON.stringify(val ?? {})).slice(0, maxLen);
    }
    catch {
        return String(val ?? '').slice(0, maxLen);
    }
}
function extractPathsFromObject(obj, outSet, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 4 || outSet.size >= 12)
        return;
    if (Array.isArray(obj)) {
        for (const item of obj.slice(0, 12)) {
            if (typeof item === 'string' && /[/.]/.test(item) && item.length <= 200 && !item.startsWith('http')) {
                outSet.add(item.replace(/^\.\//, '').trim());
            }
            else if (item && typeof item === 'object') {
                extractPathsFromObject(item, outSet, depth + 1);
            }
        }
        return;
    }
    for (const key of ['path', 'filePath', 'targetPath', 'dirPath', 'sourcePath', 'destPath', 'file']) {
        const val = obj[key];
        if (typeof val === 'string' && val.trim() && val.length <= 220) {
            outSet.add(val.trim().replace(/^\.\//, ''));
        }
    }
    for (const arrKey of ['filesCreated', 'args', 'files']) {
        if (Array.isArray(obj[arrKey])) {
            extractPathsFromObject(obj[arrKey], outSet, depth + 1);
        }
    }
    if (obj.result && typeof obj.result === 'object') {
        extractPathsFromObject(obj.result, outSet, depth + 1);
    }
}
function extractArtifactIdsFromText(text = '', outSet) {
    if (!text)
        return;
    OFFLOAD_ARTIFACT_RE.lastIndex = 0;
    let m;
    while ((m = OFFLOAD_ARTIFACT_RE.exec(text)) !== null) {
        if (m[1])
            outSet.add(m[1]);
        if (outSet.size >= 16)
            return;
    }
    DTOC_PLACEHOLDER_ID_RE.lastIndex = 0;
    while ((m = DTOC_PLACEHOLDER_ID_RE.exec(text)) !== null) {
        if (m[1])
            outSet.add(m[1]);
        if (outSet.size >= 16)
            return;
    }
    DTOC_INLINE_ID_RE.lastIndex = 0;
    while ((m = DTOC_INLINE_ID_RE.exec(text)) !== null) {
        if (m[1])
            outSet.add(m[1]);
        if (outSet.size >= 16)
            return;
    }
    ARTIFACT_ID_RE.lastIndex = 0;
    while ((m = ARTIFACT_ID_RE.exec(text)) !== null) {
        if (m[1])
            outSet.add(m[1]);
        if (outSet.size >= 16)
            return;
    }
}
function extractPathsFromText(text = '', outSet) {
    if (!text || outSet.size >= 12)
        return;
    FILE_PATH_TEXT_RE.lastIndex = 0;
    let m;
    while ((m = FILE_PATH_TEXT_RE.exec(text)) !== null) {
        const raw = (m[1] || '').trim();
        if (!raw || raw.length > 220)
            continue;
        if (/^(?:https?|wss?|ftp|file|application|text|image|audio|video)\//i.test(raw))
            continue;
        const prefixStart = Math.max(0, m.index - 3);
        if (text.slice(prefixStart, m.index + 1).includes('://'))
            continue;
        outSet.add(raw.replace(/^\.\//, ''));
        if (outSet.size >= 12)
            return;
    }
}
function detectResponseError(respObj) {
    if (!respObj || typeof respObj !== 'object')
        return { hasError: false, errorSig: '' };
    const inner = respObj.result && typeof respObj.result === 'object' ? respObj.result : respObj;
    const errStr = typeof inner.error === 'string'
        ? inner.error
        : typeof respObj.error === 'string'
            ? respObj.error
            : '';
    const failed = inner.ok === false ||
        respObj.ok === false ||
        Boolean(inner.denied) ||
        Boolean(inner.blocked) ||
        Boolean(inner.blockedByDlp) ||
        Boolean(errStr.trim());
    if (!failed)
        return { hasError: false, errorSig: '' };
    const sigText = errStr.trim() || (inner.denied ? 'denied' : inner.blocked ? 'blocked' : 'tool_error');
    return {
        hasError: true,
        errorSig: clampStr(sigText, 120),
    };
}
function isFocusKnowledgeAnchorTurn(turn = {}) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    return parts.some((p) => typeof p?.text === 'string' && p.text.includes('<focus-knowledge>'));
}
function isSummaryAnchorTurn(turn = {}) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    return parts.some((p) => typeof p?.text === 'string' &&
        (p.text.includes('<session-summary>') ||
            p.text.includes('<focus-knowledge>') ||
            p.text.includes('<recap-context-anchor>') ||
            p.text === 'Continuing task from compacted session state.' ||
            p.text === 'Continuing task with consolidated focus memory.' ||
            p.text === 'Continuing conversation within active context budget.'));
}
/**
 * Inspect a single conversation turn and extract structured signals for the
 * ReCAP persistent context graph.
 */
function extractTurnSignalsBase(turn = {}) {
    let rawJson = '';
    try {
        rawJson = JSON.stringify(turn ?? {});
    }
    catch {
        rawJson = '';
    }
    const role = turn?.role === 'model' ? 'model' : 'user';
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const toolNames = [];
    const callIds = [];
    const artifactIds = new Set();
    const filePaths = new Set();
    const textFragments = [];
    let hasCall = false;
    let hasResponse = false;
    let hasError = false;
    let hasOffload = false;
    let errorSignature = '';
    for (const p of parts) {
        if (!p || typeof p !== 'object')
            continue;
        if (typeof p.text === 'string' && p.text.trim()) {
            textFragments.push(p.text.slice(0, 3000));
            if (p.text.includes('[[OFFLOAD:') || p.text.includes('[[DTOC:'))
                hasOffload = true;
            extractArtifactIdsFromText(p.text, artifactIds);
            extractPathsFromText(p.text, filePaths);
        }
        if (p.functionCall && typeof p.functionCall === 'object') {
            hasCall = true;
            const name = String(p.functionCall.name || '').trim();
            if (name)
                toolNames.push(name);
            if (p.functionCall.id)
                callIds.push(String(p.functionCall.id));
            const args = p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {};
            extractPathsFromObject(args, filePaths);
            if (typeof args.artifactId === 'string' && args.artifactId.trim()) {
                artifactIds.add(args.artifactId.trim());
            }
            if (typeof args.placeholderId === 'string' && args.placeholderId.trim()) {
                artifactIds.add(args.placeholderId.trim());
            }
            textFragments.push(`${name} ${safeJsonStr(args, 800)}`);
        }
        if (p.functionResponse && typeof p.functionResponse === 'object') {
            hasResponse = true;
            const name = String(p.functionResponse.name || '').trim();
            if (name)
                toolNames.push(name);
            if (p.functionResponse.id)
                callIds.push(String(p.functionResponse.id));
            const resp = p.functionResponse.response;
            const inner = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object' ? resp.result : resp;
            if (inner && typeof inner === 'object') {
                if (inner.offloaded || inner.reversiblePlaceholder || inner.artifactId || inner.placeholderId || inner.derivedArtifactId) {
                    if (inner.offloaded || inner.reversiblePlaceholder)
                        hasOffload = true;
                    if (typeof inner.artifactId === 'string' && inner.artifactId.trim())
                        artifactIds.add(inner.artifactId.trim());
                    if (typeof inner.placeholderId === 'string' && inner.placeholderId.trim())
                        artifactIds.add(inner.placeholderId.trim());
                    if (typeof inner.derivedArtifactId === 'string' && inner.derivedArtifactId.trim())
                        artifactIds.add(inner.derivedArtifactId.trim());
                }
                extractPathsFromObject(inner, filePaths);
            }
            const errInfo = detectResponseError(resp);
            if (errInfo.hasError) {
                hasError = true;
                if (!errorSignature)
                    errorSignature = errInfo.errorSig;
            }
            const respStr = safeJsonStr(resp, 1500);
            if (respStr.includes('[[OFFLOAD:') || respStr.includes('[[DTOC:'))
                hasOffload = true;
            extractArtifactIdsFromText(respStr, artifactIds);
            extractPathsFromText(respStr, filePaths);
            textFragments.push(`${name} ${respStr}`);
        }
    }
    const isAnchor = isSummaryAnchorTurn(turn);
    let kind = RECAP_NODE_KINDS.REASONING;
    if (isAnchor) {
        kind = RECAP_NODE_KINDS.SUMMARY_ANCHOR;
    }
    else if (hasCall) {
        kind = RECAP_NODE_KINDS.TOOL_CALL;
    }
    else if (hasResponse) {
        kind = hasError
            ? RECAP_NODE_KINDS.ERROR_RESPONSE
            : hasOffload
                ? RECAP_NODE_KINDS.ARTIFACT_OFFLOAD
                : RECAP_NODE_KINDS.TOOL_RESPONSE;
    }
    else if (role === 'user') {
        kind = RECAP_NODE_KINDS.USER_FOLLOWUP;
    }
    else if (hasOffload) {
        kind = RECAP_NODE_KINDS.ARTIFACT_OFFLOAD;
    }
    const combinedText = textFragments.join(' ');
    const keywords = tokenizeKeywords(combinedText, 20);
    const uniqTools = Array.from(new Set(toolNames));
    const uniqCalls = Array.from(new Set(callIds));
    const uniqArtifacts = Array.from(artifactIds);
    const uniqPaths = Array.from(filePaths);
    const byteLength = rawJson ? rawJson.length : 256;
    const tokenEst = Math.max(8, Math.ceil(byteLength / 3.8));
    let summarySnippet = '';
    if (kind === RECAP_NODE_KINDS.USER_FOLLOWUP) {
        summarySnippet = clampStr(textFragments[0] || '', 160);
    }
    else if (hasCall) {
        summarySnippet = clampStr(`call ${uniqTools.join(', ')}${uniqPaths.length ? ` (${uniqPaths[0]})` : ''}`, 160);
    }
    else if (hasResponse) {
        summarySnippet = clampStr(`${hasError ? 'ERR' : 'OK'} ${uniqTools.join(', ')}${errorSignature ? `: ${errorSignature}` : ''}${uniqArtifacts.length ? ` [${uniqArtifacts[0]}]` : ''}`, 160);
    }
    else {
        summarySnippet = clampStr(combinedText, 160);
    }
    const comaCls = classifyTurnCompressionPartition(turn, 1);
    const isFocusKnowledge = !comaCls.isUntrustedExternal && isFocusKnowledgeAnchorTurn(turn);
    const isTrustedPolicy = comaCls.isTrustedPolicy || isFocusKnowledge;
    const turnHash = computeTurnDigest61(turn);
    return {
        rawJson,
        turnHash,
        role,
        kind,
        byteLength,
        tokenEst,
        toolNames: uniqTools,
        callIds: uniqCalls,
        artifactIds: uniqArtifacts,
        filePaths: uniqPaths,
        hasCall,
        hasResponse,
        hasError,
        errorSignature,
        hasOffload,
        isFocusKnowledge,
        compressionPartition: isTrustedPolicy
            ? COMPRESSION_PARTITIONS.TRUSTED_POLICY
            : comaCls.isUntrustedExternal
                ? COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL
                : COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE,
        isTrustedPolicy,
        isUntrustedExternal: comaCls.isUntrustedExternal,
        pinned: !comaCls.isUntrustedExternal &&
            (kind === RECAP_NODE_KINDS.USER_FOLLOWUP ||
                isFocusKnowledge ||
                comaCls.isTrustedPolicy),
        keywords,
        summarySnippet,
    };
}
const TURN_SIGNAL_BASE_CACHE = new WeakMap();
export function extractTurnSignals(turn = {}, turnIdx = 0, { stepMatch = null } = {}) {
    let base;
    if (turn && typeof turn === 'object') {
        const cached = TURN_SIGNAL_BASE_CACHE.get(turn);
        if (cached) {
            let curJson = '';
            try {
                curJson = JSON.stringify(turn);
            }
            catch {
                curJson = '';
            }
            if (curJson && curJson === cached.rawJson) {
                base = cached;
            }
            else {
                base = extractTurnSignalsBase(turn);
                if (base.rawJson)
                    TURN_SIGNAL_BASE_CACHE.set(turn, base);
            }
        }
        else {
            base = extractTurnSignalsBase(turn);
            if (base.rawJson)
                TURN_SIGNAL_BASE_CACHE.set(turn, base);
        }
    }
    else {
        base = extractTurnSignalsBase(turn);
    }
    let hasError = base.hasError;
    let errorSignature = base.errorSignature;
    if (!base.hasCall && stepMatch && (stepMatch.status === 'error' || stepMatch.status === 'failed')) {
        hasError = true;
        if (!errorSignature && stepMatch.summary) {
            errorSignature = clampStr(stepMatch.summary, 120);
        }
    }
    const kind = turnIdx === 0 && base.role === 'user' && base.kind === RECAP_NODE_KINDS.USER_FOLLOWUP
        ? RECAP_NODE_KINDS.GOAL
        : base.kind;
    const isGoal = kind === RECAP_NODE_KINDS.GOAL;
    const pinned = !base.isUntrustedExternal && (isGoal || base.pinned);
    const summarySnippet = hasError && errorSignature && errorSignature !== base.errorSignature && base.hasResponse
        ? clampStr(`ERR ${base.toolNames.join(', ')}: ${errorSignature}${base.artifactIds.length ? ` [${base.artifactIds[0]}]` : ''}`, 160)
        : base.summarySnippet;
    return {
        nodeId: `n${turnIdx}_${base.turnHash.slice(0, 10)}`,
        turnIdx,
        turnHash: base.turnHash,
        role: base.role,
        kind,
        byteLength: base.byteLength,
        tokenEst: base.tokenEst,
        stepSeq: Number(stepMatch?.seq || 0),
        round: Number(stepMatch?.round ?? Math.floor(turnIdx / 2)),
        evidenceHash: String(stepMatch?.evidenceHash || ''),
        toolNames: base.toolNames.slice(),
        callIds: base.callIds.slice(),
        artifactIds: base.artifactIds.slice(),
        filePaths: base.filePaths.slice(),
        hasCall: base.hasCall,
        hasResponse: base.hasResponse,
        hasError,
        isRepair: false,
        errorSignature,
        hasOffload: base.hasOffload,
        isFocusKnowledge: base.isFocusKnowledge,
        compressionPartition: base.compressionPartition,
        isTrustedPolicy: base.isTrustedPolicy,
        isUntrustedExternal: base.isUntrustedExternal,
        pinned,
        keywords: base.keywords.slice(),
        summarySnippet,
    };
}
function matchStepsToTurns(turns = [], runSteps = []) {
    const matched = new Map();
    const steps = Array.isArray(runSteps) ? runSteps : [];
    if (!steps.length)
        return matched;
    const toolStepQueues = new Map();
    for (const s of steps) {
        if (!s || typeof s !== 'object')
            continue;
        const tName = String(s.toolName || s.tool_name || '').trim();
        if (!tName)
            continue;
        if (!toolStepQueues.has(tName))
            toolStepQueues.set(tName, []);
        toolStepQueues.get(tName).push(s);
    }
    for (let i = 0; i < turns.length; i += 1) {
        const turn = turns[i];
        const parts = Array.isArray(turn?.parts) ? turn.parts : [];
        for (const p of parts) {
            const tName = String(p?.functionResponse?.name || p?.functionCall?.name || '').trim();
            if (!tName)
                continue;
            const q = toolStepQueues.get(tName);
            if (q && q.length > 0) {
                const step = turn?.role === 'user' ? q.shift() : q[0];
                if (step) {
                    matched.set(i, {
                        seq: Number(step.seq || 0),
                        round: Number(step.round || 0),
                        status: String(step.status || 'done'),
                        summary: String(step.summary || ''),
                        evidenceHash: String(step.evidenceHash || step.evidence_hash || ''),
                    });
                    break;
                }
            }
        }
    }
    return matched;
}
function computeImportanceScore(node, totalTurns, { inErrorChain = false, isMutation = false } = {}) {
    if (node.kind === RECAP_NODE_KINDS.GOAL)
        return 1.0;
    if (node.isTrustedPolicy && !node.isUntrustedExternal)
        return 0.98;
    if (node.isFocusKnowledge && !node.isUntrustedExternal)
        return 0.96;
    if (node.kind === RECAP_NODE_KINDS.USER_FOLLOWUP && !node.isUntrustedExternal)
        return 0.92;
    if (node.kind === RECAP_NODE_KINDS.SUMMARY_ANCHOR)
        return 0.85;
    let score = 0.38;
    if (node.hasError)
        score += 0.42;
    if (node.isRepair || inErrorChain)
        score += 0.36;
    if (node.hasOffload || node.artifactIds.length > 0)
        score += 0.24;
    if (isMutation)
        score += 0.18;
    if (node.evidenceHash)
        score += 0.06;
    const recency = totalTurns > 1 ? node.turnIdx / (totalTurns - 1) : 1;
    score += recency * 0.14;
    const isReadOnlySearch = node.toolNames.some(t => /^(search_kb|kb_get|vm_read_file|vm_list_files|read_run_artifact|restore_tool_output|scs_read|web_search)$/i.test(t));
    if (isReadOnlySearch && !node.hasError && !inErrorChain && !node.hasOffload) {
        score -= 0.08;
    }
    return Math.max(0.05, Math.min(0.99, Number(score.toFixed(4))));
}
function sharesAny(a = [], b = []) {
    if (!a.length || !b.length)
        return false;
    const setB = new Set(b);
    return a.some(x => setB.has(x));
}
/**
 * Build or incrementally update a persistent ReCAPContextGraph over `contents`
 * and optional `runSteps` / `ropeRootHash`. Zero LLM calls.
 */
export function buildOrUpdateContextGraph(contents = [], { existingGraph = null, runId = '', ropeRootHash = '', runSteps = [], maxNodes = DEFAULT_RECAP_MAX_NODES, maxEdges = DEFAULT_RECAP_MAX_EDGES, } = {}) {
    const turns = Array.isArray(contents) ? contents : [];
    const capNodes = Math.max(16, Math.min(480, Number(maxNodes) || DEFAULT_RECAP_MAX_NODES));
    const slicedTurns = turns.length > capNodes ? turns.slice(-capNodes) : turns;
    const indexOffset = turns.length - slicedTurns.length;
    const prevByHash = new Map();
    if (existingGraph && Array.isArray(existingGraph.nodes)) {
        for (const prev of existingGraph.nodes) {
            if (prev?.turnHash)
                prevByHash.set(prev.turnHash, prev);
        }
    }
    const stepMatches = matchStepsToTurns(slicedTurns, runSteps);
    const nodes = slicedTurns.map((t, localIdx) => {
        const sig = extractTurnSignals(t, indexOffset + localIdx, {
            stepMatch: stepMatches.get(localIdx) || null,
        });
        const prev = prevByHash.get(sig.turnHash);
        if (prev) {
            sig.stepSeq = sig.stepSeq || Number(prev.stepSeq || 0);
            sig.evidenceHash = sig.evidenceHash || String(prev.evidenceHash || '');
        }
        return sig;
    });
    const edges = [];
    const edgeKeys = new Set();
    const addEdge = (from, to, type, weight = 1.0, reason = '') => {
        if (from === to || from < 0 || to < 0 || edges.length >= maxEdges)
            return;
        const key = `${from}->${to}:${type}`;
        if (edgeKeys.has(key))
            return;
        edgeKeys.add(key);
        edges.push({
            from,
            to,
            type,
            weight: Number(weight.toFixed(3)),
            ...(reason ? { reason: clampStr(reason, 80) } : {}),
        });
    };
    // 1. Call -> Response pairing
    const callNodeForRespIdx = new Map();
    const respNodeForCallIdx = new Map();
    for (let i = 0; i < nodes.length; i += 1) {
        const respNode = nodes[i];
        if (!respNode.hasResponse)
            continue;
        let matchedCallPos = -1;
        if (respNode.callIds.length > 0) {
            for (let j = i - 1; j >= Math.max(0, i - 4); j -= 1) {
                if (nodes[j].hasCall && sharesAny(nodes[j].callIds, respNode.callIds)) {
                    matchedCallPos = j;
                    break;
                }
            }
        }
        if (matchedCallPos === -1 && i > 0 && nodes[i - 1].hasCall) {
            if (!respNode.toolNames.length || !nodes[i - 1].toolNames.length || sharesAny(nodes[i - 1].toolNames, respNode.toolNames)) {
                matchedCallPos = i - 1;
            }
        }
        if (matchedCallPos !== -1) {
            const callNode = nodes[matchedCallPos];
            callNodeForRespIdx.set(i, matchedCallPos);
            respNodeForCallIdx.set(matchedCallPos, i);
            addEdge(callNode.turnIdx, respNode.turnIdx, RECAP_EDGE_TYPES.CALL_RESPONSE, 1.0, callNode.toolNames[0] || 'call');
        }
    }
    // 2. Artifact producer -> consumer edges
    const artifactProducer = new Map();
    for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        if (!n.artifactIds.length)
            continue;
        for (const artId of n.artifactIds) {
            const isReader = n.toolNames.includes('read_run_artifact') || n.toolNames.includes('restore_tool_output') || n.toolNames.includes('scs_read') || n.toolNames.includes('declassify_run_artifact');
            if (!artifactProducer.has(artId) && !isReader) {
                artifactProducer.set(artId, n.turnIdx);
            }
            else if (artifactProducer.has(artId)) {
                const prodIdx = artifactProducer.get(artId);
                if (prodIdx !== n.turnIdx) {
                    addEdge(prodIdx, n.turnIdx, RECAP_EDGE_TYPES.ARTIFACT_REF, 0.85, artId);
                }
            }
            if (!artifactProducer.has(artId)) {
                artifactProducer.set(artId, n.turnIdx);
            }
        }
    }
    // 3. File/resource dependency edges
    const lastTurnForPath = new Map();
    for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        for (const p of n.filePaths) {
            const prevIdx = lastTurnForPath.get(p);
            if (prevIdx !== undefined && prevIdx !== n.turnIdx) {
                addEdge(prevIdx, n.turnIdx, RECAP_EDGE_TYPES.FILE_RESOURCE, 0.72, p);
            }
            lastTurnForPath.set(p, n.turnIdx);
        }
    }
    // 4. Error -> Repair chains
    const errorChainNodes = new Set();
    const errorChains = [];
    for (let i = 0; i < nodes.length; i += 1) {
        const errNode = nodes[i];
        if (!errNode.hasError)
            continue;
        const failedCallPos = callNodeForRespIdx.has(i) ? callNodeForRespIdx.get(i) : -1;
        const failedCallNode = failedCallPos !== -1 ? nodes[failedCallPos] : null;
        errorChainNodes.add(errNode.turnIdx);
        if (failedCallNode)
            errorChainNodes.add(failedCallNode.turnIdx);
        let repairCallPos = -1;
        let repairRespPos = -1;
        let resolved = false;
        for (let j = i + 1; j < Math.min(nodes.length, i + 12); j += 1) {
            const cand = nodes[j];
            if (!cand.hasCall)
                continue;
            const sameTool = sharesAny(cand.toolNames, errNode.toolNames);
            const samePath = sharesAny(cand.filePaths, errNode.filePaths) || (failedCallNode !== null && sharesAny(cand.filePaths, failedCallNode.filePaths));
            const sameKeywords = sharesAny(cand.keywords, errNode.keywords);
            const isEditRepair = cand.toolNames.some(t => /write|edit|exec|run|patch/i.test(t)) &&
                errNode.toolNames.some(t => /exec|run|write|edit|test/i.test(t));
            if (sameTool || samePath || isEditRepair || sameKeywords) {
                repairCallPos = j;
                const rPos = respNodeForCallIdx.get(j);
                if (rPos !== undefined) {
                    repairRespPos = rPos;
                    const rNode = nodes[rPos];
                    resolved = !rNode.hasError;
                }
                break;
            }
        }
        const chainIndices = [];
        if (failedCallNode)
            chainIndices.push(failedCallNode.turnIdx);
        chainIndices.push(errNode.turnIdx);
        if (repairCallPos !== -1) {
            const repairCallNode = nodes[repairCallPos];
            repairCallNode.isRepair = true;
            if (repairCallNode.kind === RECAP_NODE_KINDS.TOOL_CALL) {
                repairCallNode.kind = RECAP_NODE_KINDS.REPAIR_CALL;
            }
            errorChainNodes.add(repairCallNode.turnIdx);
            chainIndices.push(repairCallNode.turnIdx);
            addEdge(errNode.turnIdx, repairCallNode.turnIdx, RECAP_EDGE_TYPES.ERROR_REPAIR, 0.96, errNode.errorSignature || 'repair');
            if (repairRespPos !== -1) {
                const repairRespNode = nodes[repairRespPos];
                repairRespNode.isRepair = true;
                if (!repairRespNode.hasError && repairRespNode.kind === RECAP_NODE_KINDS.TOOL_RESPONSE) {
                    repairRespNode.kind = RECAP_NODE_KINDS.REPAIR_RESPONSE;
                }
                errorChainNodes.add(repairRespNode.turnIdx);
                chainIndices.push(repairRespNode.turnIdx);
            }
        }
        errorChains.push({
            chainId: `err_${errNode.turnIdx}_${errNode.turnHash.slice(0, 8)}`,
            failedCallIdx: failedCallNode ? failedCallNode.turnIdx : null,
            errorIdx: errNode.turnIdx,
            repairCallIdx: repairCallPos !== -1 ? nodes[repairCallPos].turnIdx : null,
            repairResponseIdx: repairRespPos !== -1 ? nodes[repairRespPos].turnIdx : null,
            toolName: errNode.toolNames[0] || failedCallNode?.toolNames?.[0] || '',
            filePath: errNode.filePaths[0] || failedCallNode?.filePaths?.[0] || '',
            errorSignature: errNode.errorSignature || 'error',
            resolved,
            nodeIndices: Array.from(new Set(chainIndices)).sort((a, b) => a - b),
        });
    }
    // 5. Goal anchor edges
    const goalNode = nodes.find(n => n.kind === RECAP_NODE_KINDS.GOAL) || nodes[0] || null;
    if (goalNode) {
        for (const n of nodes) {
            if (n.turnIdx !== goalNode.turnIdx && (n.kind === RECAP_NODE_KINDS.USER_FOLLOWUP || errorChainNodes.has(n.turnIdx))) {
                addEdge(goalNode.turnIdx, n.turnIdx, RECAP_EDGE_TYPES.GOAL_ANCHOR, 0.8, n.kind);
            }
        }
    }
    // 6. Compute final importance scores
    for (const n of nodes) {
        const isMutation = n.toolNames.some(t => /write|edit|create|delete|exec|run|declassify|update/i.test(t));
        n.importanceScore = computeImportanceScore(n, nodes.length, {
            inErrorChain: errorChainNodes.has(n.turnIdx),
            isMutation,
        });
    }
    const totalTokensEst = nodes.reduce((s, n) => s + n.tokenEst, 0);
    const totalBytes = nodes.reduce((s, n) => s + n.byteLength, 0);
    return {
        version: RECAP_GRAPH_VERSION,
        runId: String(runId || existingGraph?.runId || ''),
        ropeRootHash: String(ropeRootHash || existingGraph?.ropeRootHash || ''),
        updatedAt: new Date().toISOString(),
        nodes,
        edges,
        errorChains,
        stats: {
            nodeCount: nodes.length,
            edgeCount: edges.length,
            errorChainCount: errorChains.length,
            unresolvedErrorCount: errorChains.filter(c => !c.resolved).length,
            resolvedErrorCount: errorChains.filter(c => c.resolved).length,
            pinnedCount: nodes.filter(n => n.pinned).length,
            totalTokensEst,
            totalBytes,
        },
    };
}
export function normalizeContextGraph(raw = null, runId = '') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {
            version: RECAP_GRAPH_VERSION,
            runId: String(runId || ''),
            ropeRootHash: '',
            updatedAt: '',
            nodes: [],
            edges: [],
            errorChains: [],
            stats: {
                nodeCount: 0,
                edgeCount: 0,
                errorChainCount: 0,
                unresolvedErrorCount: 0,
                resolvedErrorCount: 0,
                pinnedCount: 0,
                totalTokensEst: 0,
                totalBytes: 0,
            },
        };
    }
    const nodes = Array.isArray(raw.nodes)
        ? raw.nodes.slice(-DEFAULT_RECAP_MAX_NODES).map((n) => ({
            nodeId: String(n?.nodeId || ''),
            turnIdx: Number(n?.turnIdx || 0),
            turnHash: String(n?.turnHash || ''),
            role: n?.role === 'model' ? 'model' : 'user',
            kind: String(n?.kind || RECAP_NODE_KINDS.REASONING),
            byteLength: Math.max(0, Number(n?.byteLength || 0)),
            tokenEst: Math.max(1, Number(n?.tokenEst || 1)),
            stepSeq: Math.max(0, Number(n?.stepSeq || 0)),
            round: Math.max(0, Number(n?.round || 0)),
            evidenceHash: String(n?.evidenceHash || ''),
            toolNames: Array.isArray(n?.toolNames) ? n.toolNames.slice(0, 8).map(String) : [],
            callIds: Array.isArray(n?.callIds) ? n.callIds.slice(0, 8).map(String) : [],
            artifactIds: Array.isArray(n?.artifactIds) ? n.artifactIds.slice(0, 12).map(String) : [],
            filePaths: Array.isArray(n?.filePaths) ? n.filePaths.slice(0, 12).map(String) : [],
            hasCall: Boolean(n?.hasCall),
            hasResponse: Boolean(n?.hasResponse),
            hasError: Boolean(n?.hasError),
            isRepair: Boolean(n?.isRepair),
            errorSignature: String(n?.errorSignature || '').slice(0, 120),
            hasOffload: Boolean(n?.hasOffload),
            isFocusKnowledge: Boolean(n?.isFocusKnowledge),
            pinned: Boolean(n?.pinned),
            compressionPartition: String(n?.compressionPartition || COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE),
            isTrustedPolicy: Boolean(n?.isTrustedPolicy || n?.compressionPartition === COMPRESSION_PARTITIONS.TRUSTED_POLICY),
            isUntrustedExternal: Boolean(n?.isUntrustedExternal || n?.compressionPartition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL),
            keywords: Array.isArray(n?.keywords) ? n.keywords.slice(0, 20).map(String) : [],
            importanceScore: Number(n?.importanceScore || 0.5),
            summarySnippet: String(n?.summarySnippet || '').slice(0, 160),
        }))
        : [];
    const validNodeIndices = new Set(nodes.map((n) => n.turnIdx));
    const edges = Array.isArray(raw.edges)
        ? raw.edges
            .slice(-DEFAULT_RECAP_MAX_EDGES)
            .map((e) => ({
            from: Number(e?.from ?? -1),
            to: Number(e?.to ?? -1),
            type: String(e?.type || RECAP_EDGE_TYPES.CALL_RESPONSE),
            weight: Number(e?.weight ?? 1),
            ...(e?.reason ? { reason: String(e.reason).slice(0, 80) } : {}),
        }))
            .filter((e) => e.from >= 0 && e.to >= 0 && validNodeIndices.has(e.from) && validNodeIndices.has(e.to))
        : [];
    const errorChains = Array.isArray(raw.errorChains)
        ? raw.errorChains.slice(-64).map((c) => ({
            chainId: String(c?.chainId || ''),
            failedCallIdx: c?.failedCallIdx === null || c?.failedCallIdx === undefined ? null : Number(c.failedCallIdx),
            errorIdx: Number(c?.errorIdx || 0),
            repairCallIdx: c?.repairCallIdx === null || c?.repairCallIdx === undefined ? null : Number(c.repairCallIdx),
            repairResponseIdx: c?.repairResponseIdx === null || c?.repairResponseIdx === undefined ? null : Number(c.repairResponseIdx),
            toolName: String(c?.toolName || ''),
            filePath: String(c?.filePath || ''),
            errorSignature: String(c?.errorSignature || ''),
            resolved: Boolean(c?.resolved),
            nodeIndices: Array.isArray(c?.nodeIndices) ? c.nodeIndices.map(Number) : [],
        }))
        : [];
    return {
        version: Number(raw.version || RECAP_GRAPH_VERSION),
        runId: String(runId || raw.runId || ''),
        ropeRootHash: String(raw.ropeRootHash || ''),
        updatedAt: String(raw.updatedAt || ''),
        nodes,
        edges,
        errorChains,
        stats: raw.stats || {
            nodeCount: nodes.length,
            edgeCount: edges.length,
            errorChainCount: errorChains.length,
            unresolvedErrorCount: errorChains.filter(c => !c.resolved).length,
            resolvedErrorCount: errorChains.filter(c => c.resolved).length,
            pinnedCount: nodes.filter(n => n.pinned).length,
            totalTokensEst: nodes.reduce((s, n) => s + n.tokenEst, 0),
            totalBytes: nodes.reduce((s, n) => s + n.byteLength, 0),
        },
    };
}
export function extractFailureRecoveryChains(graph = null) {
    if (!graph || !Array.isArray(graph.errorChains))
        return [];
    return graph.errorChains.map((c) => ({ ...c, nodeIndices: [...(c.nodeIndices || [])] }));
}
export function scoreNodeTaskRelevance(node = {}, queryTokens = []) {
    const tokenList = Array.isArray(queryTokens)
        ? queryTokens.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
        : tokenizeKeywords(String(queryTokens || ''), 24);
    const qSet = new Set(tokenList);
    if (!qSet.size)
        return 0;
    const nodeTokens = new Set([
        ...(Array.isArray(node.keywords)
            ? node.keywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
            : []),
        ...tokenizeKeywords((node.filePaths || []).join(' '), 12),
        ...tokenizeKeywords((node.toolNames || []).join(' '), 8),
    ]);
    if (!nodeTokens.size)
        return 0;
    let hits = 0;
    for (const qt of qSet) {
        if (nodeTokens.has(qt))
            hits += 1;
    }
    return Math.min(1, hits / Math.max(1, Math.min(6, qSet.size)));
}
/**
 * Deterministically build a compact ReCAP `<session-summary>` block capturing:
 * - Preserved failure-recovery chains
 * - Offloaded artifact IDs
 * - File modifications & dropped middle turns
 */
export function buildRecapGraphSummary({ graph = null, contents = [], droppedIndices = [], preservedChainIds = [], previousSummary = '', } = {}) {
    const g = graph || buildOrUpdateContextGraph(contents);
    const prevClean = String(previousSummary || '')
        .replace(/^<session-summary>\s*/i, '')
        .replace(/\s*<\/session-summary>$/i, '')
        .replace(/^<recap-context-anchor>\s*/i, '')
        .replace(/\s*<\/recap-context-anchor>$/i, '')
        .trim();
    const droppedSet = new Set(droppedIndices);
    const droppedNodes = g.nodes.filter((n) => droppedSet.has(n.turnIdx) && n.kind !== RECAP_NODE_KINDS.SUMMARY_ANCHOR);
    const artifacts = new Set();
    const modifiedFiles = new Set();
    const droppedTrustedSnippets = [];
    const droppedUntrustedSnippets = [];
    for (const n of droppedNodes) {
        for (const a of n.artifactIds || [])
            artifacts.add(a);
        if (n.toolNames.some((t) => /write|edit/i.test(t))) {
            for (const p of n.filePaths || [])
                modifiedFiles.add(p);
        }
        if (n.summarySnippet) {
            if (n.isUntrustedExternal || n.compressionPartition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL) {
                if (droppedUntrustedSnippets.length < 4) {
                    droppedUntrustedSnippets.push(`#${n.turnIdx} [untrusted:${n.role}] ${sanitizeUntrustedCompressionSnippet(n.summarySnippet, 140)}`);
                }
            }
            else if (droppedTrustedSnippets.length < 8) {
                droppedTrustedSnippets.push(`#${n.turnIdx} [${n.role}] ${n.summarySnippet}`);
            }
        }
    }
    const preservedSet = new Set(preservedChainIds || []);
    const preservedChains = (g.errorChains || []).filter((c) => preservedSet.has(c.chainId));
    const chainLines = preservedChains.slice(-4).map((c) => `- ${c.chainId}: ${c.toolName || 'tool'}${c.filePath ? ` (${c.filePath})` : ''} "${c.errorSignature}" -> ${c.resolved ? 'REPAIRED verbatim in context' : 'UNRESOLVED verbatim in context'}`);
    const trustedSections = [];
    if (prevClean) {
        trustedSections.push(`Prior context:\n${prevClean.slice(0, 1200)}`);
    }
    if (chainLines.length) {
        trustedSections.push(`Preserved failure-recovery chains (${chainLines.length}):\n${chainLines.join('\n')}`);
    }
    if (artifacts.size > 0) {
        trustedSections.push(`Offloaded/referenced artifacts: ${Array.from(artifacts).slice(0, 16).join(', ')}`);
    }
    if (modifiedFiles.size > 0) {
        trustedSections.push(`Modified files: ${Array.from(modifiedFiles).slice(0, 16).join(', ')}`);
    }
    if (droppedTrustedSnippets.length) {
        trustedSections.push(`Compacted trusted middle turns:\n- ${droppedTrustedSnippets.join('\n- ')}`);
    }
    const trustedBody = trustedSections.join('\n\n').slice(0, 2600);
    const untrustedDigest = droppedUntrustedSnippets.length
        ? `<untrusted-external-digest isolated-budget="true">\n- ${droppedUntrustedSnippets.join('\n- ')}\n</untrusted-external-digest>`.slice(0, 800)
        : '';
    const body = [trustedBody, untrustedDigest].filter(Boolean).join('\n\n') || `ReCAP graph compacted ${droppedNodes.length} intermediate turn(s).`;
    return `<session-summary>\n${body}\n</session-summary>`;
}
function getCallResponsePartnerMap(graph) {
    const partner = new Map();
    for (const e of graph.edges || []) {
        if (e.type === RECAP_EDGE_TYPES.CALL_RESPONSE) {
            partner.set(e.from, e.to);
            partner.set(e.to, e.from);
        }
    }
    return partner;
}
/**
 * Deterministically select turns from `contents` via ReCAP dependency-graph
 * traversal + importance + task relevance.
 */
export function selectContextFromGraph({ graph = null, contents = [], maxTokens = 48_000, byteThreshold = 96_000, keepRecentTurns = 10, taskQuery = '', preserveErrorChains = true, preserveArtifacts = true, includeSummaryAnchor = true, previousSummary = '', untrustedShareRatio = 0.25, } = {}) {
    const turns = Array.isArray(contents) ? contents : [];
    const activeGraph = graph && Array.isArray(graph.nodes) && graph.nodes.length === turns.length
        ? graph
        : buildOrUpdateContextGraph(turns, { existingGraph: graph });
    if (!turns.length) {
        return {
            graph: activeGraph,
            contents: [],
            selectedIndices: [],
            droppedIndices: [],
            preservedErrorChainIds: [],
            anchorSummary: '',
            compactionSummary: String(previousSummary || ''),
            compacted: false,
            stats: {
                totalNodes: 0,
                keptNodes: 0,
                droppedNodes: 0,
                preservedErrorChains: 0,
                edgeCount: 0,
                usedTokensEst: 0,
                usedBytes: 0,
                llmCalls: 0,
                comaStats: {
                    isolated: true,
                    trustedPolicyCount: 0,
                    untrustedExternalCount: 0,
                    untrustedTokensBudget: 0,
                    untrustedTokensUsed: 0,
                },
            },
        };
    }
    const nodes = activeGraph.nodes;
    const nodeByTurnIdx = new Map(nodes.map((n, pos) => [n.turnIdx, { node: n, pos }]));
    const callPartner = getCallResponsePartnerMap(activeGraph);
    const tokenCap = Math.max(2048, Number(maxTokens) || 48_000);
    const byteCap = Math.max(6000, Number(byteThreshold) || 96_000);
    const recentCap = Math.max(4, Math.min(24, Number(keepRecentTurns) || 10));
    const latestUserNode = [...nodes].reverse().find(n => n.role === 'user' && n.kind !== RECAP_NODE_KINDS.TOOL_RESPONSE && n.kind !== RECAP_NODE_KINDS.ERROR_RESPONSE);
    const goalNode = nodes[0];
    const combinedQuery = [taskQuery, goalNode?.summarySnippet || '', latestUserNode?.summarySnippet || ''].filter(Boolean).join(' ');
    const queryTokens = tokenizeKeywords(combinedQuery, 24);
    const isNodeUntrusted = (n) => Boolean(n?.isUntrustedExternal || n?.compressionPartition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL);
    const isNodeTrustedPolicy = (n, pos) => !isNodeUntrusted(n) &&
        Boolean((pos === 0 && n?.role === 'user') ||
            n?.isTrustedPolicy ||
            n?.compressionPartition === COMPRESSION_PARTITIONS.TRUSTED_POLICY ||
            n?.isFocusKnowledge ||
            isFocusKnowledgeAnchorTurn(turns[pos]));
    // Compute non-compressible trusted_policy floor BEFORE any compression budget allocation
    const trustedPolicyPositions = [];
    let trustedPolicyTokens = 0;
    let trustedPolicyBytes = 0;
    for (let p = 0; p < nodes.length; p += 1) {
        if (isNodeTrustedPolicy(nodes[p], p)) {
            trustedPolicyPositions.push(p);
            trustedPolicyTokens += nodes[p].tokenEst;
            trustedPolicyBytes += nodes[p].byteLength;
        }
    }
    const comaBudgets = computeIsolatedCompressionBudgets({
        totalMaxTokens: tokenCap,
        totalMaxBytes: byteCap,
        trustedPolicyTokens,
        trustedPolicyBytes,
        untrustedShareRatio,
    });
    const selectedPos = new Set();
    let usedTokens = 0;
    let usedBytes = 0;
    let untrustedUsedTokens = 0;
    let untrustedUsedBytes = 0;
    const canFitPositions = (posList, { enforceUntrustedQuota = true } = {}) => {
        let addTok = 0;
        let addBytes = 0;
        let addUntrustedTok = 0;
        let addUntrustedBytes = 0;
        for (const p of posList) {
            if (selectedPos.has(p))
                continue;
            addTok += nodes[p].tokenEst;
            addBytes += nodes[p].byteLength;
            if (isNodeUntrusted(nodes[p])) {
                addUntrustedTok += nodes[p].tokenEst;
                addUntrustedBytes += nodes[p].byteLength;
            }
        }
        if (usedTokens + addTok > tokenCap || usedBytes + addBytes > byteCap) {
            return false;
        }
        if (enforceUntrustedQuota &&
            addUntrustedTok > 0 &&
            (untrustedUsedTokens + addUntrustedTok > comaBudgets.untrustedMaxTokens ||
                untrustedUsedBytes + addUntrustedBytes > comaBudgets.untrustedMaxBytes)) {
            return false;
        }
        return true;
    };
    const addUnit = (posList, { force = false, enforceUntrustedQuota = true } = {}) => {
        const uniq = Array.from(new Set(posList)).filter(p => p >= 0 && p < nodes.length);
        const expanded = new Set(uniq);
        for (const p of uniq) {
            const turnIdx = nodes[p].turnIdx;
            const partnerTurnIdx = callPartner.get(turnIdx);
            if (partnerTurnIdx !== undefined && nodeByTurnIdx.has(partnerTurnIdx)) {
                expanded.add(nodeByTurnIdx.get(partnerTurnIdx).pos);
            }
        }
        const finalList = Array.from(expanded).filter(p => !selectedPos.has(p));
        if (!finalList.length)
            return true;
        if (!force && !canFitPositions(finalList, { enforceUntrustedQuota }))
            return false;
        for (const p of finalList) {
            selectedPos.add(p);
            usedTokens += nodes[p].tokenEst;
            usedBytes += nodes[p].byteLength;
            if (isNodeUntrusted(nodes[p])) {
                untrustedUsedTokens += nodes[p].tokenEst;
                untrustedUsedBytes += nodes[p].byteLength;
            }
        }
        return true;
    };
    // Reserve 100% of trusted_policy floor FIRST (zero possibility of eviction by untrusted bloat)
    if (trustedPolicyPositions.length > 0) {
        addUnit(trustedPolicyPositions, { force: true, enforceUntrustedQuota: false });
    }
    let tailStart = Math.max(1, nodes.length - recentCap);
    while (tailStart > 1 && nodes[tailStart]?.hasResponse && callPartner.has(nodes[tailStart].turnIdx)) {
        tailStart -= 1;
    }
    const tailPositions = [];
    for (let p = tailStart; p < nodes.length; p += 1) {
        if (nodes[p].kind === RECAP_NODE_KINDS.SUMMARY_ANCHOR)
            continue;
        tailPositions.push(p);
    }
    if (canFitPositions(tailPositions, { enforceUntrustedQuota: false })) {
        addUnit(tailPositions, { force: true, enforceUntrustedQuota: false });
    }
    else {
        // Keep trusted tail turns + live prompt first; only keep untrusted tail turns that fit isolated untrusted budget
        for (let p = nodes.length - 1; p >= tailStart; p -= 1) {
            if (nodes[p].kind === RECAP_NODE_KINDS.SUMMARY_ANCHOR)
                continue;
            const isLiveTail = p >= nodes.length - 2;
            addUnit([p], { force: isLiveTail, enforceUntrustedQuota: !isLiveTail });
        }
    }
    const preservedErrorChainIds = [];
    if (preserveErrorChains && Array.isArray(activeGraph.errorChains) && activeGraph.errorChains.length > 0) {
        const sortedChains = [...activeGraph.errorChains].sort((a, b) => {
            if (a.resolved !== b.resolved)
                return a.resolved ? 1 : -1;
            return b.errorIdx - a.errorIdx;
        });
        for (const chain of sortedChains) {
            const chainPos = (chain.nodeIndices || [])
                .map(ti => nodeByTurnIdx.get(ti)?.pos)
                .filter((p) => p !== undefined);
            if (!chainPos.length)
                continue;
            const allAlreadySelected = chainPos.every(p => selectedPos.has(p));
            if (allAlreadySelected) {
                preservedErrorChainIds.push(chain.chainId);
                continue;
            }
            if (addUnit(chainPos, { force: false, enforceUntrustedQuota: true })) {
                preservedErrorChainIds.push(chain.chainId);
            }
        }
    }
    const anchorReserveTokens = Math.min(900, Math.floor(tokenCap * 0.15));
    const anchorReserveBytes = Math.min(3600, Math.floor(byteCap * 0.2));
    const middleCandidates = [];
    for (let p = 1; p < tailStart; p += 1) {
        if (selectedPos.has(p))
            continue;
        const n = nodes[p];
        if (n.kind === RECAP_NODE_KINDS.SUMMARY_ANCHOR)
            continue;
        const rel = scoreNodeTaskRelevance(n, queryTokens);
        const artifactBoost = preserveArtifacts && (n.hasOffload || n.artifactIds.length > 0) ? 0.12 : 0;
        const priority = (n.importanceScore || 0.38) + rel * 0.45 + artifactBoost;
        middleCandidates.push({ pos: p, priority, rel, node: n });
    }
    middleCandidates.sort((a, b) => b.priority - a.priority || b.pos - a.pos);
    for (const cand of middleCandidates) {
        if (selectedPos.has(cand.pos))
            continue;
        const isHighValue = cand.node.pinned || cand.node.hasError || cand.node.isRepair || cand.priority >= 0.68 || cand.rel >= 0.5;
        if (!isHighValue)
            continue;
        const unit = [cand.pos];
        for (const e of activeGraph.edges || []) {
            if (e.type === RECAP_EDGE_TYPES.ARTIFACT_REF && e.to === cand.node.turnIdx) {
                const prodPos = nodeByTurnIdx.get(e.from)?.pos;
                if (prodPos !== undefined)
                    unit.push(prodPos);
            }
        }
        const uniqUnit = Array.from(new Set(unit));
        let addTok = 0;
        let addBytes = 0;
        let addUntrustedTok = 0;
        let addUntrustedBytes = 0;
        for (const up of uniqUnit) {
            if (selectedPos.has(up))
                continue;
            const partnerTurn = callPartner.get(nodes[up].turnIdx);
            addTok += nodes[up].tokenEst;
            addBytes += nodes[up].byteLength;
            if (isNodeUntrusted(nodes[up])) {
                addUntrustedTok += nodes[up].tokenEst;
                addUntrustedBytes += nodes[up].byteLength;
            }
            if (partnerTurn !== undefined && nodeByTurnIdx.has(partnerTurn)) {
                const pp = nodeByTurnIdx.get(partnerTurn).pos;
                if (!selectedPos.has(pp) && !uniqUnit.includes(pp)) {
                    addTok += nodes[pp].tokenEst;
                    addBytes += nodes[pp].byteLength;
                    if (isNodeUntrusted(nodes[pp])) {
                        addUntrustedTok += nodes[pp].tokenEst;
                        addUntrustedBytes += nodes[pp].byteLength;
                    }
                }
            }
        }
        const untrustedFits = addUntrustedTok === 0 ||
            (untrustedUsedTokens + addUntrustedTok <= comaBudgets.untrustedMaxTokens &&
                untrustedUsedBytes + addUntrustedBytes <= comaBudgets.untrustedMaxBytes);
        if (untrustedFits &&
            usedTokens + addTok + anchorReserveTokens <= tokenCap &&
            usedBytes + addBytes + anchorReserveBytes <= byteCap) {
            addUnit(uniqUnit, { force: false, enforceUntrustedQuota: true });
        }
    }
    const keptPositions = Array.from(selectedPos).sort((a, b) => a - b);
    const droppedIndices = [];
    for (let p = 0; p < nodes.length; p += 1) {
        if (!selectedPos.has(p) && nodes[p].kind !== RECAP_NODE_KINDS.SUMMARY_ANCHOR) {
            droppedIndices.push(nodes[p].turnIdx);
        }
    }
    const comaStats = {
        isolated: true,
        trustedPolicyCount: trustedPolicyPositions.length,
        trustedPolicyTokens,
        untrustedExternalCount: nodes.filter(isNodeUntrusted).length,
        untrustedTokensBudget: comaBudgets.untrustedMaxTokens,
        untrustedTokensUsed: untrustedUsedTokens,
        untrustedBytesBudget: comaBudgets.untrustedMaxBytes,
        untrustedBytesUsed: untrustedUsedBytes,
    };
    const compacted = droppedIndices.length > 0;
    const anchorSummary = compacted
        ? buildRecapGraphSummary({
            graph: activeGraph,
            contents: turns,
            droppedIndices,
            preservedChainIds: preservedErrorChainIds,
            previousSummary,
        })
        : String(previousSummary || '');
    const rawKeptTurns = keptPositions.map(p => turns[p]);
    if (!compacted) {
        return {
            graph: activeGraph,
            contents: rawKeptTurns,
            selectedIndices: keptPositions.map(p => nodes[p].turnIdx),
            droppedIndices: [],
            preservedErrorChainIds,
            anchorSummary,
            compactionSummary: anchorSummary,
            compacted: false,
            stats: {
                totalNodes: nodes.length,
                keptNodes: rawKeptTurns.length,
                droppedNodes: 0,
                preservedErrorChains: preservedErrorChainIds.length,
                edgeCount: activeGraph.edges.length,
                usedTokensEst: usedTokens,
                usedBytes,
                llmCalls: 0,
                comaStats,
            },
        };
    }
    const out = [];
    const pushTurnAlternating = (turn, { allowAnchorBridge = true } = {}) => {
        if (!turn || !Array.isArray(turn.parts) || !turn.parts.length)
            return;
        if (!out.length) {
            if (turn.role === 'model') {
                out.push({ role: 'user', parts: [{ text: 'Continue task from ReCAP context graph.' }] });
            }
            out.push(turn);
            return;
        }
        const prev = out[out.length - 1];
        if (prev.role !== turn.role) {
            out.push(turn);
            return;
        }
        const prevHasFn = prev.parts.some((p) => Boolean(p?.functionCall || p?.functionResponse));
        const curHasFn = turn.parts.some((p) => Boolean(p?.functionCall || p?.functionResponse));
        if (!prevHasFn && !curHasFn && turn.role === 'user') {
            out[out.length - 1] = { role: 'user', parts: [...prev.parts, ...turn.parts] };
            return;
        }
        if (allowAnchorBridge) {
            const bridgeRole = turn.role === 'model' ? 'user' : 'model';
            const bridgeText = bridgeRole === 'model'
                ? 'Continuing from preserved ReCAP dependency context.'
                : 'Proceed with the next step using the preserved context above.';
            out.push({ role: bridgeRole, parts: [{ text: bridgeText }] });
        }
        out.push(turn);
    };
    const firstTurn = rawKeptTurns[0];
    const restTurns = rawKeptTurns.slice(1);
    if (firstTurn) {
        pushTurnAlternating(firstTurn, { allowAnchorBridge: false });
    }
    if (includeSummaryAnchor && anchorSummary) {
        if (restTurns[0]?.role === 'model') {
            if (out[out.length - 1]?.role === 'user') {
                out.push({ role: 'model', parts: [{ text: 'Continuing task from compacted session state.' }] });
            }
            out.push({ role: 'user', parts: [{ text: anchorSummary }] });
        }
        else {
            if (out[out.length - 1]?.role === 'model') {
                out.push({ role: 'user', parts: [{ text: 'Summarize earlier steps and continue.' }] });
            }
            out.push({ role: 'model', parts: [{ text: anchorSummary }] });
        }
    }
    for (const t of restTurns) {
        pushTurnAlternating(t, { allowAnchorBridge: true });
    }
    const finalTokensEst = out.reduce((s, t) => s + estimateTurnTokenCount(t), 0);
    const finalBytes = out.reduce((s, t) => s + estimateTurnByteLength(t), 0);
    return {
        graph: activeGraph,
        contents: out,
        selectedIndices: keptPositions.map(p => nodes[p].turnIdx),
        droppedIndices,
        preservedErrorChainIds,
        anchorSummary,
        compactionSummary: anchorSummary,
        compacted: true,
        stats: {
            totalNodes: nodes.length,
            keptNodes: keptPositions.length,
            assembledTurns: out.length,
            droppedNodes: droppedIndices.length,
            preservedErrorChains: preservedErrorChainIds.length,
            edgeCount: activeGraph.edges.length,
            usedTokensEst: finalTokensEst,
            usedBytes: finalBytes,
            llmCalls: 0,
            comaStats,
        },
    };
}
//# sourceMappingURL=recap-context-graph.js.map