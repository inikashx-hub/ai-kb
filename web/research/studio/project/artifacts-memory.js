import { escapeHtml, formatStudyRichText, isTwinDrillSubject, normalizeConfidence, stripHtmlComments, } from "../studio-core.js";
import { evaluateNemoriPredictionError, } from "../../data/remem-episodic.js";
import { detectCrossSourceContradictions, sliceAnchorBlock, } from "../../data/search/index.js";
import { assessMemoryPoisoningRisk, } from "../../security/security-core.js";
import { LIBOS_GENESIS_EVIDENCE_HASH, bindMemoryProvenanceSync, endorseLibOsArtifact, isPrivilegedTrustRole, verifyArtifactProvenanceSync, } from "../../security/security-core.js";
import { formatProjectSourcePromptHeader, makeThreadUid, normalizeMemoryEntries, parseTagAttrs, } from "../project-helpers.js";
// ============================================================================
// Context artifacts & memory helpers (consolidated in artifacts-memory.ts)
// ============================================================================
/**
 * Project context assembly, artifact parsing, sandbox srcdoc/bridge validation,
 * markdown rendering, quiz evaluation, and LibOS-verified memory provenance.
 */
export const DEFAULT_MENTOR_FALLBACK = `# Banking Exam Mentor Profile (SBI PO 2027)
1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.
2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end:
   [TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill> | Conf: <High/Med/Low>]
3. Keep formulas, approximation tricks, and puzzle conditions crisp with explicit citations ([S1], [S2], ...) to loaded study sources.
4. Answer-Withholding Help Ladder (active practice): never leak the final answer, option letter, or full derivation on the first turn. Escalate one rung per turn: (1) Nudge -> (2) Concept cue (no numbers) -> (3) Friction/trap check -> (4) Partial next step -> (5) Full Mains derivation + Prelims shortcut (only after 2 failed tries, mock review, or "show full").
5. GuideEval Check (before grading a wrong answer): (1) Perceive state (confidently wrong / careless / time-pressure / blank), (2) Orchestrate one matching move and name the single error trap (Conceptual / Calculation / Time-Trap / Reading / Guessing), (3) Elicit one recall question: "What 5-second trigger catches this next time?".
6. Alternative-Method & Counterexample Check: verify the student's final condition and test edge-case counterexamples (negatives, fractions, zero, "only a few") first. Never reject a valid shortcut unless a specific counterexample breaks it (name it); never validate a flawed step just because the final answer matches.
7. Verified Isomorphic Twin Drill: after any Quant/DI or Reasoning [TRACK | ...] mistake, offer a 1-line unspoiled Twin Drill (same structure, fresh numbers/names) with its answer verified via calc/JS/math check first; clear the error only once solved cold.`;
export function cleanMentorProfileInstructions(rawMd) {
    let txt = String(rawMd || '').replace(/\r\n/g, '\n').trim();
    txt = txt.replace(/^markdown\s*\n+/i, '');
    txt = stripHtmlComments(txt).trim();
    return txt || DEFAULT_MENTOR_FALLBACK;
}
export function pickPreservedSourceSignals(src = {}) {
    return {
        subject: String(src.subject || '').trim(),
        topicKey: String(src.topicKey || src.topic_key || '').trim(),
        docType: String(src.docType || src.doc_type || '').trim(),
        granularity: String(src.granularity || '').trim().toUpperCase(),
        diversityBucket: String(src.diversityBucket || '').trim(),
        outcome: String(src.outcome || '').trim().toUpperCase(),
        bestFacet: String(src.bestFacet || '').trim(),
        vecReason: String(src.vecReason || '').trim(),
        clauseRisk: Number(src.clauseRisk || 0),
        riskScore: Number(src.riskScore || 0),
        spikeFlagged: Boolean(src.spikeFlagged),
        viaGraph: Boolean(src.viaGraph),
        graphReason: String(src.graphReason || '').trim(),
        viaBridge: Boolean(src.viaBridge),
        bridgeReason: String(src.bridgeReason || '').trim(),
        hits: Array.isArray(src.hits) ? src.hits.slice(0, 8).map((h) => String(h || '').trim()).filter(Boolean) : [],
        hooks: Array.isArray(src.hooks) ? src.hooks.slice(0, 6).map((h) => String(h || '').trim()).filter(Boolean) : [],
        archetypes: Array.isArray(src.archetypes) ? src.archetypes.slice(0, 6).map((a) => String(a || '').trim()).filter(Boolean) : [],
    };
}
function getConflictDedupeInfo(cf = {}) {
    const unit = String(cf.unit || '').trim().toLowerCase();
    const topic = String(cf.topicLabel || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const topicTokens = new Set(topic.split(/[^a-z0-9]+/).filter(Boolean));
    const vals = (Array.isArray(cf.claims) ? cf.claims : [])
        .map((c) => String(c?.normVal ?? c?.valueText ?? '').trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join(',');
    return { unit, topic, topicTokens, vals };
}
function isSameNormalizedConflict(aInfo, bInfo) {
    if (aInfo.unit !== bInfo.unit || aInfo.vals !== bInfo.vals)
        return false;
    if (aInfo.topic === bInfo.topic)
        return true;
    let overlap = 0;
    for (const tok of aInfo.topicTokens) {
        if (bInfo.topicTokens.has(tok))
            overlap += 1;
    }
    return overlap >= 2;
}
function enrichConflictClaimCiteKeys(cf, includedSources = []) {
    if (!cf || typeof cf !== 'object')
        return null;
    const claims = Array.isArray(cf.claims)
        ? cf.claims.map((cl) => {
            if (!cl || typeof cl !== 'object')
                return cl;
            if (cl.citeKey)
                return cl;
            const docNeedle = String(cl.docId || '').trim().toLowerCase();
            const titleNeedle = String(cl.title || '').trim().toLowerCase();
            const match = (includedSources || []).find(s => {
                const sid = String(s.id || '').toLowerCase();
                const stitle = String(s.title || '').toLowerCase();
                if (docNeedle && (sid === docNeedle || sid.includes(docNeedle) || String(s.url || '').toLowerCase().includes(docNeedle))) {
                    return true;
                }
                return Boolean(titleNeedle && stitle && (stitle === titleNeedle || stitle.includes(titleNeedle) || titleNeedle.includes(stitle)));
            });
            return match ? { ...cl, citeKey: match.citeKey } : cl;
        })
        : [];
    return { ...cf, claims };
}
export function mergeExternalAndSliceConflicts(sliceConflicts = [], externalConflicts = [], includedSources = [], maxConflicts = 4) {
    const merged = [];
    const seenInfos = [];
    for (const cf of Array.isArray(sliceConflicts) ? sliceConflicts : []) {
        const info = getConflictDedupeInfo(cf);
        if (seenInfos.some(prev => isSameNormalizedConflict(prev, info)))
            continue;
        seenInfos.push(info);
        merged.push(cf);
        if (merged.length >= maxConflicts)
            return merged;
    }
    for (const rawCf of Array.isArray(externalConflicts) ? externalConflicts : []) {
        const cf = enrichConflictClaimCiteKeys(rawCf, includedSources);
        if (!cf)
            continue;
        const info = getConflictDedupeInfo(cf);
        if (seenInfos.some(prev => isSameNormalizedConflict(prev, info)))
            continue;
        seenInfos.push(info);
        merged.push(cf);
        if (merged.length >= maxConflicts)
            break;
    }
    return merged;
}
export function assembleProjectContext(sources, opts = {}) {
    const maxChars = Math.max(2000, Number(opts.maxChars || 48000));
    const defaultDynamicCap = Math.max(1200, Number(opts.perDocChars || 9000));
    const defaultPinnedCap = Math.max(1800, Number(opts.perPinnedChars || 14000));
    const pinnedSet = new Set(opts.pinnedIds || []);
    const list = Array.isArray(sources) ? sources : [];
    const deduped = [];
    const seen = new Set();
    let rawSourceChars = 0;
    let pinnedCount = 0;
    let dynamicCount = 0;
    for (const src of list) {
        if (!src || !String(src.text || '').trim())
            continue;
        const key = String(src.id || src.url || src.title || deduped.length);
        if (seen.has(key))
            continue;
        seen.add(key);
        const isPinned = Boolean(src.pinned) || pinnedSet.has(src.id) || pinnedSet.has(src.url);
        const cleanText = String(src.text).replace(/\r\n/g, '\n').trim();
        const rawLen = Math.max(cleanText.length, Number(src.rawChars || 0));
        rawSourceChars += rawLen;
        if (isPinned)
            pinnedCount += 1;
        else
            dynamicCount += 1;
        deduped.push({
            id: String(src.id || key),
            title: String(src.title || 'Study Source').trim(),
            category: String(src.category || 'KB').trim(),
            url: String(src.url || '').trim(),
            relPath: String(src.relPath || '').trim(),
            pinned: isPinned,
            origin: isPinned ? 'pinned' : 'dynamic',
            score: Number(src.score || 0),
            rawChars: rawLen,
            llmVerified: Boolean(src.llmVerified),
            date: String(src.date || '').trim(),
            cduId: String(src.cduId || '').trim(),
            isCoherentUnit: Boolean(src.isCoherentUnit),
            partRange: Array.isArray(src.partRange) ? src.partRange.slice(0, 2) : null,
            partCount: Number(src.partCount || (src.isCoherentUnit ? 2 : 1)),
            matchedQuestions: Array.isArray(src.matchedQuestions) ? src.matchedQuestions.slice(0, 6) : [],
            ...pickPreservedSourceSignals(src),
            text: cleanText,
        });
    }
    deduped.sort((a, b) => {
        if (a.pinned !== b.pinned)
            return a.pinned ? -1 : 1;
        return b.score - a.score;
    });
    const includedSources = [];
    const targetQueryStr = String(opts.targetQuery || '').trim();
    let usedChars = 0;
    let droppedCount = 0;
    for (const src of deduped) {
        const remaining = maxChars - usedChars;
        if (remaining < 240) {
            droppedCount += 1;
            continue;
        }
        const perDocCap = src.pinned
            ? Math.min(remaining, defaultPinnedCap)
            : Math.min(remaining, defaultDynamicCap);
        let excerpt = src.text;
        let truncated = false;
        if (excerpt.length > perDocCap) {
            const targetCap = Math.max(180, perDocCap - 24);
            if (targetQueryStr) {
                const sliced = sliceAnchorBlock(excerpt, targetQueryStr, targetCap);
                if (sliced && sliced.length > 0) {
                    excerpt = sliced.length + 18 <= perDocCap ? `${sliced}\n...[truncated]` : sliced.slice(0, perDocCap);
                }
                else {
                    excerpt = excerpt.slice(0, targetCap).trimEnd() + '\n...[truncated]';
                }
            }
            else {
                excerpt = excerpt.slice(0, targetCap).trimEnd() + '\n...[truncated]';
            }
            truncated = true;
        }
        const citeKey = `S${includedSources.length + 1}`;
        usedChars += excerpt.length;
        includedSources.push({
            citeKey,
            id: src.id,
            title: src.title,
            category: src.category,
            url: src.url,
            relPath: src.relPath,
            pinned: src.pinned,
            origin: src.origin,
            score: src.score,
            rawChars: src.rawChars,
            llmVerified: src.llmVerified,
            date: src.date,
            cduId: src.cduId,
            isCoherentUnit: src.isCoherentUnit,
            partRange: src.partRange,
            partCount: src.partCount,
            matchedQuestions: src.matchedQuestions,
            ...pickPreservedSourceSignals(src),
            chars: excerpt.length,
            truncated,
            text: excerpt,
        });
    }
    const unprunedChars = Math.max(usedChars, Number(opts.unprunedChars || rawSourceChars || usedChars));
    const savedChars = Math.max(0, unprunedChars - usedChars);
    const savedPct = unprunedChars > 0 ? Math.round((savedChars / unprunedChars) * 100) : 0;
    const sliceConflicts = detectCrossSourceContradictions(includedSources, targetQueryStr, {
        ignoreQueryFilter: !targetQueryStr,
        maxConflicts: 4,
    });
    const externalConflicts = Array.isArray(opts.externalConflicts) ? opts.externalConflicts : [];
    const conflicts = mergeExternalAndSliceConflicts(sliceConflicts, externalConflicts, includedSources, 4);
    const coherentUnitCount = includedSources.filter(s => s.isCoherentUnit).length;
    return {
        includedSources,
        conflicts,
        totalChars: usedChars,
        estTokens: Math.ceil(usedChars / 4),
        droppedCount,
        maxChars,
        budgetStats: {
            unprunedChars,
            usedChars,
            savedChars,
            savedPct,
            pinnedCount,
            dynamicCount,
            coherentUnitCount,
            conflictCount: conflicts.length,
            preSliceConflictCount: externalConflicts.length,
            targetQuery: targetQueryStr,
            budgetTier: String(opts.budgetTier || 'standard'),
            retrievalMode: String(opts.retrievalMode || 'hybrid'),
            intent: String(opts.intent || 'tutor'),
            outcomeFilter: String(opts.outcomeFilter || ''),
            qbat: opts.qbat && typeof opts.qbat === 'object' ? opts.qbat : null,
        },
    };
}
export function normalizeArtifactType(rawType, content) {
    const t = String(rawType || '').trim().toLowerCase();
    if (t === 'py' || t === 'python')
        return 'python';
    if (t === 'js' || t === 'javascript')
        return 'javascript';
    if (t === 'slides' || t === 'slide' || t === 'deck' || t === 'pptx' || t === 'presentation')
        return 'slides';
    if (t === 'sheet' || t === 'spreadsheet' || t === 'xlsx' || t === 'csv')
        return 'sheet';
    if (t === 'dashboard' || t === 'chart' || t === 'kpi')
        return 'dashboard';
    if (t === 'html' || t === 'svg' || t === 'quiz' || t === 'table' || t === 'markdown') {
        return t;
    }
    const trimmed = String(content || '').trim();
    if (/^(?:<!doctype html|<html|<svg)/i.test(trimmed))
        return 'html';
    if (trimmed.includes('|---'))
        return 'table';
    return 'markdown';
}
export function normalizeArtifactKey(rawKey = '', fallbackTitle = '') {
    const src = String(rawKey || fallbackTitle || '').trim().toLowerCase();
    return src
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}
export function normalizeArtifactQuizData(rawInput, fallbackTitle = 'Study Drill Quiz') {
    let obj = rawInput;
    if (typeof rawInput === 'string') {
        let cleaned = rawInput.trim();
        const fenceMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
        if (fenceMatch)
            cleaned = fenceMatch[1].trim();
        if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
            const braceStart = cleaned.indexOf('{');
            const braceEnd = cleaned.lastIndexOf('}');
            if (braceStart !== -1 && braceEnd > braceStart) {
                cleaned = cleaned.slice(braceStart, braceEnd + 1);
            }
        }
        try {
            obj = JSON.parse(cleaned);
        }
        catch {
            return { ok: false, error: 'Quiz payload must be valid JSON.' };
        }
    }
    if (Array.isArray(obj)) {
        obj = { questions: obj };
    }
    if (!obj || typeof obj !== 'object') {
        return { ok: false, error: 'Quiz JSON must be an object with a questions array.' };
    }
    const rawQuestions = Array.isArray(obj.questions)
        ? obj.questions
        : Array.isArray(obj.items)
            ? obj.items
            : [];
    const questions = [];
    for (let i = 0; i < rawQuestions.length && questions.length < 30; i++) {
        const q = rawQuestions[i];
        if (!q || typeof q !== 'object')
            continue;
        const prompt = String(q.prompt || q.question || q.q || '').trim().slice(0, 2000);
        const rawOpts = Array.isArray(q.options) ? q.options : Array.isArray(q.choices) ? q.choices : [];
        const optionEntries = rawOpts
            .map((o, origIdx) => ({ text: String(o ?? '').trim().slice(0, 500), origIdx }))
            .filter((e) => Boolean(e.text))
            .slice(0, 5);
        const options = optionEntries.map((e) => e.text);
        if (!prompt || options.length < 2)
            continue;
        const parseExplicitIdx = (val) => {
            if (typeof val === 'number')
                return Number.isInteger(val) ? val : -1;
            if (typeof val === 'string' && /^\d+$/.test(val.trim()))
                return Number(val.trim());
            return -1;
        };
        const rawCorrectIndex = parseExplicitIdx(q.correctIndex) >= 0
            ? parseExplicitIdx(q.correctIndex)
            : parseExplicitIdx(q.answerIndex);
        let correctIndex = -1;
        if (rawCorrectIndex >= 0) {
            correctIndex = optionEntries.findIndex((e) => e.origIdx === rawCorrectIndex);
        }
        if (correctIndex < 0 && typeof q.answer === 'string') {
            const ans = q.answer.trim().toUpperCase();
            if (/^[A-E]$/.test(ans)) {
                const letterOrig = ans.charCodeAt(0) - 65;
                correctIndex = optionEntries.findIndex((e) => e.origIdx === letterOrig);
            }
            else {
                const matchIdx = options.findIndex((o) => o.toLowerCase() === q.answer.trim().toLowerCase());
                if (matchIdx >= 0)
                    correctIndex = matchIdx;
            }
        }
        if (correctIndex < 0 || correctIndex >= options.length)
            continue;
        let distractorBugs = [];
        const rawBugs = q.distractorBugs || q.distractor_bugs || q.optionBugs;
        if (Array.isArray(rawBugs)) {
            distractorBugs = optionEntries.map((entry, i) => i === correctIndex ? '' : String(rawBugs[entry.origIdx] || '').replace(/[|\r\n]+/g, ' ').trim().slice(0, 140));
        }
        else if (rawBugs && typeof rawBugs === 'object') {
            distractorBugs = optionEntries.map((entry, i) => {
                if (i === correctIndex)
                    return '';
                const origLetter = String.fromCharCode(65 + entry.origIdx);
                const curLetter = String.fromCharCode(65 + i);
                const rawVal = rawBugs[entry.origIdx] ??
                    rawBugs[String(entry.origIdx)] ??
                    rawBugs[origLetter] ??
                    rawBugs[origLetter.toLowerCase()] ??
                    rawBugs[i] ??
                    rawBugs[String(i)] ??
                    rawBugs[curLetter] ??
                    rawBugs[curLetter.toLowerCase()] ??
                    '';
                return String(rawVal || '').replace(/[|\r\n]+/g, ' ').trim().slice(0, 140);
            });
        }
        const hasDistractorBugs = distractorBugs.some(Boolean);
        questions.push({
            id: String(q.id || `q${questions.length + 1}`).slice(0, 40),
            prompt,
            passage: String(q.passage || q.context || '').trim().slice(0, 2500),
            options,
            correctIndex,
            ...(hasDistractorBugs ? { distractorBugs } : {}),
            hint: String(q.hint || '').trim().slice(0, 500),
            explanation: String(q.explanation || q.solution || '').trim().slice(0, 1800),
            subject: String(q.subject || obj.subject || 'SBI PO').trim().slice(0, 48),
            topic: String(q.topic || obj.topic || 'Mixed Drill').trim().slice(0, 80),
            conceptTag: String(q.conceptTag || q.tag || '').trim().slice(0, 80),
            citeKey: String(q.citeKey || '').trim().slice(0, 12),
        });
    }
    if (!questions.length) {
        return { ok: false, error: 'Quiz must contain at least 1 question with 2+ options.' };
    }
    const rawMarks = Number(obj.marksPerQuestion);
    const marksPerQuestion = Number.isFinite(rawMarks) && rawMarks > 0 && rawMarks <= 10 ? rawMarks : 1;
    const hasExplicitNeg = obj.negativeMark !== null &&
        obj.negativeMark !== undefined &&
        String(obj.negativeMark).trim() !== '' &&
        typeof obj.negativeMark !== 'boolean';
    const rawNeg = hasExplicitNeg ? Number(obj.negativeMark) : Number.NaN;
    const negativeMark = Number.isFinite(rawNeg) && rawNeg >= 0 && rawNeg <= 5 ? rawNeg : 0.25;
    const rawLimit = Number(obj.timeLimitSec || obj.durationSec);
    const timeLimitSec = Number.isFinite(rawLimit) && rawLimit >= 30 && rawLimit <= 7200
        ? Math.round(rawLimit)
        : Math.max(90, questions.length * 45);
    return {
        ok: true,
        quiz: {
            title: String(obj.title || fallbackTitle || 'Study Drill Quiz').trim().slice(0, 120),
            subject: String(obj.subject || questions[0].subject || 'SBI PO').trim().slice(0, 48),
            topic: String(obj.topic || questions[0].topic || 'Mixed Drill').trim().slice(0, 80),
            timeLimitSec,
            marksPerQuestion,
            negativeMark,
            questions,
        },
    };
}
export function resolveArtifactQuizSources(artifact = null, threads = [], activeSources = []) {
    const artId = String(artifact?.id || '').trim();
    const artTitle = String(artifact?.title || '').trim();
    const idMatch = artId.match(/^art-(.+)-\d+$/);
    const targetNodeId = idMatch ? idMatch[1] : '';
    const normalizePool = (pool) => (Array.isArray(pool) ? pool : []).map((s, idx) => s && typeof s === 'object' && !s.citeKey
        ? {
            ...s,
            citeKey: s.tag || `S${idx + 1}`,
            title: s.title || s.label || s.relPath || s.path || 'KB Source',
            category: s.category || s.type || 'KB',
            text: s.text ?? s.excerpt ?? '',
        }
        : s);
    for (const th of Array.isArray(threads) ? threads : []) {
        if (!th || !Array.isArray(th.nodes))
            continue;
        for (const node of th.nodes) {
            if (!node || !Array.isArray(node.sources) || !node.sources.length)
                continue;
            if (targetNodeId && node.id === targetNodeId) {
                return normalizePool(node.sources);
            }
            if (artId && typeof node.text === 'string' && node.text.includes(`[[ARTIFACT:${artId}|`)) {
                return normalizePool(node.sources);
            }
            if (artTitle && typeof node.text === 'string' && node.text.includes(`title="${artTitle}"`)) {
                return normalizePool(node.sources);
            }
        }
    }
    return normalizePool(activeSources);
}
export function evaluateArtifactQuiz(quiz, answersMap = {}, timingsMap = {}, confidenceMap = {}) {
    if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) {
        return {
            total: 0,
            attempted: 0,
            correct: 0,
            wrong: 0,
            unanswered: 0,
            rawScore: 0,
            maxScore: 0,
            accuracyPct: 0,
            totalSec: 0,
            perQuestion: [],
            trackTags: [],
            flashcards: [],
        };
    }
    const marksPerQ = Number(quiz.marksPerQuestion) > 0 ? Number(quiz.marksPerQuestion) : 1;
    const hasExplicitNeg = quiz.negativeMark !== null &&
        quiz.negativeMark !== undefined &&
        String(quiz.negativeMark).trim() !== '' &&
        typeof quiz.negativeMark !== 'boolean';
    const rawNeg = hasExplicitNeg ? Number(quiz.negativeMark) : Number.NaN;
    const negMark = Number.isFinite(rawNeg) && rawNeg >= 0 ? rawNeg : 0.25;
    let correct = 0;
    let wrong = 0;
    let unanswered = 0;
    let totalSec = 0;
    const perQuestion = [];
    const trackTags = [];
    const flashcards = [];
    const seenTracks = new Set();
    for (const q of quiz.questions) {
        const rawAns = answersMap[q.id];
        const numericAns = typeof rawAns === 'number'
            ? rawAns
            : typeof rawAns === 'string' && /^-?\d+$/.test(rawAns.trim())
                ? Number(rawAns.trim())
                : NaN;
        const hasAns = Number.isInteger(numericAns) && numericAns >= 0 && numericAns < q.options.length;
        const selectedIndex = hasAns ? numericAns : -1;
        const isCorrect = hasAns && selectedIndex === q.correctIndex;
        const elapsedSec = Math.max(0, Math.round(Number(timingsMap[q.id] || 0)));
        totalSec += elapsedSec;
        if (!hasAns)
            unanswered += 1;
        else if (isCorrect)
            correct += 1;
        else
            wrong += 1;
        const isSlow = elapsedSec > 75;
        const conf = normalizeConfidence(confidenceMap?.[q.id] || '');
        const misconception = hasAns && !isCorrect && Array.isArray(q.distractorBugs)
            ? String(q.distractorBugs[selectedIndex] || '').trim()
            : '';
        let trackTag = '';
        if ((hasAns && !isCorrect) || isSlow) {
            const errType = hasAns && !isCorrect ? (isSlow ? 'Time-Trap' : 'Conceptual') : 'Time-Trap';
            const optLetter = selectedIndex >= 0 ? String.fromCharCode(65 + selectedIndex) : '';
            const act = misconception
                ? `Picked (${optLetter}) bug: ${misconception}`.slice(0, 120)
                : q.explanation
                    ? String(q.explanation).replace(/\s+/g, ' ').slice(0, 110)
                    : `Review ${q.topic || quiz.topic}: ${q.options[q.correctIndex] || ''}`.slice(0, 110);
            const confPart = conf ? ` | Conf: ${conf}` : '';
            trackTag = `[TRACK | Subject: ${q.subject || quiz.subject} | Topic: ${q.topic || quiz.topic} | Platform: Artifact Quiz | Error: ${errType} | Action: ${act}${confPart}]`;
            if (!seenTracks.has(trackTag)) {
                seenTracks.add(trackTag);
                trackTags.push(trackTag);
            }
            flashcards.push({
                id: `quizfc-${q.id}-${String(q.prompt).slice(0, 18).replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
                subject: q.subject || quiz.subject || 'SBI PO',
                topic: q.topic || quiz.topic || 'Artifact Drill',
                type: 'Artifact Drill',
                ...(conf ? { conf } : {}),
                ...(misconception ? { misconception } : {}),
                front: q.prompt,
                back: `Answer: ${q.options[q.correctIndex] || ''}${misconception ? `\n\nTrap (${optLetter}): ${misconception}` : ''}${q.explanation ? `\n\n${q.explanation}` : ''}`,
                hint: [q.hint || '', conf ? `Conf: ${conf}` : ''].filter(Boolean).join(' · '),
            });
        }
        perQuestion.push({
            id: q.id,
            selectedIndex,
            correctIndex: q.correctIndex,
            attempted: hasAns,
            isCorrect,
            isSlow,
            elapsedSec,
            ...(conf ? { conf } : {}),
            ...(misconception ? { misconception } : {}),
            trackTag,
        });
    }
    const attempted = correct + wrong;
    const rawScore = Number((correct * marksPerQ - wrong * negMark).toFixed(2));
    const maxScore = Number((quiz.questions.length * marksPerQ).toFixed(2));
    const accuracyPct = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
    return {
        total: quiz.questions.length,
        attempted,
        correct,
        wrong,
        unanswered,
        rawScore,
        maxScore,
        accuracyPct,
        totalSec,
        perQuestion,
        trackTags,
        flashcards,
    };
}
export function parseArtifactsFromResponse(rawMarkdown, idPrefix = 'art') {
    const raw = String(rawMarkdown || '').replace(/\r\n/g, '\n');
    const artifacts = [];
    let seq = 0;
    const pushCapturedArtifact = (attrs, body) => {
        const content = String(body || '').trim();
        if (!content)
            return '';
        seq += 1;
        const id = `${idPrefix}-${seq}`;
        const title = attrs.title || `Study Artifact ${seq}`;
        const type = normalizeArtifactType(attrs.type, content);
        const parsedVersion = Number.parseInt(String(attrs.version || ''), 10);
        const version = Number.isFinite(parsedVersion) && parsedVersion >= 1 ? parsedVersion : 1;
        const artifactKey = attrs.key ? normalizeArtifactKey(attrs.key, title) : '';
        let quizData = null;
        let normalizedContent = content;
        if (type === 'quiz') {
            const quizRes = normalizeArtifactQuizData(content, title);
            if (quizRes.ok) {
                quizData = quizRes.quiz;
                normalizedContent = JSON.stringify(quizRes.quiz, null, 2);
            }
        }
        artifacts.push({
            id,
            title,
            type,
            content: normalizedContent,
            ...(artifactKey ? { artifactKey } : {}),
            version,
            ...(quizData ? { quizData } : {}),
        });
        const markerTitle = title.replace(/[|\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || `Study Artifact ${seq}`;
        return `\n\n[[ARTIFACT:${id}|${markerTitle}|${type}]]\n\n`;
    };
    const closedRe = /<(kb-artifact|artifact)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let cleanText = raw.replace(closedRe, (_full, _tag, attrStr, body) => {
        return pushCapturedArtifact(parseTagAttrs(attrStr), body);
    });
    // Parse fenced ```artifact blocks while honoring nested triple-backtick fences (AM-07)
    const fencedLines = cleanText.split('\n');
    const rebuiltLines = [];
    let idx = 0;
    while (idx < fencedLines.length) {
        const startMatch = fencedLines[idx].match(/^```artifact(?:\s+([^\n]*))?\s*$/i);
        if (!startMatch) {
            rebuiltLines.push(fencedLines[idx]);
            idx += 1;
            continue;
        }
        const header = startMatch[1] || '';
        let nestDepth = 0;
        let endIdx = -1;
        for (let j = idx + 1; j < fencedLines.length; j += 1) {
            const ln = fencedLines[j];
            const fenceLine = ln.match(/^```([^\s`]*)?\s*$/);
            if (fenceLine) {
                const lang = (fenceLine[1] || '').trim();
                if (lang) {
                    nestDepth += 1;
                }
                else if (nestDepth > 0) {
                    nestDepth -= 1;
                }
                else {
                    endIdx = j;
                    break;
                }
            }
        }
        if (endIdx === -1) {
            rebuiltLines.push(fencedLines[idx]);
            idx += 1;
            continue;
        }
        const body = fencedLines.slice(idx + 1, endIdx).join('\n');
        const attrs = parseTagAttrs(header);
        if (!attrs.title && header && !header.includes('=')) {
            attrs.title = header.trim();
        }
        rebuiltLines.push(pushCapturedArtifact(attrs, body));
        idx = endIdx + 1;
    }
    cleanText = rebuiltLines.join('\n');
    let pendingArtifact = null;
    const openMatch = cleanText.match(/<(kb-artifact|artifact)\b([^>]*)>([\s\S]*)$/i);
    if (openMatch) {
        const attrs = parseTagAttrs(openMatch[2]);
        pendingArtifact = {
            title: attrs.title || 'Generating Artifact',
            type: normalizeArtifactType(attrs.type, openMatch[3]),
            chars: openMatch[3].length,
        };
        cleanText = cleanText.slice(0, openMatch.index).trimEnd();
    }
    cleanText = cleanText.replace(/\n{3,}/g, '\n\n').trim();
    return { cleanText, artifacts, pendingArtifact };
}
export function mergeProjectMemory(existingMemory, newNotes, maxChars = 6000) {
    const safeMaxChars = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 6000;
    const baseLines = String(existingMemory || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(l => l.trimEnd())
        .filter(l => l.trim().length > 0);
    const seenNorm = new Set(baseLines.map(l => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
    const additions = Array.isArray(newNotes) ? newNotes : [newNotes];
    for (const rawNote of additions) {
        const clean = String(rawNote || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim();
        if (!clean || clean.length < 4)
            continue;
        const norm = clean.toLowerCase();
        if (seenNorm.has(norm))
            continue;
        seenNorm.add(norm);
        baseLines.push(`- ${clean}`);
    }
    let joined = baseLines.join('\n');
    while (joined.length > safeMaxChars && baseLines.length > 1) {
        baseLines.shift();
        joined = baseLines.join('\n');
    }
    return joined.slice(0, safeMaxChars);
}
export function recordMemoryNotesWithProvenance({ existingMemory = '', existingEntries = [], notes = [], sourceThreadId = '', sourceTitle = '', sourceRole = 'worker', tainted = false, taintedReason = '', runId = '', stepSeq = 0, round = 0, claimedTrustRole = '', parentEvidenceHash = LIBOS_GENESIS_EVIDENCE_HASH, stepEvidenceHash = '', endorsedBy = '', bypassPredictCalibrate = false, minNoveltyThreshold = 0.24, nowIso = new Date().toISOString(), } = {}) {
    const entries = normalizeMemoryEntries(existingEntries, 80);
    const approvedSet = new Set(String(existingMemory || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(l => l.replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase())
        .filter(Boolean));
    const pendingSet = new Set(entries.filter(e => e.status === 'quarantined').map(e => String(e.text).toLowerCase()));
    const acceptedClean = [];
    const quarantinedNew = [];
    let skippedRedundantCount = 0;
    const approvedExistingEpisodes = entries
        .filter((e) => String(e?.status || 'approved').toLowerCase() !== 'quarantined')
        .map((e, idx) => ({
        id: String(e?.id || idx),
        title: String(e?.sourceTitle || ''),
        summary: String(e?.text || ''),
        sourceKind: 'memory_entry',
        taintStatus: 'approved',
    }));
    for (const rawNote of Array.isArray(notes) ? notes : []) {
        const clean = String(rawNote || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 320);
        if (clean.length < 4)
            continue;
        const norm = clean.toLowerCase();
        if (approvedSet.has(norm) || pendingSet.has(norm)) {
            skippedRedundantCount += 1;
            continue;
        }
        const memGuard = assessMemoryPoisoningRisk(clean, { existingMemory, tainted });
        const entryId = makeThreadUid('mem');
        const preEscalation = Boolean(claimedTrustRole && isPrivilegedTrustRole(claimedTrustRole) && !endorsedBy);
        const computedTaintReason = preEscalation
            ? `Agent libOS: self-authored memory attempted privileged role "${claimedTrustRole}" without endorsement`
            : taintedReason || memGuard.reasons.join('; ') || (tainted ? 'Turn ingested external web/connector data' : '');
        const isEntryTainted = Boolean(tainted || memGuard.riskScore >= 2);
        const prov = bindMemoryProvenanceSync({
            memoryKind: 'memory_note',
            memoryKey: entryId,
            summary: clean,
            runId,
            stepSeq,
            round,
            toolName: 'update_project_memory',
            authorRole: sourceRole || 'worker',
            claimedTrustRole,
            selfAuthored: true,
            tainted: isEntryTainted,
            taintReason: computedTaintReason,
            parentEvidenceHash,
            stepEvidenceHash,
            endorsed: Boolean(endorsedBy),
            endorsedBy,
            createdAt: nowIso,
        });
        const escalationBlocked = Boolean(prov.escalationAttempted || preEscalation);
        if (memGuard.quarantine || escalationBlocked) {
            pendingSet.add(norm);
            quarantinedNew.push({
                id: entryId,
                text: clean,
                sourceThreadId: String(sourceThreadId || '').slice(0, 80),
                sourceTitle: String(sourceTitle || '').slice(0, 96),
                sourceRole: String(sourceRole || 'worker').slice(0, 24),
                taintedByExternalTool: isEntryTainted,
                taintedReason: prov.taintReason,
                status: 'quarantined',
                runId: prov.runId,
                stepSeq: prov.stepSeq,
                round: prov.round,
                toolName: prov.toolName,
                authorRole: prov.authorRole,
                trustRole: prov.trustRole,
                maxTrustRole: prov.maxTrustRole,
                selfAuthored: prov.selfAuthored,
                parentEvidenceHash: prov.parentEvidenceHash,
                evidenceHash: prov.stepEvidenceHash,
                provenanceHash: prov.provenanceHash,
                endorsed: false,
                endorsedBy: '',
                endorsedAt: '',
                createdAt: nowIso,
            });
        }
        else {
            if (!bypassPredictCalibrate && (approvedExistingEpisodes.length > 0 || String(existingMemory || '').trim().length > 0)) {
                const nemori = evaluateNemoriPredictionError({
                    candidateText: clean,
                    existingEpisodes: approvedExistingEpisodes,
                    existingMemoryText: String(existingMemory || ''),
                    minNoveltyThreshold,
                });
                if (!nemori.shouldPersist) {
                    skippedRedundantCount += 1;
                    continue;
                }
            }
            approvedSet.add(norm);
            approvedExistingEpisodes.unshift({
                id: entryId,
                title: String(sourceTitle || ''),
                summary: clean,
                sourceKind: 'memory_entry',
                taintStatus: 'approved',
            });
            acceptedClean.push({ entryId, clean, prov });
        }
    }
    if (!acceptedClean.length && !quarantinedNew.length) {
        return {
            projectMemory: String(existingMemory || ''),
            memoryEntries: entries,
            addedApprovedCount: 0,
            addedQuarantinedCount: 0,
            skippedRedundantCount,
        };
    }
    const nextMemory = acceptedClean.length
        ? mergeProjectMemory(String(existingMemory || ''), acceptedClean.map(a => a.clean))
        : String(existingMemory || '');
    const approvedNew = acceptedClean.map(({ entryId, clean, prov }) => ({
        id: entryId,
        text: clean,
        sourceThreadId: String(sourceThreadId || '').slice(0, 80),
        sourceTitle: String(sourceTitle || '').slice(0, 96),
        sourceRole: String(sourceRole || 'worker').slice(0, 24),
        taintedByExternalTool: false,
        taintedReason: '',
        status: 'approved',
        runId: prov.runId,
        stepSeq: prov.stepSeq,
        authorRole: prov.authorRole,
        trustRole: prov.trustRole,
        maxTrustRole: prov.maxTrustRole,
        selfAuthored: prov.selfAuthored,
        parentEvidenceHash: prov.parentEvidenceHash,
        evidenceHash: prov.stepEvidenceHash,
        provenanceHash: prov.provenanceHash,
        endorsed: prov.endorsed,
        endorsedBy: prov.endorsedBy,
        endorsedAt: prov.endorsedAt,
        createdAt: nowIso,
    }));
    const combinedEntries = normalizeMemoryEntries([...approvedNew, ...quarantinedNew, ...entries], 80);
    return {
        projectMemory: nextMemory,
        memoryEntries: combinedEntries,
        addedApprovedCount: approvedNew.length,
        addedQuarantinedCount: quarantinedNew.length,
        skippedRedundantCount,
    };
}
export function resolveQuarantinedMemoryEntry({ existingMemory = '', existingEntries = [], existingDiscardedIds = [], existingMemoryTombstones = [], entryId = '', action = 'approve', endorsedBy = 'user_hitl', endorsementId = '', nowIso = new Date().toISOString(), } = {}) {
    const entries = normalizeMemoryEntries(existingEntries, 80);
    const tombstones = (Array.isArray(existingMemoryTombstones) ? existingMemoryTombstones : [])
        .filter(t => t && (t.id || t.text))
        .map(t => ({
        id: String(t.id || '').slice(0, 64),
        text: String(t.text || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 320),
        discardedAt: String(t.discardedAt || '').slice(0, 48),
    }))
        .slice(0, 120);
    const discardedIds = Array.from(new Set([
        ...(Array.isArray(existingDiscardedIds) ? existingDiscardedIds : []).map(x => String(x || '').trim()).filter(Boolean),
        ...tombstones.map(t => t.id).filter(Boolean),
    ])).slice(0, 120);
    const idx = entries.findIndex(e => e.id === String(entryId || ''));
    if (idx === -1) {
        return {
            ok: false,
            projectMemory: String(existingMemory || ''),
            memoryEntries: entries,
            discardedMemoryIds: discardedIds,
            memoryTombstones: tombstones,
            resolvedEntry: null,
        };
    }
    const target = entries[idx];
    let nextMemory = String(existingMemory || '');
    let nextEntries;
    let resolvedEntry;
    let nextDiscardedIds = discardedIds;
    let nextTombstones = tombstones;
    if (action === 'approve') {
        let endorsedFields = {};
        if (target.provenanceHash) {
            const baseRec = bindMemoryProvenanceSync({
                memoryKind: 'memory_note',
                memoryKey: target.id,
                summary: target.text,
                runId: target.runId,
                stepSeq: target.stepSeq,
                round: Number(target.round || 0),
                toolName: String(target.toolName || 'update_project_memory'),
                authorRole: target.authorRole,
                selfAuthored: target.selfAuthored,
                tainted: target.taintedByExternalTool,
                taintReason: target.taintedReason,
                parentEvidenceHash: target.parentEvidenceHash,
                stepEvidenceHash: target.evidenceHash,
                createdAt: target.createdAt,
            });
            const ver = verifyArtifactProvenanceSync({ ...baseRec, provenanceHash: target.provenanceHash }, { actualContent: target.text });
            if (!ver.valid && ver.tampered) {
                return {
                    ok: false,
                    tampered: true,
                    error: ver.reason,
                    projectMemory: String(existingMemory || ''),
                    memoryEntries: entries,
                    resolvedEntry: null,
                };
            }
            const endRes = endorseLibOsArtifact({ ...baseRec, provenanceHash: target.provenanceHash }, {
                endorsementId,
                endorsedBy,
                nowIso,
                actualContent: target.text,
            });
            if (!endRes.ok || !endRes.provenance) {
                return {
                    ok: false,
                    tampered: Boolean(endRes.tampered),
                    error: endRes.error || 'Endorsement verification failed.',
                    projectMemory: String(existingMemory || ''),
                    memoryEntries: entries,
                    resolvedEntry: null,
                };
            }
            endorsedFields = {
                trustRole: endRes.provenance.trustRole,
                maxTrustRole: endRes.provenance.maxTrustRole,
                provenanceHash: endRes.provenance.provenanceHash,
                endorsed: true,
                endorsedBy: endRes.provenance.endorsedBy,
                endorsedAt: endRes.provenance.endorsedAt,
            };
        }
        else {
            endorsedFields = {
                trustRole: 'user_endorsed',
                maxTrustRole: 'user_endorsed',
                endorsed: true,
                endorsedBy: String(endorsedBy || 'user_hitl').slice(0, 64),
                endorsedAt: String(nowIso || new Date().toISOString()).slice(0, 48),
            };
        }
        nextMemory = mergeProjectMemory(nextMemory, [target.text]);
        resolvedEntry = { ...target, status: 'approved', ...endorsedFields };
        nextEntries = entries.map((e, i) => (i === idx ? resolvedEntry : e));
    }
    else if (action === 'discard') {
        resolvedEntry = { ...target, status: 'discarded' };
        nextEntries = entries.filter((_, i) => i !== idx);
        const tid = String(target.id || '').trim().slice(0, 64);
        const ttext = String(target.text || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 320);
        if (tid && !nextDiscardedIds.includes(tid)) {
            nextDiscardedIds = [...nextDiscardedIds, tid].slice(-120);
        }
        if (!nextTombstones.some(t => (tid && t.id === tid) || (ttext && t.text.toLowerCase() === ttext.toLowerCase()))) {
            nextTombstones = [
                ...nextTombstones,
                { id: tid, text: ttext, discardedAt: String(nowIso || new Date().toISOString()).slice(0, 48) },
            ].slice(-120);
        }
    }
    else {
        return {
            ok: false,
            error: `Unsupported quarantine resolution action: "${String(action || '')}". Expected "approve" or "discard".`,
            projectMemory: String(existingMemory || ''),
            memoryEntries: entries,
            discardedMemoryIds: discardedIds,
            memoryTombstones: tombstones,
            resolvedEntry: null,
        };
    }
    return {
        ok: true,
        projectMemory: nextMemory,
        memoryEntries: nextEntries,
        discardedMemoryIds: nextDiscardedIds,
        memoryTombstones: nextTombstones,
        resolvedEntry,
    };
}
export function parseTrackTagFields(tag) {
    const inner = String(tag || '').replace(/^\[TRACK\s*\|/i, '').replace(/\]$/, '');
    const fields = { subject: 'General', topic: 'General', platform: 'Tutor', error: 'Review', action: '', conf: '' };
    for (const part of inner.split('|')) {
        const idx = part.indexOf(':');
        if (idx === -1)
            continue;
        const k = part.slice(0, idx).trim().toLowerCase();
        const v = part.slice(idx + 1).trim();
        if (!v)
            continue;
        if (k === 'conf' || k === 'confidence') {
            const lv = v.toLowerCase();
            fields.conf = lv.startsWith('hi') ? 'High' : lv.startsWith('med') || lv.startsWith('mid') ? 'Med' : lv.startsWith('lo') ? 'Low' : v;
        }
        else if (Object.prototype.hasOwnProperty.call(fields, k)) {
            fields[k] = v;
        }
    }
    return fields;
}
function renderInlineWithExtras(rawLine, citeMap, artifactMap) {
    const markerSlots = [];
    let line = String(rawLine || '');
    let slotPrefix = '\u0001SLOT';
    while (line.includes(slotPrefix)) {
        slotPrefix += '_';
    }
    line = line.replace(/\[\[ARTIFACT:([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\]/g, (_m, id, title, type) => {
        const idx = markerSlots.length;
        const safeId = escapeHtml(id);
        const safeTitle = escapeHtml(title);
        const safeType = escapeHtml(type.toUpperCase());
        markerSlots.push(`<button type="button" class="artifact-inline-card" data-artifact-id="${safeId}">` +
            `<span class="artifact-inline-kicker">${safeType} ARTIFACT</span>` +
            `<span class="artifact-inline-title">${safeTitle}</span>` +
            `<span class="artifact-inline-cta">Open in Workspace →</span>` +
            `</button>`);
        return `${slotPrefix}${idx}\u0001`;
    });
    line = line.replace(/\[([SWM]\d+(?:\s*,\s*[SWM]\d+)*)\]/g, (_m, group) => {
        const keys = group.split(/\s*,\s*/);
        const chips = keys.map((k) => {
            const info = citeMap.get(k);
            const titleAttr = info ? ` title="${escapeHtml(info.title)}"` : '';
            return `<button type="button" class="cite-chip" data-cite="${escapeHtml(k)}"${titleAttr}>[${escapeHtml(k)}]</button>`;
        });
        const idx = markerSlots.length;
        markerSlots.push(chips.join(' '));
        return `${slotPrefix}${idx}\u0001`;
    });
    void artifactMap;
    let html = formatStudyRichText(line);
    const slotRe = new RegExp(`${slotPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)\u0001`, 'g');
    html = html.replace(slotRe, (_m, i) => markerSlots[Number(i)] || '');
    return html;
}
function isTableSeparatorLine(line) {
    return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*(?::?-{2,}:?\s*\|?)?\s*$/.test(line);
}
function splitTableCells(line) {
    return String(line || '')
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(c => c.trim());
}
export function renderMarkdownSafe(mdText, citations = [], artifacts = []) {
    const raw = String(mdText || '').replace(/\r\n/g, '\n');
    if (!raw.trim())
        return '';
    const citeMap = new Map();
    for (const c of citations || []) {
        if (c && c.citeKey)
            citeMap.set(c.citeKey, c);
    }
    const artifactMap = new Map();
    for (const a of artifacts || []) {
        if (a && a.id)
            artifactMap.set(a.id, a);
    }
    const lines = raw.split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) {
            i += 1;
            continue;
        }
        const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)/);
        if (fenceMatch) {
            const lang = fenceMatch[1] || '';
            const codeLines = [];
            i += 1;
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                codeLines.push(lines[i]);
                i += 1;
            }
            if (i < lines.length)
                i += 1;
            out.push(`<pre class="md-pre">${lang ? `<span class="md-lang">${escapeHtml(lang)}</span>` : ''}<code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
            continue;
        }
        if (/^\[\[ARTIFACT:[^\]]+\]\]$/.test(trimmed)) {
            out.push(`<div class="md-artifact-wrap">${renderInlineWithExtras(trimmed, citeMap, artifactMap)}</div>`);
            i += 1;
            continue;
        }
        if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
            out.push(`<hr class="md-hr" />`);
            i += 1;
            continue;
        }
        if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
            const headers = splitTableCells(trimmed);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].trim().includes('|')) {
                rows.push(splitTableCells(lines[i]));
                i += 1;
            }
            const thHtml = headers.map(h => `<th>${renderInlineWithExtras(h, citeMap, artifactMap)}</th>`).join('');
            const bodyHtml = rows
                .map(r => `<tr>${headers.map((_h, idx) => `<td>${renderInlineWithExtras(r[idx] || '', citeMap, artifactMap)}</td>`).join('')}</tr>`)
                .join('');
            out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
            continue;
        }
        const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (hMatch) {
            const lvl = Math.min(4, Math.max(1, hMatch[1].length));
            const tag = `h${lvl + 1 > 5 ? 5 : lvl + 1}`;
            out.push(`<${tag} class="md-h md-h${lvl}">${renderInlineWithExtras(hMatch[2], citeMap, artifactMap)}</${tag}>`);
            i += 1;
            continue;
        }
        if (/^\[TRACK\s*\|/i.test(trimmed)) {
            const fields = parseTrackTagFields(trimmed);
            const twinBtn = isTwinDrillSubject(fields.subject)
                ? ` <button type="button" class="meta-tag accent md-twin-btn" data-twin-track="${escapeHtml(trimmed)}" style="cursor:pointer;margin-left:6px;" title="Generate a verified unspoiled isomorphic Twin Drill for this mistake">Twin Drill</button>`
                : '';
            out.push(`<div class="md-track-line"><code>${escapeHtml(trimmed)}</code>${twinBtn}</div>`);
            i += 1;
            continue;
        }
        if (trimmed.startsWith('>')) {
            const bqLines = [];
            while (i < lines.length && lines[i].trim().startsWith('>')) {
                bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
                i += 1;
            }
            out.push(`<blockquote class="md-quote">${bqLines.map(l => renderInlineWithExtras(l, citeMap, artifactMap)).join('<br>')}</blockquote>`);
            continue;
        }
        if (/^[-*+]\s+/.test(trimmed)) {
            const items = [];
            while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
                i += 1;
            }
            out.push(`<ul class="md-list">${items.map(it => `<li>${renderInlineWithExtras(it, citeMap, artifactMap)}</li>`).join('')}</ul>`);
            continue;
        }
        if (/^\d+[.)]\s+/.test(trimmed)) {
            const items = [];
            while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
                i += 1;
            }
            out.push(`<ol class="md-list">${items.map(it => `<li>${renderInlineWithExtras(it, citeMap, artifactMap)}</li>`).join('')}</ol>`);
            continue;
        }
        const pLines = [];
        while (i < lines.length &&
            lines[i].trim() &&
            !/^(?:#{1,4}\s+|```|>|[-*+]\s+|\d+[.)]\s+|---|\*\*\*|___|\[TRACK\s*\||\[\[ARTIFACT:)/.test(lines[i].trim()) &&
            !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))) {
            pLines.push(lines[i].trim());
            i += 1;
        }
        if (pLines.length) {
            out.push(`<p class="md-p">${pLines.map(l => renderInlineWithExtras(l, citeMap, artifactMap)).join('<br>')}</p>`);
        }
        else {
            out.push(`<p class="md-p">${renderInlineWithExtras(trimmed, citeMap, artifactMap)}</p>`);
            i += 1;
        }
    }
    return out.join('\n');
}
export function buildSeedArtifacts({ masteryDocs = [], dailyBriefMd = '' } = {}) {
    const seeds = [];
    for (const doc of masteryDocs.slice(0, 2)) {
        const clean = stripHtmlComments(doc.markdown || '').trim();
        if (!clean)
            continue;
        seeds.push({
            id: `seed-mastery-${doc.topic_key || seeds.length}`,
            title: `${doc.topic_label || 'Topic Mastery'} — L1 Cheat-Sheet`,
            type: 'markdown',
            sourceLabel: 'Built-in L1 Mastery',
            createdAt: 'Seed',
            content: clean,
        });
    }
    if (dailyBriefMd && dailyBriefMd.trim()) {
        const unspoiled = String(dailyBriefMd)
            .split(/^##\s+3\.\s+/m)[0]
            .trim();
        if (unspoiled) {
            seeds.push({
                id: 'seed-daily-brief-sheet',
                title: 'Daily Practice Brief — Unspoiled Drill Sheet',
                type: 'markdown',
                sourceLabel: 'Daily Brief',
                createdAt: 'Seed',
                content: unspoiled,
            });
        }
    }
    return seeds;
}
export function buildGroundedPromptExport({ instructions, sources, question, projectMemory = '', conflicts = [], }) {
    const lines = [];
    if (instructions && instructions.trim()) {
        lines.push('### PROJECT INSTRUCTIONS', instructions.trim(), '');
    }
    if (projectMemory && projectMemory.trim()) {
        lines.push('### SHARED PROJECT MEMORY', projectMemory.trim(), '');
    }
    if (Array.isArray(sources) && sources.length) {
        lines.push('### PINNED & RETRIEVED STUDY CONTEXT');
        for (const s of sources) {
            lines.push(`\n${formatProjectSourcePromptHeader(s, { includeUrl: true })}`);
            lines.push(s.text);
        }
        lines.push('');
    }
    if (Array.isArray(conflicts) && conflicts.length) {
        lines.push('### EVIDENCE DIVERGENCE ADVISORY');
        for (const c of conflicts) {
            lines.push(`- ${c.recencyNote}`);
        }
        lines.push('Reconcile conflicting figures by publication date, entity type, or policy scope and cite both sources ([Sx]).', '');
    }
    if (question && question.trim()) {
        lines.push('### QUESTION', question.trim());
    }
    return lines.join('\n');
}
export const ARTIFACT_SANDBOX_CSP = "default-src 'none'; base-uri 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none';";
export function getArtifactDownloadInfo(artifact) {
    const safeSlug = String(artifact?.title || 'study-artifact')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'study-artifact';
    const type = normalizeArtifactType(artifact?.type || '', artifact?.content || '');
    const isHtml = type === 'html';
    const isPython = type === 'python';
    const isJs = type === 'javascript';
    const isJsonStruct = type === 'quiz' || type === 'slides' || type === 'sheet' || type === 'dashboard';
    const ext = isHtml
        ? 'html'
        : isPython
            ? 'py'
            : isJs
                ? 'js'
                : type === 'svg'
                    ? 'svg'
                    : type === 'slides'
                        ? 'slides.json'
                        : type === 'sheet'
                            ? 'sheet.json'
                            : type === 'dashboard'
                                ? 'dashboard.json'
                                : type === 'quiz'
                                    ? 'quiz.json'
                                    : 'md';
    const mime = isHtml
        ? 'text/html;charset=utf-8'
        : isPython
            ? 'text/x-python;charset=utf-8'
            : isJs
                ? 'text/javascript;charset=utf-8'
                : type === 'svg'
                    ? 'image/svg+xml;charset=utf-8'
                    : isJsonStruct
                        ? 'application/json;charset=utf-8'
                        : 'text/markdown;charset=utf-8';
    let content = String(artifact?.content || '');
    if (isHtml && !/<html/i.test(content)) {
        content = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${ARTIFACT_SANDBOX_CSP}"><title>${escapeHtml(artifact?.title || 'Artifact')}</title></head>\n<body>\n${content}\n</body>\n</html>`;
    }
    return { filename: `${safeSlug}.${ext}`, mime, content };
}
export function mergeVersionedArtifacts(existingList = [], incomingList = [], { sourceLabel = '', createdAt = '', maxArtifacts = 120, } = {}) {
    const cap = Math.max(1, Math.min(500, Math.round(Number(maxArtifacts) || 120)));
    const next = Array.isArray(existingList) ? existingList.map(a => ({ ...a })) : [];
    for (const raw of Array.isArray(incomingList) ? incomingList : []) {
        if (!raw || !raw.id || !raw.content)
            continue;
        const entry = {
            ...raw,
            sourceLabel: String(raw.sourceLabel || sourceLabel || 'Tutor').slice(0, 80),
            createdAt: String(raw.createdAt || createdAt || ''),
            version: Number.isFinite(Number(raw.version)) && Number(raw.version) >= 1 ? Number(raw.version) : 1,
        };
        if (entry.artifactKey) {
            entry.artifactKey = normalizeArtifactKey(entry.artifactKey, entry.title);
        }
        const sameIdIdx = next.findIndex(x => x.id === entry.id);
        if (sameIdIdx >= 0) {
            next[sameIdIdx] = { ...next[sameIdIdx], ...entry };
            continue;
        }
        if (entry.artifactKey) {
            const sameKeyEntries = next.filter(x => x.artifactKey === entry.artifactKey);
            if (sameKeyEntries.length > 0) {
                const maxVer = Math.max(...sameKeyEntries.map(x => Number(x.version || 1)));
                if (entry.version <= maxVer) {
                    entry.version = maxVer + 1;
                }
            }
        }
        next.unshift(entry);
    }
    if (next.length <= cap)
        return next;
    // Evict superseded older versions of duplicated keys before dropping oldest unique entries.
    const latestIdxByKey = new Map();
    for (let i = 0; i < next.length; i++) {
        const k = next[i]?.artifactKey ? String(next[i].artifactKey) : '';
        if (!k)
            continue;
        const prevIdx = latestIdxByKey.get(k);
        if (prevIdx === undefined || Number(next[i].version || 1) > Number(next[prevIdx].version || 1)) {
            latestIdxByKey.set(k, i);
        }
    }
    const latestSet = new Set(latestIdxByKey.values());
    const dropIndices = new Set();
    for (let i = next.length - 1; i >= 0 && next.length - dropIndices.size > cap; i--) {
        const k = next[i]?.artifactKey ? String(next[i].artifactKey) : '';
        if (k && !latestSet.has(i)) {
            dropIndices.add(i);
        }
    }
    for (let i = next.length - 1; i >= 0 && next.length - dropIndices.size > cap; i--) {
        if (!dropIndices.has(i)) {
            dropIndices.add(i);
        }
    }
    return next.filter((_, idx) => !dropIndices.has(idx));
}
export function groupArtifactsByVersion(artifacts = []) {
    const list = Array.isArray(artifacts) ? artifacts.filter(a => a && a.id) : [];
    const groupsMap = new Map();
    const byId = new Map();
    for (const art of list) {
        byId.set(art.id, art);
        const groupKey = art.artifactKey ? `key:${art.artifactKey}` : `id:${art.id}`;
        if (!groupsMap.has(groupKey)) {
            groupsMap.set(groupKey, {
                groupKey,
                versions: [],
                latest: art,
            });
        }
        groupsMap.get(groupKey).versions.push(art);
    }
    const groups = [];
    for (const g of groupsMap.values()) {
        g.versions.sort((a, b) => Number(a.version || 1) - Number(b.version || 1));
        g.latest = g.versions[g.versions.length - 1];
        groups.push(g);
    }
    return { groups, byId };
}
function findHtmlOpenTagOutsideIgnoredBlocks(html, tagName) {
    const lower = html.toLowerCase();
    const len = html.length;
    let i = 0;
    while (i < len) {
        if (lower.startsWith('<!--', i)) {
            const close = lower.indexOf('-->', i + 4);
            if (close === -1)
                return null;
            i = close + 3;
            continue;
        }
        if (lower.startsWith('<script', i) && /[\s>/]/.test(lower[i + 7] || '')) {
            const close = lower.indexOf('</script', i + 7);
            if (close === -1)
                return null;
            const gt = lower.indexOf('>', close + 8);
            if (gt === -1)
                return null;
            i = gt + 1;
            continue;
        }
        if (lower.startsWith('<style', i) && /[\s>/]/.test(lower[i + 6] || '')) {
            const close = lower.indexOf('</style', i + 6);
            if (close === -1)
                return null;
            const gt = lower.indexOf('>', close + 7);
            if (gt === -1)
                return null;
            i = gt + 1;
            continue;
        }
        const targetPrefix = `<${tagName}`;
        if (lower.startsWith(targetPrefix, i) && /[\s>]/.test(lower[i + targetPrefix.length] || '')) {
            const gt = html.indexOf('>', i + targetPrefix.length);
            if (gt === -1)
                return null;
            return { start: i, end: gt + 1 };
        }
        i += 1;
    }
    return null;
}
function parseJsonWithoutProtoKeys(serialized) {
    return JSON.parse(serialized, (key, value) => {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype')
            return undefined;
        return value;
    });
}
export function buildSandboxedArtifactSrcdoc(rawHtml, { title = 'Study Artifact', bridgeNonce = '', initialState = null, } = {}) {
    const raw = String(rawHtml || '').trim();
    const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    let safeInitialJson = 'null';
    if (initialState && typeof initialState === 'object') {
        try {
            safeInitialJson = JSON.stringify(initialState)
                .replace(/</g, '\\u003c')
                .replace(/\u2028/g, '\\u2028')
                .replace(/\u2029/g, '\\u2029');
        }
        catch (err) {
            console.warn('[artifacts-memory] initialState serialization failed:', err);
            safeInitialJson = 'null';
        }
    }
    const themeAndBridgeHead = `
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_SANDBOX_CSP}" />
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --bg: #0b111e;
    --surface: #131c2e;
    --surface-2: #19243a;
    --surface-inset: #0e1626;
    --border: #26334d;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --accent: #2563eb;
    --ok: #10b981;
    --warn: #f59e0b;
    --danger: #ef4444;
    color-scheme: dark;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
    font-size: 14px;
    line-height: 1.5;
  }
  body { padding: 16px; }
  button, input, select { font-family: inherit; }
  button {
    min-height: 36px;
    padding: 6px 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
    font-weight: 600;
  }
  button:hover { border-color: var(--accent); }
  .tabular { font-variant-numeric: tabular-nums; }
</style>
<script>
(function(){
  var NONCE = ${JSON.stringify(safeNonce)};
  var INIT_STATE = ${safeInitialJson};
  function send(action, payload) {
    try {
      window.parent.postMessage({ __aikbBridge: true, nonce: NONCE, action: action, payload: payload || {} }, "*");
    } catch (e) {
      if (window.console && typeof window.console.warn === "function") window.console.warn("[aikb-bridge]", e);
    }
  }
  window.__AIKB_BRIDGE__ = {
    nonce: NONCE,
    initialState: INIT_STATE,
    emitTrack: function(data) { send("emit_track", typeof data === "string" ? { raw: data } : data); },
    emitMemory: function(note) { send("emit_memory", { note: String(note || "") }); },
    askTutor: function(question) { send("ask_tutor", { question: String(question || "") }); },
    saveState: function(state) { send("save_state", { state: state || {} }); },
    mcpUiAction: function(surfaceId, actionName, args) {
      send("mcp_ui_action", {
        surfaceId: String(surfaceId || ""),
        actionName: String(actionName || ""),
        args: args && typeof args === "object" ? args : {}
      });
    },
    reportHeight: function() {
      var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
      if (h > 0) send("resize", { height: h });
    }
  };
  window.addEventListener("error", function(ev) {
    var msg = (ev && ev.message) ? String(ev.message) : "Script error";
    var ln = (ev && ev.lineno) ? Number(ev.lineno) : 0;
    send("runtime_error", { message: msg, line: ln });
  });
  window.addEventListener("unhandledrejection", function(ev) {
    var r = ev && ev.reason;
    var msg = r && r.message ? String(r.message) : String(r || "Unhandled promise rejection");
    send("runtime_error", { message: msg, line: 0 });
  });
  window.addEventListener("load", function() {
    window.__AIKB_BRIDGE__.reportHeight();
    if (typeof ResizeObserver === "function" && document.body) {
      new ResizeObserver(function() { window.__AIKB_BRIDGE__.reportHeight(); }).observe(document.body);
    }
  });
})();
</script>`;
    const htmlTag = findHtmlOpenTagOutsideIgnoredBlocks(raw, 'html');
    if (htmlTag) {
        const headTag = findHtmlOpenTagOutsideIgnoredBlocks(raw, 'head');
        if (headTag) {
            return `${raw.slice(0, headTag.end)}${themeAndBridgeHead}${raw.slice(headTag.end)}`;
        }
        return `${raw.slice(0, htmlTag.end)}<head>${themeAndBridgeHead}</head>${raw.slice(htmlTag.end)}`;
    }
    return `<!DOCTYPE html><html lang="en"><head>${themeAndBridgeHead}</head><body>${raw}</body></html>`;
}
export function validateArtifactBridgeMessage(data, expectedNonce = '') {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, error: 'Invalid bridge payload' };
    }
    if (data.__aikbBridge !== true) {
        return { ok: false, error: 'Missing bridge marker' };
    }
    if (!expectedNonce || String(data.nonce || '') !== String(expectedNonce)) {
        return { ok: false, error: 'Invalid sandbox nonce' };
    }
    const action = String(data.action || '').trim();
    const p = data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload) ? data.payload : {};
    if (action === 'resize') {
        const height = Math.max(180, Math.min(1600, Math.round(Number(p.height) || 360)));
        return { ok: true, action, payload: { height } };
    }
    if (action === 'emit_track') {
        let tag = '';
        if (typeof p.raw === 'string' && /^\[TRACK\s*\|/i.test(p.raw.trim())) {
            const normalizedRaw = p.raw.replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim();
            if (normalizedRaw.length > 280) {
                tag = `${normalizedRaw.slice(0, 279).replace(/[\s|]+$/, '')}]`;
            }
            else {
                tag = normalizedRaw.endsWith(']') ? normalizedRaw : `${normalizedRaw.slice(0, 279)}]`;
            }
        }
        else {
            const subj = String(p.subject || 'General').replace(/[|\[\]<>\r\n]+/g, ' ').trim().slice(0, 40) || 'General';
            const topic = String(p.topic || 'Practice').replace(/[|\[\]<>\r\n]+/g, ' ').trim().slice(0, 60) || 'Practice';
            const err = String(p.error || 'Conceptual').replace(/[|\[\]<>\r\n]+/g, ' ').trim().slice(0, 40) || 'Conceptual';
            const act = String(p.action || p.drill || 'Review interactive visualizer scenario').replace(/[|\[\]<>\r\n]+/g, ' ').trim().slice(0, 120);
            const normConf = normalizeConfidence(p.conf ?? p.confidence ?? '');
            const confPart = normConf ? ` | Conf: ${normConf}` : '';
            tag = `[TRACK | Subject: ${subj} | Topic: ${topic} | Platform: Artifact Sandbox | Error: ${err} | Action: ${act}${confPart}]`;
        }
        return { ok: true, action, payload: { tag } };
    }
    if (action === 'emit_memory') {
        const note = String(p.note || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 320);
        if (note.length < 4)
            return { ok: false, error: 'Memory note too short' };
        return { ok: true, action, payload: { note } };
    }
    if (action === 'ask_tutor') {
        const question = String(p.question || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500);
        if (!question)
            return { ok: false, error: 'Empty question' };
        return { ok: true, action, payload: { question } };
    }
    if (action === 'save_state') {
        let serialized = '';
        try {
            serialized = JSON.stringify(p.state ?? {});
        }
        catch {
            return { ok: false, error: 'Unserializable artifact state' };
        }
        if (serialized.length > 24_000) {
            return { ok: false, error: 'Artifact state exceeds 24 KB limit' };
        }
        return { ok: true, action, payload: { state: parseJsonWithoutProtoKeys(serialized) } };
    }
    if (action === 'runtime_error') {
        const message = String(p.message || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 400);
        if (!message)
            return { ok: false, error: 'Empty runtime error' };
        const line = Number.isFinite(Number(p.line)) && Number(p.line) > 0 ? Math.trunc(Number(p.line)) : 0;
        return { ok: true, action, payload: { message, line } };
    }
    if (action === 'mcp_ui_action') {
        const surfaceId = String(p.surfaceId || '').replace(/[^a-zA-Z0-9_.:-]+/g, '').trim().slice(0, 64);
        const actionName = String(p.actionName || '').replace(/[^a-zA-Z0-9_.:-]+/g, '').trim().slice(0, 64);
        if (!actionName)
            return { ok: false, error: 'Missing MCP UI actionName' };
        const rawArgs = p.args && typeof p.args === 'object' && !Array.isArray(p.args) ? p.args : {};
        let serialized = '';
        try {
            serialized = JSON.stringify(rawArgs);
        }
        catch {
            return { ok: false, error: 'Unserializable MCP UI action args' };
        }
        if (serialized.length > 16_000) {
            return { ok: false, error: 'MCP UI action args exceed 16 KB limit' };
        }
        return { ok: true, action, payload: { surfaceId, actionName, args: parseJsonWithoutProtoKeys(serialized) } };
    }
    return { ok: false, error: 'Unsupported bridge action' };
}
/**
 * Project parallel thread tree state, HashRope structural sharing, turn branching,
 * coordinator synthesis, background job hydration, and worker management helpers.
 */
//# sourceMappingURL=artifacts-memory.js.map