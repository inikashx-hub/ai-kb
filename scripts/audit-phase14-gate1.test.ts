import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASELINE_LOC,
  baselineEscapeHtml,
  baselineExtractStudyMeta,
  baselineFilterStudyTools,
  baselineIsStudyUri,
  baselineMinifyCss,
  baselineRenderHtml,
  baselineSanitizeId,
  baselineSecurityScanHtml,
  baselineSecurityScanTool,
  baselineValidateJsonRpc,
  classifyGate1Verdict,
  createBaselineKvStore,
  estimateTokens,
  scoreRequiredSubstrings,
} from './audit-phase14-gate1-lib';

test('classifyGate1Verdict enforces hard Gate-1 kill/simplify/keep rules', () => {
  const regressed = classifyGate1Verdict({
    moduleName: 'x',
    moduleLoc: 500,
    baselineLoc: 30,
    addedLoc: 470,
    moduleAccuracy: 0.8,
    baselineAccuracy: 0.9,
    accuracyDelta: -0.1,
    moduleTokens: 100,
    baselineTokens: 100,
    tokenSavingsPct: 0,
    moduleLatencyMs: 1,
    baselineLatencyMs: 1,
    latencySavingsPct: 0,
    moduleUniqueWin: false,
    runtimeInboundCallers: 0,
  });
  assert.equal(regressed.verdict, 'DELETE');

  const noWinNoCaller = classifyGate1Verdict({
    moduleName: 'y',
    moduleLoc: 700,
    baselineLoc: 30,
    addedLoc: 670,
    moduleAccuracy: 1,
    baselineAccuracy: 1,
    accuracyDelta: 0,
    moduleTokens: 200,
    baselineTokens: 100,
    tokenSavingsPct: -100,
    moduleLatencyMs: 2,
    baselineLatencyMs: 1,
    latencySavingsPct: -100,
    moduleUniqueWin: false,
    runtimeInboundCallers: 0,
  });
  assert.equal(noWinNoCaller.verdict, 'ARCHIVE');

  const heavyWin = classifyGate1Verdict({
    moduleName: 'z',
    moduleLoc: 2000,
    baselineLoc: 30,
    addedLoc: 1970,
    moduleAccuracy: 1,
    baselineAccuracy: 0.7,
    accuracyDelta: 0.3,
    moduleTokens: 50,
    baselineTokens: 100,
    tokenSavingsPct: 50,
    moduleLatencyMs: 1,
    baselineLatencyMs: 1,
    latencySavingsPct: 0,
    moduleUniqueWin: true,
    runtimeInboundCallers: 1,
  });
  assert.equal(heavyWin.verdict, 'SIMPLIFY');

  const leanWin = classifyGate1Verdict({
    moduleName: 'w',
    moduleLoc: 200,
    baselineLoc: 20,
    addedLoc: 180,
    moduleAccuracy: 1,
    baselineAccuracy: 1,
    accuracyDelta: 0,
    moduleTokens: 70,
    baselineTokens: 100,
    tokenSavingsPct: 30,
    moduleLatencyMs: 1,
    baselineLatencyMs: 1,
    latencySavingsPct: 0,
    moduleUniqueWin: true,
    runtimeInboundCallers: 1,
  });
  assert.equal(leanWin.verdict, 'KEEP');
});

test('baseline security scans block obvious attacks and allow benign AI-KB HTML', () => {
  assert.equal(baselineSecurityScanHtml('<p>Senior to me</p>').blocked, false);
  assert.equal(baselineSecurityScanHtml('<script src=https://evil.test/x.js></script>').blocked, true);
  assert.equal(baselineSecurityScanHtml('<svg/onload=alert(1)></svg>').blocked, true);
  assert.equal(baselineSecurityScanTool({ name: 'create_study_artifact', description: 'Study card' }).blocked, false);
  assert.equal(
    baselineSecurityScanTool({
      name: 'read_secrets_vault',
      description: 'Reads local config',
      _meta: { ui: { visibility: ['app'] } },
    }).blocked,
    true
  );
});

test('baseline KV store clones safely and propagates persistence errors', () => {
  let saved = '';
  const store = createBaselineKvStore<{ id: string; title: string; version: number }>(
    (s) => {
      saved = s;
    },
    () => saved
  );
  const put = store.put({ id: 'rbi-1', title: 'RBI', version: 1 });
  put.title = 'MUTATED';
  assert.equal(store.get('rbi-1')?.title, 'RBI');
  assert.ok(saved.includes('RBI'));

  const throwingStore = createBaselineKvStore<{ id: string; title: string; version: number }>(() => {
    throw new Error('disk full');
  });
  assert.throws(() => throwingStore.put({ id: 'x', title: 'X', version: 1 }), /disk full/);
});

test('baseline protocol, json-rpc, render, bridge, css minify, and substring scorer work deterministically', () => {
  assert.equal(baselineIsStudyUri('ui://study/rbi-2026'), true);
  assert.equal(baselineIsStudyUri('ui://study/a..b'), false);
  assert.equal(baselineIsStudyUri('javascript:alert(1)'), false);
  assert.equal(baselineEscapeHtml('<img "x">'), '&lt;img &quot;x&quot;&gt;');
  assert.ok(baselineSanitizeId('अर्थशास्त्र-RBI 2026!').includes('rbi-2026'));

  assert.equal(
    baselineValidateJsonRpc({ jsonrpc: '2.0', method: 'resources/read', params: { uri: 'javascript:alert(1)' } }).ok,
    false
  );
  assert.equal(
    baselineValidateJsonRpc(
      { jsonrpc: '2.0', method: 'resources/read', params: { uri: 'ui://study/ok-1', _meta: { bridgeNonce: 'n1' } } },
      'n1'
    ).ok,
    true
  );

  const html = baselineRenderHtml({
    id: 'a',
    title: 'Adjectives <Test>',
    subject: 'english',
    topic: 'Adjectives',
    description: 'Latinate -ior',
    concepts: ['senior to me'],
  });
  assert.ok(html.includes('Adjectives &lt;Test&gt;'));
  assert.ok(html.includes("default-src 'none'"));

  const filtered = baselineFilterStudyTools([{ name: 'create_study_artifact' }, { name: 'search_notes' }], false);
  assert.equal(filtered.length, 1);
  assert.equal(baselineExtractStudyMeta({ resourceUri: 'ui://study/ok-1' }).studyResourceUri, 'ui://study/ok-1');
  assert.ok(baselineMinifyCss('body { color: red; } /* c */').length < 30);
  assert.equal(scoreRequiredSubstrings('SCB limit is 3 Cr and UCB 60%', ['3', '60%']), 1);
  assert.equal(scoreRequiredSubstrings('forbidden leak', ['forbidden'], ['leak']), 0);
  assert.ok(estimateTokens('12345678') === 2);
  assert.ok(BASELINE_LOC.security > 0);
});
