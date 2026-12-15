/**
 * TiGER: Versioned Unified Proximity Graph Index & Temporal Interval Algebra
 * (Inspired by Chung & Zhao, 2026 — arXiv:2608.27663)
 *
 * Pure runtime-agnostic ESM module (zero Node/DOM globals).
 * Provides:
 * - Half-open temporal validity interval algebra [validFromMs, validToMs)
 * - Natural-language temporal window & comparison cue parsing
 * - Single unified versioned proximity graph (Vamana-style alpha-RNG + temporal-strata bridges)
 *   supporting arbitrary time-range and point-in-time approximate nearest neighbor queries
 *   without maintaining O(T^2) per-window indices.
 */

import {
  binarySignCosEstimate,
  decodeInt8B64,
  dotFloat,
  parseIsoDateMs,
  parseMaxDateRangeEndMs,
} from './search-core.mjs';

export const TIGER_DEFAULT_MAX_DEGREE = 16;
export const TIGER_DEFAULT_TEMPORAL_SLOTS = 6;
export const TIGER_DEFAULT_ALPHA = 1.2;
export const TIGER_GRAPH_ACTIVATE_THRESHOLD = 64;

const DAY_MS = 86_400_000;

export function normalizeTemporalInterval({ validFromMs = 0, validToMs = null, fallbackMs = 0 } = {}) {
  const rawFrom = Number(validFromMs);
  const rawFallback = Number(fallbackMs);
  const vf = Number.isFinite(rawFrom) && rawFrom > 0
    ? Math.floor(rawFrom)
    : (Number.isFinite(rawFallback) && rawFallback > 0 ? Math.floor(rawFallback) : 0);

  let vt = null;
  if (validToMs !== null && validToMs !== undefined && validToMs !== '' && validToMs !== Infinity) {
    const numTo = Number(validToMs);
    if (Number.isFinite(numTo) && numTo > 0) {
      vt = Math.max(vf, Math.floor(numTo));
    }
  }
  return { validFromMs: vf, validToMs: vt };
}

/**
 * Half-open interval [validFromMs, validToMs) overlap with query window [queryStartMs, queryEndMs].
 * Special case: point-instant intervals where validFromMs === validToMs match iff query covers that instant.
 */
export function intervalOverlapsWindow(validFromMs, validToMs, queryStartMs = 0, queryEndMs = null) {
  const vf = Math.max(0, Number(validFromMs) || 0);
  const vt = (validToMs === null || validToMs === undefined || validToMs === Infinity)
    ? null
    : Math.max(vf, Number(validToMs) || 0);

  const qs = Math.max(0, Number(queryStartMs) || 0);
  const hasUpper = queryEndMs !== null && queryEndMs !== undefined && queryEndMs !== Infinity && Number(queryEndMs) > 0;
  const qe = hasUpper ? Math.max(qs, Number(queryEndMs) || 0) : null;

  if (qe !== null && vf > qe) return false;
  if (vt !== null) {
    if (vt < qs) return false;
    if (vt === qs) {
      return vf === vt && vf === qs;
    }
  }
  return true;
}

export function resolveTemporalQuerySpec(params = {}, nowMs = Date.now()) {
  const p = params && typeof params === 'object' ? params : {};
  const tr = p.timeRange && typeof p.timeRange === 'object' ? p.timeRange : {};

  const rawAsOf = p.asOfMs ?? p.pointInTimeMs ?? tr.asOfMs ?? tr.pointInTimeMs ?? p.asOf ?? tr.asOf ?? null;
  if (rawAsOf !== null && rawAsOf !== undefined && rawAsOf !== '') {
    const asOfMs = typeof rawAsOf === 'number'
      ? (Number.isFinite(rawAsOf) && rawAsOf > 0 ? Math.floor(rawAsOf) : 0)
      : parseIsoDateMs(rawAsOf);
    if (asOfMs > 0) {
      return {
        hasFilter: true,
        mode: 'point_in_time',
        startMs: asOfMs,
        endMs: asOfMs,
        asOfMs,
        label: String(tr.label || p.timeLabel || `asOf:${asOfMs}`),
      };
    }
  }

  let startMs = 0;
  const rawStart = p.startMs ?? p.validFromMs ?? tr.startMs ?? tr.validFromMs ?? p.dateFrom ?? tr.dateFrom ?? tr.from ?? null;
  if (rawStart !== null && rawStart !== undefined && rawStart !== '') {
    startMs = typeof rawStart === 'number'
      ? (Number.isFinite(rawStart) && rawStart > 0 ? Math.floor(rawStart) : 0)
      : parseIsoDateMs(rawStart);
  }

  const recencyDaysRaw = Number(p.recencyDays ?? tr.recencyDays ?? 0);
  if (Number.isFinite(recencyDaysRaw) && recencyDaysRaw > 0) {
    const winStart = Math.max(1, Math.floor(nowMs - recencyDaysRaw * DAY_MS));
    startMs = Math.max(startMs, winStart);
  }

  let endMs = null;
  const rawEnd = p.endMs ?? p.validToMs ?? tr.endMs ?? tr.validToMs ?? p.dateTo ?? tr.dateTo ?? tr.to ?? null;
  if (rawEnd !== null && rawEnd !== undefined && rawEnd !== '') {
    const parsedEnd = typeof rawEnd === 'number'
      ? (Number.isFinite(rawEnd) && rawEnd > 0 ? Math.floor(rawEnd) : 0)
      : parseMaxDateRangeEndMs(rawEnd);
    if (parsedEnd > 0) endMs = parsedEnd;
  }

  if (endMs !== null && startMs > endMs) {
    const tmp = startMs;
    startMs = endMs;
    endMs = tmp;
  }

  const hasFilter = startMs > 0 || endMs !== null;
  return {
    hasFilter,
    mode: hasFilter ? 'range' : 'unbounded',
    startMs,
    endMs,
    asOfMs: null,
    label: String(tr.label || p.timeLabel || ''),
  };
}

export function parseSingleTemporalWindowCue(phrase = '', nowMs = Date.now()) {
  const s = String(phrase || '').toLowerCase().trim();
  if (!s) return null;
  const ref = Math.max(1, Number(nowMs) || Date.now());

  if (/\btoday\b/.test(s)) {
    return { startMs: ref - DAY_MS, endMs: ref, label: 'today' };
  }
  if (/\byesterday\b/.test(s)) {
    return { startMs: ref - 2 * DAY_MS, endMs: ref - DAY_MS, label: 'yesterday' };
  }
  if (/\b(this\s+week|past\s+7\s+days|last\s+7\s+days|past\s+week)\b/.test(s)) {
    return { startMs: ref - 7 * DAY_MS, endMs: ref, label: 'this week' };
  }
  if (/\b(last\s+week|previous\s+week|prior\s+week)\b/.test(s)) {
    return { startMs: ref - 14 * DAY_MS, endMs: ref - 7 * DAY_MS, label: 'last week' };
  }
  if (/\b(this\s+month|past\s+30\s+days|last\s+30\s+days)\b/.test(s)) {
    return { startMs: ref - 30 * DAY_MS, endMs: ref, label: 'this month' };
  }
  if (/\b(before\s+last\s+month(?:'s)?(?:\s+mock)?|last\s+month(?:'s)?(?:\s+mock)?|previous\s+month|prior\s+month)\b/.test(s)) {
    return { startMs: ref - 60 * DAY_MS, endMs: ref - 21 * DAY_MS, label: 'last month' };
  }
  const mDays = s.match(/\blast\s+(\d{1,3})\s+days?\b/);
  if (mDays) {
    const d = Math.max(1, Math.min(365, Number(mDays[1]) || 7));
    return { startMs: ref - d * DAY_MS, endMs: ref, label: `last ${d} days` };
  }
  return null;
}

export function detectTemporalComparisonCue(query = '', nowMs = Date.now()) {
  const q = String(query || '').trim();
  if (!q) return { isComparison: false };
  const hasCompareSignal = /\b(vs\.?|versus|compared\s+to|compare|spiked?|spike|changed|trend|shift)\b/i.test(q);
  if (!hasCompareSignal) return { isComparison: false };

  const parts = q.split(/\b(?:vs\.?|versus|compared\s+to)\b/i);
  if (parts.length >= 2) {
    const leftCue = parseSingleTemporalWindowCue(parts[0], nowMs);
    const rightCue = parseSingleTemporalWindowCue(parts.slice(1).join(' '), nowMs);
    if (leftCue && rightCue) {
      const [baselineWindow, targetWindow] = leftCue.startMs <= rightCue.startMs
        ? [leftCue, rightCue]
        : [rightCue, leftCue];
      return {
        isComparison: true,
        baselineWindow,
        targetWindow,
        label: `${baselineWindow.label} vs ${targetWindow.label}`,
      };
    }
  }

  if (/\b(spiked?|spike|trend|shift)\b/i.test(q)) {
    const ref = Math.max(1, Number(nowMs) || Date.now());
    if (/last\s+month/i.test(q) && /this\s+week/i.test(q)) {
      return {
        isComparison: true,
        baselineWindow: { startMs: ref - 60 * DAY_MS, endMs: ref - 21 * DAY_MS, label: 'last month' },
        targetWindow: { startMs: ref - 7 * DAY_MS, endMs: ref, label: 'this week' },
        label: 'last month vs this week',
      };
    }
    if (/last\s+week/i.test(q) && /this\s+week/i.test(q)) {
      return {
        isComparison: true,
        baselineWindow: { startMs: ref - 14 * DAY_MS, endMs: ref - 7 * DAY_MS, label: 'last week' },
        targetWindow: { startMs: ref - 7 * DAY_MS, endMs: ref, label: 'this week' },
        label: 'last week vs this week',
      };
    }
  }

  return { isComparison: false };
}

function lowerBoundTimeline(timeline, targetMs) {
  let lo = 0;
  let hi = timeline.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timeline[mid].occurredAtMs < targetMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundTimeline(timeline, targetMs) {
  let lo = 0;
  let hi = timeline.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timeline[mid].occurredAtMs <= targetMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

class MaxHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    this.items.push(item);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].score >= this.items[idx].score) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }
  pop() {
    if (!this.items.length) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const l = idx * 2 + 1;
        const r = l + 1;
        let best = idx;
        if (l < len && this.items[l].score > this.items[best].score) best = l;
        if (r < len && this.items[r].score > this.items[best].score) best = r;
        if (best === idx) break;
        const tmp = this.items[idx];
        this.items[idx] = this.items[best];
        this.items[best] = tmp;
        idx = best;
      }
    }
    return top;
  }
}

export class TigerTemporalGraphIndex {
  constructor({
    maxDegree = TIGER_DEFAULT_MAX_DEGREE,
    temporalSlots = TIGER_DEFAULT_TEMPORAL_SLOTS,
    alpha = TIGER_DEFAULT_ALPHA,
  } = {}) {
    this.maxDegree = Math.max(4, Number(maxDegree) || TIGER_DEFAULT_MAX_DEGREE);
    this.temporalSlots = Math.max(2, Math.min(this.maxDegree - 2, Number(temporalSlots) || TIGER_DEFAULT_TEMPORAL_SLOTS));
    this.alpha = Math.max(1.0, Number(alpha) || TIGER_DEFAULT_ALPHA);
    this.nodes = new Map();
    this.sortedTimeline = [];
  }

  get size() {
    return this.nodes.size;
  }

  clear() {
    this.nodes.clear();
    this.sortedTimeline = [];
  }

  _getFloatVec(node) {
    if (!node) return null;
    if (node._floatVec) return node._floatVec;
    if (!node.vecI8 || !(node.vecScale > 0)) return null;
    node._floatVec = decodeInt8B64(node.vecI8, Number(node.vecScale));
    return node._floatVec;
  }

  _nodeSimilarity(a, b) {
    if (!a || !b) return 0;
    let sim = 0;
    if (a.vecKind === b.vecKind) {
      const va = this._getFloatVec(a);
      const vb = this._getFloatVec(b);
      if (va && vb) {
        sim = Math.max(0, dotFloat(va, vb));
      } else if (a.b1Words && b.b1Words) {
        sim = Math.max(0, binarySignCosEstimate(a.b1Words, b.b1Words, a.vecDim || 256));
      }
    } else if (a.b1Words && b.b1Words && a.vecDim === b.vecDim) {
      sim = Math.max(0, binarySignCosEstimate(a.b1Words, b.b1Words, a.vecDim || 256)) * 0.35;
    }

    if (a.entityKeys?.length && b.entityKeys?.length) {
      const setA = new Set(a.entityKeys);
      let shared = 0;
      for (const k of b.entityKeys) {
        if (setA.has(k)) shared += 1;
      }
      if (shared > 0) {
        sim += Math.min(0.28, shared * 0.14);
      }
    }
    return Number(Math.min(1.5, sim).toFixed(4));
  }

  _insertTimelineEntry(id, occurredAtMs) {
    const existingIdx = this.sortedTimeline.findIndex(item => item.id === id);
    if (existingIdx !== -1) {
      this.sortedTimeline.splice(existingIdx, 1);
    }
    const pos = lowerBoundTimeline(this.sortedTimeline, occurredAtMs);
    this.sortedTimeline.splice(pos, 0, { id, occurredAtMs });
  }

  _removeTimelineEntry(id) {
    const idx = this.sortedTimeline.findIndex(item => item.id === id);
    if (idx !== -1) this.sortedTimeline.splice(idx, 1);
  }

  /**
   * TiGER Temporal-Aware Vamana Alpha-RNG Pruning:
   * Preserves both global similarity hubs and temporally-stratified local neighbors
   * so arbitrary time-range queries stay connected inside one unified index.
   */
  _selectTemporalDiverseNeighbors(node, candidates) {
    const sorted = [...candidates]
      .filter(c => c.targetId !== node.id)
      .sort((a, b) => b.sim - a.sim);

    const selected = [];
    const selectedIds = new Set();

    // Pass 1: Reserve temporal-epoch neighbors near node.occurredAtMs
    const nodePos = lowerBoundTimeline(this.sortedTimeline, node.occurredAtMs);
    const localWindowIds = new Set();
    const span = Math.max(this.temporalSlots * 2, 12);
    const lo = Math.max(0, nodePos - span);
    const hi = Math.min(this.sortedTimeline.length, nodePos + span + 1);
    for (let i = lo; i < hi; i += 1) {
      const tid = this.sortedTimeline[i].id;
      if (tid !== node.id) localWindowIds.add(tid);
    }

    const temporalCands = sorted.filter(c => localWindowIds.has(c.targetId));
    for (const c of temporalCands) {
      if (selected.length >= this.temporalSlots) break;
      selected.push({ ...c, isTemporalBridge: 1 });
      selectedIds.add(c.targetId);
    }

    // Pass 2: Global Vamana alpha-RNG diversity fill
    for (const c of sorted) {
      if (selected.length >= this.maxDegree) break;
      if (selectedIds.has(c.targetId)) continue;
      const candNode = this.nodes.get(c.targetId);
      if (!candNode) continue;

      const distU = Math.max(0.001, 1.5 - c.sim);
      let occluded = false;
      for (const p of selected) {
        const pNode = this.nodes.get(p.targetId);
        if (!pNode) continue;
        // Only prune if p is both closer in similarity AND temporally close to c
        const simPW = this._nodeSimilarity(pNode, candNode);
        const distPW = Math.max(0.001, 1.5 - simPW);
        const distUP = Math.max(0.001, 1.5 - p.sim);
        const sameEpoch = Math.abs(pNode.occurredAtMs - candNode.occurredAtMs) <= 7 * DAY_MS;
        if (sameEpoch && distUP < distU && this.alpha * distPW < distU) {
          occluded = true;
          break;
        }
      }
      if (!occluded) {
        selected.push({ ...c, isTemporalBridge: 0 });
        selectedIds.add(c.targetId);
      }
    }

    // Backfill if alpha pruning left degree under maxDegree
    for (const c of sorted) {
      if (selected.length >= this.maxDegree) break;
      if (selectedIds.has(c.targetId)) continue;
      selected.push({ ...c, isTemporalBridge: 0 });
      selectedIds.add(c.targetId);
    }

    return selected;
  }

  hydrate({ nodes = [], edges = [] } = {}) {
    this.clear();
    for (const raw of Array.isArray(nodes) ? nodes : []) {
      if (!raw || !raw.id) continue;
      const occurredAtMs = Math.max(0, Number(raw.occurredAtMs) || 0);
      const { validFromMs, validToMs } = normalizeTemporalInterval({
        validFromMs: raw.validFromMs,
        validToMs: raw.validToMs,
        fallbackMs: occurredAtMs,
      });
      this.nodes.set(raw.id, {
        ...raw,
        occurredAtMs,
        validFromMs,
        validToMs,
        _floatVec: null,
        neighbors: [],
      });
      this.sortedTimeline.push({ id: raw.id, occurredAtMs });
    }
    this.sortedTimeline.sort((a, b) => a.occurredAtMs - b.occurredAtMs || a.id.localeCompare(b.id));

    for (const e of Array.isArray(edges) ? edges : []) {
      const src = this.nodes.get(e.sourceId);
      const tgt = this.nodes.get(e.targetId);
      if (!src || !tgt) continue;
      src.neighbors.push({
        targetId: tgt.id,
        sim: Number(e.sim || 0),
        targetTimeMs: Number(e.targetTimeMs ?? tgt.occurredAtMs),
        validFromMs: Number(e.validFromMs ?? Math.min(src.occurredAtMs, tgt.occurredAtMs)),
        validToMs: e.validToMs === null || e.validToMs === undefined ? null : Number(e.validToMs),
        isTemporalBridge: e.isTemporalBridge ? 1 : 0,
      });
    }
  }

  upsertNode(raw, { reconnect = true, sampleScanLimit = 72 } = {}) {
    if (!raw || !raw.id) return { dirtySourceIds: [] };
    const occurredAtMs = Math.max(0, Number(raw.occurredAtMs) || 0);
    const { validFromMs, validToMs } = normalizeTemporalInterval({
      validFromMs: raw.validFromMs,
      validToMs: raw.validToMs,
      fallbackMs: occurredAtMs,
    });
    const prev = this.nodes.get(raw.id);
    const node = {
      ...raw,
      occurredAtMs,
      validFromMs,
      validToMs,
      _floatVec: null,
      neighbors: prev?.neighbors ? [...prev.neighbors] : [],
    };
    this.nodes.set(node.id, node);
    this._insertTimelineEntry(node.id, occurredAtMs);

    const dirtySourceIds = new Set([node.id]);
    if (!reconnect || this.nodes.size <= 1) {
      return { dirtySourceIds: Array.from(dirtySourceIds) };
    }

    // Gather candidate neighbors: temporal window around node + evenly stratified global samples
    const candIds = new Set();
    const pos = lowerBoundTimeline(this.sortedTimeline, occurredAtMs);
    const localSpan = Math.min(this.sortedTimeline.length, 24);
    const lo = Math.max(0, pos - Math.floor(localSpan / 2));
    const hi = Math.min(this.sortedTimeline.length, lo + localSpan);
    for (let i = lo; i < hi; i += 1) {
      if (this.sortedTimeline[i].id !== node.id) candIds.add(this.sortedTimeline[i].id);
    }

    const total = this.sortedTimeline.length;
    const stride = Math.max(1, Math.floor(total / Math.max(1, sampleScanLimit)));
    for (let i = 0; i < total; i += stride) {
      const tid = this.sortedTimeline[i].id;
      if (tid !== node.id) candIds.add(tid);
    }

    // Also include 1-hop and 2-hop neighbors from nearest entry node to preserve Vamana connectivity
    const nearestEntryId = this.sortedTimeline[Math.min(total - 1, Math.max(0, pos > 0 ? pos - 1 : 0))]?.id;
    const entryNode = nearestEntryId && nearestEntryId !== node.id ? this.nodes.get(nearestEntryId) : null;
    if (entryNode) {
      for (const nb of entryNode.neighbors) {
        if (nb.targetId !== node.id) candIds.add(nb.targetId);
      }
    }

    const scoredCands = [];
    for (const tid of candIds) {
      const other = this.nodes.get(tid);
      if (!other) continue;
      // Do not route approved graph through quarantined nodes
      if (node.taintStatus === 'approved' && other.taintStatus === 'quarantined') continue;
      const sim = this._nodeSimilarity(node, other);
      scoredCands.push({
        targetId: other.id,
        sim,
        targetTimeMs: other.occurredAtMs,
        validFromMs: Math.min(node.occurredAtMs, other.occurredAtMs),
        validToMs: null,
      });
    }

    node.neighbors = this._selectTemporalDiverseNeighbors(node, scoredCands);

    // Symmetric back-edge insertion with bounded degree pruning
    for (const nb of node.neighbors) {
      const other = this.nodes.get(nb.targetId);
      if (!other) continue;
      if (other.taintStatus === 'approved' && node.taintStatus === 'quarantined') continue;
      const existingIdx = other.neighbors.findIndex(e => e.targetId === node.id);
      const backEdge = {
        targetId: node.id,
        sim: nb.sim,
        targetTimeMs: node.occurredAtMs,
        validFromMs: Math.min(node.occurredAtMs, other.occurredAtMs),
        validToMs: null,
        isTemporalBridge: nb.isTemporalBridge ? 1 : 0,
      };
      if (existingIdx !== -1) {
        other.neighbors[existingIdx] = backEdge;
      } else if (other.neighbors.length < this.maxDegree) {
        other.neighbors.push(backEdge);
      } else {
        other.neighbors = this._selectTemporalDiverseNeighbors(other, [...other.neighbors, backEdge]);
      }
      dirtySourceIds.add(other.id);
    }

    return { dirtySourceIds: Array.from(dirtySourceIds) };
  }

  removeNode(id) {
    if (!this.nodes.has(id)) return [];
    this.nodes.delete(id);
    this._removeTimelineEntry(id);
    const dirtySourceIds = [];
    for (const node of this.nodes.values()) {
      const before = node.neighbors.length;
      node.neighbors = node.neighbors.filter(nb => nb.targetId !== id);
      if (node.neighbors.length !== before) dirtySourceIds.push(node.id);
    }
    return dirtySourceIds;
  }

  rebuildAllEdges() {
    for (const node of this.nodes.values()) {
      node.neighbors = [];
    }
    for (const entry of this.sortedTimeline) {
      const node = this.nodes.get(entry.id);
      if (node) this.upsertNode(node, { reconnect: true });
    }
  }

  getRangeSliceBounds(startMs = 0, endMs = null) {
    const lo = startMs > 0 ? lowerBoundTimeline(this.sortedTimeline, startMs) : 0;
    const hi = (endMs !== null && endMs !== undefined && endMs > 0)
      ? upperBoundTimeline(this.sortedTimeline, endMs)
      : this.sortedTimeline.length;
    return { lo, hi: Math.max(lo, hi) };
  }

  /**
   * Unified Timestamp-Aware Beam Search over the single versioned graph.
   */
  search({
    localQVec = null,
    localQB1 = null,
    denseQVec = null,
    denseQB1 = null,
    startMs = 0,
    endMs = null,
    sourceKind = 'all',
    includeQuarantined = false,
    b1PruneThreshold = 0.08,
    queryTokens = [],
    topEntKeys = null,
    limit = 10,
    efSearch = 0,
    nowMs = Date.now(),
  } = {}) {
    const { lo, hi } = this.getRangeSliceBounds(startMs, endMs);
    const rangeSpan = hi - lo;
    if (rangeSpan <= 0) {
      return {
        results: [],
        stats: {
          indexMode: 'tiger_graph',
          totalNodes: this.nodes.size,
          rangeCandidates: 0,
          visitedNodes: 0,
          hops: 0,
          tierBRefined: 0,
          prunedByB1: 0,
        },
      };
    }

    const effEf = Math.max(limit * 10, Number(efSearch) || 64);
    const refEndMs = (endMs !== null && endMs !== undefined && endMs > 0) ? endMs : nowMs;
    const visited = new Set();
    const beam = new MaxHeap();
    const collected = [];

    let tierBRefined = 0;
    let prunedByB1 = 0;
    let hops = 0;

    const scoreCandidateNode = (node) => {
      if (!node) return null;
      if (!includeQuarantined && node.taintStatus === 'quarantined') return null;
      if (sourceKind !== 'all' && node.sourceKind !== sourceKind) return null;
      if (!intervalOverlapsWindow(node.occurredAtMs, node.occurredAtMs, startMs, endMs)) return null;

      const hay = node._haystack || (node._haystack = `${node.title || ''} ${node.summary || ''} ${(node.entityKeys || []).join(' ')}`.toLowerCase());
      const hits = queryTokens.length
        ? queryTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0)
        : 0;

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
          const epFloat = this._getFloatVec(node);
          if (epFloat) {
            vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
            tierBRefined += 1;
          }
        } else {
          prunedByB1 += 1;
        }
      }

      const ageDays = Math.max(0, (refEndMs - node.occurredAtMs) / DAY_MS);
      const recencyBoost = 0.08 * Math.exp(-ageDays / 30);
      const entOverlap = topEntKeys && node.entityKeys?.length
        ? node.entityKeys.reduce((acc, k) => acc + (topEntKeys.has(k) ? 1 : 0), 0)
        : 0;

      const score =
        Number(node.salience || 0.6) +
        hits * 0.35 +
        vecScore * 1.15 +
        Math.min(0.24, entOverlap * 0.12) +
        recencyBoost;

      return {
        node,
        b1Score,
        vecScore,
        score,
      };
    };

    // Stratified temporal entry points inside [lo, hi) so disconnected sub-windows are always seeded
    const numSeeds = Math.min(rangeSpan, Math.max(16, Math.min(48, Math.ceil(Math.sqrt(rangeSpan) * 2))));
    const step = rangeSpan <= numSeeds ? 1 : rangeSpan / numSeeds;
    let validInRangeCount = 0;
    for (let k = 0; k < numSeeds; k += 1) {
      const idx = Math.min(hi - 1, lo + Math.floor(k * step));
      const id = this.sortedTimeline[idx]?.id;
      if (!id || visited.has(id)) continue;
      visited.add(id);
      const scored = scoreCandidateNode(this.nodes.get(id));
      if (scored) {
        validInRangeCount += 1;
        beam.push(scored);
        collected.push(scored);
      }
    }

    // Greedy beam expansion along temporally-valid edges
    let expansions = 0;
    while (beam.size > 0 && expansions < effEf) {
      const curr = beam.pop();
      expansions += 1;
      for (const edge of curr.node.neighbors) {
        if (visited.has(edge.targetId)) continue;
        // TiGER temporal edge & target timestamp pruning before scoring vectors
        if (!intervalOverlapsWindow(edge.targetTimeMs, edge.targetTimeMs, startMs, endMs)) continue;
        visited.add(edge.targetId);
        hops += 1;
        const scored = scoreCandidateNode(this.nodes.get(edge.targetId));
        if (scored) {
          validInRangeCount += 1;
          beam.push(scored);
          collected.push(scored);
        }
      }
    }

    collected.sort((a, b) => b.score - a.score || b.node.occurredAtMs - a.node.occurredAtMs);

    return {
      results: collected.slice(0, limit).map(c => ({
        id: c.node.id,
        sourceKind: c.node.sourceKind,
        sourceRef: c.node.sourceRef,
        title: c.node.title,
        summary: c.node.summary,
        entityKeys: c.node.entityKeys || [],
        salience: Number(c.node.salience),
        taintStatus: c.node.taintStatus,
        taintedReason: c.node.taintedReason || '',
        occurredAtMs: c.node.occurredAtMs,
        vecKind: c.node.vecKind === 'dense' ? 'dense' : 'local',
        b1Score: Number(c.b1Score.toFixed(4)),
        vecScore: Number(c.vecScore.toFixed(4)),
        score: c.score,
      })),
      stats: {
        indexMode: 'tiger_graph',
        totalNodes: this.nodes.size,
        rangeCandidates: rangeSpan,
        validEvaluated: validInRangeCount,
        visitedNodes: visited.size,
        hops,
        tierBRefined,
        prunedByB1,
      },
    };
  }

  getStats() {
    let edgeCount = 0;
    for (const node of this.nodes.values()) {
      edgeCount += node.neighbors.length;
    }
    const minTimeMs = this.sortedTimeline.length ? this.sortedTimeline[0].occurredAtMs : 0;
    const maxTimeMs = this.sortedTimeline.length ? this.sortedTimeline[this.sortedTimeline.length - 1].occurredAtMs : 0;
    return {
      nodeCount: this.nodes.size,
      edgeCount,
      minTimeMs,
      maxTimeMs,
      avgDegree: this.nodes.size ? Number((edgeCount / this.nodes.size).toFixed(2)) : 0,
    };
  }
}
