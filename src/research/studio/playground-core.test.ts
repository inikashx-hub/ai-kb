import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYGROUND_ARXIV_PAPERS,
  PLAYGROUND_MODELS,
  PLAYGROUND_TEMPLATES,
  analyzeThinkingTrajectory,
  auditCiteGuardSentences,
  buildCacheSafeBlockLayout,
  computeStedSimilarity,
  evaluateGroundedCacheGates,
  evaluatePeemHeuristic,
  exportInteractionsSdkCode,
  filterContextConformal,
  normalizeThinkingLevelForModel,
  orderEvidenceCacheWeaver,
  validateJsonAgainstSimpleSchema,
  type GroundedCacheEntry,
  type PlaygroundEvidenceChunk,
} from './playground-core';

const SAMPLE_CHUNKS: PlaygroundEvidenceChunk[] = [
  {
    id: 'eng-mod',
    title: 'Compound Modifiers & Linking Verbs',
    subject: 'English',
    text: 'Numerical compound modifiers before nouns stay singular like three-year window. Linking verbs like remained take adjective complements such as skeptical.',
    sourceVersion: 'v1',
  },
  {
    id: 'quant-ds',
    title: 'Data Sufficiency Radical Edge Traps',
    subject: 'Quant',
    text: 'Always test zero as a valid non-negative integer edge value under square root constraints in Data Sufficiency before concluding insufficiency.',
    sourceVersion: 'v1',
  },
  {
    id: 'geo-parks',
    title: 'National Parks Static GK',
    subject: 'General Awareness',
    text: 'Jim Corbett National Park in Uttarakhand was established in 1936 and later renamed for wildlife conservation.',
    sourceVersion: 'v1',
  },
  {
    id: 'rbi-cbdc',
    title: 'CBDC Digital Rupee vs UPI',
    subject: 'Banking',
    text: 'UPI transfers commercial bank money between deposits while CBDC e-Rupee is sovereign legal tender on the central bank balance sheet.',
    sourceVersion: 'v1',
  },
];

test('catalog exposes 8 verified arXiv papers and valid Interactions API models', () => {
  assert.equal(PLAYGROUND_ARXIV_PAPERS.length, 8);
  for (const paper of PLAYGROUND_ARXIV_PAPERS) {
    assert.match(paper.id, /^arXiv:\d{4}\.\d{5}$/);
    assert.match(paper.url, /^https:\/\/arxiv\.org\/abs\//);
  }
  assert.ok(PLAYGROUND_MODELS.some((m) => m.id === 'gemini-helium' && m.tier === 'standard'));
  assert.equal(normalizeThinkingLevelForModel('gemini-4-neon', 'minimal'), 'high');
  assert.equal(normalizeThinkingLevelForModel('gemini-helium', 'xhigh'), 'xhigh');
});

test('filterContextConformal prunes irrelevant chunks while honoring target recall', () => {
  const high = filterContextConformal('compound modifiers linking verbs skeptical', SAMPLE_CHUNKS, 0.95);
  const tight = filterContextConformal('compound modifiers linking verbs skeptical', SAMPLE_CHUNKS, 0.5);

  assert.ok(tight.retained.length >= 1);
  assert.equal(tight.retained[0].id, 'eng-mod');
  assert.ok(tight.retained.length <= high.retained.length);
  assert.ok(tight.tokensRetained <= high.tokensRetained);
  assert.equal(tight.alpha, 0.5);
});

test('orderEvidenceCacheWeaver pins shared prefix sequence ahead of tail', () => {
  const recent = [
    ['rbi-cbdc', 'eng-mod', 'quant-ds'],
    ['rbi-cbdc', 'eng-mod', 'geo-parks'],
  ];
  const res = orderEvidenceCacheWeaver(SAMPLE_CHUNKS, recent);
  assert.equal(res.ordered[0].id, 'rbi-cbdc');
  assert.equal(res.ordered[1].id, 'eng-mod');
  assert.equal(res.ordered[2].id, 'geo-parks');
  assert.equal(res.sharedPrefixCount, 3);
  assert.ok(res.estimatedPrefixReusePct > 0);
  assert.ok(res.estimatedTtftSavingPct > 0);
  assert.equal(res.reordered, true);
});

test('evaluateGroundedCacheGates requires all 4 gates to pass', () => {
  const entry: GroundedCacheEntry = {
    key: 'k1',
    query: 'Explain compound modifiers and linking verbs',
    evidenceIds: ['eng-mod'],
    sourceVersion: 'v1',
    responseText: 'Compound modifiers before nouns stay singular and linking verbs like remained take skeptical.',
    model: 'gemini-helium',
    thinkingLevel: 'medium',
    createdAt: '2026-12-21T00:00:00Z',
  };

  const pass = evaluateGroundedCacheGates(
    entry,
    'Explain compound modifiers and linking verbs',
    [SAMPLE_CHUNKS[0]],
    'v1'
  );
  assert.equal(pass.safeToReuse, true);
  assert.equal(pass.passedCount, 4);

  const stale = evaluateGroundedCacheGates(
    entry,
    'Explain compound modifiers and linking verbs',
    [SAMPLE_CHUNKS[0]],
    'v2'
  );
  assert.equal(stale.safeToReuse, false);
  assert.equal(stale.gates.find((g) => g.gate === 'source_version')?.passed, false);

  const miss = evaluateGroundedCacheGates(null, 'anything', [SAMPLE_CHUNKS[0]], 'v1');
  assert.equal(miss.safeToReuse, false);
  assert.equal(miss.passedCount, 0);
});

test('auditCiteGuardSentences distinguishes grounded, weak, and unsupported claims', () => {
  const groundedResp =
    'Numerical compound modifiers before nouns stay singular like three-year window [eng-mod]. Linking verbs like remained take adjective complements such as skeptical [eng-mod].';
  const good = auditCiteGuardSentences(groundedResp, [SAMPLE_CHUNKS[0]]);
  assert.equal(good.action, 'accept');
  assert.equal(good.groundedPct, 100);

  const badResp =
    'Quantum entanglement enables instantaneous galactic teleportation across distant black holes. Martian colonies harvest crystalline nitrogen each winter solstice.';
  const bad = auditCiteGuardSentences(badResp, [SAMPLE_CHUNKS[0]]);
  assert.equal(bad.action, 'abstain');
  assert.ok(bad.abstainCount >= 1);
});

test('evaluatePeemHeuristic returns 9 rubric axes across prompt and response groups', () => {
  const tpl = PLAYGROUND_TEMPLATES[0];
  const report = evaluatePeemHeuristic(tpl.prompt, tpl.sampleOutput, SAMPLE_CHUNKS, tpl.systemInstruction);
  assert.equal(report.axes.length, 9);
  assert.equal(report.axes.filter((a) => a.group === 'prompt').length, 3);
  assert.equal(report.axes.filter((a) => a.group === 'response').length, 6);
  assert.ok(report.overallScore >= 1 && report.overallScore <= 5);
  assert.equal(report.weakestAxes.length, 3);
});

test('computeStedSimilarity handles reordered keys and type equivalence', () => {
  const a = JSON.stringify({ title: 'Trap', count: 3, tags: ['english', 'grammar'] });
  const b = JSON.stringify({ tags: ['english', 'grammar'], count: '3', title: 'Trap' });
  const res = computeStedSimilarity(a, b);
  assert.equal(res.validLeft, true);
  assert.equal(res.validRight, true);
  assert.ok(res.consistencyPct >= 95);

  const mismatched = computeStedSimilarity(a, JSON.stringify({ title: 'Different', extra: true }));
  assert.ok(mismatched.consistencyPct < res.consistencyPct);
});

test('validateJsonAgainstSimpleSchema catches missing required fields and wrong types', () => {
  const schema = PLAYGROUND_TEMPLATES[1].jsonSchemaText;
  const ok = validateJsonAgainstSimpleSchema(PLAYGROUND_TEMPLATES[1].sampleOutput, schema);
  assert.equal(ok.validJson, true);
  assert.equal(ok.schemaValid, true);
  assert.equal(ok.issues.length, 0);

  const broken = validateJsonAgainstSimpleSchema('{"deck_title": 123}', schema);
  assert.equal(broken.validJson, true);
  assert.equal(broken.schemaValid, false);
  assert.ok(broken.issues.length >= 2);
});

test('analyzeThinkingTrajectory flags negative flips and recommends optimal budget', () => {
  const trajectory = analyzeThinkingTrajectory([
    { runId: 'r1', label: 'A', thinkingLevel: 'low', responseText: 'good', outputTokensEst: 120, peemScore: 4.3, groundedPct: 90, latencyMs: 420 },
    { runId: 'r2', label: 'B', thinkingLevel: 'high', responseText: 'rambling', outputTokensEst: 640, peemScore: 3.7, groundedPct: 60, latencyMs: 1850 },
  ]);
  assert.equal(trajectory.overthinkingDetected, true);
  assert.equal(trajectory.recommendedLevel, 'low');
  assert.equal(trajectory.flips[0].kind, 'negative');
});

test('buildCacheSafeBlockLayout and exportInteractionsSdkCode follow Interactions API rules', () => {
  const layout = buildCacheSafeBlockLayout({
    systemInstruction: 'You are an evidence-grounded study mentor.',
    structuredOutput: true,
    jsonSchemaText: '{"type":"object","properties":{"a":{"type":"string"}}}',
    evidence: [SAMPLE_CHUNKS[0]],
    prompt: 'Explain modifiers.',
  });
  assert.equal(layout.blocks[0].role, 'system_instruction');
  assert.equal(layout.blocks[layout.blocks.length - 1].role, 'user_suffix');
  assert.ok(layout.staticPrefixTokens > 0);

  const tsCode = exportInteractionsSdkCode(
    {
      id: 'c1',
      name: 'Demo',
      model: 'gemini-helium',
      thinkingLevel: 'medium',
      systemInstruction: 'Be concise.',
      prompt: 'List traps.',
      structuredOutput: false,
      jsonSchemaText: '',
      targetRecall: 0.9,
      evidence: [SAMPLE_CHUNKS[0]],
    },
    'typescript'
  );
  assert.ok(tsCode.includes('ai.interactions.create'));
  assert.ok(tsCode.includes('store: false'));
  assert.ok(tsCode.includes('thinking_level: "medium"'));
  assert.ok(!tsCode.includes('temperature:'));
});
