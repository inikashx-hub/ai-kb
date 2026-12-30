/**
 * TiGER (Temporal & In-Graph Episodic Retrieval) Core.
 * Pure runtime-agnostic temporal interval math, natural-language comparison
 * cue detection, and hybrid HNSW-like proximity + temporal bridge graph index.
 */
import { binarySignCosEstimate, decodeInt8B64, dotFloat, } from './search/index.js';
export const TIGER_GRAPH_ACTIVATE_THRESHOLD = 240;
const DAY_MS = 86_400_000;
export function normalizeTemporalInterval({ validFromMs = undefined, validToMs = undefined, fallbackMs = 0, } = {}) {
    const fb = Math.max(0, Number(fallbackMs) || 0);
    const vfNum = Number(validFromMs);
    const vf = Number.isFinite(vfNum) && vfNum > 0 ? Math.trunc(vfNum) : fb;
    let vt = null;
    if (validToMs !== null && validToMs !== undefined && validToMs !== '') {
        const vtNum = Number(validToMs);
        if (Number.isFinite(vtNum) && vtNum >= 0) {
            vt = Math.trunc(vtNum);
        }
    }
    return { validFromMs: vf, validToMs: vt };
}
export function intervalOverlapsWindow(validFromMs, validToMs, startMs = 0, endMs = null) {
    const rawVf = Number(validFromMs);
    let vf = Number.isFinite(rawVf) ? Math.max(0, rawVf) : 0;
    const rawVt = validToMs === null || validToMs === undefined || validToMs === ''
        ? null
        : Number(validToMs);
    let vt = rawVt !== null && Number.isFinite(rawVt) ? Math.max(0, rawVt) : null;
    if (vt !== null && vt < vf) {
        const tmp = vf;
        vf = vt;
        vt = tmp;
    }
    const rawQs = Number(startMs);
    const qs = Number.isFinite(rawQs) ? Math.max(0, rawQs) : 0;
    const rawQe = endMs === null || endMs === undefined ? Number.NaN : Number(endMs);
    const qe = Number.isFinite(rawQe) && rawQe > 0 ? rawQe : null;
    if (qe !== null && vf > qe) {
        return false;
    }
    if (vt === null)
        return true;
    if (vf === vt) {
        return qe !== null ? vf >= qs && vf <= qe : vf >= qs;
    }
    return qe !== null && qs === qe ? vt >= qs : vt > qs;
}
export function resolveTemporalQuerySpec(opts = {}, nowMs = Date.now()) {
    const src = opts && typeof opts === 'object' ? opts : {};
    const tr = src.timeRange && typeof src.timeRange === 'object' ? src.timeRange : {};
    const merged = { ...tr, ...src };
    const label = String(merged.label || '').trim();
    const rawNow = Number(nowMs);
    const refNow = Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now();
    const asOfRaw = Number(merged.asOfMs);
    if (Number.isFinite(asOfRaw) && asOfRaw > 0) {
        const asOfMs = Math.trunc(asOfRaw);
        return {
            hasFilter: true,
            mode: 'point_in_time',
            asOfMs,
            startMs: asOfMs,
            endMs: asOfMs,
            label: label || `asOf:${new Date(asOfMs).toISOString().slice(0, 10)}`,
        };
    }
    const parseDateMs = (raw, isEnd = false) => {
        const s = String(raw || '').trim();
        if (!s)
            return 0;
        const ms = Date.parse(s);
        if (!Number.isFinite(ms) || ms <= 0)
            return 0;
        if (isEnd && /^\d{4}-\d{2}-\d{2}$/.test(s)) {
            return Math.trunc(ms + DAY_MS - 1);
        }
        return Math.trunc(ms);
    };
    const recencyRaw = Number(merged.recencyDays);
    if (Number.isFinite(recencyRaw) && recencyRaw > 0) {
        const startMs = Math.max(0, Math.trunc(refNow - recencyRaw * DAY_MS));
        const endMs = Math.trunc(refNow);
        return {
            hasFilter: true,
            mode: 'range',
            asOfMs: 0,
            startMs,
            endMs,
            label: label || `last ${recencyRaw}d`,
        };
    }
    const startRaw = Number(merged.startMs ?? merged.fromMs);
    const parsedFrom = parseDateMs(merged.dateFrom, false);
    const effectiveStart = Number.isFinite(startRaw) && startRaw > 0 ? Math.trunc(startRaw) : parsedFrom;
    const endRaw = merged.endMs !== undefined ? merged.endMs : merged.toMs;
    const endNum = endRaw !== null && endRaw !== undefined && endRaw !== '' ? Number(endRaw) : null;
    const parsedTo = parseDateMs(merged.dateTo, true);
    const effectiveEnd = endNum !== null && Number.isFinite(endNum) && endNum > 0
        ? Math.trunc(endNum)
        : parsedTo > 0
            ? parsedTo
            : null;
    if (effectiveStart > 0 || (effectiveEnd !== null && effectiveEnd > 0)) {
        return {
            hasFilter: true,
            mode: 'range',
            asOfMs: 0,
            startMs: effectiveStart > 0 ? effectiveStart : 0,
            endMs: effectiveEnd,
            label: label || 'range',
        };
    }
    return {
        hasFilter: false,
        mode: 'all',
        asOfMs: 0,
        startMs: 0,
        endMs: null,
        label: label || '',
        nowMs: refNow,
    };
}
function resolveNamedTimePhrase(phrase = '', nowMs = Date.now()) {
    const s = String(phrase || '').toLowerCase();
    if (/\blast\s+month\b|\bprevious\s+month\b|\b60\s*days?\b/.test(s)) {
        return {
            startMs: nowMs - 60 * DAY_MS,
            endMs: nowMs - 21 * DAY_MS,
            label: 'last month',
        };
    }
    if (/\b2\s*weeks?\s+ago\b|\btwo\s+weeks?\s+ago\b/.test(s)) {
        return {
            startMs: nowMs - 21 * DAY_MS,
            endMs: nowMs - 7 * DAY_MS,
            label: 'two weeks ago',
        };
    }
    if (/\blast\s+week\b|\bprevious\s+week\b/.test(s)) {
        return {
            startMs: nowMs - 14 * DAY_MS,
            endMs: nowMs - 7 * DAY_MS,
            label: 'last week',
        };
    }
    if (/\bthis\s+week\b|\brecent\b|\blast\s+7\s*days?\b/.test(s)) {
        return {
            startMs: nowMs - 7 * DAY_MS,
            endMs: nowMs,
            label: 'this week',
        };
    }
    if (/\byesterday\b/.test(s)) {
        return {
            startMs: nowMs - 2 * DAY_MS,
            endMs: nowMs - DAY_MS,
            label: 'yesterday',
        };
    }
    if (/\btoday\b/.test(s)) {
        return {
            startMs: nowMs - DAY_MS,
            endMs: nowMs,
            label: 'today',
        };
    }
    return null;
}
export function detectTemporalComparisonCue(query = '', nowMs = Date.now()) {
    const q = String(query || '').trim();
    if (!q) {
        return { isComparison: false, baselineWindow: null, targetWindow: null };
    }
    const splitMatch = q.match(/(.+?)\s+(?:vs\.?|versus|compared\s+(?:to|with)|against)\s+(.+)/i);
    if (splitMatch) {
        const leftWin = resolveNamedTimePhrase(splitMatch[1], nowMs);
        const rightWin = resolveNamedTimePhrase(splitMatch[2], nowMs);
        if (leftWin && rightWin) {
            const leftIsLater = leftWin.startMs > rightWin.startMs ||
                (leftWin.startMs === rightWin.startMs && leftWin.endMs > rightWin.endMs);
            return {
                isComparison: true,
                baselineWindow: leftIsLater ? rightWin : leftWin,
                targetWindow: leftIsLater ? leftWin : rightWin,
            };
        }
    }
    if (/\b(spik|increas|regress|trend|chang|shift|compar)\w*/i.test(q)) {
        if (/\blast\s+month\b/i.test(q) && /\bthis\s+week\b/i.test(q)) {
            return {
                isComparison: true,
                baselineWindow: { startMs: nowMs - 60 * DAY_MS, endMs: nowMs - 21 * DAY_MS, label: 'last month' },
                targetWindow: { startMs: nowMs - 7 * DAY_MS, endMs: nowMs, label: 'this week' },
            };
        }
        if (/\blast\s+week\b/i.test(q) && /\bthis\s+week\b/i.test(q)) {
            return {
                isComparison: true,
                baselineWindow: { startMs: nowMs - 14 * DAY_MS, endMs: nowMs - 7 * DAY_MS, label: 'last week' },
                targetWindow: { startMs: nowMs - 7 * DAY_MS, endMs: nowMs, label: 'this week' },
            };
        }
    }
    return { isComparison: false, baselineWindow: null, targetWindow: null };
}
export class TigerTemporalGraphIndex {
    maxNeighbors;
    temporalWindowMs;
    nodes;
    _decodedFloatCache;
    constructor({ maxNeighbors = 16, temporalWindowMs = 14 * DAY_MS } = {}) {
        this.maxNeighbors = Math.max(4, Math.min(64, Number(maxNeighbors) || 16));
        this.temporalWindowMs = Math.max(DAY_MS, Number(temporalWindowMs) || 14 * DAY_MS);
        this.nodes = new Map();
        this._decodedFloatCache = new Map();
    }
    clear() {
        this.nodes.clear();
        this._decodedFloatCache.clear();
    }
    _getDecodedVec(node) {
        if (!node || !node.vecI8 || !(Number(node.vecScale) > 0))
            return null;
        const cached = this._decodedFloatCache.get(node.id);
        if (cached && cached.vecI8 === node.vecI8 && cached.vecScale === node.vecScale) {
            return cached.vec;
        }
        const vec = decodeInt8B64(node.vecI8, Number(node.vecScale));
        this._decodedFloatCache.set(node.id, {
            vecI8: node.vecI8,
            vecScale: node.vecScale,
            vec,
        });
        return vec;
    }
    _nodeSimilarity(a, b) {
        if (!a || !b || a.id === b.id)
            return 0;
        let sim = 0;
        if (a.b1Words && b.b1Words && a.vecKind === b.vecKind) {
            const dim = Number(a.vecDim || b.vecDim || 256);
            sim = Math.max(0, binarySignCosEstimate(a.b1Words, b.b1Words, dim));
        }
        const dt = Math.abs(Number(a.occurredAtMs || 0) - Number(b.occurredAtMs || 0));
        const tempBonus = dt <= this.temporalWindowMs ? 0.12 * (1 - dt / this.temporalWindowMs) : 0;
        const entA = new Set(Array.isArray(a.entityKeys) ? a.entityKeys : []);
        let sharedEnts = 0;
        if (entA.size > 0 && Array.isArray(b.entityKeys)) {
            for (const k of b.entityKeys) {
                if (entA.has(k))
                    sharedEnts += 1;
            }
        }
        const entBonus = Math.min(0.25, sharedEnts * 0.12);
        return Number((sim + tempBonus + entBonus).toFixed(4));
    }
    hydrate({ nodes = [], edges = [] } = {}) {
        this.clear();
        for (const raw of Array.isArray(nodes) ? nodes : []) {
            if (!raw?.id)
                continue;
            this.nodes.set(raw.id, {
                ...raw,
                neighbors: [],
            });
        }
        for (const ed of Array.isArray(edges) ? edges : []) {
            const src = this.nodes.get(ed?.sourceId);
            if (!src || !ed?.targetId || !this.nodes.has(ed.targetId))
                continue;
            src.neighbors.push({
                targetId: ed.targetId,
                sim: Number(ed.sim || 0),
                targetTimeMs: Number(ed.targetTimeMs || 0),
                validFromMs: Number(ed.validFromMs || 0),
                validToMs: ed.validToMs ?? null,
                isTemporalBridge: Boolean(ed.isTemporalBridge),
            });
        }
        for (const node of this.nodes.values()) {
            if (node.neighbors.length > this.maxNeighbors) {
                node.neighbors.sort((a, b) => b.sim - a.sim);
                node.neighbors.length = this.maxNeighbors;
            }
        }
    }
    _connectNode(node, dirtySources) {
        const candidates = [];
        const allNodes = Array.from(this.nodes.values());
        const maxSample = allNodes.length > 360 ? 220 : allNodes.length;
        const step = maxSample < allNodes.length ? Math.max(1, Math.floor(allNodes.length / maxSample)) : 1;
        for (let i = 0; i < allNodes.length; i += step) {
            const other = allNodes[i];
            if (!other || other.id === node.id)
                continue;
            const sim = this._nodeSimilarity(node, other);
            const isTemporalBridge = Math.abs(Number(node.occurredAtMs || 0) - Number(other.occurredAtMs || 0)) <= this.temporalWindowMs;
            if (sim > 0.1 || isTemporalBridge) {
                candidates.push({
                    targetId: other.id,
                    sim,
                    targetTimeMs: Number(other.occurredAtMs || 0),
                    validFromMs: Number(other.validFromMs || other.occurredAtMs || 0),
                    validToMs: other.validToMs ?? null,
                    isTemporalBridge,
                });
            }
        }
        candidates.sort((a, b) => b.sim - a.sim || b.targetTimeMs - a.targetTimeMs);
        node.neighbors = candidates.slice(0, this.maxNeighbors);
        dirtySources.add(node.id);
        for (const nb of node.neighbors.slice(0, 6)) {
            const target = this.nodes.get(nb.targetId);
            if (!target)
                continue;
            if (!target.neighbors.some((x) => x.targetId === node.id)) {
                target.neighbors.push({
                    targetId: node.id,
                    sim: nb.sim,
                    targetTimeMs: Number(node.occurredAtMs || 0),
                    validFromMs: Number(node.validFromMs || node.occurredAtMs || 0),
                    validToMs: node.validToMs ?? null,
                    isTemporalBridge: nb.isTemporalBridge,
                });
                target.neighbors.sort((a, b) => b.sim - a.sim);
                if (target.neighbors.length > this.maxNeighbors) {
                    target.neighbors.length = this.maxNeighbors;
                }
                dirtySources.add(target.id);
            }
        }
    }
    upsertNode(rawNode, { reconnect = true } = {}) {
        if (!rawNode?.id)
            return { dirtySourceIds: [] };
        const existing = this.nodes.get(rawNode.id);
        const node = {
            ...rawNode,
            neighbors: existing ? existing.neighbors : [],
        };
        this.nodes.set(node.id, node);
        this._decodedFloatCache.delete(node.id);
        const dirtySources = new Set();
        if (reconnect) {
            this._connectNode(node, dirtySources);
        }
        return { dirtySourceIds: Array.from(dirtySources) };
    }
    removeNode(id) {
        if (!this.nodes.has(id))
            return false;
        this.nodes.delete(id);
        this._decodedFloatCache.delete(id);
        for (const n of this.nodes.values()) {
            n.neighbors = n.neighbors.filter((nb) => nb.targetId !== id);
        }
        return true;
    }
    rebuildAllEdges() {
        const dirty = new Set();
        for (const node of this.nodes.values()) {
            this._connectNode(node, dirty);
        }
        return Array.from(dirty);
    }
    search({ localQVec = null, localQB1 = null, denseQVec = null, denseQB1 = null, startMs = 0, endMs = null, sourceKind = 'all', includeQuarantined = false, b1PruneThreshold = 0.08, queryTokens = [], topEntKeys = new Set(), limit = 10, nowMs = Date.now(), } = {}) {
        const rawStart = Number(startMs);
        const effStart = Number.isFinite(rawStart) && rawStart > 0 ? rawStart : 0;
        const rawEnd = endMs !== null && endMs !== undefined ? Number(endMs) : Number.NaN;
        const effEnd = Number.isFinite(rawEnd) && rawEnd > 0 ? rawEnd : null;
        const hasTimeFilter = effStart > 0 || effEnd !== null;
        const rawNow = Number(nowMs);
        const refEndMs = effEnd !== null ? effEnd : (Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now());
        const tokens = Array.isArray(queryTokens)
            ? queryTokens.map(t => String(t ?? '').trim().toLowerCase()).filter(Boolean)
            : [];
        const entSet = topEntKeys instanceof Set ? topEntKeys : new Set(Array.isArray(topEntKeys) ? topEntKeys : []);
        const rangeCandidates = [];
        for (const node of this.nodes.values()) {
            if (!includeQuarantined && node.taintStatus !== 'approved')
                continue;
            if (sourceKind !== 'all' && node.sourceKind !== sourceKind)
                continue;
            if (hasTimeFilter) {
                const occ = Number(node.occurredAtMs || 0);
                if (effStart > 0 && occ < effStart)
                    continue;
                if (effEnd !== null && occ > effEnd)
                    continue;
            }
            rangeCandidates.push(node);
        }
        const candidateMap = new Map();
        for (const c of rangeCandidates) {
            candidateMap.set(c.id, c);
            for (const nb of c.neighbors || []) {
                if (candidateMap.has(nb.targetId))
                    continue;
                const nObj = this.nodes.get(nb.targetId);
                if (!nObj)
                    continue;
                if (!includeQuarantined && nObj.taintStatus !== 'approved')
                    continue;
                if (sourceKind !== 'all' && nObj.sourceKind !== sourceKind)
                    continue;
                if (hasTimeFilter) {
                    const occ = Number(nObj.occurredAtMs || 0);
                    if (effStart > 0 && occ < effStart)
                        continue;
                    if (effEnd !== null && occ > effEnd)
                        continue;
                }
                candidateMap.set(nObj.id, nObj);
            }
        }
        let tierBRefined = 0;
        let prunedByB1 = 0;
        const scored = [];
        for (const node of candidateMap.values()) {
            const entityKeys = Array.isArray(node.entityKeys) ? node.entityKeys : [];
            const hay = `${node.title} ${node.summary} ${entityKeys.join(' ')}`.toLowerCase();
            const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
            const rowKind = node.vecKind === 'dense' ? 'dense' : 'local';
            const activeQVec = rowKind === 'dense' ? denseQVec : localQVec;
            const activeQB1 = rowKind === 'dense' ? denseQB1 : localQB1;
            const epDim = Number(node.vecDim || 256) || 256;
            let b1Score = 0;
            let vecScore = 0;
            if (activeQVec && activeQB1) {
                if (node.b1Words) {
                    b1Score = binarySignCosEstimate(activeQB1, node.b1Words, epDim);
                }
                const passTierA = hits > 0 || !node.b1Words || b1Score >= b1PruneThreshold;
                if (passTierA) {
                    const epFloat = this._getDecodedVec(node);
                    if (epFloat) {
                        vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
                        tierBRefined += 1;
                    }
                }
                else {
                    prunedByB1 += 1;
                }
            }
            const ageDays = Math.max(0, (refEndMs - Number(node.occurredAtMs || refEndMs)) / DAY_MS);
            const recencyBoost = 0.08 * Math.exp(-ageDays / 30);
            const entOverlap = entityKeys.reduce((acc, k) => acc + (entSet.has(k) ? 1 : 0), 0);
            const rawSal = Number(node.salience);
            const effSal = Number.isFinite(rawSal) ? Math.max(0, rawSal) : 0.6;
            const score = effSal +
                hits * 0.35 +
                vecScore * 1.15 +
                Math.min(0.24, entOverlap * 0.12) +
                recencyBoost;
            scored.push({
                id: node.id,
                sourceKind: node.sourceKind,
                sourceRef: node.sourceRef || '',
                title: node.title || '',
                summary: node.summary || '',
                entityKeys,
                salience: Number.isFinite(rawSal) ? rawSal : 0.7,
                taintStatus: node.taintStatus || 'approved',
                taintedReason: node.taintedReason || '',
                occurredAtMs: Number(node.occurredAtMs || 0),
                vecKind: rowKind,
                b1Score: Number(b1Score.toFixed(4)),
                vecScore: Number(vecScore.toFixed(4)),
                score,
            });
        }
        scored.sort((a, b) => b.score - a.score || b.occurredAtMs - a.occurredAtMs);
        return {
            results: scored.slice(0, Math.max(1, Number(limit) || 10)),
            stats: {
                indexMode: 'tiger_graph',
                totalNodes: this.nodes.size,
                rangeCandidates: candidateMap.size,
                tierBRefined,
                prunedByB1,
            },
        };
    }
}
//# sourceMappingURL=tiger-graph.js.map