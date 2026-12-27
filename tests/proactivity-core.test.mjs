import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  TIER1_TRIAGE_MODEL,
  TIER1_TRIAGE_THINKING_LEVEL,
  ZERO_LLM_WAKE_GATE_TIER,
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildTier1EventTriagePayload,
  buildZeroLlmGateVerdict,
  computeProactiveQueueStateHash,
  createDecisionHash,
  distillRecurringMistakeViewpoints,
  encodeEventSignalAtom,
  evaluateClarificationNeed,
  evaluateIngestedEventCandidate,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  evaluateSocraticProductiveFriction,
  evaluateZeroLlmWakeGate,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  parseTier1EventTriageResult,
  pruneStaleProactiveQueueItems,
  recordInterventionFeedback,
  resolveCurrentFocusState,
  runHistoricalReplayCheck,
  runTier1TriageWithCascade,
} from '../web/lib/proactivity-core.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTutorSystemPromptCore } from '../web/lib/agent-runtime-core.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';
import { createChatLoopService } from '../dist/server/services/chat-loop.js';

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

test('Zero-LLM Wake Gating encodes (actor, verb, object, timestamp) atoms and gates noise/unanchored deltas without LLM calls', () => {
  const nowMs = 1_765_100_000_000;

  // 1. Signal atom encoding extracts clean actor, verb, object, timestamp & noise flag
  const noiseAtom = encodeEventSignalAtom(
    {
      sourceKind: 'gmail_alert',
      sourceId: 'gmail:misc',
      subject: 'General',
      title: 'Weekly Newsletter: Top 5 Productivity Podcasts',
      summary: 'Click unsubscribe to manage marketing preferences.',
      urgency: 'normal',
      payloadMeta: { from: 'Digest Team <newsletter@promo.example.com>' },
      ingestedAtMs: nowMs,
    },
    { nowMs }
  );
  assert.equal(noiseAtom.actor, 'newsletter@promo.example.com');
  assert.equal(noiseAtom.verb, 'notified');
  assert.equal(noiseAtom.timestamp, nowMs);
  assert.equal(noiseAtom.isNoiseLike, true);

  const calCancelAtom = encodeEventSignalAtom(
    {
      sourceKind: 'calendar_change',
      sourceId: 'calendar:maths',
      subject: 'Quant',
      title: 'Calendar Event Cancelled: Quant Live Mock',
      summary: 'Removed or cancelled on primary calendar.',
      urgency: 'urgent',
      payloadMeta: { status: 'cancelled' },
      ingestedAtMs: nowMs,
    },
    { nowMs }
  );
  assert.equal(calCancelAtom.verb, 'cancelled');
  assert.equal(calCancelAtom.object, 'Quant Live Mock');
  assert.equal(calCancelAtom.isNoiseLike, false);

  // 2. Unchanged diffStatus -> SKIP_LLM without waking LLM
  const unchangedGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'webhook_event',
      sourceId: 'wh-1',
      subject: 'Quant',
      title: 'Quant Daily Poll',
      urgency: 'high',
    },
    diffStatus: 'unchanged',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    nowMs,
  });
  assert.equal(unchangedGate.wakeLlm, false);
  assert.equal(unchangedGate.gateDecision, 'SKIP_LLM');
  assert.equal(unchangedGate.gateReason, 'unchanged_source_delta');

  // 3. Promotional / newsletter noise -> SKIP_LLM & ABSTAIN (no outbox clutter)
  const noiseEvent = {
    sourceKind: 'gmail_alert',
    sourceId: 'gmail:misc',
    subject: 'General',
    title: 'Weekly Newsletter: Discount Sale Ends Soon',
    summary: 'Unsubscribe anytime from promotional digest emails.',
    urgency: 'normal',
    payloadMeta: { from: 'noreply@shop.example.com' },
  };
  const noiseGate = evaluateZeroLlmWakeGate({
    event: noiseEvent,
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    nowMs,
  });
  assert.equal(noiseGate.wakeLlm, false);
  assert.equal(noiseGate.gateReason, 'low_signal_noise');
  const noiseVerdict = buildZeroLlmGateVerdict(noiseGate, noiseEvent);
  assert.equal(noiseVerdict.triageTier, ZERO_LLM_WAKE_GATE_TIER);
  const noiseEval = evaluateIngestedEventCandidate({
    event: noiseEvent,
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    tier1Verdict: noiseVerdict,
    nowMs,
  });
  assert.equal(noiseEval.posdp.decision, 'ABSTAIN');
  assert.equal(noiseEval.posdp.staleReason, 'low_signal_noise');
  assert.equal(noiseEval.candidate.deliverableToOutbox, false);

  // 4. High-urgency event WITHOUT any context anchor (no intention, KG, telemetry, or routine) -> SKIP_LLM
  const unanchoredHighGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'webhook_event',
      sourceId: 'wh-vendor',
      subject: 'Billing',
      title: 'Cloud Storage Quota Tier Published',
      summary: 'New enterprise billing tier announced.',
      urgency: 'high',
    },
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    kgAnchors: { entities: [] },
    telemetry: { mistakes: [], topTopics: [] },
    nowMs,
  });
  assert.equal(unanchoredHighGate.wakeLlm, false);
  assert.equal(unanchoredHighGate.triggerCleared, true);
  assert.equal(unanchoredHighGate.contextAnchorCleared, false);
  assert.equal(unanchoredHighGate.gateReason, 'no_context_anchor');

  // 5. Same triggered event WITH a Knowledge Graph entity anchor -> WAKE_LLM
  const kgAnchoredGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'webhook_event',
      sourceId: 'wh-study',
      subject: 'Economics',
      title: 'RBI Monetary Policy Repo Rate Cut Announced',
      summary: 'Central bank updated repo stance.',
      urgency: 'high',
    },
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    kgAnchors: {
      entities: [{ key: 'topic:monetary_policy', label: 'Monetary Policy', salience: 0.88 }],
    },
    nowMs,
  });
  assert.equal(kgAnchoredGate.wakeLlm, true);
  assert.equal(kgAnchoredGate.gateDecision, 'WAKE_LLM');
  assert.equal(kgAnchoredGate.gateReason, 'trigger_and_anchor_cleared');
  assert.ok(kgAnchoredGate.matchedAnchors.includes('kg:topic:monetary_policy'));

  // 6. Anchored low/normal event below trigger threshold -> SKIP_LLM, LOG_ONLY, no outbox spam, keeps KG projection
  const belowTriggerGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'gmail_alert',
      sourceId: 'gmail:quant',
      subject: 'Quant',
      title: 'Study group notes shared',
      summary: 'Shared notes on Quant percentages.',
      urgency: 'low',
      expectedUtility: 0.4,
    },
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    kgAnchors: { entities: [{ key: 'topic:quant', label: 'Quant', salience: 0.8 }] },
    nowMs,
  });
  assert.equal(belowTriggerGate.wakeLlm, false);
  assert.equal(belowTriggerGate.verdict, 'LOG_ONLY');
  assert.equal(belowTriggerGate.gateReason, 'anchored_below_trigger_threshold');
  assert.equal(belowTriggerGate.skipKgProjection, false);
  const belowEval = evaluateIngestedEventCandidate({
    event: { sourceKind: 'gmail_alert', sourceId: 'gmail:quant', subject: 'Quant', title: 'Study group notes shared', urgency: 'low' },
    tier1Verdict: buildZeroLlmGateVerdict(belowTriggerGate, { urgency: 'low', subject: 'Quant' }),
    nowMs,
  });
  assert.equal(belowEval.posdp.decision, 'ABSTAIN');

  // 7. DND active on triggered + anchored non-urgent event -> SKIP_LLM, silent Outbox routing
  const dndGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'webhook_event',
      sourceId: 'wh-quant',
      subject: 'Quant',
      title: 'Quant DI Accuracy Dropped in Practice',
      urgency: 'high',
    },
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    calibration: { dndEnabled: true },
    nowMs,
  });
  assert.equal(dndGate.wakeLlm, false);
  assert.equal(dndGate.verdict, 'LOG_ONLY');
  assert.equal(dndGate.deliverableToOutbox, true);
  assert.equal(dndGate.gateReason, 'dnd_wake_suppressed');

  // 8. Cooldown burst suppression skips repeated non-urgent events from same source burst
  const burstGate = evaluateZeroLlmWakeGate({
    event: {
      sourceKind: 'webhook_event',
      sourceId: 'wh-quant',
      subject: 'Quant',
      title: 'Another Quant DI Practice Update',
      urgency: 'high',
    },
    diffStatus: 'new',
    intentions: DEFAULT_PROSPECTIVE_INTENTIONS,
    recentDecisions: [
      {
        candidateId: 'ing:webhook_event:wh-quant',
        title: 'Quant DI Update #1',
        decision: 'INTERVENE_NOW',
        createdAtMs: nowMs - 5 * 60_000,
      },
      {
        candidateId: 'ing:webhook_event:wh-quant',
        title: 'Quant DI Update #2',
        decision: 'QUEUE_OUTBOX_SILENT',
        createdAtMs: nowMs - 2 * 60_000,
      },
    ],
    nowMs,
  });
  assert.equal(burstGate.wakeLlm, false);
  assert.equal(burstGate.gateReason, 'cooldown_burst_suppressed');
});

test('EVPI ambiguity gating (Step 2) asks 1-tap clarification for underspecified queries and bypasses specific or resolved turns', () => {
  // 1. evaluateClarificationNeed EVPI monotonic behavior
  const lowEvpi = evaluateClarificationNeed({ ambiguityScore: 0.25, reversibility: 'reversible', infoAsymmetry: 0.4 });
  assert.equal(lowEvpi.action, 'act_autonomously');
  assert.ok(lowEvpi.evpi < 0.35);

  const multiStepEvpi = evaluateClarificationNeed({ ambiguityScore: 0.72, reversibility: 'multi_step', infoAsymmetry: 0.74, expectedSteps: 4 });
  assert.equal(multiStepEvpi.action, 'ask_kb_wait');
  assert.ok(multiStepEvpi.evpi >= 0.45 && multiStepEvpi.evpi >= multiStepEvpi.threshold);

  const costlyEvpi = evaluateClarificationNeed({ ambiguityScore: 0.65, reversibility: 'costly', infoAsymmetry: 0.7 });
  assert.equal(costlyEvpi.action, 'ask_kb_wait');

  // 2. Underspecified study query -> evpi_study_scope with 3 options
  const studyGate = assessQueryClarificationEvpi({
    queryText: 'help with ratio',
    domainPack: { id: 'sbi-po-2027' },
    toolsEnabled: true,
    threadRole: 'coordinator',
  });
  assert.equal(studyGate.shouldAsk, true);
  assert.equal(studyGate.action, 'ask_kb_wait');
  assert.equal(studyGate.preferenceKind, 'evpi_study_scope');
  assert.equal(studyGate.choiceOptions.length, 3);

  // 3. Underspecified coding query -> evpi_coding_scope
  const codingGate = assessQueryClarificationEvpi({
    queryText: 'fix auth bug',
    toolsEnabled: true,
    codingSessionActive: true,
  });
  assert.equal(codingGate.shouldAsk, true);
  assert.equal(codingGate.preferenceKind, 'evpi_coding_scope');
  assert.equal(codingGate.choiceOptions.length, 3);

  // 4. Underspecified workspace query -> evpi_workspace_scope
  const wsGate = assessQueryClarificationEvpi({
    queryText: 'schedule mock revision',
    toolsEnabled: true,
  });
  assert.equal(wsGate.shouldAsk, true);
  assert.equal(wsGate.preferenceKind, 'evpi_workspace_scope');
  assert.ok(wsGate.choiceOptions.length >= 2);

  // 5. Underspecified comparison/review query -> evpi_review_format
  const reviewGate = assessQueryClarificationEvpi({
    queryText: 'review my weak topics',
    toolsEnabled: true,
  });
  assert.equal(reviewGate.shouldAsk, true);
  assert.equal(reviewGate.preferenceKind, 'evpi_review_format');
  assert.equal(reviewGate.choiceOptions.length, 3);

  // 6. Multi-branch RAG / KG context lifts ambiguity for un-scoped medium queries
  const kgWithout = assessQueryClarificationEvpi({
    queryText: 'ratio traps overview pls',
    toolsEnabled: true,
    knowledgeGraphContext: '',
  });
  const kgWith = assessQueryClarificationEvpi({
    queryText: 'ratio traps overview pls',
    toolsEnabled: true,
    knowledgeGraphContext: '[S1] Prelims Ratio Speed Sheet\n[S2] Mains Caselet DI Ratio Traps\n[S3] Mistake Radar',
  });
  assert.ok(kgWith.evpi >= kgWithout.evpi);
  assert.equal(kgWith.shouldAsk, true);

  // 7. Specific query bypasses cleanly (act_autonomously)
  const specificGate = assessQueryClarificationEvpi({
    queryText: 'Explain SBI PO Mains DI ratio traps with 2 solved examples and a formula table',
    toolsEnabled: true,
  });
  assert.equal(specificGate.shouldAsk, false);
  assert.equal(specificGate.action, 'act_autonomously');

  const fileSpecificGate = assessQueryClarificationEvpi({
    queryText: 'inspect src/server/services/chat-loop.ts lines 100-150',
    toolsEnabled: true,
  });
  assert.equal(fileSpecificGate.shouldAsk, false);

  // 8. Bypass flags: slash commands, resolved, sleep-serve, autonomous, side-thread, tools off, follow-up reply, ack
  for (const bypassArgs of [
    { queryText: '/btw check later', toolsEnabled: true },
    { queryText: '/diff', toolsEnabled: true },
    { queryText: 'help with ratio', toolsEnabled: true, clarificationResolved: true },
    { queryText: 'help with ratio', toolsEnabled: true, hasSleepDirectServe: true },
    { queryText: 'help with ratio', toolsEnabled: true, isAutonomous: true },
    { queryText: 'help with ratio', toolsEnabled: true, threadRole: 'side' },
    { queryText: 'help with ratio', toolsEnabled: false },
    { queryText: 'help with ratio', toolsEnabled: true, priorTurnsCount: 2, lastAssistantAskedQuestion: true },
    { queryText: 'ok thanks', toolsEnabled: true },
  ]) {
    const out = assessQueryClarificationEvpi(bypassArgs);
    assert.equal(out.shouldAsk, false, `Expected bypass for ${JSON.stringify(bypassArgs)}`);
  }

  // 9. applyEvpiChoiceToTurnParams cleanly augments prompt & preferArtifact
  const drillOpt = studyGate.choiceOptions.find((o) => o.id === 'evpi_study_drills');
  const applied = applyEvpiChoiceToTurnParams({
    choiceId: drillOpt.id,
    pendingAction: { choiceOptions: studyGate.choiceOptions },
    promptText: 'help with ratio',
    topicScope: '',
    preferArtifact: false,
  });
  assert.equal(applied.applied, true);
  assert.equal(applied.preferArtifact, true);
  assert.equal(applied.depth, 'drill');
  assert.match(applied.augmentedPrompt, /^help with ratio/);
  assert.match(applied.augmentedPrompt, /3 Timed Practice Drills/);
});

test('Step 6 integration: coding session failure tracking and parseChatRequestParams inject Socratic Productive Friction cleanly without loops', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step6-'));
  try {
    const codingMgr = createCodingSessionManager({ dataDir: tmpDataDir });
    const started = await codingMgr.startSession({ workspaceId: 'ws_step6', title: 'Auth Bugfix' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    // Introduce broken JS file and run diagnostics twice -> records recurring failures in session
    await codingMgr.writeFile({ workspaceId: 'ws_step6', sessionId: sid, path: 'broken.mjs', content: 'export const x = (;\n' });
    const d1 = await codingMgr.runDiagnostics({ workspaceId: 'ws_step6', sessionId: sid, relPath: 'broken.mjs' });
    const d2 = await codingMgr.runDiagnostics({ workspaceId: 'ws_step6', sessionId: sid, relPath: 'broken.mjs' });
    assert.ok(d1.errorCount > 0 && d2.errorCount > 0);
    const sumBad = codingMgr.getSessionSummary('ws_step6', sid);
    assert.equal(sumBad.session.recentFailures.length, 2);

    const chatLoop = createChatLoopService({
      getLocalEdge: () => null,
      getMcpRegistryForWorkspace: () => ({ listEnabledForRole: () => [] }),
      getMcpRegistryForWorkspaceAsync: async () => ({ listEnabledForRole: () => [] }),
      getCodingManager: () => codingMgr,
      getCompanionManager: () => null,
      getSleepComputeForWorkspace: () => null,
      getSpeculativeCacheForWorkspace: () => null,
      getPlanCacheForWorkspace: () => null,
      getPilotRouterForWorkspace: () => null,
      getCscrRouterForWorkspace: () => null,
      getThunkPoolForWorkspace: () => null,
      getCooldownTrackerForWorkspace: () => null,
      getOrderedKeyEntries: () => [],
      getServerAiClient: async () => null,
      ensureCredentialBrokerStarted: async () => null,
      getCredentialBroker: () => null,
      embedClausesServer: async () => [],
      filterCandidatesServer: async () => ({}),
      resolveActiveDomainPack: () => ({ id: 'software-engineering', name: 'Engineering' }),
      buildTutorSystemPrompt: (opts) => buildTutorSystemPromptCore(opts),
      readQuotaTodaySnapshot: () => ({}),
      resolveExpressRuntimeAdapter: () => null,
      dispatchBrowserClientToolOverWs: async () => ({}),
      cacheBrowserPreview: () => {},
      toolApproval: {
        sanitizeExpressInboundToolText: async ({ text }) => ({ sanitizedText: text }),
        resolveExpressCapabilityArtifactText: async () => '',
        quarantineAndExtractExpressToolOutput: async ({ rawText }) => ({ safeText: rawText }),
        enrichApprovalWithStructuralPolicy: async (a) => a,
        checkToolRequiresApproval: async () => ({ requiresApproval: false }),
      },
    });

    // Coding turn with recurring failure in broken.mjs -> injects Socratic prompt
    const codingTurn = chatLoop.parseChatRequestParams({
      workspaceId: 'ws_step6',
      codingSessionId: sid,
      messages: [{ role: 'user', text: 'Please fix the syntax error in broken.mjs' }],
    });
    assert.equal(codingTurn.socraticFriction.shouldInject, true);
    assert.match(codingTurn.systemInstruction, /Socratic Productive Friction/);
    assert.match(codingTurn.systemInstruction, /Before jumping to the patch/);

    // Next turn after assistant already asked the Socratic question -> anti-loop abstains cleanly
    const codingTurn2 = chatLoop.parseChatRequestParams({
      workspaceId: 'ws_step6',
      codingSessionId: sid,
      messages: [
        { role: 'user', text: 'Please fix the syntax error in broken.mjs' },
        { role: 'model', text: codingTurn.socraticFriction.hypothesisCheckQuestion },
        { role: 'user', text: 'Missing expression inside parentheses on line 1' },
      ],
    });
    assert.equal(codingTurn2.socraticFriction.shouldInject, false);
    assert.equal(codingTurn2.socraticFriction.reason, 'already_asked_hypothesis_check');

    // Fixing broken.mjs clears diagnostic failures cleanly
    await codingMgr.writeFile({ workspaceId: 'ws_step6', sessionId: sid, path: 'broken.mjs', content: 'export const x = 42;\n' });
    const dClean = await codingMgr.runDiagnostics({ workspaceId: 'ws_step6', sessionId: sid, relPath: 'broken.mjs' });
    assert.equal(dClean.errorCount, 0);
    assert.equal(codingMgr.getSessionSummary('ws_step6', sid).session.recentFailures.length, 0);

    // Study/Tutor telemetry with 2 Ratio mistakes -> injects study Socratic friction
    const studyTurn = chatLoop.parseChatRequestParams({
      workspaceId: 'ws_step6',
      studyState: {
        mistakes: [
          { subject: 'Quant', topic: 'Ratio', tag: 'quiz_miss', note: 'Missed ratio multiplier shift' },
          { subject: 'Quant', topic: 'Ratio', tag: 'quiz_miss', note: 'Confused replacement base' },
        ],
      },
      messages: [{ role: 'user', text: 'Walk me through a Ratio replacement problem' }],
    });
    assert.equal(studyTurn.socraticFriction.shouldInject, true);
    assert.equal(studyTurn.socraticFriction.mode, 'study');
    assert.match(studyTurn.systemInstruction, /Before the full steps, which constraint tripped your last 2 Ratio attempts/);
  } finally {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('Step 7 Replannable Queues auto-prune outbox items, followups, and active nudges after practice or stateHash change', () => {
  const nowMs = 1_760_000_000_000;
  const beforeHash = computeProactiveQueueStateHash({
    studyState: {
      mistakes: [{ subject: 'Quant', topic: 'DI Ratio', tag: 'quiz_miss' }],
      dueCards: 6,
    },
    recentPracticedTopics: {},
  });
  const afterHash = computeProactiveQueueStateHash({
    studyState: {
      mistakes: [],
      dueCards: 0,
    },
    recentPracticedTopics: { 'di ratio': nowMs - 600_000 },
  });

  const out = pruneStaleProactiveQueueItems({
    outboxItems: [
      { id: 'ob1', kind: 'followup', title: 'Proactive Cue: DI Ratio Drill', stateHash: beforeHash },
      { id: 'ob2', kind: 'study', title: 'Reading Comprehension Summary', stateHash: afterHash },
    ],
    followups: [
      { id: 'fu1', reason: 'Revisit DI Ratio mistakes', status: 'pending', createdAt: new Date(nowMs - 3_600_000).toISOString() },
      { id: 'fu2', reason: 'Puzzle Seating Drill', status: 'pending', createdAt: new Date(nowMs - 3_600_000).toISOString() },
    ],
    activeNudge: {
      intention: { id: 'int-quant-di-recurrence', subject: 'Quant', title: 'Recurring Quant & DI Mistakes' },
      candidate: { id: 'int-quant-di-recurrence', topicKey: 'Quant' },
      stateHash: beforeHash,
    },
    recentPracticedTopics: { 'di ratio': nowMs - 600_000 },
    currentStateHash: afterHash,
    studyState: { dueCards: 0 },
    nowMs,
  });

  assert.deepEqual(out.activeOutboxItems.map((x) => x.id), ['ob2']);
  assert.deepEqual(out.staleOutboxItems.map((x) => x.id), ['ob1']);
  assert.deepEqual(out.activeFollowups.map((x) => x.id), ['fu2']);
  assert.deepEqual(out.staleFollowups.map((x) => x.id), ['fu1']);
  assert.equal(out.nudgeIsStale, true);
  assert.equal(out.nudgeStaleReason, 'state_hash_changed');
  assert.equal(out.activeNudge, null);
});



