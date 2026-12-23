import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDY_TRACE_DOMAINS,
  computeStepTrace,
  interpolateTraceFrame,
  validateStudyExecutionTrace,
} from './mcp-study-trace.js';
import { validateStudyArtifactSpec } from './mcp-study-schema.js';
import {
  MCP_STUDY_APPS_META_CSP,
  STUDY_BRIDGE_EVENT_TYPES,
  STUDY_UI_ARTIFACT_TOOLS,
  buildStudyBridgeJsonRpcRequest,
  createStudyArtifactStore,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
} from './mcp-study-ui-bridge.js';

test('Deterministic trace solvers produce valid { step, state, diff, annotation } snapshots across all 4 domains', () => {
  for (const domain of STUDY_TRACE_DOMAINS) {
    const tr = computeStepTrace({ domain, nowIso: '2026-12-22T00:00:00.000Z' });
    assert.equal(tr.domain, domain);
    assert.equal(validateStudyExecutionTrace(tr).ok, true);
    assert.equal(tr.totalSteps, tr.snapshots.length);
    assert.ok(tr.snapshots.length >= 3);
    for (const snap of tr.snapshots) {
      assert.equal(typeof snap.step, 'number');
      assert.ok(snap.state && typeof snap.state === 'object');
      assert.ok(Array.isArray(snap.diff));
      assert.ok(snap.annotation.length > 5);
    }
  }

  // Exact numeric verification for successive_percent (+20%, -20%)
  const pct = computeStepTrace({
    domain: 'successive_percent',
    parameters: { base: 100, markupPct: 20, discountPct: 20 },
  });
  assert.equal(pct.snapshots[0].state.value, 100);
  assert.equal(pct.snapshots[1].state.value, 120);
  assert.equal(pct.snapshots[2].state.value, 96);
  assert.equal(pct.snapshots[3].state.netPct, -4);
  assert.equal(pct.snapshots[3].state.verified, true);
  assert.ok(pct.snapshots[1].diff.some(d => d.key === 'value' && d.delta === 20));
  assert.ok(pct.snapshots[2].diff.some(d => d.key === 'value' && d.delta === -24));

  // Binary search finds target deterministically
  const bs = computeStepTrace({
    domain: 'binary_search',
    array: [2, 8, 14, 21, 35, 44, 60],
    target: 44,
  });
  assert.equal(bs.snapshots[bs.snapshots.length - 1].state.found, true);
  assert.equal(bs.snapshots[bs.snapshots.length - 1].state.midVal, 44);

  // Gradient descent strictly reduces loss
  const gd = computeStepTrace({
    domain: 'gradient_descent',
    parameters: { x0: 10, target: 2, lr: 0.25, iterations: 5 },
  });
  assert.ok((gd.snapshots[5].state.loss as number) < (gd.snapshots[0].state.loss as number));

  // Compound growth compounds properly
  const cg = computeStepTrace({
    domain: 'compound_growth',
    parameters: { principal: 1000, ratePct: 10, periods: 2 },
  });
  assert.equal(cg.snapshots[2].state.balance, 1210);
});

test('interpolateTraceFrame smoothly interpolates numeric state purely client-side', () => {
  const tr = computeStepTrace({
    domain: 'successive_percent',
    parameters: { base: 100, markupPct: 20, discountPct: 20 },
  });
  const mid01 = interpolateTraceFrame(tr.snapshots, 0.5);
  assert.equal(mid01.fromStep, 0);
  assert.equal(mid01.toStep, 1);
  assert.equal(mid01.alpha, 0.5);
  assert.equal(mid01.numericState.value, 110);
  assert.equal(mid01.numericState.netPct, 10);

  const mid12 = interpolateTraceFrame(tr.snapshots, 1.25);
  assert.equal(mid12.numericState.value, 114); // 120 + 0.25 * (96 - 120)

  const clampedHigh = interpolateTraceFrame(tr.snapshots, 99);
  assert.equal(clampedHigh.position, tr.snapshots.length - 1);
  assert.equal(clampedHigh.numericState.value, 96);
});

test('Seed artifact bundles trace, compute_step_trace tool updates trace, parameter_changed refreshes trace, and trace_scrubbed syncs views', () => {
  assert.ok(STUDY_UI_ARTIFACT_TOOLS.some(t => t.name === 'compute_step_trace'));
  assert.ok(STUDY_BRIDGE_EVENT_TYPES.includes('trace_scrubbed'));
  const req = buildStudyBridgeJsonRpcRequest({
    method: 'ui/event',
    nonce: 'nonce-t5',
    params: { eventType: 'trace_scrubbed', payload: { stepIndex: 2, position: 2 } },
  });
  assert.equal(validateStudyBridgeJsonRpcMessage(req, 'nonce-t5').ok, true);

  const store = createStudyArtifactStore();
  const uri = 'ui://study/seed-di-ratios';
  const seed = store.getArtifact(uri);
  assert.ok(seed);
  assert.equal(validateStudyArtifactSpec(seed).ok, true);
  assert.ok(seed.trace && seed.trace.snapshots.length === 4);
  assert.equal(seed.state.activeTraceStep, 0);

  // parameter_changed automatically refreshes bundled successive_percent trace
  const paramEvt = store.handleBridgeEvent(uri, 'parameter_changed', { key: 'markupPct', value: 50 });
  assert.equal(paramEvt.ok, true);
  assert.equal(paramEvt.artifact?.trace?.snapshots[1].state.value, 150);
  assert.equal(paramEvt.artifact?.trace?.snapshots[2].state.value, 120);

  // trace_scrubbed updates activeTraceStep & cross-highlights concept
  const scrubEvt = store.handleBridgeEvent(uri, 'trace_scrubbed', { stepIndex: 2, position: 2 });
  assert.equal(scrubEvt.ok, true);
  assert.equal(scrubEvt.state?.activeTraceStep, 2);
  assert.equal(scrubEvt.state?.selectedNodeId, 'drop');

  // computeStepTrace commits a new domain trace onto the artifact, bumps version, and logs compute_step_trace
  const versionBeforeTrace = store.getArtifact(uri)!.version;
  const computed = store.computeStepTrace({
    artifactId: uri,
    domain: 'binary_search',
    target: 58,
    commit: true,
  });
  assert.equal(computed.ok, true);
  assert.equal(computed.trace?.domain, 'binary_search');
  assert.equal(store.getArtifact(uri)?.trace?.domain, 'binary_search');
  assert.equal(store.getArtifact(uri)?.version, versionBeforeTrace + 1);
  assert.ok(store.getEventLog(uri).some(e => e.toolName === 'compute_step_trace'));

  // parameter_changed refreshes non-successive_percent traces (e.g., gradient_descent)
  const gdCommitted = store.computeStepTrace({
    artifactId: uri,
    domain: 'gradient_descent',
    parameters: { x0: 8, target: 2, lr: 0.2, iterations: 4 },
    commit: true,
  });
  assert.equal(gdCommitted.ok, true);
  const gdUpdated = store.handleBridgeEvent(uri, 'parameter_changed', { key: 'lr', value: 0.4 });
  assert.equal(gdUpdated.ok, true);
  assert.equal(gdUpdated.artifact?.trace?.domain, 'gradient_descent');
  assert.equal(gdUpdated.artifact?.trace?.parameters.lr, 0.4);

  // Rejects unknown domain cleanly
  const bad = store.computeStepTrace({ domain: 'not_a_solver' });
  assert.equal(bad.ok, false);
});

test('patchArtifactSchema validates /trace atomically and rejects malformed trace payloads', () => {
  const store = createStudyArtifactStore();
  const uri = 'ui://study/seed-di-ratios';
  const before = store.getArtifact(uri)!;
  const v0 = before.version;

  const customTrace = computeStepTrace({
    domain: 'compound_growth',
    parameters: { principal: 500, ratePct: 12, periods: 3 },
  });
  const okPatch = store.patchArtifactSchema(uri, [
    { op: 'replace', path: '/trace', value: customTrace },
  ]);
  assert.equal(okPatch.ok, true);
  assert.equal(okPatch.artifact?.version, v0 + 1);
  assert.equal(okPatch.artifact?.trace?.domain, 'compound_growth');

  const badPatch = store.patchArtifactSchema(uri, [
    { op: 'replace', path: '/trace', value: { id: '', domain: 'bad', snapshots: [] } },
  ]);
  assert.equal(badPatch.ok, false);
  assert.equal(store.getArtifact(uri)?.version, v0 + 1);
});

test('renderStudyArtifactHtml renders scrubbable backend-free trace player with strict CSP', () => {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('ui://study/seed-di-ratios');
  assert.ok(seed);
  const html = renderStudyArtifactHtml(seed, { bridgeNonce: 'nonce-step5-html' });
  for (const id of [
    'traceCard',
    'traceTitle',
    'traceDomainTag',
    'traceStepBadge',
    'traceScrubRange',
    'traceResetBtn',
    'traceSpeedSel',
    'traceBars',
    'traceStateGrid',
    'traceDiffRow',
    'traceAnnotation',
    'traceFormula',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing id="${id}" in rendered HTML`);
  }
  assert.ok(html.includes('requestAnimationFrame'));
  assert.ok(html.includes(MCP_STUDY_APPS_META_CSP));
  assert.ok(html.includes("connect-src 'none'"));
  assert.equal(html.includes('frame-ancestors'), false);
});
