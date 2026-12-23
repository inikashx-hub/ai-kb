import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STUDY_MALLEABLE_CONTROLS,
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_META_CSP,
  MCP_STUDY_TOOL_NAMES,
  STUDY_ABSTRACTION_LEVELS,
  STUDY_ANALOGY_DOMAINS,
  STUDY_BRIDGE_EVENT_TYPES,
  STUDY_DEPTH_LEVELS,
  STUDY_SCAFFOLD_LEVELS,
  STUDY_UI_ARTIFACT_TOOLS,
  buildMalleableAnalogy,
  buildMalleablePatchOps,
  createStudyArtifactStore,
  diffMalleableControls,
  formatMalleableSummary,
  renderStudyArtifactHtml,
  sanitizeMalleableControls,
  validateMalleableControls,
} from './mcp-study-ui-bridge';
import {
  adaptExplainerBody,
  adaptStepDetail,
} from './mcp-study-malleable';

test('Malleable tool and bridge event are registered with MCP Apps metadata', () => {
  assert.ok(MCP_STUDY_TOOL_NAMES.includes('update_malleable_controls'));
  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('malleable_controls_changed'));
  const tool = STUDY_UI_ARTIFACT_TOOLS.find(t => t.name === 'update_malleable_controls');
  assert.ok(tool);
  assert.equal(tool._meta.ui.mimeType, MCP_APP_HTML_MIME);
  assert.ok(tool._meta.ui.resourceUri.startsWith('ui://study/'));
});

test('sanitizeMalleableControls and validateMalleableControls enforce allowed enums', () => {
  const valid = sanitizeMalleableControls({
    depth: 'rigorous',
    abstraction: 'formal',
    scaffoldLevel: 'cold_recall',
    analogyDomain: 'music',
  });
  assert.deepEqual(valid, {
    depth: 'rigorous',
    abstraction: 'formal',
    scaffoldLevel: 'cold_recall',
    analogyDomain: 'music',
  });

  assert.equal(validateMalleableControls(valid).ok, true);
  const bad = validateMalleableControls({ depth: 'turbo', analogyDomain: 'mars' });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);

  const fallback = sanitizeMalleableControls({ depth: 'invalid' }, DEFAULT_STUDY_MALLEABLE_CONTROLS);
  assert.equal(fallback.depth, DEFAULT_STUDY_MALLEABLE_CONTROLS.depth);
  assert.equal(STUDY_DEPTH_LEVELS.length, 3);
  assert.equal(STUDY_ABSTRACTION_LEVELS.length, 3);
  assert.equal(STUDY_SCAFFOLD_LEVELS.length, 3);
  assert.equal(STUDY_ANALOGY_DOMAINS.length, 6);
});

test('buildMalleablePatchOps is idempotent across repeated domain/depth toggles and preserves provenance', () => {
  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];
  assert.ok(seed);
  const initialChunkIds = seed.explainerSegments?.map(s => s.sourceChunkId) || [];

  const musicAnalogy = buildMalleableAnalogy('music', seed.topic, 'Markup', 1);
  assert.ok(musicAnalogy.toLowerCase().includes('tempo') || musicAnalogy.toLowerCase().includes('pitch'));

  const first = store.updateMalleableControls(seed.id, {
    depth: 'rigorous',
    abstraction: 'formal',
    scaffoldLevel: 'cold_recall',
    analogyDomain: 'finance',
  });
  assert.equal(first.ok, true);
  assert.equal(first.version, seed.version + 1);
  assert.equal(first.artifact?.malleableControls?.depth, 'rigorous');
  assert.equal(first.artifact?.malleableControls?.abstraction, 'formal');
  assert.equal(first.artifact?.malleableControls?.scaffoldLevel, 'cold_recall');
  assert.equal(first.artifact?.malleableControls?.analogyDomain, 'finance');
  assert.equal(first.artifact?.state.hintTier, 0);
  assert.deepEqual(
    first.artifact?.explainerSegments?.map(s => s.sourceChunkId),
    initialChunkIds
  );
  assert.ok(first.artifact?.explainerSegments?.[0].body.includes('Formal derivation'));
  assert.ok(first.artifact?.steps?.[0].detail.includes('Cold recall check'));
  assert.ok((first.artifact?.patchHistory?.length || 0) >= 1);

  const second = store.updateMalleableControls(seed.id, {
    depth: 'intuition',
    abstraction: 'analogy',
    scaffoldLevel: 'worked_example',
    analogyDomain: 'cooking',
  });
  assert.equal(second.ok, true);
  assert.equal(second.artifact?.state.hintTier, 1);
  assert.ok(!second.artifact?.explainerSegments?.[0].body.includes('Formal derivation'));
  assert.ok(second.artifact?.explainerSegments?.[0].body.includes('Intuition view'));
  assert.ok(second.artifact?.explainerSegments?.[0].analogy.toLowerCase().includes('dough'));
  assert.ok(second.artifact?.steps?.[0].detail.includes('Worked example'));

  // Idempotency: framing markers never duplicate
  const segBody = second.artifact?.explainerSegments?.[0].body || '';
  assert.equal(segBody.split(' || ').length, 2);

  const diffs = diffMalleableControls(
    { depth: 'rigorous', abstraction: 'formal', scaffoldLevel: 'cold_recall', analogyDomain: 'finance' },
    second.controls!
  );
  assert.equal(diffs.length, 4);
  assert.ok(formatMalleableSummary(second.controls!).includes('Cooking analogies'));

  // Direct buildMalleablePatchOps check
  const ops = buildMalleablePatchOps({
    topic: seed.topic,
    concepts: seed.concepts,
    explainerSegments: seed.explainerSegments,
    steps: seed.steps,
    slides: seed.slides,
    controls: second.controls!,
  });
  assert.ok(ops.some(o => o.path === '/malleableControls'));
});

test('Bridge handles malleable_controls_changed and rejects invalid enums atomically', () => {
  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];
  const prevVersion = seed.version;

  const badEvt = store.handleBridgeEvent(seed.uri, 'malleable_controls_changed', {
    depth: 'invalid-depth',
  });
  assert.equal(badEvt.ok, false);
  assert.equal(store.getArtifact(seed.id)?.version, prevVersion);

  const okEvt = store.handleBridgeEvent(seed.uri, 'malleable_controls_changed', {
    depth: 'rigorous',
    abstraction: 'formal',
    scaffoldLevel: 'worked_example',
    analogyDomain: 'software',
  });
  assert.equal(okEvt.ok, true);
  assert.equal(okEvt.toolName, 'update_malleable_controls');
  assert.equal(okEvt.artifact?.malleableControls?.analogyDomain, 'software');
  assert.ok(okEvt.summary?.includes('Software analogies'));
  assert.ok(okEvt.mcpContext?.sourceChunkId);

  const logs = store.getEventLog(seed.id);
  assert.ok(logs.some(e => e.eventType === 'malleable_controls_changed' && e.toolName === 'update_malleable_controls'));
});

test('patchArtifactSchema validates /malleableControls and rolls back invalid edits', () => {
  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];

  const bad = store.patchArtifactSchema(seed.id, [
    { op: 'replace', path: '/malleableControls/depth', value: 'impossible' },
  ]);
  assert.equal(bad.ok, false);

  const good = store.patchArtifactSchema(seed.id, [
    {
      op: 'replace',
      path: '/malleableControls',
      value: {
        depth: 'rigorous',
        abstraction: 'balanced',
        scaffoldLevel: 'hint_only',
        analogyDomain: 'sports',
      },
    },
  ]);
  assert.equal(good.ok, true);
  assert.equal(good.artifact?.malleableControls?.analogyDomain, 'sports');
});

test('renderStudyArtifactHtml embeds compact malleable control strip, error rollback, and strict CSP', () => {
  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];
  const html = renderStudyArtifactHtml(seed, { bridgeNonce: 'nonce-mal-1' });
  assert.ok(html.includes(MCP_STUDY_APPS_META_CSP));
  assert.ok(html.includes('id="malleableStrip"'));
  assert.ok(html.includes('id="malDepthGroup"'));
  assert.ok(html.includes('id="malAbsGroup"'));
  assert.ok(html.includes('id="malScafGroup"'));
  assert.ok(html.includes('id="malDomainSel"'));
  assert.ok(html.includes('malleable_controls_changed'));
  assert.ok(html.includes('pendingMalleableById'));
  assert.ok(html.includes('Cancelled by host'));
  assert.ok(html.includes('if (cur.analogyDomain === val) return;'));
  assert.ok(html.includes('Intuition'));
  assert.ok(html.includes('Rigorous'));
  assert.ok(html.includes('Cold Recall'));
});

test('updateMalleableControls synchronizes state.scaffolding and records provenance across scaffold transitions', () => {
  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];

  const hintRes = store.handleBridgeEvent(seed.id, 'request_hint', {});
  assert.equal(hintRes.ok, true);
  assert.equal(hintRes.state?.scaffolding?.hintTier, 1);

  const coldRes = store.updateMalleableControls(seed.id, { scaffoldLevel: 'cold_recall' });
  assert.equal(coldRes.ok, true);
  assert.equal(coldRes.artifact?.state.hintTier, 0);
  assert.equal(coldRes.artifact?.state.scaffolding?.hintTier, 0);
  assert.equal(coldRes.artifact?.state.scaffolding?.stage, 'initial');
  assert.equal(coldRes.artifact?.state.scaffolding?.answerWithheld, true);

  const workedRes = store.updateMalleableControls(seed.id, { scaffoldLevel: 'worked_example' });
  assert.equal(workedRes.ok, true);
  assert.equal(workedRes.artifact?.state.hintTier, 1);
  assert.equal(workedRes.artifact?.state.scaffolding?.hintTier, 1);
  assert.equal(workedRes.artifact?.state.scaffolding?.stage, 'socratic_question');

  const events = store.getEventLog(seed.id);
  const malEvt = events.find(e => e.eventType === 'malleable_controls_changed');
  assert.ok(malEvt);
  assert.ok(malEvt.provenance?.sourceChunkId);
  assert.ok(malEvt.mcpContext?.anchored);
});

test('adaptStepDetail stays within 320-char spec limit and adaptExplainerBody handles intuition + formal', () => {
  const longCore = 'A'.repeat(280);
  const adaptedStep = adaptStepDetail(longCore, {
    depth: 'rigorous',
    abstraction: 'formal',
    scaffoldLevel: 'worked_example',
    analogyDomain: 'everyday',
  }, 'B_2 = B_1 * (1 - d/100)');
  assert.ok(adaptedStep.length <= 320);
  assert.ok(adaptedStep.includes(' || Worked example (rigorous check):'));

  const mixedExplainer = adaptExplainerBody('Base concept explanation.', {
    depth: 'intuition',
    abstraction: 'formal',
    scaffoldLevel: 'hint_only',
    analogyDomain: 'everyday',
  }, 'y = k * x');
  assert.ok(mixedExplainer.includes('Intuition + Formal notation (y = k * x)'));
});

