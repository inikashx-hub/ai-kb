/**
 * study-chats.ts
 *
 * Pure-ESM Study Chat Organization, SQLite FTS5 Indexing, & MUVERA/BM25F Hybrid Retrieval Core.
 * Zero Node-only, DOM-only, or Cloudflare-only APIs.
 */
import { FINAL_FILTER_LEVEL, FINAL_FILTER_MODEL, bm25fScore, buildDualOrderFilterPayloads, centerNormalizeVec, encodeBinarySignB64, extractLexicalSubClauses, fuseDualOrderFilterVerdicts, packBinarySignWords, prepItemBm25, rrfFuseCandidates, scoreChamferMultiVec, selectCandidatesForFinalFilter, tokenizeQuery, } from '../data/search/index.js';
import { addMod61, canonicalStringify, createRopeStore, formatHash61Hex, fromArrayToRope, hashString61, mulMod61, powBase61, } from '../data/hashrope.js';
import { createSnapshotIterator, snapshotThreadNodes } from '../data/transient-seq.js';
import { PermArtTree } from '../data/permart-contree.js';
import { logSwallowed } from '../error-log.js';
export const STUDY_CHAT_VEC_DIM = 256;
export const STUDY_CHAT_MAX_CHUNKS_PER_THREAD = 48;
export const STUDY_CHAT_CHUNK_MAX_CHARS = 1800;
export const STUDY_CHAT_SQL_SCHEMA = `
  CREATE TABLE IF NOT EXISTS study_chats (
    thread_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'worker',
    status TEXT NOT NULL DEFAULT 'idle',
    subject TEXT NOT NULL DEFAULT '',
    folder TEXT NOT NULL DEFAULT 'General',
    tags_json TEXT NOT NULL DEFAULT '[]',
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    turn_count INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_chats_org ON study_chats (archived, pinned, subject, folder, updated_at);
  CREATE TABLE IF NOT EXISTS study_chat_chunks (
    chunk_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    chunk_idx INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    folder TEXT NOT NULL DEFAULT 'General',
    tags_text TEXT NOT NULL DEFAULT '',
    questions_json TEXT NOT NULL DEFAULT '[]',
    hooks_json TEXT NOT NULL DEFAULT '[]',
    summary TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL DEFAULT '',
    vec_f32 BLOB,
    vec_b1 TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_chat_chunks_thread ON study_chat_chunks (thread_id, chunk_idx);
  CREATE TABLE IF NOT EXISTS study_chat_delta_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    epoch INTEGER NOT NULL,
    thread_id TEXT NOT NULL,
    chunk_id TEXT NOT NULL DEFAULT '',
    op TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_chat_delta_epoch ON study_chat_delta_log (epoch, seq);
`;
export const STUDY_CHAT_FTS5_SCHEMA = `
  CREATE VIRTUAL TABLE IF NOT EXISTS study_chat_fts USING fts5(
    chunk_id UNINDEXED,
    thread_id UNINDEXED,
    subject,
    folder,
    tags,
    title,
    questions,
    body_text
  );
`;
export function normalizeChatTags(rawTags) {
    let list = [];
    if (Array.isArray(rawTags)) {
        list = rawTags;
    }
    else if (typeof rawTags === 'string') {
        list = rawTags.split(/[,;\n]+/);
    }
    const seen = new Set();
    const out = [];
    for (const raw of list) {
        const clean = String(raw || '')
            .trim()
            .replace(/^#+/, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{M}\p{N}_.\-\s]+/gu, '')
            .replace(/\s+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32);
        if (!clean || seen.has(clean))
            continue;
        seen.add(clean);
        out.push(clean);
        if (out.length >= 8)
            break;
    }
    return out;
}
const BLOCKED_TRACK_FIELD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function extractInlineTrackMetadata(text = '') {
    const tracks = [];
    const rx = /\[TRACK\s*\|([^\]]+)\]/gi;
    let m;
    while ((m = rx.exec(String(text || ''))) !== null) {
        const fields = Object.create(null);
        for (const seg of m[1].split('|')) {
            const idx = seg.indexOf(':');
            if (idx === -1)
                continue;
            const k = seg.slice(0, idx).trim().toLowerCase();
            const v = seg.slice(idx + 1).trim();
            if (k && v && !BLOCKED_TRACK_FIELD_KEYS.has(k))
                fields[k] = v;
        }
        if (Object.keys(fields).length)
            tracks.push(fields);
    }
    return tracks;
}
export function inferStudyChatOrganization(thread = {}) {
    const th = thread && typeof thread === 'object' ? thread : {};
    const title = String(th.title || '');
    const topicScope = String(th.topicScope || '');
    const nodes = Array.isArray(th.nodes) ? th.nodes : [];
    let inferredSubject = '';
    let inferredFolder = '';
    const inferredTags = [];
    for (const n of nodes) {
        const tracks = extractInlineTrackMetadata(n?.text || '');
        for (const tr of tracks) {
            if (!inferredSubject && tr.subject)
                inferredSubject = String(tr.subject).slice(0, 48);
            if (!inferredFolder && tr.topic)
                inferredFolder = String(tr.topic).slice(0, 64);
            if (tr.error)
                inferredTags.push(tr.error);
            const rawConf = String(tr.conf || tr.confidence || '').trim().toLowerCase();
            if (rawConf.startsWith('hi'))
                inferredTags.push('high-conf');
        }
    }
    const hay = `${title} ${topicScope}`.toLowerCase();
    if (!inferredSubject) {
        if (/\b(ga|general awareness|banking|rbi|mpc|repo|crr|slr|sdf|msf|psl|nbfc|budget|economic|current affairs|basel|crar|sebi|nabard|fema|monetary)\b/.test(hay)) {
            inferredSubject = 'GA';
        }
        else if (/\b(quant|math|ratio|percent|profit|loss|interest|mixture|alligation|tsd|time|work|di|data interpretation|mensuration|algebra|probability)\b/.test(hay)) {
            inferredSubject = 'Quant';
        }
        else if (/\b(reason|puzzle|seating|syllogism|inequality|blood relation|coding|direction|input output|critical)\b/.test(hay)) {
            inferredSubject = 'Reasoning';
        }
        else if (/\b(english|grammar|rc|reading comprehension|cloze|parajumble|vocab|editorial|essay|letter)\b/.test(hay)) {
            inferredSubject = 'English';
        }
        else if (/\b(interview|ge|gd|group exercise|hr|bio)\b/.test(hay)) {
            inferredSubject = 'Interview';
        }
        else if (th.role === 'coordinator') {
            inferredSubject = 'Coordinator';
        }
    }
    if (!inferredFolder && topicScope.trim()) {
        inferredFolder = topicScope.trim().slice(0, 64);
    }
    return {
        subject: inferredSubject || 'General',
        folder: inferredFolder || 'General',
        tags: normalizeChatTags(inferredTags),
    };
}
export function normalizeChatOrganization(rawOrg = {}, thread = null) {
    const base = rawOrg && typeof rawOrg === 'object' ? rawOrg : {};
    const th = thread && typeof thread === 'object' ? thread : {};
    const nested = th.org && typeof th.org === 'object' ? th.org : {};
    const inferred = inferStudyChatOrganization(th);
    const rawSubject = base.subject ?? nested.subject ?? th.subject ?? '';
    const rawFolder = base.folder ?? nested.folder ?? th.folder ?? '';
    const rawTags = base.tags ?? nested.tags ?? th.tags;
    const rawArchived = base.archived ?? nested.archived ?? th.archived;
    const rawPinned = base.pinned ?? nested.pinned ?? th.pinned;
    const rawNotes = base.notes ?? nested.notes ?? '';
    const subject = String(rawSubject || '').trim().slice(0, 48) || inferred.subject || 'General';
    const folder = String(rawFolder || '').trim().slice(0, 64) || inferred.folder || 'General';
    const tags = rawTags !== undefined ? normalizeChatTags(rawTags) : inferred.tags;
    return {
        subject,
        folder,
        tags,
        archived: Boolean(rawArchived),
        pinned: Boolean(rawPinned),
        notes: String(rawNotes || '').trim().slice(0, 240),
    };
}
function orderNodesFromSnapshot(threadSnap) {
    if (!threadSnap || !threadSnap.nodesSeq || threadSnap.nodesSeq.isEmpty())
        return [];
    const nodes = [];
    const byId = new Map();
    for (const n of threadSnap.nodesSeq.iterator()) {
        if (n && n.id) {
            nodes.push(n);
            byId.set(n.id, n);
        }
    }
    if (!nodes.length)
        return [];
    const ordered = [];
    const seen = new Set();
    let curId = threadSnap.activeRootId || nodes.find(n => !n.parentId)?.id || nodes[0]?.id;
    while (curId && !seen.has(curId)) {
        seen.add(curId);
        const node = byId.get(curId);
        if (!node)
            break;
        ordered.push(node);
        curId = node.activeChildId || '';
    }
    for (const n of createSnapshotIterator(nodes)) {
        if (!seen.has(n.id)) {
            seen.add(n.id);
            ordered.push(n);
        }
    }
    return ordered;
}
export function extractOrderedThreadNodes(thread = {}) {
    return orderNodesFromSnapshot(snapshotThreadNodes(thread));
}
export function computeStudyChatHash(thread = {}, org = null) {
    const effOrg = org || normalizeChatOrganization({}, thread);
    const threadSnap = snapshotThreadNodes(thread);
    const nodes = orderNodesFromSnapshot(threadSnap);
    const side = threadSnap.sideSeq.toArray();
    const store = createRopeStore();
    const semanticItems = nodes.map(n => ({
        id: String(n.id || ''),
        parentId: String(n.parentId || ''),
        activeChildId: String(n.activeChildId || ''),
        role: String(n.role || 'user'),
        text: String(n.text || ''),
        isError: Boolean(n.isError),
        sources: Array.isArray(n.sources) ? n.sources : undefined,
        toolCalls: Array.isArray(n.toolCalls) ? n.toolCalls : undefined,
    }));
    const rootHash = fromArrayToRope(store, semanticItems);
    const rootNode = rootHash ? store.get(rootHash) : null;
    const nodesHash61 = rootNode ? BigInt(`0x${rootNode.subtreeHash}`) : 0n;
    const metaSig = canonicalStringify({
        title: String(thread?.title || ''),
        status: String(thread?.status || ''),
        updatedAt: String(thread?.updatedAt || ''),
        activeRootId: String(thread?.activeRootId || ''),
        org: effOrg,
        nodeLinks: nodes.map(n => [n.id || '', n.parentId || '', n.activeChildId || '']),
        side: side.map((s) => [s.id || '', s.role || '', String(s.text || '')]),
    });
    const metaHash61 = hashString61(metaSig);
    const combined61 = addMod61(mulMod61(nodesHash61, powBase61(1)), metaHash61);
    return formatHash61Hex(combined61);
}
export function chunkStudyThreadForSearch(thread = {}, opts = {}) {
    const th = thread && typeof thread === 'object' ? thread : {};
    const threadId = String(th.id || '').trim();
    if (!threadId)
        return [];
    const threadSnap = snapshotThreadNodes(th);
    const org = normalizeChatOrganization(opts.org || {}, th);
    const title = String(th.title || (th.role === 'coordinator' ? 'Project Coordinator' : 'Study Chat')).trim() || 'Study Chat';
    const updatedAt = String(th.updatedAt || opts.nowIso || new Date().toISOString()).slice(0, 40);
    const maxChars = Math.max(400, Math.min(3600, Number(opts.maxChunkChars) || STUDY_CHAT_CHUNK_MAX_CHARS));
    const maxChunks = Math.max(1, Math.min(80, Number(opts.maxChunks) || STUDY_CHAT_MAX_CHUNKS_PER_THREAD));
    const orderedNodes = orderNodesFromSnapshot(threadSnap).filter(n => String(n?.text || '').trim());
    const sideNodes = [];
    for (const s of threadSnap.sideSeq.iterator()) {
        if (String(s?.text || '').trim())
            sideNodes.push(s);
    }
    const turnPairs = [];
    let pendingUser = null;
    for (const n of createSnapshotIterator(orderedNodes)) {
        if (n.role === 'user') {
            if (pendingUser) {
                turnPairs.push({ userText: pendingUser, modelText: '' });
            }
            pendingUser = String(n.text || '').trim();
        }
        else {
            const modelText = String(n.text || '').trim();
            turnPairs.push({ userText: pendingUser || '', modelText });
            pendingUser = null;
        }
    }
    if (pendingUser) {
        turnPairs.push({ userText: pendingUser, modelText: '' });
    }
    for (const sm of createSnapshotIterator(sideNodes)) {
        turnPairs.push({
            userText: sm.role === 'user' ? String(sm.text || '').trim() : '',
            modelText: sm.role !== 'user' ? String(sm.text || '').trim() : '',
        });
    }
    if (!turnPairs.length) {
        const fallbackBody = [title, org.notes, th.topicScope].filter(Boolean).join(' · ').trim();
        if (!fallbackBody)
            return [];
        return [
            {
                chunkId: `${threadId}#chunk-0`,
                threadId,
                chunkIdx: 0,
                doc_id: `chat://${threadId}`,
                url: `chat://${threadId}#chunk-0`,
                part_idx: 1,
                total_parts: 1,
                kind: 'study_chat',
                title,
                subject: org.subject,
                folder: org.folder,
                tags: org.tags,
                archived: org.archived,
                pinned: org.pinned,
                turnCount: 0,
                questions: [],
                hooks: [org.folder, ...org.tags].filter(Boolean),
                archetypes: [org.subject, org.folder, ...org.tags].filter(Boolean),
                summary: fallbackBody.slice(0, 320),
                bodyText: fallbackBody,
                updatedAt,
            },
        ];
    }
    const rawGroups = [];
    let curPairs = [];
    let curChars = 0;
    for (const pair of turnPairs) {
        const pairTextLen = pair.userText.length + pair.modelText.length + 24;
        if (curPairs.length > 0 && curChars + pairTextLen > maxChars) {
            rawGroups.push(curPairs);
            curPairs = [];
            curChars = 0;
        }
        if (pairTextLen > maxChars) {
            const combined = [pair.userText ? `User: ${pair.userText}` : '', pair.modelText ? `Assistant: ${pair.modelText}` : '']
                .filter(Boolean)
                .join('\n\n');
            let off = 0;
            while (off < combined.length) {
                let end = Math.min(combined.length, off + maxChars);
                if (end < combined.length && end > off) {
                    const prevCode = combined.charCodeAt(end - 1);
                    const nextCode = combined.charCodeAt(end);
                    if (prevCode >= 0xd800 && prevCode <= 0xdbff && nextCode >= 0xdc00 && nextCode <= 0xdfff) {
                        end = end - 1 > off ? end - 1 : Math.min(combined.length, end + 1);
                    }
                }
                const slice = combined.slice(off, end);
                rawGroups.push([
                    {
                        userText: off === 0 ? pair.userText : '',
                        modelText: slice,
                        _rawSlice: slice,
                    },
                ]);
                off = end;
            }
            continue;
        }
        curPairs.push(pair);
        curChars += pairTextLen;
    }
    if (curPairs.length)
        rawGroups.push(curPairs);
    const boundedGroups = rawGroups.slice(0, maxChunks);
    const totalParts = boundedGroups.length;
    const totalTurnCount = orderedNodes.length;
    return boundedGroups.map((pairs, idx) => {
        const questions = [];
        const hooks = new Set([org.folder, ...org.tags].filter(Boolean));
        const partsText = [];
        for (const p of pairs) {
            if (p.userText) {
                questions.push(p.userText.replace(/\s+/g, ' ').trim().slice(0, 260));
            }
            const tracks = extractInlineTrackMetadata(`${p.userText}\n${p.modelText}`);
            for (const tr of tracks) {
                if (tr.topic)
                    hooks.add(tr.topic);
                if (tr.error)
                    hooks.add(tr.error);
                const rawConf = String(tr.conf || tr.confidence || '').trim().toLowerCase();
                if (rawConf.startsWith('hi'))
                    hooks.add('High-Conf');
            }
            if (p._rawSlice) {
                partsText.push(p._rawSlice);
            }
            else {
                const seg = [p.userText ? `User: ${p.userText}` : '', p.modelText ? `Assistant: ${p.modelText}` : '']
                    .filter(Boolean)
                    .join('\n\n');
                if (seg)
                    partsText.push(seg);
            }
        }
        const bodyText = partsText.join('\n\n---\n\n').slice(0, maxChars + 400);
        const compactSnippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 320);
        return {
            chunkId: `${threadId}#chunk-${idx}`,
            threadId,
            chunkIdx: idx,
            doc_id: `chat://${threadId}`,
            url: `chat://${threadId}#chunk-${idx}`,
            part_idx: idx + 1,
            total_parts: totalParts,
            kind: 'study_chat',
            title,
            subject: org.subject,
            folder: org.folder,
            tags: org.tags,
            archived: org.archived,
            pinned: org.pinned,
            turnCount: totalTurnCount,
            questions,
            hooks: Array.from(hooks).slice(0, 8),
            archetypes: [org.subject, org.folder, ...org.tags].filter(Boolean),
            summary: compactSnippet,
            bodyText,
            updatedAt,
        };
    });
}
export function buildFts5MatchQuery(rawQuery = '') {
    const qTokObj = tokenizeQuery(rawQuery);
    const safeTok = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    let orig = qTokObj.origTokens.map(safeTok).filter(t => t.length >= 2 || /\p{N}/u.test(t));
    if (!orig.length) {
        orig = String(rawQuery || '')
            .toLowerCase()
            .split(/[^\p{L}\p{M}\p{N}_]+/u)
            .filter(t => t.length >= 2 || /\p{N}/u.test(t));
    }
    const syns = qTokObj.synTokens.map(safeTok).filter(t => t.length >= 2 || /\p{N}/u.test(t));
    const combined = Array.from(new Set([...orig, ...syns])).slice(0, 14);
    if (!combined.length)
        return '';
    return combined.map(t => `"${t}"*`).join(' OR ');
}
const MAX_FLOAT32_FINITE = 3.4028234663852886e38;
function toFiniteFloat32Array(vec) {
    const out = new Float32Array(vec.length);
    for (let i = 0; i < vec.length; i++) {
        const n = Number(vec[i]);
        if (!Number.isFinite(n)) {
            out[i] = 0;
        }
        else if (n > MAX_FLOAT32_FINITE) {
            out[i] = MAX_FLOAT32_FINITE;
        }
        else if (n < -MAX_FLOAT32_FINITE) {
            out[i] = -MAX_FLOAT32_FINITE;
        }
        else {
            out[i] = n;
        }
    }
    return out;
}
export function encodeFloat32VecBlob(vec) {
    if (!vec || typeof vec.length !== 'number' || vec.length === 0)
        return null;
    const f32 = toFiniteFloat32Array(vec);
    return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength).slice();
}
export function decodeFloat32VecBlob(blob) {
    if (!blob)
        return null;
    if (blob instanceof Float32Array)
        return toFiniteFloat32Array(blob);
    let bytes = null;
    if (blob instanceof Uint8Array) {
        bytes = blob;
    }
    else if (blob instanceof ArrayBuffer) {
        bytes = new Uint8Array(blob);
    }
    else if (ArrayBuffer.isView(blob)) {
        bytes = new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
    }
    else if (Array.isArray(blob)) {
        return toFiniteFloat32Array(blob);
    }
    if (!bytes || bytes.byteLength < 4 || bytes.byteLength % 4 !== 0)
        return null;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return toFiniteFloat32Array(new Float32Array(copy.buffer));
}
export function computeStudyChatBinarySign(vec256, fdeTables = null) {
    if (!vec256 || !vec256.length)
        return '';
    const centered = centerNormalizeVec(vec256, fdeTables?.meanVec || null, fdeTables?.topPcs || null);
    const words = packBinarySignWords(centered);
    return encodeBinarySignB64(words);
}
export function buildStudyChatSnippet(bodyText = '', query = '', maxLen = 260) {
    const raw = String(bodyText || '').replace(/\s+/g, ' ').trim();
    if (!raw)
        return '';
    if (raw.length <= maxLen)
        return raw;
    const qTok = tokenizeQuery(query);
    const low = raw.toLowerCase();
    let bestPos = -1;
    for (const tok of qTok.allTokens) {
        const idx = low.indexOf(tok.toLowerCase());
        if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
            bestPos = idx;
        }
    }
    if (bestPos <= 40)
        return `${raw.slice(0, maxLen).trim()}...`;
    const start = Math.max(0, bestPos - 64);
    const end = Math.min(raw.length, start + maxLen);
    return `${start > 0 ? '...' : ''}${raw.slice(start, end).trim()}${end < raw.length ? '...' : ''}`;
}
export async function searchStudyChatsHybrid({ query = '', chunks = [], chunkVecsMap = null, queryVecs = null, subject = '', folder = '', archivedFilter = 'all', pinnedOnly = false, topK = 16, filterCandidates = null, filterEnabled = false, signal = null, } = {}) {
    const cleanQuery = String(query || '').trim();
    const rawTopK = topK === undefined || topK === null ? 16 : Number(topK);
    const effectiveTopK = Number.isFinite(rawTopK) ? Math.max(0, Math.floor(rawTopK)) : 0;
    if (signal?.aborted) {
        return {
            query: cleanQuery,
            totalScanned: 0,
            hasVecs: false,
            retrievalLabel: 'FTS5 + BM25F',
            filterInfo: { used: false, reason: 'aborted', kept: 0, dropped: 0 },
            hits: [],
            chunkHits: [],
        };
    }
    if (effectiveTopK <= 0) {
        return {
            query: cleanQuery,
            totalScanned: 0,
            hasVecs: false,
            retrievalLabel: 'FTS5 + BM25F',
            filterInfo: { used: false, reason: 'empty_top_k', kept: 0, dropped: 0 },
            hits: [],
            chunkHits: [],
        };
    }
    const subjNeedle = String(subject || '').trim().toLowerCase();
    const folderNeedle = String(folder || '').trim().toLowerCase();
    const archMode = ['active', 'archived', 'all'].includes(String(archivedFilter || '').toLowerCase())
        ? String(archivedFilter).toLowerCase()
        : 'all';
    const scoped = (Array.isArray(chunks) ? chunks : []).filter((ch) => {
        if (!ch || !ch.threadId)
            return false;
        if (archMode === 'active' && ch.archived)
            return false;
        if (archMode === 'archived' && !ch.archived)
            return false;
        if (pinnedOnly && !ch.pinned)
            return false;
        if (subjNeedle && subjNeedle !== 'all' && String(ch.subject || '').toLowerCase() !== subjNeedle)
            return false;
        if (folderNeedle && folderNeedle !== 'all' && String(ch.folder || '').toLowerCase() !== folderNeedle)
            return false;
        return true;
    });
    if (!scoped.length) {
        return {
            query: cleanQuery,
            totalScanned: 0,
            hasVecs: false,
            retrievalLabel: 'FTS5 + BM25F',
            filterInfo: { used: false, reason: 'no_candidates', kept: 0, dropped: 0 },
            hits: [],
            chunkHits: [],
        };
    }
    const qLow = cleanQuery.toLowerCase();
    const qTokObj = tokenizeQuery(cleanQuery);
    const tokens = qTokObj.allTokens;
    const qVecsList = Array.isArray(queryVecs)
        ? queryVecs.filter(v => v && typeof v.length === 'number' && v.length > 0)
        : [];
    const hasVecs = qVecsList.length > 0 && chunkVecsMap instanceof Map && chunkVecsMap.size > 0;
    if (!cleanQuery && !hasVecs) {
        const byThread = new Map();
        for (const ch of scoped) {
            if (!byThread.has(ch.threadId)) {
                byThread.set(ch.threadId, {
                    threadId: ch.threadId,
                    title: ch.title,
                    subject: ch.subject,
                    folder: ch.folder,
                    tags: Array.isArray(ch.tags) ? ch.tags : [],
                    archived: Boolean(ch.archived),
                    pinned: Boolean(ch.pinned),
                    turnCount: Number(ch.turnCount || 0),
                    updatedAt: ch.updatedAt || '',
                    chunkId: ch.chunkId,
                    score: ch.pinned ? 2 : 1,
                    chamfer: 0,
                    bm25: 0,
                    llmVerified: false,
                    retrievalLayer: 'Organized Index',
                    matchedQuestions: (ch.questions || []).slice(0, 2),
                    matchedSnippet: buildStudyChatSnippet(ch.bodyText || ch.summary, '', 240),
                    chunkCount: 1,
                });
            }
            else {
                byThread.get(ch.threadId).chunkCount += 1;
            }
        }
        const toEpoch = (v) => {
            const t = Date.parse(String(v || ''));
            return Number.isFinite(t) ? t : 0;
        };
        const sorted = Array.from(byThread.values())
            .sort((a, b) => Number(b.pinned) - Number(a.pinned) || toEpoch(b.updatedAt) - toEpoch(a.updatedAt))
            .slice(0, effectiveTopK);
        return {
            query: '',
            totalScanned: scoped.length,
            hasVecs: false,
            retrievalLabel: 'Organized Index',
            filterInfo: { used: false, reason: 'empty_query', kept: 0, dropped: 0 },
            hits: sorted,
            chunkHits: [],
        };
    }
    const idfMap = {};
    let sumLen = 0;
    const df = {};
    const nItems = scoped.length;
    for (const ch of scoped) {
        const it = {
            ...ch,
            summary: `${ch.folder || ''} ${(ch.tags || []).join(' ')} ${ch.bodyText || ch.summary || ''}`,
        };
        const prep = prepItemBm25(it);
        sumLen += prep.docLen;
        for (const t of tokens) {
            if (prep.titleWords.has(t) || prep.qWords.has(t) || prep.metaWords.has(t) || prep.bodyWords.has(t)) {
                df[t] = (df[t] || 0) + 1;
            }
        }
    }
    const avgDocLen = sumLen / Math.max(1, nItems);
    for (const t of tokens) {
        idfMap[t] = Math.log((nItems + 1) / ((df[t] || 0) + 0.5)) + 0.5;
    }
    const rawCandidates = [];
    const qSubClauses = extractLexicalSubClauses(qLow);
    for (const ch of scoped) {
        const it = {
            ...ch,
            summary: `${ch.folder || ''} ${(ch.tags || []).join(' ')} ${ch.bodyText || ch.summary || ''}`,
        };
        const bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen, qSubClauses);
        const vecEntry = chunkVecsMap instanceof Map ? chunkVecsMap.get(ch.chunkId) : null;
        const docVecs = vecEntry ? (Array.isArray(vecEntry) ? vecEntry : [vecEntry]) : [];
        const vecScore = hasVecs && docVecs.length
            ? scoreChamferMultiVec(qVecsList, docVecs)
            : { chamfer: 0, minClauseSim: 0, clauseRisk: 0, bestFacet: '', vecReason: '', spikeFlagged: false };
        if (bm.score <= 0 && vecScore.chamfer < 0.25)
            continue;
        rawCandidates.push({
            it: ch,
            bm: bm.score,
            lexClauseRisk: bm.lexClauseRisk || 0,
            chamfer: vecScore.chamfer || 0,
            minClauseSim: vecScore.minClauseSim || 0,
            clauseRisk: vecScore.clauseRisk || 0,
            hits: bm.hits || [],
            matchedQs: bm.matchedQs || [],
            bestFacet: vecScore.bestFacet || '',
            vecReason: vecScore.vecReason || '',
            spikeFlagged: Boolean(vecScore.spikeFlagged),
        });
    }
    let candidates = rrfFuseCandidates(rawCandidates, hasVecs, { intent: 'tutor' });
    let filterInfo = {
        used: false,
        reason: filterEnabled ? (hasVecs ? 'not_requested' : 'offline_bm25f') : 'disabled',
        model: filterEnabled ? FINAL_FILTER_MODEL : '',
        kept: 0,
        dropped: 0,
    };
    if (filterEnabled && typeof filterCandidates === 'function' && cleanQuery && candidates.length >= 2) {
        const decision = selectCandidatesForFinalFilter(candidates, {
            query: cleanQuery,
            useVectors: hasVecs,
            minPool: 2,
            maxPool: 6,
            decisiveMargin: 0.25,
        });
        if (decision.required && decision.borderline.length >= 2) {
            try {
                const dual = buildDualOrderFilterPayloads(cleanQuery, decision.borderline, { intent: 'tutor' });
                const ff = await filterCandidates({
                    query: cleanQuery,
                    dual,
                    candidates,
                    decision,
                    useVectors: hasVecs,
                    signal,
                });
                if (ff && Array.isArray(ff.candidates)) {
                    const prevLen = candidates.length;
                    candidates = ff.candidates;
                    filterInfo = {
                        used: Boolean(ff.used),
                        reason: ff.reason || decision.reason || 'borderline',
                        model: ff.model || FINAL_FILTER_MODEL,
                        thinkingLevel: ff.thinkingLevel || FINAL_FILTER_LEVEL,
                        kept: ff.kept ?? (ff.used ? ff.candidates.filter((c) => c.llmVerified).length : 0),
                        dropped: ff.dropped ?? Math.max(0, prevLen - ff.candidates.length),
                    };
                }
                else if (ff &&
                    (ff.forward ||
                        ff.reverse ||
                        Array.isArray(ff.best_ids) ||
                        Array.isArray(ff.worst_drop_ids) ||
                        Array.isArray(ff.keep_ids) ||
                        Array.isArray(ff.drop_ids))) {
                    const prevLen = candidates.length;
                    const isDualWrapper = Boolean(ff.forward || ff.reverse);
                    const isDualOrder = Boolean(ff.forward && ff.reverse);
                    const isSingleDualEnd = !isDualWrapper &&
                        (ff.selectionMode === 'dual_end' || Array.isArray(ff.best_ids) || Array.isArray(ff.worst_drop_ids));
                    candidates = isDualWrapper
                        ? fuseDualOrderFilterVerdicts(candidates, ff.forward || null, ff.reverse || null)
                        : fuseDualOrderFilterVerdicts(candidates, ff, null);
                    filterInfo = {
                        used: true,
                        debiasedConsensus: Boolean(ff.debiasedConsensus || isDualOrder),
                        selectionMode: isDualOrder ? 'listwise' : (ff.selectionMode || (isSingleDualEnd ? 'dual_end' : 'listwise')),
                        reason: ff.reason || decision.reason || (isSingleDualEnd ? 'dual_end_setwise_filter' : 'debiased_dual_order_consensus'),
                        model: ff.model || FINAL_FILTER_MODEL,
                        thinkingLevel: ff.thinkingLevel || FINAL_FILTER_LEVEL,
                        kept: candidates.filter(c => c.llmVerified).length,
                        dropped: Math.max(0, prevLen - candidates.length),
                    };
                }
            }
            catch (err) {
                if (err?.name === 'AbortError' || signal?.aborted)
                    throw err;
                const errMsg = String(err?.message || err);
                const errStatus = typeof err?.status === 'number' || typeof err?.status === 'string' ? err.status : null;
                logSwallowed('study-chats:filter-candidates', err);
                filterInfo = { used: false, reason: 'filter_error', error: errMsg, status: errStatus, kept: 0, dropped: 0 };
            }
        }
        else {
            filterInfo = { used: false, reason: decision.reason || 'decisive_top_match', kept: 0, dropped: 0 };
        }
    }
    const retrievalLabel = hasVecs
        ? filterInfo.used
            ? 'MUVERA + BM25F + Flash-Lite'
            : 'MUVERA + BM25F + RRF'
        : filterInfo.used
            ? 'FTS5 + BM25F + Flash-Lite'
            : 'FTS5 + BM25F + RRF';
    const chunkHits = candidates.slice(0, Math.max(12, effectiveTopK * 2)).map(c => ({
        chunkId: c.it.chunkId,
        threadId: c.it.threadId,
        title: c.it.title,
        subject: c.it.subject,
        folder: c.it.folder,
        tags: Array.isArray(c.it.tags) ? c.it.tags : [],
        score: Number((c.rrf || c.bm || c.chamfer || 0).toFixed(4)),
        bm25: Number((c.bm || 0).toFixed(4)),
        chamfer: Number((c.chamfer || 0).toFixed(4)),
        llmVerified: Boolean(c.llmVerified),
        matchedQuestions: (c.matchedQs || []).slice(0, 2).map((m) => m.q),
        snippet: buildStudyChatSnippet(c.it.bodyText || c.it.summary, cleanQuery, 260),
        bodyText: c.it.bodyText || c.it.summary || '',
        updatedAt: c.it.updatedAt || '',
    }));
    const byThread = new Map();
    for (const c of candidates) {
        const it = c.it;
        const score = Number((c.rrf || c.bm || c.chamfer || 0).toFixed(4));
        const snippet = buildStudyChatSnippet(it.bodyText || it.summary, cleanQuery, 260);
        const existing = byThread.get(it.threadId);
        if (!existing) {
            byThread.set(it.threadId, {
                threadId: it.threadId,
                title: it.title,
                subject: it.subject,
                folder: it.folder,
                tags: Array.isArray(it.tags) ? it.tags : [],
                archived: Boolean(it.archived),
                pinned: Boolean(it.pinned),
                turnCount: Number(it.turnCount || 0),
                updatedAt: it.updatedAt || '',
                chunkId: it.chunkId,
                score,
                bm25: Number((c.bm || 0).toFixed(4)),
                chamfer: Number((c.chamfer || 0).toFixed(4)),
                llmVerified: Boolean(c.llmVerified),
                retrievalLayer: retrievalLabel,
                hits: (c.hits || []).slice(0, 6),
                matchedQuestions: (c.matchedQs || []).slice(0, 3).map((m) => m.q),
                matchedSnippet: snippet,
                matchedExcerpts: [snippet],
                chunkCount: 1,
            });
        }
        else {
            existing.chunkCount += 1;
            if (existing.matchedExcerpts.length < 3 && snippet && !existing.matchedExcerpts.includes(snippet)) {
                existing.matchedExcerpts.push(snippet);
            }
            if (score > existing.score) {
                existing.score = score;
                existing.chunkId = it.chunkId;
                existing.matchedSnippet = snippet;
            }
            existing.chamfer = Math.max(existing.chamfer, Number((c.chamfer || 0).toFixed(4)));
            existing.bm25 = Math.max(existing.bm25, Number((c.bm || 0).toFixed(4)));
            existing.llmVerified = existing.llmVerified || Boolean(c.llmVerified);
        }
    }
    const hits = Array.from(byThread.values())
        .sort((a, b) => b.score - a.score || Number(b.pinned) - Number(a.pinned))
        .slice(0, effectiveTopK);
    return {
        query: cleanQuery,
        totalScanned: scoped.length,
        hasVecs,
        retrievalLabel,
        filterInfo,
        hits,
        chunkHits,
    };
}
export function createStudyChatSqlStore({ sql, supportsFts5 = true } = {}) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createStudyChatSqlStore requires a valid sql adapter');
    }
    let ftsAvailable = Boolean(supportsFts5);
    let schemaEnsured = false;
    let mvccHydrated = false;
    const mvccArt = new PermArtTree({ deltaCap: 8, maxHistoryEpochs: 64 });
    const makeArtChunkKey = (threadId, chunkId) => `${String(threadId || '')}\u0000${String(chunkId || '')}`;
    const hydrateChunkRow = (r, metaRow = null) => {
        let questions = [];
        let hooks = [];
        try {
            questions = JSON.parse(r.questions_json || '[]');
        }
        catch (err) {
            console.warn('[study-chats] Failed to parse questions_json:', String(err?.message || err));
        }
        try {
            hooks = JSON.parse(r.hooks_json || '[]');
        }
        catch (err) {
            console.warn('[study-chats] Failed to parse hooks_json:', String(err?.message || err));
        }
        const tags = String(r.tags_text || '').split(/\s+/).filter(Boolean);
        const vec = decodeFloat32VecBlob(r.vec_f32);
        return {
            chunk: {
                chunkId: r.chunk_id,
                threadId: r.thread_id,
                chunkIdx: Number(r.chunk_idx || 0),
                doc_id: `chat://${r.thread_id}`,
                url: `chat://${r.thread_id}#chunk-${Number(r.chunk_idx || 0)}`,
                part_idx: Number(r.chunk_idx || 0) + 1,
                total_parts: 1,
                kind: 'study_chat',
                title: r.title,
                subject: r.subject || 'General',
                folder: r.folder || 'General',
                tags,
                archived: Boolean(metaRow?.archived),
                pinned: Boolean(metaRow?.pinned),
                turnCount: Number(metaRow?.turn_count || 0),
                questions,
                hooks,
                archetypes: [r.subject, r.folder, ...tags].filter(Boolean),
                summary: r.summary || '',
                bodyText: r.body_text || '',
                updatedAt: r.updated_at || '',
            },
            vec,
        };
    };
    const hydrateMvccArt = () => {
        if (mvccHydrated)
            return;
        mvccHydrated = true;
        try {
            const metaRows = sql.all('SELECT thread_id, archived, pinned, turn_count FROM study_chats');
            const metaMap = new Map(metaRows.map((m) => [m.thread_id, m]));
            const chunkRows = sql.all('SELECT * FROM study_chat_chunks ORDER BY updated_at ASC');
            const batch = [];
            for (const r of chunkRows) {
                if (!r || !r.chunk_id)
                    continue;
                const meta = metaMap.get(r.thread_id) || null;
                const hydrated = hydrateChunkRow(r, meta);
                batch.push({
                    op: 'upsert',
                    key: makeArtChunkKey(r.thread_id, r.chunk_id),
                    value: hydrated,
                });
            }
            if (batch.length)
                mvccArt.applyBatch(batch);
        }
        catch (err) {
            console.warn('[study-chats] Failed to apply MVCC batch:', String(err?.message || err));
        }
    };
    const ensureSchema = () => {
        if (!schemaEnsured) {
            sql.exec(STUDY_CHAT_SQL_SCHEMA);
            if (ftsAvailable) {
                try {
                    sql.exec(STUDY_CHAT_FTS5_SCHEMA);
                }
                catch (err) {
                    ftsAvailable = false;
                    logSwallowed('study-chats:init-fts5-schema', err);
                }
            }
            schemaEnsured = true;
        }
        hydrateMvccArt();
    };
    const recordDeltaLogBatch = (epoch, rows = [], nowIso = new Date().toISOString()) => {
        for (const r of rows) {
            try {
                sql.run(`INSERT INTO study_chat_delta_log (epoch, thread_id, chunk_id, op, updated_at)
           VALUES (?, ?, ?, ?, ?)`, epoch, String(r.threadId || ''), String(r.chunkId || ''), String(r.op || 'upsert'), nowIso);
            }
            catch (err) {
                console.warn('[study-chats] Failed to enqueue vector index update:', String(err?.message || err));
            }
        }
    };
    const writeChunksAndFts = (thread, org, nowIso) => {
        const threadId = String(thread.id || '').trim();
        if (!threadId)
            return 0;
        const existingRows = sql.all('SELECT chunk_id, body_text, vec_f32, vec_b1 FROM study_chat_chunks WHERE thread_id = ?', threadId);
        const existingByChunk = new Map(existingRows.map((r) => [r.chunk_id, r]));
        const chunks = chunkStudyThreadForSearch(thread, { org, nowIso });
        const newChunkIdSet = new Set(chunks.map(c => c.chunkId));
        const mvccMutations = [];
        const deltaLogRows = [];
        const turnCount = Array.isArray(thread.nodes) ? thread.nodes.length : 0;
        for (const old of existingRows) {
            if (!newChunkIdSet.has(old.chunk_id)) {
                mvccMutations.push({ op: 'delete', key: makeArtChunkKey(threadId, old.chunk_id) });
                deltaLogRows.push({ threadId, chunkId: old.chunk_id, op: 'delete' });
            }
        }
        const canExecTx = typeof sql.exec === 'function';
        if (canExecTx)
            sql.exec('BEGIN');
        try {
            sql.run('DELETE FROM study_chat_chunks WHERE thread_id = ?', threadId);
            if (ftsAvailable) {
                try {
                    sql.run('DELETE FROM study_chat_fts WHERE thread_id = ?', threadId);
                }
                catch (err) {
                    console.warn('[study-chats] Failed to clear FTS rows for thread:', String(err?.message || err));
                }
            }
            for (const ch of chunks) {
                const prev = existingByChunk.get(ch.chunkId);
                const keepVec = prev && prev.body_text === ch.bodyText && prev.vec_f32;
                const vecBlob = keepVec ? prev.vec_f32 : null;
                const vecB1 = keepVec ? String(prev.vec_b1 || '') : '';
                const tagsText = (ch.tags || []).join(' ');
                const qJson = JSON.stringify(ch.questions || []);
                const hJson = JSON.stringify(ch.hooks || []);
                sql.run(`INSERT INTO study_chat_chunks (
            chunk_id, thread_id, chunk_idx, title, subject, folder, tags_text,
            questions_json, hooks_json, summary, body_text, vec_f32, vec_b1, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ch.chunkId, threadId, ch.chunkIdx, ch.title, ch.subject, ch.folder, tagsText, qJson, hJson, ch.summary, ch.bodyText, vecBlob, vecB1, ch.updatedAt);
                if (ftsAvailable) {
                    try {
                        sql.run(`INSERT INTO study_chat_fts (
                chunk_id, thread_id, subject, folder, tags, title, questions, body_text
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, ch.chunkId, threadId, ch.subject, ch.folder, tagsText, ch.title, (ch.questions || []).join('\n'), ch.bodyText);
                    }
                    catch (err) {
                        console.warn('[study-chats] Failed to update FTS row:', String(err?.message || err));
                    }
                }
                const decodedVec = keepVec ? decodeFloat32VecBlob(vecBlob) : null;
                mvccMutations.push({
                    op: 'upsert',
                    key: makeArtChunkKey(threadId, ch.chunkId),
                    value: {
                        chunk: {
                            chunkId: ch.chunkId,
                            threadId,
                            chunkIdx: Number(ch.chunkIdx || 0),
                            doc_id: `chat://${threadId}`,
                            url: `chat://${threadId}#chunk-${Number(ch.chunkIdx || 0)}`,
                            part_idx: Number(ch.chunkIdx || 0) + 1,
                            total_parts: 1,
                            kind: 'study_chat',
                            title: ch.title,
                            subject: ch.subject || 'General',
                            folder: ch.folder || 'General',
                            tags: Array.isArray(ch.tags) ? ch.tags : [],
                            archived: Boolean(org?.archived),
                            pinned: Boolean(org?.pinned),
                            turnCount,
                            questions: Array.isArray(ch.questions) ? ch.questions : [],
                            hooks: Array.isArray(ch.hooks) ? ch.hooks : [],
                            archetypes: [ch.subject, ch.folder, ...(ch.tags || [])].filter(Boolean),
                            summary: ch.summary || '',
                            bodyText: ch.bodyText || '',
                            updatedAt: ch.updatedAt || nowIso,
                        },
                        vec: decodedVec,
                    },
                });
                deltaLogRows.push({ threadId, chunkId: ch.chunkId, op: 'upsert' });
            }
            if (canExecTx)
                sql.exec('COMMIT');
        }
        catch (err) {
            if (canExecTx) {
                try {
                    sql.exec('ROLLBACK');
                }
                catch (rbErr) {
                    logSwallowed('study-chats:write-chunks-rollback', rbErr);
                }
            }
            throw err;
        }
        if (mvccMutations.length) {
            const batchRes = mvccArt.applyBatch(mvccMutations);
            recordDeltaLogBatch(batchRes.epoch, deltaLogRows, nowIso);
        }
        return chunks.length;
    };
    const upsertThreads = (threads = [], { nowIso = new Date().toISOString() } = {}) => {
        ensureSchema();
        let upserted = 0;
        let reindexedChunks = 0;
        for (const rawTh of Array.isArray(threads) ? threads : []) {
            if (!rawTh || !rawTh.id)
                continue;
            const threadId = String(rawTh.id).trim().slice(0, 80);
            if (!threadId)
                continue;
            const existing = sql.get('SELECT subject, folder, tags_json, pinned, archived, notes, content_hash FROM study_chats WHERE thread_id = ?', threadId);
            let existingTags = [];
            if (existing?.tags_json) {
                try {
                    existingTags = JSON.parse(existing.tags_json);
                }
                catch (err) {
                    console.warn('[study-chats] Failed to parse existing tags_json:', String(err?.message || err));
                }
            }
            const incomingOrg = rawTh.org && typeof rawTh.org === 'object' ? rawTh.org : {};
            const hasExplicitOrg = Boolean(incomingOrg.subject ||
                incomingOrg.folder ||
                Array.isArray(incomingOrg.tags) ||
                typeof incomingOrg.archived === 'boolean' ||
                incomingOrg.notes);
            const mergedOrg = normalizeChatOrganization(hasExplicitOrg
                ? {
                    ...incomingOrg,
                    pinned: typeof rawTh.pinned === 'boolean' ? rawTh.pinned : Boolean(existing?.pinned),
                    archived: typeof incomingOrg.archived === 'boolean' ? incomingOrg.archived : Boolean(existing?.archived),
                }
                : {
                    subject: existing?.subject || rawTh.subject || '',
                    folder: existing?.folder || rawTh.folder || '',
                    tags: existingTags.length ? existingTags : rawTh.tags,
                    archived: typeof rawTh.archived === 'boolean' ? rawTh.archived : Boolean(existing?.archived),
                    pinned: typeof rawTh.pinned === 'boolean' ? rawTh.pinned : Boolean(existing?.pinned),
                    notes: existing?.notes || '',
                }, rawTh);
            const enrichedThread = {
                ...rawTh,
                id: threadId,
                pinned: mergedOrg.pinned,
                org: mergedOrg,
            };
            const contentHash = computeStudyChatHash(enrichedThread, mergedOrg);
            if (existing && existing.content_hash === contentHash) {
                continue;
            }
            const title = String(rawTh.title || (rawTh.role === 'coordinator' ? 'Project Coordinator' : 'Study Chat')).slice(0, 180);
            const role = rawTh.role === 'coordinator' ? 'coordinator' : 'worker';
            const status = String(rawTh.status || 'idle').slice(0, 32);
            const updatedAt = String(rawTh.updatedAt || nowIso).slice(0, 40);
            const turnCount = Array.isArray(rawTh.nodes) ? rawTh.nodes.length : 0;
            sql.run(`INSERT INTO study_chats (
          thread_id, title, role, status, subject, folder, tags_json,
          pinned, archived, notes, turn_count, content_hash, updated_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          title = excluded.title,
          role = excluded.role,
          status = excluded.status,
          subject = excluded.subject,
          folder = excluded.folder,
          tags_json = excluded.tags_json,
          pinned = excluded.pinned,
          archived = excluded.archived,
          notes = excluded.notes,
          turn_count = excluded.turn_count,
          content_hash = excluded.content_hash,
          updated_at = excluded.updated_at,
          data_json = excluded.data_json`, threadId, title, role, status, mergedOrg.subject, mergedOrg.folder, JSON.stringify(mergedOrg.tags), mergedOrg.pinned ? 1 : 0, mergedOrg.archived ? 1 : 0, mergedOrg.notes, turnCount, contentHash, updatedAt, JSON.stringify(enrichedThread));
            reindexedChunks += writeChunksAndFts(enrichedThread, mergedOrg, nowIso);
            upserted += 1;
        }
        return { upserted, reindexedChunks, ftsAvailable };
    };
    const organizeChat = (threadId, patch = {}, { nowIso = new Date().toISOString() } = {}) => {
        ensureSchema();
        const id = String(threadId || '').trim().slice(0, 80);
        if (!id)
            return null;
        let row = sql.get('SELECT * FROM study_chats WHERE thread_id = ?', id);
        if (!row) {
            const tRow = sql.get('SELECT data_json FROM threads WHERE id = ?', id);
            if (tRow?.data_json) {
                try {
                    upsertThreads([JSON.parse(tRow.data_json)], { nowIso });
                    row = sql.get('SELECT * FROM study_chats WHERE thread_id = ?', id);
                }
                catch (err) {
                    console.warn('[study-chats] Failed to backfill study_chats row from thread JSON:', String(err?.message || err));
                }
            }
        }
        if (!row)
            return null;
        let threadObj = null;
        try {
            threadObj = JSON.parse(row.data_json);
        }
        catch (err) {
            logSwallowed('study-chats:organize-parse-thread', err);
            throw new Error(`Refusing to overwrite corrupted thread payload for ${id}: ${String(err?.message || err)}`);
        }
        if (!threadObj || typeof threadObj !== 'object' || Array.isArray(threadObj)) {
            throw new Error(`Refusing to overwrite non-object thread payload for ${id}`);
        }
        let curTags = [];
        try {
            curTags = JSON.parse(row.tags_json || '[]');
        }
        catch (_err) {
            logSwallowed('study-chats:organize-parse-tags', _err);
        }
        const nextOrg = normalizeChatOrganization({
            subject: patch.subject !== undefined ? patch.subject : row.subject,
            folder: patch.folder !== undefined ? patch.folder : row.folder,
            tags: patch.tags !== undefined ? patch.tags : curTags,
            archived: typeof patch.archived === 'boolean' ? patch.archived : Boolean(row.archived),
            pinned: typeof patch.pinned === 'boolean' ? patch.pinned : Boolean(row.pinned),
            notes: patch.notes !== undefined ? patch.notes : row.notes,
        }, threadObj);
        const nextTitle = patch.title !== undefined && String(patch.title).trim()
            ? String(patch.title).trim().slice(0, 180)
            : row.title || threadObj.title || 'Study Chat';
        const updatedThread = {
            ...threadObj,
            id,
            title: nextTitle,
            pinned: nextOrg.pinned,
            updatedAt: nowIso,
            org: nextOrg,
        };
        const nextHash = computeStudyChatHash(updatedThread, nextOrg);
        const serialized = JSON.stringify(updatedThread);
        sql.run(`UPDATE study_chats SET
        title = ?, subject = ?, folder = ?, tags_json = ?, pinned = ?, archived = ?,
        notes = ?, content_hash = ?, updated_at = ?, data_json = ?
      WHERE thread_id = ?`, nextTitle, nextOrg.subject, nextOrg.folder, JSON.stringify(nextOrg.tags), nextOrg.pinned ? 1 : 0, nextOrg.archived ? 1 : 0, nextOrg.notes, nextHash, nowIso, serialized, id);
        try {
            const activeRow = sql.get('SELECT id FROM threads WHERE id = ?', id);
            if (activeRow) {
                sql.run('UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?', nextOrg.pinned ? 1 : 0, nowIso, serialized, id);
            }
        }
        catch (_err) {
            logSwallowed('study-chats:organize-sync-threads', _err);
        }
        writeChunksAndFts(updatedThread, nextOrg, nowIso);
        return {
            threadId: id,
            title: nextTitle,
            org: nextOrg,
            updatedAt: nowIso,
            thread: updatedThread,
        };
    };
    const listChats = ({ subject = '', folder = '', archivedFilter = 'all', pinnedOnly = false, limit = 60, offset = 0, } = {}) => {
        ensureSchema();
        const rows = sql.all(`SELECT thread_id, title, role, status, subject, folder, tags_json,
              pinned, archived, notes, turn_count, updated_at
       FROM study_chats
       ORDER BY pinned DESC, updated_at DESC`);
        const subjSet = new Set();
        const folderSet = new Set();
        const tagSet = new Set();
        const counts = { total: rows.length, active: 0, pinned: 0, archived: 0 };
        const subjNeedle = String(subject || '').trim().toLowerCase();
        const folderNeedle = String(folder || '').trim().toLowerCase();
        const archMode = ['active', 'archived', 'all'].includes(String(archivedFilter || '').toLowerCase())
            ? String(archivedFilter).toLowerCase()
            : 'all';
        const items = [];
        for (const r of rows) {
            let tags = [];
            try {
                tags = JSON.parse(r.tags_json || '[]');
            }
            catch (_err) {
                logSwallowed('study-chats:list-parse-tags', _err);
            }
            const isArchived = Boolean(r.archived);
            const isPinned = Boolean(r.pinned);
            if (isArchived)
                counts.archived += 1;
            else
                counts.active += 1;
            if (isPinned)
                counts.pinned += 1;
            if (r.subject)
                subjSet.add(r.subject);
            if (r.folder)
                folderSet.add(r.folder);
            for (const tg of tags)
                tagSet.add(tg);
            if (archMode === 'active' && isArchived)
                continue;
            if (archMode === 'archived' && !isArchived)
                continue;
            if (pinnedOnly && !isPinned)
                continue;
            if (subjNeedle && subjNeedle !== 'all' && String(r.subject || '').toLowerCase() !== subjNeedle)
                continue;
            if (folderNeedle && folderNeedle !== 'all' && String(r.folder || '').toLowerCase() !== folderNeedle)
                continue;
            items.push({
                threadId: r.thread_id,
                title: r.title,
                role: r.role,
                status: r.status,
                subject: r.subject || 'General',
                folder: r.folder || 'General',
                tags,
                pinned: isPinned,
                archived: isArchived,
                notes: r.notes || '',
                turnCount: Number(r.turn_count || 0),
                updatedAt: r.updated_at || '',
            });
        }
        const lim = Math.max(1, Math.min(200, Number(limit) || 60));
        const off = Math.max(0, Number(offset) || 0);
        return {
            chats: items.slice(off, off + lim),
            totalMatched: items.length,
            counts,
            facets: {
                subjects: Array.from(subjSet).sort(),
                folders: Array.from(folderSet).sort(),
                tags: Array.from(tagSet).sort(),
            },
            ftsAvailable,
        };
    };
    const getChatById = (threadId) => {
        ensureSchema();
        const id = String(threadId || '').trim();
        if (!id)
            return null;
        const row = sql.get('SELECT * FROM study_chats WHERE thread_id = ?', id);
        if (!row)
            return null;
        let thread = null;
        let tags = [];
        try {
            thread = JSON.parse(row.data_json);
        }
        catch (_err) {
            logSwallowed('study-chats:get-parse-thread', _err);
        }
        try {
            tags = JSON.parse(row.tags_json || '[]');
        }
        catch (_err) {
            logSwallowed('study-chats:get-parse-tags', _err);
        }
        return {
            threadId: row.thread_id,
            title: row.title,
            role: row.role,
            status: row.status,
            org: {
                subject: row.subject || 'General',
                folder: row.folder || 'General',
                tags,
                pinned: Boolean(row.pinned),
                archived: Boolean(row.archived),
                notes: row.notes || '',
            },
            turnCount: Number(row.turn_count || 0),
            updatedAt: row.updated_at || '',
            thread,
        };
    };
    const deleteChat = (threadId) => {
        ensureSchema();
        const id = String(threadId || '').trim();
        if (!id)
            return false;
        const oldRows = sql.all('SELECT chunk_id FROM study_chat_chunks WHERE thread_id = ?', id);
        sql.run('DELETE FROM study_chats WHERE thread_id = ?', id);
        sql.run('DELETE FROM study_chat_chunks WHERE thread_id = ?', id);
        if (ftsAvailable) {
            try {
                sql.run('DELETE FROM study_chat_fts WHERE thread_id = ?', id);
            }
            catch (_err) {
                logSwallowed('study-chats:delete-fts', _err);
            }
        }
        if (oldRows.length) {
            const muts = oldRows.map((r) => ({ op: 'delete', key: makeArtChunkKey(id, r.chunk_id) }));
            const batchRes = mvccArt.applyBatch(muts);
            recordDeltaLogBatch(batchRes.epoch, oldRows.map((r) => ({ threadId: id, chunkId: r.chunk_id, op: 'delete' })));
        }
        return true;
    };
    const getCandidateChunksForSearch = ({ query = '', subject = '', folder = '', archivedFilter = 'all', pinnedOnly = false, ftsLimit = 120, fallbackLimit = 120, snapshot = null, snapshotVersion = null, } = {}) => {
        ensureSchema();
        const useSnapshotView = Boolean((snapshot && typeof snapshot === 'object' && 'root' in snapshot) ||
            (snapshotVersion !== null && snapshotVersion !== undefined && Number.isFinite(Number(snapshotVersion))));
        if (useSnapshotView) {
            const desiredLimit = Math.max(200, Math.min(20_000, (Number(ftsLimit) || 120) + (Number(fallbackLimit) || 120)));
            const hasMetadataFilter = archivedFilter !== 'all' ||
                pinnedOnly ||
                Boolean(subject && subject !== 'all') ||
                Boolean(folder && folder !== 'all');
            const scanned = mvccArt.rangeScan({
                snapshot: snapshot && 'root' in snapshot ? snapshot : null,
                version: snapshotVersion !== null && snapshotVersion !== undefined ? Number(snapshotVersion) : null,
                limit: hasMetadataFilter ? 50_000 : desiredLimit,
            });
            const chunks = [];
            const chunkVecsMap = new Map();
            for (const entry of scanned) {
                const chunk = entry?.value?.chunk;
                const vec = entry?.value?.vec || null;
                if (!chunk)
                    continue;
                if (archivedFilter === 'active' && chunk.archived)
                    continue;
                if (archivedFilter === 'archived' && !chunk.archived)
                    continue;
                if (pinnedOnly && !chunk.pinned)
                    continue;
                if (subject && subject !== 'all' && String(chunk.subject || '').toLowerCase() !== String(subject).toLowerCase())
                    continue;
                if (folder && folder !== 'all' && String(chunk.folder || '').toLowerCase() !== String(folder).toLowerCase())
                    continue;
                chunks.push(chunk);
                if (vec)
                    chunkVecsMap.set(chunk.chunkId, vec);
                if (chunks.length >= desiredLimit)
                    break;
            }
            return {
                chunks,
                chunkVecsMap,
                ftsAvailable,
                mvccEpoch: snapshot?.version ?? Number(snapshotVersion ?? mvccArt.epoch),
            };
        }
        const metaRows = sql.all('SELECT thread_id, archived, pinned, turn_count FROM study_chats');
        const metaMap = new Map(metaRows.map((m) => [m.thread_id, m]));
        const chunksById = new Map();
        const chunkVecsMap = new Map();
        const addRows = (rows) => {
            for (const r of rows) {
                if (!r || !r.chunk_id || chunksById.has(r.chunk_id))
                    continue;
                const meta = metaMap.get(r.thread_id);
                if (archivedFilter === 'active' && meta?.archived)
                    continue;
                if (archivedFilter === 'archived' && !meta?.archived)
                    continue;
                if (pinnedOnly && !meta?.pinned)
                    continue;
                if (subject && subject !== 'all' && String(r.subject || '').toLowerCase() !== String(subject).toLowerCase())
                    continue;
                if (folder && folder !== 'all' && String(r.folder || '').toLowerCase() !== String(folder).toLowerCase())
                    continue;
                const { chunk, vec } = hydrateChunkRow(r, meta);
                chunksById.set(r.chunk_id, chunk);
                if (vec)
                    chunkVecsMap.set(r.chunk_id, vec);
            }
        };
        const ftsExpr = buildFts5MatchQuery(query);
        if (ftsAvailable && ftsExpr) {
            try {
                const ftsRows = sql.all(`SELECT c.*
           FROM study_chat_fts f
           JOIN study_chat_chunks c ON c.chunk_id = f.chunk_id
           WHERE study_chat_fts MATCH ?
           ORDER BY bm25(study_chat_fts)
           LIMIT ?`, ftsExpr, Math.max(20, Math.min(300, Number(ftsLimit) || 120)));
                addRows(ftsRows);
            }
            catch (_err) {
                logSwallowed('study-chats:fts-query', _err);
            }
        }
        const whereClauses = [];
        const whereParams = [];
        if (subject && subject !== 'all') {
            whereClauses.push('LOWER(subject) = ?');
            whereParams.push(String(subject).toLowerCase());
        }
        if (folder && folder !== 'all') {
            whereClauses.push('LOWER(folder) = ?');
            whereParams.push(String(folder).toLowerCase());
        }
        if (archivedFilter === 'active' || archivedFilter === 'archived' || pinnedOnly) {
            const allowedThreadIds = metaRows
                .filter((m) => {
                if (archivedFilter === 'active' && m?.archived)
                    return false;
                if (archivedFilter === 'archived' && !m?.archived)
                    return false;
                if (pinnedOnly && !m?.pinned)
                    return false;
                return true;
            })
                .map((m) => m.thread_id);
            if (allowedThreadIds.length === 0) {
                return {
                    chunks: [],
                    chunkVecsMap,
                    ftsAvailable,
                    mvccEpoch: mvccArt.epoch,
                };
            }
            whereClauses.push(`thread_id IN (${allowedThreadIds.map(() => '?').join(', ')})`);
            whereParams.push(...allowedThreadIds);
        }
        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const recentRows = sql.all(`SELECT * FROM study_chat_chunks
       ${whereSql}
       ORDER BY (CASE WHEN vec_f32 IS NOT NULL THEN 0 ELSE 1 END), updated_at DESC
       LIMIT ?`, ...whereParams, Math.max(20, Math.min(300, Number(fallbackLimit) || 120)));
        addRows(recentRows);
        return {
            chunks: Array.from(chunksById.values()),
            chunkVecsMap,
            ftsAvailable,
            mvccEpoch: mvccArt.epoch,
        };
    };
    const getUnembeddedChunks = (limit = 16) => {
        ensureSchema();
        return sql.all(`SELECT chunk_id, thread_id, title, subject, folder, body_text
       FROM study_chat_chunks
       WHERE vec_f32 IS NULL AND length(body_text) > 12
       ORDER BY updated_at DESC
       LIMIT ?`, Math.max(1, Math.min(64, Number(limit) || 16)));
    };
    const saveChunkVector = (chunkId, vec256, fdeTables = null) => {
        ensureSchema();
        const blob = encodeFloat32VecBlob(vec256);
        if (!blob)
            return false;
        const b1 = computeStudyChatBinarySign(vec256, fdeTables);
        const cleanId = String(chunkId || '');
        sql.run('UPDATE study_chat_chunks SET vec_f32 = ?, vec_b1 = ? WHERE chunk_id = ?', blob, b1, cleanId);
        const row = sql.get('SELECT * FROM study_chat_chunks WHERE chunk_id = ?', cleanId);
        if (row) {
            const meta = sql.get('SELECT thread_id, archived, pinned, turn_count FROM study_chats WHERE thread_id = ?', row.thread_id);
            const hydrated = hydrateChunkRow(row, meta);
            const batchRes = mvccArt.applyBatch([
                {
                    op: 'upsert',
                    key: makeArtChunkKey(row.thread_id, row.chunk_id),
                    value: hydrated,
                },
            ]);
            recordDeltaLogBatch(batchRes.epoch, [{ threadId: row.thread_id, chunkId: cleanId, op: 'vector_upsert' }]);
        }
        return true;
    };
    const beginSearchSnapshot = (requestedVersion = null) => {
        ensureSchema();
        return mvccArt.beginSnapshot(requestedVersion);
    };
    const getDeltaLogSince = (sinceEpoch = 0, limit = 40) => {
        ensureSchema();
        const minEp = Math.max(0, Number(sinceEpoch) || 0);
        const lim = Math.max(1, Math.min(200, Number(limit) || 40));
        return sql.all(`SELECT seq, epoch, thread_id, chunk_id, op, updated_at
       FROM study_chat_delta_log
       WHERE epoch > ?
       ORDER BY seq DESC
       LIMIT ?`, minEp, lim);
    };
    const getMvccStats = () => {
        ensureSchema();
        const logRow = sql.get('SELECT COUNT(*) AS n FROM study_chat_delta_log');
        return {
            ...mvccArt.getStats(),
            deltaLogCount: Number(logRow?.n || 0),
        };
    };
    const consolidateMvcc = ({ pruneOldEpochs = true, keepDeltaLogRows = 120 } = {}) => {
        ensureSchema();
        const treeRes = mvccArt.consolidate({ pruneOldEpochs });
        const keepN = Math.max(20, Math.min(2000, Number(keepDeltaLogRows) || 120));
        try {
            sql.run(`DELETE FROM study_chat_delta_log
         WHERE seq NOT IN (SELECT seq FROM study_chat_delta_log ORDER BY seq DESC LIMIT ?)`, keepN);
        }
        catch (_err) {
            logSwallowed('study-chats:consolidate-prune-deltas', _err);
        }
        const logRow = sql.get('SELECT COUNT(*) AS n FROM study_chat_delta_log');
        return {
            ...treeRes,
            deltaLogCount: Number(logRow?.n || 0),
        };
    };
    const getStats = () => {
        ensureSchema();
        const chatsRow = sql.get('SELECT COUNT(*) AS n FROM study_chats');
        const chunksRow = sql.get('SELECT COUNT(*) AS n FROM study_chat_chunks');
        const vecsRow = sql.get('SELECT COUNT(*) AS n FROM study_chat_chunks WHERE vec_f32 IS NOT NULL');
        return {
            totalChats: Number(chatsRow?.n || 0),
            totalChunks: Number(chunksRow?.n || 0),
            embeddedChunks: Number(vecsRow?.n || 0),
            ftsAvailable,
            mvccEpoch: mvccArt.epoch,
            mvccBufferedDeltas: mvccArt.getStats().bufferedDeltas,
        };
    };
    return {
        ensureSchema,
        upsertThreads,
        organizeChat,
        listChats,
        getChatById,
        deleteChat,
        getCandidateChunksForSearch,
        getUnembeddedChunks,
        saveChunkVector,
        beginSearchSnapshot,
        getDeltaLogSince,
        getMvccStats,
        consolidateMvcc,
        getStats,
    };
}
//# sourceMappingURL=study-chats.js.map