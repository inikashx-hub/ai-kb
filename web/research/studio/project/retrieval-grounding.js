/**
 * Targeted dynamic retrieval controller, QBAT adaptive context budget allocation,
 * ContextPilot coordinator grounding stabilization, study remediation & search prompts.
 */
import { buildTwinDrillPrompt, stripHtmlComments } from '../studio-core.js';
import { selectDiverseCandidates } from '../../data/search/index.js';
import { DEFAULT_QBAT_CONFIG, allocateSearchAndContextBudgets, extractQueryHardnessFeatures, normalizeQbatConfig, } from '../../data/qbat.js';
import { stabilizeCoordinatorGrounding } from '../../agents/contextpilot.js';
import { parseSlashCommand } from './threads-synthesis.js';
const SLASH_NO_SEARCH_CMDS = new Set(['resolve', 'fork']);
export function normalizeDynamicDraftQuery(rawText = '') {
    const trimmed = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!trimmed) {
        return {
            raw: '',
            retrieveQuery: '',
            expandedQuery: '',
            slashCmd: 'chat',
            isSlashCommand: false,
            shouldFastRetrieve: false,
            shouldHybridRetrieve: false,
            tokens: [],
            effectiveLen: 0,
        };
    }
    const parsed = parseSlashCommand(trimmed);
    const isSlashCommand = parsed.cmd !== 'chat';
    if (isSlashCommand && SLASH_NO_SEARCH_CMDS.has(parsed.cmd)) {
        return {
            raw: trimmed,
            retrieveQuery: '',
            expandedQuery: '',
            slashCmd: parsed.cmd,
            isSlashCommand: true,
            shouldFastRetrieve: false,
            shouldHybridRetrieve: false,
            tokens: [],
            effectiveLen: 0,
        };
    }
    const candidateText = isSlashCommand ? parsed.arg : trimmed;
    if (!candidateText || (isSlashCommand && candidateText.length < 2)) {
        return {
            raw: trimmed,
            retrieveQuery: '',
            expandedQuery: '',
            slashCmd: parsed.cmd,
            isSlashCommand,
            shouldFastRetrieve: false,
            shouldHybridRetrieve: false,
            tokens: [],
            effectiveLen: 0,
        };
    }
    const expandedQuery = candidateText
        .replace(/[_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const compactKey = candidateText.replace(/\s+/g, ' ').trim();
    const tokens = expandedQuery
        .toLowerCase()
        .split(/[^a-z0-9.%]+/)
        .filter(t => t.length >= 2 || /\d/.test(t));
    const alnumOnly = expandedQuery.replace(/[^a-zA-Z0-9]/g, '');
    const effectiveLen = alnumOnly.length;
    return {
        raw: trimmed,
        retrieveQuery: compactKey,
        expandedQuery,
        slashCmd: parsed.cmd,
        isSlashCommand,
        shouldFastRetrieve: effectiveLen >= 2,
        shouldHybridRetrieve: effectiveLen >= 4 || tokens.length >= 2,
        tokens,
        effectiveLen,
    };
}
export function computeAdaptiveContextBudget(queryText = '', candidates = [], opts = {}) {
    const norm = normalizeDynamicDraftQuery(queryText);
    const hasPinned = Boolean(opts.hasPinned);
    const pinnedChars = Math.max(0, Number(opts.pinnedChars || 0));
    const isBtw = norm.slashCmd === 'btw' || opts.intent === 'side';
    const hasCandidates = Array.isArray(candidates) && candidates.length > 0;
    let base;
    if (isBtw) {
        base = {
            tier: 'side_compact',
            maxChars: Math.max(9000, Math.min(18000, pinnedChars + 9000)),
            perDocChars: 2800,
            perTopicRollupChars: 4200,
            perPinnedChars: 8000,
            maxRetrievedPacks: 3,
            minRelativeScore: 0.4,
        };
    }
    else {
        const isNarrowTarget = norm.tokens.length >= 2 ||
            norm.effectiveLen >= 8 ||
            /[0-9_%/]/.test(norm.retrieveQuery);
        if (norm.retrieveQuery && isNarrowTarget) {
            base = {
                tier: 'targeted',
                maxChars: Math.max(16000, Math.min(30000, (hasPinned ? Math.min(pinnedChars, 14000) : 0) + 16000)),
                perDocChars: 2800,
                perTopicRollupChars: 4800,
                perPinnedChars: 11000,
                maxRetrievedPacks: 3,
                minRelativeScore: hasCandidates ? 0.35 : 0.3,
            };
        }
        else if (norm.retrieveQuery) {
            base = {
                tier: 'focused',
                maxChars: Math.max(20000, Math.min(34000, (hasPinned ? Math.min(pinnedChars, 14000) : 0) + 20000)),
                perDocChars: 3800,
                perTopicRollupChars: 6000,
                perPinnedChars: 12000,
                maxRetrievedPacks: 4,
                minRelativeScore: 0.25,
            };
        }
        else {
            base = {
                tier: 'broad',
                maxChars: 36000,
                perDocChars: 5200,
                perTopicRollupChars: 8000,
                perPinnedChars: 14000,
                maxRetrievedPacks: 5,
                minRelativeScore: 0,
            };
        }
    }
    const qbatCfg = opts.qbatConfig ? normalizeQbatConfig(opts.qbatConfig) : null;
    const qbatFeatures = opts.qbat?.features?.valid
        ? opts.qbat.features
        : (qbatCfg?.enabled && hasCandidates && candidates.length >= 2
            ? extractQueryHardnessFeatures({
                lexicalScores: candidates.map(c => Number(c?.rrf || c?.score || c?.bm || c?.chamfer || 0)).filter(v => v > 0),
                pLow: qbatCfg.pLow,
                pHigh: qbatCfg.pHigh,
            })
            : null);
    if (qbatFeatures?.valid && (qbatCfg?.enabled || opts.qbat?.active)) {
        const effCfg = qbatCfg || DEFAULT_QBAT_CONFIG;
        const effRole = String(opts.role || (isBtw ? 'side' : (opts.intent || 'coordinator'))).trim().toLowerCase();
        const alloc = allocateSearchAndContextBudgets({
            features: qbatFeatures,
            config: effCfg,
            role: effRole,
            baseContextParams: base,
        });
        const pinnedFloor = hasPinned ? Math.min(pinnedChars + 4000, 38000) : 0;
        return {
            ...base,
            maxChars: Math.max(pinnedFloor, alloc.contextBudget.maxChars),
            perDocChars: alloc.contextBudget.perDocChars,
            perTopicRollupChars: alloc.contextBudget.perTopicRollupChars,
            maxRetrievedPacks: alloc.contextBudget.maxRetrievedPacks,
            minRelativeScore: alloc.contextBudget.minRelativeScore,
            qbat: {
                active: true,
                role: alloc.policy.role,
                modeUsed: alloc.policy.modeUsed,
                modeConfigured: alloc.policy.modeConfigured,
                tierLabel: alloc.tierLabel,
                features: alloc.features,
                prediction: alloc.prediction,
            },
        };
    }
    return base;
}
export function selectTargetCandidatesForWindow(candidates = [], budget = {}) {
    const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
    if (!list.length)
        return [];
    const maxPacks = Math.max(1, Number(budget.maxRetrievedPacks || 4));
    const minRel = Math.max(0, Math.min(0.85, Number(budget.minRelativeScore || 0)));
    const getScore = (c) => Number(c?.rrf || c?.score || c?.bm || c?.chamfer || 0);
    const topScore = getScore(list[0]);
    const eligible = [];
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (i === 0 || c?.llmVerified || minRel <= 0 || topScore <= 0 || getScore(c) >= topScore * minRel) {
            eligible.push(c);
        }
    }
    if (!eligible.length)
        return [];
    if (eligible.length <= 2 || budget.diverse === false) {
        return eligible.slice(0, maxPacks);
    }
    return selectDiverseCandidates(eligible, {
        maxSelect: maxPacks,
        lambda: Number.isFinite(Number(budget.diversityLambda)) ? Number(budget.diversityLambda) : 0.74,
        minRelevanceRatio: minRel > 0 ? minRel : 0.35,
        preserveTop1: true,
        allowSameBaseDocSiblings: false,
    });
}
export function createDynamicRetrievalController({ runRetrieve, onUpdate, onPhaseChange, fastDebounceMs = 130, hybridDebounceMs = 380, setTimeoutFn = globalThis.setTimeout.bind(globalThis), clearTimeoutFn = globalThis.clearTimeout.bind(globalThis), } = {}) {
    if (typeof runRetrieve !== 'function') {
        throw new Error('createDynamicRetrievalController requires runRetrieve function');
    }
    let seq = 0;
    let fastTimer = null;
    let hybridTimer = null;
    let activeAbort = null;
    let activePromise = null;
    let settledKey = '';
    let settledSnapshot = null;
    let currentKey = '';
    let currentMeta = { draftText: '', topicScope: '', pinSig: '', intent: '', outcomeFilter: '' };
    let phase = 'idle';
    let lastError = '';
    let disposed = false;
    const setPhase = (nextPhase) => {
        phase = nextPhase;
        if (typeof onPhaseChange === 'function') {
            onPhaseChange({
                phase,
                seq,
                key: currentKey,
                draftText: currentMeta.draftText,
                topicScope: currentMeta.topicScope,
                intent: currentMeta.intent,
                outcomeFilter: currentMeta.outcomeFilter,
                settledKey,
                hasSettledSnapshot: Boolean(settledSnapshot && settledKey === currentKey),
                error: lastError,
            });
        }
    };
    const clearTimers = () => {
        if (fastTimer !== null) {
            clearTimeoutFn(fastTimer);
            fastTimer = null;
        }
        if (hybridTimer !== null) {
            clearTimeoutFn(hybridTimer);
            hybridTimer = null;
        }
    };
    const abortInFlight = () => {
        if (activeAbort) {
            try {
                activeAbort.abort();
            }
            catch (err) {
                console.warn('[retrieval-grounding] abort failed:', err);
            }
            activeAbort = null;
        }
    };
    const buildKey = (draftText, topicScope, pinSig, intent = '', outcomeFilter = '') => {
        const norm = normalizeDynamicDraftQuery(draftText);
        return `${norm.retrieveQuery}::${String(topicScope || '').trim()}::${String(pinSig || '').trim()}::${String(intent || '').trim()}::${String(outcomeFilter || '').trim()}`;
    };
    const executeRun = async ({ rawText, topicScope, intent = '', outcomeFilter = '', mode, mySeq, targetKey, }) => {
        abortInFlight();
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        activeAbort = ctrl;
        const signal = ctrl ? ctrl.signal : null;
        setPhase(mode === 'fast' ? 'fast' : 'hybrid');
        const promise = (async () => {
            try {
                const result = await runRetrieve(rawText, topicScope, {
                    mode,
                    signal,
                    seq: mySeq,
                    ...(intent ? { intent } : {}),
                    ...(outcomeFilter ? { outcomeFilter } : {}),
                });
                if (disposed || mySeq !== seq || signal?.aborted || currentKey !== targetKey) {
                    return { stale: true, result: null };
                }
                lastError = '';
                const norm = normalizeDynamicDraftQuery(rawText);
                if (mode === 'hybrid' || (!norm.shouldHybridRetrieve && !topicScope)) {
                    settledKey = targetKey;
                    settledSnapshot = result;
                    setPhase('ready');
                }
                else {
                    setPhase('fast_ready');
                }
                if (typeof onUpdate === 'function') {
                    onUpdate(result, { mode, seq: mySeq, key: targetKey, final: mode === 'hybrid' });
                }
                return { stale: false, result };
            }
            catch (err) {
                if (disposed || signal?.aborted || err?.name === 'AbortError' || mySeq !== seq) {
                    return { stale: true, result: null };
                }
                lastError = String(err?.message || 'Retrieval update failed');
                setPhase('error');
                return { stale: false, error: err, result: null };
            }
            finally {
                if (activeAbort === ctrl)
                    activeAbort = null;
            }
        })();
        activePromise = { promise, mode, key: targetKey, seq: mySeq };
        return promise;
    };
    const onDraftChange = (rawText = '', { topicScope = '', pinSig = '', intent = '', outcomeFilter = '', immediate = false, } = {}) => {
        if (disposed)
            return null;
        const norm = normalizeDynamicDraftQuery(rawText);
        const cleanIntent = String(intent || '').trim();
        const cleanOutcome = String(outcomeFilter || '').trim();
        const targetKey = buildKey(rawText, topicScope, pinSig, cleanIntent, cleanOutcome);
        const sameDraft = targetKey === currentKey;
        currentMeta = {
            draftText: String(rawText || ''),
            topicScope: String(topicScope || ''),
            pinSig: String(pinSig || ''),
            intent: cleanIntent,
            outcomeFilter: cleanOutcome,
        };
        if (sameDraft && settledSnapshot && settledKey === targetKey && !immediate) {
            setPhase('ready');
            return { reused: true, key: targetKey };
        }
        currentKey = targetKey;
        seq += 1;
        const mySeq = seq;
        clearTimers();
        abortInFlight();
        if (!norm.shouldFastRetrieve && !immediate) {
            if (!topicScope) {
                setPhase('typing_short');
            }
            if (!norm.raw || (!norm.shouldFastRetrieve && norm.isSlashCommand)) {
                return executeRun({ rawText: '', topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode: 'fast', mySeq, targetKey });
            }
            if (topicScope) {
                fastTimer = setTimeoutFn(() => {
                    fastTimer = null;
                    if (disposed || mySeq !== seq || currentKey !== targetKey)
                        return;
                    executeRun({ rawText: '', topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode: 'fast', mySeq, targetKey });
                }, fastDebounceMs);
            }
            return { scheduled: Boolean(topicScope), key: targetKey, seq: mySeq };
        }
        if (immediate) {
            return executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode: 'hybrid', mySeq, targetKey });
        }
        setPhase('typing');
        fastTimer = setTimeoutFn(() => {
            fastTimer = null;
            if (disposed || mySeq !== seq || currentKey !== targetKey)
                return;
            executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode: 'fast', mySeq, targetKey });
        }, fastDebounceMs);
        if (norm.shouldHybridRetrieve || topicScope) {
            hybridTimer = setTimeoutFn(() => {
                hybridTimer = null;
                if (disposed || mySeq !== seq || currentKey !== targetKey)
                    return;
                executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode: 'hybrid', mySeq, targetKey });
            }, hybridDebounceMs);
        }
        return { scheduled: true, key: targetKey, seq: mySeq };
    };
    const ensureReadyForSubmit = async (rawText = '', { topicScope = '', pinSig = '', intent = '', outcomeFilter = '', forceFresh = false, } = {}) => {
        const norm = normalizeDynamicDraftQuery(rawText);
        const effectiveQuery = norm.retrieveQuery || '';
        const cleanIntent = String(intent || '').trim();
        const cleanOutcome = String(outcomeFilter || '').trim();
        const targetKey = buildKey(rawText, topicScope, pinSig, cleanIntent, cleanOutcome);
        if (!forceFresh && settledSnapshot && settledKey === targetKey) {
            return settledSnapshot;
        }
        if (!forceFresh &&
            activePromise &&
            activePromise.mode === 'hybrid' &&
            activePromise.key === targetKey &&
            activePromise.seq === seq) {
            const awaited = await activePromise.promise;
            if (!awaited?.stale && awaited?.result) {
                return awaited.result;
            }
        }
        currentMeta = {
            draftText: String(rawText || ''),
            topicScope: String(topicScope || ''),
            pinSig: String(pinSig || ''),
            intent: cleanIntent,
            outcomeFilter: cleanOutcome,
        };
        currentKey = targetKey;
        seq += 1;
        const mySeq = seq;
        clearTimers();
        abortInFlight();
        const mode = effectiveQuery || topicScope ? 'hybrid' : 'fast';
        const runRes = await executeRun({ rawText: effectiveQuery, topicScope, pinSig, intent: cleanIntent, outcomeFilter: cleanOutcome, mode, mySeq, targetKey });
        if (runRes?.result)
            return runRes.result;
        if (settledSnapshot && settledKey === targetKey)
            return settledSnapshot;
        if (runRes?.error)
            throw runRes.error;
        return null;
    };
    const invalidate = () => {
        settledKey = '';
        settledSnapshot = null;
        clearTimers();
        abortInFlight();
    };
    const dispose = () => {
        disposed = true;
        clearTimers();
        abortInFlight();
    };
    return {
        onDraftChange,
        ensureReadyForSubmit,
        invalidate,
        dispose,
        getState: () => ({
            seq,
            phase,
            currentKey,
            settledKey,
            hasSettledSnapshot: Boolean(settledSnapshot),
            lastError,
        }),
    };
}
export function normalizeSearchBridgeQuery(raw = '', maxWords = 8) {
    const stopWords = new Set([
        'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'when',
        'what', 'which', 'where', 'how', 'why', 'who', 'are', 'was', 'were', 'have',
        'has', 'had', 'not', 'but', 'about', 'part', 'chapter', 'distilled', 'daily',
        'practice', 'brief', 'drill', 'question', 'pattern', 'analysis', 'study',
    ]);
    const tokens = String(raw || '')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[^\p{L}\p{N}\p{M}.%/-]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    const picked = [];
    const seen = new Set();
    for (const tok of tokens) {
        const clean = tok.replace(/^[./-]+|[./-]+$/g, '');
        if (!clean)
            continue;
        const low = clean.toLowerCase();
        if (clean.length < 2 || stopWords.has(low) || seen.has(low))
            continue;
        seen.add(low);
        picked.push(clean);
        if (picked.length >= Math.max(1, Number(maxWords) || 8))
            break;
    }
    return picked.join(' ');
}
export function buildStudyRemediationPrompt(input = {}) {
    const kind = String(input?.kind || 'quiz_item');
    const title = String(input?.title || 'Study Concept').trim();
    const subject = String(input?.subject || '').trim();
    if (kind === 'twin_drill') {
        return buildTwinDrillPrompt(input);
    }
    if (kind === 'semantic_cluster') {
        const concepts = (Array.isArray(input?.concepts) ? input.concepts : []).filter(Boolean).slice(0, 6);
        return [
            `Synthesize key exam traps and decision rules across the "${title}" semantic cluster${subject ? ` (${subject})` : ''}.`,
            concepts.length ? `Core concepts to connect: ${concepts.join(', ')}.` : '',
            'Compare overlapping exceptions across sources, cite matching [S#] references, and end with 2 exam-style trap drills.',
        ]
            .filter(Boolean)
            .join('\n');
    }
    if (kind === 'weak_radar') {
        const error = String(input?.error || '').trim();
        const action = String(input?.action || '').trim();
        return [
            `Help me fix this recurring Mistake Radar gap in ${subject ? `${subject} — ` : ''}${title}.`,
            error ? `Observed mistake: ${error}` : '',
            action ? `Planned corrective drill: ${action}` : '',
            'Pull the exact rule or shortcut from my KB sources with [S#] citations, explain why the trap happens, and give 1 unspoiled isomorphic Twin Drill (same structure, fresh numbers/names, answer verified via math/code before asking) plus 1 contrast check.',
        ]
            .filter(Boolean)
            .join('\n');
    }
    if (kind === 'flashcard') {
        const front = String(input?.front || input?.promptMarkdown || '').trim().slice(0, 700);
        const back = String(input?.back || '').trim().slice(0, 500);
        const hint = String(input?.hint || '').trim().slice(0, 200);
        const typeLabel = String(input?.typeLabel || '').trim();
        const provenance = String(input?.provenance || '').trim();
        const packLabel = String(input?.packName || input?.activePack?.name || 'domain').trim();
        return [
            `Help me master this active recall flashcard trap in ${subject ? `${subject} — ` : ''}${title}:`,
            front ? `\nFront Cue / Prompt:\n${front}` : '',
            back ? `\nOptimal Trigger / Rule:\n${back}` : '',
            hint ? `\nRecall Cue: ${hint}` : '',
            typeLabel || provenance ? `\nCard Type: ${[typeLabel, provenance].filter(Boolean).join(' · ')}` : '',
            `\nPull supporting patterns and exceptions from matching KB sources with [S#] citations, explain why this trap occurs in ${packLabel} workflows, and provide two targeted verification checks.`,
        ]
            .filter(Boolean)
            .join('\n');
    }
    if (kind === 'quiz_batch_summary') {
        const items = Array.isArray(input?.items) ? input.items.slice(0, 6) : [];
        const lines = items.map((it, i) => `${i + 1}. ${it.label || it.title} (${it.subjectLabel || it.subject || 'General'}): picked (${it.picked || '?'}), expected (${it.expected || '?'}) in ${Number(it.elapsedSec || 0).toFixed(1)}s`);
        return [
            'Build a focused remediation plan for these missed/slow Daily Practice Brief items:',
            ...lines,
            'For each item, pull supporting KB rules or patterns, pinpoint the fastest 5-second exam trigger, and give one unspoiled isomorphic Twin Drill (same structure, fresh numbers/names, answer verified via math/code first).',
        ].join('\n');
    }
    const promptText = String(input?.promptMarkdown || '').trim().slice(0, 700);
    const picked = String(input?.picked || '').trim();
    const expected = String(input?.expected || '').trim();
    const trigger = String(input?.trigger || '').trim();
    const thoughtProcess = String(input?.thoughtProcess || '').trim().slice(0, 320);
    return [
        `Break down why I ${picked && expected && picked !== expected ? `picked (${picked}) instead of (${expected})` : 'need faster mastery'} on ${title}${subject ? ` (${subject})` : ''}:`,
        promptText ? `\nQuestion:\n${promptText}` : '',
        thoughtProcess ? `\nBrief solution note: ${thoughtProcess}` : '',
        trigger ? `\n5-Second Trigger: ${trigger}` : '',
        '\nCross-reference relevant KB patterns/notes using [S#] citations, clarify the decision boundary, and pose one unspoiled isomorphic Twin Drill (same structure, fresh numbers/names, answer verified via math/code first) to clear this mistake cold.',
    ]
        .filter(Boolean)
        .join('\n');
}
export function buildCoordinatorRetrievalGroundingWithIndex({ goal = '', searchResults = [], coherentUnits = [], weakTopics = [], topFocus = [], semanticClusters = [], conflicts = [], contextIndex = null, priorContextIndex = null, maxChars = 2600, } = {}) {
    return stabilizeCoordinatorGrounding({
        goal,
        searchResults,
        coherentUnits,
        weakTopics,
        topFocus,
        semanticClusters,
        conflicts,
        priorContextIndex: contextIndex || priorContextIndex || null,
        maxChars,
    });
}
export function buildCoordinatorRetrievalGrounding({ goal = '', searchResults = [], coherentUnits = [], weakTopics = [], topFocus = [], semanticClusters = [], conflicts = [], contextIndex = null, priorContextIndex = null, maxChars = 2600, } = {}) {
    return stabilizeCoordinatorGrounding({
        goal,
        searchResults,
        coherentUnits,
        weakTopics,
        topFocus,
        semanticClusters,
        conflicts,
        priorContextIndex: contextIndex || priorContextIndex || null,
        maxChars,
    }).text;
}
export function normalizeKbPathKey(raw = '') {
    const s = String(raw || '').trim();
    if (!s)
        return '';
    const m = s.match(/(_ai_bundles\/.+)$/i);
    if (m)
        return m[1].replace(/\/+$/, '').toLowerCase();
    return s.replace(/^https?:\/\/[^/]+\//i, '').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
}
export function resolveLibraryPinTargetForKbResult(result = {}, catalogItems = []) {
    const r = result && typeof result === 'object' ? result : {};
    const list = Array.isArray(catalogItems) ? catalogItems : [];
    const rawUrl = String(r.url || '').trim();
    const rawB2 = String(r.b2Url || r.b2_url || '').trim();
    const rawRel = String(r.relPath || r.rel_path || '').trim();
    const topicKey = String(r.topicKey || r.topic_key || '').trim();
    const pathKeys = new Set([rawUrl, rawB2, rawRel].map(normalizeKbPathKey).filter(Boolean));
    const isMasteryLike = /mastery|l1\s*mastery/i.test(`${r.category || ''} ${r.kind || ''}`);
    let matched = null;
    if (pathKeys.size) {
        matched = list.find(it => {
            if (!it)
                return false;
            const itemKeys = [it.url, it.b2Url, it.relPath].map(normalizeKbPathKey).filter(Boolean);
            return itemKeys.some(k => pathKeys.has(k));
        }) || null;
    }
    if (!matched && topicKey) {
        if (isMasteryLike) {
            matched = list.find(it => it?.id === `pin-mastery-${topicKey}`) || null;
        }
        if (!matched) {
            matched = list.find(it => it?.id === `lib-topic-${topicKey}` || it?.id === `pin-mastery-${topicKey}`) || null;
        }
    }
    if (matched) {
        return { id: matched.id, item: matched, isCatalogMatch: true };
    }
    const rawSlugKey = Array.from(pathKeys)[0] || String(r.doc_id || topicKey || r.title || 'study-unit');
    const fullSlug = rawSlugKey
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'study-unit';
    let slug = fullSlug;
    if (fullSlug.length > 72) {
        let h = 0x811c9dc5;
        for (let i = 0; i < rawSlugKey.length; i += 1) {
            h ^= rawSlugKey.charCodeAt(i);
            h = Math.imul(h, 0x01000193);
        }
        const hash8 = (h >>> 0).toString(16).padStart(8, '0');
        slug = `${fullSlug.slice(0, 63).replace(/-+$/g, '')}-${hash8}`;
    }
    const id = `lib-kb-${slug}`;
    const cleanSummary = stripHtmlComments(String(r.summary || '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    const relPath = rawRel || Array.from(pathKeys).find(k => k.startsWith('_ai_bundles/')) || '';
    return {
        id,
        isCatalogMatch: false,
        item: {
            id,
            title: String(r.title || 'KB Study Unit').trim(),
            filterGroup: 'mastery',
            kindLabel: String(r.category || r.kind || 'KB Unit').trim(),
            originLabel: rawB2 && !rawUrl ? 'B2 Cloud' : 'KB Index',
            subject: String(r.subject || 'Study').trim(),
            summary: cleanSummary,
            url: rawUrl,
            b2Url: rawB2,
            relPath,
            topicKey,
            pinnable: true,
        },
    };
}
export function buildSearchTutorSeedPrompt(item = {}, { query = '', matchedQuestions = [], sectionPreview = '' } = {}) {
    const it = item && typeof item === 'object' ? item : {};
    const title = String(it.title || 'Study Unit').trim();
    const metaParts = [it.subject, it.kind || it.category, it.topicKey || it.topic_key]
        .map(v => String(v || '').trim())
        .filter(Boolean);
    const cleanQuery = String(query || '').trim().slice(0, 220);
    const qs = (Array.isArray(matchedQuestions) ? matchedQuestions : it.matchedQuestions || [])
        .map((q) => (typeof q === 'string' ? q : q?.q || ''))
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 2);
    const cleanPreview = stripHtmlComments(String(sectionPreview || ''))
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 550);
    return [
        `Help me master "${title}"${metaParts.length ? ` (${metaParts.join(' · ')})` : ''}.`,
        cleanQuery ? `Focus query: "${cleanQuery}"` : '',
        qs.length ? `Matched question focus:\n${qs.map((q, idx) => `${idx + 1}. ${q.slice(0, 200)}`).join('\n')}` : '',
        cleanPreview ? `Key KB section excerpt:\n${cleanPreview}` : '',
        'Explain the core exam rules, exception boundaries, and 5-second recognition triggers with [S#] citations, then give 2 quick verification checks.',
    ]
        .filter(Boolean)
        .join('\n\n');
}
export function buildWeakRadarDispatchGoal(topTopics = [], mistakes = [], maxTopics = 3, activePack = null) {
    const cap = Math.max(1, Math.min(5, Number(maxTopics) || 3));
    const topicLines = [];
    const seen = new Set();
    for (const entry of Array.isArray(topTopics) ? topTopics : []) {
        const label = String(Array.isArray(entry) ? entry[0] : (entry?.topic || entry || '')).trim();
        const count = Array.isArray(entry) ? Number(entry[1] || 0) : Number(entry?.count || 0);
        if (!label)
            continue;
        const norm = label.toLowerCase();
        if (seen.has(norm))
            continue;
        seen.add(norm);
        const matchedMistakes = (Array.isArray(mistakes) ? mistakes : [])
            .filter(m => `${m?.subject || ''} ${m?.topic || ''}`.toLowerCase().includes(norm))
            .slice(0, 2);
        const errNote = matchedMistakes.map(m => String(m?.error || '').trim()).filter(Boolean).join('; ');
        topicLines.push(`${label}${count > 0 ? ` (${count}x flagged)` : ''}${errNote ? ` — errors: ${errNote.slice(0, 120)}` : ''}`);
        if (topicLines.length >= cap)
            break;
    }
    if (!topicLines.length) {
        for (const m of Array.isArray(mistakes) ? mistakes : []) {
            const label = `${m?.subject ? `${m.subject}: ` : ''}${m?.topic || ''}`.trim();
            if (!label)
                continue;
            const norm = label.toLowerCase();
            if (seen.has(norm))
                continue;
            seen.add(norm);
            topicLines.push(`${label}${m?.error ? ` — ${String(m.error).slice(0, 100)}` : ''}`);
            if (topicLines.length >= cap)
                break;
        }
    }
    if (!topicLines.length) {
        const slotLabels = Array.isArray(activePack?.workspaceSlots) && activePack.workspaceSlots.length
            ? activePack.workspaceSlots.map((s) => s.label || s.shortLabel || s.id).join(', ')
            : 'Quant, Reasoning, English, and Banking GA';
        const packTitle = activePack?.name ? `${activePack.name} (${slotLabels})` : slotLabels;
        return `Audit my weakest ${packTitle} areas, diagnose recurring failure traps, and produce targeted verification checks.`;
    }
    return [
        'Remediate my top Weak Radar areas in parallel:',
        ...topicLines.map((ln, idx) => `${idx + 1}. ${ln}`),
        'For each area, extract exact KB boundary traps, fast recognition triggers, and 3 targeted verification checks with [S#] citations.',
    ].join('\n');
}
export function buildTopicTutorSeedPrompt(topicCard = {}) {
    const tc = topicCard && typeof topicCard === 'object' ? topicCard : {};
    const title = String(tc.title || tc.topic_label || 'Study Topic').trim();
    const subj = String(tc.subject_label || tc.subject || '').trim();
    const key = String(tc.topic_key || tc.topicKey || '').trim();
    const stats = [];
    if (Number(tc.sessions_count || 0) > 0)
        stats.push(`${tc.sessions_count} session(s)`);
    if (Number(tc.parts_count || 0) > 0)
        stats.push(`${tc.parts_count} part(s)`);
    return [
        `Launch a focused mastery session on "${title}"${subj ? ` (${subj})` : ''}${key ? ` [${key}]` : ''}.`,
        stats.length ? `Pack coverage: ${stats.join(' · ')}.` : '',
        'Summarize the L1 mastery rules & frequent mistake traps, give crisp 5-second exam triggers with [S#] citations, and test me with 2 progressive check questions.',
    ]
        .filter(Boolean)
        .join('\n\n');
}
export function enrichWorkerTasksWithCoordinatorGrounding(tasks = [], groundingData = {}, availableTopics = []) {
    const taskList = Array.isArray(tasks) ? tasks : [];
    const results = Array.isArray(groundingData?.results) ? groundingData.results : [];
    const cdus = Array.isArray(groundingData?.coherentUnits) ? groundingData.coherentUnits : [];
    const topics = Array.isArray(availableTopics) ? availableTopics : [];
    const validKeys = new Set(topics.map(t => String(t?.topic_key || t?.topicKey || '').trim()).filter(Boolean));
    const hasWordBoundary = (haystack, token) => {
        const clean = String(token || '').trim().toLowerCase();
        if (!clean)
            return false;
        const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
    };
    return taskList.map(rawTask => {
        const t = rawTask && typeof rawTask === 'object' ? { ...rawTask } : { title: 'Worker', prompt: '' };
        const hay = `${t.title || ''} ${t.prompt || ''}`.toLowerCase();
        let topicScope = String(t.topicScope || '').trim();
        if (topicScope && validKeys.size && !validKeys.has(topicScope)) {
            topicScope = '';
        }
        if (!topicScope) {
            let bestKey = '';
            let bestScore = 0;
            for (const r of results) {
                const rk = String(r?.topicKey || r?.topic_key || '').trim();
                if (!rk || (validKeys.size && !validKeys.has(rk)))
                    continue;
                const rHay = `${r?.title || ''} ${r?.subject || ''} ${rk}`.toLowerCase();
                const words = rHay.split(/[^a-z0-9]+/).filter(w => w.length >= 4);
                const overlap = words.reduce((acc, w) => (hasWordBoundary(hay, w) ? acc + 1 : acc), 0);
                if (overlap > bestScore) {
                    bestScore = overlap;
                    bestKey = rk;
                }
            }
            if (!bestKey) {
                for (const tp of topics) {
                    const tk = String(tp?.topic_key || tp?.topicKey || '').trim();
                    if (!tk)
                        continue;
                    const titleLow = String(tp?.title || '').toLowerCase();
                    if (titleLow && titleLow.length >= 4 && hasWordBoundary(hay, titleLow)) {
                        bestKey = tk;
                        break;
                    }
                    const slugPart = tk.split('/').pop() || '';
                    if (slugPart.length >= 4 && hasWordBoundary(hay, slugPart)) {
                        bestKey = tk;
                        break;
                    }
                }
            }
            if (bestKey)
                topicScope = bestKey;
        }
        const matchingCdus = cdus
            .filter((u) => {
            if (topicScope && String(u?.topicKey || u?.topic_key || '') === topicScope)
                return true;
            const uTitle = String(u?.title || '').toLowerCase();
            return uTitle && uTitle.split(/\s+/).some((w) => w.length >= 5 && hasWordBoundary(hay, w));
        })
            .slice(0, 2)
            .map((u) => `${u.title || 'CDU'} p${u.partRange?.[0] || '?'}-${u.partRange?.[1] || '?'}`);
        const matchingHits = results
            .filter((r) => (topicScope && String(r?.topicKey || r?.topic_key || '') === topicScope) ||
            String(r?.title || '').toLowerCase().split(/\s+/).some((w) => w.length >= 5 && hasWordBoundary(hay, w)))
            .slice(0, 2)
            .map((r) => String(r?.title || '').trim())
            .filter(Boolean);
        const searchIntent = /weak|trap|mistake|error|remediat|fix/i.test(hay)
            ? 'studio_remediate'
            : /ga|banking|current|rbi|kisan|scheme/i.test(hay)
                ? 'studio_verify_ga'
                : 'tutor';
        return {
            ...t,
            topicScope,
            searchIntent,
            groundingHint: Array.from(new Set([...matchingCdus, ...matchingHits])).slice(0, 3).join('; '),
        };
    });
}
//# sourceMappingURL=retrieval-grounding.js.map