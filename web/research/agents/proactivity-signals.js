// Proactive intervention calibration, POSDP engine, and telemetry normalization.
export const DEFAULT_PROACTIVITY_CALIBRATION = {
    posture: 'balanced',
    dndEnabled: false,
    trustScore: 0.78,
    interruptionSensitivity: 1.0,
    acceptedCount: 0,
    deferredCount: 0,
    dismissedCount: 0,
    lastFeedbackAtMs: 0,
};
export const DEFAULT_PROSPECTIVE_INTENTIONS = [
    {
        id: 'int-quant-di-recurrence',
        title: 'Recurring Quant & DI Mistakes',
        triggerType: 'error_recurrence',
        subject: 'Quant',
        topicPattern: 'quant|di|ratio|percentage|profit|time',
        threshold: 2,
        cooldownHours: 12,
        suggestedAction: 'open_drill',
        actionPrompt: 'Run a 5-question targeted remediation drill on my recent Quant & DI mistake tags.',
        enabled: true,
    },
    {
        id: 'int-due-flashcards',
        title: 'SM-2 Flashcard Retention Due',
        triggerType: 'due_flashcards',
        subject: 'Revision',
        topicPattern: 'flashcard|sm2|card',
        threshold: 8,
        cooldownHours: 12,
        suggestedAction: 'open_studio',
        actionPrompt: 'Open Study Studio Flashcards to clear due spaced-repetition cards before decay.',
        enabled: true,
    },
    {
        id: 'int-mock-dip-audit',
        title: 'Mock Accuracy & Cutoff Gap Alert',
        triggerType: 'mock_dip',
        subject: 'Mocks',
        topicPattern: 'prelims|mains|mock|sectional',
        threshold: 65,
        cooldownHours: 24,
        suggestedAction: 'open_drill',
        actionPrompt: 'Audit the lowest-accuracy section from my recent mocks and build a speed-recovery plan.',
        enabled: true,
    },
];
export function getPackProspectiveIntentions(pack = null) {
    const list = pack?.workflows?.prospectiveIntentions;
    return Array.isArray(list) && list.length ? list : DEFAULT_PROSPECTIVE_INTENTIONS;
}
const VALID_POSTURES = new Set(['conservative', 'balanced', 'proactive']);
const VALID_TRIGGERS = new Set([
    'error_recurrence',
    'mock_dip',
    'benchmark_dip',
    'due_flashcards',
    'pending_reviews',
    'topic_neglect',
    'exam_countdown',
    'milestone_countdown',
    'gmail_alert',
    'calendar_change',
    'webhook_event',
    'proactive',
]);
const TRIGGER_ALIASES = {
    mock_score_drop: 'mock_dip',
    topic_idle_decay: 'topic_neglect',
    schedule_gap: 'calendar_change',
    horizontal_link: 'topic_neglect',
    active: 'proactive',
};
function canonicalizeTriggerType(raw = 'error_recurrence') {
    const clean = String(raw || 'error_recurrence').trim().toLowerCase();
    const mapped = TRIGGER_ALIASES[clean] || clean;
    return VALID_TRIGGERS.has(mapped) ? mapped : 'error_recurrence';
}
export function createDecisionHash(text = '') {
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
    return `posdp-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
export function normalizeProactivityCalibration(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const rawPostureRaw = String(src.posture || 'balanced').trim().toLowerCase();
    const rawPosture = rawPostureRaw === 'active' ? 'proactive' : rawPostureRaw;
    const trustRaw = Number(src.trustScore);
    const sensRaw = Number(src.interruptionSensitivity);
    return {
        posture: VALID_POSTURES.has(rawPosture) ? rawPosture : 'balanced',
        dndEnabled: Boolean(src.dndEnabled),
        trustScore: Number.isFinite(trustRaw) ? Number(Math.max(0.1, Math.min(1.0, trustRaw)).toFixed(3)) : 0.78,
        interruptionSensitivity: Number.isFinite(sensRaw) ? Number(Math.max(0.4, Math.min(2.5, sensRaw)).toFixed(3)) : 1.0,
        acceptedCount: Math.max(0, Number.parseInt(String(src.acceptedCount ?? 0), 10) || 0),
        deferredCount: Math.max(0, Number.parseInt(String(src.deferredCount ?? 0), 10) || 0),
        dismissedCount: Math.max(0, Number.parseInt(String(src.dismissedCount ?? 0), 10) || 0),
        consecutiveDismissals: Math.max(0, Number.parseInt(String(src.consecutiveDismissals ?? 0), 10) || 0),
        lastFeedbackAtMs: Math.max(0, Number(src.lastFeedbackAtMs) || 0),
    };
}
export function normalizeProspectiveIntention(raw = {}, opts = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const title = String(src.title || 'Prospective Focus Cue').trim().slice(0, 120);
    const cleanId = String(src.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64) ||
        `int-${createDecisionHash(`${title}:${src.subject || ''}`).slice(-10)}`;
    const triggerType = canonicalizeTriggerType(src.triggerType);
    const thresholdRaw = Number(src.threshold);
    const cooldownRaw = Number(src.cooldownHours);
    const defaultSubject = String(opts?.defaultSubject || 'General').trim().slice(0, 48) || 'General';
    const targetRoutineId = String(src.targetRoutineId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    return {
        id: cleanId,
        title,
        triggerType,
        subject: String(src.subject || defaultSubject).trim().slice(0, 48),
        topicPattern: String(src.topicPattern || src.subject || '').trim().slice(0, 160),
        threshold: Number.isFinite(thresholdRaw) ? Math.max(1, Math.min(100, Math.round(thresholdRaw))) : 2,
        cooldownHours: Number.isFinite(cooldownRaw) ? Math.max(1, Math.min(168, Math.round(cooldownRaw))) : 12,
        suggestedAction: src.suggestedAction === 'open_studio' ? 'open_studio' : 'open_drill',
        actionPrompt: String(src.actionPrompt || `Run targeted remediation for ${title}.`).trim().slice(0, 600),
        targetRoutineId,
        enabled: src.enabled !== false,
        createdAt: String(src.createdAt || new Date().toISOString()),
    };
}
export function normalizeAuditDecisionEntry(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const rawDec = String(src.decision || 'ABSTAIN').trim().toUpperCase();
    const decision = ['INTERVENE_NOW', 'QUEUE_OUTBOX_SILENT', 'DEFER_WAIT', 'ABSTAIN'].includes(rawDec) ? rawDec : 'ABSTAIN';
    const createdAtMs = Number(src.createdAtMs) || Date.parse(src.createdAt || '') || Date.now();
    const triageTier = String(src.triageTier || '').trim().slice(0, 24);
    const triageModel = String(src.triageModel || '').trim().slice(0, 64);
    const rawVerdict = String(src.triageVerdict || '').trim().toUpperCase();
    const triageVerdict = ['ESCALATE', 'LOG_ONLY', 'IGNORE', ''].includes(rawVerdict) ? rawVerdict : '';
    const targetRole = String(src.targetRole || '').trim().toLowerCase().slice(0, 32);
    const diffStatus = String(src.diffStatus || '').trim().slice(0, 32);
    const gateReason = String(src.gateReason || '').trim().slice(0, 64);
    const wakeDecision = String(src.wakeDecision || '').trim().toUpperCase().slice(0, 16);
    return {
        id: String(src.id || `aud-${createdAtMs.toString(36)}`).slice(0, 64),
        candidateId: String(src.candidateId || '').slice(0, 80),
        title: String(src.title || 'Proactive Evaluation').slice(0, 140),
        source: String(src.source || 'prospective').slice(0, 48),
        focusState: String(src.focusState || 'idle').slice(0, 32),
        decision,
        netValue: Number((Number.isFinite(Number(src.netValue)) ? Number(src.netValue) : 0).toFixed(3)),
        expectedUtility: Number((Number.isFinite(Number(src.expectedUtility)) ? Number(src.expectedUtility) : 0).toFixed(3)),
        interruptionCost: Number((Number.isFinite(Number(src.interruptionCost)) ? Number(src.interruptionCost) : 0).toFixed(3)),
        optionValueOfWaiting: Number((Number.isFinite(Number(src.optionValueOfWaiting)) ? Number(src.optionValueOfWaiting) : 0).toFixed(3)),
        staleReason: String(src.staleReason || '').slice(0, 80),
        rationale: String(src.rationale || '').slice(0, 320),
        contentHash: String(src.contentHash || '').slice(0, 80),
        ...(triageTier ? { triageTier } : {}),
        ...(triageModel ? { triageModel } : {}),
        ...(triageVerdict ? { triageVerdict } : {}),
        ...(targetRole ? { targetRole } : {}),
        ...(diffStatus ? { diffStatus } : {}),
        ...(gateReason ? { gateReason } : {}),
        ...(wakeDecision ? { wakeDecision } : {}),
        createdAt: String(src.createdAt || new Date(createdAtMs).toISOString()),
        createdAtMs,
    };
}
export function resolveCurrentFocusState({ activeMode = '', studioSubMode = '', calcPhase = 'idle', quizActive = false, quizSummaryOpen = false, voiceActive = false, chatStreaming = false, dndEnabled = false, } = {}) {
    if (dndEnabled)
        return 'dnd';
    if (voiceActive)
        return 'active_voice';
    if (chatStreaming)
        return 'chat_streaming';
    if (quizActive || (activeMode === 'studio' && studioSubMode === 'quiz' && !quizSummaryOpen))
        return 'active_quiz';
    if ((activeMode === 'calc' || (activeMode === 'studio' && studioSubMode === 'calc')) &&
        calcPhase &&
        !['idle', 'setup', 'results', 'summary'].includes(String(calcPhase))) {
        return 'active_calc';
    }
    return 'idle';
}
export function recordInterventionFeedback(cal = {}, outcome = '', nowMs = Date.now()) {
    const next = normalizeProactivityCalibration(cal);
    const act = String(outcome || '').trim().toLowerCase();
    if (act === 'accepted') {
        next.acceptedCount += 1;
        next.consecutiveDismissals = 0;
        next.trustScore = Number(Math.min(1.0, next.trustScore + 0.04).toFixed(3));
        next.interruptionSensitivity = Number(Math.max(0.5, next.interruptionSensitivity - 0.06).toFixed(3));
    }
    else if (act === 'deferred') {
        next.deferredCount += 1;
        next.interruptionSensitivity = Number(Math.min(2.5, next.interruptionSensitivity + 0.03).toFixed(3));
    }
    else if (act === 'dismissed') {
        next.dismissedCount += 1;
        next.consecutiveDismissals += 1;
        next.trustScore = Number(Math.max(0.15, next.trustScore - 0.06).toFixed(3));
        next.interruptionSensitivity = Number(Math.min(2.5, next.interruptionSensitivity + 0.18).toFixed(3));
    }
    next.lastFeedbackAtMs = Number(nowMs) || Date.now();
    return next;
}
export function evaluateProactiveIntervention({ candidate = {}, focusState = 'idle', calibration = {}, recentDecisions = [], historySignals = {}, nowMs = Date.now(), } = {}) {
    const cal = normalizeProactivityCalibration(calibration);
    const cleanFocus = cal.dndEnabled ? 'dnd' : String(focusState || 'idle');
    const cand = candidate && typeof candidate === 'object' ? candidate : {};
    const cooldownMs = Math.max(1, Number(cand.cooldownHours) || 12) * 3_600_000;
    const audit = Array.isArray(recentDecisions) ? recentDecisions : [];
    const topicKey = String(cand.topicKey || '').trim().toLowerCase();
    const recentPracticedTopics = historySignals?.recentPracticedTopics || {};
    const lastPracticedMs = Number(recentPracticedTopics[topicKey] || 0);
    if (lastPracticedMs > 0 && (nowMs - lastPracticedMs) < 6 * 3_600_000) {
        const practicedUtil = Number(cand.expectedUtility);
        return {
            decision: 'ABSTAIN',
            netValue: Number((-0.1).toFixed(3)),
            expectedUtility: Number((Number.isFinite(practicedUtil) ? practicedUtil : 0.72).toFixed(3)),
            interruptionCost: 0.18,
            optionValueOfWaiting: 0.05,
            staleReason: 'already_practiced',
            rationale: `Abstained: "${cand.topicKey}" was practiced recently (${Math.round((nowMs - lastPracticedMs) / 3_600_000)}h ago).`,
        };
    }
    const duplicateHit = audit.find((d) => {
        if (!d)
            return false;
        const ageMs = nowMs - (Number(d.createdAtMs) || Date.parse(d.createdAt || '') || 0);
        if (ageMs < 0 || ageMs > cooldownMs)
            return false;
        if (cand.contentHash && d.contentHash === cand.contentHash && d.decision !== 'ABSTAIN')
            return true;
        if (cand.id && d.candidateId === cand.id && d.decision === 'INTERVENE_NOW')
            return true;
        return false;
    });
    const rawBaseUtil = Number(cand.expectedUtility);
    const rawConf = Number(cand.confidence);
    const baseUtility = Math.max(0, Math.min(1, Number.isFinite(rawBaseUtil) ? rawBaseUtil : 0.72));
    const confidence = Math.max(0.2, Math.min(1, Number.isFinite(rawConf) ? rawConf : 0.85));
    const expectedUtility = Number((baseUtility * (0.7 + 0.3 * confidence) * (0.65 + 0.35 * cal.trustScore)).toFixed(3));
    const focusBaseCost = cleanFocus === 'dnd'
        ? 1.15
        : cleanFocus === 'active_voice'
            ? 0.95
            : cleanFocus === 'chat_streaming'
                ? 0.9
                : cleanFocus === 'active_quiz'
                    ? 0.85
                    : cleanFocus === 'active_calc'
                        ? 0.8
                        : 0.18;
    const postureMult = cal.posture === 'conservative' ? 1.35 : cal.posture === 'proactive' ? 0.72 : 1.0;
    const interruptionCost = Number((focusBaseCost * cal.interruptionSensitivity * postureMult).toFixed(3));
    const optionValueOfWaiting = Number((['dnd', 'active_voice', 'active_quiz', 'active_calc', 'chat_streaming'].includes(cleanFocus) ? 0.38 : 0.05).toFixed(3));
    const netValue = Number((expectedUtility - interruptionCost - optionValueOfWaiting).toFixed(3));
    if (duplicateHit) {
        return {
            decision: 'ABSTAIN',
            netValue: Number((-0.15).toFixed(3)),
            expectedUtility,
            interruptionCost,
            optionValueOfWaiting,
            staleReason: 'cooldown_active',
            rationale: `Abstained: "${cand.title || cand.id}" triggered within ${cand.cooldownHours || 12}h cooldown window.`,
        };
    }
    if (cleanFocus === 'dnd' || cal.dndEnabled) {
        const canQueue = Boolean(cand.deliverableToOutbox) && expectedUtility >= 0.7;
        return {
            decision: canQueue ? 'QUEUE_OUTBOX_SILENT' : 'ABSTAIN',
            netValue,
            expectedUtility,
            interruptionCost,
            optionValueOfWaiting,
            staleReason: canQueue ? 'dnd_silent_outbox' : 'dnd_suppressed',
            rationale: canQueue
                ? 'Deep Focus / DND active: silently queued into Outbox without interrupting.'
                : 'Deep Focus / DND active: abstained due to high interruption cost.',
        };
    }
    if (['active_quiz', 'active_calc', 'active_voice', 'chat_streaming'].includes(cleanFocus)) {
        const canQueue = cand.deliverableToOutbox === true && expectedUtility >= 0.5;
        return {
            decision: canQueue ? 'QUEUE_OUTBOX_SILENT' : 'DEFER_WAIT',
            netValue,
            expectedUtility,
            interruptionCost,
            optionValueOfWaiting,
            staleReason: canQueue ? `deferred_from_${cleanFocus}` : `suppressed_in_${cleanFocus}`,
            rationale: canQueue
                ? `User in ${cleanFocus}: deferred silently to Outbox rather than breaking flow.`
                : `User in ${cleanFocus}: deferred waiting for task completion.`,
        };
    }
    if (netValue > 0.05) {
        return {
            decision: 'INTERVENE_NOW',
            netValue,
            expectedUtility,
            interruptionCost,
            optionValueOfWaiting,
            staleReason: '',
            rationale: `Net value +${netValue.toFixed(2)} exceeds interruption threshold while user is ${cleanFocus}.`,
        };
    }
    if (cand.deliverableToOutbox !== false && expectedUtility >= 0.45) {
        return {
            decision: 'QUEUE_OUTBOX_SILENT',
            netValue,
            expectedUtility,
            interruptionCost,
            optionValueOfWaiting,
            staleReason: 'positive_utility_low_margin',
            rationale: `Margin too slim for live nudge (${netValue.toFixed(2)}); routed silently to Outbox.`,
        };
    }
    return {
        decision: 'ABSTAIN',
        netValue,
        expectedUtility,
        interruptionCost,
        optionValueOfWaiting,
        staleReason: 'insufficient_net_value',
        rationale: `Abstained: net value ${netValue.toFixed(2)} below intervention threshold.`,
    };
}
export function buildTopicRegex(intention) {
    const pat = String(intention?.topicPattern || intention?.subject || '').trim();
    if (!pat)
        return null;
    try {
        return new RegExp(pat, 'i');
    }
    catch {
        return new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
}
export function evaluateCueMatch(intention, studyState = {}, nowMs = Date.now()) {
    const re = buildTopicRegex(intention);
    const mistakes = Array.isArray(studyState?.mistakes)
        ? studyState.mistakes
        : (Array.isArray(studyState?.signals) ? studyState.signals : []);
    const mocks = Array.isArray(studyState?.mocks)
        ? studyState.mocks
        : (Array.isArray(studyState?.benchmarks) ? studyState.benchmarks : []);
    const topTopics = Array.isArray(studyState?.topTopics) ? studyState.topTopics : [];
    const pendingReviews = Number(studyState?.pendingReviews ?? studyState?.dueCards ?? 0);
    const nextMilestoneDays = Number(studyState?.nextMilestoneDays ?? studyState?.prelimsDays ?? 0);
    const milestoneLabel = String(studyState?.milestoneLabel || 'target milestone').trim() || 'target milestone';
    const practicedMap = studyState?.historySignals?.recentPracticedTopics || {};
    if (intention.triggerType === 'due_flashcards' || intention.triggerType === 'pending_reviews') {
        const matched = pendingReviews >= intention.threshold;
        return {
            matched,
            count: pendingReviews,
            expectedUtility: matched ? Math.min(0.92, 0.58 + pendingReviews / 40) : 0.2,
            evidenceSummary: `${pendingReviews} review item(s) currently due (threshold ${intention.threshold}).`,
        };
    }
    if (intention.triggerType === 'mock_dip' || intention.triggerType === 'benchmark_dip') {
        const dips = mocks.filter((m) => {
            const pct = Number(m?.accuracyPct ?? m?.accuracy ?? m?.scorePct ?? m?.score ?? 100);
            const label = `${m?.title || m?.exam || ''} ${m?.section || ''} ${m?.subject || ''} ${m?.weakest_area || ''}`;
            return Number.isFinite(pct) && pct < intention.threshold && (!re || re.test(label) || /mock|prelims|mains|benchmark/i.test(label));
        });
        const matched = dips.length > 0;
        return {
            matched,
            count: dips.length,
            expectedUtility: matched ? 0.84 : 0.2,
            evidenceSummary: matched
                ? `${dips.length} recent benchmark(s) scored below ${intention.threshold}% (${dips[0]?.title || 'Benchmark'}).`
                : `All recent benchmarks meet ${intention.threshold}% target.`,
        };
    }
    if (intention.triggerType === 'exam_countdown' || intention.triggerType === 'milestone_countdown') {
        const matched = nextMilestoneDays > 0 && nextMilestoneDays <= intention.threshold;
        return {
            matched,
            count: nextMilestoneDays,
            expectedUtility: matched ? 0.86 : 0.2,
            evidenceSummary: nextMilestoneDays > 0 ? `${nextMilestoneDays} day(s) remaining to ${milestoneLabel}.` : 'No milestone countdown active.',
        };
    }
    if (intention.triggerType === 'topic_neglect') {
        const subjectKey = String(intention.subject || '').toLowerCase();
        const lastMs = Number(practicedMap[subjectKey] || practicedMap[intention.id] || 0);
        const daysSince = lastMs > 0 ? Math.floor((nowMs - lastMs) / 86_400_000) : intention.threshold;
        const weakHits = topTopics.filter((t) => !re || re.test(`${t?.topic || ''} ${t?.subject || ''} ${String(t)}`));
        const matched = (daysSince >= intention.threshold && weakHits.length > 0) || (lastMs === 0 && weakHits.length >= 2);
        return {
            matched,
            count: daysSince,
            expectedUtility: matched ? 0.76 : 0.2,
            evidenceSummary: matched
                ? `${intention.subject} untouched for ${daysSince}d with ${weakHits.length} weak topic signal(s).`
                : `${intention.subject} recently practiced.`,
        };
    }
    const ingestedEvents = Array.isArray(studyState?.ingestedEvents) ? studyState.ingestedEvents : [];
    const lookbackMs = Math.max(1, Number(intention.cooldownHours) || 24) * 3_600_000;
    if (intention.triggerType === 'gmail_alert' || intention.triggerType === 'calendar_change' || intention.triggerType === 'webhook_event') {
        const matchingEvents = ingestedEvents.filter((ev) => {
            if (!ev || ev.sourceKind !== intention.triggerType)
                return false;
            const ageMs = nowMs - (Number(ev.ingestedAtMs) || Date.parse(ev.occurredAt || '') || nowMs);
            if (ageMs < 0 || ageMs > lookbackMs)
                return false;
            const hay = `${ev.title || ''} ${ev.summary || ''} ${ev.subject || ''} ${ev.sourceId || ''} ${ev.slotId || ''} ${(ev.topicTags || []).join(' ')}`;
            return !re || re.test(hay);
        });
        const threshold = Math.max(1, Number(intention.threshold) || 1);
        const matched = matchingEvents.length >= threshold;
        const topEvent = matchingEvents[0] || null;
        const maxUtil = matchingEvents.reduce((acc, ev) => Math.max(acc, Number(ev.expectedUtility) || 0.72), 0.72);
        return {
            matched,
            count: matchingEvents.length,
            expectedUtility: matched ? Number(Math.max(0.62, Math.min(0.96, maxUtil)).toFixed(3)) : 0.2,
            evidenceSummary: matched
                ? `${matchingEvents.length} ${intention.triggerType.replace('_', ' ')} signal(s): ${topEvent?.title || intention.subject}.`
                : `No recent ${intention.triggerType.replace('_', ' ')} signals matching ${intention.subject}.`,
        };
    }
    const matchingMistakes = mistakes.filter((m) => {
        const txt = typeof m === 'string'
            ? m
            : `${m?.subject || ''} ${m?.topic || ''} ${m?.tag || ''} ${m?.note || ''} ${m?.title || ''}`;
        return !re || re.test(txt);
    });
    const matched = matchingMistakes.length >= intention.threshold;
    return {
        matched,
        count: matchingMistakes.length,
        expectedUtility: matched ? Math.min(0.92, 0.62 + matchingMistakes.length * 0.08) : 0.2,
        evidenceSummary: `${matchingMistakes.length} matching error/mistake tag(s) for ${intention.subject} (threshold ${intention.threshold}).`,
    };
}
export function normalizeStudyTelemetrySnapshot(raw = {}, nowMs = Date.now()) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawMistakes = Array.isArray(src.mistakes)
        ? src.mistakes
        : (Array.isArray(src.signals) ? src.signals : []);
    const mistakes = rawMistakes
        .slice(0, 80)
        .map((m) => typeof m === 'string'
        ? m.slice(0, 280)
        : m && typeof m === 'object'
            ? {
                subject: String(m.subject || '').slice(0, 60),
                topic: String(m.topic || '').slice(0, 80),
                tag: String(m.tag || m.error || '').slice(0, 80),
                note: String(m.note || m.action || '').slice(0, 180),
                title: String(m.title || '').slice(0, 120),
            }
            : null)
        .filter(Boolean);
    const rawMocks = Array.isArray(src.mocks)
        ? src.mocks
        : (Array.isArray(src.benchmarks) ? src.benchmarks : []);
    const mocks = rawMocks
        .slice(0, 30)
        .map((m) => m && typeof m === 'object'
        ? {
            title: String(m.title || m.exam || m.name || 'Benchmark').slice(0, 120),
            section: String(m.section || '').slice(0, 60),
            subject: String(m.subject || '').slice(0, 60),
            weakest_area: String(m.weakest_area || '').slice(0, 80),
            accuracyPct: (() => {
                const v = Number(m.accuracyPct ?? m.accuracy ?? m.scorePct ?? m.score ?? 100);
                return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 100;
            })(),
        }
        : null)
        .filter(Boolean);
    const topTopics = (Array.isArray(src.topTopics) ? src.topTopics : [])
        .slice(0, 20)
        .map((t) => typeof t === 'string'
        ? t.slice(0, 80)
        : Array.isArray(t)
            ? {
                topic: String(t[0] || '').slice(0, 80),
                subject: String(t[0] || '').split('->')[0]?.trim() || '',
                count: Number.isFinite(Number(t[1])) ? Math.max(0, Number(t[1])) : 0,
            }
            : t && typeof t === 'object'
                ? {
                    topic: String(t.topic || '').slice(0, 80),
                    subject: String(t.subject || '').slice(0, 60),
                    count: Number.isFinite(Number(t.count)) ? Math.max(0, Number(t.count)) : 0,
                }
                : null)
        .filter(Boolean);
    const calcHistory = (Array.isArray(src.calcHistory) ? src.calcHistory : [])
        .slice(0, 20)
        .map((c) => c && typeof c === 'object'
        ? {
            mode: String(c.mode || 'Calc').slice(0, 40),
            topic: String(c.topic || '').slice(0, 80),
            accuracyPct: Number.isFinite(Number(c.accuracyPct)) ? Math.max(0, Math.min(100, Number(c.accuracyPct))) : 0,
        }
        : null)
        .filter(Boolean);
    const rawPracticed = src.historySignals?.recentPracticedTopics;
    const recentPracticedTopics = {};
    if (rawPracticed && typeof rawPracticed === 'object' && !Array.isArray(rawPracticed)) {
        for (const [k, v] of Object.entries(rawPracticed).slice(0, 40)) {
            const cleanK = String(k || '').trim().toLowerCase().slice(0, 64);
            const ts = Number(v || 0);
            if (cleanK && Number.isFinite(ts) && ts > 0)
                recentPracticedTopics[cleanK] = Math.trunc(ts);
        }
    }
    const pendingReviews = Math.max(0, Number.parseInt(String(src.pendingReviews ?? src.dueCards ?? 0), 10) || 0);
    const nextMilestoneDays = Math.max(0, Number.parseInt(String(src.nextMilestoneDays ?? src.prelimsDays ?? 0), 10) || 0);
    const milestoneLabel = String(src.milestoneLabel || '').trim().slice(0, 80);
    return {
        mistakes,
        mocks,
        topTopics,
        calcHistory,
        dueCards: pendingReviews,
        pendingReviews,
        prelimsDays: nextMilestoneDays,
        nextMilestoneDays,
        milestoneLabel,
        historySignals: { recentPracticedTopics },
        focusStateHint: String(src.focusStateHint || 'idle').slice(0, 32),
        syncedAtMs: Number(src.syncedAtMs) || nowMs,
    };
}
export const normalizeDomainTelemetrySnapshot = normalizeStudyTelemetrySnapshot;
export function mergeServerStudyState({ telemetry = {}, trackerRadar = {}, scheduleDigest = null, ingestedEvents = [], nowMs = Date.now(), } = {}) {
    const normTel = normalizeStudyTelemetrySnapshot(telemetry, nowMs);
    const serverMistakes = Array.isArray(trackerRadar?.mistakes) ? trackerRadar.mistakes : [];
    const serverTopics = Array.isArray(trackerRadar?.topTopics) ? trackerRadar.topTopics : [];
    const digestAlerts = Array.isArray(scheduleDigest?.examAlerts) ? scheduleDigest.examAlerts : [];
    const digestEvents = Array.isArray(scheduleDigest?.upcomingEvents) ? scheduleDigest.upcomingEvents : [];
    const seenMistakes = new Set();
    const mergedMistakes = [];
    for (const m of [...normTel.mistakes, ...serverMistakes]) {
        const key = typeof m === 'string' ? m.toLowerCase() : `${m?.subject || ''}:${m?.topic || ''}:${m?.tag || ''}:${m?.note || ''}`.toLowerCase();
        if (!key || seenMistakes.has(key))
            continue;
        seenMistakes.add(key);
        mergedMistakes.push(m);
        if (mergedMistakes.length >= 80)
            break;
    }
    const seenTopics = new Set();
    const mergedTopics = [];
    for (const t of [...normTel.topTopics, ...serverTopics]) {
        const key = (typeof t === 'string' ? t : `${t?.subject || ''}:${t?.topic || ''}`).toLowerCase();
        if (!key || seenTopics.has(key))
            continue;
        seenTopics.add(key);
        mergedTopics.push(t);
        if (mergedTopics.length >= 20)
            break;
    }
    const cleanEvents = (Array.isArray(ingestedEvents) ? ingestedEvents : []).slice(0, 50);
    const syntheticDigestAlerts = digestAlerts.map((a) => ({
        id: `dig-alert-${createDecisionHash(`${a?.slot || ''}:${a?.subject || ''}`).slice(-8)}`,
        sourceKind: 'gmail_alert',
        sourceId: `digest:${a?.slot || 'misc'}`,
        slotId: String(a?.slot || 'misc'),
        subject: String(a?.slot || 'Priority Alert'),
        title: String(a?.subject || 'Workspace Priority Alert'),
        summary: String(a?.from || ''),
        urgency: 'high',
        expectedUtility: 0.78,
        topicTags: [String(a?.slot || 'misc'), 'priority_alert'],
        ingestedAtMs: Date.parse(scheduleDigest?.updatedAt || '') || nowMs,
    }));
    const combinedEvents = cleanEvents.length ? cleanEvents : syntheticDigestAlerts;
    return {
        ...normTel,
        mistakes: mergedMistakes,
        topTopics: mergedTopics,
        ingestedEvents: combinedEvents,
        scheduleDigestEvents: digestEvents.slice(0, 12),
        mergedAtMs: nowMs,
    };
}
//# sourceMappingURL=proactivity-signals.js.map