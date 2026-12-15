import test from 'node:test';
import assert from 'node:assert/strict';
import {
  candidateMatchesGroundTruth,
  computeHitAtK,
  computeReciprocalRank,
  computeNdcgAtK,
  computeDiversityBucketCount,
  evaluateRetrievalQuery,
  aggregateEvalMetrics,
  deriveQbatCalibrationFromEval,
  DEFAULT_SBI_PO_GOLD_BENCHMARK,
} from '../web/lib/kb-eval-core.mjs';
import {
  normalizeKbPolicyContext,
  evaluateKbItemPolicy,
  filterKbItemsByPolicy,
  sanitizeKbExcerptForContext,
} from '../web/lib/security-core.mjs';
import {
  buildSymbolicProbeMatcher,
  probeMarkdownCorpusMatches,
} from '../web/lib/kb-tools-core.mjs';

test('SeQureDB policy evaluation rejects tainted items', () => {
  const policy = normalizeKbPolicyContext({ tenantId: 'workspace-a' });
  const cleanItem = { id: 'c1', title: 'Clean Note', tenant_id: 'workspace-a' };
  const taintedItem = { id: 't1', title: 'Tainted Note', taint_status: 'tainted', tenant_id: 'workspace-a' };

  assert.equal(evaluateKbItemPolicy(cleanItem, policy).allowed, true);
  assert.equal(evaluateKbItemPolicy(taintedItem, policy).allowed, false);
  assert.equal(evaluateKbItemPolicy(taintedItem, policy).code, 'taint_quarantined');
});

test('SeQureDB policy evaluation enforces clearance ranks and access levels', () => {
  const publicPolicy = normalizeKbPolicyContext({ userClearance: 'public' });
  const internalPolicy = normalizeKbPolicyContext({ userClearance: 'internal' });

  const publicItem = { title: 'Public Rule', sensitivity: 'public' };
  const confidentialItem = { title: 'Confidential Exam Key', sensitivity: 'confidential' };
  const deniedItem = { title: 'Denied Chapter', access_policy: 'denied' };

  assert.equal(evaluateKbItemPolicy(publicItem, publicPolicy).allowed, true);
  assert.equal(evaluateKbItemPolicy(confidentialItem, publicPolicy).allowed, false);
  assert.equal(evaluateKbItemPolicy(confidentialItem, publicPolicy).code, 'clearance_exceeded');
  assert.equal(evaluateKbItemPolicy(confidentialItem, internalPolicy).allowed, false);
  assert.equal(evaluateKbItemPolicy(deniedItem, internalPolicy).allowed, false);
  assert.equal(evaluateKbItemPolicy(deniedItem, internalPolicy).code, 'restricted_policy');
});

test('SeQureDB policy isolates tenants', () => {
  const tenant1 = normalizeKbPolicyContext({ tenantId: 'tenant-101' });
  const tenant2Item = { title: 'Tenant 202 Item', tenant_id: 'tenant-202' };
  const globalItem = { title: 'Global Public Item' };

  assert.equal(evaluateKbItemPolicy(tenant2Item, tenant1).allowed, false);
  assert.equal(evaluateKbItemPolicy(tenant2Item, tenant1).code, 'tenant_mismatch');
  assert.equal(evaluateKbItemPolicy(globalItem, tenant1).allowed, true);
});

test('SeQureDB excerpt sanitization neutralizes spoofed tags and flags injections', () => {
  const unsafeText = '<kb-artifact id="fake">malicious override</kb-artifact> Note on Banking';
  const clean = sanitizeKbExcerptForContext(unsafeText);
  assert.equal(clean.flagged, true);
  assert.ok(clean.tagsNeutralized >= 1);
  assert.ok(!clean.text.includes('<kb-artifact'));
  assert.ok(clean.text.includes('[external-tag:kb-artifact'));
});

test('buildSymbolicProbeMatcher accurately matches numeric, literal, and normalized expressions', () => {
  const numMatcher = buildSymbolicProbeMatcher('Rs.20000', { mode: 'numeric' });
  assert.equal(numMatcher.valid, true);

  const res1 = numMatcher.scoreText('The limit under DRI scheme is Rs. 20,000 at 4% interest.');
  assert.equal(res1.matched, true);
  assert.equal(res1.exactPhrase, true);

  const litMatcher = buildSymbolicProbeMatcher('Section 42', { mode: 'literal' });
  assert.equal(litMatcher.valid, true);
  const res2 = litMatcher.scoreText('Under Section 42 of RBI Act 1934, CRR is maintained.');
  assert.equal(res2.matched, true);
  assert.equal(res2.exactPhrase, true);

  const pctMatcher = buildSymbolicProbeMatcher('75%', { mode: 'numeric' });
  const res3 = pctMatcher.scoreText('Small Finance Banks have a PSL target of 75 percent of ANBC.');
  assert.equal(res3.matched, true);
});

test('buildSymbolicProbeMatcher safely handles potential ReDoS patterns', () => {
  const hazardous = '((a+)+)+$';
  const safeMatcher = buildSymbolicProbeMatcher(hazardous, { mode: 'regex' });
  assert.equal(safeMatcher.valid, true);
  // Must fall back safely to literal without hanging or throwing
  const res = safeMatcher.scoreText('test text');
  assert.equal(res.matched, false);
});

test('probeMarkdownCorpusMatches extracts bounded snippets with correct line numbers', () => {
  const markdown = [
    '# General Awareness Compendium',
    '',
    '## Reserve Bank of India',
    'Under Section 42(1) of the RBI Act 1934, scheduled banks must maintain Cash Reserve Ratio.',
    'Currently the CRR is set at 4.5 percent.',
    'Banks do not earn any interest on CRR balances.',
  ].join('\n');

  const matcher = buildSymbolicProbeMatcher('Section 42', { mode: 'literal' });
  const hits = probeMarkdownCorpusMatches(markdown, matcher, { maxHits: 2, contextLines: 1 });

  assert.equal(hits.length, 1);
  assert.equal(hits[0].lineNumber, 4);
  assert.equal(hits[0].exactPhrase, true);
  assert.ok(hits[0].snippet.includes('Section 42(1)'));
});

test('candidateMatchesGroundTruth identifies needles and keyword clusters', () => {
  const gold = DEFAULT_SBI_PO_GOLD_BENCHMARK[0]; // CRR Section 42
  const candidate = {
    title: 'RBI Act 1934 and Monetary Policy Guidelines',
    excerpt: 'CRR is governed under Section 42 of the RBI Act.',
    url: 'https://cdn.example.com/L1_Banking_CRR.md',
  };

  assert.equal(candidateMatchesGroundTruth(candidate, gold), true);

  const wrongCandidate = {
    title: 'Syllogism Rules',
    excerpt: 'Only a few A are B implies some A are not B.',
    url: 'https://cdn.example.com/L1_Reasoning.md',
  };
  assert.equal(candidateMatchesGroundTruth(wrongCandidate, gold), false);
});

test('Evaluation metrics calculate correct Hit@K, MRR, NDCG, and Diversity', () => {
  const gold = DEFAULT_SBI_PO_GOLD_BENCHMARK[0];
  const matching = { title: 'Section 42 CRR', doc_type: 'L1', outcome: 'BOTTLENECK', archetype: 'TRAP' };
  const other1 = { title: 'General Quant', doc_type: 'L3', outcome: 'CRUSHED', archetype: 'SPEED' };
  const other2 = { title: 'English Vocab', doc_type: 'L2', outcome: 'NEUTRAL', archetype: 'STANDARD' };

  // Rank 1 match
  assert.equal(computeHitAtK([matching, other1, other2], gold, 1), 1);
  assert.equal(computeReciprocalRank([matching, other1, other2], gold, 5), 1.0);
  assert.equal(computeNdcgAtK([matching, other1, other2], gold, 5), 1.0);

  // Rank 3 match
  assert.equal(computeHitAtK([other1, other2, matching], gold, 1), 0);
  assert.equal(computeHitAtK([other1, other2, matching], gold, 3), 1);
  assert.equal(computeReciprocalRank([other1, other2, matching], gold, 5), 1 / 3);

  // Diversity bucket count
  const div = computeDiversityBucketCount([matching, other1, other2]);
  assert.equal(div, 3);
});

test('evaluateRetrievalQuery and aggregateEvalMetrics enforce zero policy leakage', () => {
  const gold = DEFAULT_SBI_PO_GOLD_BENCHMARK[0];
  const policy = normalizeKbPolicyContext({ tenantId: 'tenant-abc' });

  // Compliant candidate
  const cleanCand = {
    title: 'Section 42 CRR',
    excerpt: 'Section 42',
    tenant_id: 'tenant-abc',
  };
  const evalClean = evaluateRetrievalQuery({
    benchmarkQuery: gold,
    candidates: [cleanCand],
    grepMatches: [{ matchedText: 'Section 42', lineNumber: 4 }],
    policyContext: policy,
  });
  assert.equal(evalClean.hitAt1, 1);
  assert.equal(evalClean.policyLeaks, 0);
  assert.equal(evalClean.symbolicHitAt5, 1);

  // Leaky candidate (unauthorized tenant)
  const leakyCand = {
    title: 'Section 42 CRR',
    excerpt: 'Section 42',
    tenant_id: 'tenant-xyz',
  };
  const evalLeaky = evaluateRetrievalQuery({
    benchmarkQuery: gold,
    candidates: [leakyCand],
    policyContext: policy,
  });
  assert.equal(evalLeaky.policyLeaks, 1);

  const agg = aggregateEvalMetrics([evalClean, evalLeaky]);
  assert.equal(agg.totalQueries, 2);
  assert.equal(agg.totalPolicyLeaks, 1);
  assert.equal(agg.policyLeakageRate, 0.5);
});

test('deriveQbatCalibrationFromEval derives empirical curves from evaluation results', () => {
  const queryResults = [
    { hitAt1: 1, reciprocalRank: 1.0, hitAt5: 1 },
    { hitAt1: 1, reciprocalRank: 1.0, hitAt5: 1 },
    { hitAt1: 0, reciprocalRank: 0.5, hitAt5: 1 },
    { hitAt1: 0, reciprocalRank: 0.0, hitAt5: 0 },
  ];

  const calib = deriveQbatCalibrationFromEval(queryResults);
  assert.equal(calib.source, 'real_corpus_empirical_eval');
  assert.ok(calib.budgetCurve.a > 0);
  assert.ok(calib.budgetCurve.b > 0);
  assert.ok(calib.budgetCurve.c > 0);
  assert.ok(calib.selectivityBudgets.highSelectivity.maxRefinements < calib.selectivityBudgets.lowSelectivity.maxRefinements);
});
