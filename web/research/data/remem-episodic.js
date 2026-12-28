/**
 * REMem: Reasoning with Episodic Memory in Language Agents (arXiv:2602.13530, ICLR 2026).
 *
 * Two-phase episodic memory engine:
 *   Phase 1 (Offline): Time-aware episodic gist generation, atomic temporal-causal
 *     fact indexing, and directed temporal/causal link construction.
 *   Phase 2 (Online): Iterative multi-hop agentic graph retriever over temporal order,
 *     duration, and causality across study/mistake timelines.
 */
import { SEARCH_STOPWORDS, dotFloat, splitLexWords, } from './search/index.js';
import { logSwallowed } from '../error-log.js';
export const REMEM_VERSION = 1;
export const REMEM_TOOL_NAME = 'query_episodic_timeline';
export const REMEM_CAUSAL_RELATIONS = Object.freeze({
    PRECEDES: 'PRECEDES',
    CAUSES: 'CAUSES',
    REMEDIATES: 'REMEDIATES',
    RECURS_AS: 'RECURS_AS',
    EVOLVES_INTO: 'EVOLVES_INTO',
});
export const REMEM_OUTCOME_TAGS = Object.freeze([
    'BOTTLENECK',
    'SPEED_DRILL',
    'REGRESSED',
    'RECURRED',
    'IMPROVED',
    'RESOLVED',
    'CRUSHED',
    'NEUTRAL',
]);
const DAY_MS = 86_400_000;
export const REMEM_TIMELINE_TOOL_DECLARATION = {
    name: REMEM_TOOL_NAME,
    description: 'Iterative multi-hop temporal-causal traversal over episodic memory (REMem). Traces how a weak area, mistake pattern, or study topic evolved across mock dates—reasoning over chronological order, duration/persistence, root causes, and which drills remediated or resolved errors.',
    parameters: {
        type: 'OBJECT',
        properties: {
            query: {
                type: 'STRING',
                description: 'Temporal, duration, or causal question (e.g. "How did my Alligation inversion mistakes evolve across mock dates and what fixed them?").',
            },
            topicScope: {
                type: 'STRING',
                description: 'Optional subject or topic scope filter (e.g. "Quant", "Ratio & Mixture", "Syllogism").',
            },
            entityKey: {
                type: 'STRING',
                description: 'Optional exact entity key (e.g. "mistake_pattern:alligation_inversion" or "topic:quant_ratio_mixture").',
            },
            dateFrom: {
                type: 'STRING',
                description: 'Optional inclusive start date (YYYY-MM-DD).',
            },
            dateTo: {
                type: 'STRING',
                description: 'Optional inclusive end date (YYYY-MM-DD).',
            },
            recencyDays: {
                type: 'INTEGER',
                description: 'Optional lookback window in days (e.g. 30, 90).',
            },
            maxHops: {
                type: 'INTEGER',
                description: 'Iterative multi-hop expansion depth (1 to 6, default 4).',
            },
            limitEpisodes: {
                type: 'INTEGER',
                description: 'Maximum chronological episodes to return in the timeline (1 to 25, default 12).',
            },
            direction: {
                type: 'STRING',
                description: 'Traversal direction: "both" (default), "forward" (chronological effects), or "backward" (root causes).',
            },
        },
        required: ['query'],
    },
};
function clampClean(raw = '', maxLen = 280) {
    return String(raw ?? '')
        .replace(/\p{Cf}/gu, '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function stableHash32(str = '') {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const s = String(str || '');
    for (let i = 0; i < s.length; i += 1) {
        const ch = s.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
function tokenizeSemantic(text = '', maxTokens = 28) {
    const words = splitLexWords(clampClean(text, 800).toLowerCase());
    const out = [];
    const seen = new Set();
    for (const w of words) {
        if (SEARCH_STOPWORDS.has(w))
            continue;
        if (w.length < 2 && !/\d/.test(w))
            continue;
        if (seen.has(w))
            continue;
        seen.add(w);
        out.push(w);
        if (out.length >= maxTokens)
            break;
    }
    return out;
}
export function formatIsoDateUtc(ms = 0) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0)
        return '';
    try {
        return new Date(n).toISOString().slice(0, 10);
    }
    catch {
        return '';
    }
}
export function parseDurationMsFromText(text = '', explicitDurationMs = 0) {
    const explicit = Number(explicitDurationMs);
    if (Number.isFinite(explicit) && explicit > 0) {
        return Math.trunc(explicit);
    }
    const s = String(text || '');
    if (!s)
        return 0;
    let totalMs = 0;
    const hourMatches = s.matchAll(/\b(\d{1,2}(?:\.\d+)?)\s*(?:hr|hrs|hour|hours|h)\b/gi);
    for (const m of hourMatches) {
        const v = Number(m[1]);
        if (Number.isFinite(v) && v > 0 && v <= 24)
            totalMs += Math.round(v * 3_600_000);
    }
    const minMatches = s.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:mins?|minutes?|m)\b/gi);
    for (const m of minMatches) {
        const v = Number(m[1]);
        if (Number.isFinite(v) && v > 0 && v <= 600)
            totalMs += Math.round(v * 60_000);
    }
    const secMatches = s.matchAll(/\b(\d{1,4})\s*(?:secs?|seconds?|s)\b/gi);
    for (const m of secMatches) {
        const v = Number(m[1]);
        if (Number.isFinite(v) && v > 0 && v <= 3600)
            totalMs += Math.round(v * 1000);
    }
    return totalMs;
}
function formatCompactDuration(ms = 0) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0)
        return '';
    if (n < 60_000)
        return `${Math.max(1, Math.round(n / 1000))}s`;
    const mins = Math.round(n / 60_000);
    if (mins < 60)
        return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}
export function extractOutcomeAndMetric(text = '', rawMeta = {}) {
    const s = String(text || '');
    const meta = rawMeta && typeof rawMeta === 'object' ? rawMeta : {};
    let metricValue = null;
    let metricUnit = '';
    const explicitMetric = Number(meta.metricValue ?? meta.accuracyPct ?? meta.accuracy ?? meta.scorePct);
    const explicitUnit = String(meta.metricUnit || '%');
    if (Number.isFinite(explicitMetric) &&
        explicitMetric >= 0 &&
        (explicitUnit !== '%' || explicitMetric <= 100)) {
        metricValue = Number(explicitMetric.toFixed(1));
        metricUnit = explicitUnit;
    }
    else {
        const pctMatch = s.match(/\b(?:accuracy|score|scored|pct|accuracyPct)\s*[:=]?\s*(\d{1,3}(?:\.\d+)?)\s*%/i) ||
            s.match(/\b(\d{1,3}(?:\.\d+)?)\s*%/);
        if (pctMatch) {
            const val = Number(pctMatch[1]);
            if (Number.isFinite(val) && val >= 0 && val <= 100) {
                metricValue = Number(val.toFixed(1));
                metricUnit = '%';
            }
        }
        else {
            const fracMatch = s.match(/\b(?:score|scored|marks|correct|solved|got)\s*[:=]?\s*(\d{1,3})\s*\/\s*(\d{1,3})\b/i);
            if (fracMatch) {
                const num = Number(fracMatch[1]);
                const den = Number(fracMatch[2]);
                if (den > 0 && num <= den && den >= 5) {
                    metricValue = Number(((num / den) * 100).toFixed(1));
                    metricUnit = '%';
                }
            }
        }
    }
    const explicitTag = String(meta.outcomeTag || meta.outcome || '').trim().toUpperCase();
    if (REMEM_OUTCOME_TAGS.includes(explicitTag)) {
        return { outcomeTag: explicitTag, metricValue, metricUnit };
    }
    const low = s.toLowerCase();
    let outcomeTag = 'NEUTRAL';
    if (/\b(?:resolved|eliminated|fixed|mastered|crushed|zero\s+errors?|cleared\s+trap)\b/i.test(low)) {
        outcomeTag = /\bcrushed\b/i.test(low) ? 'CRUSHED' : 'RESOLVED';
    }
    else if (/\b(?:improved|rebounded|recovered|gain(?:ed)?|rose|jumped|better\s+accuracy)\b/i.test(low)) {
        outcomeTag = 'IMPROVED';
    }
    else if (/\b(?:recurred|reappeared|persisted|repeated|again\s+missed|still\s+failing)\b/i.test(low)) {
        outcomeTag = 'RECURRED';
    }
    else if (/\b(?:dip(?:ped)?|dropped|regressed|declined|fell|slipped|spiked|bottleneck)\b/i.test(low)) {
        outcomeTag = /\bdip(?:ped)?|dropped|regressed|declined\b/i.test(low) ? 'REGRESSED' : 'BOTTLENECK';
    }
    else if (/\b(?:error:|trap|mistake|miscalculation|inversion|wrong)\b/i.test(low)) {
        outcomeTag = 'BOTTLENECK';
    }
    else if (/\b(?:action:|drill|remediat|practice|speed)\b/i.test(low)) {
        outcomeTag = 'SPEED_DRILL';
    }
    else if (metricValue !== null && metricUnit === '%') {
        if (metricValue >= 85)
            outcomeTag = 'CRUSHED';
        else if (metricValue >= 70)
            outcomeTag = 'SPEED_DRILL';
        else
            outcomeTag = 'BOTTLENECK';
    }
    return { outcomeTag, metricValue, metricUnit };
}
export function buildTimeAwareEpisodeGist(episode = {}) {
    const ep = episode && typeof episode === 'object' ? episode : {};
    const occurredAtMs = Math.max(0, Number(ep.occurredAtMs ?? ep.occurred_at_ms) || 0);
    const eventDateIso = String(ep.eventDateIso || ep.event_date_iso || formatIsoDateUtc(occurredAtMs) || 'undated');
    const title = clampClean(ep.title || '', 100);
    const summary = clampClean(ep.summary || '', 300);
    const durationMs = parseDurationMsFromText(`${title} ${summary}`, ep.durationMs ?? ep.duration_ms);
    const { outcomeTag, metricValue, metricUnit } = extractOutcomeAndMetric(`${title} ${summary}`, {
        outcomeTag: ep.outcomeTag ?? ep.outcome_tag,
        metricValue: ep.metricValue ?? ep.metric_value,
    });
    const badges = [];
    if (outcomeTag && outcomeTag !== 'NEUTRAL')
        badges.push(outcomeTag);
    if (metricValue !== null)
        badges.push(`${metricValue}${metricUnit || '%'}`);
    const durLabel = formatCompactDuration(durationMs);
    if (durLabel)
        badges.push(durLabel);
    const badgeTxt = badges.length ? ` (${badges.join(' · ')})` : '';
    const body = title && !summary.toLowerCase().includes(title.toLowerCase())
        ? `${title}: ${summary}`
        : (summary || title || 'Episodic event');
    const gistText = clampClean(`[${eventDateIso}]${badgeTxt} ${body}`, 320);
    return {
        episodeId: String(ep.id || ep.episodeId || ep.episode_id || ''),
        eventDateIso,
        occurredAtMs,
        durationMs,
        outcomeTag,
        metricValue,
        metricUnit,
        gistText,
    };
}
function makeFactId(episodeId, subjectKey, predicate, objectKey) {
    return `fact-${stableHash32(`${episodeId}|${subjectKey}|${predicate}|${objectKey}`)}`;
}
export function extractAtomicFactsFromEpisode(episode = {}, { entities = [], edges = [] } = {}) {
    const ep = episode && typeof episode === 'object' ? episode : {};
    const episodeId = String(ep.id || ep.episodeId || ep.episode_id || '').trim();
    const summary = clampClean(ep.summary || '', 360);
    if (!episodeId || !summary)
        return [];
    const gist = buildTimeAwareEpisodeGist(ep);
    const occurredAtMs = gist.occurredAtMs;
    const taintStatus = String(ep.taintStatus || ep.taint_status || 'approved') === 'quarantined' ? 'quarantined' : 'approved';
    const entityKeys = Array.isArray(ep.entityKeys) ? ep.entityKeys.filter(Boolean) : [];
    const entByKey = new Map();
    for (const ent of Array.isArray(entities) ? entities : []) {
        if (ent?.key)
            entByKey.set(ent.key, ent);
    }
    const labelFor = (key = '') => {
        const found = entByKey.get(key);
        if (found?.label)
            return found.label;
        const colon = String(key).indexOf(':');
        return (colon >= 0 ? key.slice(colon + 1) : key).replace(/_/g, ' ');
    };
    const facts = [];
    const seen = new Set();
    const pushFact = ({ subjectKey = '', subjectLabel = '', predicate = 'observed_in', objectKey = '', objectLabel = '', factText = '', confidence = 0.85, }) => {
        const sKey = clampClean(subjectKey || `episode:${episodeId}`, 96);
        const oKey = clampClean(objectKey || `state:${gist.outcomeTag.toLowerCase()}`, 96);
        const pred = clampClean(predicate, 48).toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'observed_in';
        const id = makeFactId(episodeId, sKey, pred, oKey);
        if (seen.has(id))
            return;
        seen.add(id);
        facts.push({
            id,
            episodeId,
            subjectKey: sKey,
            subjectLabel: clampClean(subjectLabel || labelFor(sKey), 96),
            predicate: pred,
            objectKey: oKey,
            objectLabel: clampClean(objectLabel || labelFor(oKey), 120),
            factText: clampClean(factText || `[${gist.eventDateIso}] ${subjectLabel || labelFor(sKey)} ${pred.replace(/_/g, ' ')} ${objectLabel || labelFor(oKey)}`, 260),
            occurredAtMs,
            validFromMs: occurredAtMs,
            validToMs: null,
            durationMs: gist.durationMs,
            outcomeTag: gist.outcomeTag,
            metricValue: gist.metricValue,
            confidence: Number(Math.max(0.1, Math.min(1.0, confidence)).toFixed(3)),
            taintStatus,
        });
    };
    const epKeySet = new Set(entityKeys);
    for (const ed of Array.isArray(edges) ? edges : []) {
        if (!ed?.fromKey || !ed?.toKey)
            continue;
        if (epKeySet.has(ed.fromKey) || epKeySet.has(ed.toKey)) {
            pushFact({
                subjectKey: ed.fromKey,
                subjectLabel: labelFor(ed.fromKey),
                predicate: ed.relation || 'relates_to',
                objectKey: ed.toKey,
                objectLabel: labelFor(ed.toKey),
                confidence: 0.92,
            });
        }
    }
    const topics = entityKeys.filter((k) => k.startsWith('topic:'));
    const mistakes = entityKeys.filter((k) => k.startsWith('mistake_pattern:'));
    const exams = entityKeys.filter((k) => k.startsWith('exam_event:'));
    const routines = entityKeys.filter((k) => k.startsWith('routine:') || k.startsWith('document:'));
    for (const t of topics) {
        for (const m of mistakes) {
            pushFact({
                subjectKey: t,
                subjectLabel: labelFor(t),
                predicate: 'exhibits_error',
                objectKey: m,
                objectLabel: labelFor(m),
                confidence: 0.9,
            });
        }
        for (const ex of exams) {
            pushFact({
                subjectKey: ex,
                subjectLabel: labelFor(ex),
                predicate: gist.outcomeTag === 'IMPROVED' || gist.outcomeTag === 'RESOLVED' || gist.outcomeTag === 'CRUSHED'
                    ? 'improved_on_topic'
                    : 'tested_topic',
                objectKey: t,
                objectLabel: labelFor(t),
                confidence: 0.88,
            });
        }
    }
    const errMatch = summary.match(/\bError\s*:\s*([^.(;\n]+)/i);
    if (errMatch) {
        const errTxt = clampClean(errMatch[1], 100);
        const subj = topics[0] || exams[0] || `episode:${episodeId}`;
        pushFact({
            subjectKey: subj,
            predicate: 'exhibited_error',
            objectKey: `mistake_pattern:${errTxt.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
            objectLabel: errTxt,
            factText: `[${gist.eventDateIso}] ${labelFor(subj)} exhibited error: ${errTxt}`,
            confidence: 0.91,
        });
    }
    const actMatch = summary.match(/\b(?:Action|Drill|Remediation|Fix)\s*:\s*([^)\n]+)/i);
    if (actMatch) {
        const actTxt = clampClean(actMatch[1], 110);
        const target = mistakes[0] || topics[0] || `episode:${episodeId}`;
        pushFact({
            subjectKey: routines[0] || `episode:${episodeId}`,
            subjectLabel: routines[0] ? labelFor(routines[0]) : (clampClean(ep.title || 'Remediation', 64)),
            predicate: 'remediated',
            objectKey: target,
            objectLabel: labelFor(target),
            factText: `[${gist.eventDateIso}] Applied action "${actTxt}" targeting ${labelFor(target)}`,
            confidence: 0.89,
        });
    }
    const weakMatch = summary.match(/\bweakest\s*:\s*([^)\n]+)/i);
    if (weakMatch) {
        const wk = clampClean(weakMatch[1], 80);
        pushFact({
            subjectKey: exams[0] || `episode:${episodeId}`,
            predicate: 'weakest_area',
            objectKey: `topic:${wk.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
            objectLabel: wk,
            factText: `[${gist.eventDateIso}] ${clampClean(ep.title || 'Mock', 60)} weakest area: ${wk}`,
            confidence: 0.88,
        });
    }
    const causalMatch = summary.match(/(.{4,80}?)\s+\b(?:caused\s+by|due\s+to|because\s+of|triggered\s+by)\b\s+(.{4,90})/i);
    if (causalMatch) {
        const effect = clampClean(causalMatch[1], 80);
        const cause = clampClean(causalMatch[2], 80);
        pushFact({
            subjectKey: `cause:${stableHash32(cause).slice(0, 8)}`,
            subjectLabel: cause,
            predicate: 'caused',
            objectKey: `effect:${stableHash32(effect).slice(0, 8)}`,
            objectLabel: effect,
            factText: `[${gist.eventDateIso}] "${cause}" caused "${effect}"`,
            confidence: 0.84,
        });
    }
    if (gist.metricValue !== null) {
        const subj = exams[0] || topics[0] || `episode:${episodeId}`;
        pushFact({
            subjectKey: subj,
            subjectLabel: labelFor(subj),
            predicate: 'recorded_metric',
            objectKey: `metric:${gist.metricValue}`,
            objectLabel: `${gist.metricValue}${gist.metricUnit || '%'} (${gist.outcomeTag})`,
            factText: `[${gist.eventDateIso}] ${labelFor(subj)} recorded ${gist.metricValue}${gist.metricUnit || '%'} [${gist.outcomeTag}]`,
            confidence: 0.9,
        });
    }
    if (facts.length === 0) {
        const anchor = entityKeys[0] || `episode:${episodeId}`;
        pushFact({
            subjectKey: anchor,
            subjectLabel: labelFor(anchor),
            predicate: `state_${gist.outcomeTag.toLowerCase()}`,
            objectKey: `episode:${episodeId}`,
            objectLabel: clampClean(ep.title || summary, 96),
            factText: gist.gistText,
            confidence: 0.78,
        });
    }
    return facts;
}
function getEpisodeTopicAndMistakeTokens(ep = {}) {
    const keys = Array.isArray(ep.entityKeys) ? ep.entityKeys : [];
    const textTokens = tokenizeSemantic(`${ep.title || ''} ${ep.summary || ''}`, 16);
    return {
        entitySet: new Set(keys.filter(Boolean)),
        tokenSet: new Set(textTokens),
    };
}
function isErrorOrDipOutcome(tag = '') {
    return tag === 'BOTTLENECK' || tag === 'REGRESSED' || tag === 'RECURRED';
}
function isImprovementOutcome(tag = '') {
    return tag === 'IMPROVED' || tag === 'RESOLVED' || tag === 'CRUSHED' || tag === 'SPEED_DRILL';
}
export function buildTemporalCausalLinksForEpisodes(episodes = [], { maxSpanDays = 180 } = {}) {
    const approved = (Array.isArray(episodes) ? episodes : [])
        .filter((ep) => ep && (ep.id || ep.episodeId) && String(ep.taintStatus || 'approved') !== 'quarantined')
        .map((ep) => {
        const id = String(ep.id || ep.episodeId);
        const gist = buildTimeAwareEpisodeGist(ep);
        const { entitySet, tokenSet } = getEpisodeTopicAndMistakeTokens(ep);
        return {
            id,
            occurredAtMs: gist.occurredAtMs,
            outcomeTag: gist.outcomeTag,
            metricValue: gist.metricValue,
            title: clampClean(ep.title || '', 100),
            summary: clampClean(ep.summary || '', 300),
            sourceKind: String(ep.sourceKind || 'chat'),
            entitySet,
            tokenSet,
        };
    })
        .sort((a, b) => a.occurredAtMs - b.occurredAtMs || a.id.localeCompare(b.id));
    if (approved.length < 2)
        return [];
    const links = [];
    const seen = new Set();
    const maxSpanMs = Math.max(DAY_MS, Number(maxSpanDays) * DAY_MS);
    const addLink = ({ fromEpisodeId, toEpisodeId, relation, weight = 1.0, deltaMs = 0, sharedEntities = [], rationale = '', }) => {
        if (!fromEpisodeId || !toEpisodeId || fromEpisodeId === toEpisodeId)
            return;
        const key = `${fromEpisodeId}|${relation}|${toEpisodeId}`;
        if (seen.has(key))
            return;
        seen.add(key);
        links.push({
            linkId: `lnk-${stableHash32(key)}`,
            fromEpisodeId,
            toEpisodeId,
            relation,
            weight: Number(Math.max(0.1, Math.min(5.0, weight)).toFixed(3)),
            deltaMs: Math.max(0, Math.trunc(deltaMs)),
            deltaDays: Number((Math.max(0, deltaMs) / DAY_MS).toFixed(2)),
            sharedEntities: sharedEntities.slice(0, 8),
            rationale: clampClean(rationale, 180),
        });
    };
    const byEntity = new Map();
    for (const ep of approved) {
        for (const ek of ep.entitySet) {
            if (!byEntity.has(ek))
                byEntity.set(ek, []);
            byEntity.get(ek).push(ep);
        }
    }
    for (const [ek, chain] of byEntity.entries()) {
        for (let i = 0; i + 1 < chain.length; i += 1) {
            const a = chain[i];
            const b = chain[i + 1];
            const deltaMs = Math.max(0, b.occurredAtMs - a.occurredAtMs);
            if (deltaMs > maxSpanMs)
                continue;
            const shared = Array.from(a.entitySet).filter((x) => b.entitySet.has(x));
            const sharedMistake = shared.some((x) => x.startsWith('mistake_pattern:'));
            const deltaDays = (deltaMs / DAY_MS).toFixed(1);
            addLink({
                fromEpisodeId: a.id,
                toEpisodeId: b.id,
                relation: REMEM_CAUSAL_RELATIONS.PRECEDES,
                weight: 1.0 + Math.min(1.0, shared.length * 0.35),
                deltaMs,
                sharedEntities: shared,
                rationale: `Chronological successor on ${ek} (+${deltaDays}d)`,
            });
            if (sharedMistake && isErrorOrDipOutcome(a.outcomeTag) && isErrorOrDipOutcome(b.outcomeTag)) {
                addLink({
                    fromEpisodeId: a.id,
                    toEpisodeId: b.id,
                    relation: REMEM_CAUSAL_RELATIONS.RECURS_AS,
                    weight: 1.6,
                    deltaMs,
                    sharedEntities: shared,
                    rationale: `Mistake pattern "${ek}" recurred after ${deltaDays}d`,
                });
            }
            if (isErrorOrDipOutcome(a.outcomeTag) &&
                (b.sourceKind === 'tracker' || /mock|exam/i.test(b.title)) &&
                isErrorOrDipOutcome(b.outcomeTag)) {
                addLink({
                    fromEpisodeId: a.id,
                    toEpisodeId: b.id,
                    relation: REMEM_CAUSAL_RELATIONS.CAUSES,
                    weight: 1.5,
                    deltaMs,
                    sharedEntities: shared,
                    rationale: `Unresolved weakness on ${ek} contributed to subsequent dip`,
                });
            }
            const metricImproved = a.metricValue !== null && b.metricValue !== null && b.metricValue >= a.metricValue + 5;
            if (isErrorOrDipOutcome(a.outcomeTag) && (isImprovementOutcome(b.outcomeTag) || metricImproved)) {
                addLink({
                    fromEpisodeId: b.id,
                    toEpisodeId: a.id,
                    relation: REMEM_CAUSAL_RELATIONS.REMEDIATES,
                    weight: metricImproved ? 2.1 : 1.7,
                    deltaMs,
                    sharedEntities: shared,
                    rationale: metricImproved
                        ? `Improved ${ek} from ${a.metricValue}% to ${b.metricValue}% (+${deltaDays}d)`
                        : `Addressed/mitigated ${ek} (${a.outcomeTag} -> ${b.outcomeTag})`,
                });
            }
            if (a.outcomeTag !== b.outcomeTag ||
                (a.metricValue !== null && b.metricValue !== null && Math.abs(b.metricValue - a.metricValue) >= 3)) {
                addLink({
                    fromEpisodeId: a.id,
                    toEpisodeId: b.id,
                    relation: REMEM_CAUSAL_RELATIONS.EVOLVES_INTO,
                    weight: 1.4,
                    deltaMs,
                    sharedEntities: shared,
                    rationale: `${ek} state transitioned ${a.outcomeTag} -> ${b.outcomeTag}`,
                });
            }
        }
    }
    for (let i = 0; i < approved.length; i += 1) {
        const a = approved[i];
        let bridgesAdded = 0;
        for (let j = i + 1; j < approved.length && bridgesAdded < 2; j += 1) {
            const b = approved[j];
            const deltaMs = Math.max(0, b.occurredAtMs - a.occurredAtMs);
            if (deltaMs > maxSpanMs)
                break;
            const sharedEnts = Array.from(a.entitySet).filter((x) => b.entitySet.has(x));
            if (sharedEnts.length > 0)
                continue;
            let tokOverlap = 0;
            for (const tok of a.tokenSet) {
                if (b.tokenSet.has(tok))
                    tokOverlap += 1;
            }
            if (tokOverlap < 3)
                continue;
            bridgesAdded += 1;
            const metricImproved = a.metricValue !== null && b.metricValue !== null && b.metricValue >= a.metricValue + 5;
            if (isErrorOrDipOutcome(a.outcomeTag) && (isImprovementOutcome(b.outcomeTag) || metricImproved)) {
                addLink({
                    fromEpisodeId: b.id,
                    toEpisodeId: a.id,
                    relation: REMEM_CAUSAL_RELATIONS.REMEDIATES,
                    weight: 1.35,
                    deltaMs,
                    rationale: `Remediated related pattern (${tokOverlap} shared concepts)`,
                });
            }
            else {
                addLink({
                    fromEpisodeId: a.id,
                    toEpisodeId: b.id,
                    relation: REMEM_CAUSAL_RELATIONS.PRECEDES,
                    weight: 0.85,
                    deltaMs,
                    rationale: `Thematic temporal progression (${tokOverlap} shared concepts)`,
                });
            }
        }
    }
    return links;
}
export function analyzeRememQuery(query = '', opts = {}) {
    const q = clampClean(query, 500);
    const low = q.toLowerCase();
    const needsTemporalOrder = /\b(?:timeline|chronolog\w*|sequence|order|before|after|first|latest|initially|then|across\s+mocks?|over\s+time|evolv\w*|progression|history|trajector\w*|dates?)\b/i.test(low);
    const needsDuration = /\b(?:how\s+long|duration|persist\w*|lasted|span|days?|weeks?|months?|between\s+.+\s+and)\b/i.test(low);
    const needsCausality = /\b(?:why|caus\w*|led\s+to|trigger\w*|reason|root\s+cause|fix(?:ed)?|resolv\w*|remediat\w*|what\s+helped|improv\w*|regress\w*|effect|impact)\b/i.test(low);
    let direction = String(opts?.direction || '').toLowerCase();
    if (!['forward', 'backward', 'both'].includes(direction)) {
        if (/\b(?:why|cause|root\s+cause|triggered|before)\b/i.test(low) && !/\b(?:after|fixed|resolved|evolv\w*)\b/i.test(low)) {
            direction = 'backward';
        }
        else if (/\b(?:after|next|led\s+to|evolv\w*|resolved)\b/i.test(low) && !/\b(?:why|before)\b/i.test(low)) {
            direction = 'forward';
        }
        else {
            direction = 'both';
        }
    }
    const explicitMultiHop = opts?.multiHop === true;
    const shouldActivateMultiHop = explicitMultiHop || needsTemporalOrder || needsDuration || needsCausality;
    return {
        query: q,
        tokens: tokenizeSemantic(`${q} ${opts?.topicScope || ''}`, 24),
        needsTemporalOrder,
        needsDuration,
        needsCausality,
        shouldActivateMultiHop,
        direction,
    };
}
function initRememRetrievalState(opts = {}) {
    const { query = '', topicScope = '', entityKey = '', episodes = [], entities = [], facts = [], causalLinks = [], queryVec = null, startMs = 0, endMs = null, maxHops = 4, limitEpisodes = 12, direction = 'both', includeQuarantined = false, nowMs = Date.now(), } = opts || {};
    const queryProfile = analyzeRememQuery(query, { topicScope, direction, multiHop: true });
    const hopCap = Math.max(1, Math.min(6, Number(maxHops) || 4));
    const epLimit = Math.max(1, Math.min(25, Number(limitEpisodes) || 12));
    const cleanEntityKey = String(entityKey || '').trim().toLowerCase();
    const cleanTopic = clampClean(topicScope, 100).toLowerCase();
    const eligibleEpisodes = [];
    const epById = new Map();
    for (const raw of Array.isArray(episodes) ? episodes : []) {
        if (!raw)
            continue;
        const id = String(raw.id || raw.episodeId || raw.episode_id || '');
        if (!id)
            continue;
        const taint = String(raw.taintStatus || raw.taint_status || 'approved');
        if (!includeQuarantined && (taint === 'quarantined' || raw.provenanceVerified === false)) {
            continue;
        }
        const occ = Number(raw.occurredAtMs ?? raw.occurred_at_ms ?? 0);
        if (Number(startMs) > 0 && occ < Number(startMs))
            continue;
        if (endMs !== null && endMs !== undefined && Number(endMs) > 0 && occ > Number(endMs))
            continue;
        const gist = buildTimeAwareEpisodeGist(raw);
        const norm = {
            ...raw,
            id,
            occurredAtMs: occ,
            eventDateIso: gist.eventDateIso,
            durationMs: gist.durationMs,
            outcomeTag: gist.outcomeTag,
            metricValue: gist.metricValue,
            metricUnit: gist.metricUnit,
            gistText: String(raw.gistText || raw.gist_text || gist.gistText),
            entityKeys: Array.isArray(raw.entityKeys) ? raw.entityKeys : [],
            taintStatus: taint,
        };
        eligibleEpisodes.push(norm);
        epById.set(id, norm);
    }
    if (!eligibleEpisodes.length) {
        return {
            emptyResult: {
                queryProfile,
                stopReason: 'no_eligible_episodes',
                hopsExecuted: 0,
                timeline: [],
                causalChains: [],
                facts: [],
                entities: [],
                durationMetrics: {
                    firstSeenMs: 0,
                    lastSeenMs: 0,
                    firstDateIso: '',
                    lastDateIso: '',
                    totalSpanMs: 0,
                    totalSpanDays: 0,
                    activeStudyDurationMs: 0,
                    activeStudyDurationLabel: '',
                    episodeCount: 0,
                    recurrenceCount: 0,
                    resolutionGapDays: null,
                },
                trajectory: {
                    status: 'empty',
                    outcomeSequence: [],
                    metricProgression: [],
                    metricDelta: null,
                    summary: 'No matching episodic timeline events found.',
                },
                reasoningTrace: [],
                contextText: '',
                nowMs,
            },
        };
    }
    const eligibleFacts = (Array.isArray(facts) ? facts : []).filter((f) => f && epById.has(String(f.episodeId || f.episode_id || '')) && (includeQuarantined || f.taintStatus !== 'quarantined'));
    const factsByEp = new Map();
    const epsByFactEntity = new Map();
    for (const f of eligibleFacts) {
        const eid = String(f.episodeId || f.episode_id);
        if (!factsByEp.has(eid))
            factsByEp.set(eid, []);
        factsByEp.get(eid).push(f);
        for (const k of [f.subjectKey, f.objectKey]) {
            if (!k)
                continue;
            if (!epsByFactEntity.has(k))
                epsByFactEntity.set(k, new Set());
            epsByFactEntity.get(k).add(eid);
        }
    }
    const rawLinks = Array.isArray(causalLinks) && causalLinks.length > 0
        ? causalLinks
        : buildTemporalCausalLinksForEpisodes(eligibleEpisodes);
    const activeLinks = rawLinks.filter((l) => l && epById.has(l.fromEpisodeId) && epById.has(l.toEpisodeId));
    const outLinks = new Map();
    const inLinks = new Map();
    for (const lnk of activeLinks) {
        if (!outLinks.has(lnk.fromEpisodeId))
            outLinks.set(lnk.fromEpisodeId, []);
        outLinks.get(lnk.fromEpisodeId).push(lnk);
        if (!inLinks.has(lnk.toEpisodeId))
            inLinks.set(lnk.toEpisodeId, []);
        inLinks.get(lnk.toEpisodeId).push(lnk);
    }
    const epsByEntity = new Map();
    for (const ep of eligibleEpisodes) {
        for (const ek of ep.entityKeys) {
            if (!epsByEntity.has(ek))
                epsByEntity.set(ek, new Set());
            epsByEntity.get(ek).add(ep.id);
        }
    }
    const scoreEpisodeSeed = (ep) => {
        const epFacts = factsByEp.get(ep.id) || [];
        const hay = `${ep.title || ''} ${ep.summary || ''} ${ep.gistText || ''} ${ep.entityKeys.join(' ')} ${epFacts.map((f) => f.factText).join(' ')}`.toLowerCase();
        let lexHits = 0;
        for (const tok of queryProfile.tokens) {
            if (hay.includes(tok))
                lexHits += 1;
        }
        const entityMatch = cleanEntityKey && ep.entityKeys.some((k) => k.toLowerCase() === cleanEntityKey) ? 2.4 : 0;
        const topicMatch = cleanTopic && hay.includes(cleanTopic) ? 0.55 : 0;
        let vecSim = 0;
        if (queryVec && ep.floatVec) {
            vecSim = Math.max(0, dotFloat(queryVec, ep.floatVec));
        }
        else if (Number(ep.vecScore) > 0) {
            vecSim = Number(ep.vecScore);
        }
        const sal = Number(ep.salience || 0.65);
        const total = lexHits * 0.48 + entityMatch + topicMatch + vecSim * 1.1 + sal * 0.35;
        return {
            lexHits,
            entityMatch,
            topicMatch,
            vecSim,
            score: Number(total.toFixed(4)),
        };
    };
    const rankedSeeds = eligibleEpisodes
        .map((ep) => ({ ep, ...scoreEpisodeSeed(ep) }))
        .filter((x) => x.lexHits > 0 || x.entityMatch > 0 || x.topicMatch > 0 || x.vecSim > 0.25 || !queryProfile.tokens.length)
        .sort((a, b) => b.score - a.score || b.ep.occurredAtMs - a.ep.occurredAtMs);
    const seedPool = (rankedSeeds.length
        ? rankedSeeds
        : eligibleEpisodes.map((ep) => ({ ep, ...scoreEpisodeSeed(ep) })).sort((a, b) => b.score - a.score)).slice(0, Math.min(2, epLimit));
    const visited = new Map();
    for (const s of seedPool) {
        visited.set(s.ep.id, {
            ep: s.ep,
            hopFound: 1,
            discoveryRelation: 'SEED_MATCH',
            viaEpisodeId: '',
            score: s.score,
        });
    }
    return {
        emptyResult: null,
        queryProfile,
        hopCap,
        epLimit,
        cleanTopic,
        epById,
        entities,
        factsByEp,
        epsByFactEntity,
        epsByEntity,
        activeLinks,
        outLinks,
        inLinks,
        scoreEpisodeSeed,
        visited,
        discoveredEdges: [],
        seenEdgeIds: new Set(),
        reasoningTrace: [
            {
                hop: 1,
                action: 'seed_retrieval',
                discoveredEpisodeIds: seedPool.map((s) => s.ep.id),
                rationale: `Anchored on ${seedPool.length} initial episode(s) matching query/entity cues.`,
            },
        ],
        nowMs,
    };
}
function collectFrontierForHop(state) {
    const { queryProfile, cleanTopic, epById, factsByEp, epsByFactEntity, epsByEntity, outLinks, inLinks, scoreEpisodeSeed, visited, } = state;
    const candidates = new Map();
    const considerCandidate = (targetId, relation, viaId, baseWeight, linkObj = null) => {
        if (!targetId || visited.has(targetId))
            return;
        const targetEp = epById.get(targetId);
        if (!targetEp)
            return;
        const seedInfo = scoreEpisodeSeed(targetEp);
        const viaObj = visited.get(viaId)?.ep;
        const sharedEntCount = viaObj
            ? viaObj.entityKeys.filter((k) => targetEp.entityKeys.includes(k)).length
            : 0;
        const causalBonus = relation === REMEM_CAUSAL_RELATIONS.REMEDIATES ||
            relation === REMEM_CAUSAL_RELATIONS.CAUSES ||
            relation === REMEM_CAUSAL_RELATIONS.RECURS_AS ||
            relation === REMEM_CAUSAL_RELATIONS.EVOLVES_INTO
            ? 0.55
            : 0.25;
        const axisBonus = (queryProfile.needsCausality && (relation === 'REMEDIATES' || relation === 'CAUSES')) ||
            (queryProfile.needsTemporalOrder && (relation === 'PRECEDES' || relation === 'EVOLVES_INTO'))
            ? 0.35
            : 0;
        const utility = Number((baseWeight * 0.45 + seedInfo.score * 0.65 + Math.min(0.8, sharedEntCount * 0.35) + causalBonus + axisBonus).toFixed(4));
        const prev = candidates.get(targetId);
        if (!prev || utility > prev.utility) {
            candidates.set(targetId, {
                ep: targetEp,
                relation,
                viaEpisodeId: viaId,
                link: linkObj,
                utility,
            });
        }
    };
    for (const [vid, vEntry] of visited.entries()) {
        if (queryProfile.direction !== 'backward') {
            for (const lnk of outLinks.get(vid) || []) {
                considerCandidate(lnk.toEpisodeId, lnk.relation, vid, lnk.weight, lnk);
            }
            for (const lnk of inLinks.get(vid) || []) {
                if (lnk.relation === REMEM_CAUSAL_RELATIONS.REMEDIATES) {
                    considerCandidate(lnk.fromEpisodeId, lnk.relation, vid, lnk.weight, lnk);
                }
            }
        }
        if (queryProfile.direction !== 'forward') {
            for (const lnk of inLinks.get(vid) || []) {
                if (lnk.relation !== REMEM_CAUSAL_RELATIONS.REMEDIATES) {
                    considerCandidate(lnk.fromEpisodeId, lnk.relation, vid, lnk.weight, lnk);
                }
            }
            for (const lnk of outLinks.get(vid) || []) {
                if (lnk.relation === REMEM_CAUSAL_RELATIONS.REMEDIATES) {
                    considerCandidate(lnk.toEpisodeId, lnk.relation, vid, lnk.weight, lnk);
                }
            }
        }
        for (const ek of vEntry.ep.entityKeys) {
            if (cleanTopic && !ek.toLowerCase().includes(cleanTopic) && !ek.startsWith('mistake_pattern:'))
                continue;
            for (const peerId of epsByEntity.get(ek) || []) {
                considerCandidate(peerId, 'SHARED_ENTITY', vid, 0.9, null);
            }
        }
        for (const f of factsByEp.get(vid) || []) {
            for (const k of [f.subjectKey, f.objectKey]) {
                if (!k || k.startsWith('metric:') || k.startsWith('episode:'))
                    continue;
                for (const peerId of epsByFactEntity.get(k) || []) {
                    considerCandidate(peerId, `FACT_BRIDGE:${f.predicate}`, vid, 0.95, null);
                }
            }
        }
    }
    return Array.from(candidates.values()).sort((a, b) => b.utility - a.utility || a.ep.occurredAtMs - b.ep.occurredAtMs);
}
function commitFrontierHop(state, hop, rankedFrontier, agenticRationale = '') {
    const remainingSlots = Math.max(1, state.epLimit - state.visited.size);
    const picked = rankedFrontier.slice(0, Math.min(remainingSlots, 4));
    if (!picked.length)
        return false;
    for (const p of picked) {
        state.visited.set(p.ep.id, {
            ep: p.ep,
            hopFound: hop,
            discoveryRelation: p.relation,
            viaEpisodeId: p.viaEpisodeId,
            score: p.utility,
        });
        if (p.link && !state.seenEdgeIds.has(p.link.linkId)) {
            state.seenEdgeIds.add(p.link.linkId);
            state.discoveredEdges.push(p.link);
        }
    }
    state.reasoningTrace.push({
        hop,
        action: picked.some((p) => p.relation === 'REMEDIATES' || p.relation === 'CAUSES')
            ? 'causal_temporal_expand'
            : 'temporal_entity_expand',
        discoveredEpisodeIds: picked.map((p) => p.ep.id),
        relations: Array.from(new Set(picked.map((p) => p.relation))),
        rationale: agenticRationale ||
            `Expanded ${picked.length} connected episode(s) via ${Array.from(new Set(picked.map((p) => p.relation))).join(', ')}.`,
    });
    return true;
}
function finalizeRememResult(state, stopReason) {
    const { queryProfile, epById, entities, factsByEp, activeLinks, visited, discoveredEdges, seenEdgeIds, reasoningTrace, nowMs, } = state;
    const orderedVisited = Array.from(visited.values()).sort((a, b) => a.ep.occurredAtMs - b.ep.occurredAtMs || a.ep.id.localeCompare(b.ep.id));
    const timelineIds = new Set(orderedVisited.map((v) => v.ep.id));
    for (const lnk of activeLinks) {
        if (timelineIds.has(lnk.fromEpisodeId) && timelineIds.has(lnk.toEpisodeId) && !seenEdgeIds.has(lnk.linkId)) {
            seenEdgeIds.add(lnk.linkId);
            discoveredEdges.push(lnk);
        }
    }
    discoveredEdges.sort((a, b) => {
        const ta = epById.get(a.fromEpisodeId)?.occurredAtMs || 0;
        const tb = epById.get(b.fromEpisodeId)?.occurredAtMs || 0;
        return ta - tb;
    });
    const timeline = orderedVisited.map((v, idx) => {
        const prev = idx > 0 ? orderedVisited[idx - 1].ep : null;
        const gapFromPrevMs = prev ? Math.max(0, v.ep.occurredAtMs - prev.occurredAtMs) : 0;
        return {
            stepIndex: idx + 1,
            id: v.ep.id,
            occurredAtMs: v.ep.occurredAtMs,
            dateIso: v.ep.eventDateIso,
            sourceKind: v.ep.sourceKind,
            title: v.ep.title || '',
            summary: v.ep.summary || '',
            gistText: v.ep.gistText,
            outcomeTag: v.ep.outcomeTag,
            metricValue: v.ep.metricValue,
            metricUnit: v.ep.metricUnit || '',
            durationMs: v.ep.durationMs || 0,
            gapFromPrevDays: prev ? Number((gapFromPrevMs / DAY_MS).toFixed(2)) : 0,
            entityKeys: v.ep.entityKeys,
            hopFound: v.hopFound,
            discoveryRelation: v.discoveryRelation,
            viaEpisodeId: v.viaEpisodeId,
            score: v.score,
        };
    });
    const firstItem = timeline[0];
    const lastItem = timeline[timeline.length - 1];
    const totalSpanMs = firstItem && lastItem ? Math.max(0, lastItem.occurredAtMs - firstItem.occurredAtMs) : 0;
    const totalSpanDays = Number((totalSpanMs / DAY_MS).toFixed(2));
    const activeStudyDurationMs = timeline.reduce((acc, item) => acc + Number(item.durationMs || 0), 0);
    const recurrenceCount = timeline.filter((it) => isErrorOrDipOutcome(it.outcomeTag)).length;
    const firstIssue = timeline.find((it) => isErrorOrDipOutcome(it.outcomeTag));
    const resolvedStep = firstIssue
        ? timeline.find((it) => it.occurredAtMs > firstIssue.occurredAtMs &&
            (it.outcomeTag === 'RESOLVED' || it.outcomeTag === 'CRUSHED' || it.outcomeTag === 'IMPROVED'))
        : null;
    const fullResolvedStep = firstIssue
        ? timeline.find((it) => it.occurredAtMs > firstIssue.occurredAtMs &&
            (it.outcomeTag === 'RESOLVED' || it.outcomeTag === 'CRUSHED'))
        : null;
    const resolutionGapDays = firstIssue && resolvedStep
        ? Number(((resolvedStep.occurredAtMs - firstIssue.occurredAtMs) / DAY_MS).toFixed(2))
        : null;
    const durationMetrics = {
        firstSeenMs: firstItem?.occurredAtMs || 0,
        lastSeenMs: lastItem?.occurredAtMs || 0,
        firstDateIso: firstItem?.dateIso || '',
        lastDateIso: lastItem?.dateIso || '',
        totalSpanMs,
        totalSpanDays,
        activeStudyDurationMs,
        activeStudyDurationLabel: formatCompactDuration(activeStudyDurationMs),
        episodeCount: timeline.length,
        recurrenceCount,
        resolutionGapDays,
    };
    const outcomeSequence = timeline.map((t) => ({
        dateIso: t.dateIso,
        outcomeTag: t.outcomeTag,
        metricValue: t.metricValue,
        title: t.title,
    }));
    const metricPoints = timeline.filter((t) => t.metricValue !== null);
    const metricProgression = metricPoints.map((t) => `${t.dateIso}: ${t.metricValue}${t.metricUnit || '%'}`);
    const metricDelta = metricPoints.length >= 2
        ? Number((metricPoints[metricPoints.length - 1].metricValue - metricPoints[0].metricValue).toFixed(1))
        : null;
    let trajStatus = 'observed';
    if (fullResolvedStep) {
        trajStatus = 'resolved';
    }
    else if (metricDelta !== null && metricDelta >= 5) {
        trajStatus = 'improving';
    }
    else if (metricDelta !== null && metricDelta <= -5) {
        trajStatus = 'regressing';
    }
    else if (recurrenceCount >= 2) {
        trajStatus = 'persisting';
    }
    const trajParts = [];
    if (metricPoints.length >= 2) {
        const pctStr = metricPoints.map((p) => `${p.metricValue}${p.metricUnit || '%'}`).join(' -> ');
        const sign = metricDelta > 0 ? '+' : '';
        trajParts.push(`Metric trajectory: ${pctStr} (${sign}${metricDelta}pp over ${totalSpanDays}d)`);
    }
    if (timeline.length >= 2) {
        trajParts.push(`Stage progression (${firstItem.dateIso}..${lastItem.dateIso}): ${timeline.map((t) => t.outcomeTag).join(' -> ')}`);
    }
    if (resolutionGapDays !== null) {
        trajParts.push(`Time to improvement/resolution: ${resolutionGapDays} days`);
    }
    const trajectory = {
        status: trajStatus,
        outcomeSequence,
        metricProgression,
        metricDelta,
        summary: trajParts.join(' · ') || `${timeline.length} timeline episode(s) across ${totalSpanDays}d`,
    };
    const supportingFacts = [];
    const seenFactIds = new Set();
    for (const t of timeline) {
        for (const f of factsByEp.get(t.id) || []) {
            if (seenFactIds.has(f.id))
                continue;
            seenFactIds.add(f.id);
            supportingFacts.push(f);
        }
    }
    const entMap = new Map();
    for (const ent of Array.isArray(entities) ? entities : []) {
        if (ent?.key)
            entMap.set(ent.key, ent);
    }
    const touchedEntityKeys = new Set();
    for (const t of timeline) {
        for (const k of t.entityKeys)
            touchedEntityKeys.add(k);
    }
    const relatedEntities = Array.from(touchedEntityKeys)
        .map((k) => entMap.get(k))
        .filter(Boolean);
    const lines = [
        `[REMem Episodic Timeline: ${timeline.length} events · ${firstItem.dateIso}..${lastItem.dateIso} (${totalSpanDays}d span, ${reasoningTrace.length} hops, status=${trajStatus})]`,
    ];
    if (trajectory.summary)
        lines.push(trajectory.summary);
    for (const t of timeline) {
        const gapTxt = t.stepIndex > 1 ? ` [+${t.gapFromPrevDays}d]` : '';
        lines.push(`${t.stepIndex}.${gapTxt} ${t.gistText}`);
    }
    if (discoveredEdges.length) {
        lines.push('Causal & Temporal Links: ' +
            discoveredEdges
                .slice(0, 8)
                .map((e) => `${e.fromEpisodeId} -[${e.relation}]-> ${e.toEpisodeId}${e.rationale ? ` (${e.rationale})` : ''}`)
                .join(' | '));
    }
    const agenticErrors = Array.isArray(state.agenticErrors) ? state.agenticErrors : [];
    return {
        queryProfile,
        stopReason,
        hopsExecuted: reasoningTrace.length,
        agenticErrorCount: agenticErrors.length,
        lastAgenticError: agenticErrors.length ? agenticErrors[agenticErrors.length - 1].message : null,
        timeline,
        causalChains: discoveredEdges,
        facts: supportingFacts.slice(0, 40),
        entities: relatedEntities,
        durationMetrics,
        trajectory,
        reasoningTrace,
        contextText: lines.join('\n').slice(0, 3600),
        nowMs,
    };
}
export function traverseRememGraphSync(opts = {}) {
    const state = initRememRetrievalState(opts);
    if (state.emptyResult)
        return state.emptyResult;
    let stopReason = 'max_hops_reached';
    for (let hop = 2; hop <= state.hopCap && state.visited.size < state.epLimit; hop += 1) {
        const rankedFrontier = collectFrontierForHop(state);
        if (!rankedFrontier.length) {
            stopReason = 'frontier_exhausted';
            break;
        }
        if (!commitFrontierHop(state, hop, rankedFrontier)) {
            stopReason = 'frontier_exhausted';
            break;
        }
    }
    if (state.visited.size >= state.epLimit) {
        stopReason = 'episode_limit_reached';
    }
    return finalizeRememResult(state, stopReason);
}
export async function runRememAgenticRetriever(opts = {}) {
    const agenticStepFn = typeof opts?.agenticStepFn === 'function' ? opts.agenticStepFn : null;
    if (!agenticStepFn) {
        return traverseRememGraphSync(opts);
    }
    const state = initRememRetrievalState(opts);
    if (state.emptyResult)
        return state.emptyResult;
    const agenticErrors = [];
    state.agenticErrors = agenticErrors;
    let stopReason = 'max_hops_reached';
    for (let hop = 2; hop <= state.hopCap && state.visited.size < state.epLimit; hop += 1) {
        let rankedFrontier = collectFrontierForHop(state);
        if (!rankedFrontier.length) {
            stopReason = 'frontier_exhausted';
            break;
        }
        let agenticRationale = '';
        try {
            const decision = await agenticStepFn({
                hop,
                query: state.queryProfile.query,
                queryProfile: state.queryProfile,
                visited: Array.from(state.visited.values()).map((v) => ({
                    id: v.ep.id,
                    dateIso: v.ep.eventDateIso,
                    gistText: v.ep.gistText,
                    outcomeTag: v.ep.outcomeTag,
                    metricValue: v.ep.metricValue,
                })),
                frontier: rankedFrontier.slice(0, 8).map((c) => ({
                    id: c.ep.id,
                    dateIso: c.ep.eventDateIso,
                    gistText: c.ep.gistText,
                    relation: c.relation,
                    viaEpisodeId: c.viaEpisodeId,
                    utility: c.utility,
                })),
            });
            if (decision?.stop === true || decision?.action === 'STOP') {
                stopReason = 'agentic_stop';
                state.reasoningTrace.push({
                    hop,
                    action: 'agentic_stop',
                    discoveredEpisodeIds: [],
                    rationale: clampClean(decision.rationale || 'Agentic controller concluded sufficient timeline coverage.', 180),
                });
                break;
            }
            if (Array.isArray(decision?.selectedIds) && decision.selectedIds.length > 0) {
                const selSet = new Set(decision.selectedIds.map(String));
                const chosen = rankedFrontier.filter((c) => selSet.has(c.ep.id));
                if (chosen.length)
                    rankedFrontier = chosen;
            }
            if (decision?.rationale) {
                agenticRationale = clampClean(decision.rationale, 180);
            }
        }
        catch (err) {
            const msg = clampClean(err instanceof Error ? err.message : String(err || 'agenticStepFn failed'), 180);
            agenticErrors.push({ hop, message: msg });
            state.reasoningTrace.push({
                hop,
                action: 'agentic_error_fallback',
                discoveredEpisodeIds: [],
                rationale: `agenticStepFn failed (${msg}); falling back to deterministic frontier ranking.`,
            });
            logSwallowed('remem-episodic:agenticStepFn', err);
        }
        if (!commitFrontierHop(state, hop, rankedFrontier, agenticRationale)) {
            stopReason = 'frontier_exhausted';
            break;
        }
    }
    if (state.visited.size >= state.epLimit) {
        stopReason = 'episode_limit_reached';
    }
    return finalizeRememResult(state, stopReason);
}
function tokenizeMemoryWords(text = '') {
    const cleaned = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_.\s-]/g, ' ');
    const out = [];
    for (const tok of cleaned.split(/\s+/)) {
        const t = tok.trim();
        if (t.length >= 2)
            out.push(t);
    }
    return out;
}
export function evaluateNemoriPredictionError({ candidateEpisode = null, candidateText = '', existingEpisodes = [], existingMemoryText = '', minNoveltyThreshold = 0.28, } = {}) {
    const ep = candidateEpisode && typeof candidateEpisode === 'object' ? candidateEpisode : {};
    const taintStatus = String(ep.taintStatus || ep.taint_status || 'approved').toLowerCase();
    if (taintStatus === 'quarantined' || ep.pinned === true || ep.forcePersist === true) {
        return {
            shouldPersist: true,
            predictionError: 1,
            predictabilityScore: 0,
            matchedEpisodeId: '',
            reason: 'audit_or_pinned_preserve',
        };
    }
    const combinedText = [
        candidateText,
        ep.title || '',
        ep.summary || '',
        ep.gistText || ep.gist_text || '',
    ]
        .filter(Boolean)
        .join(' ')
        .trim();
    const candTokens = new Set(tokenizeMemoryWords(combinedText));
    const candEntities = new Set((Array.isArray(ep.entityKeys) ? ep.entityKeys : Array.isArray(ep.entity_keys) ? ep.entity_keys : [])
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean));
    const candSourceKind = String(ep.sourceKind || ep.source_kind || '').trim().toLowerCase();
    const candOutcome = String(ep.outcomeTag || ep.outcome_tag || '').trim().toLowerCase();
    const candMetric = ep.metricValue !== undefined && ep.metricValue !== null && ep.metricValue !== ''
        ? Number(ep.metricValue)
        : ep.metric_value !== undefined && ep.metric_value !== null && ep.metric_value !== ''
            ? Number(ep.metric_value)
            : null;
    if (!candTokens.size) {
        return {
            shouldPersist: false,
            predictionError: 0,
            predictabilityScore: 1,
            matchedEpisodeId: '',
            reason: 'empty_candidate',
        };
    }
    let bestPredictability = 0;
    let matchedEpisodeId = '';
    let shiftDetected = false;
    const memTokens = new Set(tokenizeMemoryWords(existingMemoryText));
    if (memTokens.size > 0) {
        let overlap = 0;
        for (const t of candTokens) {
            if (memTokens.has(t))
                overlap += 1;
        }
        const containment = overlap / Math.max(1, candTokens.size);
        if (containment > bestPredictability) {
            bestPredictability = containment;
        }
    }
    for (const prev of Array.isArray(existingEpisodes) ? existingEpisodes : []) {
        if (!prev || typeof prev !== 'object')
            continue;
        const prevTaint = String(prev.taintStatus || prev.taint_status || 'approved').toLowerCase();
        if (prevTaint === 'quarantined')
            continue;
        const prevText = [prev.title || '', prev.summary || '', prev.gistText || prev.gist_text || '']
            .filter(Boolean)
            .join(' ');
        const prevTokens = new Set(tokenizeMemoryWords(prevText));
        if (!prevTokens.size)
            continue;
        let inter = 0;
        for (const t of candTokens) {
            if (prevTokens.has(t))
                inter += 1;
        }
        const union = candTokens.size + prevTokens.size - inter;
        const jaccard = union > 0 ? inter / union : 0;
        const containment = inter / Math.max(1, candTokens.size);
        let sim = Math.max(jaccard, containment * 0.92);
        const prevSource = String(prev.sourceKind || prev.source_kind || '').trim().toLowerCase();
        if (candSourceKind && prevSource && candSourceKind !== prevSource) {
            sim *= 0.82;
        }
        if (sim > bestPredictability) {
            bestPredictability = sim;
            matchedEpisodeId = String(prev.episodeId || prev.episode_id || prev.id || '');
            const prevOutcome = String(prev.outcomeTag || prev.outcome_tag || '').trim().toLowerCase();
            const prevMetric = prev.metricValue !== undefined && prev.metricValue !== null && prev.metricValue !== ''
                ? Number(prev.metricValue)
                : prev.metric_value !== undefined && prev.metric_value !== null && prev.metric_value !== ''
                    ? Number(prev.metric_value)
                    : null;
            const outcomeChanged = Boolean(candOutcome && prevOutcome && candOutcome !== prevOutcome);
            const metricChanged = candMetric !== null &&
                Number.isFinite(candMetric) &&
                (prevMetric === null || !Number.isFinite(prevMetric) || Math.abs(candMetric - prevMetric) > Math.max(2, Math.abs(prevMetric) * 0.05));
            shiftDetected = outcomeChanged || metricChanged;
        }
    }
    // Novel entity keys increase prediction error
    if (candEntities.size > 0 && Array.isArray(existingEpisodes) && existingEpisodes.length > 0) {
        const knownEnts = new Set();
        for (const prev of existingEpisodes) {
            let ents = prev?.entityKeys || prev?.entity_keys || [];
            if (typeof prev?.entity_keys_json === 'string') {
                try {
                    ents = JSON.parse(prev.entity_keys_json);
                }
                catch (err) {
                    logSwallowed('remem-episodic:predictability-entity-keys', err);
                }
            }
            for (const e of Array.isArray(ents) ? ents : []) {
                if (e)
                    knownEnts.add(String(e).toLowerCase());
            }
        }
        let unseen = 0;
        for (const ce of candEntities) {
            if (!knownEnts.has(ce))
                unseen += 1;
        }
        if (unseen > 0 && bestPredictability > 0.4) {
            bestPredictability *= 1 - Math.min(0.45, (unseen / candEntities.size) * 0.45);
        }
    }
    let predictionError = Number(Math.max(0, Math.min(1, 1 - bestPredictability)).toFixed(4));
    if (shiftDetected) {
        predictionError = Math.max(predictionError, Math.max(minNoveltyThreshold + 0.15, 0.55));
        bestPredictability = Number((1 - predictionError).toFixed(4));
    }
    const threshold = Math.max(0.05, Math.min(0.95, Number(minNoveltyThreshold) || 0.28));
    const shouldPersist = predictionError >= threshold;
    return {
        shouldPersist,
        predictionError,
        predictabilityScore: Number(bestPredictability.toFixed(4)),
        matchedEpisodeId,
        reason: shiftDetected
            ? 'metric_or_outcome_shift'
            : shouldPersist
                ? 'novel_information'
                : 'redundant_predicted_by_memory',
    };
}
export function consolidateLightMemSleepCycle({ episodes = [], existingMemory = '', nowMs = Date.now(), maxRecentEvents = 8, maxRegularities = 6, maxChars = 6000, } = {}) {
    const approved = [];
    let excludedQuarantinedCount = 0;
    for (const raw of Array.isArray(episodes) ? episodes : []) {
        if (!raw || typeof raw !== 'object')
            continue;
        const taint = String(raw.taintStatus || raw.taint_status || 'approved').toLowerCase();
        if (taint === 'quarantined') {
            excludedQuarantinedCount += 1;
            continue;
        }
        let entityKeys = [];
        if (Array.isArray(raw.entityKeys))
            entityKeys = raw.entityKeys.map(String);
        else if (typeof raw.entity_keys_json === 'string' && raw.entity_keys_json) {
            try {
                const parsed = JSON.parse(raw.entity_keys_json);
                if (Array.isArray(parsed))
                    entityKeys = parsed.map(String);
            }
            catch (err) {
                logSwallowed('remem-episodic:sleep-entity-keys', err);
            }
        }
        approved.push({
            id: String(raw.episodeId || raw.episode_id || raw.id || ''),
            sourceKind: String(raw.sourceKind || raw.source_kind || 'chat'),
            title: clampClean(raw.title || '', 120),
            summary: clampClean(raw.summary || raw.gistText || raw.gist_text || '', 200),
            gistText: clampClean(raw.gistText || raw.gist_text || raw.summary || '', 200),
            salience: Math.max(0, Math.min(1, Number(raw.salience ?? 0.5))),
            occurredAtMs: Number(raw.occurredAtMs || raw.occurred_at_ms || nowMs),
            eventDateIso: String(raw.eventDateIso || raw.event_date_iso || new Date(Number(raw.occurredAtMs || raw.occurred_at_ms || nowMs)).toISOString().slice(0, 10)),
            outcomeTag: String(raw.outcomeTag || raw.outcome_tag || ''),
            metricValue: raw.metricValue ?? raw.metric_value ?? null,
            entityKeys: entityKeys.map((k) => k.trim()).filter(Boolean),
        });
    }
    const recentCap = Number.isFinite(Number(maxRecentEvents)) ? Math.max(0, Math.floor(Number(maxRecentEvents))) : 8;
    const charCap = Number.isFinite(Number(maxChars)) ? Math.max(0, Math.floor(Number(maxChars))) : 6000;
    const byNewest = [...approved].sort((a, b) => b.occurredAtMs - a.occurredAtMs || b.salience - a.salience);
    const recentEvents = [];
    const seenRecent = new Set();
    if (recentCap > 0) {
        for (const ep of byNewest) {
            const txt = `[${ep.eventDateIso} · ${ep.sourceKind}] ${ep.summary || ep.gistText}`.trim();
            const norm = txt.toLowerCase();
            if (!ep.summary || seenRecent.has(norm))
                continue;
            seenRecent.add(norm);
            recentEvents.push(txt);
            if (recentEvents.length >= recentCap)
                break;
        }
    }
    // Group by entity key to derive temporal trajectory & behavioral regularity
    const byEntity = new Map();
    const sourceCounts = new Map();
    for (const ep of approved) {
        sourceCounts.set(ep.sourceKind, (sourceCounts.get(ep.sourceKind) || 0) + 1);
        const keys = ep.entityKeys.length ? ep.entityKeys : [ep.sourceKind];
        for (const k of keys) {
            const list = byEntity.get(k) || [];
            list.push(ep);
            byEntity.set(k, list);
        }
    }
    const temporalTrajectory = [];
    const behavioralRegularity = [];
    for (const [key, list] of byEntity.entries()) {
        const chronological = [...list].sort((a, b) => a.occurredAtMs - b.occurredAtMs);
        if (chronological.length >= 2) {
            const first = chronological[0];
            const last = chronological[chronological.length - 1];
            const m0 = first.metricValue !== null && Number.isFinite(Number(first.metricValue)) ? Number(first.metricValue) : null;
            const m1 = last.metricValue !== null && Number.isFinite(Number(last.metricValue)) ? Number(last.metricValue) : null;
            const spanDays = Math.max(0, Math.round((last.occurredAtMs - first.occurredAtMs) / 86_400_000));
            let trajDesc = `${key}: ${chronological.length} events over ${spanDays}d`;
            if (m0 !== null && m1 !== null && m0 !== m1) {
                const delta = Number((m1 - m0).toFixed(2));
                trajDesc += ` (${m0} -> ${m1}, ${delta >= 0 ? '+' : ''}${delta})`;
            }
            else if (last.outcomeTag) {
                trajDesc += ` (latest: ${last.outcomeTag})`;
            }
            temporalTrajectory.push(trajDesc);
            const distinctDays = new Set(chronological.map((x) => x.eventDateIso)).size;
            behavioralRegularity.push({
                key,
                count: chronological.length,
                summary: `${key}: recurring across ${distinctDays} day(s) (${chronological.length} observations, avg salience ${Number((chronological.reduce((s, x) => s + x.salience, 0) / chronological.length).toFixed(2))})`,
            });
        }
    }
    behavioralRegularity.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    const topRegularities = behavioralRegularity.slice(0, maxRegularities).map((r) => r.summary);
    const topTrajectories = temporalTrajectory.slice(0, maxRegularities);
    // Preserve manual notes outside LightMem block
    const marker = '### LightMem Consolidated Memory';
    const rawExisting = String(existingMemory || '').replace(/\r\n/g, '\n');
    const markerIdx = rawExisting.indexOf(marker);
    const manualPrefix = (markerIdx >= 0 ? rawExisting.slice(0, markerIdx) : rawExisting).trim();
    const manualLineSet = new Set(manualPrefix
        .split('\n')
        .map((l) => l.replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase())
        .filter(Boolean));
    const filteredRecentEvents = recentEvents.filter((evt) => {
        const cleanBody = evt.replace(/^\[[^\]]+\]\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
        return !manualLineSet.has(evt.toLowerCase()) && !manualLineSet.has(cleanBody);
    });
    const sections = [];
    if (filteredRecentEvents.length || topTrajectories.length || topRegularities.length) {
        sections.push(marker);
        if (filteredRecentEvents.length) {
            sections.push('Recent Events:\n' + filteredRecentEvents.map((e) => `- ${e}`).join('\n'));
        }
        if (topTrajectories.length) {
            sections.push('Temporal Trajectory:\n' + topTrajectories.map((t) => `- ${t}`).join('\n'));
        }
        if (topRegularities.length) {
            sections.push('Behavioral Regularity:\n' + topRegularities.map((r) => `- ${r}`).join('\n'));
        }
    }
    const combined = [manualPrefix, sections.join('\n\n')].filter(Boolean).join('\n\n').trim();
    const summaryText = combined.slice(0, charCap);
    return {
        summaryText,
        recentEvents: filteredRecentEvents,
        temporalTrajectory: topTrajectories,
        behavioralRegularity: topRegularities,
        includedCount: approved.length,
        excludedQuarantinedCount,
    };
}
const SIGNIFICANT_OUTCOME_TAGS = new Set([
    'error',
    'mistake',
    'bottleneck',
    'regressed',
    'recurred',
    'improved',
    'resolved',
    'crushed',
    'speed_drill',
]);
export function planProactMemForgetting({ episodes = [], nowMs = Date.now(), maxActiveEpisodes = 400, minUtility = 0.22, halfLifeDays = 21, gracePeriodDays = 7, } = {}) {
    const rawHalfLife = Number(halfLifeDays);
    const halfLife = Number.isFinite(rawHalfLife) ? Math.max(0, rawHalfLife) : 21;
    const rawCap = Number(maxActiveEpisodes);
    const cap = Number.isFinite(rawCap) ? Math.max(0, Math.round(rawCap)) : 400;
    const rawMinUtil = Number(minUtility);
    const utilThreshold = Number.isFinite(rawMinUtil) ? Math.max(0, Math.min(0.95, rawMinUtil)) : 0.22;
    const rawGrace = Number(gracePeriodDays);
    const graceMs = (Number.isFinite(rawGrace) ? Math.max(0, rawGrace) : 7) * 86_400_000;
    // Compute entity reinforcement frequencies
    const entFreq = new Map();
    const normalized = [];
    for (const raw of Array.isArray(episodes) ? episodes : []) {
        if (!raw || typeof raw !== 'object')
            continue;
        const episodeId = String(raw.episodeId || raw.episode_id || raw.id || '').trim();
        if (!episodeId)
            continue;
        let entityKeys = [];
        if (Array.isArray(raw.entityKeys))
            entityKeys = raw.entityKeys.map(String);
        else if (typeof raw.entity_keys_json === 'string' && raw.entity_keys_json) {
            try {
                const parsed = JSON.parse(raw.entity_keys_json);
                if (Array.isArray(parsed))
                    entityKeys = parsed.map(String);
            }
            catch (err) {
                logSwallowed('remem-episodic:forgetting-entity-keys', err);
            }
        }
        for (const k of entityKeys) {
            const clean = k.trim().toLowerCase();
            if (clean)
                entFreq.set(clean, (entFreq.get(clean) || 0) + 1);
        }
        normalized.push({
            episodeId,
            taintStatus: String(raw.taintStatus || raw.taint_status || 'approved').toLowerCase(),
            salience: Math.max(0, Math.min(1, Number(raw.salience ?? 0.45))),
            occurredAtMs: Number(raw.occurredAtMs || raw.occurred_at_ms || nowMs),
            outcomeTag: String(raw.outcomeTag || raw.outcome_tag || '').toLowerCase(),
            metricValue: raw.metricValue ?? raw.metric_value ?? null,
            pinned: Boolean(raw.pinned),
            entityKeys,
        });
    }
    const scored = normalized.map((ep) => {
        const ageMs = Math.max(0, nowMs - ep.occurredAtMs);
        const ageDays = Number((ageMs / 86_400_000).toFixed(2));
        const recency = halfLife === 0 ? (ageDays > 0 ? 0 : 1) : Math.exp(-ageDays / halfLife);
        const maxEntFreq = ep.entityKeys.reduce((best, k) => Math.max(best, entFreq.get(String(k).toLowerCase()) || 1), 1);
        const regularityBoost = Math.min(0.2, Math.max(0, maxEntFreq - 1) * 0.05);
        const outcomeBoost = SIGNIFICANT_OUTCOME_TAGS.has(ep.outcomeTag) || (ep.metricValue !== null && ep.metricValue !== '')
            ? 0.12
            : 0;
        const utility = Number(Math.max(0, Math.min(1, ep.salience * 0.45 + recency * 0.45 + regularityBoost + outcomeBoost)).toFixed(4));
        const isProtected = ep.taintStatus === 'quarantined' || ep.pinned === true;
        const inGrace = ageMs < graceMs;
        return {
            episodeId: ep.episodeId,
            taintStatus: ep.taintStatus,
            utility,
            ageDays,
            isProtected,
            inGrace,
            occurredAtMs: ep.occurredAtMs,
        };
    });
    // Sort high-utility & newest first
    const ranked = [...scored].sort((a, b) => {
        if (a.isProtected !== b.isProtected)
            return a.isProtected ? -1 : 1;
        return b.utility - a.utility || b.occurredAtMs - a.occurredAtMs;
    });
    const keepIds = [];
    const forgetIds = [];
    const outScored = [];
    for (const item of ranked) {
        if (item.isProtected) {
            keepIds.push(item.episodeId);
            outScored.push({
                episodeId: item.episodeId,
                utility: item.utility,
                ageDays: item.ageDays,
                retain: true,
                reason: 'protected_quarantine_or_pinned',
            });
            continue;
        }
        const belowThreshold = !item.inGrace && item.utility < utilThreshold;
        const overCap = keepIds.length >= cap;
        if (belowThreshold || overCap) {
            forgetIds.push(item.episodeId);
            outScored.push({
                episodeId: item.episodeId,
                utility: item.utility,
                ageDays: item.ageDays,
                retain: false,
                reason: overCap ? 'capacity_cap_pruned' : 'low_utility_forgetting',
            });
        }
        else {
            keepIds.push(item.episodeId);
            outScored.push({
                episodeId: item.episodeId,
                utility: item.utility,
                ageDays: item.ageDays,
                retain: true,
                reason: item.inGrace ? 'grace_window' : 'high_utility',
            });
        }
    }
    return {
        keepIds,
        forgetIds,
        scored: outScored,
    };
}
export function filterMemoryEntriesWithNemori({ existingEntries = [], minNoveltyThreshold = 0.22, maxActiveEntries = 80, minUtility = 0.2, halfLifeDays = 21, gracePeriodDays = 7, nowMs = Date.now(), } = {}) {
    const input = Array.isArray(existingEntries) ? existingEntries : [];
    const dedupedApproved = [];
    const quarantinedEntries = [];
    let nemoriSkippedCount = 0;
    for (let i = 0; i < input.length; i += 1) {
        const entry = input[i];
        if (!entry || typeof entry !== 'object')
            continue;
        const text = String(entry.text || entry.summary || '').trim();
        if (!text)
            continue;
        const status = String(entry.status || 'approved').toLowerCase();
        if (status === 'quarantined') {
            quarantinedEntries.push(entry);
            continue;
        }
        if (entry.pinned === true || entry.forcePersist === true || dedupedApproved.length === 0) {
            dedupedApproved.push(entry);
            continue;
        }
        const verdict = evaluateNemoriPredictionError({
            candidateText: text,
            existingEpisodes: dedupedApproved.map((k, idx) => ({
                id: String(k?.id || idx),
                title: String(k?.title || ''),
                summary: String(k?.text || k?.summary || ''),
                sourceKind: 'memory_entry',
                taintStatus: 'approved',
            })),
            minNoveltyThreshold,
        });
        if (verdict.shouldPersist) {
            dedupedApproved.push(entry);
        }
        else {
            nemoriSkippedCount += 1;
        }
    }
    const proactCandidates = dedupedApproved.map((entry, idx) => {
        const createdMs = Date.parse(String(entry.createdAt || '')) || nowMs;
        return {
            episodeId: String(entry.id || `mem-idx-${idx}`),
            salience: entry.pinned ? 0.95 : Number(entry.salience ?? 0.55),
            occurredAtMs: createdMs,
            taintStatus: 'approved',
            pinned: Boolean(entry.pinned),
            _rawEntry: entry,
        };
    });
    const safeMaxActive = Number.isFinite(Number(maxActiveEntries)) ? Math.max(0, Math.floor(Number(maxActiveEntries))) : 80;
    const approvedSlots = Math.max(0, safeMaxActive - quarantinedEntries.length);
    const forgetPlan = planProactMemForgetting({
        episodes: proactCandidates,
        nowMs,
        maxActiveEpisodes: approvedSlots,
        minUtility,
        halfLifeDays,
        gracePeriodDays,
    });
    const keepSet = new Set(forgetPlan.keepIds);
    const keptApproved = proactCandidates
        .filter((c) => keepSet.has(c.episodeId))
        .map((c) => c._rawEntry);
    const keptEntries = [...keptApproved, ...quarantinedEntries].slice(0, safeMaxActive);
    const forgottenEntriesCount = proactCandidates.length - keptApproved.length;
    return {
        keptEntries,
        prunedEntriesCount: nemoriSkippedCount + forgottenEntriesCount,
        nemoriSkippedCount,
        forgottenEntriesCount,
    };
}
//# sourceMappingURL=remem-episodic.js.map