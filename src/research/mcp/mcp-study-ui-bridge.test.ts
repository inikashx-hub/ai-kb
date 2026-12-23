import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_META_CSP,
  STUDY_UI_ARTIFACT_TOOLS,
  buildStudyBridgeJsonRpcRequest,
  createStudyArtifactStore,
  extractStudyArtifactIdFromUri,
  isStudyArtifactUri,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
} from './mcp-study-ui-bridge.js';

test('MCP Study UI tools expose _meta.ui.resourceUri and text/html;profile=mcp-app', () => {
  const names = STUDY_UI_ARTIFACT_TOOLS.map(t => t.name);
  assert.deepEqual(names, [
    'create_study_artifact',
    'update_artifact_state',
    'grade_interaction',
    'patch_artifact_schema',
    'compute_step_trace',
    'update_malleable_controls',
    'plan_study_pedagogy',
    'escalate_scaffolding',
    'verify_study_artifact',
  ]);
  for (const tool of STUDY_UI_ARTIFACT_TOOLS) {
    assert.ok(isStudyArtifactUri(tool._meta.ui.resourceUri));
    assert.equal(tool._meta.ui.mimeType, MCP_APP_HTML_MIME);
  }
  assert.equal(extractStudyArtifactIdFromUri('ui://study/seed-di-ratios'), 'seed-di-ratios');
  assert.equal(isStudyArtifactUri('ui://ai-kb/study-radar'), false);
  assert.equal(isStudyArtifactUri('javascript:alert(1)'), false);
});

test('StudyArtifactStore creates artifacts, updates state, grades answers, and handles all 4 bridge events', () => {
  const store = createStudyArtifactStore();
  const initial = store.listArtifacts();
  assert.ok(initial.length >= 1);
  assert.equal(initial[0].uri, 'ui://study/seed-di-ratios');

  const created = store.createArtifact({
    title: 'Eigenvalue Scaling Lab',
    subject: 'Linear Algebra',
    topic: 'Eigenvalues',
    correctOptionId: 'b',
  });
  assert.equal(created.resourceUri, 'ui://study/eigenvalue-scaling-lab');
  assert.equal(created.mimeType, MCP_APP_HTML_MIME);
  assert.equal(created._meta.ui.resourceUri, created.resourceUri);

  // Event 1: node_clicked
  const nodeEvt = store.handleBridgeEvent(created.resourceUri, 'node_clicked', { nodeId: 'mechanism' });
  assert.equal(nodeEvt.ok, true);
  assert.equal(nodeEvt.toolName, 'update_artifact_state');
  assert.equal(nodeEvt.state?.selectedNodeId, 'mechanism');

  // Event 2: parameter_changed
  const paramEvt = store.handleBridgeEvent(created.resourceUri, 'parameter_changed', { key: 'scale', value: 7 });
  assert.equal(paramEvt.ok, true);
  assert.equal(paramEvt.state?.parameters.scale, 7);

  // Event 3: request_hint
  const hintEvt = store.handleBridgeEvent(created.resourceUri, 'request_hint', {});
  assert.equal(hintEvt.ok, true);
  assert.equal(hintEvt.state?.hintTier, 1);
  assert.ok(typeof hintEvt.hint === 'string' && hintEvt.hint.length > 5);

  // Event 4: answer_submitted (wrong then right)
  const wrongEvt = store.handleBridgeEvent(created.resourceUri, 'answer_submitted', { selectedOptionId: 'a' });
  assert.equal(wrongEvt.ok, true);
  assert.equal(wrongEvt.toolName, 'grade_interaction');
  assert.equal(wrongEvt.grade?.correct, false);
  assert.equal(wrongEvt.grade?.streak, 0);

  const rightEvt = store.handleBridgeEvent(created.resourceUri, 'answer_submitted', { selectedOptionId: 'b' });
  assert.equal(rightEvt.ok, true);
  assert.equal(rightEvt.grade?.correct, true);
  assert.equal(rightEvt.grade?.score, 1);
  assert.equal(rightEvt.grade?.streak, 1);
  assert.ok((rightEvt.grade?.glows.length || 0) > 0);

  const logs = store.getEventLog(created.resourceUri);
  assert.ok(logs.length >= 5);
});

test('validateStudyBridgeJsonRpcMessage enforces JSON-RPC 2.0, nonce, method allowlist, and event types', () => {
  const validReq = buildStudyBridgeJsonRpcRequest({
    id: 'req-1',
    method: 'ui/event',
    nonce: 'nonce-xyz',
    params: {
      artifactId: 'seed-di-ratios',
      resourceUri: 'ui://study/seed-di-ratios',
      eventType: 'node_clicked',
      payload: { nodeId: 'rise' },
    },
  });
  const okRes = validateStudyBridgeJsonRpcMessage(validReq, 'nonce-xyz');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.method, 'ui/event');
  assert.equal(okRes.eventType, 'node_clicked');

  assert.equal(validateStudyBridgeJsonRpcMessage(validReq, 'wrong-nonce').ok, false);
  assert.equal(
    validateStudyBridgeJsonRpcMessage({ jsonrpc: '1.0', method: 'ui/event', params: { _meta: { bridgeNonce: 'nonce-xyz' } } }, 'nonce-xyz').ok,
    false
  );
  assert.equal(
    validateStudyBridgeJsonRpcMessage(
      buildStudyBridgeJsonRpcRequest({ method: 'ui/event', nonce: 'nonce-xyz', params: { eventType: 'unknown_event' } }),
      'nonce-xyz'
    ).ok,
    false
  );
  assert.equal(
    validateStudyBridgeJsonRpcMessage(
      { jsonrpc: '2.0', id: 2, method: 'eval/execute', params: { _meta: { bridgeNonce: 'nonce-xyz' } } },
      'nonce-xyz'
    ).ok,
    false
  );
});

test('renderStudyArtifactHtml enforces strict CSP and escapes script injection', () => {
  const store = createStudyArtifactStore();
  const created = store.createArtifact({
    title: 'Safe <script>alert(1)</script> Lab',
    topic: 'Security',
  });
  const html = renderStudyArtifactHtml(created.artifact, { bridgeNonce: 'nonce-safe-1' });
  assert.ok(html.includes(MCP_STUDY_APPS_META_CSP));
  assert.ok(!html.includes('frame-ancestors'));
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('__MCP_UI_BRIDGE__'));
  assert.ok(html.includes('ui/spec_patched'));
  assert.ok(html.includes('tabStepsBtn'));
  assert.ok(html.includes('tabSourcesBtn'));
  assert.ok(html.includes('nonce-safe-1'));
});
