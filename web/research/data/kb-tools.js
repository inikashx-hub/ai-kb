// Runtime-agnostic 4-tool KB execution engine (Browser, Node Express, Cloudflare Worker).
// Zero DOM or Node builtin dependencies.
import { buildDualHypergraphIndex, getBaseDocumentKey, getCandidateChapterKey, lookupUnitMisconceptions, matchesSearchPredicates, mergeCoherentUnitTexts, normalizeCommaNumsJs, normalizeConfidenceLevel, normalizeErrorCategory, normalizeSearchPredicates, reorderForContextWindow, runHybridSearchPipeline, sliceAnchorBlock, } from './search/index.js';
import { DEFAULT_QBAT_CONFIG, normalizeQbatConfig } from './qbat.js';
import { mergeToolSources } from '../studio/project-helpers.js';
import { evaluateKbItemPolicy, normalizeKbPolicyContext, sanitizeKbExcerptForContext, } from '../security/security-core.js';
function resolveToolQbatConfig(args = {}, ctx = {}, adapters = {}) {
    if (args?.qbatEnabled === false ||
        ctx?.qbatEnabled === false ||
        args?.qbatConfig === false ||
        ctx?.qbatConfig === false ||
        adapters?.qbatConfig === false) {
        return null;
    }
    const raw = args?.qbatConfig ?? ctx?.qbatConfig ?? adapters?.qbatConfig ?? DEFAULT_QBAT_CONFIG;
    const norm = normalizeQbatConfig(raw);
    return norm.enabled ? norm : null;
}
function resolveToolQbatInfo(args = {}, ctx = {}, adapters = {}) {
    const candidate = args?.qbatInfo || args?.qbat || ctx?.qbatInfo || ctx?.qbat || adapters?.qbatInfo || null;
    if (!candidate || typeof candidate !== 'object')
        return null;
    if (candidate.active === false)
        return null;
    return candidate.contextBudget ? candidate : null;
}
export function extractRelPathFromUrl(rawUrl = '', b2BaseUrl = '') {
    const s = String(rawUrl || '')
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/\p{Cf}/gu, '')
        .trim();
    if (!s)
        return '';
    if (s.startsWith('//'))
        return '';
    const hasTraversal = (p) => {
        const check = (candidate) => candidate.replace(/\\/g, '/').split('/').some((seg) => seg === '..');
        if (check(p))
            return true;
        try {
            const decoded = decodeURIComponent(p);
            if (check(decoded))
                return true;
        }
        catch {
            return true;
        }
        return false;
    };
    if (!/^https?:\/\//i.test(s)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(s))
            return '';
        const rel = s.replace(/^\/+/, '');
        if (hasTraversal(rel))
            return '';
        return rel;
    }
    const bundleIdx = s.indexOf('/_ai_bundles/');
    if (bundleIdx !== -1) {
        const rel = s.slice(bundleIdx + 1);
        return hasTraversal(rel) ? '' : rel;
    }
    const b2 = String(b2BaseUrl || '').trim().replace(/\/+$/, '');
    if (b2 && s.startsWith(`${b2}/`)) {
        const rel = s.slice(b2.length + 1);
        return hasTraversal(rel) ? '' : rel;
    }
    return '';
}
function resolveToolPolicyContext(args = {}, ctx = {}, adapters = {}) {
    if (args?.policy === false || ctx?.policy === false || adapters?.policy === false) {
        return normalizeKbPolicyContext(false);
    }
    const merged = {
        ...(adapters?.policy && typeof adapters.policy === 'object' ? adapters.policy : {}),
        ...(ctx?.policy && typeof ctx.policy === 'object' ? ctx.policy : {}),
        ...(args?.policy && typeof args.policy === 'object' ? args.policy : {}),
    };
    if (!merged.tenantId && !merged.workspaceId) {
        const tid = ctx?.tenantId || ctx?.workspaceId || adapters?.tenantId || adapters?.workspaceId || '';
        if (tid)
            merged.tenantId = String(tid).trim();
    }
    if (args?.clearance && !merged.clearance && !merged.maxSensitivity) {
        merged.clearance = String(args.clearance).trim();
    }
    return normalizeKbPolicyContext(merged);
}
const REGEX_REDOS_HAZARD_RE = /\((?:[^()\\]|\\.)*(?:[+*?{]|\|)[^()]*\)\s*[+*?{]|\\[1-9]|\(\?[<=!]/;
const REGEX_LARGE_QUANTIFIER_RE = /\{(\d+)(?:,(\d*))?\}/g;
function hasLargeRegexQuantifier(src, maxBound = 100) {
    REGEX_LARGE_QUANTIFIER_RE.lastIndex = 0;
    let m;
    while ((m = REGEX_LARGE_QUANTIFIER_RE.exec(src)) !== null) {
        const low = Number(m[1]);
        const high = m[2] === undefined ? low : (m[2] === '' ? Infinity : Number(m[2]));
        if (low > maxBound || (Number.isFinite(high) && high > maxBound)) {
            return true;
        }
    }
    return false;
}
function escapeRegExpLiteral(str = '') {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function buildFlexibleLiteralRegexSource(pattern = '') {
    const tokens = String(pattern || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length)
        return '';
    return tokens
        .map((tok) => {
        const qMatch = tok.match(/^q#?(\d+)$/i);
        if (qMatch) {
            return `(?:q#?\\s*)?\\b${qMatch[1]}(?=[.):,\\s]|$)`;
        }
        const numNormalized = normalizeCommaNumsJs(tok);
        if (/^(?:rs\.?|inr|\$)?\d[\d.,]*%?$/i.test(numNormalized)) {
            const cleanNum = numNormalized.replace(/^rs\.?\s*/i, '');
            const hasRs = /^rs\.?/i.test(numNormalized);
            const digits = cleanNum.replace(/[^\d.]/g, '');
            if (digits && !digits.includes('.')) {
                const commaAware = digits.split('').join(',?');
                const suffix = cleanNum.endsWith('%') ? '(?:\\s*%|\\s+percent\\b)' : '';
                return hasRs ? `(?:rs\\.?\\s*)?${commaAware}${suffix}` : `${commaAware}${suffix}`;
            }
            return escapeRegExpLiteral(tok).replace(/\\ /g, '\\s+');
        }
        return escapeRegExpLiteral(tok);
    })
        .join('[\\s\\-:/.]*');
}
export function buildSymbolicProbeMatcher(rawPattern = '', { mode = 'auto', caseSensitive = false } = {}) {
    const input = String(rawPattern || '').trim();
    if (!input) {
        return {
            valid: false,
            pattern: '',
            mode: 'empty',
            regexFallbackReason: '',
            tokens: [],
            scoreText: () => ({ matched: false, exactPhrase: false, score: 0, matchedTokens: 0, preview: '' }),
        };
    }
    let effectiveMode = String(mode || 'auto').trim().toLowerCase();
    let regexSrc = input;
    let regexFlags = caseSensitive ? '' : 'i';
    let regexFallbackReason = '';
    const slashRegex = input.match(/^\/(.+)\/([gimsuvy]{0,4})$/);
    if (effectiveMode === 'auto' && slashRegex) {
        effectiveMode = 'regex';
        regexSrc = slashRegex[1];
        const cleanFlags = slashRegex[2].replace(/[gy]/g, '');
        regexFlags = caseSensitive ? cleanFlags.replace(/i/g, '') : (cleanFlags.includes('i') ? cleanFlags : `${cleanFlags}i`);
    }
    if (effectiveMode === 'regex') {
        if (regexSrc.length > 160) {
            regexFallbackReason = 'Pattern exceeded 160-char regex limit; fell back to literal match';
            effectiveMode = 'literal';
        }
        else if (REGEX_REDOS_HAZARD_RE.test(regexSrc) || hasLargeRegexQuantifier(regexSrc)) {
            regexFallbackReason = 'Rejected nested-quantifier/lookaround/large-quantifier regex for ReDoS safety; fell back to literal match';
            effectiveMode = 'literal';
        }
        else {
            try {
                const compiled = new RegExp(regexSrc, regexFlags);
                return {
                    valid: true,
                    pattern: input,
                    mode: 'regex',
                    regexFallbackReason: '',
                    tokens: [],
                    scoreText: (txt = '') => {
                        const raw = String(txt || '');
                        if (!raw)
                            return { matched: false, exactPhrase: false, score: 0, matchedTokens: 0, preview: '' };
                        const s = raw.length > 20_000 ? raw.slice(0, 20_000) : raw;
                        compiled.lastIndex = 0;
                        const m = compiled.exec(s);
                        if (!m)
                            return { matched: false, exactPhrase: false, score: 0, matchedTokens: 0, preview: '' };
                        return {
                            matched: true,
                            exactPhrase: true,
                            score: 12,
                            matchedTokens: 1,
                            offset: m.index,
                            preview: m[0].slice(0, 120),
                        };
                    },
                };
            }
            catch {
                regexFallbackReason = 'Invalid regex syntax; fell back to literal match';
                effectiveMode = 'literal';
            }
        }
    }
    const normalizedInput = normalizeCommaNumsJs(input);
    const literalNeedle = caseSensitive ? input : input.toLowerCase();
    const normNeedle = caseSensitive ? normalizedInput : normalizedInput.toLowerCase();
    let flexRegex = null;
    if (effectiveMode === 'auto' || effectiveMode === 'numeric') {
        try {
            const src = buildFlexibleLiteralRegexSource(input);
            if (src && src.length <= 320) {
                flexRegex = new RegExp(src, caseSensitive ? '' : 'i');
            }
        }
        catch {
            flexRegex = null;
        }
    }
    const anchorTokens = effectiveMode === 'literal'
        ? []
        : Array.from(new Set(normalizedInput
            .split(/[^a-zA-Z0-9.%]+/)
            .map((t) => (caseSensitive ? t.trim() : t.trim().toLowerCase()))
            .filter((t) => t.length >= 2 || /\d/.test(t)))).slice(0, 10);
    return {
        valid: true,
        pattern: input,
        mode: effectiveMode === 'literal' ? 'literal' : (effectiveMode === 'numeric' ? 'numeric' : 'auto'),
        regexFallbackReason,
        tokens: anchorTokens,
        scoreText: (txt = '') => {
            const raw = String(txt || '');
            if (!raw)
                return { matched: false, exactPhrase: false, score: 0, matchedTokens: 0, preview: '' };
            const hay = caseSensitive ? raw : raw.toLowerCase();
            const idx = hay.indexOf(literalNeedle);
            if (idx !== -1) {
                return {
                    matched: true,
                    exactPhrase: true,
                    score: 14,
                    matchedTokens: Math.max(1, anchorTokens.length),
                    offset: idx,
                    preview: raw.slice(idx, idx + literalNeedle.length),
                };
            }
            const hayNorm = caseSensitive ? normalizeCommaNumsJs(raw) : normalizeCommaNumsJs(raw).toLowerCase();
            const idxNorm = hayNorm.indexOf(normNeedle);
            if (idxNorm !== -1) {
                return {
                    matched: true,
                    exactPhrase: true,
                    score: 12,
                    matchedTokens: Math.max(1, anchorTokens.length),
                    offset: idxNorm,
                    preview: input,
                };
            }
            if (flexRegex) {
                const fm = flexRegex.exec(raw);
                if (fm) {
                    return {
                        matched: true,
                        exactPhrase: true,
                        score: 11,
                        matchedTokens: Math.max(1, anchorTokens.length),
                        offset: fm.index,
                        preview: fm[0].slice(0, 120),
                    };
                }
            }
            if (anchorTokens.length >= 2) {
                let hits = 0;
                let firstIdx = -1;
                for (const tok of anchorTokens) {
                    const ti = hayNorm.indexOf(tok);
                    if (ti !== -1) {
                        hits += 1;
                        if (firstIdx === -1 || ti < firstIdx)
                            firstIdx = ti;
                    }
                }
                const minNeeded = anchorTokens.length <= 2 ? anchorTokens.length : Math.ceil(anchorTokens.length * 0.75);
                if (hits >= minNeeded) {
                    return {
                        matched: true,
                        exactPhrase: false,
                        score: 4 + (hits / anchorTokens.length) * 5,
                        matchedTokens: hits,
                        offset: Math.max(0, firstIdx),
                        preview: anchorTokens.filter((t) => hayNorm.includes(t)).join(' '),
                    };
                }
            }
            return { matched: false, exactPhrase: false, score: 0, matchedTokens: 0, preview: '' };
        },
    };
}
export function probeMarkdownCorpusMatches(markdown = '', matcher, { maxHits = 4, contextLines = 1, maxSnippetChars = 420 } = {}) {
    if (!markdown || !matcher?.valid)
        return [];
    const lines = String(markdown).slice(0, 450_000).replace(/\r\n/g, '\n').split('\n');
    const limitLines = Math.min(lines.length, 4500);
    const rawHits = [];
    for (let i = 0; i < limitLines; i++) {
        const ln = lines[i];
        if (!ln || ln.length < 2)
            continue;
        const res = matcher.scoreText(ln);
        if (!res.matched)
            continue;
        rawHits.push({ lineIdx: i, lineNumber: i + 1, ...res });
    }
    if (!rawHits.length)
        return [];
    rawHits.sort((a, b) => Number(b.exactPhrase) - Number(a.exactPhrase) || b.score - a.score || a.lineNumber - b.lineNumber);
    const picked = [];
    const usedRanges = [];
    for (const h of rawHits) {
        if (picked.length >= maxHits)
            break;
        if (usedRanges.some(([s, e]) => h.lineIdx >= s && h.lineIdx <= e))
            continue;
        const start = Math.max(0, h.lineIdx - contextLines);
        const end = Math.min(lines.length - 1, h.lineIdx + contextLines);
        usedRanges.push([start, end]);
        const snippet = lines
            .slice(start, end + 1)
            .join('\n')
            .trim()
            .slice(0, maxSnippetChars);
        picked.push({
            lineNumber: h.lineNumber,
            exactPhrase: h.exactPhrase,
            score: Number(h.score.toFixed(2)),
            matchedText: h.preview || lines[h.lineIdx].trim().slice(0, 120),
            snippet,
        });
    }
    return picked;
}
export function getKbToolLayerHint(name = '') {
    if (name === 'search_kb_hybrid')
        return 'Stage-1/2/3 Hybrid';
    if (name === 'grep_kb_corpus')
        return 'Direct Corpus Grep';
    if (name === 'read_topic_mastery')
        return 'L1 Precache';
    if (name === 'read_pack_section')
        return 'CDU + Pack';
    if (name === 'get_weak_radar_and_clusters')
        return 'Semantic + Radar';
    if (name === 'query_episodic_timeline')
        return 'REMem · Episodic Timeline';
    return 'KB Tool';
}
function getPackCategoryLabel(kind = '') {
    if (kind === 'topic_rollup')
        return 'L1 Mastery';
    if (kind === 'distilled')
        return 'L2 Digest';
    if (kind === 'semantic')
        return 'Semantic Cluster';
    if (kind === 'core')
        return 'Core Tracker';
    return 'L3 Study Part';
}
function matchShardItemByRef(shard, urlOrDocId, b2BaseUrl = '') {
    if (!shard || !Array.isArray(shard.items) || !urlOrDocId)
        return null;
    const cleanRef = urlOrDocId.replace(/^\/+/, '');
    const cleanFile = cleanRef.split('/').pop() || '';
    return (shard.items.find((it) => {
        if (!it)
            return false;
        if (it.url === urlOrDocId || it.doc_id === urlOrDocId)
            return true;
        const rel = extractRelPathFromUrl(it.url || '', b2BaseUrl);
        if (rel && rel === cleanRef)
            return true;
        if (cleanFile && rel && (rel.endsWith(`/${cleanFile}`) || rel === cleanFile))
            return true;
        return false;
    }) || null);
}
export function findAdjacentShardParts(shardItems = [], targetItem = null, maxAdjacent = 1) {
    if (!targetItem)
        return [];
    const items = Array.isArray(shardItems) ? shardItems : [];
    const totalParts = Number(targetItem.total_parts || 1);
    const baseKey = getBaseDocumentKey(targetItem);
    if (!baseKey || totalParts <= 1 || maxAdjacent <= 0) {
        return [targetItem];
    }
    const targetPartIdx = Number(targetItem.part_idx || 1);
    const targetChap = getCandidateChapterKey(targetItem);
    const siblings = items.filter((it) => {
        if (!it || it === targetItem)
            return false;
        if (getBaseDocumentKey(it) !== baseKey)
            return false;
        if (targetChap) {
            const otherChap = getCandidateChapterKey(it);
            if (otherChap && otherChap !== targetChap)
                return false;
        }
        return true;
    });
    const picked = [targetItem];
    const preferredOffsets = [1, -1, 2, -2];
    for (const offset of preferredOffsets) {
        if (picked.length >= maxAdjacent + 1)
            break;
        const desiredIdx = targetPartIdx + offset;
        if (desiredIdx < 1 || desiredIdx > totalParts)
            continue;
        const match = siblings.find((it) => Number(it.part_idx || 0) === desiredIdx && it.url);
        if (match && !picked.some((p) => p.url && p.url === match.url)) {
            picked.push(match);
        }
    }
    picked.sort((a, b) => Number(a.part_idx || 1) - Number(b.part_idx || 1));
    return picked;
}
function normalizeRadarConfidence(raw) {
    const low = String(raw || '').trim().toLowerCase();
    if (low.startsWith('hi'))
        return 'High';
    if (low.startsWith('med') || low.startsWith('mid'))
        return 'Med';
    if (low.startsWith('lo'))
        return 'Low';
    return '';
}
function radarConfRank(conf) {
    if (conf === 'High')
        return 3;
    if (conf === 'Med')
        return 2;
    if (conf === 'Low')
        return 1;
    return 0;
}
function normalizeRadarDate(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return new Date(raw).toISOString().slice(0, 10);
    }
    const s = String(raw || '').trim();
    if (!s)
        return '';
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? s : '';
}
export function canonicalizeRadarTopicKey(rawKey) {
    const norm = String(rawKey || '').trim().replace(/\s+/g, ' ');
    if (!norm)
        return '';
    const arrowParts = norm.split(/\s*(?:->|→)\s*/);
    if (arrowParts.length >= 2) {
        const subj = arrowParts[0].trim().toLowerCase();
        const topic = arrowParts.slice(1).join(' ').trim().toLowerCase();
        return `${subj}::${topic}`;
    }
    const colonIdx = norm.indexOf(':');
    if (colonIdx !== -1) {
        const subj = norm.slice(0, colonIdx).trim().toLowerCase();
        const topic = norm.slice(colonIdx + 1).trim().toLowerCase();
        if (subj && topic)
            return `${subj}::${topic}`;
    }
    return norm.toLowerCase();
}
export function extractWeakRadarFromHotCore(hotCoreMd = '', vaultTracks = [], subjectFilter = '') {
    const subjNeedle = String(subjectFilter || '').trim().toLowerCase();
    const lines = String(hotCoreMd || '').replace(/\r\n/g, '\n').split('\n');
    const topicCounts = new Map();
    const mistakes = [];
    const mistakeBySig = new Map();
    const bumpTopic = (label, nextCount, isAbsolute = false) => {
        const cleanLabel = String(label || '').trim();
        const canonKey = canonicalizeRadarTopicKey(cleanLabel);
        if (!canonKey)
            return;
        const prev = topicCounts.get(canonKey);
        if (!prev) {
            topicCounts.set(canonKey, { label: cleanLabel, count: nextCount });
        }
        else {
            prev.count = isAbsolute ? Math.max(prev.count, nextCount) : prev.count + nextCount;
        }
    };
    const ingestTrackText = (rawText, meta) => {
        const m = String(rawText || '').match(/\[TRACK\s*\|([^\]]+)\]/i);
        if (!m)
            return;
        const fields = {};
        for (const seg of m[1].split('|')) {
            const idx = seg.indexOf(':');
            if (idx === -1)
                continue;
            const k = seg.slice(0, idx).trim().toLowerCase();
            const v = seg.slice(idx + 1).trim();
            if (k && v)
                fields[k] = v;
        }
        const subject = fields.subject || 'Study';
        const topic = fields.topic || 'General';
        const error = fields.error || 'Gap';
        const action = fields.action || '';
        const conf = normalizeRadarConfidence(fields.conf || fields.confidence || meta?.conf || meta?.confidence || '');
        const date = normalizeRadarDate(fields.date || meta?.date || meta?.createdAt || meta?.timestamp || '');
        const hay = `${subject} ${topic} ${error} ${action}`.toLowerCase();
        if (subjNeedle && !hay.includes(subjNeedle))
            return;
        const sig = `${subject}::${topic}::${error}`.toLowerCase();
        const existing = mistakeBySig.get(sig);
        if (!existing) {
            const entry = { subject, topic, error, action };
            if (conf)
                entry.conf = conf;
            if (date)
                entry.date = date;
            mistakeBySig.set(sig, entry);
            mistakes.push(entry);
        }
        else {
            if (radarConfRank(conf) > radarConfRank(existing.conf || '')) {
                existing.conf = conf;
            }
            if (date) {
                const prevTs = existing.date ? Date.parse(String(existing.date)) : NaN;
                const nextTs = Date.parse(date);
                if (!Number.isFinite(prevTs) || (Number.isFinite(nextTs) && nextTs > prevTs)) {
                    existing.date = date;
                }
            }
            if (!existing.action && action)
                existing.action = action;
        }
        bumpTopic(`${subject}: ${topic}`, 1, false);
    };
    for (const vt of Array.isArray(vaultTracks) ? vaultTracks : []) {
        if (typeof vt === 'string') {
            ingestTrackText(vt);
        }
        else {
            ingestTrackText(vt?.tag || '', vt);
        }
    }
    for (const ln of lines) {
        if (/\[TRACK\s*\|/i.test(ln)) {
            ingestTrackText(ln);
            continue;
        }
        const bulletMatch = ln.match(/^[-*]\s+\*\*([^*]+)\*\*\s*(?:\((\d+)\))?\s*:?\s*(.*)$/);
        if (bulletMatch) {
            const label = bulletMatch[1].trim();
            const count = Number(bulletMatch[2] || 1);
            if (!subjNeedle || `${label} ${bulletMatch[3]}`.toLowerCase().includes(subjNeedle)) {
                bumpTopic(label, count, true);
            }
        }
    }
    const topTopics = [...topicCounts.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 8)
        .map(({ label, count }) => [label, count]);
    return {
        topTopics,
        mistakes: mistakes.slice(0, 10),
    };
}
export async function executeKbToolCore(name, args = {}, ctx = {}, adapters = {}) {
    const t0 = Date.now();
    const signal = ctx?.abortSignal || ctx?.signal || null;
    const existingSources = Array.isArray(ctx.citedSources) ? ctx.citedSources : [];
    const b2BaseUrl = String(adapters.b2BaseUrl || '');
    const extractRel = typeof adapters.extractRelPath === 'function'
        ? adapters.extractRelPath
        : (u) => extractRelPathFromUrl(u, b2BaseUrl);
    if (typeof adapters.ensureReady === 'function') {
        await adapters.ensureReady(signal);
    }
    if (name === 'search_kb_hybrid') {
        const query = String(args?.query || '').trim();
        const topicKeyFilter = String(args?.topicKey || ctx?.topicScope || '').trim();
        const intent = String(args?.intent || ctx?.defaultIntent || 'tutor').trim() || 'tutor';
        const subject = String(args?.subject || 'all-study').trim() || 'all-study';
        const subjectFilter = args?.subjectFilter ?? (args?.subject ? args.subject : null);
        const rawSubjectInput = Array.isArray(subjectFilter)
            ? subjectFilter
            : typeof subjectFilter === 'string'
                ? subjectFilter.split(/[|,;]+/)
                : [];
        const canonicalSubjects = Array.from(new Set(rawSubjectInput
            .map((s) => String(s || '').trim().toLowerCase())
            .filter((s) => s && s !== 'all' && s !== 'all-study')));
        const outcomeFilter = String(args?.outcomeFilter || '').trim();
        const dateFrom = String(args?.dateFrom || args?.afterDate || '').trim();
        const dateTo = String(args?.dateTo || args?.beforeDate || '').trim();
        const recencyDaysRaw = Number(args?.recencyDays ?? args?.maxAgeDays ?? 0);
        const recencyDays = Number.isFinite(recencyDaysRaw) && recencyDaysRaw > 0 ? recencyDaysRaw : 0;
        const recencyBoost = args?.recencyBoost;
        const recencyHalfLifeDays = args?.recencyHalfLifeDays;
        const referenceDate = args?.referenceDate;
        const exam = args?.exam ?? args?.examFilter ?? adapters.activeExam ?? '';
        const exams = args?.exams;
        const stage = args?.stage ?? args?.stageFilter;
        const stages = args?.stages;
        const stageMask = args?.stageMask ?? args?.stage_mask;
        const syllabusNode = args?.syllabusNode ?? args?.syllabus_node;
        const syllabusNodes = args?.syllabusNodes ?? args?.syllabus_nodes;
        const syllabusMask = args?.syllabusMask ?? args?.syllabus_mask;
        const curriculumStrict = Boolean(args?.curriculumStrict ?? args?.strictCurriculumGate ?? false);
        const seedEntities = Array.isArray(args?.seedEntities) ? args.seedEntities : [];
        const promptPrfEntities = Array.isArray(args?.promptPrfEntities) ? args.promptPrfEntities : [];
        const enablePpr = args?.enablePpr !== false;
        const pprAlpha = typeof args?.pprAlpha === 'number' && Number.isFinite(args.pprAlpha) ? args.pprAlpha : undefined;
        const policy = resolveToolPolicyContext(args, ctx, adapters);
        const hasExplicitTopK = Number.isFinite(Number(args?.topK)) && Number(args.topK) > 0;
        const requestedTopK = hasExplicitTopK ? Math.max(1, Math.min(8, Number(args.topK))) : 5;
        const qbatConfig = resolveToolQbatConfig(args, ctx, adapters);
        const qbatRole = String(args?.qbatRole || ctx?.qbatRole || (intent === 'side' ? 'side' : intent) || 'tutor')
            .trim()
            .toLowerCase();
        const out = await runHybridSearchPipeline({
            query,
            activeExam: adapters.activeExam ?? '',
            exam,
            exams,
            activeSearchSubj: subject,
            activeSearchTopicKey: topicKeyFilter,
            includeMisc: false,
            intent,
            outcomeFilter,
            subjectFilter,
            stage,
            stages,
            stageMask,
            syllabusNode,
            syllabusNodes,
            syllabusMask,
            curriculumStrict,
            dateFrom,
            dateTo,
            recencyDays,
            recencyBoost,
            recencyHalfLifeDays,
            referenceDate,
            policy,
            minTopics: 5,
            maxTopics: 12,
            maxHopTopics: 3,
            maxHopGeneral: 2,
            topKCutoff: Math.max(16, requestedTopK * 3),
            maxRefinements: 220,
            cduTopN: hasExplicitTopK ? requestedTopK : 6,
            maxCdus: hasExplicitTopK ? requestedTopK : 6,
            maxGroupParts: 3,
            maxConflicts: 4,
            keepEmptyTokenCandidates: true,
            filterEnabled: ctx?.filterEnabled !== false && Boolean(query),
            enableResidualHop: args?.enableResidualHop !== false,
            residualTopK: hasExplicitTopK ? requestedTopK : undefined,
            qbatConfig,
            qbatRole,
            seedEntities,
            promptPrfEntities,
            enablePpr,
            pprAlpha,
            earlyTermination: args?.earlyTermination,
            ...(args?.sufficiencyThreshold !== undefined ? { sufficiencyThreshold: args.sufficiencyThreshold } : {}),
            signal,
        }, adapters.pipelineAdapters);
        if (ctx && typeof ctx === 'object' && out.qbat) {
            ctx.qbatInfo = out.qbat;
            ctx.qbat = out.qbat;
            if (typeof ctx.qbatUsedChars !== 'number')
                ctx.qbatUsedChars = 0;
        }
        const qbatBudget = out.qbat?.active ? out.qbat?.contextBudget : null;
        let effectiveTopK = requestedTopK;
        if (qbatBudget?.maxRetrievedPacks) {
            const budgetPacks = Math.max(1, Math.min(8, Number(qbatBudget.maxRetrievedPacks) || 5));
            if (!hasExplicitTopK) {
                effectiveTopK = budgetPacks;
            }
            else if (out.qbat?.tierLabel === 'qbat_lean' || out.qbat?.tierLabel === 'side_compact') {
                effectiveTopK = Math.min(requestedTopK, budgetPacks);
            }
        }
        let pooledTop = out.candidates;
        if (qbatBudget && !hasExplicitTopK && pooledTop.length > 1) {
            const minRel = Math.max(0, Math.min(0.6, Number(qbatBudget.minRelativeScore || 0)));
            const getSc = (c) => Number(c?.rrf || c?.score || c?.bm || c?.chamfer || 0);
            const topSc = getSc(pooledTop[0]);
            if (minRel > 0 && topSc > 0) {
                const filtered = [];
                for (let i = 0; i < pooledTop.length && filtered.length < effectiveTopK; i++) {
                    const c = pooledTop[i];
                    const isMultiHopPprMatch = Boolean(out.pprMeta?.active &&
                        out.pprMeta?.mode === 'multi_hop' &&
                        Number(c?.pprItemScore || 0) > 0);
                    if (i === 0 || c?.llmVerified || c?.viaResidualHop || c?.viaBridge || (c?.viaGraph && Number(c?.pprItemScore || 0) > 0) || isMultiHopPprMatch || getSc(c) >= topSc * minRel) {
                        filtered.push(c);
                    }
                }
                pooledTop = filtered;
            }
        }
        const topFused = pooledTop.slice(0, effectiveTopK);
        const rawCoherentUnits = out.coherentUnits.slice(0, effectiveTopK).map((u) => ({
            cduId: u.cduId,
            title: u.title,
            isCoherentUnit: u.isCoherentUnit,
            partRange: u.partRange,
            partCount: u.partCount,
            urls: u.urls,
            docType: u.docType || u.it?.doc_type || '',
            granularity: u.granularity || u.it?.granularity || '',
            diversityBucket: u.diversityBucket || '',
            bestFacet: u.bestFacet || '',
            vecReason: u.vecReason || '',
            outcome: u.outcome || '',
            viaGraph: Boolean(u.viaGraph),
            graphReason: u.graphReason || '',
            viaBridge: Boolean(u.viaBridge),
            bridgeReason: u.bridgeReason || '',
            viaResidualHop: Boolean(u.viaResidualHop),
            residualClauseIdx: u.residualClauseIdx ?? null,
            residualClauseSim: u.residualClauseSim ?? 0,
            matchedQuestions: (u.matchedQs || []).slice(0, 4).map((m) => m.q),
        }));
        // Pack LLM-bound coherent units U-shaped after top-K slicing so rank #1 is never truncated.
        const coherentUnits = args?.packUShaped !== false
            ? reorderForContextWindow(rawCoherentUnits, { minItems: args?.uShapedMinItems })
            : rawCoherentUnits;
        const rawDualHg = (typeof adapters.getDualHypergraph === 'function' ? adapters.getDualHypergraph() : null) ||
            ctx?.dualHypergraph ||
            args?.dualHypergraph ||
            null;
        let misconceptionLinkedCount = 0;
        const results = topFused.map((c, idx) => {
            const unitMisconceptions = rawDualHg
                ? lookupUnitMisconceptions(rawDualHg, {
                    title: String(c.it?.title || c.it?.session || ''),
                    topicKey: String(c.it?.topic_key || ''),
                    subject: String(c.it?.subject || ''),
                    keywords: [
                        ...(Array.isArray(c.hits) ? c.hits.slice(0, 6).map(String) : []),
                        ...(Array.isArray(c.it?.hooks) ? c.it.hooks.slice(0, 4).map(String) : []),
                        ...(Array.isArray(c.it?.archetypes) ? c.it.archetypes.slice(0, 4).map(String) : []),
                    ],
                    limit: 3,
                })
                : null;
            if (unitMisconceptions)
                misconceptionLinkedCount += 1;
            return {
                id: c.it?.url || `${c.it?.doc_id || 'res'}#${c.it?.part_idx || idx}`,
                docId: c.it?.doc_id || c.it?.url || '',
                url: c.it?.url || '',
                relPath: extractRel(c.it?.url || ''),
                title: c.it?.title || c.it?.session || 'Study Unit',
                subject: c.it?.subject || '',
                topicKey: c.it?.topic_key || '',
                category: getPackCategoryLabel(c.it?.kind),
                docType: c.docType || c.it?.doc_type || '',
                granularity: c.granularity || c.it?.granularity || '',
                diversityBucket: c.diversityBucket || '',
                outcome: c.it?.outcome || '',
                date: c.it?.date || '',
                score: Number((c.rrf || c.bm || c.chamfer || 0).toFixed(4)),
                chamfer: Number((c.chamfer || 0).toFixed(4)),
                riskScore: Number((c.riskScore || 0).toFixed(4)),
                clauseRisk: Number((c.clauseRisk || 0).toFixed(4)),
                bestFacet: c.bestFacet || '',
                vecReason: c.vecReason || '',
                spikeFlagged: Boolean(c.spikeFlagged),
                viaGraph: Boolean(c.viaGraph),
                graphReason: c.graphReason || '',
                viaBridge: Boolean(c.viaBridge),
                bridgeReason: c.bridgeReason || '',
                viaResidualHop: Boolean(c.viaResidualHop),
                residualClauseIdx: c.residualClauseIdx ?? null,
                residualClauseSim: c.residualClauseSim ?? 0,
                llmVerified: Boolean(c.llmVerified),
                retrievalLayer: out.retrievalLabel,
                hits: (c.hits || []).slice(0, 6),
                hooks: (c.it?.hooks || []).slice(0, 4),
                archetypes: (c.it?.archetypes || []).slice(0, 4),
                matchedQuestions: (c.matchedQs || []).slice(0, 3).map((mq) => mq.q),
                ...(unitMisconceptions
                    ? {
                        confusableNeighbor: unitMisconceptions.confusableNeighbor,
                        trapAlert: unitMisconceptions.exactTrap,
                        misconceptions: unitMisconceptions,
                    }
                    : {}),
                summary: sanitizeKbExcerptForContext(String(c.it?.summary || '').slice(0, 260), {
                    sourceKind: 'kb_summary',
                    sourceName: c.it?.title || 'Study Unit',
                    maxChars: 300,
                }).text,
            };
        });
        return {
            toolResult: {
                query,
                topicKey: topicKeyFilter,
                intent: out.intent || intent,
                subject,
                outcomeFilter,
                dateFrom,
                dateTo,
                recencyDays,
                policyStats: out.policyStats || null,
                predicatePushdown: out.predicatePushdown
                    ? {
                        ...out.predicatePushdown,
                        ...(out.predicatePushdown.subjectMode === 'exact' && canonicalSubjects.length > 0
                            ? {
                                subjects: canonicalSubjects,
                                ...(Array.isArray(out.predicatePushdown.subjects) &&
                                    out.predicatePushdown.subjects.length > canonicalSubjects.length
                                    ? { expandedSubjects: out.predicatePushdown.subjects }
                                    : {}),
                            }
                            : {}),
                    }
                    : null,
                hierarchyPrior: out.hierarchyPrior || null,
                diversityStats: out.diversityStats || null,
                effectiveTopK,
                totalScanned: out.totalScanned,
                graphExpandedShards: out.graphTopicSet.size + out.graphGenSet.size,
                graphEdgeReasons: out.graphEdgeReasons || {},
                pprMeta: out.pprMeta || null,
                ppr: out.pprMeta || null,
                dualHypergraphMeta: rawDualHg
                    ? {
                        ...rawDualHg.stats,
                        linkedResultsCount: misconceptionLinkedCount,
                    }
                    : null,
                bridgeExpandedShards: (out.bridgeTopicSet?.size || 0) + (out.bridgeGenSet?.size || 0),
                bridgeReasons: out.bridgeReasons || {},
                residualHop: out.residualHop || null,
                degradedChannel: out.degradedChannel ?? null,
                qbat: out.qbat || null,
                mvcc: out.mvcc || null,
                usedVectors: Boolean(out.hasVecs || out.siftMaxStats),
                siftMaxStats: out.siftMaxStats,
                finalFilter: {
                    used: Boolean(out.filterInfo.used),
                    reason: out.filterInfo.reason || 'offline',
                    kept: Number(out.filterInfo.kept || 0),
                    dropped: Number(out.filterInfo.dropped || 0),
                },
                coherentUnits,
                conflicts: out.conflicts,
                retrievalSufficiency: out.retrievalSufficiency || null,
                webEscalationRecommended: Boolean(out.retrievalSufficiency?.recommendWebEscalation),
                ...(out.retrievalSufficiency && !out.retrievalSufficiency.sufficient
                    ? { sufficiencyCaveat: out.retrievalSufficiency.guidance }
                    : {}),
                results,
            },
            addedSources: [],
            summary: `${results.length} hit${results.length === 1 ? '' : 's'} for "${query.slice(0, 40)}"${out.retrievalSufficiency && !out.retrievalSufficiency.sufficient ? ' [INSUFFICIENT_CONTEXT: escalate once to web or abstain]' : ''}`,
            layerLabel: out.retrievalLabel,
            durationMs: Date.now() - t0,
        };
    }
    if (name === 'grep_kb_corpus') {
        if (signal?.aborted) {
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        }
        const pattern = String(args?.pattern || args?.query || '').trim();
        const mode = String(args?.mode || 'auto').trim().toLowerCase() || 'auto';
        const caseSensitive = Boolean(args?.caseSensitive);
        const topicKeyFilter = String(args?.topicKey || ctx?.topicScope || '').trim();
        const subject = String(args?.subject || 'all-study').trim() || 'all-study';
        const subjectFilter = args?.subjectFilter ?? (args?.subject ? args.subject : null);
        const outcomeFilter = String(args?.outcomeFilter || '').trim();
        const scanPacks = args?.scanPacks !== false;
        const rawMaxPacks = args?.maxPacks === undefined || args?.maxPacks === null || args?.maxPacks === '' ? 10 : Number(args.maxPacks);
        const maxPacks = Number.isFinite(rawMaxPacks) ? Math.max(0, Math.min(16, Math.floor(rawMaxPacks))) : 10;
        const rawMaxMatches = args?.maxMatches === undefined || args?.maxMatches === null || args?.maxMatches === '' ? 12 : Number(args.maxMatches);
        const maxMatches = Number.isFinite(rawMaxMatches) ? Math.max(0, Math.min(25, Math.floor(rawMaxMatches))) : 12;
        const policy = resolveToolPolicyContext(args, ctx, adapters);
        if (!pattern) {
            return {
                toolResult: { found: false, pattern: '', matches: [], error: 'pattern is required for grep_kb_corpus' },
                addedSources: [],
                summary: 'Missing grep pattern',
                layerLabel: 'Direct Corpus Grep',
                durationMs: Date.now() - t0,
            };
        }
        const matcher = buildSymbolicProbeMatcher(pattern, { mode, caseSensitive });
        const grepPredicates = normalizeSearchPredicates({
            query: pattern,
            outcomeFilter,
            subjectFilter,
            activeSearchSubj: subject,
            exam: args?.exam ?? args?.examFilter ?? adapters.activeExam ?? '',
            exams: args?.exams,
            stage: args?.stage ?? args?.stageFilter,
            stages: args?.stages,
            stageMask: args?.stageMask ?? args?.stage_mask,
            syllabusNode: args?.syllabusNode ?? args?.syllabus_node,
            syllabusNodes: args?.syllabusNodes ?? args?.syllabus_nodes,
            syllabusMask: args?.syllabusMask ?? args?.syllabus_mask,
            curriculumStrict: Boolean(args?.curriculumStrict ?? args?.strictCurriculumGate ?? false),
            includeMisc: subject === 'all' || subject === 'miscellaneous',
            policy,
        });
        const shardsSeen = new Set();
        const allShards = [];
        const pushShard = (sh) => {
            if (!sh || typeof sh !== 'object' || !Array.isArray(sh.items))
                return;
            if (shardsSeen.has(sh))
                return;
            shardsSeen.add(sh);
            allShards.push(sh);
        };
        if (typeof adapters.getLoadedShards === 'function') {
            for (const sh of adapters.getLoadedShards() || [])
                pushShard(sh);
        }
        if (typeof adapters.loadShardsForLookup === 'function') {
            const extra = await adapters.loadShardsForLookup(topicKeyFilter || pattern, { signal });
            if (signal?.aborted)
                throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
            for (const sh of extra || [])
                pushShard(sh);
        }
        const seenItemKeys = new Set();
        const eligibleItems = [];
        let policyBlockedCount = 0;
        const policyBlockedByCode = {};
        let predicateSkippedCount = 0;
        for (const sh of allShards) {
            if (policy.enforced) {
                const sv = evaluateKbItemPolicy(sh, policy, { isShardMeta: true });
                if (!sv.allowed) {
                    policyBlockedCount += Array.isArray(sh.items) ? sh.items.length : 1;
                    policyBlockedByCode[sv.code] = (policyBlockedByCode[sv.code] || 0) + 1;
                    continue;
                }
            }
            for (const it of sh.items || []) {
                if (!it || typeof it !== 'object')
                    continue;
                const itemKey = String(it.url || `${it.doc_id || ''}#${it.part_idx || 0}`);
                if (itemKey && seenItemKeys.has(itemKey))
                    continue;
                if (itemKey)
                    seenItemKeys.add(itemKey);
                if (policy.enforced) {
                    const pv = evaluateKbItemPolicy(it, policy);
                    if (!pv.allowed) {
                        policyBlockedCount += 1;
                        policyBlockedByCode[pv.code] = (policyBlockedByCode[pv.code] || 0) + 1;
                        continue;
                    }
                }
                if (topicKeyFilter && String(it.topic_key || '').trim() !== topicKeyFilter) {
                    predicateSkippedCount += 1;
                    continue;
                }
                if (!matchesSearchPredicates(it, grepPredicates)) {
                    predicateSkippedCount += 1;
                    continue;
                }
                eligibleItems.push(it);
            }
        }
        const matchesByUrl = new Map();
        const recordMetaMatch = (it, score, exactPhrase, matchedLines, summarySnippet) => {
            const urlKey = String(it.url || it.doc_id || it.title || `meta-${matchesByUrl.size}`);
            const relPath = extractRel(it.url || '');
            const prev = matchesByUrl.get(urlKey);
            const entry = {
                id: it.url || `${it.doc_id || 'grep'}#${it.part_idx || 0}`,
                docId: it.doc_id || it.url || '',
                url: /^https?:\/\//i.test(it.url || '') ? it.url : '',
                relPath,
                title: it.title || it.session || 'Study Unit',
                subject: it.subject || '',
                topicKey: it.topic_key || '',
                category: getPackCategoryLabel(it.kind),
                outcome: String(it.outcome || '').toUpperCase(),
                date: it.date || '',
                sourceType: 'shard_meta',
                exactPhrase: Boolean(exactPhrase),
                score: Number(score.toFixed(2)),
                matchedLines: matchedLines.slice(0, 4),
                snippet: summarySnippet,
                citeKey: '',
            };
            if (!prev || entry.score > prev.score) {
                matchesByUrl.set(urlKey, entry);
            }
        };
        for (const it of eligibleItems) {
            const candidates = [
                { label: 'title', text: String(it.title || '') },
                ...((Array.isArray(it.questions) ? it.questions : []).map((q) => ({ label: 'question', text: String(q || '') }))),
                ...((Array.isArray(it.hooks) ? it.hooks : []).map((h) => ({ label: 'hook', text: String(h || '') }))),
                ...((Array.isArray(it.numbers) ? it.numbers : []).length
                    ? [{ label: 'numbers', text: it.numbers.join(' ') }]
                    : []),
                ...((Array.isArray(it.sections) ? it.sections : []).map((s) => ({ label: 'section', text: String(s || '') }))),
                { label: 'summary', text: String(it.summary || '') },
            ];
            let bestScore = 0;
            let anyExact = false;
            const lineHits = [];
            for (const field of candidates) {
                if (!field.text)
                    continue;
                const m = matcher.scoreText(field.text);
                if (!m.matched)
                    continue;
                const fieldBoost = field.label === 'question' ? 2.5 : field.label === 'title' || field.label === 'hook' ? 1.5 : 0;
                const sc = m.score + fieldBoost;
                if (sc > bestScore)
                    bestScore = sc;
                if (m.exactPhrase)
                    anyExact = true;
                lineHits.push({
                    field: field.label,
                    exactPhrase: m.exactPhrase,
                    score: Number(sc.toFixed(2)),
                    text: field.text.slice(0, 260),
                });
            }
            if (lineHits.length) {
                lineHits.sort((a, b) => Number(b.exactPhrase) - Number(a.exactPhrase) || b.score - a.score);
                const rawSnippet = lineHits.slice(0, 3).map((lh) => `[${lh.field}] ${lh.text}`).join('\n');
                const cleanSnippet = sanitizeKbExcerptForContext(rawSnippet, {
                    sourceKind: 'kb_grep_meta',
                    sourceName: it.title || 'Shard',
                    maxChars: 900,
                }).text;
                recordMetaMatch(it, bestScore, anyExact, lineHits, cleanSnippet);
            }
        }
        let packsScanned = 0;
        let packErrors = 0;
        const packCandidates = [];
        if (scanPacks && typeof adapters.loadPackText === 'function') {
            const rankedItems = [...eligibleItems].sort((a, b) => {
                const ka = matchesByUrl.has(String(a.url || a.doc_id || a.title)) ? matchesByUrl.get(String(a.url || a.doc_id || a.title)).score : 0;
                const kb = matchesByUrl.has(String(b.url || b.doc_id || b.title)) ? matchesByUrl.get(String(b.url || b.doc_id || b.title)).score : 0;
                if (kb !== ka)
                    return kb - ka;
                const ta = topicKeyFilter && a.topic_key === topicKeyFilter ? 1 : 0;
                const tb = topicKeyFilter && b.topic_key === topicKeyFilter ? 1 : 0;
                if (tb !== ta)
                    return tb - ta;
                const weakA = a.outcome === 'BOTTLENECK' || a.outcome === 'SPEED_DRILL' ? 1 : 0;
                const weakB = b.outcome === 'BOTTLENECK' || b.outcome === 'SPEED_DRILL' ? 1 : 0;
                if (weakB !== weakA)
                    return weakB - weakA;
                return (Array.isArray(b.questions) ? b.questions.length : 0) - (Array.isArray(a.questions) ? a.questions.length : 0);
            });
            const seenPackUrls = new Set();
            for (const it of rankedItems) {
                if (packCandidates.length >= maxPacks)
                    break;
                const u = String(it.url || '').trim();
                if (!u || seenPackUrls.has(u))
                    continue;
                seenPackUrls.add(u);
                packCandidates.push({ item: it, url: u });
            }
            if (topicKeyFilter && typeof adapters.getTopics === 'function' && packCandidates.length < maxPacks) {
                const topics = (await adapters.getTopics(signal)) || [];
                const tMeta = topics.find((t) => t?.topic_key === topicKeyFilter);
                if (tMeta && (!policy.enforced || evaluateKbItemPolicy(tMeta, policy, { isShardMeta: true }).allowed)) {
                    const l1Url = tMeta.l1_url || tMeta.l1_rel_path || '';
                    if (l1Url && !seenPackUrls.has(l1Url)) {
                        seenPackUrls.add(l1Url);
                        packCandidates.unshift({
                            item: {
                                url: l1Url,
                                doc_id: `l1-${tMeta.topic_key}`,
                                topic_key: tMeta.topic_key,
                                subject: tMeta.subject || '',
                                kind: 'topic_rollup',
                                title: `L1 Mastery: ${tMeta.title}`,
                            },
                            url: l1Url,
                        });
                        if (packCandidates.length > maxPacks)
                            packCandidates.pop();
                    }
                }
            }
            const BATCH_SIZE = 4;
            for (let i = 0; i < packCandidates.length; i += BATCH_SIZE) {
                if (signal?.aborted)
                    throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
                const slice = packCandidates.slice(i, i + BATCH_SIZE);
                const texts = await Promise.all(slice.map(async (pc) => {
                    try {
                        const md = await adapters.loadPackText(pc.url, { signal });
                        return { pc, md: md || '' };
                    }
                    catch (err) {
                        if (err?.name === 'AbortError' || signal?.aborted)
                            throw err;
                        packErrors += 1;
                        return { pc, md: '' };
                    }
                }));
                for (const { pc, md } of texts) {
                    if (!md)
                        continue;
                    packsScanned += 1;
                    const packHits = probeMarkdownCorpusMatches(md, matcher, { maxHits: 4, contextLines: 1 });
                    if (!packHits.length)
                        continue;
                    const topHit = packHits[0];
                    const urlKey = String(pc.item.url || pc.url);
                    const relPath = extractRel(pc.url);
                    const combinedSnippet = packHits
                        .map((h) => `[L${h.lineNumber}] ${h.snippet}`)
                        .join('\n---\n')
                        .slice(0, 1400);
                    const sanitized = sanitizeKbExcerptForContext(combinedSnippet, {
                        sourceKind: 'kb_grep_pack',
                        sourceName: pc.item.title || relPath || 'Pack',
                        maxChars: 1500,
                    });
                    const existingMeta = matchesByUrl.get(urlKey);
                    const mergedLines = [
                        ...packHits.map((h) => ({
                            field: `line:${h.lineNumber}`,
                            lineNumber: h.lineNumber,
                            exactPhrase: h.exactPhrase,
                            score: h.score,
                            text: h.matchedText,
                        })),
                        ...(existingMeta?.matchedLines || []),
                    ].slice(0, 5);
                    matchesByUrl.set(urlKey, {
                        id: pc.item.url || `${pc.item.doc_id || 'pack'}#${pc.item.part_idx || 0}`,
                        docId: pc.item.doc_id || pc.item.url || '',
                        url: /^https?:\/\//i.test(pc.url) ? pc.url : '',
                        relPath,
                        title: pc.item.title || pc.item.session || 'Study Pack',
                        subject: pc.item.subject || '',
                        topicKey: pc.item.topic_key || '',
                        category: getPackCategoryLabel(pc.item.kind),
                        outcome: String(pc.item.outcome || '').toUpperCase(),
                        date: pc.item.date || '',
                        sourceType: 'pack_grep',
                        exactPhrase: Boolean(topHit.exactPhrase || existingMeta?.exactPhrase),
                        score: Number((topHit.score + (existingMeta ? 2 : 0) + 3).toFixed(2)),
                        matchedLines: mergedLines,
                        snippet: sanitized.text,
                        sanitizedFlagged: sanitized.flagged,
                        citeKey: '',
                    });
                }
            }
        }
        const sortedMatches = Array.from(matchesByUrl.values())
            .sort((a, b) => Number(b.exactPhrase) - Number(a.exactPhrase) ||
            b.score - a.score ||
            (b.sourceType === 'pack_grep' ? 1 : 0) - (a.sourceType === 'pack_grep' ? 1 : 0))
            .slice(0, maxMatches);
        const toCite = sortedMatches.slice(0, 4).filter((m) => String(m.snippet || '').trim());
        let addedSources = [];
        if (toCite.length) {
            const merged = mergeToolSources(existingSources, toCite.map((m) => ({
                id: `tool-grep-${m.relPath || m.id}`,
                title: `Grep Hit: ${m.title}`,
                category: m.category || 'Direct Grep',
                url: m.url || '',
                relPath: m.relPath || '',
                outcome: m.outcome || '',
                topicKey: m.topicKey || '',
                subject: m.subject || '',
                text: m.snippet,
            })));
            ctx.citedSources = merged.allSources;
            addedSources = merged.addedSources;
            for (const m of sortedMatches) {
                const hitSrc = merged.allSources.find((s) => (m.relPath && s.relPath === m.relPath) ||
                    (m.url && s.url === m.url) ||
                    s.id === `tool-grep-${m.relPath || m.id}`) || null;
                if (hitSrc?.citeKey)
                    m.citeKey = hitSrc.citeKey;
            }
        }
        return {
            toolResult: {
                found: sortedMatches.length > 0,
                pattern,
                modeUsed: matcher.mode,
                ...(matcher.regexFallbackReason ? { regexFallbackReason: matcher.regexFallbackReason } : {}),
                topicKey: topicKeyFilter,
                subject,
                outcomeFilter,
                itemsScanned: eligibleItems.length,
                packsScanned,
                packErrors,
                predicateSkippedCount,
                policyStats: {
                    enforced: policy.enforced,
                    maxSensitivity: policy.maxSensitivity,
                    tenantId: policy.tenantId,
                    blockedCount: policyBlockedCount,
                    blockedByCode: policyBlockedByCode,
                },
                matches: sortedMatches,
            },
            addedSources,
            summary: `${sortedMatches.length} exact grep hit${sortedMatches.length === 1 ? '' : 's'} across ${packsScanned} pack${packsScanned === 1 ? '' : 's'}`,
            layerLabel: 'Direct Corpus Grep',
            durationMs: Date.now() - t0,
        };
    }
    if (name === 'read_topic_mastery') {
        const topicKey = String(args?.topicKey || '').trim();
        const topics = (await adapters.getTopics?.(signal)) || [];
        const matched = topicKey
            ? topics.find((t) => t.topic_key === topicKey ||
                t.topic_slug === topicKey ||
                String(t.title || '').toLowerCase() === topicKey.toLowerCase())
            : null;
        if (!matched) {
            return {
                toolResult: {
                    found: false,
                    requestedTopicKey: topicKey,
                    availableTopics: topics
                        .filter((t) => evaluateKbItemPolicy(t, resolveToolPolicyContext(args, ctx, adapters), { isShardMeta: true }).allowed)
                        .slice(0, 25)
                        .map((t) => ({
                        topic_key: t.topic_key,
                        title: t.title,
                        subject: t.subject,
                    })),
                },
                addedSources: [],
                summary: topicKey ? `Topic "${topicKey}" not found` : `Listed ${topics.length} KB topics`,
                layerLabel: 'L1 Catalog',
                durationMs: Date.now() - t0,
            };
        }
        const masteryPolicy = resolveToolPolicyContext(args, ctx, adapters);
        const masteryVerdict = evaluateKbItemPolicy(matched, masteryPolicy, { isShardMeta: true });
        if (!masteryVerdict.allowed) {
            return {
                toolResult: {
                    found: false,
                    policyBlocked: true,
                    policyCode: masteryVerdict.code,
                    topicKey: matched.topic_key,
                    error: masteryVerdict.reason,
                },
                addedSources: [],
                summary: `Policy blocked L1 Mastery: ${matched.title}`,
                layerLabel: 'SeQureDB Policy',
                durationMs: Date.now() - t0,
            };
        }
        let md = (await adapters.loadMasteryMarkdown?.(matched, { signal })) || '';
        if (!md && typeof adapters.loadPackText === 'function') {
            md = await adapters.loadPackText(matched.l1_url || matched.l1_rel_path || '', { signal });
        }
        if (!md) {
            return {
                toolResult: {
                    found: false,
                    topicKey: matched.topic_key,
                    error: 'L1 Mastery document unavailable',
                },
                addedSources: [],
                summary: `L1 Mastery missing for ${matched.title}`,
                layerLabel: 'L1 Precache',
                durationMs: Date.now() - t0,
            };
        }
        const qbatInfo = resolveToolQbatInfo(args, ctx, adapters);
        const hasExplicitMasteryCap = Number.isFinite(Number(args?.maxChars)) && Number(args.maxChars) > 0;
        const qbatRollupCap = Number(qbatInfo?.contextBudget?.perTopicRollupChars || 0);
        const masteryMaxChars = hasExplicitMasteryCap
            ? Math.max(1000, Math.min(12000, Number(args.maxChars)))
            : qbatRollupCap > 0
                ? Math.max(2000, Math.min(8500, Math.round(qbatRollupCap)))
                : 8500;
        const masteryQuery = String(args?.query || '').trim();
        const rawExcerpt = masteryQuery && md.length > masteryMaxChars
            ? sliceAnchorBlock(md, masteryQuery, masteryMaxChars)
            : md.slice(0, masteryMaxChars);
        const sanitizedMastery = sanitizeKbExcerptForContext(rawExcerpt, {
            sourceKind: 'kb_mastery',
            sourceName: matched.title || matched.topic_key,
            maxChars: masteryMaxChars + 600,
        });
        const excerpt = sanitizedMastery.text;
        const merged = mergeToolSources(existingSources, [
            {
                id: `tool-l1-${matched.topic_key}`,
                title: `L1 Mastery: ${matched.title}`,
                category: 'L1 Mastery',
                url: matched.l1_url || '',
                relPath: matched.l1_rel_path || '',
                text: excerpt,
            },
        ]);
        ctx.citedSources = merged.allSources;
        const assigned = merged.addedSources[0] ||
            merged.allSources.find((s) => s.id === `tool-l1-${matched.topic_key}`);
        return {
            toolResult: {
                found: true,
                citeKey: assigned?.citeKey || '',
                topicKey: matched.topic_key,
                title: matched.title,
                chars: excerpt.length,
                maxCharsBudget: masteryMaxChars,
                qbatTier: qbatInfo?.tierLabel || '',
                sanitizedFlagged: sanitizedMastery.flagged,
                content: excerpt,
            },
            addedSources: merged.addedSources,
            summary: `Loaded L1 Mastery: ${matched.title}${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
            layerLabel: 'L1 Precache',
            durationMs: Date.now() - t0,
        };
    }
    if (name === 'read_pack_section') {
        const urlOrDocId = String(args?.urlOrDocId || '').trim();
        const query = String(args?.query || '').trim();
        const qbatInfo = resolveToolQbatInfo(args, ctx, adapters);
        const hasExplicitMaxChars = Number.isFinite(Number(args?.maxChars)) && Number(args.maxChars) > 0;
        const qbatDocCap = Number(qbatInfo?.contextBudget?.perDocChars || 0);
        const qbatTurnMaxChars = Number(qbatInfo?.contextBudget?.maxChars || 0);
        const qbatUsedChars = Number(ctx?.qbatUsedChars || 0);
        let resolvedMaxChars = 4800;
        if (hasExplicitMaxChars) {
            resolvedMaxChars = Number(args.maxChars);
        }
        else if (qbatDocCap > 0) {
            resolvedMaxChars = qbatDocCap;
            if (qbatTurnMaxChars > 0 && qbatUsedChars > 0) {
                const remaining = Math.max(1200, qbatTurnMaxChars - qbatUsedChars);
                resolvedMaxChars = Math.min(resolvedMaxChars, remaining);
            }
        }
        const maxChars = Math.max(800, Math.min(9000, Math.round(resolvedMaxChars)));
        if (!urlOrDocId) {
            return {
                toolResult: { found: false, error: 'urlOrDocId is required' },
                addedSources: [],
                summary: 'Missing pack identifier',
                layerLabel: 'CDU + Pack',
                durationMs: Date.now() - t0,
            };
        }
        let matchedItem = null;
        let matchedShard = null;
        if (typeof adapters.findShardHit === 'function') {
            const hitObj = await adapters.findShardHit(urlOrDocId, { signal });
            if (hitObj?.item) {
                matchedItem = hitObj.item;
                matchedShard = hitObj.shard || null;
            }
        }
        if (!matchedItem && typeof adapters.getLoadedShards === 'function') {
            for (const sh of adapters.getLoadedShards() || []) {
                const hit = matchShardItemByRef(sh, urlOrDocId, b2BaseUrl);
                if (hit) {
                    matchedItem = hit;
                    matchedShard = sh;
                    break;
                }
            }
        }
        if (!matchedItem && typeof adapters.loadShardsForLookup === 'function') {
            const extraShards = await adapters.loadShardsForLookup(urlOrDocId, { signal });
            for (const sh of extraShards || []) {
                const hit = matchShardItemByRef(sh, urlOrDocId, b2BaseUrl);
                if (hit) {
                    matchedItem = hit;
                    matchedShard = sh;
                    break;
                }
            }
        }
        const packPolicy = resolveToolPolicyContext(args, ctx, adapters);
        if (matchedItem && packPolicy.enforced) {
            const packVerdict = evaluateKbItemPolicy(matchedItem, packPolicy);
            if (!packVerdict.allowed) {
                return {
                    toolResult: {
                        found: false,
                        policyBlocked: true,
                        policyCode: packVerdict.code,
                        urlOrDocId,
                        error: packVerdict.reason,
                    },
                    addedSources: [],
                    summary: `Policy blocked pack: ${matchedItem.title || urlOrDocId.slice(0, 32)}`,
                    layerLabel: 'SeQureDB Policy',
                    durationMs: Date.now() - t0,
                };
            }
        }
        const resolvedUrl = matchedItem?.url || urlOrDocId;
        const primaryMd = await adapters.loadPackText(resolvedUrl, { signal });
        if (!primaryMd) {
            return {
                toolResult: {
                    found: false,
                    urlOrDocId,
                    error: 'Pack content unreachable across local, GitHub Pages, or Backblaze B2',
                },
                addedSources: [],
                summary: `Pack unreachable: ${urlOrDocId.slice(0, 38)}`,
                layerLabel: 'CDU + Pack',
                durationMs: Date.now() - t0,
            };
        }
        const allowSiblings = args?.includeSiblings !== false;
        const rawSiblings = allowSiblings && matchedItem && matchedShard?.items?.length
            ? findAdjacentShardParts(matchedShard.items, matchedItem, 1)
            : matchedItem
                ? [matchedItem]
                : [];
        const siblingCandidates = packPolicy.enforced
            ? rawSiblings.filter((part) => evaluateKbItemPolicy(part, packPolicy).allowed)
            : rawSiblings;
        let excerpt = '';
        let isCoherentUnit = false;
        let partRange = null;
        let partCount = 1;
        let cduId = '';
        let siblingFetchErrors = 0;
        if (siblingCandidates.length > 1) {
            const loadedParts = await Promise.all(siblingCandidates.map(async (part) => {
                let text = '';
                if (part === matchedItem) {
                    text = primaryMd;
                }
                else {
                    try {
                        text = (await adapters.loadPackText(part.url, { signal })) || '';
                    }
                    catch (err) {
                        if (err?.name === 'AbortError' || signal?.aborted)
                            throw err;
                        siblingFetchErrors += 1;
                        text = '';
                    }
                }
                if (!text)
                    return null;
                return {
                    partIdx: Number(part.part_idx || 1),
                    totalParts: Number(part.total_parts || siblingCandidates.length),
                    text,
                };
            }));
            const validParts = loadedParts.filter(Boolean);
            if (validParts.length > 1) {
                excerpt = mergeCoherentUnitTexts(validParts, query, maxChars);
                const nums = validParts.map((p) => p.partIdx);
                partRange = [Math.min(...nums), Math.max(...nums)];
                partCount = validParts.length;
                isCoherentUnit = true;
                const baseKey = getBaseDocumentKey(matchedItem);
                cduId = baseKey ? `cdu-${baseKey}-p${partRange[0]}-${partRange[1]}` : '';
            }
        }
        if (!excerpt) {
            excerpt = sliceAnchorBlock(primaryMd, query, maxChars);
        }
        const sanitizedPack = sanitizeKbExcerptForContext(excerpt, {
            sourceKind: 'kb_pack',
            sourceName: matchedItem?.title || extractRel(resolvedUrl) || 'Study Pack',
            maxChars: maxChars + 600,
        });
        excerpt = sanitizedPack.text;
        const relPath = extractRel(resolvedUrl);
        const rawTitle = matchedItem?.title ||
            matchedItem?.session ||
            relPath.split('/').pop()?.replace(/\.md$/i, '') ||
            'Study Pack';
        const resolvedCategory = matchedItem ? getPackCategoryLabel(matchedItem.kind) : 'L3 Study Part';
        const cleanedBaseTitle = isCoherentUnit && partRange
            ? `${String(rawTitle).replace(/\s*\[Part\s+\d+\/\d+([^\]]*)\]\s*$/i, '').trim()} [Parts ${partRange[0]}–${partRange[1]}]`
            : rawTitle;
        const itemOutcome = String(matchedItem?.outcome || siblingCandidates.find((p) => p?.outcome)?.outcome || '').toUpperCase();
        const itemTopicKey = String(matchedItem?.topic_key || '');
        const itemSubject = String(matchedItem?.subject || '');
        const itemHooks = Array.from(new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.hooks) ? p.hooks : [])))).slice(0, 6);
        const itemArchetypes = Array.from(new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.archetypes) ? p.archetypes : [])))).slice(0, 6);
        const itemQuestions = Array.from(new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.questions) ? p.questions : [])))).slice(0, 6);
        const merged = mergeToolSources(existingSources, [
            {
                id: `tool-pack-${relPath || resolvedUrl}`,
                title: cleanedBaseTitle,
                category: resolvedCategory,
                url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : '',
                relPath,
                outcome: itemOutcome,
                topicKey: itemTopicKey,
                subject: itemSubject,
                hooks: itemHooks,
                archetypes: itemArchetypes,
                matchedQuestions: itemQuestions,
                ...(cduId ? { cduId } : {}),
                ...(isCoherentUnit ? { isCoherentUnit: true, partRange, partCount } : {}),
                text: excerpt,
            },
        ]);
        ctx.citedSources = merged.allSources;
        if (ctx && typeof ctx === 'object') {
            ctx.qbatUsedChars = (Number(ctx.qbatUsedChars) || 0) + excerpt.length;
        }
        const assigned = merged.addedSources[0] ||
            merged.allSources.find((s) => (relPath && s.relPath === relPath) || s.title === cleanedBaseTitle);
        return {
            toolResult: {
                found: true,
                citeKey: assigned?.citeKey || '',
                title: cleanedBaseTitle,
                category: resolvedCategory,
                subject: itemSubject,
                topicKey: itemTopicKey,
                outcome: itemOutcome,
                hooks: itemHooks,
                archetypes: itemArchetypes,
                matchedQuestions: itemQuestions,
                url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : '',
                relPath,
                isCoherentUnit,
                partRange,
                partCount,
                ...(siblingFetchErrors > 0 ? { siblingFetchErrors } : {}),
                cduId,
                chars: excerpt.length,
                maxCharsBudget: maxChars,
                qbatTier: qbatInfo?.tierLabel || '',
                sanitizedFlagged: sanitizedPack.flagged,
                excerpt,
            },
            addedSources: merged.addedSources,
            summary: `Read "${cleanedBaseTitle.slice(0, 36)}" (${excerpt.length} chars)${isCoherentUnit ? ' · CDU' : ''}${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
            layerLabel: isCoherentUnit ? 'CDU + Sibling Pack' : 'B2 + Shard Pack',
            durationMs: Date.now() - t0,
        };
    }
    if (name === 'get_weak_radar_and_clusters') {
        const subjectFilter = String(args?.subject || '').trim().toLowerCase();
        const radarData = (await adapters.getRadarData?.({ subjectFilter, signal })) || {};
        const topTopics = Array.isArray(radarData.topTopics) ? radarData.topTopics.slice(0, 8) : [];
        const allMistakes = Array.isArray(radarData.mistakes) ? radarData.mistakes : [];
        const mistakes = allMistakes.slice(0, 10);
        const filteredClusters = Array.isArray(radarData.semanticClusters)
            ? radarData.semanticClusters.slice(0, 6)
            : [];
        const nowMs = Date.now();
        const highConfByKey = new Map();
        const latestMsByKey = new Map();
        const lastCorrectMsByKey = new Map();
        const accuracyByKey = new Map();
        for (const m of allMistakes) {
            const k = canonicalizeRadarTopicKey(`${m.subject || 'General'} -> ${m.topic || 'General'}`);
            const rawConf = String(m.conf || m.confidence || '').toLowerCase();
            if (rawConf.startsWith('hi'))
                highConfByKey.set(k, (highConfByKey.get(k) || 0) + 1);
            const ts = m.date ? Date.parse(String(m.date)) : NaN;
            if (Number.isFinite(ts) && ts > (latestMsByKey.get(k) || 0))
                latestMsByKey.set(k, ts);
        }
        const topicStatsMap = radarData?.topicStats && typeof radarData.topicStats === 'object' ? radarData.topicStats : null;
        if (topicStatsMap) {
            for (const [rawKey, rawStat] of Object.entries(topicStatsMap)) {
                const k = canonicalizeRadarTopicKey(rawKey);
                if (!k || !rawStat || typeof rawStat !== 'object')
                    continue;
                const explicitAcc = Number(rawStat.accuracyPct);
                const correctN = Number(rawStat.correct || 0);
                const totalN = Number(rawStat.total || (correctN + Number(rawStat.wrong || 0)));
                if (Number.isFinite(explicitAcc) && explicitAcc >= 0 && explicitAcc <= 100) {
                    accuracyByKey.set(k, explicitAcc);
                }
                else if (totalN > 0) {
                    accuracyByKey.set(k, (Math.max(0, correctN) / totalN) * 100);
                }
                const lcTs = rawStat.lastCorrectDate ? Date.parse(String(rawStat.lastCorrectDate)) : NaN;
                if (Number.isFinite(lcTs) && lcTs > (lastCorrectMsByKey.get(k) || 0))
                    lastCorrectMsByKey.set(k, lcTs);
            }
        }
        const rankedFocus = topTopics
            .map(([k, v]) => {
            const cnt = Math.max(1, Number(v) || 1);
            const lowK = canonicalizeRadarTopicKey(String(k || ''));
            const hc = highConfByKey.get(lowK) || 0;
            const lastMs = lastCorrectMsByKey.get(lowK) ?? latestMsByKey.get(lowK);
            const ageDays = lastMs ? Math.max(0, Math.min(30, (nowMs - lastMs) / 86_400_000)) : 7;
            const priority = Number((cnt * (1 + ageDays / 14) * (hc > 0 ? 1.35 : 1)).toFixed(1));
            const acc = accuracyByKey.has(lowK) ? Number(accuracyByKey.get(lowK).toFixed(1)) : undefined;
            const tier = acc !== undefined
                ? acc < 50
                    ? 'Worked + Faded Step'
                    : acc <= 80
                        ? 'Mains Trap + Hint Cue'
                        : 'Prelims Cold Sprint'
                : cnt >= 3 || hc >= 2
                    ? 'Worked + Faded Step'
                    : cnt === 2 || hc === 1
                        ? 'Mains Trap + Hint Cue'
                        : 'Prelims Cold Sprint';
            return { label: String(k), cnt, hc, priority, tier, ...(acc !== undefined ? { accuracyPct: acc } : {}) };
        })
            .sort((a, b) => b.priority - a.priority)
            .slice(0, 2);
        const summaryLines = [
            '# Weak Areas & Semantic Cluster Radar',
            ...(rankedFocus.length
                ? [
                    `Top 2 Focus (TutorLLM Priority): ${rankedFocus
                        .map((f) => `${f.label} [Score: ${f.priority} · ${f.tier}]`)
                        .join(' | ')}`,
                ]
                : []),
            topTopics.length
                ? `Top Recurring Topics: ${topTopics.map(([k, v]) => `${k} (${v})`).join(', ')}`
                : 'Top Recurring Topics: None logged yet',
            ...(mistakes.length
                ? [
                    '## Recent Mistakes',
                    ...mistakes.map((m) => `- [${m.subject || 'Study'} / ${m.topic || 'General'}${String(m.conf || m.confidence || '').toLowerCase().startsWith('hi') ? ' · High-Conf' : ''}] ${m.error || 'Gap'}: ${m.action || ''}`),
                ]
                : []),
            ...(filteredClusters.length
                ? [
                    '## Semantic Clusters',
                    ...filteredClusters.map((c) => `- ${c.label}: ${(c.concepts || []).slice(0, 4).join('; ')}`),
                ]
                : []),
        ];
        const radarDualHg = radarData.dualHypergraph ||
            (typeof adapters.getDualHypergraph === 'function' ? adapters.getDualHypergraph() : null) ||
            (allMistakes.length > 0
                ? buildDualHypergraphIndex({
                    tracks: allMistakes.map((m) => ({
                        subject: String(m.subject || ''),
                        topic: String(m.topic || ''),
                        errorType: normalizeErrorCategory(String(m.error || '')),
                        conf: normalizeConfidenceLevel(String(m.conf || m.confidence || '')),
                        action: String(m.action || ''),
                        date: String(m.date || ''),
                        trapSummary: `${String(m.error || 'Gap')}: ${String(m.action || '')}`,
                    })),
                })
                : null);
        const trapLines = [];
        if (radarDualHg) {
            const topBridges = radarDualHg.bridgeEdges.slice(0, 4);
            for (const br of topBridges) {
                const eh = radarDualHg.errorHyperedges.find((e) => e.id === br.errorHyperedgeId);
                const ch = radarDualHg.conceptHyperedges.find((c) => c.id === br.conceptHyperedgeId);
                if (eh && ch) {
                    trapLines.push(`- ${ch.label} <-> ${eh.label}${eh.highConfCount > 0 ? ' [High-Conf]' : ''}${eh.topAction ? `: ${eh.topAction}` : ''}`);
                }
            }
            if (trapLines.length > 0) {
                summaryLines.push('## Dual-Hypergraph Misconception Links', ...trapLines);
            }
        }
        const summaryMd = summaryLines.join('\n');
        const merged = mergeToolSources(existingSources, [
            {
                id: `tool-radar-${subjectFilter || 'all'}`,
                title: `Weak Radar & Semantic Clusters${subjectFilter ? ` (${subjectFilter})` : ''}`,
                category: 'Tracker + Semantic',
                relPath: '_ai_bundles/hot-core.md',
                text: summaryMd,
            },
        ]);
        ctx.citedSources = merged.allSources;
        const assigned = merged.addedSources[0] ||
            merged.allSources.find((s) => s.id === `tool-radar-${subjectFilter || 'all'}`);
        return {
            toolResult: {
                citeKey: assigned?.citeKey || '',
                topFocus: rankedFocus,
                recurringWeakTopics: topTopics,
                recentMistakes: mistakes,
                semanticClusters: filteredClusters,
                dualHypergraphMeta: radarDualHg ? radarDualHg.stats : null,
            },
            addedSources: merged.addedSources,
            summary: `Radar: ${topTopics.length} weak topics, ${filteredClusters.length} clusters${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
            layerLabel: 'Semantic + Radar',
            durationMs: Date.now() - t0,
        };
    }
    return {
        toolResult: { error: `Unknown KB tool: ${name}` },
        addedSources: [],
        summary: `Unknown tool: ${name}`,
        layerLabel: 'Unknown',
        durationMs: Date.now() - t0,
    };
}
//# sourceMappingURL=kb-tools.js.map