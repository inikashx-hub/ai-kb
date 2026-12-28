import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_META_CSP,
  MCP_STUDY_TOOL_NAMES,
  STUDY_UI_ARTIFACT_TOOLS,
  buildDefaultArtifactFromInput,
  buildStudyBridgeJsonRpcRequest,
  createStudyArtifactStore,
  extractStudyArtifactIdFromUri,
  extractStudyArtifactMetaFromToolResult,
  filterStudyArtifactToolsFromBundle,
  isStudyArtifactUri,
  isStudyArtifactWidgetToolName,
  minifyStudyInlineCss,
  minifyStudyInlineJs,
  renderStudyArtifactHtml,
  validateStudyArtifactSpec,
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
    'record_memory_event',
    'get_memory_state',
    'create_contrast_artifact',
    'inspect_artifact_security',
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

  // tools/call validation and normalization
  const toolReq = validateStudyBridgeJsonRpcMessage(
    buildStudyBridgeJsonRpcRequest({
      id: 'tool-1',
      method: 'tools/call',
      nonce: 'nonce-xyz',
      params: {
        name: 'get_memory_state',
        arguments: { artifactId: 'seed-di-ratios' },
        _meta: { visibility: ['app'] },
      },
    }),
    'nonce-xyz'
  );
  assert.equal(toolReq.ok, true);
  assert.equal(toolReq.method, 'tools/call');
  assert.equal(toolReq.params?.name, 'get_memory_state');
  assert.deepEqual(toolReq.params?.arguments, { artifactId: 'seed-di-ratios' });
  assert.deepEqual((toolReq.params?._meta as { visibility?: string[] })?.visibility, ['app']);
  assert.equal(
    validateStudyBridgeJsonRpcMessage(
      buildStudyBridgeJsonRpcRequest({ method: 'tools/call', nonce: 'nonce-xyz', params: { name: 'bad name!' } }),
      'nonce-xyz'
    ).ok,
    false
  );

  // resources/read validation and normalization
  const resReq = validateStudyBridgeJsonRpcMessage(
    buildStudyBridgeJsonRpcRequest({
      id: 'res-1',
      method: 'resources/read',
      nonce: 'nonce-xyz',
      params: { uri: 'ui://study/seed-di-ratios' },
    }),
    'nonce-xyz'
  );
  assert.equal(resReq.ok, true);
  assert.equal(resReq.method, 'resources/read');
  assert.equal(resReq.params?.uri, 'ui://study/seed-di-ratios');
  assert.equal(
    validateStudyBridgeJsonRpcMessage(
      buildStudyBridgeJsonRpcRequest({ method: 'resources/read', nonce: 'nonce-xyz', params: { uri: '' } }),
      'nonce-xyz'
    ).ok,
    false
  );
  for (const badUri of ['javascript:alert(1)', 'https://evil.example/x', 'ui://study/a..b']) {
    assert.equal(
      validateStudyBridgeJsonRpcMessage(
        buildStudyBridgeJsonRpcRequest({ method: 'resources/read', nonce: 'nonce-xyz', params: { uri: badUri } }),
        'nonce-xyz'
      ).ok,
      false,
      `Expected resources/read to reject ${badUri}`
    );
  }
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
  assert.ok(html.includes('Safe Lab'));
  const rawHtml = renderStudyArtifactHtml(
    { ...created.artifact, title: 'Raw <script>alert(1)</script> Lab' },
    { bridgeNonce: 'nonce-safe-2' }
  );
  assert.ok(!rawHtml.includes('<script>alert(1)</script>'));
  assert.ok(rawHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('__MCP_UI_BRIDGE__'));
  assert.ok(html.includes('ui/spec_patched'));
  assert.ok(html.includes('tabStepsBtn'));
  assert.ok(html.includes('tabSourcesBtn'));
  assert.ok(html.includes('nonce-safe-1'));
});

test('minifyStudyInlineCss and minifyStudyInlineJs shrink HTML safely while preserving strings, regexes, and valid JS', () => {
  const css = minifyStudyInlineCss('/* comment */\n  .panel { padding: 12px; color: #fff; }\n');
  assert.equal(css, '.panel{padding:12px;color:#fff}');

  const sampleJs = [
    '// leading comment',
    'var url = "https://example.com/a//b";',
    'var re = /^Step \\d+:\\s*/i;',
    'function calc(a, b) {',
    '  /* block */',
    '  if (a === b) return -1;',
    '  return (a + b) / 2;',
    '}',
  ].join('\n');
  const minJs = minifyStudyInlineJs(sampleJs);
  assert.ok(!minJs.includes('leading comment'));
  assert.ok(!minJs.includes('block'));
  assert.ok(minJs.includes('"https://example.com/a//b"'));
  assert.ok(minJs.includes('/^Step \\d+:\\s*/i'));
  assert.doesNotThrow(() => new Function(`${minJs}; return calc(2, 4);`)());
  assert.equal(new Function(`${minJs}; return calc(2, 4);`)(), 3);

  const store = createStudyArtifactStore();
  const seed = store.listArtifacts()[0];
  const html = renderStudyArtifactHtml(seed, { bridgeNonce: 'nonce-min-1' });
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
  assert.ok(Buffer.byteLength(html, 'utf8') < 160000);
});

test('filterStudyArtifactToolsFromBundle hides interactive widget tools when visualArtifacts is false and keeps non-widget tools', () => {
  const studyDecl = { name: 'mcp__study-actions__create_study_artifact' };
  const patchDecl = { name: 'mcp__study-actions__patch_artifact_schema' };
  const backlogDecl = { name: 'mcp__study-actions__list_study_backlog' };
  const webDecl = { name: 'mcp__realtime-web-search__web_search' };
  const toolLookup = new Map([
    [studyDecl.name, { connector: { id: 'study-actions' }, tool: { name: 'create_study_artifact' } }],
    [patchDecl.name, { connector: { id: 'study-actions' }, tool: { name: 'patch_artifact_schema' } }],
    [backlogDecl.name, { connector: { id: 'study-actions' }, tool: { name: 'list_study_backlog' } }],
    [webDecl.name, { connector: { id: 'realtime-web-search' }, tool: { name: 'web_search' } }],
  ]);
  const bundle = {
    declarations: [studyDecl, patchDecl, backlogDecl, webDecl],
    toolLookup,
  };

  assert.equal(isStudyArtifactWidgetToolName('create_study_artifact'), true);
  assert.equal(isStudyArtifactWidgetToolName('list_study_backlog'), false);

  const offBundle = filterStudyArtifactToolsFromBundle(bundle, false);
  assert.deepEqual(
    offBundle.declarations.map(d => d.name),
    [backlogDecl.name, webDecl.name]
  );
  assert.equal(offBundle.toolLookup.has(studyDecl.name), false);
  assert.equal(offBundle.toolLookup.has(backlogDecl.name), true);
  assert.equal(offBundle.toolLookup.has(webDecl.name), true);

  const onBundle = filterStudyArtifactToolsFromBundle(bundle, true);
  assert.equal(onBundle.declarations.length, 4);
  assert.equal(onBundle.toolLookup.has(studyDecl.name), true);
  assert.ok(MCP_STUDY_TOOL_NAMES.includes('create_study_artifact'));
});

test('extractStudyArtifactMetaFromToolResult extracts ui://study/ URI, id, and title safely', () => {
  assert.deepEqual(
    extractStudyArtifactMetaFromToolResult({
      resourceUri: 'ui://study/ratio-lattice-1',
      artifact: { id: 'ratio-lattice-1', title: 'Ratio Lattice Visual' },
    }),
    {
      studyResourceUri: 'ui://study/ratio-lattice-1',
      studyArtifactId: 'ratio-lattice-1',
      studyArtifactTitle: 'Ratio Lattice Visual',
    }
  );
  assert.deepEqual(
    extractStudyArtifactMetaFromToolResult({
      structuredContent: {
        contrastResourceUri: 'ui://study/contrast-a-vs-b',
      },
    }),
    {
      studyResourceUri: 'ui://study/contrast-a-vs-b',
      studyArtifactId: 'contrast-a-vs-b',
    }
  );
  assert.deepEqual(extractStudyArtifactMetaFromToolResult({ resourceUri: 'ui://other/not-study' }), {});
  assert.deepEqual(extractStudyArtifactMetaFromToolResult(null), {});
});

test('Phase 14 TRL-2 P2/P3: protocol URI extraction, U+2028 render escaping, @media CSS minify spacing, seed validation, and store persistence errors', () => {
  assert.equal(isStudyArtifactUri('ui://study/a..b'), false);
  assert.equal(extractStudyArtifactIdFromUri('ui://study/a..b'), '');
  assert.equal(extractStudyArtifactIdFromUri('javascript:alert(1)'), '');
  assert.equal(extractStudyArtifactIdFromUri('seed-di-ratios'), 'seed-di-ratios');

  const storeErrors: unknown[] = [];
  const storeWithBrokenPersistence = createStudyArtifactStore({
    persistence: {
      loadState: () => {
        throw new Error('corrupt persisted snapshot');
      },
      onPersistenceError: (err) => {
        storeErrors.push(err);
      },
    },
  });
  assert.equal(storeErrors.length, 1);

  const validSeed = storeWithBrokenPersistence.listArtifacts()[0];
  const lineSepHtml = renderStudyArtifactHtml(
    { ...validSeed, title: 'Line\u2028Sep\u2029Check' },
    { bridgeNonce: 'nonce-linesep' }
  );
  assert.equal(lineSepHtml.includes('\u2028'), false);
  assert.equal(lineSepHtml.includes('\u2029'), false);

  const minMedia = minifyStudyInlineCss('@media (min-width: 600px) { div :hover { color: red; } }');
  assert.equal(minMedia, '@media (min-width:600px){div :hover{color:red}}');

  const builtWithBogusTrace = buildDefaultArtifactFromInput(
    {
      title: 'Structural Seed Guard',
      subject: 'Math',
      topic: 'Ratios',
      trace: { bogus: true } as unknown as Record<string, unknown>,
      symbolLedger: [{ bad: true }] as unknown as Array<Record<string, unknown>>,
    },
    'structural-seed-guard'
  );
  assert.equal(validateStudyArtifactSpec(builtWithBogusTrace).ok, true);
});


