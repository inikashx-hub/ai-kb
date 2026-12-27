/**
 * ContextPilot: Fast Long-Context Inference via Context Reuse
 * (arXiv:2511.03475)
 *
 * Maximizes KV-cache / Gemini implicit & explicit prefix-cache hit rates across
 * multi-turn agent loops and RAG prompts via:
 *   1. Immutable Prefix Zone vs. Tail Dynamic Delta Zone ordering
 *   2. Context Indexing & Admission-Order Locking
 *   3. Cross-Turn De-duplication Annotations
 *   4. Prefix Stability & Gemini `cachedContentTokenCount` Telemetry
 */
import { canonicalStringify, formatHash61Hex, hashString61, } from '../data/hashrope.js';
import { boundSystemInstructionPreservingTrustedPolicy, DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS, partitionSystemPromptBudgets, } from '../security/coma-budget.js';
import { reorderForContextWindow } from '../data/search/cdu-grounding.js';
export const CONTEXTPILOT_VERSION = 1;
export const DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES = 160;
export const DEFAULT_DEDUP_MIN_BYTES = 260;
export function computePrefixHash61(payload) {
    return formatHash61Hex(hashString61(`CTX_PILOT:${canonicalStringify(payload ?? '')}`));
}
/**
 * U-shaped ("Lost in the Middle", arXiv:2307.03172) positional reordering.
 * Places strongest items at primacy/recency edges (0 -> front, 1 -> back,
 * 2 -> second-from-front, 3 -> second-from-back, ...) and weakest in the middle.
 */
export function reorderLostInMiddle(items = []) {
    const list = Array.isArray(items) ? items : [];
    return reorderForContextWindow(list, { minItems: 3 });
}
function clampStr(val = '', maxLen = 240) {
    return String(val ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function estimateBytes(val) {
    if (typeof val === 'string')
        return val.length;
    try {
        return JSON.stringify(val ?? '').length;
    }
    catch {
        return 256;
    }
}
export function normalizeSourceIdentity(src = {}, fallbackIdx = 0) {
    const s = src && typeof src === 'object' ? src : {};
    const url = String(s.url || s.sourceUrl || '').trim().replace(/^https?:\/\/[^/]+\//i, '').replace(/\/+$/, '').toLowerCase();
    const relPath = String(s.relPath || s.path || '').trim().replace(/^\.\//, '').toLowerCase();
    const id = String(s.id || s.docId || s.sourceId || '').trim().toLowerCase();
    const topicKey = String(s.topicKey || '').trim().toLowerCase();
    const title = String(s.title || '').trim().toLowerCase();
    const citeKey = String(s.citeKey || '').trim().toLowerCase();
    return id || url || relPath || (topicKey && title ? `${topicKey}::${title}` : '') || title || citeKey || `src_${fallbackIdx}`;
}
export function normalizeRetrievalHitKey(hit = {}, fallbackIdx = 0) {
    const h = hit && typeof hit === 'object' ? hit : {};
    const url = String(h.url || h.sourceUrl || '').trim().replace(/^https?:\/\/[^/]+\//i, '').replace(/\/+$/, '').toLowerCase();
    const topicKey = String(h.topicKey || '').trim().toLowerCase();
    const id = String(h.id || h.docId || '').trim().toLowerCase();
    const title = String(h.title || '').trim().toLowerCase();
    const cdu = String(h.cduKey || '').trim().toLowerCase();
    return id || url || cdu || (topicKey && title ? `${topicKey}::${title}` : '') || title || `hit_${fallbackIdx}`;
}
export function createContextPilotIndex(raw = null) {
    return normalizeContextPilotIndex(raw);
}
export function normalizeContextPilotIndex(raw = null) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawBlocks = Array.isArray(src.blocks) ? src.blocks : [];
    const blocks = [];
    const seenKeys = new Set();
    for (let i = 0; i < rawBlocks.length; i += 1) {
        const b = rawBlocks[i];
        if (!b || typeof b !== 'object')
            continue;
        const key = clampStr(b.key || `blk_${i + 1}`, 240);
        if (!key || seenKeys.has(key))
            continue;
        seenKeys.add(key);
        blocks.push({
            cid: clampStr(b.cid || `ctx_${blocks.length + 1}`, 32),
            key,
            kind: clampStr(b.kind || 'retrieval', 32),
            digest61: clampStr(b.digest61 || '', 32),
            title: clampStr(b.title || '', 140),
            topicKey: clampStr(b.topicKey || '', 120),
            firstTurnIdx: Math.max(0, Math.round(Number(b.firstTurnIdx) || 0)),
            firstSeenRound: Math.max(0, Math.round(Number(b.firstSeenRound) || 0)),
            hitCount: Math.max(1, Math.round(Number(b.hitCount) || 1)),
            bytes: Math.max(0, Math.round(Number(b.bytes) || 0)),
        });
        if (blocks.length >= DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES)
            break;
    }
    const toolOrder = [];
    const seenTools = new Set();
    for (const t of Array.isArray(src.toolOrder) ? src.toolOrder : []) {
        const clean = String(t || '').trim();
        if (clean && !seenTools.has(clean)) {
            seenTools.add(clean);
            toolOrder.push(clean);
        }
    }
    const sourceOrder = [];
    const seenSources = new Set();
    for (const s of Array.isArray(src.sourceOrder) ? src.sourceOrder : []) {
        const clean = String(s || '').trim();
        if (clean && !seenSources.has(clean)) {
            seenSources.add(clean);
            sourceOrder.push(clean);
        }
    }
    const rawStats = src.stats && typeof src.stats === 'object' ? src.stats : {};
    const totalLookups = Math.max(0, Math.round(Number(rawStats.totalLookups) || 0));
    const prefixHits = Math.max(0, Math.round(Number(rawStats.prefixHits) || 0));
    const prefixMisses = Math.max(0, Math.round(Number(rawStats.prefixMisses) || 0));
    const promptTokensTotal = Math.max(0, Math.round(Number(rawStats.promptTokensTotal) || 0));
    const cachedTokensTotal = Math.max(0, Math.round(Number(rawStats.cachedTokensTotal) || 0));
    return {
        version: CONTEXTPILOT_VERSION,
        nextCidSeq: Math.max(blocks.length + 1, Math.round(Number(src.nextCidSeq) || blocks.length + 1)),
        systemPrefixHash: clampStr(src.systemPrefixHash || '', 32),
        toolPrefixHash: clampStr(src.toolPrefixHash || '', 32),
        messagePrefixHash: clampStr(src.messagePrefixHash || '', 32),
        combinedPrefixHash: clampStr(src.combinedPrefixHash || '', 32),
        toolOrder,
        sourceOrder,
        blocks,
        stats: {
            totalLookups,
            prefixHits,
            prefixMisses,
            deduplicatedBlocks: Math.max(0, Math.round(Number(rawStats.deduplicatedBlocks) || 0)),
            savedBytes: Math.max(0, Math.round(Number(rawStats.savedBytes) || 0)),
            sharedPrefixTurns: Math.max(0, Math.round(Number(rawStats.sharedPrefixTurns) || 0)),
            lastRound: Math.max(0, Math.round(Number(rawStats.lastRound) || 0)),
            promptTokensTotal,
            cachedTokensTotal,
            lastCachedTokens: Math.max(0, Math.round(Number(rawStats.lastCachedTokens) || 0)),
            lastPromptTokens: Math.max(0, Math.round(Number(rawStats.lastPromptTokens) || 0)),
            kvCacheHitRatio: (() => {
                const rawRatio = promptTokensTotal > 0 ? cachedTokensTotal / promptTokensTotal : Number(rawStats.kvCacheHitRatio);
                return Number.isFinite(rawRatio) ? Number(Math.max(0, Math.min(1, rawRatio)).toFixed(4)) : 0;
            })(),
        },
    };
}
/**
 * Stabilize tool declarations into an immutable prefix order:
 * - Declarations already in `priorOrder` remain in their exact prior indices.
 * - Any newly discovered declarations are sorted canonically and appended at the tail.
 */
export function canonicalizeToolDeclarations(declarations = [], priorOrder = []) {
    const input = Array.isArray(declarations) ? declarations : [];
    const byName = new Map();
    const inputOrder = [];
    for (const d of input) {
        const name = String(d?.name || '').trim();
        if (!name || byName.has(name))
            continue;
        byName.set(name, d);
        inputOrder.push(name);
    }
    const ordered = [];
    const placed = new Set();
    let preservedCount = 0;
    for (const prevName of Array.isArray(priorOrder) ? priorOrder : []) {
        const clean = String(prevName || '').trim();
        if (clean && byName.has(clean) && !placed.has(clean)) {
            placed.add(clean);
            ordered.push(byName.get(clean));
            preservedCount += 1;
        }
    }
    const newcomers = [];
    for (const name of inputOrder) {
        if (!placed.has(name)) {
            newcomers.push(byName.get(name));
        }
    }
    if (newcomers.length > 1) {
        newcomers.sort((a, b) => {
            const aMcp = String(a?.name || '').startsWith('mcp__') ? 1 : 0;
            const bMcp = String(b?.name || '').startsWith('mcp__') ? 1 : 0;
            if (aMcp !== bMcp)
                return aMcp - bMcp;
            return String(a?.name || '').localeCompare(String(b?.name || ''));
        });
    }
    for (const d of newcomers) {
        placed.add(d.name);
        ordered.push(d);
    }
    const order = ordered.map(d => d.name);
    const prefixHash = computePrefixHash61(ordered.map(d => ({ name: d.name, description: d.description || '', parameters: d.parameters || null })));
    return {
        declarations: ordered,
        order,
        prefixHash,
        preservedCount,
        appendedCount: newcomers.length,
    };
}
/**
 * Canonically order and deduplicate pinned project KB sources.
 */
export function canonicalizeProjectSources(sources = [], priorSourceOrder = []) {
    const input = Array.isArray(sources) ? sources : [];
    const byKeyRaw = new Map();
    const discoveryOrder = [];
    let deduplicatedCount = 0;
    for (let i = 0; i < input.length; i += 1) {
        const s = input[i];
        if (!s || typeof s !== 'object')
            continue;
        const key = normalizeSourceIdentity(s, i);
        if (byKeyRaw.has(key)) {
            deduplicatedCount += 1;
            continue;
        }
        const bodyText = String(s.text || s.body || s.relPath || s.title || '');
        const bodySig = computePrefixHash61(bodyText.slice(0, 8000));
        byKeyRaw.set(key, {
            source: s,
            key,
            digest61: bodySig,
            hasSubstantialBody: String(s.text || '').trim().length >= 120,
        });
        discoveryOrder.push(key);
    }
    const orderedEntries = [];
    const placedKeys = new Set();
    const seenDigests = new Set();
    for (const prevKey of Array.isArray(priorSourceOrder) ? priorSourceOrder : []) {
        const clean = String(prevKey || '').trim();
        if (!clean || !byKeyRaw.has(clean) || placedKeys.has(clean))
            continue;
        const entry = byKeyRaw.get(clean);
        if (entry.hasSubstantialBody && seenDigests.has(entry.digest61)) {
            deduplicatedCount += 1;
            placedKeys.add(clean);
            continue;
        }
        placedKeys.add(clean);
        if (entry.hasSubstantialBody)
            seenDigests.add(entry.digest61);
        orderedEntries.push(entry);
    }
    const remaining = [];
    for (const key of discoveryOrder) {
        if (placedKeys.has(key))
            continue;
        const e = byKeyRaw.get(key);
        if (e.hasSubstantialBody && seenDigests.has(e.digest61)) {
            deduplicatedCount += 1;
            placedKeys.add(key);
            continue;
        }
        placedKeys.add(key);
        if (e.hasSubstantialBody)
            seenDigests.add(e.digest61);
        remaining.push(e);
    }
    remaining.sort((a, b) => {
        const aNum = Number((String(a.source.citeKey || '').match(/(\d+)/) || [])[1] || 9999);
        const bNum = Number((String(b.source.citeKey || '').match(/(\d+)/) || [])[1] || 9999);
        if (aNum !== bNum)
            return aNum - bNum;
        return a.key.localeCompare(b.key);
    });
    for (const entry of remaining) {
        orderedEntries.push(entry);
    }
    const orderedSources = orderedEntries.map(e => e.source);
    const sourceOrder = orderedEntries.map(e => e.key);
    const prefixHash = computePrefixHash61(orderedEntries.map(e => ({ key: e.key, digest61: e.digest61 })));
    return {
        sources: orderedSources,
        sourceOrder,
        prefixHash,
        deduplicatedCount,
    };
}
const SYSTEM_PROMPT_CACHE_MAX = 32;
const systemPromptLayoutCache = new Map();
/**
 * Two-Zone ContextPilot System Prompt Layout hardened with COMA structural partitioning.
 */
export function canonicalizeSystemPromptSections({ trustedPolicyParts = [], staticParts = [], instructions = '', sources = [], formatSourceBlock = null, dynamicSections = [], untrustedDynamicSections = [], priorSourceOrder = [], maxTotalChars = 60_000, untrustedDynamicMaxChars = DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS, } = {}) {
    const policyParts = (Array.isArray(trustedPolicyParts) ? trustedPolicyParts : [])
        .filter((p) => typeof p === 'string' && p.trim().length > 0);
    const staticList = (Array.isArray(staticParts) ? staticParts : [])
        .filter((p) => typeof p === 'string' && p.length > 0);
    const prefixParts = [...policyParts, ...staticList];
    const cleanInst = String(instructions || '').trim().slice(0, 8000);
    if (cleanInst) {
        prefixParts.push('', '### Project Instructions', cleanInst);
    }
    const srcLayout = canonicalizeProjectSources(sources, priorSourceOrder);
    if (srcLayout.sources.length > 0 && typeof formatSourceBlock === 'function') {
        const renderedBlocks = [];
        for (const s of srcLayout.sources) {
            const rendered = formatSourceBlock(s);
            if (rendered)
                renderedBlocks.push(rendered);
        }
        if (renderedBlocks.length > 0) {
            prefixParts.push('', '### Loaded Project Knowledge Sources', ...renderedBlocks);
        }
    }
    const rawPrefixText = prefixParts.join('\n');
    const trustedTailParts = [];
    const untrustedTailParts = [];
    const pushSection = (sec, forceUntrusted = false) => {
        if (typeof sec === 'string' && sec.trim()) {
            if (forceUntrusted)
                untrustedTailParts.push(sec);
            else
                trustedTailParts.push(sec);
        }
        else if (sec && typeof sec === 'object' && sec.body) {
            const block = `\n### ${sec.heading || 'Dynamic Context'}\n${String(sec.body)}`;
            const isUntrusted = forceUntrusted || sec.untrusted === true || sec.partition === 'untrusted_external';
            if (isUntrusted)
                untrustedTailParts.push(block);
            else
                trustedTailParts.push(block);
        }
    };
    for (const sec of Array.isArray(dynamicSections) ? dynamicSections : []) {
        pushSection(sec, false);
    }
    for (const sec of Array.isArray(untrustedDynamicSections) ? untrustedDynamicSections : []) {
        pushSection(sec, true);
    }
    const trustedWorkspaceText = trustedTailParts.join('\n');
    const untrustedDynamicText = untrustedTailParts.join('\n');
    const cacheKey = `${maxTotalChars}|${untrustedDynamicMaxChars}|${computePrefixHash61(rawPrefixText)}|${computePrefixHash61(trustedWorkspaceText)}|${computePrefixHash61(untrustedDynamicText)}|${srcLayout.sourceOrder.join(',')}|${srcLayout.deduplicatedCount}|${rawPrefixText.length}:${trustedWorkspaceText.length}:${untrustedDynamicText.length}`;
    const cached = systemPromptLayoutCache.get(cacheKey);
    if (cached) {
        systemPromptLayoutCache.delete(cacheKey);
        systemPromptLayoutCache.set(cacheKey, cached);
        return { ...cached, sourceOrder: [...cached.sourceOrder] };
    }
    const budgeted = partitionSystemPromptBudgets({
        trustedPolicyText: rawPrefixText,
        trustedWorkspaceText,
        untrustedDynamicText,
        maxTotalChars,
        untrustedDynamicMaxChars,
    });
    const prefixText = budgeted.trustedPolicyText;
    const deltaText = [budgeted.trustedWorkspaceText, budgeted.untrustedDynamicText]
        .filter((s) => typeof s === 'string' && s.length > 0)
        .join('\n');
    const bounded = boundSystemInstructionPreservingTrustedPolicy({
        staticPrefix: prefixText,
        dynamicTail: deltaText,
        maxChars: maxTotalChars,
    });
    const systemInstruction = bounded.systemInstruction;
    const result = {
        systemInstruction,
        prefixText,
        deltaText,
        staticPrefixHash: computePrefixHash61(prefixText),
        fullSystemHash: computePrefixHash61(systemInstruction),
        sourceOrder: srcLayout.sourceOrder,
        deduplicatedSourceCount: srcLayout.deduplicatedCount,
        prefixBytes: prefixText.length,
        deltaBytes: deltaText.length,
        comaPartition: {
            isolated: true,
            policyFloorProtected: budgeted.budgets.policyFloorProtected,
            truncatedDynamicChars: bounded.truncatedDynamicChars,
            budgets: budgeted.budgets,
        },
    };
    systemPromptLayoutCache.set(cacheKey, result);
    if (systemPromptLayoutCache.size > SYSTEM_PROMPT_CACHE_MAX) {
        const oldestKey = systemPromptLayoutCache.keys().next().value;
        if (oldestKey !== undefined)
            systemPromptLayoutCache.delete(oldestKey);
    }
    return { ...result, sourceOrder: [...result.sourceOrder] };
}
/**
 * Index and canonically order candidate retrieval/grounding blocks.
 */
export function indexAndDeduplicateContextBlocks(blocks = [], priorContextIndex = null, { round = 0, turnIdx = 0, preserveAdmissionOrder = true, lostInMiddleDelta = true } = {}) {
    const index = normalizeContextPilotIndex(priorContextIndex);
    const existingByKey = new Map(index.blocks.map((b, pos) => [b.key, { block: b, pos }]));
    const existingByDigest = new Map();
    for (const b of index.blocks) {
        if (b.digest61 && !existingByDigest.has(b.digest61)) {
            existingByDigest.set(b.digest61, b);
        }
    }
    const input = Array.isArray(blocks) ? blocks : [];
    const reusedEntries = [];
    const deltaEntries = [];
    const seenBatchKeys = new Set();
    const seenBatchKeyToCid = new Map();
    const seenBatchDigests = new Map();
    let deduplicatedCount = 0;
    let savedBytes = 0;
    for (let i = 0; i < input.length; i += 1) {
        const raw = input[i];
        if (!raw || typeof raw !== 'object')
            continue;
        const key = clampStr(raw.key || normalizeRetrievalHitKey(raw, i), 240);
        const title = clampStr(raw.title || key, 140);
        const topicKey = clampStr(raw.topicKey || '', 120);
        const payloadStr = typeof raw.payload === 'string'
            ? raw.payload
            : canonicalStringify({
                title: raw.title || '',
                topicKey: raw.topicKey || '',
                category: raw.category || '',
                matchedQuestions: raw.matchedQuestions || [],
                snippet: raw.snippet || raw.text || '',
            });
        const digest61 = computePrefixHash61(payloadStr);
        const bytes = estimateBytes(payloadStr);
        if (seenBatchKeys.has(key) || (bytes >= 80 && seenBatchDigests.has(digest61))) {
            const targetCid = seenBatchKeyToCid.get(key) || seenBatchDigests.get(digest61) || key;
            deduplicatedCount += 1;
            savedBytes += bytes;
            deltaEntries.push({
                item: raw,
                key,
                cid: targetCid,
                digest61,
                status: 'duplicate_in_batch',
                dedupAnnotation: `Dedup: matches ${targetCid}`,
                admissionOrder: Number.MAX_SAFE_INTEGER,
            });
            continue;
        }
        const priorByKey = existingByKey.get(key);
        const priorByDig = bytes >= 80 ? existingByDigest.get(digest61) : null;
        if (priorByKey && priorByKey.block.digest61 === digest61) {
            priorByKey.block.hitCount += 1;
            seenBatchKeys.add(key);
            seenBatchKeyToCid.set(key, priorByKey.block.cid);
            seenBatchDigests.set(digest61, priorByKey.block.cid);
            deduplicatedCount += 1;
            savedBytes += bytes;
            reusedEntries.push({
                item: raw,
                key,
                cid: priorByKey.block.cid,
                digest61,
                status: 'reused',
                dedupAnnotation: `Cached ${priorByKey.block.cid}`,
                admissionOrder: priorByKey.pos,
            });
        }
        else if (priorByDig && !priorByKey) {
            priorByDig.hitCount += 1;
            seenBatchKeys.add(key);
            seenBatchKeyToCid.set(key, priorByDig.cid);
            seenBatchDigests.set(digest61, priorByDig.cid);
            deduplicatedCount += 1;
            savedBytes += bytes;
            reusedEntries.push({
                item: raw,
                key,
                cid: priorByDig.cid,
                digest61,
                status: 'dedup_alias',
                dedupAnnotation: `Dedup: matches ${priorByDig.cid}`,
                admissionOrder: index.blocks.indexOf(priorByDig),
            });
        }
        else if (priorByKey) {
            priorByKey.block.digest61 = digest61;
            priorByKey.block.bytes = bytes;
            priorByKey.block.hitCount += 1;
            seenBatchKeys.add(key);
            seenBatchKeyToCid.set(key, priorByKey.block.cid);
            seenBatchDigests.set(digest61, priorByKey.block.cid);
            deltaEntries.push({
                item: raw,
                key,
                cid: priorByKey.block.cid,
                digest61,
                status: 'updated_delta',
                dedupAnnotation: `Delta over ${priorByKey.block.cid}`,
                admissionOrder: priorByKey.pos,
            });
        }
        else {
            const cid = `ctx_${index.nextCidSeq}`;
            index.nextCidSeq += 1;
            const newBlock = {
                cid,
                key,
                kind: clampStr(raw.kind || 'retrieval', 32),
                digest61,
                title,
                topicKey,
                firstTurnIdx: Math.max(0, Math.round(Number(turnIdx) || 0)),
                firstSeenRound: Math.max(0, Math.round(Number(round) || 0)),
                hitCount: 1,
                bytes,
            };
            index.blocks.push(newBlock);
            if (index.blocks.length > DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES) {
                index.blocks.shift();
            }
            seenBatchKeys.add(key);
            seenBatchKeyToCid.set(key, cid);
            seenBatchDigests.set(digest61, cid);
            deltaEntries.push({
                item: raw,
                key,
                cid,
                digest61,
                status: 'novel',
                dedupAnnotation: '',
                admissionOrder: index.blocks.length - 1,
            });
        }
    }
    if (preserveAdmissionOrder) {
        reusedEntries.sort((a, b) => a.admissionOrder - b.admissionOrder);
    }
    const novelOnly = deltaEntries.filter(e => e.status === 'novel');
    const updatedDeltas = deltaEntries.filter(e => e.status === 'updated_delta');
    const duplicateDeltas = deltaEntries.filter(e => e.status !== 'novel' && e.status !== 'updated_delta');
    const hasPriorIndex = existingByKey.size > 0;
    const getScore = (e) => {
        const s = e?.item?.rrf ?? e?.item?.score ?? e?.item?.rawResult?.rrf ?? e?.item?.rawResult?.score;
        return s != null && Number.isFinite(Number(s)) ? Number(s) : null;
    };
    const activeDeltas = [...updatedDeltas, ...novelOnly];
    const anyActiveScored = activeDeltas.length > 1 && activeDeltas.some(e => getScore(e) !== null);
    if (anyActiveScored) {
        activeDeltas.sort((a, b) => {
            const sa = getScore(a) ?? -Infinity;
            const sb = getScore(b) ?? -Infinity;
            if (sa !== sb)
                return sb - sa;
            if (hasPriorIndex) {
                const tA = String(a.item?.topicKey || a.item?.category || '');
                const tB = String(b.item?.topicKey || b.item?.category || '');
                return tA.localeCompare(tB) || a.key.localeCompare(b.key);
            }
            return 0;
        });
    }
    else if (hasPriorIndex && novelOnly.length > 1) {
        novelOnly.sort((a, b) => {
            const tA = String(a.item?.topicKey || a.item?.category || '');
            const tB = String(b.item?.topicKey || b.item?.category || '');
            return tA.localeCompare(tB) || a.key.localeCompare(b.key);
        });
        activeDeltas.splice(0, activeDeltas.length, ...updatedDeltas, ...novelOnly);
    }
    // Apply Lost-in-the-Middle (arXiv:2307.03172) strictly inside the tail dynamic delta zone
    // so reusedEntries (immutable prefix zone) remain admission-locked for KV/prefix cache hits.
    const lostInMiddleApplied = Boolean(lostInMiddleDelta && activeDeltas.length > 2);
    const finalDeltaEntries = [
        ...(lostInMiddleApplied ? reorderLostInMiddle(activeDeltas) : activeDeltas),
        ...duplicateDeltas,
    ];
    index.stats.deduplicatedBlocks += deduplicatedCount;
    index.stats.savedBytes += savedBytes;
    return {
        index,
        prefixEntries: reusedEntries,
        deltaEntries: finalDeltaEntries,
        orderedEntries: [...reusedEntries, ...finalDeltaEntries],
        deduplicatedCount,
        savedBytes,
        lostInMiddleApplied,
        prefixStabilityRatio: input.length > 0 ? Number((reusedEntries.length / input.length).toFixed(4)) : 1,
    };
}
/**
 * Scan conversation turns (`{ role, parts }`) and deduplicate repeated large
 * tool-output / KB retrieval payloads across earlier prefix turns.
 */
export function deduplicateConversationContextTurns(turns = [], priorContextIndex = null, { minBytes = DEFAULT_DEDUP_MIN_BYTES } = {}) {
    const input = Array.isArray(turns) ? turns : [];
    const index = normalizeContextPilotIndex(priorContextIndex);
    const minThreshold = Math.max(120, Number(minBytes) || DEFAULT_DEDUP_MIN_BYTES);
    const seenDigests = new Map();
    const outTurns = [];
    let deduplicatedBlocks = 0;
    let savedBytes = 0;
    for (let tIdx = 0; tIdx < input.length; tIdx += 1) {
        const turn = input[tIdx];
        if (!turn || typeof turn !== 'object' || !Array.isArray(turn.parts)) {
            outTurns.push(turn);
            continue;
        }
        let turnChanged = false;
        const newParts = [];
        for (let pIdx = 0; pIdx < turn.parts.length; pIdx += 1) {
            const part = turn.parts[pIdx];
            if (!part || typeof part !== 'object') {
                newParts.push(part);
                continue;
            }
            if (part.functionResponse && typeof part.functionResponse === 'object') {
                const toolName = String(part.functionResponse.name || '').trim();
                const isKbOrDocRetrieval = /^(?:search_kb|kb_get|grep_kb|read_pack|read_kb|get_weak_radar|mcp__.+read|mcp__.+search|mcp__.+get)/i.test(toolName);
                if (isKbOrDocRetrieval) {
                    const resp = part.functionResponse.response;
                    const inner = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object' ? resp.result : resp;
                    if (inner && typeof inner === 'object' && !inner.contextPilotDeduplicated) {
                        const payloadStr = canonicalStringify(inner);
                        if (payloadStr.length >= minThreshold) {
                            const digest61 = computePrefixHash61(`${toolName}:${payloadStr}`);
                            const hit = seenDigests.get(digest61);
                            if (hit) {
                                const compactMarker = `[ContextPilot: Reused ${hit.cid} (${toolName}, ${payloadStr.length}B) — identical to turn #${hit.turnIdx}]`;
                                savedBytes += Math.max(0, payloadStr.length - compactMarker.length);
                                deduplicatedBlocks += 1;
                                turnChanged = true;
                                newParts.push({
                                    functionResponse: {
                                        ...part.functionResponse,
                                        response: {
                                            result: {
                                                ok: inner.ok !== false,
                                                contextPilotDeduplicated: true,
                                                reusedCid: hit.cid,
                                                originalTurnIdx: hit.turnIdx,
                                                note: compactMarker,
                                            },
                                        },
                                    },
                                });
                                continue;
                            }
                            else {
                                const cid = `ctx_${index.nextCidSeq}`;
                                index.nextCidSeq += 1;
                                seenDigests.set(digest61, { cid, turnIdx: tIdx, toolName, bytes: payloadStr.length });
                                index.blocks.push({
                                    cid,
                                    key: `${toolName}:${tIdx}:${digest61.slice(0, 8)}`,
                                    kind: 'tool_retrieval',
                                    digest61,
                                    title: toolName,
                                    topicKey: '',
                                    firstTurnIdx: tIdx,
                                    firstSeenRound: Math.floor(tIdx / 2),
                                    hitCount: 1,
                                    bytes: payloadStr.length,
                                });
                                if (index.blocks.length > DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES) {
                                    index.blocks.shift();
                                }
                            }
                        }
                    }
                }
            }
            if (typeof part.text === 'string' && part.text.length >= minThreshold) {
                const hasGroundingTag = part.text.includes('<kb-evidence>') ||
                    part.text.includes('<retrieval-grounding>') ||
                    part.text.includes('### KB Evidence');
                if (hasGroundingTag) {
                    const digest61 = computePrefixHash61(part.text.trim());
                    const hit = seenDigests.get(digest61);
                    if (hit) {
                        const compactText = `[ContextPilot: Reused ${hit.cid} grounding block (${part.text.length}B) — unchanged since turn #${hit.turnIdx}]`;
                        savedBytes += Math.max(0, part.text.length - compactText.length);
                        deduplicatedBlocks += 1;
                        turnChanged = true;
                        newParts.push({ ...part, text: compactText });
                        continue;
                    }
                    else {
                        const cid = `ctx_${index.nextCidSeq}`;
                        index.nextCidSeq += 1;
                        seenDigests.set(digest61, { cid, turnIdx: tIdx, toolName: 'grounding', bytes: part.text.length });
                        index.blocks.push({
                            cid,
                            key: `grounding:${tIdx}:${digest61.slice(0, 8)}`,
                            kind: 'grounding',
                            digest61,
                            title: 'grounding',
                            topicKey: '',
                            firstTurnIdx: tIdx,
                            firstSeenRound: Math.floor(tIdx / 2),
                            hitCount: 1,
                            bytes: part.text.length,
                        });
                        if (index.blocks.length > DEFAULT_CONTEXTPILOT_INDEX_MAX_ENTRIES) {
                            index.blocks.shift();
                        }
                    }
                }
            }
            newParts.push(part);
        }
        outTurns.push(turnChanged ? { ...turn, parts: newParts } : turn);
    }
    index.stats.deduplicatedBlocks += deduplicatedBlocks;
    index.stats.savedBytes += savedBytes;
    return {
        contents: outTurns,
        contextIndex: index,
        deduplicatedBlocks,
        savedBytes,
    };
}
/**
 * Stabilize coordinator retrieval grounding.
 */
export function stabilizeCoordinatorGrounding({ goal = '', searchResults = [], coherentUnits = [], weakTopics = [], topFocus = [], semanticClusters = [], conflicts = [], priorContextIndex = null, maxChars = 2600, } = {}) {
    const cleanGoal = String(goal || '').trim().toLowerCase();
    const goalTerms = cleanGoal.split(/[^a-z0-9]+/).filter(w => w.length >= 3);
    const rawHits = Array.isArray(searchResults) ? searchResults.slice(0, 8) : [];
    const candidateBlocks = rawHits.map((r, i) => ({
        key: normalizeRetrievalHitKey(r, i),
        kind: 'kb_hit',
        title: r?.title || 'Study Unit',
        topicKey: r?.topicKey || r?.subject || '',
        category: r?.category || 'KB',
        matchedQuestions: Array.isArray(r?.matchedQuestions) ? r.matchedQuestions.slice(0, 1) : [],
        snippet: r?.snippet || '',
        rawResult: r,
    }));
    const hadPriorHits = Boolean(priorContextIndex &&
        Array.isArray(priorContextIndex.blocks) &&
        priorContextIndex.blocks.some((b) => b?.kind === 'kb_hit'));
    // Slice top-6 deltas before applying U-shaped ordering so rank #1 is never truncated off the back edge.
    const indexed = indexAndDeduplicateContextBlocks(candidateBlocks, priorContextIndex, {
        preserveAdmissionOrder: true,
        lostInMiddleDelta: false,
    });
    const formatHitLine = (entry, idx) => {
        const r = entry.item?.rawResult || {};
        const topicPart = r.topicKey ? `topic_key=${r.topicKey}` : r.subject ? `subject=${r.subject}` : 'general';
        const cdu = (Array.isArray(coherentUnits) ? coherentUnits : []).find((u) => u.isCoherentUnit && Array.isArray(u.urls) && r.url && u.urls.includes(r.url));
        const span = cdu && Array.isArray(cdu.partRange)
            ? ` [CDU parts ${cdu.partRange[0]}-${cdu.partRange[1]}]`
            : '';
        const signals = [];
        if (r.outcome)
            signals.push(`Out:${r.outcome}`);
        if (r.viaGraph)
            signals.push(r.graphReason ? `Graph:${r.graphReason}` : '1-Hop Graph');
        if (r.viaBridge)
            signals.push(r.bridgeReason || 'O(1) Bridge');
        if (r.vecReason)
            signals.push(r.vecReason);
        const sigStr = signals.length ? ` · ${signals.join(' · ')}` : '';
        const isDup = entry.status === 'duplicate_in_batch' || entry.status === 'dedup_alias';
        const cidBadge = hadPriorHits || entry.status !== 'novel' ? ` (${entry.cid})` : '';
        if (isDup) {
            return `- [Hit ${idx + 1}] ${r.title || 'Study Unit'} [${entry.dedupAnnotation}]`;
        }
        const qPreview = Array.isArray(r.matchedQuestions) && r.matchedQuestions[0]
            ? ` · Q: "${String(r.matchedQuestions[0]).slice(0, 90)}"`
            : '';
        return `- [Hit ${idx + 1}] ${r.title || 'Study Unit'} (${r.category || 'KB'} · ${topicPart}${span}${sigStr})${cidBadge}${qPreview}`;
    };
    const sections = [];
    const prefixHits = indexed.prefixEntries.slice(0, 6);
    const rawDeltaHits = indexed.deltaEntries.slice(0, 6);
    const activeDeltaHits = rawDeltaHits.filter(e => e.status === 'updated_delta' || e.status === 'novel');
    const dupDeltaHits = rawDeltaHits.filter(e => e.status !== 'updated_delta' && e.status !== 'novel');
    const lostInMiddleApplied = activeDeltaHits.length > 2;
    const deltaHits = [
        ...(lostInMiddleApplied ? reorderLostInMiddle(activeDeltaHits) : activeDeltaHits),
        ...dupDeltaHits,
    ];
    if (hadPriorHits) {
        if (prefixHits.length > 0) {
            const lines = prefixHits.map((e, i) => formatHitLine(e, i));
            sections.push(`Matching KB Evidence (${prefixHits.length} cached prefix hits):\n${lines.join('\n')}`);
        }
        if (deltaHits.length > 0) {
            const baseIdx = prefixHits.length;
            const lines = deltaHits.map((e, i) => formatHitLine(e, baseIdx + i));
            sections.push(`Retrieval Deltas (${deltaHits.length} new/updated hits):\n${lines.join('\n')}`);
        }
    }
    else {
        const firstPassHits = [...prefixHits, ...deltaHits].slice(0, 6);
        if (firstPassHits.length > 0) {
            const lines = firstPassHits.map((e, i) => formatHitLine(e, i));
            sections.push(`Matching KB Evidence (${firstPassHits.length} hits):\n${lines.join('\n')}`);
        }
    }
    const weakList = [];
    const seenWeak = new Set();
    for (const entry of Array.isArray(weakTopics) ? weakTopics : []) {
        const label = Array.isArray(entry)
            ? `${entry[0]} (${entry[1]}x)`
            : String(entry?.label || entry?.topic || entry || '').trim();
        if (!label || seenWeak.has(label.toLowerCase()))
            continue;
        seenWeak.add(label.toLowerCase());
        weakList.push(label);
        if (weakList.length >= 6)
            break;
    }
    const focusItems = (Array.isArray(topFocus) ? topFocus : [])
        .slice(0, 2)
        .map((f) => {
        if (typeof f === 'string')
            return f.trim();
        const lbl = String(f?.label || f?.topic || '').trim();
        if (!lbl)
            return '';
        const score = Number.isFinite(Number(f?.priority)) ? Number(f.priority) : null;
        const tier = String(f?.tier || '').trim();
        const meta = [score !== null ? `Score: ${score}` : '', tier].filter(Boolean).join(' · ');
        return meta ? `${lbl} [${meta}]` : lbl;
    })
        .filter(Boolean);
    if (focusItems.length > 0) {
        sections.push(`Top 2 Focus (TutorLLM Priority): ${focusItems.join(' | ')}`);
    }
    if (weakList.length > 0) {
        sections.push(`Recurring Weak Topics / Mistake Radar:\n${weakList.map(l => `- ${l}`).join('\n')}`);
    }
    const clusterList = [];
    const seenClusters = new Set();
    for (const c of Array.isArray(semanticClusters) ? semanticClusters : []) {
        if (!c?.label)
            continue;
        if (goalTerms.length) {
            const hay = `${c.label} ${(c.concepts || []).join(' ')} ${(c.subjects || []).join(' ')}`.toLowerCase();
            if (!goalTerms.some(t => hay.includes(t)))
                continue;
        }
        const key = c.label.trim().toLowerCase();
        if (seenClusters.has(key))
            continue;
        seenClusters.add(key);
        clusterList.push(c);
        if (clusterList.length >= 4)
            break;
    }
    if (clusterList.length > 0) {
        sections.push(`Relevant Semantic Clusters:\n${clusterList
            .map(c => `- ${c.label}: ${(c.concepts || []).slice(0, 4).join(', ')}`)
            .join('\n')}`);
    }
    const conflictList = Array.isArray(conflicts) ? conflicts.slice(0, 3) : [];
    if (conflictList.length > 0) {
        sections.push(`Cross-Source Divergences to Verify:\n${conflictList
            .map((cf) => `- ${cf.topicLabel || 'Metric'}: ${cf.recencyNote || ''}`.trim())
            .join('\n')}`);
    }
    if (!sections.length) {
        return {
            text: '',
            contextIndex: indexed.index,
            stats: {
                prefixHitCount: 0,
                deltaCount: 0,
                deduplicatedCount: indexed.deduplicatedCount,
                savedBytes: indexed.savedBytes,
                prefixHash: '',
            },
        };
    }
    const joined = `\n### KB Evidence & Weak Radar Matching Goal\n${sections.join('\n\n')}`;
    const text = joined.length > maxChars ? `${joined.slice(0, Math.max(200, maxChars - 3))}...` : joined;
    return {
        text,
        contextIndex: indexed.index,
        stats: {
            prefixHitCount: prefixHits.length,
            deltaCount: deltaHits.length,
            deduplicatedCount: indexed.deduplicatedCount,
            savedBytes: indexed.savedBytes,
            lostInMiddleApplied,
            prefixHash: computePrefixHash61(sections[0] || ''),
        },
    };
}
/**
 * Track per-round local prefix-cache stability hits and upstream Gemini
 * `usageMetadata.cachedContentTokenCount` metrics.
 */
export function trackPrefixCacheTelemetry(priorContextIndex = null, { systemPrefixHash = '', toolPrefixHash = '', messagePrefixHash = '', sharedPrefixTurns = 0, usageMetadata = null, round = 0, } = {}) {
    const index = normalizeContextPilotIndex(priorContextIndex);
    const nextCombined = computePrefixHash61([systemPrefixHash || index.systemPrefixHash, toolPrefixHash || index.toolPrefixHash]);
    const hadPrevious = Boolean(index.stats.totalLookups > 0 && (index.systemPrefixHash || index.toolPrefixHash));
    const systemMatch = !systemPrefixHash || !index.systemPrefixHash || systemPrefixHash === index.systemPrefixHash;
    const toolMatch = !toolPrefixHash || !index.toolPrefixHash || toolPrefixHash === index.toolPrefixHash;
    const localPrefixHit = hadPrevious && systemMatch && toolMatch && Number(sharedPrefixTurns || 0) >= 0;
    index.stats.totalLookups += 1;
    if (localPrefixHit) {
        index.stats.prefixHits += 1;
    }
    else if (hadPrevious) {
        index.stats.prefixMisses += 1;
    }
    if (systemPrefixHash)
        index.systemPrefixHash = clampStr(systemPrefixHash, 32);
    if (toolPrefixHash)
        index.toolPrefixHash = clampStr(toolPrefixHash, 32);
    if (messagePrefixHash)
        index.messagePrefixHash = clampStr(messagePrefixHash, 32);
    index.combinedPrefixHash = nextCombined;
    index.stats.sharedPrefixTurns = Math.max(0, Math.round(Number(sharedPrefixTurns) || 0));
    index.stats.lastRound = Math.max(0, Math.round(Number(round) || 0));
    const promptTokens = Math.max(0, Math.round(Number(usageMetadata?.promptTokenCount || 0)));
    const cachedTokens = Math.max(0, Math.round(Number(usageMetadata?.cachedContentTokenCount || 0)));
    if (promptTokens > 0 || cachedTokens > 0) {
        index.stats.lastPromptTokens = promptTokens;
        index.stats.lastCachedTokens = cachedTokens;
        index.stats.promptTokensTotal += promptTokens;
        index.stats.cachedTokensTotal += cachedTokens;
        if (index.stats.promptTokensTotal > 0) {
            const rawRatio = index.stats.cachedTokensTotal / index.stats.promptTokensTotal;
            index.stats.kvCacheHitRatio = Number(Math.min(1, Math.max(0, rawRatio)).toFixed(4));
        }
    }
    return {
        contextIndex: index,
        localPrefixHit,
        kvCacheHitRatio: index.stats.kvCacheHitRatio,
    };
}
//# sourceMappingURL=contextpilot.js.map