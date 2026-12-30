import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPilotBanditRouter,
  shermanMorrisonRankOneUpdate,
  solveLinearSystem,
  computeQuotaPressureSnapshot,
} from '../src/research/agents/pilot-bandit-router.ts';
import { createCscrRouter } from '../src/research/agents/router-r1-cscr.ts';
import { evaluateZeroLlmWakeGate } from '../src/research/agents/proactivity-triage.ts';
import {
  evaluateCueMatch,
  evaluateProactiveIntervention,
  normalizeAuditDecisionEntry,
  normalizeStudyTelemetrySnapshot,
} from '../src/research/agents/proactivity-signals.ts';
import {
  computeProactiveQueueStateHash,
  distillRecurringMistakeViewpoints,
  evaluateSocraticProductiveFriction,
} from '../src/research/agents/proactivity-friction-queues.ts';
import {
  buildLocalStudyStateSnapshot,
  computeAdaptiveNudgeDelayMs,
  summarizeTelemetryForAeroSketch,
} from '../src/research/agents/proactivity-evpi.ts';
import {
  computeOfflineBlockAttribution,
  decomposeStaticPromptBlocks,
  pruneStaticSystemPrompt,
  runProCutOfflineSuite,
} from '../src/research/agents/procut-pruning.ts';
import {
  buildPrintableDeliverableHtml,
  csvEscapeCell,
  extractStreamingDeliverablePreview,
  normalizeMakeAttachment,
} from '../src/research/studio/make-studio/prompts-diff.ts';
import {
  buildAdaptiveMemorySnapshot,
  buildJitRecallCallouts,
  computeConceptEmbedding,
  normalizeMemoryEvent,
} from '../src/research/mcp/mcp-study-memory.ts';

test('P18-B01: pilot-bandit-router loadState sanitizes NaN and Infinity arm fields', () => {
  const router = createPilotBanditRouter();
  router.loadState({
    arms: {
      'gemini-2.5-flash': {
        pulls: Number.POSITIVE_INFINITY,
        discountedPulls: Number.NaN,
        successes: Number.POSITIVE_INFINITY,
        ewmaLatencyMs: Number.POSITIVE_INFINITY,
        last429AtMs: Number.NaN,
        lastUsedAtMs: Number.POSITIVE_INFINITY,
      },
    },
  });
  const st = router.toJSON() as { arms: Record<string, Record<string, number>> };
  const arm = st.arms['gemini-2.5-flash'];
  assert.ok(arm);
  for (const field of ['pulls', 'discountedPulls', 'successes', 'ewmaLatencyMs', 'last429AtMs', 'lastUsedAtMs']) {
    assert.ok(Number.isFinite(arm[field]), `${field} must be finite, got ${arm[field]}`);
  }
});

test('P18-B02: pilot-bandit-router Sherman-Morrison, linear solver, and quota pressure stay finite', () => {
  const sm = shermanMorrisonRankOneUpdate([1, 0, 0, 1], [Number.NaN, 1], 1.0, 1.0);
  assert.ok(sm.every(Number.isFinite));
  const x = solveLinearSystem([Number.NaN, 0, 0, 1], [1, 2]);
  assert.ok(x.every(Number.isFinite));
  const q = computeQuotaPressureSnapshot({ quotaSummary: { requestsToday: Number.POSITIVE_INFINITY, dailyLimit: 100 } });
  assert.ok(Number.isFinite(q.pressure));
});

test('P18-B03: router-r1-cscr rejects Infinity/NaN in state hydration and routing', () => {
  const router = createCscrRouter({ config: { contrastiveTemp: Number.NaN } });
  router.loadState({
    roleDistribution: { planning: Number.POSITIVE_INFINITY },
    experiences: [{ model: 'gemini-2.5-flash', stepRole: 'planning', z: new Array(12).fill(0.1), reward: 0.8, ok: true, atMs: Number.POSITIVE_INFINITY }],
  });
  const st = router.toJSON() as { roleDistribution: Record<string, number>; experiences: Array<{ atMs: number }> };
  assert.equal(st.roleDistribution.planning, 0);
  assert.equal(st.experiences[0].atMs, 0);
  const res = router.routeStep({ taskQuery: 'Plan study week', quotaPressure: Number.POSITIVE_INFINITY }) as { selectedModel: string; candidates?: Array<{ score: number }> };
  assert.ok(res.selectedModel);
  for (const c of res.candidates || []) assert.ok(Number.isFinite(c.score));
});

test('P18-B04: proactivity-triage wake gate suppresses English & Hinglish negated notices', () => {
  const hinglish = evaluateZeroLlmWakeGate({
    event: { id: 'h1', title: 'Koi official exam update nahi', summary: 'Abhi admit card nahi aaya aur exam postponed nahi hua hai.', sourceKind: 'telegram', eventType: 'status_note', createdAtMs: 1767000000000 },
    kgAnchors: { entities: [{ label: 'Quant', salience: 0.8 }] },
    nowMs: 1767000001000,
  });
  const english = evaluateZeroLlmWakeGate({
    event: { id: 'e1', title: 'No exam update today', summary: 'No official admit card released; exam not cancelled.', sourceKind: 'rss', eventType: 'status_note', createdAtMs: 1767000000000 },
    kgAnchors: { entities: [{ label: 'Polity', salience: 0.8 }] },
    nowMs: 1767000001000,
  });
  assert.equal(hinglish.triggerCleared, false);
  assert.equal(english.triggerCleared, false);
});

test('P18-B05: proactivity-triage wake gate strips HTML comments before keyword matching', () => {
  const res = evaluateZeroLlmWakeGate({
    event: { id: 'c1', title: 'Weekly gardening tips', summary: 'Water succulents once a week. <!-- urgent admit card exam deadline cancelled -->', sourceKind: 'webhook', eventType: 'newsletter', createdAtMs: 1767000000000 },
    kgAnchors: { entities: [{ label: 'Banking Awareness', salience: 0.8 }] },
    nowMs: 1767000001000,
  });
  assert.equal(res.triggerCleared, false);
});

test('P18-B06: proactivity-triage wake gate blocks KG entities with NaN salience', () => {
  const res = evaluateZeroLlmWakeGate({
    event: { id: 'n1', title: 'Random cricket match update', summary: 'Player scored fifty runs.', sourceKind: 'rss', eventType: 'sports', createdAtMs: 1767000000000 },
    kgAnchors: { entities: [{ label: 'cricket', salience: Number.NaN }] },
    nowMs: 1767000001000,
  });
  assert.equal(res.contextAnchorCleared, false);
});

test('P18-B07: proactivity-signals keeps audit entries and intervention math finite', () => {
  const entry = normalizeAuditDecisionEntry({ netValue: Number.NaN, expectedUtility: Number.POSITIVE_INFINITY, interruptionCost: Number.NaN, optionValueOfWaiting: Number.NaN });
  assert.ok(Number.isFinite(entry.netValue));
  assert.ok(Number.isFinite(entry.expectedUtility));
  const ev = evaluateProactiveIntervention({
    candidate: { id: 'c1', type: 'study_nudge', expectedUtility: Number.NaN, confidence: Number.NaN, cooldownHours: Number.POSITIVE_INFINITY },
    studyState: { focusState: 'idle', nowMs: 1767000000000 },
  });
  assert.ok(Number.isFinite(ev.expectedUtility));
  assert.ok(Number.isFinite(ev.netValue));
  assert.ok(Number.isFinite(ev.interruptionCost));
});

test('P18-B08: proactivity-signals rejects future-dated cues and sanitizes telemetry NaN/Infinity', () => {
  const nowMs = 1767000000000;
  const cue = evaluateCueMatch(
    { id: 'i1', triggerType: 'gmail_alert', subject: 'exam', cooldownHours: 24, enabled: true },
    { ingestedEvents: [{ id: 'f1', sourceKind: 'gmail_alert', title: 'exam alert', ingestedAtMs: nowMs + 86_400_000 }] },
    nowMs
  );
  assert.equal(cue.matched, false);
  const snap = normalizeStudyTelemetrySnapshot({
    mocks: [{ accuracyPct: Number.NaN }],
    topTopics: [{ topic: 'Pct', count: Number.POSITIVE_INFINITY }],
    calcHistory: [{ topic: 'Ratio', accuracyPct: Number.NaN }],
  }, nowMs);
  assert.ok(Number.isFinite(snap.mocks[0].accuracyPct));
  assert.ok(Number.isFinite(snap.topTopics[0].count));
  assert.ok(Number.isFinite(snap.calcHistory[0].accuracyPct));
});

test('P18-B09: proactivity-friction-queues handles Hinglish negation, separates cross-subject clusters, and hashes NaN mocks', () => {
  const fric = evaluateSocraticProductiveFriction({
    queryText: 'sirf hint do, direct answer nahi chahiye',
    studyState: { mistakes: [{ topic: 'Percentage', subject: 'Quant', note: 'base shift error' }, { topic: 'Percentage', subject: 'Quant', note: 'base shift error' }] },
    priorTurnsCount: 1,
  });
  assert.notEqual(fric.reason, 'user_requested_direct_answer');
  const vps = distillRecurringMistakeViewpoints({
    mistakes: [
      { subject: 'Quant', topic: 'Ratio', note: 'A:B vs B:A' },
      { subject: 'Quant', topic: 'Ratio', note: 'A:B vs B:A again' },
      { subject: 'Accounting', topic: 'Ratio', note: 'current vs quick ratio' },
      { subject: 'Accounting', topic: 'Ratio', note: 'current vs quick ratio again' },
    ],
  });
  assert.ok(vps.length >= 2);
  const hNan = computeProactiveQueueStateHash({ studyState: { mocks: [{ id: 'm1', accuracyPct: Number.NaN }] } });
  const hZero = computeProactiveQueueStateHash({ studyState: { mocks: [{ id: 'm1', accuracyPct: 0 }] } });
  assert.notEqual(hNan, hZero);
});

test('P18-B10: proactivity-evpi guards non-finite mock accuracy, nudge delays, and dueCards', () => {
  const s = summarizeTelemetryForAeroSketch({ telemetry: { mocks: [{ accuracyPct: Number.NaN }, { accuracyPct: 80 }] } });
  assert.ok(Number.isFinite(s.mistakeRate));
  const d = computeAdaptiveNudgeDelayMs({}, { minMs: 1000, baseMs: Number.POSITIVE_INFINITY, maxMs: Number.POSITIVE_INFINITY });
  assert.ok(Number.isFinite(d));
  const snap = buildLocalStudyStateSnapshot({ dueCards: Number.POSITIVE_INFINITY });
  assert.equal(snap.dueCards, 0);
});

test('P18-B11: procut-pruning protects unclosed <standing-rules> block', () => {
  const unclosed = '<standing-rules>\nAlways preserve exact numeric dates and units.\nVerify tool outputs.\n\nOptional verbose filler.';
  const blocks = decomposeStaticPromptBlocks(unclosed);
  const rule = blocks.find(b => b.text.includes('exact numeric dates'));
  assert.equal(rule?.hardProtected, true);
  const pruned = pruneStaticSystemPrompt({ promptText: unclosed, targetReductionRatio: 0.7 });
  assert.ok(pruned.prunedPrompt.includes('exact numeric dates'));
});

test('P18-B12: procut-pruning fails closed when ablation evaluator returns NaN', () => {
  const blocks = decomposeStaticPromptBlocks('Rule A: keep dates.\nStyle B: optional tone.');
  assert.throws(() => computeOfflineBlockAttribution({
    blocks,
    evalCases: [{ id: 'c1' }],
    evaluateAblationFn: () => Number.NaN,
  }), /non-finite/i);
});

test('P18-B13: procut-pruning preserves safety invariants in domainPacks and connectors', () => {
  const suite = runProCutOfflineSuite({
    staticPrompts: [{ targetId: 'p1', promptText: '<standing-rules>\nNever leak secrets.\n</standing-rules>\nFiller.' }],
    domainPacks: [{ id: 'd1', name: 'Test', persona: { workerPrompt: 'Verbose '.repeat(40) + 'Never skip approval before writes.' } }],
    connectors: [{ id: 'c1', name: 'Conn', tagline: 'Verbose '.repeat(40) + 'Always confirm external writes before sending.', tools: [] }],
    targetReductionRatio: 0.75,
  });
  assert.ok(JSON.stringify(suite.artifacts.domainPacks).includes('Never skip approval'));
  assert.ok(JSON.stringify(suite.artifacts.connectors).includes('Always confirm external writes'));
  assert.equal(suite.summary.safetyInvariantsPreserved, true);
});

test('P18-B14: prompts-diff csvEscapeCell blocks leading-whitespace formula injection', () => {
  const escaped = csvEscapeCell('  =HYPERLINK("http://evil","click")');
  assert.ok(escaped.startsWith('"\'') || escaped.startsWith("'"));
});

test('P18-B15: prompts-diff buildPrintableDeliverableHtml strips svg, javascript:, meta refresh, base, and form', () => {
  const html = buildPrintableDeliverableHtml(
    { title: 'Test', format: 'html' },
    '<svg onload=alert(1)></svg><a href="javascript:alert(2)">x</a><meta http-equiv="refresh" content="0;url=https://evil"><base href="https://evil"><form action="https://evil"><input></form>'
  );
  assert.ok(!/<svg\b/i.test(html));
  assert.ok(!/javascript:/i.test(html));
  assert.ok(!/http-equiv\s*=\s*["']?refresh/i.test(html));
  assert.ok(!/<base\b/i.test(html));
  assert.ok(!/<form\b/i.test(html));
});

test('P18-B16: prompts-diff bounds maxChars=Infinity and parses quoted ">" in <kb-artifact>', () => {
  const att = normalizeMakeAttachment('notes.md', 'a'.repeat(50_000), Number.POSITIVE_INFINITY);
  assert.ok(att.text.length <= 20_000);
  const preview = extractStreamingDeliverablePreview('<kb-artifact title="A > B"># Hello\nWorld</kb-artifact>');
  assert.equal(preview?.title, 'A > B');
});

test('P18-B17: mcp-study-memory computeConceptEmbedding handles NaN dims without throwing', () => {
  const vec = computeConceptEmbedding('Percentage markup', Number.NaN);
  assert.ok(vec.length >= 16);
  assert.ok(vec.every(Number.isFinite));
});

test('P18-B18: mcp-study-memory guards NaN hintTier, responseTimeMs, and maxCallouts', () => {
  const ev = normalizeMemoryEvent({
    artifactId: 'a1',
    conceptId: 'c1',
    conceptLabel: 'Markup',
    correct: false,
    hintTier: Number.NaN,
    responseTimeMs: Number.POSITIVE_INFINITY,
    ts: 'invalid',
  });
  assert.equal(ev.hintTier, 0);
  assert.equal(ev.responseTimeMs, 0);
  const catalog = [
    { id: 'c1', label: 'Markup', summary: 'Markup percentage', artifactId: 'a1', topic: 'Pct' },
    { id: 'c2', label: 'Discount', summary: 'Discount percentage', artifactId: 'a1', topic: 'Pct' },
  ];
  const snap = buildAdaptiveMemorySnapshot({
    events: [ev, normalizeMemoryEvent({ artifactId: 'a1', conceptId: 'c2', conceptLabel: 'Discount', correct: false, hintTier: 1, ts: '2026-06-01T10:00:00Z' })],
    concepts: catalog,
    nowMs: Date.parse('2026-06-02T10:00:00Z'),
  });
  const callouts = buildJitRecallCallouts({ targetConcepts: catalog, events: [ev], snapshot: snap, maxCallouts: Number.NaN });
  assert.ok(callouts.length <= 1);
});
