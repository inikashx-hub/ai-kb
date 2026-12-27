/**
 * Shared Context Store (SCS) — Pointers, Content-Addressed Deduplication & Poll Deltas
 * (Step 6: arXiv:2601.11595 — Jayanti & Han, Context-Aware Multi-Agent Collaboration)
 *
 * Writes verbose MCP tool outputs, async task polling snapshots (`tasks/get`),
 * and multi-agent intermediate artifacts once into a content-addressed store,
 * returning compact `scs://<workspace>/<scope>/<key>@v<rev>` pointers and
 * incremental deltas to the LLM context instead of repeating blobs.
 *
 * Pure zero-dependency TypeScript (works identically in Node, Workers, and Browsers).
 */

import { canonicalizeJson, sha256HexSync } from '../security/primitives.js';

export const SCS_VERSION = 1;
export const SCS_TOOL_NAME = 'scs_read';
export const DEFAULT_SCS_MAX_ENTRIES = 128;
export const DEFAULT_SCS_MAX_REVISIONS_PER_KEY = 6;
export const DEFAULT_SCS_POLL_THRESHOLD_BYTES = 384;
export const DEFAULT_SCS_TOOL_THRESHOLD_BYTES = 1200;
export const DEFAULT_SCS_MAX_PAYLOAD_CHARS = 240_000;
export const DEFAULT_SCS_READ_MAX_CHARS = 12_000;

export const SCS_READ_TOOL_DECLARATION = {
  name: SCS_TOOL_NAME,
  description:
    'Read or slice a payload stored in the Shared Context Store (`scs://...` pointer) returned from an offloaded MCP tool call, async task poll (`tasks/get`), or multi-agent handoff. Supports selective `jsonPath`, `startLine`..`endLine`, `fromRevision` delta diffs, or char windows without reloading full blobs.',
  parameters: {
    type: 'OBJECT',
    properties: {
      uri: {
        type: 'STRING',
        description: 'Canonical `scs://<workspace>/<scope>/<key>` or `@v<rev>` pointer URI.',
      },
      jsonPath: {
        type: 'STRING',
        description: 'Optional dot/bracket path or array slice (e.g. `result.items[0:5]`, `status`).',
      },
      startLine: {
        type: 'INTEGER',
        description: 'Optional 1-based start line for text slicing.',
      },
      endLine: {
        type: 'INTEGER',
        description: 'Optional 1-based end line for text slicing.',
      },
      fromRevision: {
        type: 'INTEGER',
        description: 'Optional earlier revision number to compute an incremental delta diff against.',
      },
      offsetChars: {
        type: 'INTEGER',
        description: 'Optional character offset (default 0).',
      },
      maxChars: {
        type: 'INTEGER',
        description: 'Maximum characters to return (default 12000, max 32000).',
      },
    },
    required: ['uri'],
  },
};

export type ScsScope = 'task_poll' | 'mcp_tool' | 'multi_agent' | 'duet' | 'resource' | 'context';

export interface ScsDeltaSummary {
  unchanged: boolean;
  previousRevision: number | null;
  currentRevision: number;
  previousSha256: string;
  currentSha256: string;
  kind: 'initial' | 'unchanged' | 'json_diff' | 'text_diff';
  addedKeys: string[];
  changedKeys: string[];
  removedKeys: string[];
  changedFieldsPreview: Record<string, any>;
  addedLinesCount: number;
  removedLinesCount: number;
  summary: string;
}

export interface ScsPointerRef {
  uri: string;
  versionedUri: string;
  workspaceId: string;
  scope: ScsScope;
  entryKey: string;
  revision: number;
  sha256: string;
  bytes: number;
  pointerBytes: number;
  unchanged: boolean;
  dedupHit: boolean;
  summary: string;
  status?: string;
  toolName?: string;
  connectorId?: string;
  taskId?: string;
  authorRole?: string;
  quarantined: boolean;
  varHandle?: string;
  delta: ScsDeltaSummary;
}

export interface ScsRevisionRecord {
  revision: number;
  sha256: string;
  bytes: number;
  serialized: string;
  summary: string;
  status: string;
  pollNumber: number | null;
  createdAt: string;
}

export interface ScsEntryRecord {
  entryKey: string;
  scope: ScsScope;
  workspaceId: string;
  uri: string;
  latestRevision: number;
  latestSha256: string;
  latestBytes: number;
  status: string;
  toolName: string;
  connectorId: string;
  taskId: string;
  authorRole: string;
  origin: string;
  quarantined: boolean;
  varHandle: string;
  confidentiality: string;
  integrity: string;
  tags: string[];
  hitCount: number;
  pollCount: number;
  unchangedPollCount: number;
  createdAt: string;
  updatedAt: string;
  revisions: ScsRevisionRecord[];
}

export interface ScsStats {
  entriesCount: number;
  totalRevisions: number;
  writesCount: number;
  dedupHits: number;
  pollPayloadsOffloaded: number;
  pollDeltaHits: number;
  pollUnchangedHits: number;
  readsCount: number;
  totalOriginalBytes: number;
  totalPointerBytes: number;
  bytesSaved: number;
  tokensSavedEst: number;
  savedPct: number;
}

export interface ScsSnapshot {
  version: number;
  workspaceId: string;
  entries: Record<string, ScsEntryRecord>;
  order: string[];
  stats: ScsStats;
}

const VALID_SCOPES = new Set<ScsScope>(['task_poll', 'mcp_tool', 'multi_agent', 'duet', 'resource', 'context']);

function clampStr(val: unknown = '', maxLen = 200): string {
  return String(val ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeSegment(raw: unknown = '', fallback = 'default', maxLen = 64): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function normalizeScope(raw: unknown = 'context'): ScsScope {
  const clean = String(raw || 'context').trim().toLowerCase() as ScsScope;
  return VALID_SCOPES.has(clean) ? clean : 'context';
}

function estimateTokensFromBytes(bytes: number): number {
  const b = Math.max(0, Number(bytes) || 0);
  return b === 0 ? 0 : Math.max(1, Math.ceil(b / 3.8));
}

export function isScsUri(uri = ''): boolean {
  return /^scs:\/\/[a-zA-Z0-9._:-]+\/[a-zA-Z0-9._:-]+\/[a-zA-Z0-9._:@-]+$/i.test(String(uri || '').trim());
}

export function buildScsUri({
  workspaceId = 'default',
  scope = 'context',
  entryKey = 'entry',
  revision = null,
}: {
  workspaceId?: string;
  scope?: string;
  entryKey?: string;
  revision?: number | null;
} = {}): string {
  const ws = sanitizeSegment(workspaceId, 'default', 48);
  const sc = normalizeScope(scope);
  const key = sanitizeSegment(entryKey, 'entry', 96);
  const revSuffix = Number.isInteger(revision) && Number(revision) > 0 ? `@v${Number(revision)}` : '';
  return `scs://${ws}/${sc}/${key}${revSuffix}`;
}

export function parseScsUri(rawUri = ''): {
  ok: boolean;
  uri: string;
  baseUri: string;
  workspaceId: string;
  scope: ScsScope;
  entryKey: string;
  revision: number | null;
  error?: string;
} {
  const clean = String(rawUri || '').trim();
  const match = clean.match(/^scs:\/\/([^/]+)\/([^/]+)\/([^/@#?]+?)(?:@v(\d+))?$/i);
  if (!match) {
    return {
      ok: false,
      uri: clean,
      baseUri: clean,
      workspaceId: '',
      scope: 'context',
      entryKey: '',
      revision: null,
      error: `Invalid SCS URI "${clean}". Expected scs://<workspace>/<scope>/<key>[@v<rev>].`,
    };
  }
  const workspaceId = sanitizeSegment(match[1], 'default', 48);
  const scope = normalizeScope(match[2]);
  const entryKey = sanitizeSegment(match[3], 'entry', 96);
  const revision = match[4] ? Math.max(1, Math.round(Number(match[4]))) : null;
  const baseUri = `scs://${workspaceId}/${scope}/${entryKey}`;
  const canonicalUri = revision ? `${baseUri}@v${revision}` : baseUri;
  return {
    ok: true,
    uri: canonicalUri,
    baseUri,
    workspaceId,
    scope,
    entryKey,
    revision,
  };
}

function serializePayload(payload: unknown): { serialized: string; parsedJson: any; digestInput: string } {
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    let parsedJson: any = undefined;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsedJson = JSON.parse(trimmed);
      } catch {
        parsedJson = undefined;
      }
    }
    const clamped = payload.slice(0, DEFAULT_SCS_MAX_PAYLOAD_CHARS);
    return {
      serialized: clamped,
      parsedJson,
      digestInput: parsedJson !== undefined ? canonicalizeJson(parsedJson) : clamped,
    };
  }
  if (payload === null || payload === undefined) {
    return { serialized: 'null', parsedJson: null, digestInput: 'null' };
  }
  let canonical = '';
  let pretty = '';
  try {
    canonical = canonicalizeJson(payload);
    pretty = JSON.stringify(payload, null, 2);
  } catch {
    canonical = String(payload);
    pretty = canonical;
  }
  const clamped = pretty.slice(0, DEFAULT_SCS_MAX_PAYLOAD_CHARS);
  return {
    serialized: clamped,
    parsedJson: typeof payload === 'object' ? payload : undefined,
    digestInput: canonical.slice(0, DEFAULT_SCS_MAX_PAYLOAD_CHARS),
  };
}

function buildPayloadSummary(serialized: string, parsedJson: any, status = '', maxLen = 180): string {
  const prefix = status ? `[${clampStr(status, 32)}] ` : '';
  if (parsedJson && typeof parsedJson === 'object') {
    if (Array.isArray(parsedJson)) {
      return clampStr(`${prefix}JSON array[${parsedJson.length}] (${serialized.length}B)`, maxLen);
    }
    const keys = Object.keys(parsedJson).slice(0, 6);
    const msg = parsedJson.statusMessage || parsedJson.message || parsedJson.summary || '';
    const msgTxt = msg ? `: ${clampStr(msg, 90)}` : '';
    return clampStr(`${prefix}keys=[${keys.join(',')}]${msgTxt}`, maxLen);
  }
  return clampStr(`${prefix}${serialized.slice(0, maxLen)}`, maxLen);
}

export function computeScsPayloadDelta(
  prevSerialized: string | null,
  nextSerialized: string,
  prevSha256: string | null,
  nextSha256: string,
  prevRevision: number | null,
  currentRevision: number
): ScsDeltaSummary {
  if (!prevSerialized || !prevSha256 || prevRevision === null) {
    return {
      unchanged: false,
      previousRevision: null,
      currentRevision,
      previousSha256: '',
      currentSha256: nextSha256,
      kind: 'initial',
      addedKeys: [],
      changedKeys: [],
      removedKeys: [],
      changedFieldsPreview: {},
      addedLinesCount: 0,
      removedLinesCount: 0,
      summary: `Initial snapshot stored (${nextSerialized.length}B, rev v${currentRevision}).`,
    };
  }

  if (prevSha256 === nextSha256) {
    return {
      unchanged: true,
      previousRevision: prevRevision,
      currentRevision,
      previousSha256: prevSha256,
      currentSha256: nextSha256,
      kind: 'unchanged',
      addedKeys: [],
      changedKeys: [],
      removedKeys: [],
      changedFieldsPreview: {},
      addedLinesCount: 0,
      removedLinesCount: 0,
      summary: `No state change since v${prevRevision} (${nextSerialized.length}B deduplicated).`,
    };
  }

  let prevJson: any = null;
  let nextJson: any = null;
  try {
    const p = JSON.parse(prevSerialized);
    const n = JSON.parse(nextSerialized);
    if (p && n && typeof p === 'object' && typeof n === 'object' && !Array.isArray(p) && !Array.isArray(n)) {
      prevJson = p;
      nextJson = n;
    }
  } catch {}

  if (prevJson && nextJson) {
    const prevKeys = new Set(Object.keys(prevJson));
    const nextKeys = new Set(Object.keys(nextJson));
    const addedKeys: string[] = [];
    const changedKeys: string[] = [];
    const removedKeys: string[] = [];
    const changedFieldsPreview: Record<string, any> = {};

    for (const k of nextKeys) {
      if (!prevKeys.has(k)) {
        addedKeys.push(k);
        changedFieldsPreview[k] = clampValuePreview(nextJson[k]);
      } else if (canonicalizeJson(prevJson[k]) !== canonicalizeJson(nextJson[k])) {
        changedKeys.push(k);
        changedFieldsPreview[k] = clampValuePreview(nextJson[k]);
      }
    }
    for (const k of prevKeys) {
      if (!nextKeys.has(k)) {
        removedKeys.push(k);
      }
    }
    const parts: string[] = [];
    if (changedKeys.length) parts.push(`changed=[${changedKeys.slice(0, 6).join(',')}]`);
    if (addedKeys.length) parts.push(`added=[${addedKeys.slice(0, 4).join(',')}]`);
    if (removedKeys.length) parts.push(`removed=[${removedKeys.slice(0, 4).join(',')}]`);
    return {
      unchanged: false,
      previousRevision: prevRevision,
      currentRevision,
      previousSha256: prevSha256,
      currentSha256: nextSha256,
      kind: 'json_diff',
      addedKeys,
      changedKeys,
      removedKeys,
      changedFieldsPreview,
      addedLinesCount: 0,
      removedLinesCount: 0,
      summary: `Delta v${prevRevision}->v${currentRevision}: ${parts.join(' · ') || 'updated'}`,
    };
  }

  const prevLines = prevSerialized.split('\n');
  const nextLines = nextSerialized.split('\n');
  const prevSet = new Set(prevLines);
  const nextSet = new Set(nextLines);
  const added = nextLines.filter(l => !prevSet.has(l));
  const removed = prevLines.filter(l => !nextSet.has(l));
  return {
    unchanged: false,
    previousRevision: prevRevision,
    currentRevision,
    previousSha256: prevSha256,
    currentSha256: nextSha256,
    kind: 'text_diff',
    addedKeys: [],
    changedKeys: [],
    removedKeys: [],
    changedFieldsPreview: added.length ? { addedHead: added.slice(0, 3).join(' | ').slice(0, 200) } : {},
    addedLinesCount: added.length,
    removedLinesCount: removed.length,
    summary: `Text delta v${prevRevision}->v${currentRevision}: +${added.length}/-${removed.length} lines`,
  };
}

function clampValuePreview(v: unknown): any {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 140 ? `${v.slice(0, 140)}...` : v;
  if (Array.isArray(v)) return `Array(${v.length})`;
  if (typeof v === 'object') return `Object{${Object.keys(v as object).slice(0, 5).join(',')}}`;
  return String(v).slice(0, 80);
}

function extractScsJsonPath(input: string, jsonPath = ''): { ok: boolean; value?: any; error?: string } {
  const pathStr = String(jsonPath || '').trim();
  if (!pathStr) return { ok: false, error: 'jsonPath is empty' };
  let root: any;
  try {
    root = JSON.parse(input);
  } catch {
    return { ok: false, error: 'SCS entry payload is not valid JSON for jsonPath extraction.' };
  }
  const tokenRe = /([^[.\]]+)|\[([^\]]+)\]/g;
  const segments: Array<{ kind: 'prop'; key: string } | { kind: 'index'; index: number } | { kind: 'slice'; start: number; end?: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(pathStr)) !== null) {
    if (m[1]) {
      const k = m[1].trim();
      if (k === '$' || k === 'root') continue;
      segments.push({ kind: 'prop', key: k });
    } else if (m[2]) {
      const inner = m[2].trim().replace(/^['"]|['"]$/g, '');
      const sliceM = inner.match(/^(\d*):(\d*)$/);
      if (sliceM) {
        segments.push({
          kind: 'slice',
          start: sliceM[1] ? Number(sliceM[1]) : 0,
          end: sliceM[2] ? Number(sliceM[2]) : undefined,
        });
      } else if (/^-?\d+$/.test(inner)) {
        segments.push({ kind: 'index', index: Number(inner) });
      } else {
        segments.push({ kind: 'prop', key: inner });
      }
    }
  }
  let cur: any = root;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (cur === null || cur === undefined) {
      return { ok: false, error: `Path "${pathStr}" reached null/undefined.` };
    }
    if (seg.kind === 'prop') {
      if (seg.key === '__proto__' || seg.key === 'constructor' || seg.key === 'prototype') {
        return { ok: false, error: `Forbidden prototype key "${seg.key}" in jsonPath "${pathStr}".` };
      }
      if (typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, seg.key)) {
        if (
          i === 0 &&
          Object.prototype.hasOwnProperty.call(cur, 'result') &&
          cur.result &&
          typeof cur.result === 'object' &&
          Object.prototype.hasOwnProperty.call(cur.result, seg.key)
        ) {
          cur = cur.result[seg.key];
          continue;
        }
        return { ok: false, error: `Property "${seg.key}" not found at "${pathStr}".` };
      }
      cur = cur[seg.key];
    } else if (seg.kind === 'index') {
      if (!Array.isArray(cur)) return { ok: false, error: `Index requires array at "${pathStr}".` };
      const idx = seg.index < 0 ? cur.length + seg.index : seg.index;
      if (idx < 0 || idx >= cur.length) return { ok: false, error: `Index ${seg.index} out of bounds.` };
      cur = cur[idx];
    } else if (seg.kind === 'slice') {
      if (!Array.isArray(cur)) return { ok: false, error: `Slice requires array at "${pathStr}".` };
      cur = cur.slice(seg.start, seg.end);
    }
  }
  return { ok: true, value: cur };
}

export function formatScsPointerMarker(pointer: ScsPointerRef): string {
  const statusPart = pointer.status ? ` | status=${pointer.status}` : '';
  const deltaPart = pointer.delta?.unchanged
    ? ` | unchanged since v${pointer.delta.previousRevision ?? pointer.revision}`
    : pointer.delta?.summary
      ? ` | ${pointer.delta.summary}`
      : '';
  const secPart = pointer.quarantined
    ? ` | CaMeL=${pointer.varHandle || 'quarantined'}`
    : ` | read: ${SCS_TOOL_NAME}(uri="${pointer.versionedUri}")`;
  return `[[SCS:${pointer.versionedUri} | ${pointer.bytes}B | sha256=${pointer.sha256.slice(0, 12)}${statusPart}${deltaPart}${secPart}]]`;
}

export function createSharedContextStore({
  workspaceId = 'default',
  maxEntries = DEFAULT_SCS_MAX_ENTRIES,
  maxRevisionsPerKey = DEFAULT_SCS_MAX_REVISIONS_PER_KEY,
  initialSnapshot = null,
  onMutate = null,
}: {
  workspaceId?: string;
  maxEntries?: number;
  maxRevisionsPerKey?: number;
  initialSnapshot?: ScsSnapshot | null;
  onMutate?: ((snapshot: ScsSnapshot) => void) | null;
} = {}) {
  const cleanWs = sanitizeSegment(workspaceId, 'default', 48);
  const maxCap = Math.max(8, Math.min(512, Number(maxEntries) || DEFAULT_SCS_MAX_ENTRIES));
  const maxRevCap = Math.max(2, Math.min(24, Number(maxRevisionsPerKey) || DEFAULT_SCS_MAX_REVISIONS_PER_KEY));

  const entries = new Map<string, ScsEntryRecord>();
  const counters = {
    writesCount: 0,
    dedupHits: 0,
    pollPayloadsOffloaded: 0,
    pollDeltaHits: 0,
    pollUnchangedHits: 0,
    readsCount: 0,
    totalOriginalBytes: 0,
    totalPointerBytes: 0,
  };

  if (initialSnapshot && typeof initialSnapshot === 'object' && initialSnapshot.entries) {
    const rawOrder = Array.isArray(initialSnapshot.order) ? initialSnapshot.order : Object.keys(initialSnapshot.entries);
    for (const key of rawOrder.slice(-maxCap)) {
      const rec = initialSnapshot.entries[key];
      if (!rec || !Array.isArray(rec.revisions) || !rec.revisions.length) continue;
      entries.delete(key);
      entries.set(key, rec);
    }
    if (initialSnapshot.stats) {
      counters.writesCount = Math.max(0, Number(initialSnapshot.stats.writesCount || 0));
      counters.dedupHits = Math.max(0, Number(initialSnapshot.stats.dedupHits || 0));
      counters.pollPayloadsOffloaded = Math.max(0, Number(initialSnapshot.stats.pollPayloadsOffloaded || 0));
      counters.pollDeltaHits = Math.max(0, Number(initialSnapshot.stats.pollDeltaHits || 0));
      counters.pollUnchangedHits = Math.max(0, Number(initialSnapshot.stats.pollUnchangedHits || 0));
      counters.readsCount = Math.max(0, Number(initialSnapshot.stats.readsCount || 0));
      counters.totalOriginalBytes = Math.max(0, Number(initialSnapshot.stats.totalOriginalBytes || 0));
      counters.totalPointerBytes = Math.max(0, Number(initialSnapshot.stats.totalPointerBytes || 0));
    }
  }

  const getStats = (): ScsStats => {
    let totalRevisions = 0;
    for (const rec of entries.values()) {
      totalRevisions += rec.revisions.length;
    }
    const totalOrig = counters.totalOriginalBytes;
    const totalPtr = counters.totalPointerBytes;
    const bytesSaved = Math.max(0, totalOrig - totalPtr);
    const savedPct = totalOrig > 0 ? Math.round((bytesSaved / totalOrig) * 100) : 0;
    return {
      entriesCount: entries.size,
      totalRevisions,
      writesCount: counters.writesCount,
      dedupHits: counters.dedupHits,
      pollPayloadsOffloaded: counters.pollPayloadsOffloaded,
      pollDeltaHits: counters.pollDeltaHits,
      pollUnchangedHits: counters.pollUnchangedHits,
      readsCount: counters.readsCount,
      totalOriginalBytes: totalOrig,
      totalPointerBytes: totalPtr,
      bytesSaved,
      tokensSavedEst: estimateTokensFromBytes(bytesSaved),
      savedPct,
    };
  };

  const exportSnapshot = (): ScsSnapshot => {
    const order = Array.from(entries.keys());
    const outEntries: Record<string, ScsEntryRecord> = {};
    for (const k of order) {
      const rec = entries.get(k);
      if (rec) outEntries[k] = rec;
    }
    return {
      version: SCS_VERSION,
      workspaceId: cleanWs,
      entries: outEntries,
      order,
      stats: getStats(),
    };
  };

  const emitMutate = () => {
    if (typeof onMutate === 'function') {
      try {
        onMutate(exportSnapshot());
      } catch {}
    }
  };

  const setLruEntry = (compositeKey: string, rec: ScsEntryRecord) => {
    entries.delete(compositeKey);
    entries.set(compositeKey, rec);
    while (entries.size > maxCap) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  const write = (
    rawKey: string,
    payload: unknown,
    meta: {
      scope?: ScsScope | string;
      status?: string;
      pollNumber?: number | null;
      toolName?: string;
      connectorId?: string;
      taskId?: string;
      authorRole?: string;
      origin?: string;
      quarantined?: boolean;
      varHandle?: string;
      confidentiality?: string;
      integrity?: string;
      tags?: string[];
    } = {}
  ): {
    pointer: ScsPointerRef;
    entry: ScsEntryRecord;
    delta: ScsDeltaSummary;
    unchanged: boolean;
    dedupHit: boolean;
    bytesOriginal: number;
    bytesPointer: number;
    bytesSaved: number;
    tokensSavedEst: number;
  } => {
    const scope = normalizeScope(meta.scope || 'context');
    const entryKey = sanitizeSegment(rawKey, `item_${counters.writesCount + 1}`, 96);
    const compositeKey = `${scope}/${entryKey}`;
    const baseUri = buildScsUri({ workspaceId: cleanWs, scope, entryKey });

    const { serialized, parsedJson, digestInput } = serializePayload(payload);
    const sha256 = sha256HexSync(digestInput);
    const bytes = serialized.length;
    const nowIso = new Date().toISOString();
    const status = clampStr(meta.status || (parsedJson?.status ?? ''), 48);
    const summary = buildPayloadSummary(serialized, parsedJson, status);

    let existing = entries.get(compositeKey) || null;
    const prevRev = existing?.revisions[existing.revisions.length - 1] || null;
    const unchanged = Boolean(prevRev && prevRev.sha256 === sha256);
    const dedupHit = unchanged;

    let currentRevNum: number;
    let delta: ScsDeltaSummary;

    if (!existing) {
      currentRevNum = 1;
      delta = computeScsPayloadDelta(null, serialized, null, sha256, null, currentRevNum);
      const revRec: ScsRevisionRecord = {
        revision: 1,
        sha256,
        bytes,
        serialized,
        summary,
        status,
        pollNumber: meta.pollNumber !== undefined && meta.pollNumber !== null ? Number(meta.pollNumber) : null,
        createdAt: nowIso,
      };
      existing = {
        entryKey,
        scope,
        workspaceId: cleanWs,
        uri: baseUri,
        latestRevision: 1,
        latestSha256: sha256,
        latestBytes: bytes,
        status,
        toolName: clampStr(meta.toolName || '', 80),
        connectorId: clampStr(meta.connectorId || '', 48),
        taskId: clampStr(meta.taskId || '', 96),
        authorRole: clampStr(meta.authorRole || 'worker', 40),
        origin: clampStr(meta.origin || meta.connectorId || 'workspace', 120),
        quarantined: Boolean(meta.quarantined),
        varHandle: clampStr(meta.varHandle || '', 64),
        confidentiality: clampStr(meta.confidentiality || 'internal', 40) || 'internal',
        integrity: clampStr(meta.integrity || 'trusted_internal', 40) || 'trusted_internal',
        tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 8).map(t => clampStr(t, 40)).filter(Boolean) : [],
        hitCount: 1,
        pollCount: scope === 'task_poll' ? 1 : 0,
        unchangedPollCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        revisions: [revRec],
      };
    } else if (unchanged && prevRev) {
      currentRevNum = existing.latestRevision;
      delta = computeScsPayloadDelta(prevRev.serialized, serialized, prevRev.sha256, sha256, prevRev.revision, currentRevNum);
      existing = {
        ...existing,
        hitCount: existing.hitCount + 1,
        pollCount: scope === 'task_poll' ? existing.pollCount + 1 : existing.pollCount,
        unchangedPollCount: scope === 'task_poll' ? existing.unchangedPollCount + 1 : existing.unchangedPollCount,
        status: status || existing.status,
        updatedAt: nowIso,
        revisions: existing.revisions.map((r, idx) =>
          idx === existing!.revisions.length - 1
            ? {
                ...r,
                pollNumber: meta.pollNumber !== undefined && meta.pollNumber !== null ? Number(meta.pollNumber) : r.pollNumber,
              }
            : r
        ),
      };
    } else {
      currentRevNum = existing.latestRevision + 1;
      delta = computeScsPayloadDelta(
        prevRev?.serialized || null,
        serialized,
        prevRev?.sha256 || null,
        sha256,
        prevRev?.revision ?? null,
        currentRevNum
      );
      const revRec: ScsRevisionRecord = {
        revision: currentRevNum,
        sha256,
        bytes,
        serialized,
        summary,
        status,
        pollNumber: meta.pollNumber !== undefined && meta.pollNumber !== null ? Number(meta.pollNumber) : null,
        createdAt: nowIso,
      };
      const nextRevs = [...existing.revisions, revRec].slice(-maxRevCap);
      existing = {
        ...existing,
        latestRevision: currentRevNum,
        latestSha256: sha256,
        latestBytes: bytes,
        status: status || existing.status,
        toolName: clampStr(meta.toolName || existing.toolName, 80),
        connectorId: clampStr(meta.connectorId || existing.connectorId, 48),
        taskId: clampStr(meta.taskId || existing.taskId, 96),
        authorRole: clampStr(meta.authorRole || existing.authorRole, 40),
        quarantined: Boolean(meta.quarantined || existing.quarantined),
        varHandle: clampStr(meta.varHandle || existing.varHandle, 64),
        hitCount: existing.hitCount + 1,
        pollCount: scope === 'task_poll' ? existing.pollCount + 1 : existing.pollCount,
        updatedAt: nowIso,
        revisions: nextRevs,
      };
    }

    setLruEntry(compositeKey, existing);

    const versionedUri = buildScsUri({
      workspaceId: cleanWs,
      scope,
      entryKey,
      revision: currentRevNum,
    });

    const pointer: ScsPointerRef = {
      uri: baseUri,
      versionedUri,
      workspaceId: cleanWs,
      scope,
      entryKey,
      revision: currentRevNum,
      sha256,
      bytes,
      pointerBytes: 0,
      unchanged,
      dedupHit,
      summary: unchanged ? delta.summary : summary,
      ...(status ? { status } : {}),
      ...(existing.toolName ? { toolName: existing.toolName } : {}),
      ...(existing.connectorId ? { connectorId: existing.connectorId } : {}),
      ...(existing.taskId ? { taskId: existing.taskId } : {}),
      ...(existing.authorRole ? { authorRole: existing.authorRole } : {}),
      quarantined: existing.quarantined,
      ...(existing.varHandle ? { varHandle: existing.varHandle } : {}),
      delta,
    };
    const compactPointerStr = JSON.stringify({
      uri: pointer.versionedUri,
      rev: pointer.revision,
      unchanged: pointer.unchanged,
      status: pointer.status,
      delta: pointer.delta.summary,
    });
    pointer.pointerBytes = compactPointerStr.length;

    counters.writesCount += 1;
    if (dedupHit) counters.dedupHits += 1;
    if (scope === 'task_poll') {
      counters.pollPayloadsOffloaded += 1;
      if (unchanged) counters.pollUnchangedHits += 1;
      else if (currentRevNum > 1) counters.pollDeltaHits += 1;
    }
    counters.totalOriginalBytes += bytes;
    counters.totalPointerBytes += pointer.pointerBytes;

    const bytesSaved = Math.max(0, bytes - pointer.pointerBytes);
    emitMutate();
    return {
      pointer,
      entry: existing,
      delta,
      unchanged,
      dedupHit,
      bytesOriginal: bytes,
      bytesPointer: pointer.pointerBytes,
      bytesSaved,
      tokensSavedEst: estimateTokensFromBytes(bytesSaved),
    };
  };

  const findEntry = (uriOrKey = ''): { entry: ScsEntryRecord | null; requestedRev: number | null; error?: string } => {
    const clean = String(uriOrKey || '').trim();
    if (!clean) return { entry: null, requestedRev: null, error: 'Missing scs:// URI or key.' };
    if (clean.toLowerCase().startsWith('scs://')) {
      const parsed = parseScsUri(clean);
      if (!parsed.ok) return { entry: null, requestedRev: null, error: parsed.error };
      const compositeKey = `${parsed.scope}/${parsed.entryKey}`;
      const hit = entries.get(compositeKey) || null;
      if (!hit) return { entry: null, requestedRev: parsed.revision, error: `SCS entry "${parsed.uri}" not found.` };
      return { entry: hit, requestedRev: parsed.revision };
    }
    for (const sc of VALID_SCOPES) {
      const candidate = entries.get(`${sc}/${sanitizeSegment(clean, clean, 96)}`);
      if (candidate) return { entry: candidate, requestedRev: null };
    }
    const direct = entries.get(clean) || null;
    return direct
      ? { entry: direct, requestedRev: null }
      : { entry: null, requestedRev: null, error: `SCS key "${clean}" not found.` };
  };

  const read = (
    uriOrKey: string,
    opts: {
      jsonPath?: string;
      startLine?: number;
      endLine?: number;
      fromRevision?: number;
      offsetChars?: number;
      maxChars?: number;
      allowQuarantined?: boolean;
    } = {}
  ) => {
    const found = findEntry(uriOrKey);
    if (!found.entry) {
      return { ok: false, error: found.error || 'SCS entry not found.' };
    }
    const rec = found.entry;
    if (rec.quarantined && !opts.allowQuarantined) {
      return {
        ok: false,
        blocked: true,
        quarantined: true,
        uri: rec.uri,
        varHandle: rec.varHandle || '$cap_var_quarantined',
        error: `SCS entry "${rec.uri}" holds CaMeL-quarantined untrusted external content (${rec.varHandle || 'quarantined'}). Pass its $cap_var handle or use structured summary fields instead of raw read-back.`,
      };
    }

    const revNum = found.requestedRev || rec.latestRevision;
    const revRec =
      rec.revisions.find(r => r.revision === revNum) || rec.revisions[rec.revisions.length - 1];
    if (!revRec) {
      return { ok: false, error: `Revision v${revNum} not retained in SCS for "${rec.uri}".` };
    }

    counters.readsCount += 1;
    let deltaFromRev: ScsDeltaSummary | null = null;
    if (Number.isInteger(opts.fromRevision) && Number(opts.fromRevision) > 0) {
      const baseRev = rec.revisions.find(r => r.revision === Number(opts.fromRevision));
      if (baseRev) {
        deltaFromRev = computeScsPayloadDelta(
          baseRev.serialized,
          revRec.serialized,
          baseRev.sha256,
          revRec.sha256,
          baseRev.revision,
          revRec.revision
        );
      }
    }

    let mode = 'full_window';
    let contentText = revRec.serialized;
    let parsedValue: any = undefined;

    if (opts.jsonPath) {
      const jp = extractScsJsonPath(revRec.serialized, opts.jsonPath);
      if (!jp.ok) return { ok: false, uri: rec.uri, error: jp.error };
      mode = 'json_path';
      parsedValue = jp.value;
      contentText = typeof jp.value === 'string' ? jp.value : JSON.stringify(jp.value, null, 2);
    } else if (opts.startLine !== undefined || opts.endLine !== undefined) {
      mode = 'line_range';
      const lines = revRec.serialized.split('\n');
      const start = Math.max(1, Math.min(lines.length || 1, Math.round(Number(opts.startLine) || 1)));
      const end = Math.max(start, Math.min(lines.length, Math.round(Number(opts.endLine) || Math.min(lines.length, start + 199))));
      contentText = lines.slice(start - 1, end).join('\n');
    }

    const offset = Math.max(0, Math.round(Number(opts.offsetChars) || 0));
    const maxChars = Math.max(200, Math.min(32_000, Math.round(Number(opts.maxChars) || DEFAULT_SCS_READ_MAX_CHARS)));
    const slice = contentText.slice(offset, offset + maxChars);

    return {
      ok: true,
      uri: rec.uri,
      versionedUri: `${rec.uri}@v${revRec.revision}`,
      revision: revRec.revision,
      latestRevision: rec.latestRevision,
      sha256: revRec.sha256,
      status: revRec.status,
      mode,
      totalBytes: revRec.bytes,
      returnedChars: slice.length,
      truncated: offset + slice.length < contentText.length,
      content: slice,
      ...(parsedValue !== undefined ? { value: parsedValue } : {}),
      ...(deltaFromRev ? { delta: deltaFromRev } : {}),
    };
  };

  const offloadPollUpdate = ({
    taskId,
    connectorId = '',
    connectorName = '',
    toolName = '',
    status = 'working',
    pollNumber = 0,
    statusMessage = '',
    payload = {},
    thresholdBytes = DEFAULT_SCS_POLL_THRESHOLD_BYTES,
  }: {
    taskId: string;
    connectorId?: string;
    connectorName?: string;
    toolName?: string;
    status?: string;
    pollNumber?: number;
    statusMessage?: string;
    payload?: unknown;
    thresholdBytes?: number;
  }) => {
    const cleanTaskId = sanitizeSegment(taskId, 'task', 80);
    const written = write(`task_${cleanTaskId}`, payload, {
      scope: 'task_poll',
      taskId: cleanTaskId,
      connectorId,
      origin: connectorName || connectorId || 'mcp_task',
      toolName,
      status,
      pollNumber,
      tags: ['async_poll', status],
    });
    const overThreshold = written.bytesOriginal >= Math.max(64, Number(thresholdBytes) || DEFAULT_SCS_POLL_THRESHOLD_BYTES);
    const shouldCompact = overThreshold || written.unchanged || pollNumber > 0;
    return {
      ...written,
      offloaded: shouldCompact,
      marker: formatScsPointerMarker(written.pointer),
      compactStatusMessage: clampStr(
        statusMessage ||
          (written.unchanged
            ? `${status} (poll #${pollNumber} unchanged · ${written.pointer.versionedUri})`
            : `${status} (poll #${pollNumber} · ${written.pointer.delta.summary} · ${written.pointer.versionedUri})`),
        220
      ),
    };
  };

  const offloadToolPayload = ({
    scope = 'mcp_tool',
    entryKey,
    toolName = '',
    connectorId = '',
    origin = '',
    payload,
    thresholdBytes = DEFAULT_SCS_TOOL_THRESHOLD_BYTES,
    quarantined = false,
    varHandle = '',
    authorRole = 'worker',
    forceOffload = false,
  }: {
    scope?: ScsScope;
    entryKey: string;
    toolName?: string;
    connectorId?: string;
    origin?: string;
    payload: unknown;
    thresholdBytes?: number;
    quarantined?: boolean;
    varHandle?: string;
    authorRole?: string;
    forceOffload?: boolean;
  }) => {
    const written = write(entryKey, payload, {
      scope,
      toolName,
      connectorId,
      origin: origin || connectorId || 'mcp',
      quarantined,
      varHandle,
      authorRole,
      status: 'completed',
    });
    const cap = Math.max(128, Number(thresholdBytes) || DEFAULT_SCS_TOOL_THRESHOLD_BYTES);
    const offloaded = Boolean(forceOffload || written.bytesOriginal > cap || written.dedupHit);
    return {
      ...written,
      offloaded,
      marker: formatScsPointerMarker(written.pointer),
    };
  };

  const list = ({ scope = '', limit = 50 }: { scope?: string; limit?: number } = {}) => {
    const cleanScope = scope ? normalizeScope(scope) : '';
    const cap = Math.max(1, Math.min(200, Number(limit) || 50));
    const items: any[] = [];
    const order = Array.from(entries.keys());
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const rec = entries.get(order[i]);
      if (!rec) continue;
      if (cleanScope && rec.scope !== cleanScope) continue;
      const latestRev = rec.revisions[rec.revisions.length - 1];
      items.push({
        uri: rec.uri,
        versionedUri: `${rec.uri}@v${rec.latestRevision}`,
        scope: rec.scope,
        entryKey: rec.entryKey,
        revision: rec.latestRevision,
        revisionCount: rec.revisions.length,
        sha256: rec.latestSha256,
        bytes: rec.latestBytes,
        status: rec.status,
        toolName: rec.toolName,
        connectorId: rec.connectorId,
        taskId: rec.taskId,
        authorRole: rec.authorRole,
        quarantined: rec.quarantined,
        varHandle: rec.varHandle,
        hitCount: rec.hitCount,
        pollCount: rec.pollCount,
        unchangedPollCount: rec.unchangedPollCount,
        summary: latestRev?.summary || '',
        updatedAt: rec.updatedAt,
      });
      if (items.length >= cap) break;
    }
    return items;
  };

  const buildManifest = ({
    scope = '',
    maxItems = 14,
    maxChars = 2000,
  }: { scope?: string; maxItems?: number; maxChars?: number } = {}): string => {
    const items = list({ scope, limit: maxItems });
    if (!items.length) return '';
    const stats = getStats();
    const lines = items.map(it => {
      const roleTxt = it.authorRole ? `@${it.authorRole}` : '';
      const pollTxt = it.pollCount > 0 ? ` | polls=${it.pollCount} (${it.unchangedPollCount} unchanged)` : '';
      const secTxt = it.quarantined ? ` | CaMeL=${it.varHandle || 'quarantined'}` : '';
      return `- ${it.versionedUri} [${it.scope}${roleTxt}] ${it.bytes}B${pollTxt}${secTxt} — ${it.summary}`;
    });
    const safeMaxChars = Math.max(400, Number.isFinite(Number(maxChars)) ? Number(maxChars) : 2000);
    return [
      `<shared-context-pointers entries="${items.length}" savedBytes="${stats.bytesSaved}" savedPct="${stats.savedPct}%" readTool="${SCS_TOOL_NAME}">`,
      'Shared Context Store (SCS) active pointers (pass scs:// URIs or call scs_read with optional jsonPath/fromRevision instead of repeating full blobs):',
      ...lines,
      '</shared-context-pointers>',
    ]
      .join('\n')
      .slice(0, safeMaxChars);
  };

  const clear = (scope = '') => {
    const cleanScope = scope ? normalizeScope(scope) : '';
    let removed = 0;
    for (const [k, rec] of Array.from(entries.entries())) {
      if (!rec || (cleanScope && rec.scope !== cleanScope)) continue;
      entries.delete(k);
      removed += 1;
    }
    if (!cleanScope) {
      counters.writesCount = 0;
      counters.dedupHits = 0;
      counters.pollPayloadsOffloaded = 0;
      counters.pollDeltaHits = 0;
      counters.pollUnchangedHits = 0;
      counters.readsCount = 0;
      counters.totalOriginalBytes = 0;
      counters.totalPointerBytes = 0;
    }
    emitMutate();
    return { ok: true, removed };
  };

  return {
    workspaceId: cleanWs,
    write,
    read,
    offloadPollUpdate,
    offloadToolPayload,
    list,
    buildManifest,
    clear,
    getStats,
    exportSnapshot,
  };
}

export type SharedContextStore = ReturnType<typeof createSharedContextStore>;
