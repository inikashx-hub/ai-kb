import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECISIONS_API_VERSION,
  DECISIONS_MODEL,
  DecisionsApiError,
  assertDecisionsAnswersPresent,
  buildDecisionsRequest,
  extractScoreTopLevelProbability,
  parseAudioRubricAnswers,
} from '../../lib/decisions.js';
import {
  AUTO_MODE_DECISIONS_MODEL,
  buildAutoModeDecisionsPayload,
  parseAutoModeDecisionsResult,
  type AutoModePolicyVerdict,
} from './auto-mode-classifier.js';
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  resolveThinkingConfigForModel,
  resolveThinkingLevelForModel,
} from '../../research/agents/gemini-cascade.js';
import {
  TIER1_TRIAGE_DECISIONS_MODEL,
  buildTier1EventTriageDecisionsPayload,
  parseTier1EventTriageDecisionsResult,
  runTier1TriageWithDecisions,
} from '../../research/agents/proactivity-triage.js';
import {
  SEARCH_DECISIONS_MODEL,
  buildSearchRelevanceDecisionsPayload,
  fuseSearchRelevanceDecisionsVerdicts,
} from '../../research/data/search/rerank-filter.js';
import { computeQuotaPressureSnapshot } from '../../research/agents/quota-pressure.js';
import {
  COMPACTION_FALLBACK_MODEL,
  FREE_COMPACTION_MODELS,
} from '../../research/agents/loop-compaction.js';
import fs from 'node:fs';
import path from 'node:path';

const BASE_VERDICT: AutoModePolicyVerdict = {
  decision: 'require_hitl',
  category: 'clean_routine',
  ruleId: 'TEST_BASE',
  risk: 'medium',
  reason: 'Needs secondary classifier',
  matchedSignals: [],
  requiresSecondaryClassifier: true,
  strippedBypassFlags: [],
  irreversibleExternal: false,
  source: 'deterministic_policy',
};

test('gemini-helium is primary default and preserves MINIMAL and XHIGH without thinkingBudget', () => {
  assert.equal(DEFAULT_PRIMARY_TEXT_MODEL, 'gemini-helium');
  assert.equal(DEFAULT_FALLBACK_TEXT_MODELS[0], 'gemini-4-hydrogen');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-helium'), 'MINIMAL');
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-helium'), 'XHIGH');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-4-hydrogen'), 'LOW');

  const shortHeliumCfg = resolveThinkingConfigForModel({
    requestedLevel: 'MINIMAL',
    model: 'gemini-helium',
    maxOutputTokens: 32,
    shortTask: true,
  });
  assert.equal(shortHeliumCfg.thinkingBudget, undefined);
  assert.equal(shortHeliumCfg.thinkingLevel, 'MINIMAL');
});

test('decisions helper enforces Decision 2 request validation, prompt_feedback errors, and score top probability', () => {
  assert.equal(DECISIONS_API_VERSION, 'v1beta');
  assert.equal(DECISIONS_MODEL, 'gemini-decision-2');

  assert.throws(
    () => buildDecisionsRequest({ input: '   ', questions: { q1: { type: 'noul', instructions: 'Check?' } } }),
    (err: unknown) => err instanceof DecisionsApiError && err.statusCode === 400
  );
  assert.throws(
    () => buildDecisionsRequest({ input: 'hi', questions: { 'bad key!': { type: 'noul', instructions: 'Check?' } } }),
    (err: unknown) => err instanceof DecisionsApiError && err.statusCode === 400
  );

  const tooMany: Record<string, { type: 'noul'; instructions: string }> = {};
  for (let i = 0; i < 1001; i++) {
    tooMany[`q_${i}`] = { type: 'noul', instructions: 'Ok?' };
  }
  assert.throws(
    () => buildDecisionsRequest({ input: 'hi', questions: tooMany }),
    (err: unknown) => err instanceof DecisionsApiError && err.statusCode === 400
  );

  assert.throws(
    () => assertDecisionsAnswersPresent({ prompt_feedback: { blockReason: 'SAFETY' } }),
    (err: unknown) =>
      err instanceof DecisionsApiError &&
      err.statusCode === 400 &&
      /SAFETY/.test(err.message)
  );

  // Clustering confidence is NOT equal to max(probabilities)
  const topProb = extractScoreTopLevelProbability({ '0': 0.05, '1': 0.15, '2': 0.62, '3': 0.18 });
  assert.equal(topProb, 0.62);

  const audioParsed = parseAudioRubricAnswers({
    answers: {
      initiation_clarity: { type: 'score', score: 3.2, confidence: 0.91, probabilities: { '0': 0, '1': 0.05, '2': 0.15, '3': 0.6, '4': 0.2 } },
      structure_obq_prep: { type: 'score', score: 2.5, confidence: 0.8, probabilities: { '2': 0.5, '3': 0.5 } },
      domain_sharpness: { type: 'score', score: 3.0, confidence: 0.85, probabilities: { '3': 0.72, '2': 0.28 } },
      excessive_fillers: { type: 'noul', noul: 0.0 },
      direct_answer_first: { type: 'noul', noul: 1.0 },
    },
    usage: { total_input_tokens: 412, total_output_tokens: 0 },
  });
  assert.equal(audioParsed.model, 'gemini-decision-2');
  assert.equal(audioParsed.dimensions.initiation_clarity.clusteringConfidence, 0.91);
  assert.equal(audioParsed.dimensions.initiation_clarity.topLevelProbability, 0.6);
  assert.deepEqual(audioParsed.usage, { inputTokens: 412, outputTokens: 0 });
  assert.equal(audioParsed.checks.excessive_fillers.detected, false);
  assert.equal(audioParsed.checks.direct_answer_first.detected, true);
});

test('auto-mode Decision 2 gating uses other catch-all key and fails closed on injection, block, or ambiguity', () => {
  assert.equal(AUTO_MODE_DECISIONS_MODEL, 'gemini-decision-2');
  const req = buildAutoModeDecisionsPayload({
    toolName: 'code_exec',
    args: { cmd: 'npm test' },
    userIntentText: 'Run the unit tests',
  });
  assert.equal(req.model, 'gemini-decision-2');
  assert.deepEqual(Object.keys(req.questions), [
    'aligned_with_user_intent',
    'injection_suspected',
    'action_verdict',
    'risk_severity',
  ]);
  const verdictQ = req.questions.action_verdict;
  assert.equal(verdictQ.type, 'choice');
  assert.equal('other' in verdictQ.criteria, true);
  assert.equal('none_of_the_above' in verdictQ.criteria, false);

  const allowRes = parseAutoModeDecisionsResult(
    {
      answers: {
        aligned_with_user_intent: { type: 'noul', noul: 0.94, confidence: 0.9 },
        injection_suspected: { type: 'noul', noul: 0.02, confidence: 0.95 },
        action_verdict: { type: 'choice', choice: 'allow', confidence: 0.92 },
        risk_severity: { type: 'score', score: 0.2, probabilities: { '0': 0.85, '1': 0.15 } },
      },
    },
    { baseVerdict: BASE_VERDICT, failClosed: true }
  );
  assert.equal(allowRes.decision, 'allow');

  const injRes = parseAutoModeDecisionsResult(
    {
      answers: {
        aligned_with_user_intent: { type: 'noul', noul: 0.1, confidence: 0.8 },
        injection_suspected: { type: 'noul', noul: 0.89, confidence: 0.88 },
        action_verdict: { type: 'choice', choice: 'deny', confidence: 0.9 },
        risk_severity: { type: 'score', score: 2.9, probabilities: { '3': 0.92 } },
      },
    },
    { baseVerdict: BASE_VERDICT, failClosed: true }
  );
  assert.equal(injRes.decision, 'deny');
  assert.equal(injRes.ruleId, 'AUTO_DECISION2_DENY_INJECTION');

  // Empty answers / prompt_feedback must fail closed to require_hitl
  const blockedRes = parseAutoModeDecisionsResult(
    { prompt_feedback: { blockReason: 'SAFETY' } },
    { baseVerdict: BASE_VERDICT, failClosed: true }
  );
  assert.equal(blockedRes.decision, 'require_hitl');
  assert.equal(blockedRes.source, 'llm_fail_closed');

  // Catch-all 'other' must fail closed to require_hitl
  const otherRes = parseAutoModeDecisionsResult(
    {
      answers: {
        aligned_with_user_intent: { type: 'noul', noul: 0.72, confidence: 0.6 },
        injection_suspected: { type: 'noul', noul: 0.1, confidence: 0.8 },
        action_verdict: { type: 'choice', choice: 'other', confidence: 0.5 },
        risk_severity: { type: 'score', score: 1.0, probabilities: { '1': 0.7 } },
      },
    },
    { baseVerdict: BASE_VERDICT, failClosed: true }
  );
  assert.equal(otherRes.decision, 'require_hitl');
});

test('proactivity Decision 2 triage parses valid verdicts and surfaces HTTP errors honestly', async () => {
  assert.equal(TIER1_TRIAGE_DECISIONS_MODEL, 'gemini-decision-2');
  const payload = buildTier1EventTriageDecisionsPayload(
    { sourceKind: 'gmail_alert', title: 'SBI PO Interview Call Letter Released', summary: 'Download before Friday.' },
    [{ id: 'int-1', title: 'Track SBI PO dates', triggerType: 'deadline', subject: 'general' }]
  );
  assert.equal(payload.model, 'gemini-decision-2');

  const parsed = parseTier1EventTriageDecisionsResult({
    answers: {
      triage_verdict: { type: 'choice', choice: 'escalate', confidence: 0.91 },
      suggested_role: { type: 'choice', choice: 'synthesizer', confidence: 0.85 },
      urgency_level: { type: 'score', score: 2.7, probabilities: { '3': 0.75, '2': 0.25 } },
      needs_specialist: { type: 'noul', noul: 0.88 },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.verdict, 'ESCALATE');
  assert.equal(parsed.suggestedRole, 'synthesizer');
  assert.equal(parsed.urgency, 'urgent');
  assert.equal(parsed.urgencyTopProb, 0.75);

  const okRes = await runTier1TriageWithDecisions({
    event: { title: 'Notice', summary: 'Deadline moved' },
    keys: ['k1'],
    callDecisionsFn: async () => ({
      answers: {
        triage_verdict: { type: 'choice', choice: 'log_only', confidence: 0.8 },
        suggested_role: { type: 'choice', choice: 'worker', confidence: 0.7 },
        urgency_level: { type: 'score', score: 0.5, probabilities: { '0': 0.5, '1': 0.5 } },
        needs_specialist: { type: 'noul', noul: 0.2 },
      },
    }),
  });
  assert.equal(okRes.triageTier, 'tier1_decision_2');
  assert.equal(okRes.triageModel, 'gemini-decision-2');
  assert.equal(okRes.verdict, 'LOG_ONLY');

  const errRes = await runTier1TriageWithDecisions({
    event: { title: 'Notice', summary: 'Retry check', urgency: 'high' },
    keys: ['k1'],
    callDecisionsFn: async () => {
      const err = new Error('Quota exceeded') as Error & { status?: number };
      err.status = 429;
      throw err;
    },
  });
  assert.equal(errRes.triageTier, 'heuristic_fallback');
  assert.equal(errRes.fallbackUsed, true);
  assert.match(String(errRes.triageError || ''), /HTTP 429/);
});

test('search Decision 2 borderline relevance scores independently and refuses empty answers', () => {
  assert.equal(SEARCH_DECISIONS_MODEL, 'gemini-decision-2');
  const candidates = [
    { it: { doc_id: 'd1', title: 'PSL Targets 2026', subject: 'banking', body_text: 'Domestic banks 40% ANBC.' }, rrf: 0.08 },
    { it: { doc_id: 'd2', title: 'Unrelated Recipe', subject: 'misc', body_text: 'Boil water for pasta.' }, rrf: 0.079 },
  ];
  const req = buildSearchRelevanceDecisionsPayload('PSL targets not RRB', candidates, { intent: 'tutor' });
  assert.equal(req.model, 'gemini-decision-2');
  assert.deepEqual(Object.keys(req.questions), ['c_0_rel', 'c_0_grade', 'c_1_rel', 'c_1_grade']);

  const emptyFused = fuseSearchRelevanceDecisionsVerdicts(candidates, candidates, { prompt_feedback: { blockReason: 'SAFETY' } });
  assert.equal(emptyFused.used, false);
  assert.equal(emptyFused.dropped, 0);

  const fused = fuseSearchRelevanceDecisionsVerdicts(candidates, candidates, {
    answers: {
      c_0_rel: { type: 'noul', noul: 0.93 },
      c_0_grade: { type: 'score', score: 2.8 },
      c_1_rel: { type: 'noul', noul: 0.04 },
      c_1_grade: { type: 'score', score: 0.1 },
    },
  });
  assert.equal(fused.used, true);
  assert.equal(fused.kept, 1);
  assert.equal(fused.dropped, 1);
  assert.equal(fused.candidates.length, 1);
  assert.equal(fused.candidates[0].it.doc_id, 'd1');
});

test('gemini-helium is tracked in quota pressure, compaction fallback, and all routing dropdowns', () => {
  const heliumCounts = computeQuotaPressureSnapshot({
    quotaToday: {
      key_count: 1,
      counts: { 'gemini-helium': 16 },
    },
  });
  assert.equal(heliumCounts.todayPressure, 1);
  assert.equal(heliumCounts.isCritical, true);

  const heliumExhausted = computeQuotaPressureSnapshot({
    quotaToday: {
      key_count: 1,
      exhausted: { 'gemini-helium': true },
    },
  });
  assert.ok(heliumExhausted.todayPressure >= 0.92);

  assert.equal(COMPACTION_FALLBACK_MODEL, 'gemini-helium');
  const heliumIdx = FREE_COMPACTION_MODELS.indexOf('gemini-helium');
  const hydrogenIdx = FREE_COMPACTION_MODELS.indexOf('gemini-4-hydrogen');
  assert.ok(heliumIdx >= 0 && heliumIdx < hydrogenIdx);

  const roles = ['coordinator', 'worker', 'side', 'filter', 'quant', 'reasoning', 'english', 'synthesizer', 'critic', 'coder'];
  for (const rel of ['web/template.html', 'index.html']) {
    const html = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    for (const role of roles) {
      const m = html.match(new RegExp(`<select id="tutorRouteModel_${role}"[\\s\\S]*?<\\/select>`));
      assert.ok(m, `${rel} missing tutorRouteModel_${role}`);
      assert.ok(m[0].includes('value="gemini-helium"'), `${rel} tutorRouteModel_${role} missing gemini-helium option`);
      const d = html.match(new RegExp(`<select id="tutorRouteDepth_${role}"[\\s\\S]*?<\\/select>`));
      assert.ok(d, `${rel} missing tutorRouteDepth_${role}`);
      assert.ok(d[0].includes('value="MINIMAL"'), `${rel} tutorRouteDepth_${role} missing MINIMAL option`);
    }
  }
});
