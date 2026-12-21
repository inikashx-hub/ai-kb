/**
 * Pure runtime-agnostic Entity & Episodic Knowledge Graph + SQLite State-Diffing core.
 * Zero Node/DOM globals — runs identically on Express (node:sqlite), Cloudflare Durable Objects,
 * browser previews, and unit test suites.
 */
import { assessMemoryPoisoningRisk } from '../security/security-core.js';
import { makeThreadUid } from '../studio/project-helpers.js';
import { LIBOS_GENESIS_EVIDENCE_HASH, bindMemoryProvenanceSync, compareTrustRoles, endorseLibOsArtifact, isPrivilegedTrustRole, normalizeArtifactProvenanceRecord, normalizeTrustRole, verifyArtifactProvenanceSync, } from '../security/security-core.js';
import { RABITQ_ROT_SEED, SEARCH_STOPWORDS, SYNONYMS, binarySignCosEstimate, decodeBinarySignWords, decodeInt8B64, dotFloat, encodeBinarySignB64, packBinarySignWords, simpleStem, splitLexWords, } from './search/index.js';
import { TIGER_GRAPH_ACTIVATE_THRESHOLD, TigerTemporalGraphIndex, detectTemporalComparisonCue, intervalOverlapsWindow, normalizeTemporalInterval, resolveTemporalQuerySpec, } from './tiger-graph.js';
import { executeSqlBatchTx, executeSqlReadSnapshot, } from './kdb-flintkv.js';
import { createSnapshotIterator } from './transient-seq.js';
import { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, analyzeRememQuery, buildTemporalCausalLinksForEpisodes, buildTimeAwareEpisodeGist, consolidateLightMemSleepCycle, evaluateNemoriPredictionError, extractAtomicFactsFromEpisode, planProactMemForgetting, runRememAgenticRetriever, traverseRememGraphSync, } from './remem-episodic.js';
export { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME };
export const KG_EPISODE_VEC_DIM = 256;
const KG_SEMANTIC_SYNONYMS = {
    ...SYNONYMS,
    alligation: ['weighted', 'average', 'mixture', 'ratio', 'proportion'],
    weighted: ['alligation', 'average', 'mixture', 'mean'],
    mixture: ['alligation', 'ratio', 'solution', 'concentration'],
    miscalculation: ['calculation', 'arithmetic', 'error', 'mistake'],
    calculation: ['arithmetic', 'compute', 'miscalculation', 'numeric'],
    inversion: ['reversal', 'flipped', 'swap', 'error', 'mistake'],
    syllogism: ['venn', 'possibility', 'conclusion', 'statement'],
    seating: ['arrangement', 'puzzle', 'direction', 'linear', 'circular'],
    percentage: ['percent', 'pct', 'fraction', 'ratio'],
    fraction: ['percentage', 'ratio', 'decimal', 'proportion'],
    repo: ['rbi', 'monetary', 'mpc', 'policy', 'interest'],
    inflation: ['cpi', 'wpi', 'rbi', 'monetary', 'price'],
    adjective: ['comparative', 'superlative', 'grammar', 'error'],
    preposition: ['grammar', 'usage', 'collocation', 'error'],
};
export const KG_ENTITY_TYPES = [
    'topic',
    'exam_event',
    'document',
    'web_page',
    'person',
    'mistake_pattern',
    'routine',
    'concept',
];
export const KG_SOURCE_KINDS = [
    'chat',
    'tracker',
    'workspace_doc',
    'gmail_alert',
    'calendar_change',
    'webhook_event',
    'browser_session',
];
export function createKgHash(text = '') {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const s = String(text || '');
    for (let i = 0; i < s.length; i += 1) {
        const ch = s.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `kg-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
function stableSortValue(val) {
    if (val === null || val === undefined)
        return null;
    if (typeof val !== 'object')
        return val;
    if (Array.isArray(val))
        return val.map(stableSortValue);
    const out = {};
    for (const k of Object.keys(val).sort()) {
        out[k] = stableSortValue(val[k]);
    }
    return out;
}
export function computeStableJsonDigest(obj) {
    try {
        return createKgHash(JSON.stringify(stableSortValue(obj)));
    }
    catch {
        return createKgHash(String(obj || ''));
    }
}
function cleanText(raw = '', maxLen = 240) {
    return String(raw ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function fnv1a32(str = '', seed = 0x811c9dc5) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i += 1) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}
function normalizeUnit256(vec) {
    if (!vec || !vec.length)
        return null;
    const out = new Float32Array(KG_EPISODE_VEC_DIM);
    const copyLen = Math.min(KG_EPISODE_VEC_DIM, vec.length);
    let nSq = 0;
    for (let i = 0; i < copyLen; i += 1) {
        const val = Number(vec[i]);
        const clean = Number.isFinite(val) ? val : 0;
        out[i] = clean;
        nSq += clean * clean;
    }
    if (nSq <= 1e-12)
        return null;
    const invNrm = 1 / Math.sqrt(nSq);
    for (let i = 0; i < KG_EPISODE_VEC_DIM; i += 1) {
        out[i] *= invNrm;
    }
    return out;
}
export function encodeInt8B64(vec) {
    const unit = normalizeUnit256(vec);
    if (!unit)
        return { b64: '', scale: 0, dim: KG_EPISODE_VEC_DIM };
    let maxAbs = 0;
    for (let i = 0; i < KG_EPISODE_VEC_DIM; i += 1) {
        const a = Math.abs(unit[i]);
        if (a > maxAbs)
            maxAbs = a;
    }
    const scale = maxAbs > 1e-12 ? maxAbs / 127 : 1e-6;
    let bin = '';
    for (let i = 0; i < KG_EPISODE_VEC_DIM; i += 1) {
        const q = Math.max(-127, Math.min(127, Math.round(unit[i] / scale)));
        bin += String.fromCharCode(q < 0 ? q + 256 : q);
    }
    return {
        b64: btoa(bin),
        scale: Number(scale.toPrecision(7)),
        dim: KG_EPISODE_VEC_DIM,
    };
}
function stemEpisodeToken(tok = '') {
    let s = simpleStem(tok);
    if (s.length >= 7) {
        if (s.endsWith('ation'))
            s = s.slice(0, -5);
        else if (s.endsWith('ition'))
            s = s.slice(0, -5);
        else if (s.endsWith('ment'))
            s = s.slice(0, -4);
        else if (s.endsWith('ness'))
            s = s.slice(0, -4);
        else if (s.endsWith('able'))
            s = s.slice(0, -4);
        else if (s.endsWith('tion'))
            s = s.slice(0, -4);
        else if (s.endsWith('sion'))
            s = s.slice(0, -4);
    }
    if (s.startsWith('mis') && s.length >= 7) {
        return [s, s.slice(3)];
    }
    return [s];
}
export function computeLocalEpisodeEmbedding256(text = '') {
    const clean = cleanText(text, 1200).toLowerCase();
    if (!clean)
        return new Float32Array(KG_EPISODE_VEC_DIM);
    const rawTokens = splitLexWords(clean).filter((w) => !SEARCH_STOPWORDS.has(w) && (w.length >= 2 || /\d/.test(w)));
    if (!rawTokens.length)
        return new Float32Array(KG_EPISODE_VEC_DIM);
    const vec = new Float32Array(KG_EPISODE_VEC_DIM);
    const addFeature = (feat, weight = 1.0) => {
        if (!feat || !weight)
            return;
        const h1 = fnv1a32(feat, 0x811c9dc5);
        const h2 = fnv1a32(feat, 0x9e3779b1);
        const idx1 = h1 & (KG_EPISODE_VEC_DIM - 1);
        const idx2 = h2 & (KG_EPISODE_VEC_DIM - 1);
        const s1 = (h1 & 0x100) ? 1 : -1;
        const s2 = (h2 & 0x100) ? 1 : -1;
        vec[idx1] += s1 * weight;
        vec[idx2] += s2 * weight * 0.7;
    };
    const stems = [];
    for (const tok of rawTokens) {
        addFeature(`t:${tok}`, 1.0);
        const roots = stemEpisodeToken(tok);
        for (const r of roots) {
            addFeature(`s:${r}`, 1.25);
            stems.push(r);
        }
        const syns = KG_SEMANTIC_SYNONYMS[tok] || (roots[0] && KG_SEMANTIC_SYNONYMS[roots[0]]);
        if (Array.isArray(syns)) {
            for (const syn of syns) {
                addFeature(`t:${syn}`, 0.72);
                for (const sr of stemEpisodeToken(syn)) {
                    addFeature(`s:${sr}`, 0.85);
                }
            }
        }
        const padded = `#${tok}#`;
        for (let i = 0; i <= padded.length - 4; i += 1) {
            addFeature(`g4:${padded.slice(i, i + 4)}`, 0.35);
        }
    }
    for (let i = 0; i + 1 < stems.length; i += 1) {
        addFeature(`bg:${stems[i]}_${stems[i + 1]}`, 0.85);
    }
    return normalizeUnit256(vec) || new Float32Array(KG_EPISODE_VEC_DIM);
}
export function quantizeEpisodeVec256(vec) {
    const unit = normalizeUnit256(vec);
    if (!unit) {
        return { unit: null, vecB1: '', vecI8: '', vecScale: 0, vecDim: KG_EPISODE_VEC_DIM };
    }
    const b1Words = packBinarySignWords(unit, { rotate: true, seed: RABITQ_ROT_SEED });
    const vecB1 = encodeBinarySignB64(b1Words);
    const { b64: vecI8, scale: vecScale, dim: vecDim } = encodeInt8B64(unit);
    return { unit, vecB1, vecI8, vecScale, vecDim };
}
export function makeEntityKey(type = 'concept', name = '') {
    const cleanType = KG_ENTITY_TYPES.includes(String(type || '').trim().toLowerCase())
        ? String(type).trim().toLowerCase()
        : 'concept';
    const slug = cleanText(name, 96)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
    return `${cleanType}:${slug || 'unknown'}`;
}
export function normalizeKgEntity(raw = {}, nowMs = Date.now()) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const type = KG_ENTITY_TYPES.includes(String(src.type || '').trim().toLowerCase())
        ? String(src.type).trim().toLowerCase()
        : 'concept';
    const label = cleanText(src.label || src.name || src.title || 'Entity', 120) || 'Entity';
    const key = String(src.key || makeEntityKey(type, label)).slice(0, 96);
    const sourceKind = KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
        ? String(src.sourceKind).trim().toLowerCase()
        : 'chat';
    const salienceRaw = Number(src.salience);
    const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0.1, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.65;
    const lastSeenMs = Math.max(0, Number(src.lastSeenMs) || nowMs);
    const { validFromMs, validToMs } = normalizeTemporalInterval({
        validFromMs: src.validFromMs,
        validToMs: src.validToMs,
        fallbackMs: lastSeenMs,
    });
    return {
        key,
        type,
        label,
        summary: cleanText(src.summary || '', 240),
        sourceKind,
        salience,
        mentionCount: Math.max(1, Number.parseInt(String(src.mentionCount ?? 1), 10) || 1),
        lastSeenMs,
        validFromMs,
        validToMs,
        meta: src.meta && typeof src.meta === 'object' && !Array.isArray(src.meta) ? src.meta : {},
    };
}
export function normalizeKgEdge(raw = {}, nowMs = Date.now()) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const fromKey = String(src.fromKey || '').trim().slice(0, 96);
    const toKey = String(src.toKey || '').trim().slice(0, 96);
    const relation = cleanText(src.relation || 'relates_to', 40)
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_') || 'relates_to';
    if (!fromKey || !toKey || fromKey === toKey)
        return null;
    const weightRaw = Number(src.weight);
    const weight = Number.isFinite(weightRaw) ? Number(Math.max(0.1, Math.min(10.0, weightRaw)).toFixed(3)) : 1.0;
    const lastSeenMs = Math.max(0, Number(src.lastSeenMs) || nowMs);
    const { validFromMs, validToMs } = normalizeTemporalInterval({
        validFromMs: src.validFromMs,
        validToMs: src.validToMs,
        fallbackMs: lastSeenMs,
    });
    return {
        id: String(src.id || createKgHash(`${fromKey}:${relation}:${toKey}`)).slice(0, 64),
        fromKey,
        toKey,
        relation,
        weight,
        sourceKind: KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
            ? String(src.sourceKind).trim().toLowerCase()
            : 'chat',
        lastSeenMs,
        validFromMs,
        validToMs,
    };
}
export function normalizeKgEpisode(raw = {}, nowMs = Date.now()) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const sourceKind = KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
        ? String(src.sourceKind).trim().toLowerCase()
        : 'chat';
    const title = cleanText(src.title || '', 120);
    const summary = cleanText(src.summary || src.text || '', 360);
    if (summary.length < 4)
        return null;
    const occurredAtMs = Math.max(0, Number(src.occurredAtMs) || nowMs);
    const entityKeys = Array.isArray(src.entityKeys)
        ? Array.from(new Set(src.entityKeys.map((k) => String(k || '').trim().slice(0, 96)).filter(Boolean))).slice(0, 12)
        : [];
    const salienceRaw = Number(src.salience);
    const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0.1, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.7;
    const sourceRef = cleanText(src.sourceRef || '', 120);
    const contentHash = String(src.contentHash || createKgHash(`${sourceKind}:${sourceRef}:${summary.toLowerCase()}`)).slice(0, 64);
    const id = String(src.id || src.episodeId || `ep-${contentHash.slice(-10)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const isExternalUntrustedSource = sourceKind === 'gmail_alert' || sourceKind === 'webhook_event' || sourceKind === 'browser_session';
    const authorRole = normalizeTrustRole(src.authorRole || (isExternalUntrustedSource ? 'external_untrusted' : 'worker'), isExternalUntrustedSource ? 'external_untrusted' : 'worker');
    const selfAuthored = src.selfAuthored === false ? false : true;
    const claimedTrustRole = src.claimedTrustRole || src.trustRole || '';
    const initialQuarantined = src.taintStatus === 'quarantined';
    const stepEvidenceHash = String(src.stepEvidenceHash || src.evidenceHash || '').trim();
    const runId = String(src.runId || src.authoredByRunId || '').trim().slice(0, 120);
    const stepSeq = Math.max(0, Number.parseInt(String(src.stepSeq ?? src.authoredByStepSeq ?? 0), 10) || 0);
    const existingProv = src.provenanceRecord && typeof src.provenanceRecord === 'object'
        ? normalizeArtifactProvenanceRecord(src.provenanceRecord)
        : null;
    const provenanceRecord = existingProv || bindMemoryProvenanceSync({
        memoryKind: 'kg_episode',
        memoryKey: id,
        summary,
        runId,
        stepSeq,
        toolName: src.toolName || `kg_ingest:${sourceKind}`,
        authorRole,
        claimedTrustRole,
        selfAuthored,
        tainted: initialQuarantined,
        taintReason: cleanText(src.taintedReason || '', 180),
        parentEvidenceHash: src.parentEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
        stepEvidenceHash,
        endorsed: Boolean(src.endorsed && src.endorsedBy),
        endorsementId: String(src.endorsementId || '').trim(),
        endorsedBy: String(src.endorsedBy || '').trim(),
        endorsedAt: String(src.endorsedAt || '').trim(),
        createdAt: String(src.createdAt || new Date(occurredAtMs).toISOString()),
    });
    const escalationAttempted = Boolean(provenanceRecord.privilegeEscalationAttempted ||
        (selfAuthored && !provenanceRecord.endorsed && claimedTrustRole && isPrivilegedTrustRole(claimedTrustRole)));
    const taintStatus = (initialQuarantined || escalationAttempted) ? 'quarantined' : 'approved';
    const baseReason = cleanText(src.taintedReason || '', 180);
    const escalationReason = escalationAttempted
        ? `Agent libOS anti-escalation: self-authored episode cannot claim privileged role "${normalizeTrustRole(claimedTrustRole, 'standard_memory')}" without endorsement.`
        : '';
    const taintedReason = [baseReason, escalationReason].filter(Boolean).join('; ').slice(0, 180);
    const rawDenseVec = src.vec || src.embedding || null;
    let vecB1 = typeof src.vecB1 === 'string' ? src.vecB1 : '';
    let vecI8 = typeof src.vecI8 === 'string' ? src.vecI8 : '';
    let vecScale = Number(src.vecScale || 0);
    let vecKind = src.vecKind === 'dense' ? 'dense' : 'local';
    let vecDim = Number(src.vecDim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM;
    if (rawDenseVec && rawDenseVec.length >= 16) {
        const qv = quantizeEpisodeVec256(rawDenseVec);
        if (qv.vecB1 && qv.vecI8) {
            vecB1 = qv.vecB1;
            vecI8 = qv.vecI8;
            vecScale = qv.vecScale;
            vecKind = src.vecKind === 'local' ? 'local' : 'dense';
            vecDim = qv.vecDim;
        }
    }
    else if (!vecB1 || !vecI8 || !(vecScale > 0)) {
        const localVec = computeLocalEpisodeEmbedding256(`${title} ${summary} ${entityKeys.join(' ')}`);
        const qv = quantizeEpisodeVec256(localVec);
        vecB1 = qv.vecB1;
        vecI8 = qv.vecI8;
        vecScale = qv.vecScale;
        vecKind = 'local';
        vecDim = qv.vecDim;
    }
    const gist = buildTimeAwareEpisodeGist({
        id,
        title,
        summary,
        occurredAtMs,
        durationMs: src.durationMs,
        outcomeTag: src.outcomeTag,
        metricValue: src.metricValue,
    });
    return {
        id,
        contentHash,
        sourceKind,
        sourceRef,
        title,
        summary,
        entityKeys,
        salience,
        taintStatus,
        taintedReason,
        occurredAtMs,
        eventDateIso: gist.eventDateIso,
        durationMs: gist.durationMs,
        outcomeTag: gist.outcomeTag,
        metricValue: gist.metricValue,
        metricUnit: gist.metricUnit,
        gistText: gist.gistText,
        authoredByRunId: provenanceRecord.runId,
        authoredByStepSeq: provenanceRecord.stepSeq,
        authorRole: provenanceRecord.authorRole,
        trustRole: provenanceRecord.trustRole,
        maxTrustRole: provenanceRecord.maxTrustRole,
        selfAuthored: provenanceRecord.selfAuthored,
        provenanceHash: provenanceRecord.provenanceHash,
        stepEvidenceHash: provenanceRecord.stepEvidenceHash,
        evidenceHash: provenanceRecord.stepEvidenceHash,
        endorsed: provenanceRecord.endorsed,
        endorsedBy: provenanceRecord.endorsedBy,
        endorsedAt: provenanceRecord.endorsedAt,
        provenanceRecord,
        vecB1,
        vecI8,
        vecScale,
        vecKind,
        vecDim,
    };
}
export function extractGraphUpdatesFromChatTurn({ thread = {}, userText = '', assistantText = '', memoryNotes = [], trackTags = [], tainted = false, taintedReason = '', runId = '', stepSeq = 0, authorRole = 'worker', claimedTrustRole = '', stepEvidenceHash = '', selfAuthored = true, nowMs = Date.now(), } = {}) {
    const entities = [];
    const edges = [];
    const episodes = [];
    const threadId = String(thread?.id || '').slice(0, 80);
    const threadTitle = cleanText(thread?.title || 'Study Thread', 96);
    const topicScope = cleanText(thread?.topicScope || '', 80);
    const provMeta = {
        runId,
        stepSeq,
        authorRole,
        claimedTrustRole,
        stepEvidenceHash,
        selfAuthored,
    };
    let scopeEntity = null;
    if (topicScope && topicScope.toLowerCase() !== 'general') {
        scopeEntity = normalizeKgEntity({
            type: 'topic',
            label: topicScope,
            sourceKind: 'chat',
            salience: 0.76,
        }, nowMs);
        entities.push(scopeEntity);
    }
    for (const tag of Array.isArray(trackTags) ? trackTags : []) {
        const subj = cleanText(tag?.subject || '', 48);
        const topic = cleanText(tag?.topic || '', 80);
        const err = cleanText(tag?.error || '', 120);
        const act = cleanText(tag?.action || '', 120);
        const topicEnt = topic
            ? normalizeKgEntity({ type: 'topic', label: subj ? `${subj}: ${topic}` : topic, sourceKind: 'tracker', salience: 0.84 }, nowMs)
            : null;
        if (topicEnt)
            entities.push(topicEnt);
        const patEnt = err
            ? normalizeKgEntity({ type: 'mistake_pattern', label: err, summary: act, sourceKind: 'tracker', salience: 0.82 }, nowMs)
            : null;
        if (patEnt)
            entities.push(patEnt);
        if (topicEnt && patEnt) {
            const edge = normalizeKgEdge({ fromKey: topicEnt.key, toKey: patEnt.key, relation: 'exhibits_error', sourceKind: 'tracker', weight: 1.4 }, nowMs);
            if (edge)
                edges.push(edge);
        }
        const ep = normalizeKgEpisode({
            ...provMeta,
            sourceKind: 'tracker',
            sourceRef: threadId,
            title: `Track: ${subj || topic || 'Study Gap'}`,
            summary: `${subj ? `${subj} · ` : ''}${topic}${err ? ` — Error: ${err}` : ''}${act ? ` (Action: ${act})` : ''}`,
            entityKeys: [topicEnt?.key, patEnt?.key, scopeEntity?.key].filter(Boolean),
            salience: 0.84,
            taintStatus: 'approved',
            occurredAtMs: nowMs,
        }, nowMs);
        if (ep)
            episodes.push(ep);
    }
    for (const rawNote of Array.isArray(memoryNotes) ? memoryNotes : []) {
        const clean = cleanText(rawNote, 320);
        if (clean.length < 4)
            continue;
        const guard = assessMemoryPoisoningRisk(clean, { tainted });
        const ep = normalizeKgEpisode({
            ...provMeta,
            sourceKind: 'chat',
            sourceRef: threadId,
            title: threadTitle,
            summary: clean,
            entityKeys: scopeEntity ? [scopeEntity.key] : [],
            salience: guard.quarantine ? 0.55 : 0.85,
            taintStatus: guard.quarantine ? 'quarantined' : 'approved',
            taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason || 'External tool taint') : '',
            occurredAtMs: nowMs,
        }, nowMs);
        if (ep)
            episodes.push(ep);
    }
    if (!episodes.length && cleanText(userText, 120) && cleanText(assistantText, 120)) {
        const summary = `Thread "${threadTitle}": ${cleanText(userText, 100)} -> ${cleanText(assistantText, 160)}`;
        const guard = assessMemoryPoisoningRisk(summary, { tainted });
        const ep = normalizeKgEpisode({
            ...provMeta,
            sourceKind: 'chat',
            sourceRef: threadId,
            title: threadTitle,
            summary,
            entityKeys: scopeEntity ? [scopeEntity.key] : [],
            salience: 0.58,
            taintStatus: guard.quarantine ? 'quarantined' : 'approved',
            taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason) : '',
            occurredAtMs: nowMs,
        }, nowMs);
        if (ep)
            episodes.push(ep);
    }
    return { entities, edges, episodes };
}
export function extractGraphUpdatesFromWorkspaceDoc({ keyPath = '', content = '', digest = null, nowMs = Date.now(), } = {}) {
    const entities = [];
    const edges = [];
    const episodes = [];
    const cleanKey = cleanText(keyPath, 140);
    if (!cleanKey)
        return { entities, edges, episodes };
    if (cleanKey === 'workspace/schedule_digest.json' || digest) {
        let parsed = digest;
        if (!parsed && typeof content === 'string' && content.trim()) {
            try {
                parsed = JSON.parse(content);
            }
            catch {
                parsed = null;
            }
        }
        if (parsed && typeof parsed === 'object') {
            const events = Array.isArray(parsed.upcomingEvents) ? parsed.upcomingEvents : [];
            const tasks = Array.isArray(parsed.dueTasks) ? parsed.dueTasks : [];
            const alerts = Array.isArray(parsed.examAlerts) ? parsed.examAlerts : [];
            for (const ev of events.slice(0, 12)) {
                const title = cleanText(ev?.summary || 'Calendar Event', 100);
                const slot = cleanText(ev?.slot || 'misc', 32);
                const evEnt = normalizeKgEntity({ type: 'exam_event', label: title, summary: cleanText(ev?.start || '', 64), sourceKind: 'calendar_change', salience: 0.78 }, nowMs);
                const slotEnt = normalizeKgEntity({ type: 'topic', label: slot, sourceKind: 'calendar_change', salience: 0.65 }, nowMs);
                entities.push(evEnt, slotEnt);
                const edge = normalizeKgEdge({ fromKey: evEnt.key, toKey: slotEnt.key, relation: 'scheduled_for', sourceKind: 'calendar_change' }, nowMs);
                if (edge)
                    edges.push(edge);
                const ep = normalizeKgEpisode({
                    sourceKind: 'calendar_change',
                    sourceRef: `digest:${slot}:${title}`,
                    title,
                    summary: `Upcoming event (${slot}): ${title}${ev?.start ? ` at ${ev.start}` : ''}`,
                    entityKeys: [evEnt.key, slotEnt.key],
                    salience: 0.74,
                    taintStatus: 'approved',
                    occurredAtMs: nowMs,
                }, nowMs);
                if (ep)
                    episodes.push(ep);
            }
            for (const tk of tasks.slice(0, 10)) {
                const title = cleanText(tk?.title || 'Task', 100);
                const slot = cleanText(tk?.slot || 'misc', 32);
                const ep = normalizeKgEpisode({
                    sourceKind: 'workspace_doc',
                    sourceRef: `digest:task:${slot}:${title}`,
                    title: `Task · ${slot}`,
                    summary: `Due Google Task (${slot}): ${title}`,
                    entityKeys: [makeEntityKey('topic', slot)],
                    salience: 0.7,
                    taintStatus: 'approved',
                    occurredAtMs: nowMs,
                }, nowMs);
                if (ep)
                    episodes.push(ep);
            }
            for (const al of alerts.slice(0, 8)) {
                const subj = cleanText(al?.subject || 'Exam Alert', 120);
                const slot = cleanText(al?.slot || 'misc', 32);
                const guard = assessMemoryPoisoningRisk(subj, { tainted: true });
                const ep = normalizeKgEpisode({
                    sourceKind: 'gmail_alert',
                    sourceRef: `digest:alert:${slot}`,
                    title: subj,
                    summary: `Workspace exam alert (${slot}): ${subj}`,
                    entityKeys: [makeEntityKey('topic', slot)],
                    salience: 0.8,
                    taintStatus: guard.quarantine ? 'quarantined' : 'approved',
                    taintedReason: guard.quarantine ? guard.reasons.join('; ') : '',
                    occurredAtMs: nowMs,
                }, nowMs);
                if (ep)
                    episodes.push(ep);
            }
            return { entities, edges, episodes };
        }
    }
    const docEnt = normalizeKgEntity({
        type: 'document',
        label: cleanKey,
        summary: cleanText(String(content || '').slice(0, 220), 220),
        sourceKind: 'workspace_doc',
        salience: 0.68,
    }, nowMs);
    entities.push(docEnt);
    const firstLines = cleanText(String(content || '').slice(0, 280), 280);
    if (firstLines.length >= 8) {
        const ep = normalizeKgEpisode({
            sourceKind: 'workspace_doc',
            sourceRef: cleanKey,
            title: cleanKey,
            summary: `Workspace doc updated (${cleanKey}): ${firstLines}`,
            entityKeys: [docEnt.key],
            salience: 0.66,
            taintStatus: 'approved',
            occurredAtMs: nowMs,
        }, nowMs);
        if (ep)
            episodes.push(ep);
    }
    return { entities, edges, episodes };
}
export function extractGraphUpdatesFromIngestedEvent({ event = {}, tier1Entities = [], tainted = false, taintedReason = '', runId = '', stepSeq = 0, authorRole = '', claimedTrustRole = '', stepEvidenceHash = '', selfAuthored = true, nowMs = Date.now(), } = {}) {
    const entities = [];
    const edges = [];
    const episodes = [];
    const ev = event && typeof event === 'object' ? event : {};
    const sourceKind = KG_SOURCE_KINDS.includes(String(ev.sourceKind || ''))
        ? String(ev.sourceKind)
        : 'webhook_event';
    const subjLabel = cleanText(ev.subject || ev.slotId || '', 64);
    const subjEnt = subjLabel && subjLabel.toLowerCase() !== 'general'
        ? normalizeKgEntity({ type: 'topic', label: subjLabel, sourceKind, salience: 0.74 }, nowMs)
        : null;
    if (subjEnt)
        entities.push(subjEnt);
    const eventEnt = normalizeKgEntity({
        type: sourceKind === 'calendar_change' ? 'exam_event' : 'concept',
        label: cleanText(ev.title || 'Workspace Event', 110),
        summary: cleanText(ev.summary || '', 200),
        sourceKind,
        salience: ev.urgency === 'urgent' ? 0.9 : ev.urgency === 'high' ? 0.82 : 0.68,
    }, nowMs);
    entities.push(eventEnt);
    if (subjEnt) {
        const edge = normalizeKgEdge({ fromKey: eventEnt.key, toKey: subjEnt.key, relation: 'tagged_with', sourceKind }, nowMs);
        if (edge)
            edges.push(edge);
    }
    for (const rawEnt of Array.isArray(tier1Entities) ? tier1Entities.slice(0, 6) : []) {
        if (!rawEnt || !rawEnt.name)
            continue;
        const ent = normalizeKgEntity({
            type: rawEnt.kind || 'concept',
            label: rawEnt.name,
            sourceKind,
            salience: 0.76,
        }, nowMs);
        entities.push(ent);
        const e = normalizeKgEdge({
            fromKey: eventEnt.key,
            toKey: ent.key,
            relation: rawEnt.relation || 'mentions',
            sourceKind,
        }, nowMs);
        if (e)
            edges.push(e);
    }
    const epSummary = `${cleanText(ev.title || 'Event', 120)}${ev.summary ? ` — ${cleanText(ev.summary, 200)}` : ''}`;
    const isExternalUntrusted = sourceKind === 'gmail_alert' || sourceKind === 'webhook_event' || Boolean(tainted);
    const guard = assessMemoryPoisoningRisk(epSummary, { tainted: isExternalUntrusted });
    const ep = normalizeKgEpisode({
        sourceKind,
        sourceRef: String(ev.id || ev.externalId || ev.sourceId || ''),
        title: cleanText(ev.title || 'Event', 120),
        summary: epSummary,
        entityKeys: entities.map((e) => e.key),
        salience: ev.urgency === 'urgent' ? 0.92 : ev.urgency === 'high' ? 0.82 : 0.66,
        taintStatus: guard.quarantine ? 'quarantined' : 'approved',
        taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason || `Inbound ${sourceKind} payload`) : '',
        runId,
        stepSeq,
        authorRole: authorRole || (isExternalUntrusted ? 'external_untrusted' : 'autonomous_routine'),
        claimedTrustRole,
        stepEvidenceHash,
        selfAuthored,
        occurredAtMs: Number(ev.ingestedAtMs) || nowMs,
    }, nowMs);
    if (ep)
        episodes.push(ep);
    return { entities, edges, episodes };
}
export function extractGraphUpdatesFromBrowserSession({ session = {}, nowMs = Date.now() } = {}) {
    const entities = [];
    const edges = [];
    const episodes = [];
    const s = session && typeof session === 'object' ? session : {};
    const urlStr = String(s.url || '').trim();
    if (!urlStr)
        return { entities, edges, episodes };
    let hostLabel = urlStr.slice(0, 96);
    try {
        const u = new URL(urlStr);
        hostLabel = `${u.hostname}${u.pathname && u.pathname !== '/' ? u.pathname.slice(0, 48) : ''}`;
    }
    catch { }
    const title = cleanText(s.title || hostLabel, 110);
    const pageEnt = normalizeKgEntity({
        type: 'web_page',
        label: title || hostLabel,
        summary: cleanText(urlStr, 200),
        sourceKind: 'browser_session',
        salience: 0.72,
    }, nowMs);
    entities.push(pageEnt);
    const threadId = String(s.threadId || s.thread_id || '').trim();
    if (threadId) {
        const thEnt = normalizeKgEntity({
            type: 'routine',
            label: threadId,
            sourceKind: 'chat',
            salience: 0.6,
        }, nowMs);
        entities.push(thEnt);
        const edge = normalizeKgEdge({ fromKey: thEnt.key, toKey: pageEnt.key, relation: 'browsed_page', sourceKind: 'browser_session' }, nowMs);
        if (edge)
            edges.push(edge);
    }
    const reason = cleanText(s.reason || '', 120);
    const summary = `Browser session (${s.controller || 'human'}): "${title}" at ${hostLabel}${reason ? ` [${reason}]` : ''}`;
    const guard = assessMemoryPoisoningRisk(summary, { tainted: true });
    const ep = normalizeKgEpisode({
        sourceKind: 'browser_session',
        sourceRef: String(s.sessionId || s.session_id || hostLabel),
        title,
        summary,
        entityKeys: entities.map((e) => e.key),
        salience: 0.68,
        taintStatus: guard.quarantine ? 'quarantined' : 'approved',
        taintedReason: guard.quarantine ? guard.reasons.join('; ') : '',
        occurredAtMs: nowMs,
    }, nowMs);
    if (ep)
        episodes.push(ep);
    return { entities, edges, episodes };
}
export function extractGraphUpdatesFromTrackerState({ mistakes = [], mocks = [], topTopics = [], nowMs = Date.now(), } = {}) {
    const entities = [];
    const edges = [];
    const episodes = [];
    for (const m of (Array.isArray(mistakes) ? mistakes : []).slice(0, 20)) {
        const subj = cleanText(typeof m === 'string' ? '' : (m?.subject || ''), 48);
        const topic = cleanText(typeof m === 'string' ? m : (m?.topic || m?.title || ''), 80);
        const tag = cleanText(typeof m === 'string' ? '' : (m?.tag || m?.error || ''), 80);
        if (!topic && !tag)
            continue;
        const tEnt = normalizeKgEntity({ type: 'topic', label: subj ? `${subj}: ${topic || tag}` : (topic || tag), sourceKind: 'tracker', salience: 0.78 }, nowMs);
        entities.push(tEnt);
        if (tag) {
            const pEnt = normalizeKgEntity({ type: 'mistake_pattern', label: tag, sourceKind: 'tracker', salience: 0.76 }, nowMs);
            entities.push(pEnt);
            const e = normalizeKgEdge({ fromKey: tEnt.key, toKey: pEnt.key, relation: 'exhibits_error', sourceKind: 'tracker' }, nowMs);
            if (e)
                edges.push(e);
        }
    }
    for (const mk of (Array.isArray(mocks) ? mocks : []).slice(0, 10)) {
        if (!mk || typeof mk !== 'object')
            continue;
        const title = cleanText(mk.title || mk.exam || 'Mock', 96);
        const pct = Number(mk.accuracyPct ?? mk.accuracy ?? mk.scorePct ?? mk.score);
        const mEnt = normalizeKgEntity({ type: 'exam_event', label: title, summary: Number.isFinite(pct) ? `Score ${pct}%` : '', sourceKind: 'tracker', salience: 0.74 }, nowMs);
        entities.push(mEnt);
        if (Number.isFinite(pct) && pct < 70) {
            const ep = normalizeKgEpisode({
                sourceKind: 'tracker',
                sourceRef: title,
                title,
                summary: `Mock accuracy dip: ${title} scored ${pct}%${mk.weakest_area ? ` (weakest: ${cleanText(mk.weakest_area, 64)})` : ''}`,
                entityKeys: [mEnt.key],
                salience: 0.8,
                taintStatus: 'approved',
                occurredAtMs: nowMs,
            }, nowMs);
            if (ep)
                episodes.push(ep);
        }
    }
    for (const tp of (Array.isArray(topTopics) ? topTopics : []).slice(0, 10)) {
        const label = cleanText(typeof tp === 'string' ? tp : Array.isArray(tp) ? tp[0] : (tp?.topic || ''), 80);
        if (!label)
            continue;
        entities.push(normalizeKgEntity({ type: 'topic', label, sourceKind: 'tracker', salience: 0.75 }, nowMs));
    }
    return { entities, edges, episodes };
}
export function createKnowledgeGraphStore({ sql, makeUid = makeThreadUid, getExistingMemoryText = null, }) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createKnowledgeGraphStore requires a valid sql adapter');
    }
    let schemaReady = false;
    let tigerReady = false;
    const tigerIndex = new TigerTemporalGraphIndex();
    const verifyKgEpisodeRowProvenance = (row = {}) => {
        const rawJson = String(row?.provenance_json || '').trim();
        const rawHash = String(row?.provenance_hash || '').trim();
        const selfAuthored = Number(row?.self_authored ?? 1) !== 0;
        const endorsed = Boolean(row?.endorsed_by);
        const trustRole = normalizeTrustRole(row?.trust_role || 'standard_memory', 'standard_memory');
        if (!rawHash && (!rawJson || rawJson === '{}')) {
            if (selfAuthored && !endorsed && isPrivilegedTrustRole(trustRole)) {
                return {
                    ok: false,
                    tampered: false,
                    privilegeEscalationDetected: true,
                    legacy: true,
                    reason: `Legacy self-authored episode "${row.episode_id}" illegally holds privileged role "${trustRole}".`,
                };
            }
            return { ok: true, tampered: false, privilegeEscalationDetected: false, legacy: true, reason: '' };
        }
        let parsed = null;
        try {
            parsed = rawJson ? JSON.parse(rawJson) : null;
        }
        catch {
            parsed = null;
        }
        const norm = normalizeArtifactProvenanceRecord(parsed);
        if (!norm) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Corrupt or missing provenance JSON for episode "${row.episode_id}".`,
            };
        }
        const ver = verifyArtifactProvenanceSync(norm, {
            actualContent: String(row.summary || ''),
            claimedTrustRole: trustRole,
        });
        if (!ver.ok)
            return { ...ver, legacy: false };
        if (rawHash && norm.provenanceHash !== rawHash) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Episode "${row.episode_id}" provenance_hash mismatch against signed record.`,
            };
        }
        const rowEvHash = String(row?.evidence_hash || '').trim();
        if (rowEvHash && norm.stepEvidenceHash !== rowEvHash) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Episode "${row.episode_id}" step evidence hash mismatch.`,
            };
        }
        if (trustRole !== norm.trustRole || selfAuthored !== Boolean(norm.selfAuthored)) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: compareTrustRoles(trustRole, norm.trustRole) > 0,
                legacy: false,
                reason: `Episode "${row.episode_id}" trust_role column does not match signed provenance record.`,
            };
        }
        return { ...ver, legacy: false };
    };
    const rowToTigerNode = (r) => {
        let entityKeys = [];
        try {
            entityKeys = JSON.parse(r.entity_keys_json || '[]');
        }
        catch { }
        const occurredAtMs = Math.max(0, Number(r.occurred_at_ms) || 0);
        const ver = verifyKgEpisodeRowProvenance(r);
        const effectiveTaint = (!ver.ok || r.taint_status === 'quarantined') ? 'quarantined' : 'approved';
        const effectiveReason = !ver.ok
            ? [r.tainted_reason, ver.reason].filter(Boolean).join('; ').slice(0, 180)
            : (r.tainted_reason || '');
        return {
            id: r.episode_id,
            sourceKind: r.source_kind,
            sourceRef: r.source_ref || '',
            title: r.title || '',
            summary: r.summary || '',
            entityKeys,
            salience: Number(r.salience || 0.7),
            taintStatus: effectiveTaint,
            taintedReason: effectiveReason,
            occurredAtMs,
            validFromMs: occurredAtMs,
            validToMs: null,
            authoredByRunId: r.authored_by_run_id || '',
            authoredByStepSeq: Number(r.authored_by_step_seq || 0),
            authorRole: r.author_role || 'worker',
            trustRole: r.trust_role || 'standard_memory',
            maxTrustRole: r.max_trust_role || 'standard_memory',
            selfAuthored: Number(r.self_authored ?? 1) !== 0,
            provenanceHash: r.provenance_hash || '',
            evidenceHash: r.evidence_hash || '',
            provenanceVerified: Boolean(ver.ok),
            vecKind: r.vec_kind === 'dense' ? 'dense' : 'local',
            vecDim: Number(r.vec_dim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM,
            b1Words: r.vec_b1 ? decodeBinarySignWords(r.vec_b1) : null,
            vecI8: r.vec_i8 || '',
            vecScale: Number(r.vec_scale || 0),
        };
    };
    const persistTigerEdgesForSources = (sourceIds = []) => {
        const list = Array.isArray(sourceIds) ? sourceIds : Array.from(sourceIds || []);
        if (!list.length)
            return;
        executeSqlBatchTx(sql, () => {
            for (const srcId of list) {
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id = ?', srcId);
                const node = tigerIndex.nodes.get(srcId);
                if (!node)
                    continue;
                for (const nb of node.neighbors) {
                    sql.run(`INSERT OR REPLACE INTO kg_tiger_edges (
              source_id, target_id, sim, target_time_ms, valid_from_ms, valid_to_ms, is_temporal_bridge
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`, srcId, nb.targetId, nb.sim, nb.targetTimeMs, nb.validFromMs, nb.validToMs ?? null, nb.isTemporalBridge ? 1 : 0);
                }
            }
        });
    };
    const getSnapshotSeq = () => {
        try {
            return Number(sql.get('SELECT commit_seq FROM kg_tx_meta WHERE id = 1')?.commit_seq || 0);
        }
        catch {
            return 0;
        }
    };
    const bumpSnapshotSeq = (tsMs = Date.now()) => {
        try {
            sql.run('INSERT OR IGNORE INTO kg_tx_meta (id, commit_seq, updated_at_ms) VALUES (1, 0, ?)', Number(tsMs) || Date.now());
            sql.run('UPDATE kg_tx_meta SET commit_seq = commit_seq + 1, updated_at_ms = ? WHERE id = 1', Number(tsMs) || Date.now());
            return Number(sql.get('SELECT commit_seq FROM kg_tx_meta WHERE id = 1')?.commit_seq || 0);
        }
        catch {
            return 0;
        }
    };
    const runKgMutationTx = (fn) => {
        try {
            return executeSqlBatchTx(sql, fn);
        }
        catch (err) {
            tigerReady = false;
            tigerIndex.clear();
            throw err;
        }
    };
    const ensureSchema = () => {
        if (schemaReady)
            return;
        sql.exec(`
      CREATE TABLE IF NOT EXISTS source_state_snapshots (
        source_key TEXT PRIMARY KEY,
        source_kind TEXT NOT NULL,
        content_digest TEXT NOT NULL,
        state_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL,
        last_diff_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kg_entities (
        entity_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_kind TEXT NOT NULL DEFAULT 'chat',
        salience REAL NOT NULL DEFAULT 0.65,
        mention_count INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_edges (
        edge_id TEXT PRIMARY KEY,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        source_kind TEXT NOT NULL DEFAULT 'chat',
        last_seen_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_entity_versions (
        version_id TEXT PRIMARY KEY,
        entity_key TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_kind TEXT NOT NULL DEFAULT 'chat',
        salience REAL NOT NULL DEFAULT 0.65,
        mention_count INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT NOT NULL DEFAULT '{}',
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_edge_versions (
        version_id TEXT PRIMARY KEY,
        edge_id TEXT NOT NULL,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        source_kind TEXT NOT NULL DEFAULT 'chat',
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_episodes (
        episode_id TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL UNIQUE,
        source_kind TEXT NOT NULL,
        source_ref TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL,
        entity_keys_json TEXT NOT NULL DEFAULT '[]',
        salience REAL NOT NULL DEFAULT 0.7,
        taint_status TEXT NOT NULL DEFAULT 'approved',
        tainted_reason TEXT NOT NULL DEFAULT '',
        occurred_at_ms INTEGER NOT NULL,
        event_date_iso TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL',
        metric_value REAL DEFAULT NULL,
        gist_text TEXT NOT NULL DEFAULT '',
        authored_by_run_id TEXT NOT NULL DEFAULT '',
        authored_by_step_seq INTEGER NOT NULL DEFAULT 0,
        author_role TEXT NOT NULL DEFAULT 'worker',
        trust_role TEXT NOT NULL DEFAULT 'standard_memory',
        max_trust_role TEXT NOT NULL DEFAULT 'standard_memory',
        self_authored INTEGER NOT NULL DEFAULT 1,
        provenance_hash TEXT NOT NULL DEFAULT '',
        evidence_hash TEXT NOT NULL DEFAULT '',
        endorsed_by TEXT NOT NULL DEFAULT '',
        endorsed_at TEXT NOT NULL DEFAULT '',
        provenance_json TEXT NOT NULL DEFAULT '{}',
        vec_b1 TEXT NOT NULL DEFAULT '',
        vec_i8 TEXT NOT NULL DEFAULT '',
        vec_scale REAL NOT NULL DEFAULT 0,
        vec_kind TEXT NOT NULL DEFAULT 'local',
        vec_dim INTEGER NOT NULL DEFAULT 256
      );
      CREATE TABLE IF NOT EXISTS kg_facts (
        fact_id TEXT PRIMARY KEY,
        episode_id TEXT NOT NULL,
        subject_key TEXT NOT NULL,
        subject_label TEXT NOT NULL DEFAULT '',
        predicate TEXT NOT NULL,
        object_key TEXT NOT NULL,
        object_label TEXT NOT NULL DEFAULT '',
        fact_text TEXT NOT NULL,
        occurred_at_ms INTEGER NOT NULL DEFAULT 0,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL',
        metric_value REAL DEFAULT NULL,
        confidence REAL NOT NULL DEFAULT 0.85,
        taint_status TEXT NOT NULL DEFAULT 'approved'
      );
      CREATE TABLE IF NOT EXISTS kg_causal_links (
        link_id TEXT PRIMARY KEY,
        from_episode_id TEXT NOT NULL,
        to_episode_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        delta_ms INTEGER NOT NULL DEFAULT 0,
        delta_days REAL NOT NULL DEFAULT 0,
        shared_entities_json TEXT NOT NULL DEFAULT '[]',
        rationale TEXT NOT NULL DEFAULT '',
        updated_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kg_tiger_edges (
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        sim REAL NOT NULL,
        target_time_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL,
        is_temporal_bridge INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (source_id, target_id)
      );
      CREATE TABLE IF NOT EXISTS kg_tx_meta (
        id INTEGER PRIMARY KEY,
        commit_seq INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_kg_ent_ver_key_time ON kg_entity_versions(entity_key, valid_from_ms, valid_to_ms);
      CREATE INDEX IF NOT EXISTS idx_kg_edge_ver_id_time ON kg_edge_versions(edge_id, valid_from_ms, valid_to_ms);
      CREATE INDEX IF NOT EXISTS idx_kg_episodes_time_taint ON kg_episodes(taint_status, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_ep ON kg_facts(episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_subj ON kg_facts(subject_key, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_obj ON kg_facts(object_key, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_causal_from ON kg_causal_links(from_episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_causal_to ON kg_causal_links(to_episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_tiger_source ON kg_tiger_edges(source_id);
    `);
        sql.run('INSERT OR IGNORE INTO kg_tx_meta (id, commit_seq, updated_at_ms) VALUES (1, 0, 0)');
        const migrateTable = (table, cols) => {
            let existingCols = [];
            try {
                existingCols = sql.all(`PRAGMA table_info(${table})`).map((c) => String(c?.name || '').toLowerCase());
            }
            catch { }
            const colSet = new Set(existingCols);
            for (const [col, ddl] of cols) {
                if (!colSet.has(col)) {
                    try {
                        sql.exec(ddl);
                    }
                    catch { }
                }
            }
        };
        migrateTable('kg_episodes', [
            ['event_date_iso', "ALTER TABLE kg_episodes ADD COLUMN event_date_iso TEXT NOT NULL DEFAULT ''"],
            ['duration_ms', 'ALTER TABLE kg_episodes ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0'],
            ['outcome_tag', "ALTER TABLE kg_episodes ADD COLUMN outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL'"],
            ['metric_value', 'ALTER TABLE kg_episodes ADD COLUMN metric_value REAL DEFAULT NULL'],
            ['gist_text', "ALTER TABLE kg_episodes ADD COLUMN gist_text TEXT NOT NULL DEFAULT ''"],
            ['authored_by_run_id', "ALTER TABLE kg_episodes ADD COLUMN authored_by_run_id TEXT NOT NULL DEFAULT ''"],
            ['authored_by_step_seq', 'ALTER TABLE kg_episodes ADD COLUMN authored_by_step_seq INTEGER NOT NULL DEFAULT 0'],
            ['author_role', "ALTER TABLE kg_episodes ADD COLUMN author_role TEXT NOT NULL DEFAULT 'worker'"],
            ['trust_role', "ALTER TABLE kg_episodes ADD COLUMN trust_role TEXT NOT NULL DEFAULT 'standard_memory'"],
            ['max_trust_role', "ALTER TABLE kg_episodes ADD COLUMN max_trust_role TEXT NOT NULL DEFAULT 'standard_memory'"],
            ['self_authored', 'ALTER TABLE kg_episodes ADD COLUMN self_authored INTEGER NOT NULL DEFAULT 1'],
            ['provenance_hash', "ALTER TABLE kg_episodes ADD COLUMN provenance_hash TEXT NOT NULL DEFAULT ''"],
            ['evidence_hash', "ALTER TABLE kg_episodes ADD COLUMN evidence_hash TEXT NOT NULL DEFAULT ''"],
            ['endorsed_by', "ALTER TABLE kg_episodes ADD COLUMN endorsed_by TEXT NOT NULL DEFAULT ''"],
            ['endorsed_at', "ALTER TABLE kg_episodes ADD COLUMN endorsed_at TEXT NOT NULL DEFAULT ''"],
            ['provenance_json', "ALTER TABLE kg_episodes ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}'"],
            ['vec_b1', "ALTER TABLE kg_episodes ADD COLUMN vec_b1 TEXT NOT NULL DEFAULT ''"],
            ['vec_i8', "ALTER TABLE kg_episodes ADD COLUMN vec_i8 TEXT NOT NULL DEFAULT ''"],
            ['vec_scale', 'ALTER TABLE kg_episodes ADD COLUMN vec_scale REAL NOT NULL DEFAULT 0'],
            ['vec_kind', "ALTER TABLE kg_episodes ADD COLUMN vec_kind TEXT NOT NULL DEFAULT 'local'"],
            ['vec_dim', 'ALTER TABLE kg_episodes ADD COLUMN vec_dim INTEGER NOT NULL DEFAULT 256'],
        ]);
        migrateTable('kg_entities', [
            ['valid_from_ms', 'ALTER TABLE kg_entities ADD COLUMN valid_from_ms INTEGER NOT NULL DEFAULT 0'],
            ['valid_to_ms', 'ALTER TABLE kg_entities ADD COLUMN valid_to_ms INTEGER DEFAULT NULL'],
        ]);
        migrateTable('kg_edges', [
            ['valid_from_ms', 'ALTER TABLE kg_edges ADD COLUMN valid_from_ms INTEGER NOT NULL DEFAULT 0'],
            ['valid_to_ms', 'ALTER TABLE kg_edges ADD COLUMN valid_to_ms INTEGER DEFAULT NULL'],
        ]);
        try {
            executeSqlBatchTx(sql, () => {
                sql.run('UPDATE kg_entities SET valid_from_ms = last_seen_ms WHERE valid_from_ms = 0 AND last_seen_ms > 0');
                sql.run('UPDATE kg_edges SET valid_from_ms = last_seen_ms WHERE valid_from_ms = 0 AND last_seen_ms > 0');
                const entVerCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_entity_versions')?.c || 0);
                if (entVerCount === 0) {
                    const legacyEnts = sql.all('SELECT * FROM kg_entities');
                    for (const e of legacyEnts) {
                        const vf = Number(e.valid_from_ms || e.last_seen_ms || 0);
                        const vid = `ev-${createKgHash(`${e.entity_key}:${vf}`).slice(3)}`;
                        sql.run(`INSERT OR IGNORE INTO kg_entity_versions (
                version_id, entity_key, entity_type, label, summary, source_kind,
                salience, mention_count, meta_json, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, e.entity_key, e.entity_type, e.label, e.summary || '', e.source_kind || 'chat', Number(e.salience || 0.65), Number(e.mention_count || 1), e.meta_json || '{}', vf, e.valid_to_ms ?? null);
                    }
                }
                const edgeVerCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_edge_versions')?.c || 0);
                if (edgeVerCount === 0) {
                    const legacyEdges = sql.all('SELECT * FROM kg_edges');
                    for (const ed of legacyEdges) {
                        const vf = Number(ed.valid_from_ms || ed.last_seen_ms || 0);
                        const vid = `edv-${createKgHash(`${ed.edge_id}:${vf}`).slice(3)}`;
                        sql.run(`INSERT OR IGNORE INTO kg_edge_versions (
                version_id, edge_id, from_key, to_key, relation, weight,
                source_kind, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, ed.edge_id, ed.from_key, ed.to_key, ed.relation, Number(ed.weight || 1.0), ed.source_kind || 'chat', vf, ed.valid_to_ms ?? null);
                    }
                }
                const legacyRows = sql.all("SELECT episode_id, title, summary, entity_keys_json FROM kg_episodes WHERE vec_b1 = '' OR vec_i8 = '' LIMIT 200");
                for (const r of legacyRows) {
                    let eKeys = [];
                    try {
                        eKeys = JSON.parse(r.entity_keys_json || '[]');
                    }
                    catch { }
                    const qv = quantizeEpisodeVec256(computeLocalEpisodeEmbedding256(`${r.title || ''} ${r.summary || ''} ${eKeys.join(' ')}`));
                    if (qv.vecB1 && qv.vecI8) {
                        sql.run("UPDATE kg_episodes SET vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = 'local', vec_dim = ? WHERE episode_id = ?", qv.vecB1, qv.vecI8, qv.vecScale, qv.vecDim, r.episode_id);
                    }
                }
                const gistRows = sql.all("SELECT episode_id, title, summary, occurred_at_ms, duration_ms, outcome_tag, metric_value FROM kg_episodes WHERE gist_text = '' LIMIT 250");
                for (const r of gistRows) {
                    const g = buildTimeAwareEpisodeGist(r);
                    sql.run('UPDATE kg_episodes SET event_date_iso = ?, duration_ms = ?, outcome_tag = ?, metric_value = ?, gist_text = ? WHERE episode_id = ?', g.eventDateIso, g.durationMs, g.outcomeTag, g.metricValue, g.gistText, r.episode_id);
                }
                const factCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_facts')?.c || 0);
                const epCountForFacts = Number(sql.get('SELECT COUNT(*) AS c FROM kg_episodes')?.c || 0);
                if (factCount === 0 && epCountForFacts > 0) {
                    syncRememIndexingForStoreTx({ maxEpisodes: 250 });
                }
            });
        }
        catch { }
        schemaReady = true;
    };
    function syncEpisodeRememArtifactsTx(row, { entityMap = null, edges = [] } = {}) {
        if (!row || !row.episode_id)
            return 0;
        let entityKeys = [];
        try {
            entityKeys = JSON.parse(row.entity_keys_json || '[]');
        }
        catch { }
        const provCheck = verifyKgEpisodeRowProvenance(row);
        const effectiveTaint = (!provCheck.ok || row.taint_status === 'quarantined') ? 'quarantined' : 'approved';
        const gist = buildTimeAwareEpisodeGist(row);
        if (!row.gist_text || row.event_date_iso !== gist.eventDateIso || row.outcome_tag !== gist.outcomeTag) {
            sql.run('UPDATE kg_episodes SET event_date_iso = ?, duration_ms = ?, outcome_tag = ?, metric_value = ?, gist_text = ? WHERE episode_id = ?', gist.eventDateIso, gist.durationMs, gist.outcomeTag, gist.metricValue, gist.gistText, row.episode_id);
        }
        const epObj = {
            id: row.episode_id,
            sourceKind: row.source_kind,
            title: row.title || '',
            summary: row.summary || '',
            entityKeys,
            occurredAtMs: Number(row.occurred_at_ms || 0),
            eventDateIso: gist.eventDateIso,
            durationMs: gist.durationMs,
            outcomeTag: gist.outcomeTag,
            metricValue: gist.metricValue,
            taintStatus: effectiveTaint,
        };
        const entList = entityMap ? entityKeys.map((k) => entityMap.get(k)).filter(Boolean) : [];
        const facts = extractAtomicFactsFromEpisode(epObj, { entities: entList, edges });
        sql.run('DELETE FROM kg_facts WHERE episode_id = ?', row.episode_id);
        for (const f of facts) {
            sql.run(`INSERT OR REPLACE INTO kg_facts (
          fact_id, episode_id, subject_key, subject_label, predicate,
          object_key, object_label, fact_text, occurred_at_ms, valid_from_ms,
          valid_to_ms, duration_ms, outcome_tag, metric_value, confidence, taint_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, f.id, f.episodeId, f.subjectKey, f.subjectLabel, f.predicate, f.objectKey, f.objectLabel, f.factText, f.occurredAtMs, f.validFromMs, f.validToMs ?? null, f.durationMs, f.outcomeTag, f.metricValue, f.confidence, effectiveTaint);
        }
        return facts.length;
    }
    function rebuildCausalLinksTx({ maxEpisodes = 500, nowMs = Date.now() } = {}) {
        const epRows = sql.all(`SELECT episode_id, source_kind, title, summary, entity_keys_json, occurred_at_ms,
              event_date_iso, duration_ms, outcome_tag, metric_value, gist_text,
              taint_status, provenance_hash, provenance_json, trust_role, self_authored, endorsed_by, evidence_hash
       FROM kg_episodes
       ORDER BY occurred_at_ms DESC
       LIMIT ?`, maxEpisodes);
        const eligible = [];
        for (const r of epRows) {
            if (r.taint_status === 'quarantined')
                continue;
            if (!verifyKgEpisodeRowProvenance(r).ok)
                continue;
            let entityKeys = [];
            try {
                entityKeys = JSON.parse(r.entity_keys_json || '[]');
            }
            catch { }
            eligible.push({
                id: r.episode_id,
                sourceKind: r.source_kind,
                title: r.title || '',
                summary: r.summary || '',
                entityKeys,
                occurredAtMs: Number(r.occurred_at_ms || 0),
                eventDateIso: r.event_date_iso || '',
                durationMs: Number(r.duration_ms || 0),
                outcomeTag: r.outcome_tag || '',
                metricValue: r.metric_value === null || r.metric_value === undefined ? null : Number(r.metric_value),
                taintStatus: 'approved',
            });
        }
        const links = buildTemporalCausalLinksForEpisodes(eligible);
        sql.run('DELETE FROM kg_causal_links');
        const ts = Number(nowMs) || Date.now();
        for (const lnk of links) {
            sql.run(`INSERT OR REPLACE INTO kg_causal_links (
          link_id, from_episode_id, to_episode_id, relation, weight,
          delta_ms, delta_days, shared_entities_json, rationale, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, lnk.linkId, lnk.fromEpisodeId, lnk.toEpisodeId, lnk.relation, lnk.weight, lnk.deltaMs, lnk.deltaDays, JSON.stringify(lnk.sharedEntities || []), lnk.rationale || '', ts);
        }
        return links.length;
    }
    function syncRememIndexingForStoreTx({ maxEpisodes = 500, nowMs = Date.now() } = {}) {
        const entRows = sql.all('SELECT entity_key, entity_type, label, summary FROM kg_entities');
        const entityMap = new Map(entRows.map((e) => [e.entity_key, { key: e.entity_key, type: e.entity_type, label: e.label, summary: e.summary }]));
        const edgeRows = sql.all('SELECT from_key, to_key, relation FROM kg_edges LIMIT 400');
        const edges = edgeRows.map((ed) => ({ fromKey: ed.from_key, toKey: ed.to_key, relation: ed.relation }));
        const epRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?', maxEpisodes);
        let factsIndexed = 0;
        for (const r of epRows) {
            factsIndexed += syncEpisodeRememArtifactsTx(r, { entityMap, edges });
        }
        const causalLinksIndexed = rebuildCausalLinksTx({ maxEpisodes, nowMs });
        return { episodesIndexed: epRows.length, factsIndexed, causalLinksIndexed };
    }
    const indexEpisodicGistsAndFacts = ({ maxEpisodes = 500, nowMs = Date.now() } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const counts = syncRememIndexingForStoreTx({ maxEpisodes, nowMs });
            const snapshotSeq = bumpSnapshotSeq(nowMs);
            return { ok: true, ...counts, snapshotSeq };
        });
    };
    const ensureTigerIndex = () => {
        ensureSchema();
        if (tigerReady)
            return tigerIndex;
        const epRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms ASC');
        const edgeRows = sql.all('SELECT * FROM kg_tiger_edges');
        const nodes = epRows.map(rowToTigerNode);
        const edges = edgeRows.map((e) => ({
            sourceId: e.source_id,
            targetId: e.target_id,
            sim: Number(e.sim || 0),
            targetTimeMs: Number(e.target_time_ms || 0),
            validFromMs: Number(e.valid_from_ms || 0),
            validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
            isTemporalBridge: Boolean(e.is_temporal_bridge),
        }));
        tigerIndex.hydrate({ nodes, edges });
        if (nodes.length > 1) {
            const wiredSources = new Set(edges.map((e) => e.sourceId));
            const missingNodes = nodes.filter((n) => !wiredSources.has(n.id));
            if (missingNodes.length > 0 && missingNodes.length === nodes.length) {
                tigerIndex.rebuildAllEdges();
                persistTigerEdgesForSources(nodes.map((n) => n.id));
            }
            else if (missingNodes.length > 0) {
                const dirty = new Set();
                for (const n of missingNodes) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(n, { reconnect: true });
                    for (const sid of dirtySourceIds)
                        dirty.add(sid);
                }
                persistTigerEdgesForSources(Array.from(dirty));
            }
        }
        tigerReady = true;
        return tigerIndex;
    };
    const computeAndRecordSourceDiff = ({ sourceKind = 'workspace_doc', sourceKey = '', stateObj = {}, nowMs = Date.now() } = {}) => {
        ensureSchema();
        const cleanKey = String(sourceKey || '').trim().slice(0, 160);
        if (!cleanKey)
            return { changed: false, isNew: false, changedFields: [], prevDigest: '', nextDigest: '' };
        const nextDigest = computeStableJsonDigest(stateObj);
        const prev = sql.get('SELECT content_digest, state_json FROM source_state_snapshots WHERE source_key = ?', cleanKey);
        const isNew = !prev;
        const prevDigest = String(prev?.content_digest || '');
        const changed = isNew || prevDigest !== nextDigest;
        const changedFields = [];
        if (changed) {
            let prevState = {};
            try {
                prevState = prev?.state_json ? JSON.parse(prev.state_json) : {};
            }
            catch { }
            if (stateObj && typeof stateObj === 'object' && !Array.isArray(stateObj)) {
                const allKeys = new Set([...Object.keys(prevState || {}), ...Object.keys(stateObj)]);
                for (const k of allKeys) {
                    if (computeStableJsonDigest(prevState?.[k]) !== computeStableJsonDigest(stateObj[k])) {
                        changedFields.push(k);
                    }
                }
            }
            sql.run(`INSERT INTO source_state_snapshots (source_key, source_kind, content_digest, state_json, last_seen_ms, last_diff_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_key) DO UPDATE SET
           source_kind=excluded.source_kind,
           content_digest=excluded.content_digest,
           state_json=excluded.state_json,
           last_seen_ms=excluded.last_seen_ms,
           last_diff_ms=excluded.last_diff_ms`, cleanKey, String(sourceKind || 'workspace_doc').slice(0, 48), nextDigest, JSON.stringify(stateObj || {}).slice(0, 16_000), nowMs, nowMs);
        }
        else {
            sql.run('UPDATE source_state_snapshots SET last_seen_ms = ? WHERE source_key = ?', nowMs, cleanKey);
        }
        return { changed, isNew, changedFields, prevDigest, nextDigest };
    };
    const upsertGraphUpdates = ({ entities = [], edges = [], episodes = [], runId = '', stepSeq = 0, authorRole = '', stepEvidenceHash = '', selfAuthored = undefined, predictCalibrate = true, bypassPredictCalibrate = false, minNoveltyThreshold = 0.28, existingMemoryText = '', nowMs = Date.now(), } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            let entityUpserts = 0;
            let edgeUpserts = 0;
            let episodeUpserts = 0;
            let quarantinedAdded = 0;
            let escalationBlockedCount = 0;
            let predictCalibrateSkippedCount = 0;
            const touchedEpisodeIds = [];
            for (const rawEnt of Array.isArray(entities) ? entities : []) {
                const ent = normalizeKgEntity(rawEnt, nowMs);
                const ts = ent.validFromMs > 0 ? ent.validFromMs : (ent.lastSeenMs || nowMs);
                const existing = sql.get('SELECT mention_count, salience, summary, label, meta_json, valid_from_ms, valid_to_ms, last_seen_ms FROM kg_entities WHERE entity_key = ?', ent.key);
                const nextMentions = existing ? Number(existing.mention_count || 1) + 1 : ent.mentionCount;
                const nextSalience = existing
                    ? Number(Math.min(1.0, Math.max(Number(existing.salience || 0.5), ent.salience) + 0.02).toFixed(3))
                    : ent.salience;
                const nextSummary = ent.summary || String(existing?.summary || '');
                const nextMetaJson = JSON.stringify(existing && (!ent.meta || Object.keys(ent.meta).length === 0)
                    ? (() => { try {
                        return JSON.parse(existing.meta_json || '{}');
                    }
                    catch {
                        return {};
                    } })()
                    : (ent.meta || {}));
                const headValidFrom = existing && Number(existing.valid_from_ms) > 0
                    ? Math.min(Number(existing.valid_from_ms), ts)
                    : ts;
                const headValidTo = ent.validToMs ?? null;
                sql.run(`INSERT INTO kg_entities (
            entity_key, entity_type, label, summary, source_kind, salience,
            mention_count, meta_json, last_seen_ms, valid_from_ms, valid_to_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(entity_key) DO UPDATE SET
             label=excluded.label,
             summary=excluded.summary,
             salience=excluded.salience,
             mention_count=excluded.mention_count,
             meta_json=excluded.meta_json,
             last_seen_ms=MAX(kg_entities.last_seen_ms, excluded.last_seen_ms),
             valid_from_ms=CASE WHEN kg_entities.valid_from_ms > 0 THEN MIN(kg_entities.valid_from_ms, excluded.valid_from_ms) ELSE excluded.valid_from_ms END,
             valid_to_ms=excluded.valid_to_ms`, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, Math.max(Number(existing?.last_seen_ms || 0), ent.lastSeenMs || nowMs), headValidFrom, headValidTo);
                const openVer = sql.get('SELECT * FROM kg_entity_versions WHERE entity_key = ? AND valid_to_ms IS NULL ORDER BY valid_from_ms DESC LIMIT 1', ent.key);
                if (!openVer) {
                    const verId = `ev-${createKgHash(`${ent.key}:${ts}:${nextMentions}`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_entity_versions (
              version_id, entity_key, entity_type, label, summary, source_kind,
              salience, mention_count, meta_json, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, ts, ent.validToMs ?? null);
                }
                else if (ts > Number(openVer.valid_from_ms)) {
                    const stateChanged = nextSummary !== String(openVer.summary || '') ||
                        ent.label !== String(openVer.label || '') ||
                        Math.abs(nextSalience - Number(openVer.salience || 0)) >= 0.005 ||
                        nextMetaJson !== String(openVer.meta_json || '{}') ||
                        ent.validToMs !== null;
                    if (stateChanged) {
                        sql.run('UPDATE kg_entity_versions SET valid_to_ms = ? WHERE version_id = ?', ts, openVer.version_id);
                        const verId = `ev-${createKgHash(`${ent.key}:${ts}:${nextMentions}`).slice(3)}-${makeUid('v').slice(-4)}`;
                        sql.run(`INSERT INTO kg_entity_versions (
                version_id, entity_key, entity_type, label, summary, source_kind,
                salience, mention_count, meta_json, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, ts, ent.validToMs ?? null);
                    }
                    else {
                        sql.run('UPDATE kg_entity_versions SET mention_count = ?, salience = ? WHERE version_id = ?', nextMentions, nextSalience, openVer.version_id);
                    }
                }
                else if (ts === Number(openVer.valid_from_ms)) {
                    sql.run(`UPDATE kg_entity_versions
             SET label = ?, summary = ?, salience = ?, mention_count = ?, meta_json = ?, valid_to_ms = ?
             WHERE version_id = ?`, ent.label, nextSummary, nextSalience, nextMentions, nextMetaJson, ent.validToMs ?? openVer.valid_to_ms ?? null, openVer.version_id);
                }
                else {
                    const histTo = ent.validToMs ?? Number(openVer.valid_from_ms);
                    const verId = `ev-${createKgHash(`${ent.key}:${ts}:hist`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_entity_versions (
              version_id, entity_key, entity_type, label, summary, source_kind,
              salience, mention_count, meta_json, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, ent.summary || nextSummary, ent.sourceKind, ent.salience, ent.mentionCount, nextMetaJson, ts, histTo);
                }
                entityUpserts += 1;
            }
            for (const rawEdge of Array.isArray(edges) ? edges : []) {
                const edge = normalizeKgEdge(rawEdge, nowMs);
                if (!edge)
                    continue;
                const ts = edge.validFromMs > 0 ? edge.validFromMs : (edge.lastSeenMs || nowMs);
                const existing = sql.get('SELECT weight, valid_from_ms, last_seen_ms FROM kg_edges WHERE edge_id = ?', edge.id);
                const nextWeight = existing ? Number(Math.min(10.0, Number(existing.weight || 1.0) + 0.25).toFixed(3)) : edge.weight;
                const headValidFrom = existing && Number(existing.valid_from_ms) > 0
                    ? Math.min(Number(existing.valid_from_ms), ts)
                    : ts;
                const headValidTo = edge.validToMs ?? null;
                sql.run(`INSERT INTO kg_edges (
            edge_id, from_key, to_key, relation, weight, source_kind,
            last_seen_ms, valid_from_ms, valid_to_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(edge_id) DO UPDATE SET
             weight=excluded.weight,
             last_seen_ms=MAX(kg_edges.last_seen_ms, excluded.last_seen_ms),
             valid_from_ms=CASE WHEN kg_edges.valid_from_ms > 0 THEN MIN(kg_edges.valid_from_ms, excluded.valid_from_ms) ELSE excluded.valid_from_ms END,
             valid_to_ms=excluded.valid_to_ms`, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, Math.max(Number(existing?.last_seen_ms || 0), edge.lastSeenMs || nowMs), headValidFrom, headValidTo);
                const openEdgeVer = sql.get('SELECT * FROM kg_edge_versions WHERE edge_id = ? AND valid_to_ms IS NULL ORDER BY valid_from_ms DESC LIMIT 1', edge.id);
                if (!openEdgeVer) {
                    const vid = `edv-${createKgHash(`${edge.id}:${ts}:${nextWeight}`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_edge_versions (
              version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, ts, edge.validToMs ?? null);
                }
                else if (ts > Number(openEdgeVer.valid_from_ms)) {
                    const edgeChanged = Math.abs(nextWeight - Number(openEdgeVer.weight || 0)) >= 0.01 ||
                        edge.validToMs !== null;
                    if (edgeChanged) {
                        sql.run('UPDATE kg_edge_versions SET valid_to_ms = ? WHERE version_id = ?', ts, openEdgeVer.version_id);
                        const vid = `edv-${createKgHash(`${edge.id}:${ts}:${nextWeight}`).slice(3)}-${makeUid('v').slice(-4)}`;
                        sql.run(`INSERT INTO kg_edge_versions (
                version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, ts, edge.validToMs ?? null);
                    }
                }
                else if (ts === Number(openEdgeVer.valid_from_ms)) {
                    sql.run('UPDATE kg_edge_versions SET weight = ?, valid_to_ms = ? WHERE version_id = ?', nextWeight, edge.validToMs ?? openEdgeVer.valid_to_ms ?? null, openEdgeVer.version_id);
                }
                else {
                    const histTo = edge.validToMs ?? Number(openEdgeVer.valid_from_ms);
                    const vid = `edv-${createKgHash(`${edge.id}:${ts}:hist`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_edge_versions (
              version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, edge.weight, edge.sourceKind, ts, histTo);
                }
                edgeUpserts += 1;
            }
            const resolvedExistingMemoryText = typeof existingMemoryText === 'string' && existingMemoryText.trim()
                ? existingMemoryText
                : typeof getExistingMemoryText === 'function'
                    ? String(getExistingMemoryText() || '')
                    : '';
            const useNemoriFilter = predictCalibrate !== false &&
                !bypassPredictCalibrate &&
                Array.isArray(episodes) &&
                episodes.length > 0;
            const nemoriBaselineEpisodes = useNemoriFilter
                ? sql.all("SELECT episode_id, source_kind, title, summary, gist_text, entity_keys_json, taint_status, outcome_tag, metric_value FROM kg_episodes WHERE taint_status = 'approved' ORDER BY occurred_at_ms DESC LIMIT 40")
                : [];
            for (const rawEp of Array.isArray(episodes) ? episodes : []) {
                const mergedEpInput = rawEp && typeof rawEp === 'object'
                    ? {
                        ...rawEp,
                        ...(runId && !rawEp.runId && !rawEp.authoredByRunId ? { runId } : {}),
                        ...(stepSeq && !rawEp.stepSeq && !rawEp.authoredByStepSeq ? { stepSeq } : {}),
                        ...(authorRole && !rawEp.authorRole ? { authorRole } : {}),
                        ...(stepEvidenceHash && !rawEp.stepEvidenceHash && !rawEp.evidenceHash ? { stepEvidenceHash } : {}),
                        ...(selfAuthored !== undefined && rawEp.selfAuthored === undefined ? { selfAuthored } : {}),
                    }
                    : rawEp;
                const ep = normalizeKgEpisode(mergedEpInput, nowMs);
                if (!ep)
                    continue;
                if (ep.provenanceRecord?.privilegeEscalationAttempted)
                    escalationBlockedCount += 1;
                const existing = sql.get('SELECT episode_id, taint_status, tainted_reason, max_trust_role, vec_kind, vec_b1 FROM kg_episodes WHERE content_hash = ?', ep.contentHash);
                if (existing) {
                    const upgradeVec = Boolean(ep.vecB1 && ep.vecI8 && (!existing.vec_b1 ||
                        (ep.vecKind === 'dense' && existing.vec_kind !== 'dense')));
                    const nextTaintStatus = (existing.taint_status === 'quarantined' || ep.taintStatus === 'quarantined')
                        ? 'quarantined'
                        : 'approved';
                    const nextTaintedReason = nextTaintStatus === 'quarantined'
                        ? (existing.tainted_reason || ep.taintedReason || 'Quarantined by Agent libOS policy')
                        : '';
                    if (upgradeVec) {
                        sql.run(`UPDATE kg_episodes
               SET occurred_at_ms = ?, salience = MAX(salience, ?), taint_status = ?, tainted_reason = ?,
                   event_date_iso = ?, duration_ms = MAX(duration_ms, ?), outcome_tag = ?, metric_value = COALESCE(?, metric_value), gist_text = ?,
                   vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = ?, vec_dim = ?
               WHERE episode_id = ?`, ep.occurredAtMs, ep.salience, nextTaintStatus, nextTaintedReason, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, ep.vecB1, ep.vecI8, ep.vecScale, ep.vecKind, ep.vecDim, existing.episode_id);
                    }
                    else {
                        sql.run(`UPDATE kg_episodes
               SET occurred_at_ms = ?, salience = MAX(salience, ?), taint_status = ?, tainted_reason = ?,
                   event_date_iso = ?, duration_ms = MAX(duration_ms, ?), outcome_tag = ?, metric_value = COALESCE(?, metric_value), gist_text = ?
               WHERE episode_id = ?`, ep.occurredAtMs, ep.salience, nextTaintStatus, nextTaintedReason, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, existing.episode_id);
                    }
                    touchedEpisodeIds.push(existing.episode_id);
                    continue;
                }
                if (useNemoriFilter &&
                    (nemoriBaselineEpisodes.length > 0 || resolvedExistingMemoryText.trim().length > 0) &&
                    rawEp?.pinned !== true &&
                    rawEp?.forcePersist !== true) {
                    const nemoriVerdict = evaluateNemoriPredictionError({
                        candidateEpisode: ep,
                        existingEpisodes: nemoriBaselineEpisodes,
                        existingMemoryText: resolvedExistingMemoryText,
                        minNoveltyThreshold: Number(minNoveltyThreshold) || 0.28,
                    });
                    if (!nemoriVerdict.shouldPersist) {
                        predictCalibrateSkippedCount += 1;
                        continue;
                    }
                }
                const id = ep.id || makeUid('ep');
                if (useNemoriFilter) {
                    nemoriBaselineEpisodes.unshift({
                        episode_id: id,
                        source_kind: ep.sourceKind,
                        title: ep.title,
                        summary: ep.summary,
                        gist_text: ep.gistText,
                        entity_keys_json: JSON.stringify(ep.entityKeys),
                        taint_status: ep.taintStatus,
                        outcome_tag: ep.outcomeTag,
                        metric_value: ep.metricValue,
                    });
                }
                sql.run(`INSERT INTO kg_episodes (
            episode_id, content_hash, source_kind, source_ref, title, summary,
            entity_keys_json, salience, taint_status, tainted_reason, occurred_at_ms,
            event_date_iso, duration_ms, outcome_tag, metric_value, gist_text,
            authored_by_run_id, authored_by_step_seq, author_role, trust_role, max_trust_role,
            self_authored, provenance_hash, evidence_hash, endorsed_by, endorsed_at, provenance_json,
            vec_b1, vec_i8, vec_scale, vec_kind, vec_dim
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ep.contentHash, ep.sourceKind, ep.sourceRef, ep.title, ep.summary, JSON.stringify(ep.entityKeys), ep.salience, ep.taintStatus, ep.taintedReason, ep.occurredAtMs, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, ep.authoredByRunId, ep.authoredByStepSeq, ep.authorRole, ep.trustRole, ep.maxTrustRole, ep.selfAuthored ? 1 : 0, ep.provenanceHash, ep.evidenceHash, ep.endorsedBy, ep.endorsedAt, JSON.stringify(ep.provenanceRecord || {}), ep.vecB1, ep.vecI8, ep.vecScale, ep.vecKind, ep.vecDim);
                touchedEpisodeIds.push(id);
                episodeUpserts += 1;
                if (ep.taintStatus === 'quarantined')
                    quarantinedAdded += 1;
            }
            if (touchedEpisodeIds.length) {
                const entRows = sql.all('SELECT entity_key, entity_type, label, summary FROM kg_entities');
                const entityMap = new Map(entRows.map((e) => [e.entity_key, { key: e.entity_key, type: e.entity_type, label: e.label, summary: e.summary }]));
                const edgeRows = sql.all('SELECT from_key, to_key, relation FROM kg_edges LIMIT 400');
                const rememEdges = edgeRows.map((ed) => ({ fromKey: ed.from_key, toKey: ed.to_key, relation: ed.relation }));
                const dirtySources = new Set();
                for (const epId of touchedEpisodeIds) {
                    const row = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', epId);
                    if (!row)
                        continue;
                    syncEpisodeRememArtifactsTx(row, { entityMap, edges: rememEdges });
                    if (tigerReady) {
                        const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(row), { reconnect: true });
                        for (const sid of dirtySourceIds)
                            dirtySources.add(sid);
                    }
                }
                if (tigerReady && dirtySources.size) {
                    persistTigerEdgesForSources(Array.from(dirtySources));
                }
                rebuildCausalLinksTx({ nowMs });
            }
            const snapshotSeq = (entityUpserts > 0 || edgeUpserts > 0 || touchedEpisodeIds.length > 0)
                ? bumpSnapshotSeq(nowMs)
                : getSnapshotSeq();
            return {
                entityUpserts,
                edgeUpserts,
                episodeUpserts,
                quarantinedAdded,
                escalationBlockedCount,
                predictCalibrateSkippedCount,
                snapshotSeq,
            };
        });
    };
    const retireGraphFact = ({ entityKey = '', edgeId = '', validToMs = Date.now() } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const vt = Math.max(0, Number(validToMs) || Date.now());
            let retiredEntities = 0;
            let retiredEdges = 0;
            if (entityKey) {
                const cleanKey = String(entityKey).trim();
                const res = sql.run('UPDATE kg_entities SET valid_to_ms = ? WHERE entity_key = ?', vt, cleanKey);
                sql.run('UPDATE kg_entity_versions SET valid_to_ms = ? WHERE entity_key = ? AND valid_to_ms IS NULL AND valid_from_ms <= ?', vt, cleanKey, vt);
                retiredEntities += Number(res?.changes || 0);
            }
            if (edgeId) {
                const cleanId = String(edgeId).trim();
                const res = sql.run('UPDATE kg_edges SET valid_to_ms = ? WHERE edge_id = ?', vt, cleanId);
                sql.run('UPDATE kg_edge_versions SET valid_to_ms = ? WHERE edge_id = ? AND valid_to_ms IS NULL AND valid_from_ms <= ?', vt, cleanId, vt);
                retiredEdges += Number(res?.changes || 0);
            }
            const snapshotSeq = (retiredEntities > 0 || retiredEdges > 0)
                ? bumpSnapshotSeq(vt)
                : getSnapshotSeq();
            return { ok: retiredEntities > 0 || retiredEdges > 0, retiredEntities, retiredEdges, validToMs: vt, snapshotSeq };
        });
    };
    const getEntityHistory = ({ entityKey = '', edgeId = '', limit = 30 } = {}) => {
        ensureSchema();
        const maxRows = Math.max(1, Math.min(200, Number(limit) || 30));
        const entityVersions = entityKey
            ? sql.all('SELECT * FROM kg_entity_versions WHERE entity_key = ? ORDER BY valid_from_ms ASC LIMIT ?', String(entityKey).trim(), maxRows).map((v) => ({
                versionId: v.version_id,
                key: v.entity_key,
                type: v.entity_type,
                label: v.label,
                summary: v.summary,
                sourceKind: v.source_kind,
                salience: Number(v.salience),
                mentionCount: Number(v.mention_count),
                validFromMs: Number(v.valid_from_ms),
                validToMs: v.valid_to_ms === null || v.valid_to_ms === undefined ? null : Number(v.valid_to_ms),
            }))
            : [];
        const edgeVersions = edgeId
            ? sql.all('SELECT * FROM kg_edge_versions WHERE edge_id = ? ORDER BY valid_from_ms ASC LIMIT ?', String(edgeId).trim(), maxRows).map((v) => ({
                versionId: v.version_id,
                edgeId: v.edge_id,
                fromKey: v.from_key,
                toKey: v.to_key,
                relation: v.relation,
                weight: Number(v.weight),
                sourceKind: v.source_kind,
                validFromMs: Number(v.valid_from_ms),
                validToMs: v.valid_to_ms === null || v.valid_to_ms === undefined ? null : Number(v.valid_to_ms),
            }))
            : [];
        return { entityVersions, edgeVersions };
    };
    const updateEpisodeEmbedding = ({ episodeId = '', vec = null, vecKind = 'dense', nowMs = Date.now(), } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        const qv = quantizeEpisodeVec256(vec);
        if (!qv.vecB1 || !qv.vecI8)
            return { ok: false, error: 'Invalid embedding vector' };
        const kind = vecKind === 'local' ? 'local' : 'dense';
        return runKgMutationTx(() => {
            const existing = sql.get('SELECT episode_id FROM kg_episodes WHERE episode_id = ?', id);
            if (!existing)
                return { ok: false, error: 'Episode not found' };
            const ts = Number(nowMs) || Date.now();
            sql.run('UPDATE kg_episodes SET vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = ?, vec_dim = ?, occurred_at_ms = MAX(occurred_at_ms, ?) WHERE episode_id = ?', qv.vecB1, qv.vecI8, qv.vecScale, kind, qv.vecDim, ts, id);
            if (tigerReady) {
                const updatedRow = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
                if (updatedRow) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(updatedRow), { reconnect: true });
                    persistTigerEdgesForSources(dirtySourceIds);
                }
            }
            const snapshotSeq = bumpSnapshotSeq(ts);
            return { ok: true, episodeId: id, vecKind: kind, vecDim: qv.vecDim, snapshotSeq };
        });
    };
    const selectVersionedEntitiesForWindow = (temporalSpec) => {
        if (!temporalSpec?.hasFilter) {
            return sql.all('SELECT * FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT 120').map((r) => ({
                key: r.entity_key,
                type: r.entity_type,
                label: r.label,
                summary: r.summary,
                sourceKind: r.source_kind,
                salience: Number(r.salience),
                mentionCount: Number(r.mention_count),
                lastSeenMs: Number(r.last_seen_ms),
                validFromMs: Number(r.valid_from_ms || r.last_seen_ms || 0),
                validToMs: r.valid_to_ms === null || r.valid_to_ms === undefined ? null : Number(r.valid_to_ms),
            }));
        }
        const qs = temporalSpec.startMs || 0;
        const qe = temporalSpec.endMs;
        const rows = qe !== null && qe > 0
            ? sql.all(`SELECT * FROM kg_entity_versions
           WHERE valid_from_ms <= ?
             AND (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qe, qs, qs)
            : sql.all(`SELECT * FROM kg_entity_versions
           WHERE (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qs, qs);
        const byKey = new Map();
        for (const r of rows) {
            if (!intervalOverlapsWindow(r.valid_from_ms, r.valid_to_ms, qs, qe))
                continue;
            const existing = byKey.get(r.entity_key);
            if (!existing) {
                byKey.set(r.entity_key, {
                    key: r.entity_key,
                    type: r.entity_type,
                    label: r.label,
                    summary: r.summary,
                    sourceKind: r.source_kind,
                    salience: Number(r.salience),
                    mentionCount: Number(r.mention_count),
                    lastSeenMs: Number(r.valid_from_ms),
                    validFromMs: Number(r.valid_from_ms),
                    validToMs: r.valid_to_ms === null || r.valid_to_ms === undefined ? null : Number(r.valid_to_ms),
                    versionCount: 1,
                });
            }
            else {
                existing.versionCount += 1;
            }
        }
        return Array.from(byKey.values());
    };
    const selectVersionedEdgesForWindow = (temporalSpec) => {
        if (!temporalSpec?.hasFilter) {
            return sql.all('SELECT * FROM kg_edges ORDER BY weight DESC, last_seen_ms DESC LIMIT 120').map((e) => ({
                id: e.edge_id,
                fromKey: e.from_key,
                toKey: e.to_key,
                relation: e.relation,
                weight: Number(e.weight),
                sourceKind: e.source_kind,
                lastSeenMs: Number(e.last_seen_ms),
                validFromMs: Number(e.valid_from_ms || e.last_seen_ms || 0),
                validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
            }));
        }
        const qs = temporalSpec.startMs || 0;
        const qe = temporalSpec.endMs;
        const rows = qe !== null && qe > 0
            ? sql.all(`SELECT * FROM kg_edge_versions
           WHERE valid_from_ms <= ?
             AND (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qe, qs, qs)
            : sql.all(`SELECT * FROM kg_edge_versions
           WHERE (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qs, qs);
        const byId = new Map();
        for (const e of rows) {
            if (!intervalOverlapsWindow(e.valid_from_ms, e.valid_to_ms, qs, qe))
                continue;
            if (!byId.has(e.edge_id)) {
                byId.set(e.edge_id, {
                    id: e.edge_id,
                    fromKey: e.from_key,
                    toKey: e.to_key,
                    relation: e.relation,
                    weight: Number(e.weight),
                    sourceKind: e.source_kind,
                    lastSeenMs: Number(e.valid_from_ms),
                    validFromMs: Number(e.valid_from_ms),
                    validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
                });
            }
        }
        return Array.from(byId.values());
    };
    const queryRelevantGraphContext = (opts = {}) => {
        const { query = '', topicScope = '', queryVec = null, sourceKind = 'all', limitEntities = 10, limitEpisodes = 10, includeQuarantined = false, b1PruneThreshold = 0.08, useGraphIndex = 'auto', tigerThreshold = TIGER_GRAPH_ACTIVATE_THRESHOLD, detectTemporalQuery = true, nowMs = Date.now(), } = opts || {};
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const queryText = cleanText(`${query} ${topicScope}`, 400);
            const tokens = queryText
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter((t) => t.length >= 2)
                .slice(0, 14);
            const rawEntities = selectVersionedEntitiesForWindow(temporalSpec);
            const scoredEntities = rawEntities
                .filter((e) => sourceKind === 'all' || e.sourceKind === sourceKind)
                .map((r) => {
                const hay = `${r.label} ${r.summary} ${r.type}`.toLowerCase();
                const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
                const score = Number(r.salience || 0.5) + hits * 0.35 + Math.min(0.25, (Number(r.mentionCount || 1) - 1) * 0.04);
                return {
                    ...r,
                    score,
                };
            })
                .sort((a, b) => b.score - a.score || b.lastSeenMs - a.lastSeenMs)
                .slice(0, limitEntities);
            const localQVec = queryText ? computeLocalEpisodeEmbedding256(queryText) : null;
            const localQB1 = localQVec ? packBinarySignWords(localQVec, { rotate: true, seed: RABITQ_ROT_SEED }) : null;
            const denseQVec = (queryVec && queryVec.length >= 16) ? normalizeUnit256(queryVec) : null;
            const denseQB1 = denseQVec ? packBinarySignWords(denseQVec, { rotate: true, seed: RABITQ_ROT_SEED }) : null;
            const topEntKeys = new Set(scoredEntities.slice(0, 6).map((e) => e.key));
            const totalEpisodesCount = Number(sql.get(includeQuarantined
                ? 'SELECT COUNT(*) AS c FROM kg_episodes'
                : "SELECT COUNT(*) AS c FROM kg_episodes WHERE taint_status = 'approved'")?.c || 0);
            const shouldUseTiger = useGraphIndex === true ||
                (useGraphIndex !== false && totalEpisodesCount > tigerThreshold);
            let scoredEpisodes = [];
            let vectorSearchStats = {};
            if (shouldUseTiger && totalEpisodesCount > 0) {
                const idx = ensureTigerIndex();
                const tigerOut = idx.search({
                    localQVec,
                    localQB1,
                    denseQVec,
                    denseQB1,
                    startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                    endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                    sourceKind,
                    includeQuarantined,
                    b1PruneThreshold,
                    queryTokens: tokens,
                    topEntKeys,
                    limit: limitEpisodes,
                    nowMs,
                });
                scoredEpisodes = tigerOut.results;
                vectorSearchStats = {
                    active: Boolean(localQVec || denseQVec),
                    denseQuery: Boolean(denseQVec),
                    candidates: tigerOut.stats.rangeCandidates,
                    ...tigerOut.stats,
                };
            }
            else {
                const whereClauses = [];
                const sqlParams = [];
                if (!includeQuarantined) {
                    whereClauses.push("taint_status = 'approved'");
                }
                if (sourceKind !== 'all') {
                    whereClauses.push('source_kind = ?');
                    sqlParams.push(sourceKind);
                }
                if (temporalSpec.hasFilter) {
                    if (temporalSpec.startMs > 0) {
                        whereClauses.push('occurred_at_ms >= ?');
                        sqlParams.push(temporalSpec.startMs);
                    }
                    if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                        whereClauses.push('occurred_at_ms <= ?');
                        sqlParams.push(temporalSpec.endMs);
                    }
                }
                const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
                const rawEpisodes = sql.all(`SELECT * FROM kg_episodes ${whereSql} ORDER BY occurred_at_ms DESC LIMIT ?`, ...sqlParams, temporalSpec.hasFilter ? 2000 : 240);
                let tierBRefined = 0;
                let prunedByB1 = 0;
                const refEndMs = (temporalSpec.hasFilter && temporalSpec.endMs) ? temporalSpec.endMs : nowMs;
                scoredEpisodes = rawEpisodes
                    .map((r) => {
                    const provCheck = verifyKgEpisodeRowProvenance(r);
                    if (!provCheck.ok && !includeQuarantined)
                        return null;
                    let entityKeys = [];
                    try {
                        entityKeys = JSON.parse(r.entity_keys_json || '[]');
                    }
                    catch { }
                    const hay = `${r.title} ${r.summary} ${entityKeys.join(' ')}`.toLowerCase();
                    const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
                    const rowKind = r.vec_kind === 'dense' ? 'dense' : 'local';
                    const epDim = Number(r.vec_dim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM;
                    const activeQVec = rowKind === 'dense' ? denseQVec : localQVec;
                    const activeQB1 = rowKind === 'dense' ? denseQB1 : localQB1;
                    let b1Score = 0;
                    let vecScore = 0;
                    if (activeQVec && activeQB1) {
                        const epB1 = r.vec_b1 ? decodeBinarySignWords(r.vec_b1) : null;
                        if (epB1) {
                            b1Score = binarySignCosEstimate(activeQB1, epB1, epDim);
                        }
                        const passTierA = hits > 0 || !epB1 || b1Score >= b1PruneThreshold;
                        if (passTierA && r.vec_i8 && Number(r.vec_scale) > 0) {
                            const epFloat = decodeInt8B64(r.vec_i8, Number(r.vec_scale));
                            vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
                            tierBRefined += 1;
                        }
                        else if (!passTierA) {
                            prunedByB1 += 1;
                        }
                    }
                    const ageDays = Math.max(0, (refEndMs - Number(r.occurred_at_ms || refEndMs)) / 86_400_000);
                    const recencyBoost = 0.08 * Math.exp(-ageDays / 30);
                    const entOverlap = entityKeys.reduce((acc, k) => acc + (topEntKeys.has(k) ? 1 : 0), 0);
                    const score = Number(r.salience || 0.6) +
                        hits * 0.35 +
                        vecScore * 1.15 +
                        Math.min(0.24, entOverlap * 0.12) +
                        recencyBoost;
                    return {
                        id: r.episode_id,
                        sourceKind: r.source_kind,
                        sourceRef: r.source_ref,
                        title: r.title,
                        summary: r.summary,
                        entityKeys,
                        salience: Number(r.salience),
                        taintStatus: !provCheck.ok ? 'quarantined' : r.taint_status,
                        taintedReason: !provCheck.ok
                            ? [r.tainted_reason, provCheck.reason].filter(Boolean).join('; ')
                            : r.tainted_reason,
                        occurredAtMs: Number(r.occurred_at_ms),
                        authoredByRunId: r.authored_by_run_id || '',
                        authoredByStepSeq: Number(r.authored_by_step_seq || 0),
                        authorRole: r.author_role || 'worker',
                        trustRole: r.trust_role || 'standard_memory',
                        maxTrustRole: r.max_trust_role || 'standard_memory',
                        selfAuthored: Number(r.self_authored ?? 1) !== 0,
                        provenanceHash: r.provenance_hash || '',
                        evidenceHash: r.evidence_hash || '',
                        provenanceVerified: Boolean(provCheck.ok),
                        vecKind: rowKind,
                        b1Score: Number(b1Score.toFixed(4)),
                        vecScore: Number(vecScore.toFixed(4)),
                        score,
                    };
                })
                    .filter(Boolean)
                    .sort((a, b) => b.score - a.score || b.occurredAtMs - a.occurredAtMs)
                    .slice(0, limitEpisodes);
                vectorSearchStats = {
                    active: Boolean(localQVec || denseQVec),
                    denseQuery: Boolean(denseQVec),
                    indexMode: 'linear_scan',
                    totalNodes: totalEpisodesCount,
                    candidates: rawEpisodes.length,
                    tierBRefined,
                    prunedByB1,
                };
            }
            const entKeys = new Set(scoredEntities.map((e) => e.key));
            const rawEdges = selectVersionedEdgesForWindow(temporalSpec);
            const relatedEdges = rawEdges
                .filter((e) => (entKeys.has(e.fromKey) || entKeys.has(e.toKey)) && (sourceKind === 'all' || e.sourceKind === sourceKind))
                .sort((a, b) => b.weight - a.weight || b.lastSeenMs - a.lastSeenMs)
                .slice(0, 12);
            const lines = [];
            if (temporalSpec.hasFilter) {
                lines.push(temporalSpec.mode === 'point_in_time'
                    ? `[Temporal Snapshot asOf=${new Date(temporalSpec.asOfMs).toISOString().slice(0, 16)}]`
                    : `[Temporal Window ${temporalSpec.startMs ? new Date(temporalSpec.startMs).toISOString().slice(0, 10) : '*'}..${temporalSpec.endMs ? new Date(temporalSpec.endMs).toISOString().slice(0, 10) : 'now'}]`);
            }
            if (scoredEntities.length) {
                lines.push('Entities: ' +
                    scoredEntities
                        .slice(0, 8)
                        .map((e) => `[${e.type}] ${e.label}${e.summary ? ` (${e.summary.slice(0, 60)})` : ''}`)
                        .join(' · '));
            }
            if (scoredEpisodes.length) {
                for (const ep of scoredEpisodes.slice(0, 8)) {
                    lines.push(`- [${ep.sourceKind}] ${ep.summary}`);
                }
            }
            let temporalComparison = null;
            if (!temporalSpec.hasFilter && detectTemporalQuery !== false && query) {
                const cue = detectTemporalComparisonCue(query, nowMs);
                if (cue.isComparison) {
                    temporalComparison = compareGraphTimeWindows({
                        baselineWindow: cue.baselineWindow,
                        targetWindow: cue.targetWindow,
                        query,
                        topicScope,
                        sourceKind,
                        limit: Math.min(8, limitEntities),
                        nowMs,
                    });
                    if (temporalComparison?.comparisonSummary) {
                        lines.push(temporalComparison.comparisonSummary);
                    }
                }
            }
            let episodicTimeline = null;
            if (detectTemporalQuery !== false && query && totalEpisodesCount > 0) {
                const rememProfile = analyzeRememQuery(query, {
                    topicScope,
                    direction: opts.direction,
                    multiHop: opts.multiHop === true,
                });
                if (rememProfile.shouldActivateMultiHop) {
                    episodicTimeline = queryEpisodicTimelineSync({
                        query,
                        topicScope,
                        entityKey: opts.entityKey || '',
                        queryVec,
                        sourceKind,
                        startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                        endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                        maxHops: opts.maxHops || 4,
                        limitEpisodes: Math.min(12, Math.max(4, Number(limitEpisodes) || 10)),
                        direction: rememProfile.direction,
                        includeQuarantined,
                        nowMs,
                    });
                    if (episodicTimeline?.timeline?.length > 0 && episodicTimeline.contextText) {
                        lines.push(episodicTimeline.contextText);
                    }
                }
            }
            return {
                entities: scoredEntities,
                edges: relatedEdges,
                episodes: scoredEpisodes,
                contextText: lines.join('\n').slice(0, episodicTimeline ? 4200 : 3200),
                temporalSpec,
                snapshotSeq,
                ...(temporalComparison ? { temporalComparison } : {}),
                ...(episodicTimeline ? { episodicTimeline } : {}),
                vectorSearchStats,
            };
        });
    };
    const prepareRememSnapshotInputs = (opts = {}) => {
        const { query = '', topicScope = '', entityKey = '', queryVec = null, sourceKind = 'all', maxHops = 4, limitEpisodes = 12, direction = 'both', includeQuarantined = false, nowMs = Date.now(), } = opts || {};
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const epClauses = [];
            const epParams = [];
            if (!includeQuarantined) {
                epClauses.push("taint_status = 'approved'");
            }
            if (sourceKind !== 'all') {
                epClauses.push('source_kind = ?');
                epParams.push(sourceKind);
            }
            if (temporalSpec.hasFilter) {
                if (temporalSpec.startMs > 0) {
                    epClauses.push('occurred_at_ms >= ?');
                    epParams.push(temporalSpec.startMs);
                }
                if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                    epClauses.push('occurred_at_ms <= ?');
                    epParams.push(temporalSpec.endMs);
                }
            }
            const epWhere = epClauses.length ? `WHERE ${epClauses.join(' AND ')}` : '';
            const rawEpRows = sql.all(`SELECT * FROM kg_episodes ${epWhere} ORDER BY occurred_at_ms DESC LIMIT 500`, ...epParams);
            const denseQVec = (queryVec && queryVec.length >= 16) ? normalizeUnit256(queryVec) : null;
            const localQVec = query ? computeLocalEpisodeEmbedding256(`${query} ${topicScope}`) : null;
            const episodes = rawEpRows.map((r) => {
                const provCheck = verifyKgEpisodeRowProvenance(r);
                let entityKeys = [];
                try {
                    entityKeys = JSON.parse(r.entity_keys_json || '[]');
                }
                catch { }
                let vecScore = 0;
                const rowKind = r.vec_kind === 'dense' ? 'dense' : 'local';
                const activeQVec = rowKind === 'dense' ? denseQVec : localQVec;
                if (activeQVec && r.vec_i8 && Number(r.vec_scale) > 0) {
                    const epFloat = decodeInt8B64(r.vec_i8, Number(r.vec_scale));
                    vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
                }
                return {
                    id: r.episode_id,
                    sourceKind: r.source_kind,
                    sourceRef: r.source_ref || '',
                    title: r.title || '',
                    summary: r.summary || '',
                    entityKeys,
                    salience: Number(r.salience || 0.7),
                    taintStatus: !provCheck.ok ? 'quarantined' : r.taint_status,
                    provenanceVerified: Boolean(provCheck.ok),
                    occurredAtMs: Number(r.occurred_at_ms || 0),
                    eventDateIso: r.event_date_iso || '',
                    durationMs: Number(r.duration_ms || 0),
                    outcomeTag: r.outcome_tag || '',
                    metricValue: r.metric_value === null || r.metric_value === undefined ? null : Number(r.metric_value),
                    gistText: r.gist_text || '',
                    vecScore,
                };
            });
            const entities = sql.all('SELECT entity_key, entity_type, label, summary, salience FROM kg_entities ORDER BY salience DESC LIMIT 250').map((e) => ({
                key: e.entity_key,
                type: e.entity_type,
                label: e.label,
                summary: e.summary || '',
                salience: Number(e.salience || 0.65),
            }));
            const factRows = sql.all(includeQuarantined
                ? 'SELECT * FROM kg_facts ORDER BY occurred_at_ms ASC LIMIT 1200'
                : "SELECT * FROM kg_facts WHERE taint_status = 'approved' ORDER BY occurred_at_ms ASC LIMIT 1200");
            const facts = factRows.map((f) => ({
                id: f.fact_id,
                episodeId: f.episode_id,
                subjectKey: f.subject_key,
                subjectLabel: f.subject_label,
                predicate: f.predicate,
                objectKey: f.object_key,
                objectLabel: f.object_label,
                factText: f.fact_text,
                occurredAtMs: Number(f.occurred_at_ms || 0),
                durationMs: Number(f.duration_ms || 0),
                outcomeTag: f.outcome_tag || 'NEUTRAL',
                metricValue: f.metric_value === null || f.metric_value === undefined ? null : Number(f.metric_value),
                confidence: Number(f.confidence || 0.85),
                taintStatus: f.taint_status || 'approved',
            }));
            const linkRows = sql.all('SELECT * FROM kg_causal_links ORDER BY delta_ms ASC LIMIT 1600');
            const causalLinks = linkRows.map((l) => {
                let sharedEntities = [];
                try {
                    sharedEntities = JSON.parse(l.shared_entities_json || '[]');
                }
                catch { }
                return {
                    linkId: l.link_id,
                    fromEpisodeId: l.from_episode_id,
                    toEpisodeId: l.to_episode_id,
                    relation: l.relation,
                    weight: Number(l.weight || 1.0),
                    deltaMs: Number(l.delta_ms || 0),
                    deltaDays: Number(l.delta_days || 0),
                    sharedEntities,
                    rationale: l.rationale || '',
                };
            });
            return {
                snapshotSeq,
                temporalSpec,
                retrievalOpts: {
                    query,
                    topicScope,
                    entityKey,
                    episodes,
                    entities,
                    facts,
                    causalLinks,
                    startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                    endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                    maxHops,
                    limitEpisodes,
                    direction,
                    includeQuarantined,
                    nowMs,
                },
            };
        });
    };
    const queryEpisodicTimelineSync = (opts = {}) => {
        const { snapshotSeq, temporalSpec, retrievalOpts } = prepareRememSnapshotInputs(opts);
        const out = traverseRememGraphSync(retrievalOpts);
        return { ...out, snapshotSeq, temporalSpec };
    };
    const queryEpisodicTimeline = async (opts = {}) => {
        const { snapshotSeq, temporalSpec, retrievalOpts } = prepareRememSnapshotInputs(opts);
        const out = await runRememAgenticRetriever({
            ...retrievalOpts,
            agenticStepFn: typeof opts?.agenticStepFn === 'function' ? opts.agenticStepFn : null,
        });
        return { ...out, snapshotSeq, temporalSpec };
    };
    const getEpisodeFactsAndLinks = ({ episodeId = '', includeQuarantined = false, limit = 50 } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        return executeSqlReadSnapshot(sql, () => {
            const row = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (!row)
                return { ok: false, error: 'Episode not found' };
            const prov = verifyKgEpisodeRowProvenance(row);
            const isQuarantined = !prov.ok || row.taint_status === 'quarantined';
            if (isQuarantined && !includeQuarantined) {
                return { ok: false, quarantined: true, error: 'Episode is quarantined under SeQureDB/Agent libOS policy' };
            }
            const cap = Math.max(1, Math.min(200, Number(limit) || 50));
            const facts = sql.all('SELECT * FROM kg_facts WHERE episode_id = ? ORDER BY confidence DESC LIMIT ?', id, cap).map((f) => ({
                id: f.fact_id,
                episodeId: f.episode_id,
                subjectKey: f.subject_key,
                subjectLabel: f.subject_label,
                predicate: f.predicate,
                objectKey: f.object_key,
                objectLabel: f.object_label,
                factText: f.fact_text,
                occurredAtMs: Number(f.occurred_at_ms || 0),
                durationMs: Number(f.duration_ms || 0),
                outcomeTag: f.outcome_tag || 'NEUTRAL',
                metricValue: f.metric_value === null || f.metric_value === undefined ? null : Number(f.metric_value),
                confidence: Number(f.confidence || 0.85),
                taintStatus: f.taint_status || 'approved',
            }));
            const outgoingLinks = sql.all('SELECT * FROM kg_causal_links WHERE from_episode_id = ? ORDER BY weight DESC LIMIT ?', id, cap);
            const incomingLinks = sql.all('SELECT * FROM kg_causal_links WHERE to_episode_id = ? ORDER BY weight DESC LIMIT ?', id, cap);
            return {
                ok: true,
                episode: {
                    id: row.episode_id,
                    title: row.title || '',
                    summary: row.summary || '',
                    occurredAtMs: Number(row.occurred_at_ms || 0),
                    eventDateIso: row.event_date_iso || '',
                    durationMs: Number(row.duration_ms || 0),
                    outcomeTag: row.outcome_tag || 'NEUTRAL',
                    metricValue: row.metric_value === null || row.metric_value === undefined ? null : Number(row.metric_value),
                    gistText: row.gist_text || buildTimeAwareEpisodeGist(row).gistText,
                    taintStatus: isQuarantined ? 'quarantined' : 'approved',
                },
                facts,
                outgoingLinks,
                incomingLinks,
            };
        });
    };
    const compareGraphTimeWindows = ({ baselineWindow = {}, targetWindow = {}, query = '', topicScope = '', sourceKind = 'all', entityTypes = null, limit = 10, nowMs = Date.now(), } = {}) => {
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const baseSpec = resolveTemporalQuerySpec(baselineWindow, nowMs);
            const targetSpec = resolveTemporalQuerySpec(targetWindow, nowMs);
            const allowedTypes = Array.isArray(entityTypes) && entityTypes.length
                ? new Set(entityTypes.map((t) => String(t).toLowerCase()))
                : null;
            const collectWindowStats = (spec) => {
                const ctx = queryRelevantGraphContext({
                    ...spec,
                    query,
                    topicScope,
                    sourceKind,
                    limitEntities: 60,
                    limitEpisodes: 80,
                    detectTemporalQuery: false,
                    nowMs,
                });
                const epFilterClauses = ["taint_status = 'approved'"];
                const epParams = [];
                if (sourceKind !== 'all') {
                    epFilterClauses.push('source_kind = ?');
                    epParams.push(sourceKind);
                }
                if (spec.startMs > 0) {
                    epFilterClauses.push('occurred_at_ms >= ?');
                    epParams.push(spec.startMs);
                }
                if (spec.endMs !== null && spec.endMs > 0) {
                    epFilterClauses.push('occurred_at_ms <= ?');
                    epParams.push(spec.endMs);
                }
                const allWindowEps = sql.all(`SELECT episode_id, entity_keys_json, salience, summary, occurred_at_ms FROM kg_episodes WHERE ${epFilterClauses.join(' AND ')}`, ...epParams);
                const map = new Map();
                for (const ent of ctx.entities) {
                    if (allowedTypes && !allowedTypes.has(String(ent.type).toLowerCase()))
                        continue;
                    map.set(ent.key, {
                        key: ent.key,
                        type: ent.type,
                        label: ent.label,
                        summary: ent.summary,
                        salience: Number(ent.salience || 0),
                        versionMentions: Number(ent.mentionCount || 1),
                        episodeCount: 0,
                        scoreSum: 0,
                    });
                }
                for (const ep of allWindowEps) {
                    let eKeys = [];
                    try {
                        eKeys = JSON.parse(ep.entity_keys_json || '[]');
                    }
                    catch { }
                    for (const k of eKeys) {
                        let rec = map.get(k);
                        if (!rec) {
                            const head = sql.get('SELECT entity_key, entity_type, label, summary, salience FROM kg_entities WHERE entity_key = ?', k);
                            if (!head)
                                continue;
                            if (allowedTypes && !allowedTypes.has(String(head.entity_type).toLowerCase()))
                                continue;
                            rec = {
                                key: head.entity_key,
                                type: head.entity_type,
                                label: head.label,
                                summary: head.summary || '',
                                salience: Number(head.salience || 0.6),
                                versionMentions: 0,
                                episodeCount: 0,
                                scoreSum: 0,
                            };
                            map.set(k, rec);
                        }
                        rec.episodeCount += 1;
                        rec.scoreSum += Number(ep.salience || 0.7);
                    }
                }
                return { ctx, statsMap: map, episodeTotal: allWindowEps.length };
            };
            const base = collectWindowStats(baseSpec);
            const target = collectWindowStats(targetSpec);
            const allKeys = new Set([...base.statsMap.keys(), ...target.statsMap.keys()]);
            const spiked = [];
            const resolved = [];
            const persisted = [];
            for (const key of allKeys) {
                const b = base.statsMap.get(key);
                const t = target.statsMap.get(key);
                const baseActivity = b ? (b.episodeCount > 0 ? b.episodeCount : b.versionMentions) : 0;
                const targetActivity = t ? (t.episodeCount > 0 ? t.episodeCount : t.versionMentions) : 0;
                const baseSalience = b ? b.salience : 0;
                const targetSalience = t ? t.salience : 0;
                const deltaActivity = targetActivity - baseActivity;
                const spikeRatio = Number(((targetActivity + 0.5) / (baseActivity + 0.5)).toFixed(2));
                const meta = t || b;
                const entry = {
                    key,
                    type: meta.type,
                    label: meta.label,
                    summary: meta.summary,
                    baselineCount: baseActivity,
                    targetCount: targetActivity,
                    deltaCount: deltaActivity,
                    spikeRatio,
                    baselineSalience: Number(baseSalience.toFixed(3)),
                    targetSalience: Number(targetSalience.toFixed(3)),
                };
                if (targetActivity > baseActivity || (targetActivity === baseActivity && targetSalience > baseSalience + 0.05 && targetActivity > 0)) {
                    spiked.push(entry);
                }
                else if (baseActivity > 0 && targetActivity === 0) {
                    resolved.push(entry);
                }
                else if (targetActivity > 0) {
                    persisted.push(entry);
                }
            }
            spiked.sort((a, b) => b.deltaCount - a.deltaCount || b.spikeRatio - a.spikeRatio || b.targetSalience - a.targetSalience);
            resolved.sort((a, b) => b.baselineCount - a.baselineCount || b.baselineSalience - a.baselineSalience);
            persisted.sort((a, b) => b.targetCount - a.targetCount);
            const summaryLines = [];
            if (spiked.length) {
                summaryLines.push(`Temporal Spike (${baseSpec.label || 'baseline'} -> ${targetSpec.label || 'target'}): ` +
                    spiked.slice(0, 5).map((s) => `[${s.type}] ${s.label} (${s.baselineCount} -> ${s.targetCount})`).join(' · '));
            }
            if (resolved.length) {
                summaryLines.push(`Resolved/Inactive in target: ` +
                    resolved.slice(0, 4).map((r) => `[${r.type}] ${r.label} (${r.baselineCount} -> 0)`).join(' · '));
            }
            return {
                snapshotSeq,
                baseline: {
                    temporalSpec: baseSpec,
                    episodeTotal: base.episodeTotal,
                    topEpisodes: base.ctx.episodes.slice(0, limit),
                    entities: base.ctx.entities.slice(0, limit),
                },
                target: {
                    temporalSpec: targetSpec,
                    episodeTotal: target.episodeTotal,
                    topEpisodes: target.ctx.episodes.slice(0, limit),
                    entities: target.ctx.entities.slice(0, limit),
                },
                spiked: spiked.slice(0, limit),
                resolved: resolved.slice(0, limit),
                persisted: persisted.slice(0, limit),
                comparisonSummary: summaryLines.join('\n'),
            };
        });
    };
    const listGraphSnapshot = (opts = {}) => {
        const { sourceKind = 'all', taintStatus = 'all', query = '', limit = 50, nowMs = Date.now(), } = opts || {};
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const q = cleanText(query, 80).toLowerCase();
            const allEntities = temporalSpec.hasFilter
                ? selectVersionedEntitiesForWindow(temporalSpec).sort((a, b) => b.salience - a.salience || b.lastSeenMs - a.lastSeenMs).slice(0, 200)
                : sql.all('SELECT * FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT 200').map((e) => ({
                    key: e.entity_key,
                    type: e.entity_type,
                    label: e.label,
                    summary: e.summary,
                    sourceKind: e.source_kind,
                    salience: Number(e.salience),
                    mentionCount: Number(e.mention_count),
                    lastSeenMs: Number(e.last_seen_ms),
                    validFromMs: Number(e.valid_from_ms || e.last_seen_ms || 0),
                    validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
                }));
            const allEdges = temporalSpec.hasFilter
                ? selectVersionedEdgesForWindow(temporalSpec).sort((a, b) => b.weight - a.weight || b.lastSeenMs - a.lastSeenMs).slice(0, 200)
                : sql.all('SELECT * FROM kg_edges ORDER BY weight DESC, last_seen_ms DESC LIMIT 200').map((ed) => ({
                    id: ed.edge_id,
                    fromKey: ed.from_key,
                    toKey: ed.to_key,
                    relation: ed.relation,
                    weight: Number(ed.weight),
                    sourceKind: ed.source_kind,
                    lastSeenMs: Number(ed.last_seen_ms),
                    validFromMs: Number(ed.valid_from_ms || ed.last_seen_ms || 0),
                    validToMs: ed.valid_to_ms === null || ed.valid_to_ms === undefined ? null : Number(ed.valid_to_ms),
                }));
            const epClauses = [];
            const epParams = [];
            if (temporalSpec.hasFilter) {
                if (temporalSpec.startMs > 0) {
                    epClauses.push('occurred_at_ms >= ?');
                    epParams.push(temporalSpec.startMs);
                }
                if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                    epClauses.push('occurred_at_ms <= ?');
                    epParams.push(temporalSpec.endMs);
                }
            }
            const epWhere = epClauses.length ? `WHERE ${epClauses.join(' AND ')}` : '';
            const allEpisodes = sql.all(`SELECT * FROM kg_episodes ${epWhere} ORDER BY occurred_at_ms DESC LIMIT 250`, ...epParams);
            const bySource = {};
            let quarantinedCount = 0;
            let vectorizedCount = 0;
            for (const ep of allEpisodes) {
                bySource[ep.source_kind] = (bySource[ep.source_kind] || 0) + 1;
                if (ep.taint_status === 'quarantined')
                    quarantinedCount += 1;
                if (ep.vec_b1 && ep.vec_i8)
                    vectorizedCount += 1;
            }
            const filterText = (str = '') => !q || String(str).toLowerCase().includes(q);
            const entities = allEntities
                .filter((e) => (sourceKind === 'all' || e.sourceKind === sourceKind) && filterText(`${e.label} ${e.summary} ${e.type}`))
                .slice(0, limit);
            const episodes = allEpisodes
                .filter((ep) => {
                if (sourceKind !== 'all' && ep.source_kind !== sourceKind)
                    return false;
                if (taintStatus !== 'all' && ep.taint_status !== taintStatus)
                    return false;
                return filterText(`${ep.title} ${ep.summary} ${ep.source_ref}`);
            })
                .slice(0, limit)
                .map((ep) => {
                let entityKeys = [];
                try {
                    entityKeys = JSON.parse(ep.entity_keys_json || '[]');
                }
                catch { }
                const provCheck = verifyKgEpisodeRowProvenance(ep);
                return {
                    id: ep.episode_id,
                    sourceKind: ep.source_kind,
                    sourceRef: ep.source_ref,
                    title: ep.title,
                    summary: ep.summary,
                    entityKeys,
                    salience: Number(ep.salience),
                    taintStatus: !provCheck.ok ? 'quarantined' : ep.taint_status,
                    taintedReason: !provCheck.ok
                        ? [ep.tainted_reason, provCheck.reason].filter(Boolean).join('; ')
                        : ep.tainted_reason,
                    occurredAtMs: Number(ep.occurred_at_ms),
                    authoredByRunId: ep.authored_by_run_id || '',
                    authoredByStepSeq: Number(ep.authored_by_step_seq || 0),
                    authorRole: ep.author_role || 'worker',
                    trustRole: ep.trust_role || 'standard_memory',
                    maxTrustRole: ep.max_trust_role || 'standard_memory',
                    selfAuthored: Number(ep.self_authored ?? 1) !== 0,
                    provenanceHash: ep.provenance_hash || '',
                    evidenceHash: ep.evidence_hash || '',
                    endorsedBy: ep.endorsed_by || '',
                    endorsedAt: ep.endorsed_at || '',
                    provenanceVerified: Boolean(provCheck.ok),
                    vecKind: ep.vec_kind || 'local',
                };
            });
            const edges = allEdges
                .filter((ed) => sourceKind === 'all' || ed.sourceKind === sourceKind)
                .slice(0, limit);
            const entityVersionCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_entity_versions')?.c || 0);
            const edgeVersionCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_edge_versions')?.c || 0);
            const tigerEdgeCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_tiger_edges')?.c || 0);
            const factCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_facts')?.c || 0);
            const causalLinkCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_causal_links')?.c || 0);
            return {
                snapshotSeq,
                entities,
                edges,
                episodes,
                temporalSpec,
                stats: {
                    entityCount: allEntities.length,
                    edgeCount: allEdges.length,
                    episodeCount: allEpisodes.length,
                    quarantinedCount,
                    vectorizedCount,
                    entityVersionCount,
                    edgeVersionCount,
                    tigerEdgeCount,
                    factCount,
                    causalLinkCount,
                    bySource,
                },
            };
        });
    };
    const iterateGraphSnapshot = (opts = {}) => {
        const { kind = 'episodes', sourceKind = 'all', taintStatus = 'all', query = '', limit = Infinity, reverse = false, nowMs = Date.now(), } = opts || {};
        ensureSchema();
        const snap = listGraphSnapshot({
            ...opts,
            sourceKind,
            taintStatus,
            query,
            limit: Number.isFinite(Number(limit)) ? Math.max(1, Math.min(1000, Number(limit))) : 500,
            nowMs,
        });
        const cleanKind = String(kind || 'episodes').toLowerCase();
        let records = [];
        if (cleanKind === 'entities') {
            records = snap.entities;
        }
        else if (cleanKind === 'edges') {
            records = snap.edges;
        }
        else if (cleanKind === 'all') {
            records = [
                ...snap.entities.map((item) => ({ recordKind: 'entity', ...item })),
                ...snap.edges.map((item) => ({ recordKind: 'edge', ...item })),
                ...snap.episodes.map((item) => ({ recordKind: 'episode', ...item })),
            ];
        }
        else {
            records = snap.episodes;
        }
        const it = createSnapshotIterator(records, { snapshotSeq: snap.snapshotSeq, reverse });
        return {
            ...it,
            kind: cleanKind,
            [Symbol.iterator]() {
                return this;
            },
        };
    };
    const resolveQuarantinedEpisode = ({ episodeId = '', action = 'approve', endorsedBy = '', endorsementId = '', } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        return runKgMutationTx(() => {
            const existing = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (!existing)
                return { ok: false, error: 'Episode not found' };
            if (action === 'discard') {
                sql.run('DELETE FROM kg_episodes WHERE episode_id = ?', id);
                sql.run('DELETE FROM kg_facts WHERE episode_id = ?', id);
                sql.run('DELETE FROM kg_causal_links WHERE from_episode_id = ? OR to_episode_id = ?', id, id);
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id = ? OR target_id = ?', id, id);
                if (tigerReady) {
                    const dirty = tigerIndex.removeNode(id);
                    persistTigerEdgesForSources(dirty);
                }
                rebuildCausalLinksTx();
                const snapshotSeq = bumpSnapshotSeq();
                return { ok: true, action: 'discard', episodeId: id, snapshotSeq };
            }
            const preCheck = verifyKgEpisodeRowProvenance(existing);
            if (preCheck.tampered) {
                return {
                    ok: false,
                    tampered: true,
                    error: preCheck.reason || 'Episode content or provenance hash was tampered; refusing endorsement.',
                };
            }
            let baseRecord = null;
            try {
                baseRecord = existing.provenance_json && existing.provenance_json !== '{}'
                    ? normalizeArtifactProvenanceRecord(JSON.parse(existing.provenance_json))
                    : null;
            }
            catch {
                baseRecord = null;
            }
            if (!baseRecord) {
                baseRecord = bindMemoryProvenanceSync({
                    memoryKind: 'kg_episode',
                    memoryKey: existing.episode_id,
                    summary: existing.summary || '',
                    runId: existing.authored_by_run_id || '',
                    stepSeq: Number(existing.authored_by_step_seq || 0),
                    authorRole: existing.author_role || 'worker',
                    selfAuthored: Number(existing.self_authored ?? 1) !== 0,
                    tainted: existing.taint_status === 'quarantined',
                    stepEvidenceHash: existing.evidence_hash || '',
                });
            }
            const { provenance: endorsedRec } = endorseLibOsArtifact(baseRecord, {
                endorsementId: endorsementId || `kg_endorse_${id}_${Date.now().toString(36)}`,
                endorsedBy: endorsedBy || 'workspace_member',
            });
            if (!endorsedRec) {
                throw new Error(`Failed to endorse provenance for KG episode "${id}".`);
            }
            sql.run(`UPDATE kg_episodes
         SET taint_status = 'approved',
             tainted_reason = '',
             trust_role = ?,
             max_trust_role = ?,
             endorsed_by = ?,
             endorsed_at = ?,
             provenance_hash = ?,
             provenance_json = ?
         WHERE episode_id = ?`, endorsedRec.trustRole, endorsedRec.maxTrustRole, endorsedRec.endorsedBy, endorsedRec.endorsedAt, endorsedRec.provenanceHash, JSON.stringify(endorsedRec), id);
            sql.run("UPDATE kg_facts SET taint_status = 'approved' WHERE episode_id = ?", id);
            const updated = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (updated) {
                syncEpisodeRememArtifactsTx(updated);
                if (tigerReady) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(updated), { reconnect: true });
                    persistTigerEdgesForSources(dirtySourceIds);
                }
            }
            rebuildCausalLinksTx();
            const snapshotSeq = bumpSnapshotSeq();
            return {
                ok: true,
                action: 'approve',
                episodeId: id,
                taintStatus: 'approved',
                summary: existing.summary,
                sourceKind: existing.source_kind,
                trustRole: endorsedRec.trustRole,
                provenanceHash: endorsedRec.provenanceHash,
                endorsed: true,
                endorsedBy: endorsedRec.endorsedBy,
                endorsedAt: endorsedRec.endorsedAt,
                snapshotSeq,
                episode: {
                    id,
                    episodeId: id,
                    taintStatus: 'approved',
                    trustRole: endorsedRec.trustRole,
                    provenanceHash: endorsedRec.provenanceHash,
                    endorsed: true,
                    endorsedBy: endorsedRec.endorsedBy,
                    endorsedAt: endorsedRec.endorsedAt,
                },
            };
        });
    };
    const projectMemorySummary = ({ existingMemory = '', maxChars = 6000 } = {}) => {
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const manualLines = String(existingMemory || '')
                .replace(/\r\n/g, '\n')
                .split('\n')
                .map((l) => l.trimEnd())
                .filter((l) => l.trim().length > 0);
            const seen = new Set(manualLines.map((l) => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
            const approvedEpisodes = sql.all("SELECT * FROM kg_episodes WHERE taint_status = 'approved' ORDER BY salience DESC, occurred_at_ms DESC LIMIT 40");
            const out = [...manualLines];
            for (const ep of approvedEpisodes) {
                if (!verifyKgEpisodeRowProvenance(ep).ok)
                    continue;
                const line = `[${ep.source_kind}] ${ep.summary}`.replace(/\s+/g, ' ').trim();
                const norm = line.toLowerCase();
                if (!line || seen.has(norm))
                    continue;
                seen.add(norm);
                out.push(`- ${line}`);
                if (out.join('\n').length >= maxChars)
                    break;
            }
            while (out.join('\n').length > maxChars && out.length > 1) {
                out.shift();
            }
            return out.join('\n').slice(0, maxChars);
        });
    };
    const pruneOldRecords = ({ maxSnapshots = 600, maxEpisodes = 500, maxEntities = 400 } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            sql.run('DELETE FROM source_state_snapshots WHERE source_key NOT IN (SELECT source_key FROM source_state_snapshots ORDER BY last_seen_ms DESC LIMIT ?)', maxSnapshots);
            sql.run('DELETE FROM kg_episodes WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?)', maxEpisodes);
            sql.run('DELETE FROM kg_entities WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT ?)', maxEntities);
            sql.run('DELETE FROM kg_entity_versions WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities)');
            sql.run('DELETE FROM kg_edge_versions WHERE edge_id NOT IN (SELECT edge_id FROM kg_edges)');
            sql.run('DELETE FROM kg_facts WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
            sql.run('DELETE FROM kg_causal_links WHERE from_episode_id NOT IN (SELECT episode_id FROM kg_episodes) OR to_episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
            sql.run('DELETE FROM kg_tiger_edges WHERE source_id NOT IN (SELECT episode_id FROM kg_episodes) OR target_id NOT IN (SELECT episode_id FROM kg_episodes)');
            if (tigerReady) {
                tigerReady = false;
                tigerIndex.clear();
            }
            const snapshotSeq = bumpSnapshotSeq();
            return { ok: true, snapshotSeq };
        });
    };
    const runSleepMaintenance = ({ nowMs = Date.now(), existingMemory = '', maxActiveEpisodes = 400, maxSnapshots = 600, maxEntities = 400, minUtility = 0.22, halfLifeDays = 21, gracePeriodDays = 7, maxChars = 6000, } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const allRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC');
            const forgetPlan = planProactMemForgetting({
                episodes: allRows,
                nowMs,
                maxActiveEpisodes,
                minUtility,
                halfLifeDays,
                gracePeriodDays,
            });
            const forgetSet = new Set(forgetPlan.forgetIds);
            for (const fid of forgetPlan.forgetIds) {
                sql.run('DELETE FROM kg_episodes WHERE episode_id = ?', fid);
            }
            if (forgetPlan.forgetIds.length > 0) {
                sql.run('DELETE FROM kg_facts WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
                sql.run('DELETE FROM kg_causal_links WHERE from_episode_id NOT IN (SELECT episode_id FROM kg_episodes) OR to_episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id NOT IN (SELECT episode_id FROM kg_episodes) OR target_id NOT IN (SELECT episode_id FROM kg_episodes)');
                if (tigerReady) {
                    tigerReady = false;
                    tigerIndex.clear();
                }
            }
            sql.run('DELETE FROM source_state_snapshots WHERE source_key NOT IN (SELECT source_key FROM source_state_snapshots ORDER BY last_seen_ms DESC LIMIT ?)', Math.max(50, Number(maxSnapshots) || 600));
            sql.run('DELETE FROM kg_entities WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT ?)', Math.max(50, Number(maxEntities) || 400));
            sql.run('DELETE FROM kg_entity_versions WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities)');
            sql.run('DELETE FROM kg_edge_versions WHERE edge_id NOT IN (SELECT edge_id FROM kg_edges)');
            const remainingForLightMem = allRows.filter((ep) => {
                if (forgetSet.has(ep.episode_id))
                    return false;
                if (String(ep.taint_status || '').toLowerCase() === 'quarantined')
                    return true; // passed into consolidateLightMemSleepCycle so excludedQuarantinedCount tracks it accurately, strictly omitted from text
                return verifyKgEpisodeRowProvenance(ep).ok;
            });
            const lightMem = consolidateLightMemSleepCycle({
                episodes: remainingForLightMem,
                existingMemory,
                nowMs,
                maxChars,
            });
            const snapshotSeq = bumpSnapshotSeq(nowMs);
            return {
                ok: true,
                consolidatedMemory: lightMem.summaryText,
                lightMem,
                forgottenCount: forgetPlan.forgetIds.length,
                retainedCount: forgetPlan.keepIds.length,
                forgetIds: forgetPlan.forgetIds,
                snapshotSeq,
            };
        });
    };
    return {
        ensureSchema,
        ensureTigerIndex,
        getSnapshotSeq,
        computeAndRecordSourceDiff,
        upsertGraphUpdates,
        retireGraphFact,
        getEntityHistory,
        updateEpisodeEmbedding,
        indexEpisodicGistsAndFacts,
        getEpisodeFactsAndLinks,
        queryEpisodicTimelineSync,
        queryEpisodicTimeline,
        queryRelevantGraphContext,
        compareGraphTimeWindows,
        listGraphSnapshot,
        iterateGraphSnapshot,
        resolveQuarantinedEpisode,
        projectMemorySummary,
        pruneOldRecords,
        runSleepMaintenance,
    };
}
//# sourceMappingURL=knowledge-graph.js.map