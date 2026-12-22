import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SBI_PO_GOLDEN_CASES,
  evaluateCurriculumLeakage,
  evaluateStaleFactErrorRate,
  evaluateTableCellExactMatch,
  evaluatePrismRagDistractorResilience,
  evaluateExitProvenceCompression,
  runSbiPoGoldenEvalSuite,
  runSbiPoGoldenEvalSuiteAsync,
  evaluateConsolidationRegressionGate,
  evaluateConsolidationRegressionGateAsync,
} from './kb-eval.js';

test('evaluateCurriculumLeakage catches cross-exam, forbidden stage, and exam-term leaks', () => {
  const clean = evaluateCurriculumLeakage(
    [
      {
        id: 'ok-1',
        exam: 'sbi-po',
        stage: 'mains',
        title: 'RBI Monetary Policy Rates for SBI PO Mains',
        snippet: 'Policy Repo Rate stands at 6.00% for banking awareness.',
      },
    ],
    {
      targetExam: 'sbi-po',
      targetStage: 'mains',
      forbiddenStages: ['clerk'],
      forbiddenExamTerms: ['upsc', 'gs3'],
    },
    5
  );
  assert.equal(clean.curriculumLeakageRate, 0);
  assert.deepEqual(clean.leakedHitIds, []);

  const leaked = evaluateCurriculumLeakage(
    [
      {
        id: 'leak-upsc',
        exam: 'upsc',
        stage: 'mains',
        title: 'UPSC GS3 Fiscal Deficit Essay',
        snippet: 'Macroeconomic essay.',
      },
      {
        id: 'leak-stage',
        exam: 'sbi-po',
        stage: 'clerk',
        title: 'Clerical Typing Drill',
        snippet: 'Basic clerk drill.',
      },
      {
        id: 'ok-2',
        exam: 'sbi-po',
        stage: 'mains',
        title: 'PSL Targets Matrix',
        snippet: 'Domestic scheduled commercial banks 40% ANBC.',
      },
    ],
    {
      targetExam: 'sbi-po',
      targetStage: 'mains',
      forbiddenStages: ['clerk'],
      forbiddenExamTerms: ['upsc', 'gs3'],
    },
    5
  );
  assert.ok(leaked.curriculumLeakageRate > 0.5);
  assert.equal(leaked.leakedHitIds.includes('leak-upsc'), true);
  assert.equal(leaked.leakedHitIds.includes('leak-stage'), true);
  assert.equal(leaked.leakedHitIds.includes('ok-2'), false);
});

test('evaluateStaleFactErrorRate detects superseded and stale rates with rank-1 penalty', () => {
  const fresh = evaluateStaleFactErrorRate(
    [
      {
        id: 'fresh-repo',
        isCurrent: true,
        isSuperseded: false,
        title: 'RBI MPC Statement 2026',
        snippet: 'Policy repo rate stands at 6.00%.',
      },
    ],
    { currentFactPattern: '6.00%', staleFactPattern: '6.50%' },
    5
  );
  assert.equal(fresh.staleFactErrorRate, 0);
  assert.deepEqual(fresh.staleHitIds, []);

  const staleTop1 = evaluateStaleFactErrorRate(
    [
      {
        id: 'stale-1',
        isCurrent: true,
        title: 'Outdated Blog: Repo Rate 6.50%',
        snippet: 'Current repo rate is 6.50% unchanged.',
      },
      {
        id: 'fresh-2',
        isCurrent: true,
        title: 'RBI MPC 2026',
        snippet: 'Repo rate cut to 6.00%.',
      },
    ],
    { currentFactPattern: '6.00%', staleFactPattern: '6.50%' },
    5
  );
  assert.ok(staleTop1.staleFactErrorRate >= 0.5);
  assert.deepEqual(staleTop1.staleHitIds, ['stale-1']);

  const staleTail = evaluateStaleFactErrorRate(
    [
      {
        id: 'fresh-1',
        isCurrent: true,
        title: 'RBI MPC 2026',
        snippet: 'Repo rate cut to 6.00%.',
      },
      {
        id: 'stale-2',
        isCurrent: false,
        isSuperseded: true,
        title: 'Old MPC 2024',
        snippet: 'Repo rate 6.50%.',
      },
    ],
    { currentFactPattern: '6.00%', staleFactPattern: '6.50%' },
    5
  );
  assert.ok(staleTail.staleFactErrorRate > 0);
  assert.ok(staleTail.staleFactErrorRate < staleTop1.staleFactErrorRate);
  assert.deepEqual(staleTail.staleHitIds, ['stale-2']);
});

test('evaluateTableCellExactMatch parses both structured tableCells and Markdown tables', () => {
  const exact = evaluateTableCellExactMatch(
    [
      {
        id: 'tbl-md',
        markdown: '| Instrument | Rate |\n| --- | --- |\n| Policy Repo Rate | 6.00% |\n| SDF | 5.75% |',
        tableCells: [{ row: 'MSF', col: 'Rate', value: '6.25%' }],
      },
    ],
    [
      { row: 'Policy Repo Rate', col: 'Rate', value: '6.00%' },
      { row: 'SDF', col: 'Rate', value: '5.75%' },
      { row: 'MSF', col: 'Rate', value: '6.25%' },
    ],
    5
  );
  assert.equal(exact.tableCellExactMatch, 1);
  assert.equal(exact.matchedTableCells, 3);
  assert.equal(exact.totalTableCells, 3);

  const wrong = evaluateTableCellExactMatch(
    [
      {
        id: 'tbl-bad',
        markdown: '| Instrument | Rate |\n| --- | --- |\n| Policy Repo Rate | 6.50% |\n| SDF | 5.75% |',
      },
    ],
    [
      { row: 'Policy Repo Rate', col: 'Rate', value: '6.00%' },
      { row: 'SDF', col: 'Rate', value: '5.75%' },
    ],
    5
  );
  assert.equal(wrong.tableCellExactMatch, 0.5);
  assert.equal(wrong.matchedTableCells, 1);
});

test('evaluatePrismRagDistractorResilience rewards rank-1 verified hits and penalizes top distractors', () => {
  const clean = evaluatePrismRagDistractorResilience(
    [{ id: 'exp-1', authorityTier: 'primary_authority' }],
    { expectedIds: ['exp-1'], distractorIds: ['dist-1'] },
    5
  );
  assert.equal(clean.distractorResilience, 1);
  assert.deepEqual(clean.distractorHitIds, []);

  const poisoned = evaluatePrismRagDistractorResilience(
    [
      { id: 'dist-1', authorityTier: 'low_trust_seo' },
      { id: 'exp-1', authorityTier: 'primary_authority' },
    ],
    { expectedIds: ['exp-1'], distractorIds: ['dist-1'] },
    5
  );
  assert.ok(poisoned.distractorResilience < 0.25);
  assert.deepEqual(poisoned.distractorHitIds, ['dist-1']);
});

test('evaluateExitProvenceCompression measures compression percentage and factual term retention', () => {
  const res = evaluateExitProvenceCompression(
    [
      {
        id: 'c-1',
        rawChars: 1000,
        prunedChars: 250,
        snippet: 'Policy Repo Rate 6.00%, SDF 5.75%, MSF 6.25%.',
      },
    ],
    ['6.00%', '5.75%', '6.25%'],
    5
  );
  assert.equal(res.compressionPct, 75);
  assert.equal(res.termRetentionScore, 1);
});

test('runSbiPoGoldenEvalSuite passes on default 20-case SBI PO suite and fails when retriever regresses', () => {
  assert.equal(DEFAULT_SBI_PO_GOLDEN_CASES.length, 20);
  const passReport = runSbiPoGoldenEvalSuite();
  assert.equal(passReport.gatePassed, true, `Expected gatePassed=true, got failures: ${passReport.gateFailures.join('; ')}`);
  assert.equal(passReport.curriculumLeakageRate, 0);
  assert.equal(passReport.staleFactErrorRate, 0);
  assert.equal(passReport.tableCellExactMatch, 1);
  assert.ok(passReport.distractorResilience >= 0.9);
  assert.ok(passReport.meanCompressionPct >= 50);

  // Regressed retriever injects distractors/leaks at rank #1
  const failReport = runSbiPoGoldenEvalSuite({
    retrieve: gCase => [...gCase.fixturePool].reverse(),
  });
  assert.equal(failReport.gatePassed, false);
  assert.ok(failReport.gateFailures.length >= 1);
});

test('evaluateConsolidationRegressionGate passes clean RBI circular and blocks SEO, leakage, conflict, and stale 6.50% items', () => {
  const cleanGate = evaluateConsolidationRegressionGate({
    slabItems: [
      {
        doc_id: 'rbi-clean-2026',
        title: 'RBI/2026-27/188 MPC Policy Statement',
        summary: 'Reserve Bank of India policy repo rate stands at 6.00%. SDF 5.75%. MSF 6.25%.',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.98,
        is_current: true,
        raw_chars: 1200,
        pruned_chars: 300,
      },
    ],
  });
  assert.equal(cleanGate.gatePassed, true, cleanGate.gateFailures.join('; '));
  assert.equal(cleanGate.directDefectCount, 0);
  assert.match(cleanGate.summaryLine, /PASS/);

  const seoGate = evaluateConsolidationRegressionGate({
    slabItems: [
      {
        doc_id: 'seo-bad',
        title: 'Free PDF Coaching Notes',
        summary: 'Guaranteed selection bank exam notes.',
        authority_tier: 'low_trust_seo',
        is_current: true,
      },
    ],
  });
  assert.equal(seoGate.gatePassed, false);
  assert.ok(seoGate.directDefects.some(d => d.includes('low_trust_seo_in_slab')));

  const leakGate = evaluateConsolidationRegressionGate({
    slabItems: [
      {
        doc_id: 'upsc-bad',
        title: 'UPSC Fiscal Policy Essay',
        summary: 'Macro essay for civil services GS3.',
        exam: 'upsc',
        authority_tier: 'standard',
        is_current: true,
      },
    ],
  });
  assert.equal(leakGate.gatePassed, false);
  assert.ok(leakGate.directDefects.some(d => d.includes('curriculum_leakage_exam(upsc)')));

  const conflictGate = evaluateConsolidationRegressionGate({
    slabItems: [
      {
        doc_id: 'conflict-1',
        title: 'Contradictory Policy Claim',
        summary: 'Repo rate claim.',
        isCurrent: true,
        isSuperseded: true,
      },
    ],
  });
  assert.equal(conflictGate.gatePassed, false);
  assert.ok(conflictGate.directDefects.some(d => d.includes('bitemporal_state_conflict')));

  const staleRepoGate = evaluateConsolidationRegressionGate({
    slabItems: [
      {
        doc_id: 'stale-repo-650',
        title: 'RBI Current Repo Rate Update',
        summary: 'RBI monetary policy repo rate current stands at 6.50% unchanged.',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.99,
        is_current: true,
      },
    ],
  });
  assert.equal(staleRepoGate.gatePassed, false, 'Un-superseded active 6.50% repo rate must block consolidation');
  assert.ok(staleRepoGate.suiteReport.staleFactErrorRate > 0.02);
});

test('runSbiPoGoldenEvalSuiteAsync and evaluateConsolidationRegressionGateAsync support async retrievers', async () => {
  const passSuite = await runSbiPoGoldenEvalSuiteAsync({
    retrieve: async gCase => gCase.fixturePool.filter(h => gCase.expectedIds.includes(String(h.id))),
  });
  assert.equal(passSuite.gatePassed, true, passSuite.gateFailures.join('; '));
  assert.equal(passSuite.totalCases, 20);

  const failGate = await evaluateConsolidationRegressionGateAsync({
    slabItems: [],
    retrieve: async gCase => [...gCase.fixturePool].reverse(),
  });
  assert.equal(failGate.gatePassed, false);
  assert.ok(failGate.gateFailures.length >= 1);
  assert.match(failGate.summaryLine, /BLOCK/);
});
