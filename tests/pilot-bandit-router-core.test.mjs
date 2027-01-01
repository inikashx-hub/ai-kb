import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PILOT_ARMS,
  PILOT_CONTEXT_DIM,
  computeQuotaPressureSnapshot,
  createPilotBanditRouter,
  estimateLexicalQueryHardness,
  extractRoutingContextVector,
  normalizeModelTierInfo,
  shermanMorrisonRankOneUpdate,
  solveLinearSystem,
} from '../web/lib/cascade-routers-core.mjs';
import {
  createCooldownTracker,
  planProactiveModelCascade,
} from '../server-keys.mjs';
import { extractQueryHardnessFeatures } from '../web/lib/qbat-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';

test('pilot-bandit-router: shermanMorrisonRankOneUpdate matches exact matrix inversion', () => {
  const dim = 4;
  const inv0 = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
  const x = [0.5, 0.25, 0.75, 0.35];
  const inv1 = shermanMorrisonRankOneUpdate(inv0, x, 1.0, 1.0);

  // Verify (I + x x^T) * inv1 * e_0 == e_0
  const A1 = [...inv0];
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      A1[r * dim + c] += x[r] * x[c];
    }
  }
  const b = [1, 2, -1, 0.5];
  const exact = solveLinearSystem(A1, b);
  const viaInv = new Array(dim).fill(0);
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      viaInv[r] += inv1[r * dim + c] * b[c];
    }
  }
  for (let i = 0; i < dim; i++) {
    assert.ok(Math.abs(exact[i] - viaInv[i]) < 1e-6);
  }
});

test('pilot-bandit-router: computeQuotaPressureSnapshot merges quotaSummary and tracker/quota_today.json', () => {
  const nominal = computeQuotaPressureSnapshot({
    quotaSummary: { pct5hTotal: 0.1, pct24hTotal: 0.12, pct5hAutonomous: 0.05, pct24hAutonomous: 0.05, allowAutonomous: true, tier: 'nominal' },
    quotaToday: { counts: { 'gemini-4-hydrogen': 1, 'gemini-3.6-flash': 2 }, exhausted: {}, key_count: 6, rpm_429s: {} },
  });
  assert.equal(nominal.isTight, false);
  assert.equal(nominal.tier, 'nominal');
  assert.ok(nominal.pressure < 0.25);

  const tightToday = computeQuotaPressureSnapshot({
    quotaSummary: { pct5hTotal: 0.2, pct24hTotal: 0.2, allowAutonomous: true },
    quotaToday: {
      counts: { 'gemini-4-hydrogen': 28, 'gemini-3.8-flash': 12 },
      exhausted: { 'gemini-4-hydrogen': true },
      key_count: 2,
      rpm_429s: { 'gemini-4-hydrogen': 4 },
    },
  });
  assert.equal(tightToday.isTight, true);
  assert.ok(tightToday.pressure >= 0.9);
  assert.deepEqual(tightToday.exhaustedModels, ['gemini-4-hydrogen']);
  assert.equal(tightToday.rpm429Counts['gemini-4-hydrogen'], 4);

  const nonTextHeavy = computeQuotaPressureSnapshot({
    quotaToday: {
      counts: {
        'gemini-4-hydrogen': 3,
        'gemini-3.6-flash': 2,
        'gemini-embedding-2': 415,
        'gemini-3.8-flash-tts': 2,
        'gemini-3.5-flash-lite': 300,
      },
      exhausted: {},
      key_count: 6,
      rpm_429s: {},
    },
  });
  assert.equal(nonTextHeavy.isTight, false);
  assert.equal(nonTextHeavy.isCritical, false);
  assert.equal(nonTextHeavy.tier, 'nominal');
  assert.ok(nonTextHeavy.todayPressure < 0.1);
});

test('pilot-bandit-router: extractRoutingContextVector integrates QBAT D_1(q)/sigma(q) hardness and lexical fallback', () => {
  // Easy separated topic similarities => high D_1 / sigma => wait: narrow dispersion & tight cluster = hard; sharp drop at top1 = easy?
  // Note in QBAT: high dispersion or large D_1/sigma or sigmaNearZero maps to ambiguityRatio; check exact QBAT output.
  const hardQbat = extractQueryHardnessFeatures({
    similarities: [0.801, 0.8, 0.7999, 0.7998, 0.7997, 0.7996],
    hasFilter: true,
    filterSelectivity: 0.25,
  });
  const easyLex = estimateLexicalQueryHardness('list topics', { promptChars: 600 });
  const hardLex = estimateLexicalQueryHardness(
    'Compare and synthesize all root causes, trade-offs, and contradictions across multi-hop security logs',
    { promptChars: 18000 }
  );
  assert.ok(hardLex.hardnessScore > easyLex.hardnessScore + 0.25);

  const ctx = extractRoutingContextVector({
    qbatFeatures: hardQbat,
    round: 0,
    isFinalSynthesis: true,
    promptChars: 8000,
    quotaSummary: { pct24hTotal: 0.65, pct5hTotal: 0.5 },
  });
  assert.equal(ctx.vector.length, PILOT_CONTEXT_DIM);
  assert.equal(ctx.source, 'qbat');
  assert.ok(ctx.selectivityPressure > 0.7);
  assert.equal(ctx.isFinalSynthesis, true);
  const norm = Math.sqrt(ctx.vector.reduce((acc, v) => acc + v * v, 0));
  assert.ok(Math.abs(norm - 1.0) < 1e-4);
});

test('pilot-bandit-router: PILOT paces easy/mid-loop rounds to Flash/Flash-Lite when quota is tight while reserving frontier for hard & synthesis steps', () => {
  let persisted = null;
  const router = createPilotBanditRouter({
    persistFn: s => { persisted = s; },
  });

  // 1. Nominal quota -> easy round preserves gemini-4-hydrogen
  const nominalSel = router.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: DEFAULT_PILOT_ARMS.slice(1).map(a => a.model),
    taskQuery: 'list recent notes',
    round: 0,
    quotaSummary: { pct5hTotal: 0.15, pct24hTotal: 0.2, tier: 'nominal' },
  });
  assert.equal(nominalSel.selectedModel, 'gemini-4-hydrogen');
  assert.equal(nominalSel.switchedFromPrimary, false);

  // 2. Tight quota (85% daily) + easy mid-loop round -> proactively routes to Flash / Flash-Lite
  const tightEasyMidLoop = router.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: DEFAULT_PILOT_ARMS.slice(1).map(a => a.model),
    taskQuery: 'list recent notes',
    round: 1,
    hasToolResults: true,
    isFinalSynthesis: false,
    qbatFeatures: { valid: true, ambiguityRatio: 0.35, sigmaNearZero: false, hasFilter: false, filterSelectivity: 1 },
    quotaSummary: { pct5hTotal: 0.85, pct24hTotal: 0.88, tier: 'conserving' },
  });
  assert.notEqual(tightEasyMidLoop.selectedModel, 'gemini-4-hydrogen');
  assert.equal(tightEasyMidLoop.switchedFromPrimary, true);
  assert.ok(['flash', 'flash_lite'].includes(normalizeModelTierInfo(tightEasyMidLoop.selectedModel).tier));
  assert.ok(tightEasyMidLoop.orderedModels.includes('gemini-4-hydrogen'), 'Frontier must remain in fallback tail');

  // 3. Tight quota (85% daily) + high-ambiguity QBAT query -> reserves gemini-4-hydrogen!
  const tightHardQuery = router.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: DEFAULT_PILOT_ARMS.slice(1).map(a => a.model),
    taskQuery: 'synthesize multi-hop contradictions across sources',
    round: 0,
    isFinalSynthesis: false,
    qbatFeatures: { valid: true, ambiguityRatio: 18, sigmaNearZero: true, hasFilter: true, filterSelectivity: 0.2 },
    quotaSummary: { pct5hTotal: 0.85, pct24hTotal: 0.88, tier: 'conserving' },
  });
  assert.equal(tightHardQuery.selectedModel, 'gemini-4-hydrogen');
  assert.equal(tightHardQuery.decisionReason, 'reserve_frontier_high_hardness');

  // 4. Tight quota (85% daily) + final synthesis step -> reserves gemini-4-hydrogen!
  const tightSynthesis = router.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: DEFAULT_PILOT_ARMS.slice(1).map(a => a.model),
    taskQuery: 'list recent notes',
    round: 2,
    isFinalSynthesis: true,
    quotaSummary: { pct5hTotal: 0.85, pct24hTotal: 0.88, tier: 'conserving' },
  });
  assert.equal(tightSynthesis.selectedModel, 'gemini-4-hydrogen');
  assert.equal(tightSynthesis.decisionReason, 'reserve_frontier_final_synthesis');

  // 5. Record outcome triggers persistence and updates telemetry
  router.recordOutcome({
    model: tightEasyMidLoop.selectedModel,
    ok: true,
    latencyMs: 950,
    round: 1,
    quotaSummary: { pct5hTotal: 0.85, pct24hTotal: 0.88 },
  });
  assert.ok(persisted && persisted.arms[tightEasyMidLoop.selectedModel].pulls === 1);
});

test('pilot-bandit-router: ParetoBandit geometric forgetting adapts rapidly to non-stationary 429s and restores cleanly after serialization', () => {
  let now = 1_700_000_000_000;
  let saved = null;
  const router = createPilotBanditRouter({
    nowFn: () => now,
    persistFn: s => { saved = s; },
    config: { gamma: 0.85 },
  });

  // Simulate sudden non-stationary 429 outage on gemini-4-hydrogen while flash succeeds fast
  for (let i = 0; i < 4; i++) {
    router.recordOutcome({
      model: 'gemini-4-hydrogen',
      ok: false,
      status: 429,
      err: new Error('RESOURCE_EXHAUSTED'),
      latencyMs: 4200,
      round: 0,
      quotaSummary: { pct5hTotal: 0.45, pct24hTotal: 0.45 },
    });
    router.recordOutcome({
      model: 'gemini-3.8-flash',
      ok: true,
      latencyMs: 1100,
      round: 0,
      quotaSummary: { pct5hTotal: 0.45, pct24hTotal: 0.45 },
    });
    now += 2000;
  }

  const shifted = router.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    taskQuery: 'simple lookup',
    round: 0,
    quotaSummary: { pct5hTotal: 0.45, pct24hTotal: 0.45 },
  });
  assert.notEqual(shifted.selectedModel, 'gemini-4-hydrogen');
  assert.equal(shifted.decisionReason, 'pareto_nonstationary_shift');

  // Restore into fresh router instance from persisted snapshot
  const restored = createPilotBanditRouter({
    initialState: saved,
    nowFn: () => now,
    config: { gamma: 0.85 },
  });
  assert.equal(restored.getTelemetry().arms['gemini-4-hydrogen'].pulls, 4);
  assert.ok(restored.getTelemetry().dualLambda >= 0);

  // Simulate recovery 15 minutes later + clean successes on gemini-4-hydrogen under nominal quota
  now += 15 * 60_000;
  for (let i = 0; i < 8; i++) {
    restored.recordOutcome({
      model: 'gemini-4-hydrogen',
      ok: true,
      latencyMs: 2800,
      round: 0,
      quotaSummary: { pct5hTotal: 0.1, pct24hTotal: 0.1 },
    });
  }
  const recovered = restored.selectModelCascade({
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    taskQuery: 'normal task',
    round: 0,
    quotaSummary: { pct5hTotal: 0.1, pct24hTotal: 0.1 },
  });
  assert.equal(recovered.selectedModel, 'gemini-4-hydrogen');
});

test('pilot-bandit-router: planProactiveModelCascade & runManagedToolLoop switch tiers per round and protect final synthesis + 429 cascade', async () => {
  const router = createPilotBanditRouter();
  const tracker = createCooldownTracker();
  const tightQuota = { pct5hTotal: 0.86, pct24hTotal: 0.9, tier: 'throttled', allowAutonomous: true };
  const routeEvents = [];
  const modelsSeenPerCall = [];

  // Plan sanity check via server-keys re-export
  const plan = planProactiveModelCascade({
    keys: ['AIzaK1', 'AIzaK2'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    banditRouter: router,
    taskQuery: 'list summaries',
    round: 1,
    hasToolResults: true,
    isFinalSynthesis: false,
    qbatFeatures: { valid: true, ambiguityRatio: 0.3, sigmaNearZero: false, hasFilter: false, filterSelectivity: 1 },
    quotaSummary: tightQuota,
  });
  assert.notEqual(plan.selectedModel, 'gemini-4-hydrogen');
  assert.ok(plan.attempts.some(a => a.model === 'gemini-4-hydrogen'), 'Frontier kept in cascade fallback');

  // Dynamic QBAT state updated after round 0 retrieval: round 0 starts hard, round 1 turns easy -> steps down,
  // then streamFinalAnswer runs final synthesis -> steps back up to gemini-4-hydrogen!
  let currentQbat = { valid: true, ambiguityRatio: 22, sigmaNearZero: true, hasFilter: true, filterSelectivity: 0.15 };
  const res = await runManagedToolLoop({
    keys: ['AIzaK1'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    cooldownTracker: tracker,
    banditRouter: router,
    quotaSummary: tightQuota,
    taskQuery: 'search and summarize item',
    resolveRoutingContext: () => ({ qbatFeatures: currentQbat, quotaSummary: tightQuota }),
    contents: [{ role: 'user', parts: [{ text: 'search and summarize item' }] }],
    maxRounds: 4,
    onModelRouted: evt => routeEvents.push(evt),
    generateRound: async ({ step, round }) => {
      modelsSeenPerCall.push({ phase: 'round', round, model: step.model });
      if (round === 0) {
        // After round 0 retrieval, query turns out unambiguous & easy for follow-up tool parsing round
        currentQbat = { valid: true, ambiguityRatio: 0.25, sigmaNearZero: false, hasFilter: false, filterSelectivity: 1 };
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: 'item' } } }] },
          functionCalls: [{ id: 'c0', name: 'search_kb_hybrid', args: { query: 'item' } }],
          text: '',
        };
      }
      // Round 1 -> finish calling tools cleanly (return empty text + no calls so streamFinalAnswer executes synthesis)
      return { functionCalls: [], text: '' };
    },
    executeCallBatch: async () => ({
      paused: false,
      responseParts: [{ functionResponse: { id: 'c0', name: 'search_kb_hybrid', response: { result: { ok: true } } } }],
    }),
    streamFinalAnswer: async ({ step, onChunk }) => {
      modelsSeenPerCall.push({ phase: 'final_synthesis', round: 1, model: step.model });
      onChunk('Synthesized answer');
      return 'Synthesized answer';
    },
  });

  assert.equal(res.completed, true);
  assert.equal(res.text, 'Synthesized answer');
  assert.deepEqual(modelsSeenPerCall[0], { phase: 'round', round: 0, model: 'gemini-4-hydrogen' });
  assert.notEqual(modelsSeenPerCall[1].model, 'gemini-4-hydrogen', 'Round 1 mid-loop should proactively conserve quota on Flash/Lite');
  assert.deepEqual(modelsSeenPerCall[2], { phase: 'final_synthesis', round: 1, model: 'gemini-4-hydrogen' });
  assert.ok(routeEvents.length >= 2);
  assert.ok(router.getTelemetry().proactiveDowngrades >= 1);
  assert.ok(router.getTelemetry().arms['gemini-4-hydrogen'].pulls >= 2);
});
