import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDY_COLOR_TOKENS,
  STUDY_SCAFFOLDING_LADDER,
  SYMBOL_COLOR_PALETTE,
  buildPedagogyPlan,
  buildSymbolLedgerForTopic,
  checkSymbolLedgerConsistency,
  createInitialScaffoldingState,
  detectMisconceptionTag,
  escalateCognitiveScaffolding,
  resolveColorHex,
  scrubAnswerLeak,
  validateSymbolLedger,
} from './mcp-study-pedagogy.js';
import {
  STUDY_BRIDGE_EVENT_TYPES,
  STUDY_UI_ARTIFACT_TOOLS,
  buildStudyBridgeJsonRpcRequest,
  createStudyArtifactStore,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
} from './mcp-study-ui-bridge.js';

test('Symbol Ledger generator produces distinct consistent symbol -> meaning -> colorToken -> units entries before render', () => {
  const ledger = buildSymbolLedgerForTopic({
    topic: 'Successive Percentage Change',
    parameters: [
      { key: 'markupPct', label: 'First Increase', unit: '%', value: 20 },
      { key: 'discountPct', label: 'Second Decrease', unit: '%', value: 20 },
    ],
    concepts: [
      { id: 'base', label: 'Initial Quantity', summary: 'Starting base 100' },
      { id: 'rise', label: 'Enlarged Base', summary: 'Scaled base after +r%' },
      { id: 'drop', label: 'Discount Step', summary: 'Discount on enlarged base' },
      { id: 'net', label: 'Net Outcome', summary: 'Comparison against B0' },
    ],
  });

  assert.ok(ledger.length >= 5);
  const validation = validateSymbolLedger(ledger);
  assert.equal(validation.ok, true, validation.errors.join('; '));

  for (const entry of ledger) {
    assert.ok(STUDY_COLOR_TOKENS.includes(entry.colorToken));
    assert.equal(entry.colorHex, SYMBOL_COLOR_PALETTE[entry.colorToken].hex);
    assert.ok(entry.units.length > 0);
  }

  const plan = buildPedagogyPlan({
    topic: 'Successive Percentage Change',
    concepts: [
      { id: 'base', label: 'Initial Quantity', summary: 'Baseline' },
      { id: 'rise', label: 'Enlarged Base', summary: 'Intermediate' },
    ],
    symbolLedger: ledger,
  });
  assert.equal(plan.plannedBeforeRender, true);
  assert.equal(plan.antiAnswerLeakGuard, true);
  assert.ok(plan.notationRule.includes('B₀'));
});

test('validateSymbolLedger and checkSymbolLedgerConsistency reject duplicates and detect color/concept drift', () => {
  const bad = validateSymbolLedger([
    { id: 'a', symbol: 'B₀', meaning: 'Base', colorToken: 'slate', colorHex: '#94a3b8', units: 'units' },
    { id: 'b', symbol: 'b₀', meaning: 'Dup', colorToken: 'blue', colorHex: '#000000', units: 'units' },
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some(e => e.includes('duplicates')));
  assert.ok(bad.errors.some(e => e.includes('mismatches')));

  const driftReport = checkSymbolLedgerConsistency({
    symbolLedger: [
      {
        id: 'sym-1',
        symbol: 'B₀',
        meaning: 'Base',
        colorToken: 'slate',
        colorHex: '#94a3b8',
        units: 'units',
        role: 'baseline',
        conceptId: 'base',
        seriesId: 'series-base',
      },
    ],
    concepts: [
      {
        id: 'base',
        label: 'Initial Base',
        summary: 'Starting quantity',
        colorHex: '#ff00ff',
      },
      {
        id: 'orphan',
        label: 'Unregistered Node',
        summary: 'Missing symbol link',
      },
    ],
    chartSeries: [
      {
        id: 'series-base',
        label: 'Baseline',
        color: '#ef4444',
      },
    ],
  });

  assert.equal(driftReport.ok, false);
  assert.ok(driftReport.issues.some(i => i.code === 'color_hex_mismatch'));
  assert.ok(driftReport.issues.some(i => i.code === 'unregistered_concept_symbol'));
  assert.ok(driftReport.issues.some(i => i.code === 'series_color_drift'));
  assert.deepEqual(resolveColorHex('unknown-color'), {
    colorToken: 'blue',
    colorHex: SYMBOL_COLOR_PALETTE.blue.hex,
  });
});

test('Cognitive scaffolding escalates progressively 1->4, detects misconceptions, and prevents premature answer leaks', () => {
  const ledger = buildSymbolLedgerForTopic({
    topic: 'Successive Percentage Change',
    parameters: [{ key: 'markupPct', label: 'Markup', unit: '%', value: 20 }],
  });
  const question = {
    id: 'q-pct',
    prompt: 'If a price increases by 20% and then drops by 20%, what is the net result?',
    options: [
      { id: 'a', label: 'No net change (returns to 100)' },
      { id: 'b', label: 'Net loss (-4%) because -20% hits enlarged base B1' },
      { id: 'c', label: 'Net gain (+4%)' },
    ],
    correctOptionId: 'b',
    explanation: 'Option B is correct: 120 * 0.8 = 96, leaving a -4% cross-term loss.',
    hints: [
      'Check Option B carefully: compare 20% of 100 vs 20% of 120.',
      'Write Step 1: B1 = B0*(1 + r/100), then apply -d% to B1.',
    ],
  };

  // Leak guard scrubs direct answer label / option letter from hints
  const scrubbed = scrubAnswerLeak(question.hints[0], question);
  assert.ok(!/Option\s+B/i.test(scrubbed));

  const init = createInitialScaffoldingState({ topic: 'Successive %', question, symbolLedger: ledger });
  assert.equal(init.attemptCount, 0);
  assert.equal(init.hintTier, 0);
  assert.equal(init.stage, 'initial');
  assert.equal(init.answerWithheld, true);

  // Wrong attempt choosing option A triggers additive_cancellation_fallacy + Tier 1 Socratic Question
  const t1 = escalateCognitiveScaffolding(init, 'wrong_attempt', {
    topic: 'Successive %',
    question,
    symbolLedger: ledger,
    selectedOptionId: 'a',
  });
  assert.equal(t1.attemptCount, 1);
  assert.equal(t1.hintTier, 1);
  assert.equal(t1.stage, 'socratic_question');
  assert.equal(t1.misconceptionTag, 'additive_cancellation_fallacy');
  assert.equal(t1.answerWithheld, true);
  assert.ok(!t1.activePrompt.includes('Full Reveal'));

  // Escalate hint -> Tier 2 Structural Hint
  const t2 = escalateCognitiveScaffolding(t1, 'request_hint', {
    topic: 'Successive %',
    question,
    symbolLedger: ledger,
  });
  assert.equal(t2.hintTier, 2);
  assert.equal(t2.stage, 'structural_hint');
  assert.equal(t2.answerWithheld, true);

  // Escalate hint -> Tier 3 Faded Worked Example
  const t3 = escalateCognitiveScaffolding(t2, 'request_hint', {
    topic: 'Successive %',
    question,
    symbolLedger: ledger,
  });
  assert.equal(t3.hintTier, 3);
  assert.equal(t3.stage, 'faded_worked_example');
  assert.equal(t3.answerWithheld, true);
  assert.ok(t3.activePrompt.includes('Faded worked example'));

  // Escalate hint -> Tier 4 Full Reveal
  const t4 = escalateCognitiveScaffolding(t3, 'request_hint', {
    topic: 'Successive %',
    question,
    symbolLedger: ledger,
  });
  assert.equal(t4.hintTier, 4);
  assert.equal(t4.stage, 'full_reveal');
  assert.equal(t4.answerWithheld, false);
  assert.ok(t4.activePrompt.includes('Full Reveal'));

  assert.equal(
    detectMisconceptionTag({
      selectedOptionId: 'a',
      correctOptionId: 'b',
      options: question.options,
      prompt: question.prompt,
      attemptCount: 1,
      hintTier: 0,
    }),
    'additive_cancellation_fallacy'
  );
  assert.deepEqual([...STUDY_SCAFFOLDING_LADDER], [
    'socratic_question',
    'structural_hint',
    'faded_worked_example',
    'full_reveal',
  ]);
});

test('StudyArtifactStore enforces pedagogy-first ledger across seed artifact, renders ledger/ladder in HTML, and handles Step 7 MCP tools & bridge events', () => {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('seed-di-ratios');
  assert.ok(seed);
  assert.ok(seed.pedagogyPlan?.plannedBeforeRender);
  assert.ok(Array.isArray(seed.symbolLedger) && seed.symbolLedger.length >= 5);

  const consistency = checkSymbolLedgerConsistency({
    symbolLedger: seed.symbolLedger,
    concepts: seed.concepts,
    chartSeries: seed.chartSeries,
  });
  assert.equal(consistency.coveragePct, 100);
  assert.equal(consistency.ok, true);

  // Concept & chart series colors match symbolLedger palette
  for (const s of seed.chartSeries || []) {
    const ledgerEntry = seed.symbolLedger?.find(l => l.seriesId === s.id);
    if (ledgerEntry) {
      assert.equal(s.color, ledgerEntry.colorHex);
    }
  }

  // Rendered HTML includes planned symbol ledger markers and scaffolding ladder UI
  const html = renderStudyArtifactHtml(seed, { bridgeNonce: 'nonce-ped-7' });
  assert.ok(html.includes('data-pedagogy-planned="true"'));
  assert.ok(html.includes('data-ledger-ok="true"'));
  assert.ok(html.includes('id="symbolLedgerPanel"'));
  assert.ok(html.includes('id="scaffoldingLadder"'));
  assert.ok(html.includes('B₀'));

  // Tool registration & bridge protocol allowlist include Step 7 primitives
  const toolNames = STUDY_UI_ARTIFACT_TOOLS.map(t => t.name);
  assert.ok(toolNames.includes('plan_study_pedagogy'));
  assert.ok(toolNames.includes('escalate_scaffolding'));
  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('symbol_selected'));
  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('scaffold_escalated'));

  const symReq = buildStudyBridgeJsonRpcRequest({
    method: 'ui/event',
    nonce: 'nonce-ped-7',
    params: { eventType: 'symbol_selected', payload: { symbol: 'B₁', conceptId: 'rise' } },
  });
  assert.equal(validateStudyBridgeJsonRpcMessage(symReq, 'nonce-ped-7').ok, true);

  // planStudyPedagogy increments ledgerVersion & preserves 100% consistency
  const planned = store.planStudyPedagogy('ui://study/seed-di-ratios', {
    learningObjective: 'Distinguish initial reference B0 from shifted intermediate B1.',
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.consistency?.ok, true);
  assert.ok((planned.pedagogyPlan?.ledgerVersion || 0) >= 2);

  // Wrong answer sets misconceptionTag & attemptCount without leaking reveal
  const wrongRes = store.handleBridgeEvent('ui://study/seed-di-ratios', 'answer_submitted', {
    selectedOptionId: 'a',
  });
  assert.equal(wrongRes.ok, true);
  assert.equal(wrongRes.state?.attemptCount, 1);
  assert.equal(wrongRes.state?.scaffolding?.stage, 'socratic_question');
  assert.equal(wrongRes.state?.misconceptionTag, 'additive_cancellation_fallacy');
  assert.equal(wrongRes.state?.scaffolding?.answerWithheld, true);

  // Escalate via escalateScaffolding tool: Tier 2 (structural_hint) -> Tier 3 (faded_worked_example) -> Tier 4 (full_reveal)
  const step2 = store.escalateScaffolding('ui://study/seed-di-ratios', { action: 'request_hint' });
  assert.equal(step2.scaffolding?.hintTier, 2);
  assert.equal(step2.scaffolding?.stage, 'structural_hint');
  assert.equal(step2.scaffolding?.answerWithheld, true);

  const step3 = store.escalateScaffolding('ui://study/seed-di-ratios', { action: 'request_hint' });
  assert.equal(step3.scaffolding?.hintTier, 3);
  assert.equal(step3.scaffolding?.stage, 'faded_worked_example');
  assert.equal(step3.scaffolding?.answerWithheld, true);

  const step4 = store.escalateScaffolding('ui://study/seed-di-ratios', { action: 'request_hint' });
  assert.equal(step4.scaffolding?.hintTier, 4);
  assert.equal(step4.scaffolding?.stage, 'full_reveal');
  assert.equal(step4.scaffolding?.answerWithheld, false);

  // Symbol selection bridge event updates active concept and provenance
  const symEvt = store.handleBridgeEvent('ui://study/seed-di-ratios', 'symbol_selected', {
    symbol: 'B₁',
    conceptId: 'rise',
  });
  assert.equal(symEvt.ok, true);
  assert.equal(symEvt.eventType, 'symbol_selected');
  assert.equal(symEvt.state?.selectedNodeId, 'rise');
});

test('Step 7 multi-domain ledgers, step drift detection, custom ledger propagation, and anti-answer-leak HTML enforcement', () => {
  const cgLedger = buildSymbolLedgerForTopic({
    topic: 'Compound Interest Growth',
    parameters: [
      { key: 'principal', label: 'Principal', unit: '$', value: 1000 },
      { key: 'ratePct', label: 'Rate', unit: '%', value: 8 },
      { key: 'periods', label: 'Years', unit: 'yr', value: 5 },
    ],
    concepts: [
      { id: 'c0', label: 'Principal', summary: 'Initial capital' },
      { id: 'c1', label: 'Year 1', summary: 'First compounding' },
    ],
  });
  assert.equal(validateSymbolLedger(cgLedger).ok, true);
  assert.ok(cgLedger.some(e => e.symbol === 'P₀' && e.units === '$'));
  assert.ok(cgLedger.some(e => e.symbol === 'Pₜ'));

  const gdLedger = buildSymbolLedgerForTopic({
    topic: 'Gradient Descent Convergence',
    parameters: [
      { key: 'lr', label: 'Learning Rate', unit: 'step', value: 0.2 },
      { key: 'x0', label: 'Start', unit: 'units', value: 8 },
    ],
  });
  assert.equal(validateSymbolLedger(gdLedger).ok, true);
  assert.ok(gdLedger.some(e => e.symbol === '∇L'));
  assert.ok(gdLedger.some(e => e.symbol === 'η'));

  // scrubAnswerLeak catches choice/answer-is forms while keeping B0/B1 symbols intact
  const qLeak = {
    prompt: 'Which choice computes B1?',
    options: [
      { id: 'b', label: 'Multiply B0 by 1.25 to get B1' },
      { id: 'a', label: 'Add 0.25' },
    ],
    correctOptionId: 'b',
    explanation: 'Multiply B0 by 1.25.',
    hints: [],
  };
  const cleanChoice = scrubAnswerLeak('Compare B1 and check choice B or answer is b.', qLeak);
  assert.ok(cleanChoice.includes('B1'));
  assert.ok(!/choice\s+B/i.test(cleanChoice));
  assert.ok(!/answer\s+is\s+b/i.test(cleanChoice));

  // checkSymbolLedgerConsistency catches step color drift when steps are passed
  const stepDrift = checkSymbolLedgerConsistency({
    symbolLedger: [
      { id: 's1', symbol: 'P₀', meaning: 'Principal', colorToken: 'slate', colorHex: '#94a3b8', units: '$', role: 'baseline', conceptId: 'c0' },
    ],
    steps: [
      { id: 'st-1', title: 'Start', conceptId: 'c0', symbol: 'P₀', colorHex: '#ff0000' },
    ],
  });
  assert.equal(stepDrift.ok, false);
  assert.ok(stepDrift.issues.some(i => i.entityRef === 'step:st-1' && i.code === 'color_hex_mismatch'));

  const store = createStudyArtifactStore();
  // Default artifact hints never dump the correctOptionId
  const created = store.createArtifact({
    topic: 'Linear Affine Scaling',
    subject: 'Algebra',
    sourceText: 'Affine transform scales x0 by k and adds b.',
    correctOptionId: 'b',
  });
  assert.ok(created.artifact);
  const createdArt = created.artifact;
  assert.ok(createdArt.question.hints.every(h => !/option\s+["']?B["']?/i.test(h)));

  // Custom Symbol Ledger planned via planStudyPedagogy propagates to concepts, nodes, steps, chartSeries, and scaffolding prompt
  const seed = store.getArtifact('seed-di-ratios');
  assert.ok(seed);
  const customLedger = [
    { id: 'sym-q0', symbol: 'Q₀', meaning: 'Starting base', colorToken: 'blue', colorHex: SYMBOL_COLOR_PALETTE.blue.hex, units: 'USD', role: 'baseline', conceptId: seed.concepts[0].id, seriesId: 'series-base' },
    { id: 'sym-m', symbol: 'm%', meaning: 'Markup rate', colorToken: 'teal', colorHex: SYMBOL_COLOR_PALETTE.teal.hex, units: '%', role: 'rate', conceptId: seed.concepts[1].id },
    { id: 'sym-q1', symbol: 'Q₁', meaning: 'Scaled base', colorToken: 'amber', colorHex: SYMBOL_COLOR_PALETTE.amber.hex, units: 'USD', role: 'intermediate', conceptId: seed.concepts[1].id, seriesId: 'series-rise' },
    { id: 'sym-k', symbol: 'k%', meaning: 'Discount rate', colorToken: 'rose', colorHex: SYMBOL_COLOR_PALETTE.rose.hex, units: '%', role: 'rate', conceptId: seed.concepts[2].id },
    { id: 'sym-q2', symbol: 'Q₂', meaning: 'Final total', colorToken: 'green', colorHex: SYMBOL_COLOR_PALETTE.green.hex, units: 'USD', role: 'output', conceptId: seed.concepts[3].id, seriesId: 'series-drop' },
  ];
  const replanned = store.planStudyPedagogy(seed.uri, {
    learningObjective: 'Track custom Q0 -> Q1 -> Q2 notation.',
    symbolLedger: customLedger,
  });
  assert.equal(replanned.ok, true);
  assert.equal(replanned.consistency?.coveragePct, 100);
  assert.equal(replanned.consistency?.ok, true);
  const repArt = replanned.artifact!;
  assert.equal(repArt.concepts[0].symbol, 'Q₀');
  assert.equal(repArt.concepts[0].colorToken, 'blue');
  assert.equal(repArt.concepts[0].units, 'USD');
  assert.equal(repArt.nodes[0].symbol, 'Q₀');
  assert.equal(repArt.steps[0].symbol, 'Q₀');
  assert.equal(repArt.chartSeries[0].symbol, 'Q₀');
  assert.equal(repArt.chartSeries[0].color, SYMBOL_COLOR_PALETTE.blue.hex);
  assert.ok(repArt.state.scaffolding?.activePrompt.includes('Q₀'));

  // Worked-example mode keeps answer/explanation withheld before Tier 4/solve
  store.updateMalleableControls(seed.uri, { scaffoldLevel: 'worked_example' });
  const hint1 = store.handleBridgeEvent(seed.uri, 'request_hint', {});
  assert.equal(hint1.ok, true);
  assert.equal(hint1.state?.scaffolding?.answerWithheld, true);
  const artWhileWithheld = store.getArtifact(seed.uri)!;
  const htmlWithheld = renderStudyArtifactHtml(artWhileWithheld, { bridgeNonce: 'ped-7-check' });
  assert.ok(htmlWithheld.includes('answer stays withheld until solved or Tier 4'));
  assert.ok(htmlWithheld.includes('Tier 4 (Full Reveal)'));
  assert.ok(htmlWithheld.includes('hintBtn.disabled = atMaxReveal'));
  assert.ok(htmlWithheld.includes('findLedgerEntryForParam'));
  assert.ok(htmlWithheld.includes('findLedgerEntryForTraceKey'));

  // request_hint resolves activeQuestionIndex when questionId is omitted, and escalateScaffolding attaches provenance/mcpContext
  if (createdArt.questions.length > 1) {
    store.updateArtifactState(createdArt.uri, { activeQuestionIndex: 1 });
    const hq2 = store.handleBridgeEvent(createdArt.uri, 'request_hint', {});
    assert.equal(hq2.ok, true);
    assert.ok(hq2.provenance);
    assert.equal(hq2.provenance?.entityId, createdArt.questions[1].id);
    assert.ok(hq2.mcpContext);
  }
  const esc = store.escalateScaffolding(seed.uri, { action: 'correct_attempt' });
  assert.equal(esc.ok, true);
  assert.equal(esc.scaffolding?.stage, 'full_reveal');
  assert.equal(esc.scaffolding?.answerWithheld, false);
  const evts = store.getEventLog(seed.uri);
  const latestScafEvt = evts.find(e => e.eventType === 'scaffold_escalated');
  assert.ok(latestScafEvt?.provenance);
  assert.ok(latestScafEvt?.mcpContext);
});

