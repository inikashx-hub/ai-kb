import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDY_VIEW_IDS,
  resolveSynchronizedSelection,
  validateStudyArtifactSpec,
} from './mcp-study-schema.js';
import {
  MCP_STUDY_APPS_META_CSP,
  STUDY_BRIDGE_EVENT_TYPES,
  buildStudyBridgeJsonRpcRequest,
  createStudyArtifactStore,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
} from './mcp-study-ui-bridge.js';

test('Seed and newly created artifacts deterministically hydrate all 5 synchronized view specs', () => {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('ui://study/seed-di-ratios');
  assert.ok(seed);
  assert.equal(validateStudyArtifactSpec(seed).ok, true);

  assert.equal(seed.state.activeView, 'map');
  assert.equal(seed.state.activeSlideIndex, 0);
  assert.ok(Array.isArray(seed.explainerSegments) && seed.explainerSegments.length === seed.concepts.length);
  assert.ok(Array.isArray(seed.slides) && seed.slides.length === seed.concepts.length);
  assert.equal(seed.questions[0].conceptId, 'drop');

  for (const seg of seed.explainerSegments!) {
    assert.ok(seg.id.length > 0);
    assert.ok(seg.conceptId.length > 0);
    assert.ok(seg.body.length > 0);
    assert.ok(seg.analogy.length > 0);
    assert.ok(seg.sourceChunkId.length > 0);
  }
  for (const [i, sl] of seed.slides!.entries()) {
    assert.equal(sl.index, i);
    assert.ok(sl.title.length > 0);
    assert.ok(Array.isArray(sl.bullets) && sl.bullets.length > 0);
    assert.ok(sl.narrationScript.length > 0);
    assert.ok(sl.conceptId.length > 0);
    assert.ok(sl.sourceChunkId.length > 0);
  }

  const created = store.createArtifact({
    title: 'Eigenvalue Intuition Lab',
    subject: 'Linear Algebra',
    topic: 'Diagonalization',
  });
  assert.equal(validateStudyArtifactSpec(created.artifact).ok, true);
  assert.equal(created.artifact.state.activeView, 'map');
  assert.equal(created.artifact.state.activeSlideIndex, 0);
  assert.ok((created.artifact.explainerSegments?.length || 0) >= 3);
  assert.ok((created.artifact.slides?.length || 0) >= 3);
});

test('resolveSynchronizedSelection cross-maps concept, step, slide, question, and sourceChunkId', () => {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('ui://study/seed-di-ratios');
  assert.ok(seed);

  const byConcept = resolveSynchronizedSelection(seed, { conceptId: 'drop' });
  assert.equal(byConcept.selectedNodeId, 'drop');
  assert.equal(byConcept.selectedStepId, 'step-3');
  assert.equal(byConcept.activeSlideIndex, 2);
  assert.equal(byConcept.activeQuestionIndex, 0);
  assert.equal(byConcept.sourceChunkId, 'quant-pct-02');

  const byStep = resolveSynchronizedSelection(seed, { stepId: 'step-2' });
  assert.equal(byStep.selectedNodeId, 'rise');
  assert.equal(byStep.selectedStepId, 'step-2');
  assert.equal(byStep.activeSlideIndex, 1);

  const bySlide = resolveSynchronizedSelection(seed, { slideIndex: 3 });
  assert.equal(bySlide.selectedNodeId, 'net');
  assert.equal(bySlide.activeSlideIndex, 3);

  const byQuestion = resolveSynchronizedSelection(seed, { questionId: seed.questions[0].id });
  assert.equal(byQuestion.selectedNodeId, 'drop');
  assert.equal(byQuestion.activeQuestionIndex, 0);
});

test('Bridge handles view_changed, slide_changed, cross-view sync, anti-spoof provenance, and Glows & Grows', () => {
  const store = createStudyArtifactStore();
  const uri = 'ui://study/seed-di-ratios';

  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('view_changed'));
  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('slide_changed'));
  for (const view of STUDY_VIEW_IDS) {
    const req = buildStudyBridgeJsonRpcRequest({
      method: 'ui/event',
      nonce: 'nonce-step4',
      params: { eventType: 'view_changed', payload: { view } },
    });
    assert.equal(validateStudyBridgeJsonRpcMessage(req, 'nonce-step4').ok, true);
  }

  // node_clicked synchronizes step, slide, question, and ignores spoofed provenance
  const nodeEvt = store.handleBridgeEvent(uri, 'node_clicked', {
    nodeId: 'drop',
    provenance: { sourceChunkId: 'spoof-999', formula: 'BAD()' },
  });
  assert.equal(nodeEvt.ok, true);
  assert.equal(nodeEvt.state?.selectedNodeId, 'drop');
  assert.equal(nodeEvt.state?.selectedStepId, 'step-3');
  assert.equal(nodeEvt.state?.activeSlideIndex, 2);
  assert.equal(nodeEvt.state?.activeQuestionIndex, 0);
  assert.equal(nodeEvt.provenance?.sourceChunkId, 'quant-pct-02');

  // step_clicked synchronizes concept & slide back to rise (index 1)
  const stepEvt = store.handleBridgeEvent(uri, 'step_clicked', { stepId: 'step-2' });
  assert.equal(stepEvt.ok, true);
  assert.equal(stepEvt.state?.selectedNodeId, 'rise');
  assert.equal(stepEvt.state?.selectedStepId, 'step-2');
  assert.equal(stepEvt.state?.activeSlideIndex, 1);

  // view_changed persists activeView
  const viewEvt = store.handleBridgeEvent(uri, 'view_changed', { view: 'slides' });
  assert.equal(viewEvt.ok, true);
  assert.equal(viewEvt.state?.activeView, 'slides');

  // slide_changed synchronizes nodeId and stepId
  const slideEvt = store.handleBridgeEvent(uri, 'slide_changed', { slideIndex: 2 });
  assert.equal(slideEvt.ok, true);
  assert.equal(slideEvt.state?.activeSlideIndex, 2);
  assert.equal(slideEvt.state?.selectedNodeId, 'drop');
  assert.equal(slideEvt.state?.selectedStepId, 'step-3');

  // answer_submitted persists lastGlows & lastGrows
  const gradeEvt = store.handleBridgeEvent(uri, 'answer_submitted', { selectedOptionId: 'b' });
  assert.equal(gradeEvt.ok, true);
  assert.ok(Array.isArray(gradeEvt.grade?.glows) && gradeEvt.grade!.glows.length > 0);
  assert.ok(Array.isArray(gradeEvt.grade?.grows));
  assert.deepEqual(gradeEvt.state?.lastGlows, gradeEvt.grade?.glows);
  assert.deepEqual(gradeEvt.state?.lastGrows, gradeEvt.grade?.grows);
});

test('patchArtifactSchema supports /explainerSegments and /slides and rejects invalid references atomically', () => {
  const store = createStudyArtifactStore();
  const uri = 'ui://study/seed-di-ratios';
  const before = store.getArtifact(uri)!;
  const baseVersion = before.version;

  const okPatch = store.patchArtifactSchema(
    uri,
    [
      {
        op: 'replace',
        path: '/explainerSegments/0/analogy',
        value: 'Starting at 100 tickets makes every later percentage shift effortless to audit.',
      },
      {
        op: 'replace',
        path: '/slides/0/title',
        value: 'Anchor First: Pick 100',
      },
    ],
    { baseVersion, reason: 'Refine intro analogy and slide title' }
  );
  assert.equal(okPatch.ok, true);
  assert.equal(okPatch.artifact?.version, baseVersion + 1);
  assert.match(okPatch.artifact?.explainerSegments?.[0].analogy || '', /100 tickets/);
  assert.equal(okPatch.artifact?.slides?.[0].title, 'Anchor First: Pick 100');

  const vAfterOk = okPatch.artifact!.version;

  // Reject unknown conceptId in explainer segment
  const badConcept = store.patchArtifactSchema(uri, [
    { op: 'replace', path: '/explainerSegments/0/conceptId', value: 'does-not-exist' },
  ]);
  assert.equal(badConcept.ok, false);
  assert.equal(store.getArtifact(uri)?.version, vAfterOk);

  // Reject empty bullets array on slide
  const badSlide = store.patchArtifactSchema(uri, [
    { op: 'replace', path: '/slides/0/bullets', value: [] },
  ]);
  assert.equal(badSlide.ok, false);
  assert.equal(store.getArtifact(uri)?.version, vAfterOk);
});

test('renderStudyArtifactHtml renders all 5 synchronized views while preserving strict CSP', () => {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('ui://study/seed-di-ratios');
  assert.ok(seed);

  const html = renderStudyArtifactHtml(seed, { bridgeNonce: 'nonce-step4-html' });
  const requiredIds = [
    'viewTabExplainer',
    'viewTabMap',
    'viewTabTimeline',
    'viewTabSlides',
    'viewTabQuiz',
    'syncAnchorBar',
    'viewExplainer',
    'viewMap',
    'viewTimeline',
    'viewSlides',
    'viewQuiz',
    'conceptGraphSvg',
    'tlPlayBtn',
    'toggleNarrationBtn',
    'glowsGrowsGrid',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing id="${id}" in rendered HTML`);
  }

  assert.ok(html.includes(MCP_STUDY_APPS_META_CSP));
  assert.ok(html.includes("connect-src 'none'"));
  assert.equal(html.includes('frame-ancestors'), false);
  assert.ok(html.includes('view_changed'));
  assert.ok(html.includes('slide_changed'));
});
