/**
 * Entity & Episodic Knowledge Graph normalization, 256-dim embedding/quantization,
 * and multi-source graph update extractors.
 */
import { assessMemoryPoisoningRisk } from "../security/security-core.js";
import { LIBOS_GENESIS_EVIDENCE_HASH, bindMemoryProvenanceSync, isPrivilegedTrustRole, normalizeArtifactProvenanceRecord, normalizeTrustRole, } from "../security/security-core.js";
import { RABITQ_ROT_SEED, SEARCH_STOPWORDS, SYNONYMS, encodeBinarySignB64, packBinarySignWords, simpleStem, splitLexWords, } from "./search/index.js";
import { normalizeTemporalInterval } from "./tiger-graph.js";
import { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, buildTimeAwareEpisodeGist, } from "./remem-episodic.js";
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
    const src = val;
    const out = {};
    for (const k of Object.keys(src).sort()) {
        out[k] = stableSortValue(src[k]);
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
export function cleanText(raw = '', maxLen = 240) {
    return String(raw ?? '')
        .replace(/\p{Cf}/gu, '')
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
export function normalizeUnit256(vec) {
    if (!vec || !vec.length)
        return null;
    const out = new Float32Array(KG_EPISODE_VEC_DIM);
    const copyLen = Math.min(KG_EPISODE_VEC_DIM, vec.length);
    let maxAbs = 0;
    for (let i = 0; i < copyLen; i += 1) {
        const val = Number(vec[i]);
        const clean = Number.isFinite(val) ? val : 0;
        const abs = Math.abs(clean);
        if (abs > maxAbs)
            maxAbs = abs;
    }
    if (maxAbs <= 1e-12)
        return null;
    let nSq = 0;
    for (let i = 0; i < copyLen; i += 1) {
        const val = Number(vec[i]);
        const clean = Number.isFinite(val) ? val / maxAbs : 0;
        out[i] = clean;
        nSq += clean * clean;
    }
    if (!Number.isFinite(nSq) || nSq <= 1e-12)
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
    const cleaned = cleanText(name, 96).toLowerCase();
    const slug = cleaned
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
    if (!slug && cleaned) {
        const digest = createKgHash(`${cleanType}:${cleaned}`).replace(/^kg-/, '').slice(0, 12);
        return `${cleanType}:u_${digest}`;
    }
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
    const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.65;
    const lastSeenMs = Math.max(0, Number(src.lastSeenMs) || nowMs);
    const validFromRaw = typeof src.validFromMs === 'string' || typeof src.validFromMs === 'number' ? src.validFromMs : undefined;
    const validToRaw = typeof src.validToMs === 'string' || typeof src.validToMs === 'number' || src.validToMs === null ? src.validToMs : undefined;
    const { validFromMs, validToMs } = normalizeTemporalInterval({
        validFromMs: validFromRaw,
        validToMs: validToRaw,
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
    const validFromRaw = typeof src.validFromMs === 'string' || typeof src.validFromMs === 'number' ? src.validFromMs : undefined;
    const validToRaw = typeof src.validToMs === 'string' || typeof src.validToMs === 'number' || src.validToMs === null ? src.validToMs : undefined;
    const { validFromMs, validToMs } = normalizeTemporalInterval({
        validFromMs: validFromRaw,
        validToMs: validToRaw,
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
        ? Array.from(new Set(src.entityKeys.map(k => String(k || '').trim().slice(0, 96)).filter(Boolean))).slice(0, 12)
        : [];
    const salienceRaw = Number(src.salience);
    const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.7;
    const sourceRef = cleanText(src.sourceRef || '', 120);
    const contentHash = String(src.contentHash || createKgHash(`${sourceKind}:${sourceRef}:${summary.toLowerCase()}`)).slice(0, 64);
    const rawId = String(src.id || src.episodeId || `ep-${contentHash.slice(-10)}`);
    const sanitizedId = rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const id = sanitizedId || `ep-${createKgHash(`${rawId}:${contentHash}`).replace(/^kg-/, '').slice(0, 10)}`;
    const isExternalUntrustedSource = sourceKind === 'gmail_alert' || sourceKind === 'webhook_event' || sourceKind === 'browser_session';
    const authorRole = normalizeTrustRole(String(src.authorRole || (isExternalUntrustedSource ? 'external_untrusted' : 'worker')), isExternalUntrustedSource ? 'external_untrusted' : 'worker');
    const selfAuthored = src.selfAuthored === false ? false : true;
    const claimedTrustRole = String(src.claimedTrustRole || src.trustRole || '');
    const initialQuarantined = src.taintStatus === 'quarantined';
    const stepEvidenceHash = String(src.stepEvidenceHash || src.evidenceHash || '').trim();
    const runId = String(src.runId || src.authoredByRunId || '').trim().slice(0, 120);
    const stepSeq = Math.max(0, Number.parseInt(String(src.stepSeq ?? src.authoredByStepSeq ?? 0), 10) || 0);
    const existingProv = src.provenanceRecord && typeof src.provenanceRecord === 'object'
        ? normalizeArtifactProvenanceRecord(src.provenanceRecord)
        : null;
    const boundProv = existingProv
        ? null
        : bindMemoryProvenanceSync({
            memoryKind: 'kg_episode',
            memoryKey: id,
            summary,
            runId,
            stepSeq,
            toolName: String(src.toolName || `kg_ingest:${sourceKind}`),
            authorRole,
            claimedTrustRole,
            selfAuthored,
            tainted: initialQuarantined,
            taintReason: cleanText(src.taintedReason || '', 180),
            parentEvidenceHash: String(src.parentEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH),
            stepEvidenceHash,
            endorsed: Boolean(src.endorsed && src.endorsedBy),
            endorsementId: String(src.endorsementId || '').trim(),
            endorsedBy: String(src.endorsedBy || '').trim(),
            endorsedAt: String(src.endorsedAt || '').trim(),
            createdAt: String(src.createdAt || new Date(occurredAtMs).toISOString()),
        });
    const provenanceRecord = existingProv || boundProv;
    const escalationAttempted = Boolean(boundProv?.escalationAttempted ||
        (selfAuthored && !provenanceRecord.endorsed && claimedTrustRole && isPrivilegedTrustRole(claimedTrustRole)));
    const taintStatus = (initialQuarantined || escalationAttempted) ? 'quarantined' : 'approved';
    const baseReason = cleanText(src.taintedReason || '', 180);
    const escalationReason = escalationAttempted
        ? `Agent libOS anti-escalation: self-authored episode cannot claim privileged role "${normalizeTrustRole(claimedTrustRole, 'self_authored')}" without endorsement.`
        : '';
    const taintedReason = [baseReason, escalationReason].filter(Boolean).join('; ').slice(0, 180);
    const rawDenseVec = (src.vec || src.embedding || null);
    let vecB1 = typeof src.vecB1 === 'string' ? src.vecB1 : '';
    let vecI8 = typeof src.vecI8 === 'string' ? src.vecI8 : '';
    let vecScale = Number(src.vecScale || 0);
    let vecKind = src.vecKind === 'dense' ? 'dense' : 'local';
    let vecDim = Number(src.vecDim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM;
    let vecFallbackReason = '';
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
        if (rawDenseVec && rawDenseVec.length > 0 && rawDenseVec.length < 16) {
            vecFallbackReason = `dense_vector_too_short:${rawDenseVec.length}`;
        }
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
        ...(vecFallbackReason ? { vecFallbackReason } : {}),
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
    let hostLabel;
    try {
        const u = new URL(urlStr);
        hostLabel = `${u.hostname}${u.pathname && u.pathname !== '/' ? u.pathname.slice(0, 48) : ''}`;
    }
    catch {
        hostLabel = urlStr.slice(0, 96);
    }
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
//# sourceMappingURL=kg-extractors.js.map