/**
 * Shared Proactive Agent Policy, Prospective Memory & Adaptive Trust Calibration
 * Zero-dependency Web-standard ES module (Browser + Node 22 + Cloudflare Worker).
 *
 * Implements:
 * - POSDP first-class strategic inaction & deferred intervention evaluation
 * - Prospective Memory cue realization separated from intention maintenance
 * - Historical Replay Validation over study mistakes, mocks, and speed drills
 * - 3T Adaptive Trust & interruption-sensitivity calibration
 * - Learn-to-Ask uncertainty calibration
 */

export const FOCUS_STATES = [
  'idle',
  'browsing',
  'studying',
  'active_quiz',
  'active_calc',
  'active_voice',
  'dnd',
];

export const POSTURE_PROFILES = {
  conservative: { label: 'Conservative (Low Interrupt)', sensitivityMult: 1.35, minNetValue: 0.25 },
  balanced: { label: 'Balanced (Default)', sensitivityMult: 1.0, minNetValue: 0.12 },
  active: { label: 'Active Coach', sensitivityMult: 0.72, minNetValue: 0.04 },
};

export const INTENTION_TRIGGER_TYPES = [
  'error_recurrence',
  'topic_idle_decay',
  'mock_score_drop',
  'schedule_gap',
  'horizontal_link',
];

export const DEFAULT_PROACTIVITY_CALIBRATION = {
  posture: 'balanced',
  dndEnabled: false,
  trustScore: 0.78,
  interruptionSensitivity: 1.0,
  acceptedCount: 0,
  deferredCount: 0,
  dismissedCount: 0,
  consecutiveDismissals: 0,
  lastFeedbackAt: '',
};

export const DEFAULT_PROSPECTIVE_INTENTIONS = [
  {
    id: 'pi_quant_di_recurrence',
    title: 'Quant DI & Approximation Trap Remediation',
    triggerType: 'error_recurrence',
    topicPattern: 'di|data interpretation|ratio|percentage|approximation|quant',
    subject: 'Quant',
    threshold: 2,
    cooldownHours: 12,
    expectedUtility: 0.86,
    suggestedAction: 'open_drill',
    actionPrompt: 'Build a 15-minute targeted Quant DI & Ratio error remediation drill targeting logged traps.',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pi_horizontal_quant_reasoning',
    title: 'Cross-Topic Horizontal Bridge (Quant DI ↔ Syllogism)',
    triggerType: 'horizontal_link',
    topicPattern: 'syllogism|puzzle|seating|percentage|ratio',
    bridgeTopic: 'Timed Mixed Prelims Set (Quant DI + Reasoning Puzzles)',
    subject: 'Mixed',
    threshold: 2,
    cooldownHours: 18,
    expectedUtility: 0.79,
    suggestedAction: 'open_drill',
    actionPrompt: 'Bridge recurring Quant calculation traps with Reasoning speed constraints in one mixed 20-minute set.',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pi_mock_percentile_guard',
    title: 'Mock Percentile Drop & Review Triage',
    triggerType: 'mock_score_drop',
    topicPattern: 'mock|prelims|mains',
    subject: 'Mock Analysis',
    threshold: 88,
    cooldownHours: 24,
    expectedUtility: 0.84,
    suggestedAction: 'open_studio',
    actionPrompt: 'Review weakest mock percentile areas and generate 5 high-yield remediation flashcards.',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

export function createDecisionHash(text = '') {
  const s = String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function normalizeProactivityCalibration(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const posture = Object.prototype.hasOwnProperty.call(POSTURE_PROFILES, String(src.posture || '').toLowerCase())
    ? String(src.posture).toLowerCase()
    : 'balanced';
  return {
    posture,
    dndEnabled: Boolean(src.dndEnabled),
    trustScore: round2(clampNum(src.trustScore, 0.1, 1.0, DEFAULT_PROACTIVITY_CALIBRATION.trustScore)),
    interruptionSensitivity: round2(
      clampNum(src.interruptionSensitivity, 0.4, 2.5, DEFAULT_PROACTIVITY_CALIBRATION.interruptionSensitivity)
    ),
    acceptedCount: Math.max(0, Math.trunc(Number(src.acceptedCount || 0) || 0)),
    deferredCount: Math.max(0, Math.trunc(Number(src.deferredCount || 0) || 0)),
    dismissedCount: Math.max(0, Math.trunc(Number(src.dismissedCount || 0) || 0)),
    consecutiveDismissals: Math.max(0, Math.trunc(Number(src.consecutiveDismissals || 0) || 0)),
    lastFeedbackAt: String(src.lastFeedbackAt || '').slice(0, 40),
  };
}

export function recordInterventionFeedback(rawCalibration, outcome = 'accepted', nowMs = Date.now()) {
  const cal = normalizeProactivityCalibration(rawCalibration);
  const kind = String(outcome || '').trim().toLowerCase();
  const next = { ...cal, lastFeedbackAt: new Date(nowMs).toISOString() };

  if (kind === 'accepted' || kind === 'acted') {
    next.acceptedCount += 1;
    next.consecutiveDismissals = 0;
    next.trustScore = round2(clampNum(cal.trustScore + 0.04, 0.1, 1.0, cal.trustScore));
    next.interruptionSensitivity = round2(
      clampNum(cal.interruptionSensitivity - 0.06, 0.45, 2.5, cal.interruptionSensitivity)
    );
  } else if (kind === 'deferred' || kind === 'snoozed' || kind === 'outbox') {
    next.deferredCount += 1;
    next.interruptionSensitivity = round2(
      clampNum(cal.interruptionSensitivity + 0.04, 0.45, 2.5, cal.interruptionSensitivity)
    );
  } else if (kind === 'dismissed' || kind === 'rejected') {
    next.dismissedCount += 1;
    next.consecutiveDismissals += 1;
    const penaltyStep = next.consecutiveDismissals >= 2 ? 0.24 : 0.14;
    next.trustScore = round2(clampNum(cal.trustScore - 0.07, 0.1, 1.0, cal.trustScore));
    next.interruptionSensitivity = round2(
      clampNum(cal.interruptionSensitivity + penaltyStep, 0.45, 2.5, cal.interruptionSensitivity)
    );
  }
  return next;
}

export function resolveCurrentFocusState({
  activeMode = 'packs',
  studioSubMode = 'flashcards',
  calcPhase = 'idle',
  quizActive = false,
  voiceActive = false,
  dndEnabled = false,
} = {}) {
  if (dndEnabled) return 'dnd';
  if (voiceActive) return 'active_voice';
  if (activeMode === 'studio' && studioSubMode === 'calc' && (calcPhase === 'flashing' || calcPhase === 'answering')) {
    return 'active_calc';
  }
  if (activeMode === 'studio' && studioSubMode === 'quiz' && quizActive) {
    return 'active_quiz';
  }
  if (activeMode === 'studio' || activeMode === 'tutor') return 'studying';
  if (activeMode === 'packs' || activeMode === 'search' || activeMode === 'semantic' || activeMode === 'journey') {
    return 'browsing';
  }
  return 'idle';
}

const BASE_FOCUS_FRICTION = {
  idle: 0.12,
  browsing: 0.18,
  studying: 0.30,
  active_quiz: 0.88,
  active_calc: 0.92,
  active_voice: 0.90,
  dnd: 1.0,
};

export function normalizeProspectiveIntention(raw = {}, nowMs = Date.now()) {
  const triggerType = INTENTION_TRIGGER_TYPES.includes(String(raw.triggerType || '').toLowerCase())
    ? String(raw.triggerType).toLowerCase()
    : 'error_recurrence';
  const cleanId =
    String(raw.id || `pi_${Math.random().toString(36).slice(2, 10)}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 48) || `pi_${nowMs.toString(36)}`;
  return {
    id: cleanId,
    title: String(raw.title || 'Proactive Study Cue').trim().slice(0, 120) || 'Proactive Study Cue',
    triggerType,
    topicPattern: String(raw.topicPattern || '').trim().slice(0, 160),
    bridgeTopic: String(raw.bridgeTopic || '').trim().slice(0, 140),
    subject: String(raw.subject || 'SBI PO').trim().slice(0, 48),
    threshold: clampNum(raw.threshold, 1, 100, triggerType === 'mock_score_drop' ? 88 : 2),
    cooldownHours: clampNum(raw.cooldownHours, 1, 168, 12),
    expectedUtility: round2(clampNum(raw.expectedUtility, 0.1, 1.0, 0.78)),
    suggestedAction: ['open_drill', 'open_studio', 'queue_outbox'].includes(String(raw.suggestedAction || ''))
      ? String(raw.suggestedAction)
      : 'open_drill',
    actionPrompt: String(raw.actionPrompt || '').trim().slice(0, 400),
    enabled: raw.enabled !== false && raw.enabled !== 0,
    lastTriggeredAt: String(raw.lastTriggeredAt || '').slice(0, 40),
    createdAt: String(raw.createdAt || new Date(nowMs).toISOString()).slice(0, 40),
  };
}

export function normalizeAuditDecisionEntry(raw = {}, nowMs = Date.now()) {
  const decision = ['INTERVENE_NOW', 'QUEUE_OUTBOX_SILENT', 'DEFER_WAIT', 'ABSTAIN'].includes(String(raw.decision || ''))
    ? String(raw.decision)
    : 'ABSTAIN';
  return {
    id: String(raw.id || `aud_${Math.random().toString(36).slice(2, 10)}`).slice(0, 48),
    candidateId: String(raw.candidateId || '').slice(0, 64),
    title: String(raw.title || 'Proactive Check').trim().slice(0, 140),
    source: String(raw.source || 'cue').slice(0, 32),
    focusState: FOCUS_STATES.includes(String(raw.focusState || '')) ? String(raw.focusState) : 'idle',
    decision,
    netValue: round2(Number(raw.netValue || 0)),
    expectedUtility: round2(Number(raw.expectedUtility || 0)),
    interruptionCost: round2(Number(raw.interruptionCost || 0)),
    optionValueOfWaiting: round2(Number(raw.optionValueOfWaiting || 0)),
    staleReason: String(raw.staleReason || '').slice(0, 80),
    rationale: String(raw.rationale || '').slice(0, 220),
    contentHash: String(raw.contentHash || '').slice(0, 32),
    createdAt: String(raw.createdAt || new Date(nowMs).toISOString()).slice(0, 40),
    createdAtMs: Number.isFinite(Number(raw.createdAtMs)) ? Number(raw.createdAtMs) : nowMs,
  };
}

/**
 * Evaluate a single candidate intervention under the POSDP decision model.
 * First-class actions: INTERVENE_NOW | QUEUE_OUTBOX_SILENT | DEFER_WAIT | ABSTAIN
 */
export function evaluateProactiveIntervention({
  candidate = {},
  focusState = 'idle',
  calibration = DEFAULT_PROACTIVITY_CALIBRATION,
  recentDecisions = [],
  historySignals = {},
  nowMs = Date.now(),
} = {}) {
  const cal = normalizeProactivityCalibration(calibration);
  const effectiveFocus = cal.dndEnabled ? 'dnd' : FOCUS_STATES.includes(focusState) ? focusState : 'idle';
  const profile = POSTURE_PROFILES[cal.posture] || POSTURE_PROFILES.balanced;

  const expectedUtility = round2(
    clampNum(
      candidate.expectedUtility ?? 0.72,
      0,
      1,
      0.72
    ) * clampNum(candidate.confidence ?? 0.9, 0.2, 1.0, 0.9)
  );
  const cooldownMs = Math.max(1, Number(candidate.cooldownHours || 12)) * 3600_000;
  const practiceWindowMs = Math.max(1, Number(candidate.practiceWindowHours || 6)) * 3600_000;
  const topicKey = String(candidate.topicKey || candidate.subject || candidate.id || '').toLowerCase();

  // 1. Freshness & Stale-Context Guard (Pera / FixedBench)
  const practicedTopics = historySignals?.recentPracticedTopics || {};
  const lastPracticedMs = topicKey && practicedTopics[topicKey] ? Number(practicedTopics[topicKey]) : 0;
  if (lastPracticedMs && nowMs - lastPracticedMs < practiceWindowMs) {
    return {
      decision: 'ABSTAIN',
      netValue: round2(-0.15),
      expectedUtility,
      interruptionCost: 0,
      optionValueOfWaiting: 0,
      staleReason: 'already_practiced',
      rationale: 'Abstained: student recently practiced this topic within freshness window.',
    };
  }

  // Cooldown / duplicate suppression
  const candidateId = String(candidate.id || '');
  const candidateHash = String(candidate.contentHash || '');
  for (const prev of Array.isArray(recentDecisions) ? recentDecisions : []) {
    const prevMs = Number(prev?.createdAtMs || Date.parse(prev?.createdAt || '') || 0);
    if (!prevMs || nowMs - prevMs > cooldownMs) continue;
    const sameCand = candidateId && prev.candidateId === candidateId;
    const sameHash = candidateHash && prev.contentHash && prev.contentHash === candidateHash;
    if ((sameCand || sameHash) && ['INTERVENE_NOW', 'QUEUE_OUTBOX_SILENT'].includes(prev.decision)) {
      return {
        decision: 'ABSTAIN',
        netValue: round2(-0.1),
        expectedUtility,
        interruptionCost: 0,
        optionValueOfWaiting: 0,
        staleReason: 'cooldown_active',
        rationale: 'Abstained: equivalent cue was recently delivered within cooldown window.',
      };
    }
    if (sameCand && prev.decision === 'DEFER_WAIT' && nowMs - prevMs < 15 * 60_000 && effectiveFocus === prev.focusState) {
      return {
        decision: 'DEFER_WAIT',
        netValue: round2(-0.05),
        expectedUtility,
        interruptionCost: round2(BASE_FOCUS_FRICTION[effectiveFocus] || 0.3),
        optionValueOfWaiting: 0.35,
        staleReason: 'still_deferred',
        rationale: 'Deferred: user focus posture unchanged since recent deferral.',
      };
    }
  }

  // 2. Interruption Cost & Option Value of Waiting (PITCH / EgoPro-Bench)
  const baseFriction = BASE_FOCUS_FRICTION[effectiveFocus] ?? 0.2;
  const urgency = clampNum(candidate.urgency ?? 0.5, 0, 1, 0.5);
  const interruptionCost = round2(
    Math.min(1.4, baseFriction * cal.interruptionSensitivity * profile.sensitivityMult * (1 - urgency * 0.15))
  );

  const isBusyInteractive = ['active_quiz', 'active_calc', 'active_voice'].includes(effectiveFocus);
  const optionValueOfWaiting = round2(
    effectiveFocus === 'dnd'
      ? 0.45
      : isBusyInteractive
        ? 0.38
        : effectiveFocus === 'studying'
          ? 0.10
          : 0.02
  );

  const netValue = round2(expectedUtility - interruptionCost - optionValueOfWaiting);

  if (effectiveFocus === 'dnd') {
    if (candidate.deliverableToOutbox !== false && expectedUtility >= 0.72) {
      return {
        decision: 'QUEUE_OUTBOX_SILENT',
        netValue,
        expectedUtility,
        interruptionCost,
        optionValueOfWaiting,
        staleReason: '',
        rationale: 'Deep Focus (DND) active: queued deliverable silently to Outbox without popup.',
      };
    }
    return {
      decision: 'ABSTAIN',
      netValue,
      expectedUtility,
      interruptionCost,
      optionValueOfWaiting,
      staleReason: 'dnd_suppressed',
      rationale: 'Abstained: Deep Focus (DND) mode suppresses non-essential cues.',
    };
  }

  if (isBusyInteractive) {
    if (candidate.deliverableToOutbox && expectedUtility >= 0.78) {
      return {
        decision: 'QUEUE_OUTBOX_SILENT',
        netValue,
        expectedUtility,
        interruptionCost,
        optionValueOfWaiting,
        staleReason: '',
        rationale: `Busy (${effectiveFocus}): routed finding silently to Outbox to preserve flow.`,
      };
    }
    return {
      decision: 'DEFER_WAIT',
      netValue,
      expectedUtility,
      interruptionCost,
      optionValueOfWaiting,
      staleReason: 'busy_focus_state',
      rationale: `Deferred: user in ${effectiveFocus}; option value of waiting (${optionValueOfWaiting}) outweighs immediate interruption.`,
    };
  }

  if (netValue >= profile.minNetValue) {
    return {
      decision: 'INTERVENE_NOW',
      netValue,
      expectedUtility,
      interruptionCost,
      optionValueOfWaiting,
      staleReason: '',
      rationale: `Triggered: net POSDP value ${netValue} >= threshold ${profile.minNetValue} (trust ${cal.trustScore}).`,
    };
  }

  if (candidate.deliverableToOutbox && expectedUtility >= 0.65) {
    return {
      decision: 'QUEUE_OUTBOX_SILENT',
      netValue,
      expectedUtility,
      interruptionCost,
      optionValueOfWaiting,
      staleReason: '',
      rationale: `Queued to Outbox: net immediate value (${netValue}) below live popup threshold.`,
    };
  }

  return {
    decision: 'ABSTAIN',
    netValue,
    expectedUtility,
    interruptionCost,
    optionValueOfWaiting,
    staleReason: 'below_utility_threshold',
    rationale: `Abstained: net value (${netValue}) below posture threshold (${profile.minNetValue}).`,
  };
}

function buildPatternRegex(pattern = '') {
  const parts = String(pattern || '')
    .split(/[|,]/)
    .map(p => p.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!parts.length) return null;
  const escaped = parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(escaped.join('|'), 'i');
}

function matchSingleIntentionAgainstState(intention, studyState = {}) {
  const re = buildPatternRegex(intention.topicPattern || intention.subject || '');
  const mistakes = Array.isArray(studyState.mistakes) ? studyState.mistakes : [];
  const mocks = Array.isArray(studyState.mocks) ? studyState.mocks : [];
  const calcHistory = Array.isArray(studyState.calcHistory) ? studyState.calcHistory : [];
  const topTopics = Array.isArray(studyState.topTopics) ? studyState.topTopics : [];

  const matchedMistakes = mistakes.filter(m => {
    const hay = `${m.subject || ''} ${m.topic || ''} ${m.error || ''} ${m.action || ''}`;
    return re ? re.test(hay) : true;
  });

  if (intention.triggerType === 'error_recurrence') {
    const radarBonus = topTopics.reduce((acc, item) => {
      const k = Array.isArray(item) ? String(item[0] || '') : String(item?.topic || '');
      const v = Array.isArray(item) ? Number(item[1] || 0) : Number(item?.count || 0);
      if (re && re.test(k)) return acc + Math.max(0, v);
      return acc;
    }, 0);
    const totalCount = Math.max(matchedMistakes.length, radarBonus);
    const triggered = totalCount >= Number(intention.threshold || 2);
    return {
      matched: triggered,
      confidence: triggered ? Math.min(0.98, 0.72 + totalCount * 0.05) : 0.4,
      evidenceCount: totalCount,
      evidenceSummary: triggered
        ? `${totalCount} recurring error/trap signals matching "${intention.topicPattern || intention.subject}"`
        : `${totalCount} matching errors (< threshold ${intention.threshold || 2})`,
      matches: matchedMistakes.slice(0, 4).map(m => `${m.subject || 'Study'} · ${m.topic || m.error || 'Error'}`),
      topicKey: String(intention.subject || intention.topicPattern || intention.id).toLowerCase(),
    };
  }

  if (intention.triggerType === 'mock_score_drop') {
    const latestMock = mocks[0] || null;
    const minPercentile = Number(intention.threshold || 88);
    const parsedPct = latestMock
      ? Number.parseFloat(String(latestMock.percentile || latestMock.score || '').replace(/[^0-9.]/g, ''))
      : NaN;
    const lowMocks = mocks.filter(m => {
      const p = Number.parseFloat(String(m?.percentile || '').replace(/[^0-9.]/g, ''));
      return Number.isFinite(p) && p < minPercentile;
    });
    const triggered = (Number.isFinite(parsedPct) && parsedPct < minPercentile) || lowMocks.length > 0;
    return {
      matched: triggered,
      confidence: triggered ? 0.9 : 0.35,
      evidenceCount: lowMocks.length,
      evidenceSummary: triggered
        ? `Mock percentile (${Number.isFinite(parsedPct) ? `${parsedPct}%ile` : lowMocks[0]?.percentile || 'low'}) below target ${minPercentile}%ile`
        : 'Recent mock percentiles above target floor',
      matches: (lowMocks.length ? lowMocks : latestMock ? [latestMock] : [])
        .slice(0, 3)
        .map(m => `${m.exam || 'Mock'} (${m.percentile || m.score || 'n/a'}) · Weak: ${m.weakest_area || 'General'}`),
      topicKey: String(latestMock?.weakest_area || 'mock-review').toLowerCase(),
    };
  }

  if (intention.triggerType === 'horizontal_link') {
    const distinctSubjects = new Set(
      matchedMistakes.map(m => String(m.subject || 'General').trim().toLowerCase()).filter(Boolean)
    );
    const calcSlow = calcHistory.some(c => Number(c?.accuracyPct ?? 100) < 80);
    const crossCount = matchedMistakes.length + (calcSlow ? 1 : 0);
    const triggered = crossCount >= Number(intention.threshold || 2) && (distinctSubjects.size >= 1 || calcSlow);
    return {
      matched: triggered,
      confidence: triggered ? 0.86 : 0.42,
      evidenceCount: crossCount,
      evidenceSummary: triggered
        ? `Horizontal bridge "${intention.bridgeTopic || intention.title}" triggered (${crossCount} cross-signals)`
        : `Horizontal signals below threshold (${crossCount}/${intention.threshold || 2})`,
      matches: matchedMistakes.slice(0, 3).map(m => `${m.subject || 'Study'} -> ${m.topic || ''}`),
      topicKey: String(intention.bridgeTopic || intention.subject || intention.id).toLowerCase(),
    };
  }

  if (intention.triggerType === 'topic_idle_decay') {
    const decayCount = matchedMistakes.length + (calcHistory.length === 0 ? 1 : 0);
    const triggered = decayCount >= 1;
    return {
      matched: triggered,
      confidence: triggered ? 0.78 : 0.35,
      evidenceCount: decayCount,
      evidenceSummary: triggered
        ? `Retention check: ${decayCount} overdue cluster signal(s) for ${intention.subject || 'Revision'}`
        : 'No idle decay signals',
      matches: matchedMistakes.slice(0, 3).map(m => `${m.topic || m.subject} (${m.date || 'logged'})`),
      topicKey: String(intention.subject || intention.id).toLowerCase(),
    };
  }

  // schedule_gap
  const prelimsDays = Number(studyState.prelimsDays || 0);
  const dueCards = Number(studyState.dueCards || 0);
  const triggered = dueCards >= Number(intention.threshold || 2) || (prelimsDays > 0 && prelimsDays < 180 && matchedMistakes.length > 0);
  return {
    matched: triggered,
    confidence: triggered ? 0.82 : 0.4,
    evidenceCount: dueCards + matchedMistakes.length,
    evidenceSummary: triggered
      ? `Schedule gap: ${dueCards} due recall cards & ${matchedMistakes.length} logged gaps`
      : 'Schedule on track',
    matches: matchedMistakes.slice(0, 3).map(m => `${m.subject}: ${m.topic}`),
    topicKey: String(intention.subject || 'schedule').toLowerCase(),
  };
}

/**
 * Zero-LLM O(N) Cue Realization over active prospective intentions + POSDP gating.
 */
export function evaluateProspectiveIntentions({
  intentions = [],
  studyState = {},
  focusState = 'idle',
  calibration = DEFAULT_PROACTIVITY_CALIBRATION,
  recentDecisions = [],
  nowMs = Date.now(),
} = {}) {
  const results = [];
  for (const rawInt of Array.isArray(intentions) ? intentions : []) {
    const intObj = normalizeProspectiveIntention(rawInt, nowMs);
    if (!intObj.enabled) continue;
    const cueMatch = matchSingleIntentionAgainstState(intObj, studyState);
    if (!cueMatch.matched) continue;

    const candidate = {
      id: intObj.id,
      title: intObj.title,
      topicKey: cueMatch.topicKey,
      subject: intObj.subject,
      expectedUtility: intObj.expectedUtility,
      confidence: cueMatch.confidence,
      cooldownHours: intObj.cooldownHours,
      deliverableToOutbox: intObj.suggestedAction === 'queue_outbox',
      contentHash: createDecisionHash(`${intObj.id}:${cueMatch.evidenceSummary}`),
    };
    const posdp = evaluateProactiveIntervention({
      candidate,
      focusState,
      calibration,
      recentDecisions,
      historySignals: studyState.historySignals || {},
      nowMs,
    });
    results.push({
      intention: intObj,
      cueMatch,
      candidate,
      posdp,
    });
  }

  results.sort((a, b) => b.posdp.netValue - a.posdp.netValue);
  const topIntervene = results.find(r => r.posdp.decision === 'INTERVENE_NOW') || null;
  return {
    evaluatedCount: Array.isArray(intentions) ? intentions.filter(i => i && i.enabled !== false).length : 0,
    matchedCount: results.length,
    topIntervene,
    results,
  };
}

/**
 * Historical Replay Validation: test an intention against logged study mistakes,
 * mocks, and practice sessions to estimate trigger frequency & precision before deploying.
 */
export function runHistoricalReplayCheck(rawIntention = {}, studyState = {}, nowMs = Date.now()) {
  const intObj = normalizeProspectiveIntention(rawIntention, nowMs);
  const mistakes = Array.isArray(studyState.mistakes) ? studyState.mistakes : [];
  const mocks = Array.isArray(studyState.mocks) ? studyState.mocks : [];
  const calcHistory = Array.isArray(studyState.calcHistory) ? studyState.calcHistory : [];
  const re = buildPatternRegex(intObj.topicPattern || intObj.subject || '');

  const events = [
    ...mistakes.map(m => ({
      kind: 'mistake',
      date: String(m.date || ''),
      label: `${m.subject || 'Study'} · ${m.topic || m.error || ''}`,
      text: `${m.subject || ''} ${m.topic || ''} ${m.error || ''} ${m.action || ''}`,
      severe: /trap|wrong|slow|calc|error|miss/i.test(`${m.error || ''} ${m.action || ''}`),
    })),
    ...mocks.map(m => ({
      kind: 'mock',
      date: String(m.date || ''),
      label: `${m.exam || 'Mock'} (${m.percentile || m.score || ''}) · ${m.weakest_area || ''}`,
      text: `mock ${m.exam || ''} ${m.percentile || ''} ${m.weakest_area || ''}`,
      severe: Number.parseFloat(String(m.percentile || '100').replace(/[^0-9.]/g, '')) < Number(intObj.threshold || 88),
    })),
    ...calcHistory.slice(0, 10).map((c, idx) => ({
      kind: 'calc',
      date: String(c.date || `Session #${idx + 1}`),
      label: `Rapid Calc (${c.accuracyPct ?? 0}% acc · ${c.avgSec ?? 0}s)`,
      text: `quant ratio percentage calculation speed`,
      severe: Number(c.accuracyPct ?? 100) < 82,
    })),
  ];

  const matching = events.filter(ev => (re ? re.test(ev.text) : true));
  const actionable = matching.filter(ev => ev.severe || ev.kind === 'mistake');
  const wouldTriggerCount = matching.length >= Number(intObj.threshold || 1)
    ? Math.max(1, Math.floor(matching.length / Math.max(1, Math.min(3, Number(intObj.threshold || 1)))))
    : 0;
  const wouldAbstainCount = Math.max(0, events.length - wouldTriggerCount);
  const estimatedPrecisionPct = matching.length
    ? Math.round((actionable.length / matching.length) * 100)
    : 0;

  return {
    intentionId: intObj.id,
    title: intObj.title,
    totalHistoricalEvents: events.length,
    matchedEvents: matching.length,
    wouldTriggerCount,
    wouldAbstainCount,
    estimatedPrecisionPct: Math.min(100, Math.max(0, estimatedPrecisionPct)),
    sampleMatches: matching.slice(0, 4).map(ev => `${ev.date ? `${ev.date} · ` : ''}${ev.label}`),
  };
}

/**
 * Learn-to-Ask Uncertainty Calibration: decides whether the agent should emit <kb-wait>,
 * act autonomously, or abstain cleanly based on ambiguity and reversibility.
 */
export function evaluateClarificationNeed({
  ambiguityScore = 0.2,
  reversibility = 'reversible',
  infoAsymmetry = 0.2,
} = {}) {
  const amb = clampNum(ambiguityScore, 0, 1, 0.2);
  const asym = clampNum(infoAsymmetry, 0, 1, 0.2);
  const isCostly = String(reversibility || '').toLowerCase() === 'costly' || String(reversibility || '').toLowerCase() === 'irreversible';

  if (!isCostly && amb < 0.72) {
    return {
      action: 'act_autonomously',
      reason: 'Low cost / reversible step with bounded ambiguity — proceed without interrupting.',
    };
  }
  if (isCostly && (amb >= 0.45 || asym >= 0.55)) {
    return {
      action: 'ask_kb_wait',
      reason: 'High-cost ambiguity or private user preference required — emit concise <kb-wait>.',
    };
  }
  if (amb >= 0.78 && asym >= 0.5) {
    return {
      action: 'ask_kb_wait',
      reason: 'Material ambiguity significantly alters study deliverable scope — ask once concisely.',
    };
  }
  if (amb >= 0.85 && asym < 0.35) {
    return {
      action: 'abstain',
      reason: 'Insufficient signal and low information asymmetry — abstain instead of guessing.',
    };
  }
  return {
    action: 'act_autonomously',
    reason: 'Proceed with stated assumptions and concise sources.',
  };
}
