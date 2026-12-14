import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  TIER1_TRIAGE_MODEL,
  TIER1_TRIAGE_THINKING_LEVEL,
  buildTier1EventTriagePayload,
  createDecisionHash,
  evaluateClarificationNeed,
  evaluateIngestedEventCandidate,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  parseTier1EventTriageResult,
  recordInterventionFeedback,
  resolveCurrentFocusState,
  runHistoricalReplayCheck,
  runTier1TriageWithCascade,
} from '../web/lib/proactivity-core.mjs';

test('POSDP evaluates strategic inaction, deferral during busy focus, and immediate triggers cleanly', () => {
  const candidate = {
    id: 'pi_quant_di',
    topicKey: 'quant',
    expectedUtility: 0.88,
    confidence: 0.95,
    cooldownHours: 12,
    deliverableToOutbox: true,
    contentHash: createDecisionHash('quant di trap'),
  };

  // Busy in active_calc -> must NOT pop up immediately (DEFER_WAIT or silent outbox)
  const calcGate = evaluateProactiveIntervention({
    candidate,
    focusState: 'active_calc',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    nowMs: 1_700_000_000_000,
  });
  assert.ok(['DEFER_WAIT', 'QUEUE_OUTBOX_SILENT'].includes(calcGate.decision));
  assert.ok(calcGate.optionValueOfWaiting >= 0.35);

  // Busy in active_quiz with non-outbox candidate -> DEFER_WAIT
  const quizGate = evaluateProactiveIntervention({
    candidate: { ...candidate, deliverableToOutbox: false },
    focusState: 'active_quiz',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(quizGate.decision, 'DEFER_WAIT');

  // Browsing with high utility -> INTERVENE_NOW
  const idleGate = evaluateProactiveIntervention({
    candidate,
    focusState: 'browsing',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(idleGate.decision, 'INTERVENE_NOW');
  assert.ok(idleGate.netValue >= 0.12);

  // Freshness guard: already practiced 1h ago -> ABSTAIN
  const staleGate = evaluateProactiveIntervention({
    candidate,
    focusState: 'idle',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    historySignals: {
      recentPracticedTopics: { quant: 1_700_000_000_000 - 3600_000 },
    },
    nowMs: 1_700_000_000_000,
  });
  assert.equal(staleGate.decision, 'ABSTAIN');
  assert.equal(staleGate.staleReason, 'already_practiced');

  // Duplicate / cooldown check -> ABSTAIN
  const cooldownGate = evaluateProactiveIntervention({
    candidate,
    focusState: 'idle',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    recentDecisions: [
      {
        candidateId: 'pi_quant_di',
        decision: 'INTERVENE_NOW',
        createdAtMs: 1_700_000_000_000 - 2 * 3600_000,
      },
    ],
    nowMs: 1_700_000_000_000,
  });
  assert.equal(cooldownGate.decision, 'ABSTAIN');
  assert.equal(cooldownGate.staleReason, 'cooldown_active');
});

test('DND posture suppresses live interruptions while allowing explicit high-utility silent outbox routing', () => {
  const calDnd = normalizeProactivityCalibration({ dndEnabled: true });
  const lowCand = { id: 'low', topicKey: 'ga', expectedUtility: 0.55, confidence: 0.8 };
  const ab = evaluateProactiveIntervention({ candidate: lowCand, focusState: 'idle', calibration: calDnd });
  assert.equal(ab.decision, 'ABSTAIN');
  assert.equal(ab.staleReason, 'dnd_suppressed');

  const highOutboxCand = { id: 'high', topicKey: 'quant', expectedUtility: 0.9, confidence: 0.95, deliverableToOutbox: true };
  const q = evaluateProactiveIntervention({ candidate: highOutboxCand, focusState: 'idle', calibration: calDnd });
  assert.equal(q.decision, 'QUEUE_OUTBOX_SILENT');
});

test('3T Adaptive Trust lowers trust and escalates sensitivity on consecutive dismissals', () => {
  let cal = normalizeProactivityCalibration(DEFAULT_PROACTIVITY_CALIBRATION);
  const startTrust = cal.trustScore;
  const startSens = cal.interruptionSensitivity;

  cal = recordInterventionFeedback(cal, 'dismissed', 1_700_000_000_000);
  cal = recordInterventionFeedback(cal, 'dismissed', 1_700_000_010_000);
  assert.ok(cal.trustScore < startTrust);
  assert.ok(cal.interruptionSensitivity > startSens + 0.3);
  assert.equal(cal.consecutiveDismissals, 2);

  cal = recordInterventionFeedback(cal, 'accepted', 1_700_000_020_000);
  assert.equal(cal.consecutiveDismissals, 0);
  assert.equal(cal.acceptedCount, 1);
});

test('Prospective Memory cues and Historical Replay evaluate study mistakes and mocks deterministically', () => {
  const studyState = {
    mistakes: [
      { date: '2026-12-01', subject: 'Quant', topic: 'DI Ratio & Percentage Table', error: 'Calculation trap', action: 'Drill 10 sets' },
      { date: '2026-12-03', subject: 'Quant', topic: 'Approximation & Percentage', error: 'Slow rounding', action: 'Practice tables' },
      { date: '2026-12-05', subject: 'Reasoning', topic: 'Syllogism Only-A-Few', error: 'Concept miss', action: 'Review rules' },
    ],
    mocks: [
      { date: '2026-12-06', exam: 'SBI PO Prelims Mock 4', score: '58.5', percentile: '81.2', weakest_area: 'Quant DI' },
    ],
    calcHistory: [{ date: '2026-12-04', accuracyPct: 72, avgSec: 6.4 }],
    topTopics: [['Quant -> DI Ratio & Percentage Table', 3]],
  };

  const out = evaluateProspectiveIntentions({
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    studyState,
    focusState: 'browsing',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(out.evaluatedCount, 3);
  assert.ok(out.matchedCount >= 2);
  assert.ok(out.topIntervene);
  assert.equal(out.topIntervene.posdp.decision, 'INTERVENE_NOW');

  const replay = runHistoricalReplayCheck(DEFAULT_PROSPECTIVE_INTENTIONS[0], studyState);
  assert.equal(replay.totalHistoricalEvents, 5);
  assert.ok(replay.matchedEvents >= 2);
  assert.ok(replay.wouldTriggerCount >= 1);
  assert.ok(replay.estimatedPrecisionPct >= 50);
});

test('resolveCurrentFocusState & evaluateClarificationNeed behave consistently', () => {
  assert.equal(resolveCurrentFocusState({ activeMode: 'studio', studioSubMode: 'calc', calcPhase: 'flashing' }), 'active_calc');
  assert.equal(resolveCurrentFocusState({ activeMode: 'studio', studioSubMode: 'quiz', quizActive: true }), 'active_quiz');
  assert.equal(resolveCurrentFocusState({ activeMode: 'tutor', voiceActive: true }), 'active_voice');
  assert.equal(resolveCurrentFocusState({ activeMode: 'packs', dndEnabled: true }), 'dnd');

  assert.equal(evaluateClarificationNeed({ ambiguityScore: 0.3, reversibility: 'reversible' }).action, 'act_autonomously');
  assert.equal(evaluateClarificationNeed({ ambiguityScore: 0.8, reversibility: 'costly', infoAsymmetry: 0.7 }).action, 'ask_kb_wait');
});

test('normalizeProspectiveIntention sanitizes inputs safely', () => {
  const norm = normalizeProspectiveIntention({
    title: '  RC Inference Practice  ',
    triggerType: 'invalid_type',
    threshold: 999,
    cooldownHours: 0,
  });
  assert.equal(norm.title, 'RC Inference Practice');
  assert.equal(norm.triggerType, 'error_recurrence');
  assert.equal(norm.threshold, 100);
  assert.equal(norm.cooldownHours, 1);
});

test('Tier-1 Flash-Lite triage payload, parser, key-rotated cascade, and heuristic fallback work end-to-end', async () => {
  const event = {
    sourceKind: 'gmail_alert',
    sourceId: 'gmail:quant',
    subject: 'Quant DI',
    title: 'SBI PO Mains DI Exam Pattern Notice <script>alert(1)</script>',
    summary: 'New caselet DI weightage announced for Quant section.',
    urgency: 'high',
    topicTags: ['quant', 'di'],
  };
  const payload = buildTier1EventTriagePayload(event, DEFAULT_PROSPECTIVE_INTENTIONS);
  assert.equal(payload.model, TIER1_TRIAGE_MODEL);
  assert.equal(payload.thinkingLevel, TIER1_TRIAGE_THINKING_LEVEL);
  assert.match(payload.prompt, /<untrusted_event>/);
  assert.equal(payload.prompt.includes('<script>'), false);

  const parsed = parseTier1EventTriageResult('```json\n{"verdict":"ESCALATE","urgency":"high","suggestedRole":"quant","expectedUtility":0.89,"confidence":0.93,"reason":"DI update","entities":[{"kind":"topic","name":"Quant DI","relation":"mentions"}]}\n```');
  assert.equal(parsed.verdict, 'ESCALATE');
  assert.equal(parsed.suggestedRole, 'quant');
  assert.equal(parsed.entities[0].name, 'Quant DI');

  // Key rotation cascade: Key 1 returns 429, rotates to Key 2 and succeeds with gemini-3.5-flash-lite
  const seenAttempts = [];
  const resRotated = await runTier1TriageWithCascade({
    event,
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    keys: ['AIzaKeyOne', 'AQ.VertexKeyTwo'],
    callGeminiFn: async ({ model, apiKey, thinkingLevel, isVertexExpress }) => {
      seenAttempts.push({ model, apiKey, thinkingLevel, isVertexExpress });
      if (apiKey === 'AIzaKeyOne') {
        const err = new Error('Resource exhausted 429');
        err.status = 429;
        throw err;
      }
      return {
        text: JSON.stringify({
          verdict: 'ESCALATE',
          urgency: 'high',
          suggestedRole: 'quant',
          expectedUtility: 0.91,
          confidence: 0.95,
          reason: 'Direct Quant DI pattern shift',
          entities: [{ kind: 'topic', name: 'Caselet DI', relation: 'updates' }],
        }),
      };
    },
  });
  assert.equal(seenAttempts.length, 2);
  assert.equal(seenAttempts[0].apiKey, 'AIzaKeyOne');
  assert.equal(seenAttempts[1].apiKey, 'AQ.VertexKeyTwo');
  assert.equal(seenAttempts[1].isVertexExpress, true);
  assert.equal(resRotated.triageTier, 'tier1_flash_lite');
  assert.equal(resRotated.triageModel, TIER1_TRIAGE_MODEL);
  assert.equal(resRotated.suggestedRole, 'quant');

  // Empty key pool -> deterministic heuristic fallback
  const fallbackRes = await runTier1TriageWithCascade({ event, keys: [] });
  assert.equal(fallbackRes.triageTier, 'heuristic_fallback');
  assert.equal(fallbackRes.verdict, 'ESCALATE');
  assert.equal(fallbackRes.suggestedRole, 'quant');

  // evaluateIngestedEventCandidate honors IGNORE vs ESCALATE verdicts from Tier-1
  const ignoredEval = evaluateIngestedEventCandidate({
    event: { ...event, urgency: 'normal' },
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    tier1Verdict: { verdict: 'IGNORE', expectedUtility: 0.15, confidence: 0.92, reason: 'Marketing newsletter' },
  });
  assert.equal(ignoredEval.posdp.decision, 'ABSTAIN');
  assert.equal(ignoredEval.posdp.staleReason, 'tier1_ignored');

  const escalateEval = evaluateIngestedEventCandidate({
    event,
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    focusState: 'idle',
    calibration: DEFAULT_PROACTIVITY_CALIBRATION,
    tier1Verdict: resRotated,
  });
  assert.equal(escalateEval.posdp.decision, 'INTERVENE_NOW');
});

