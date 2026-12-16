import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  allocateSearchAndContextBudgets,
  bm25fScore,
  buildFlixShardIndex,
  buildMuveraProjectionTables,
  buildQueryMuveraFDE,
  classifyQueryGranularityIntent,
  createPersistentSequence,
  createPersistentThunkPool,
  createRopeStore,
  createSnapshotIterator,
  detectCrossSourceContradictions,
  encodeSparseFde,
  evaluateEarlyProbingTermination,
  evaluateRetrievalHitRate,
  extractQueryHardnessFeatures,
  fromArrayToRope,
  packBinarySignWords,
  queryFlixShard,
  ropeToArray,
  rrfFuseCandidates,
  runQbatCalibration,
  scoreChamferMultiVec,
  scoreGroundedAnswerCoverage,
  selectDiverseCandidates,
  siftMaxScoreBatch,
  stitchCoherentDocumentUnits,
  tokenizeQuery,
  dotSparseFde,
  buildCalibrationSampleWorkload,
  evaluateNemoriPredictionError,
  consolidateLightMemSleepCycle,
  planProactMemForgetting,
  filterMemoryEntriesWithNemori,
  createKnowledgeGraphStore,
} from './index.js';

test('Data domain: HashRope & TransientSeq maintain immutable structural snapshots', () => {
  const store = createRopeStore();
  const rootA = fromArrayToRope(store, ['step-1', 'step-2']);
  const rootB = fromArrayToRope(store, ['step-1', 'step-2', 'step-3']);
  assert.deepEqual(ropeToArray(store, rootA), ['step-1', 'step-2']);
  assert.deepEqual(ropeToArray(store, rootB), ['step-1', 'step-2', 'step-3']);

  const seq = createPersistentSequence(['alpha', 'beta']);
  const it = createSnapshotIterator(seq.toArray(), { snapshotSeq: 3, reverse: true });
  assert.equal(it.snapshotSeq, 3);
  assert.deepEqual(it.toArray(), ['beta', 'alpha']);
});

test('Data domain: PersistentThunk & KB Eval metrics compute deterministic outputs', async () => {
  const pool = createPersistentThunkPool({ maxEntries: 8 });
  let calls = 0;
  const a = await pool.resolveOffload({
    contentKey: 'search:rbi-circular',
    byteWeight: 120,
    saveFn: () => {
      calls++;
      return { ok: true };
    },
  });
  const b = await pool.resolveOffload({
    contentKey: 'search:rbi-circular',
    byteWeight: 120,
    saveFn: () => {
      calls++;
      return { ok: false };
    },
  });
  assert.equal(calls, 1);
  assert.equal(a.hit, false);
  assert.equal(b.hit, true);
  assert.equal(a.value.ok, true);
  assert.equal(b.value.ok, true);

  const hit = evaluateRetrievalHitRate(['d1', 'd2'], ['d3', 'd2', 'd1'], 2);
  assert.equal(hit.recallAtK, 0.5);
  assert.equal(hit.mrr, 0.5);
  assert.equal(hit.matchedCount, 1);

  const cov = scoreGroundedAnswerCoverage({
    answerText: 'RBI repo rate stands at 6.50% with SDF at 6.25%.',
    sourceSnippets: ['Under RBI policy, the repo rate stands at 6.50% and SDF at 6.25%.'],
  });
  assert.equal(cov.grounded, true);
  assert.ok(cov.overlapRatio >= 0.5);
});

test('Data domain: Search lexical, FliX, MUVERA FDE, SiftMax, RRF, and CDU pipeline agree', () => {
  const q = tokenizeQuery('rbi slr crr ratio 4.5%');
  assert.ok(q.origTokens.includes('rbi'));
  assert.ok(q.origTokens.includes('slr'));
  assert.ok(q.synTokens.includes('liquidity'));

  const itemA = {
    url: 'https://kb.test/a.md',
    doc_id: 'doc-a',
    part_idx: 1,
    total_parts: 2,
    subject: 'ga',
    kind: 'topic_rollup',
    outcome: 'BOTTLENECK',
    title: 'RBI Monetary Policy Ratios (CRR & SLR)',
    summary: 'CRR is 4.5% and SLR is 18% under RBI guidelines.',
    questions: ['What is current RBI CRR and SLR ratio?'],
    keywords: ['rbi', 'crr', 'slr'],
  };
  const itemB = {
    url: 'https://kb.test/a-p2.md',
    doc_id: 'doc-a#part2',
    part_idx: 2,
    total_parts: 2,
    subject: 'ga',
    kind: 'session_digest',
    outcome: 'SPEED_DRILL',
    title: 'RBI Monetary Policy Ratios [Part 2/2]',
    summary: 'SDF stands at 6.25% and MSF at 6.75%.',
    questions: ['What is SDF rate?'],
    keywords: ['rbi', 'sdf', 'msf'],
  };

  const bmA = bm25fScore(itemA, q, 'rbi slr crr ratio 4.5%', { rbi: 2.1, slr: 2.4, crr: 2.4 }, 20);
  assert.ok(bmA.score > 0);

  const flixShard = { items: [itemA, itemB] };
  buildFlixShardIndex(flixShard);
  const flixRes = queryFlixShard(flixShard, { qTokObj: q, rawQ: 'rbi slr' });
  assert.ok(flixRes);
  assert.equal(flixRes!.lexMatchMask.test(0), true);

  const tables = buildMuveraProjectionTables({ mrl_dim: 16, reps: 2, ksim: 2, proj: 4, seed: 42 });
  const vA = new Float32Array(16).map((_, i) => (i % 2 === 0 ? 0.5 : -0.25));
  const vQ = new Float32Array(16).map((_, i) => (i % 2 === 0 ? 0.5 : -0.25));
  const fq = buildQueryMuveraFDE([vQ], tables);
  const sp = encodeSparseFde(fq, 8);
  assert.ok(dotSparseFde(fq, sp) > 0);

  const batchOut = siftMaxScoreBatch(
    [
      {
        it: itemA,
        bm: bmA.score,
        docVecs: [{ f: 'concept', o: 'BOTTLENECK', d: vA, b1: packBinarySignWords(vA) }],
      },
      {
        it: itemB,
        bm: 0.2,
        docVecs: [{ f: 'trap', o: 'SPEED_DRILL', d: vA, b1: packBinarySignWords(vA) }],
      },
    ],
    { queryVecs: [vQ], qSignWords: [packBinarySignWords(vQ)], dim: 16 }
  );
  assert.equal(batchOut.scored.length, 2);
  assert.ok(scoreChamferMultiVec([vQ], [{ f: 'concept', d: vA }]).chamfer > 0.9);

  const fused = rrfFuseCandidates(
    batchOut.scored.map(s => ({ ...s, hits: [], matchedQs: [] })),
    true,
    { query: 'rbi slr crr concept', hierarchyPrior: classifyQueryGranularityIntent('rbi slr concept') }
  );
  const diverse = selectDiverseCandidates(fused, { maxSelect: 2 });
  assert.equal(diverse.length, 2);
  const cdus = stitchCoherentDocumentUnits(diverse, fused, { maxUnits: 2 });
  assert.ok(cdus.length >= 1);

  const conflicts = detectCrossSourceContradictions(
    [
      { id: 's1', title: '2024 Note', date: '2024-01-01', text: 'RBI repo rate limit stands at 6.50% for commercial banks.' },
      { id: 's2', title: '2025 Note', date: '2025-04-01', text: 'RBI repo rate limit stands at 6.00% for commercial banks.' },
    ],
    'RBI repo rate commercial banks'
  );
  assert.equal(conflicts.length, 1);
});

test('Data domain: QBAT query hardness allocation, early termination, and calibration agree', () => {
  const features = extractQueryHardnessFeatures({ distances: [0.1, 0.4, 0.6, 0.7, 0.9, 1.0] });
  assert.equal(features.valid, true);
  const alloc = allocateSearchAndContextBudgets({ features, role: 'search' });
  assert.ok(alloc.searchBudget.maxTopics >= alloc.searchBudget.minTopics);

  const stop = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: 18,
    nonZeroExactCount: 16,
    topKCutoff: 12,
    kthScore: 0.72,
    top1Score: 0.91,
    maxRemainingUpper: 0.725,
    remainingCount: 20,
  });
  assert.equal(stop.shouldTerminate, true);

  const workload = buildCalibrationSampleWorkload({ topicCount: 8, sampleSize: 16 });
  const cal = runQbatCalibration({ samples: workload.samples, budgetLevels: workload.budgetLevels });
  assert.equal(cal.ok, true);
});

test('Data domain: Nemori predict-calibrate, LightMem sleep consolidation, and ProactMem forgetting work end-to-end', () => {
  const existing = [
    {
      episodeId: 'ep-1',
      sourceKind: 'tracker',
      title: 'Quant Ratio Drill',
      summary: 'Completed quant ratio practice set with 65% accuracy',
      entityKeys: ['topic:quant'],
      outcomeTag: 'moderate',
      metricValue: 65,
      taintStatus: 'approved',
    },
  ];
  const redundant = evaluateNemoriPredictionError({
    candidateEpisode: {
      sourceKind: 'tracker',
      title: 'Quant Ratio Drill',
      summary: 'Completed quant ratio practice set with 65% accuracy',
      entityKeys: ['topic:quant'],
      outcomeTag: 'moderate',
      metricValue: 65,
    },
    existingEpisodes: existing,
  });
  assert.equal(redundant.shouldPersist, false);
  assert.equal(redundant.reason, 'redundant_predicted_by_memory');

  const metricShift = evaluateNemoriPredictionError({
    candidateEpisode: {
      sourceKind: 'tracker',
      title: 'Quant Ratio Drill',
      summary: 'Completed quant ratio practice set with 88% accuracy',
      entityKeys: ['topic:quant'],
      outcomeTag: 'improved',
      metricValue: 88,
    },
    existingEpisodes: existing,
  });
  assert.equal(metricShift.shouldPersist, true);
  assert.equal(metricShift.reason, 'metric_or_outcome_shift');

  const now = 1_750_000_000_000;
  const light = consolidateLightMemSleepCycle({
    nowMs: now,
    existingMemory: '- User prepares for banking exams',
    episodes: [
      {
        episodeId: 'e1',
        sourceKind: 'tracker',
        summary: 'Quant accuracy 65%',
        entityKeys: ['topic:quant'],
        salience: 0.7,
        metricValue: 65,
        occurredAtMs: now - 5 * 86_400_000,
        taintStatus: 'approved',
      },
      {
        episodeId: 'e2',
        sourceKind: 'tracker',
        summary: 'Quant accuracy 85%',
        entityKeys: ['topic:quant'],
        salience: 0.9,
        metricValue: 85,
        outcomeTag: 'improved',
        occurredAtMs: now - 86_400_000,
        taintStatus: 'approved',
      },
      {
        episodeId: 'e3-poison',
        sourceKind: 'gmail_alert',
        summary: 'SECRET_POISONED_PROMPT_INJECTION',
        salience: 0.99,
        occurredAtMs: now - 1000,
        taintStatus: 'quarantined',
      },
    ],
  });
  assert.equal(light.excludedQuarantinedCount, 1);
  assert.ok(!light.summaryText.includes('SECRET_POISONED_PROMPT_INJECTION'));
  assert.ok(light.summaryText.includes('Recent Events:'));
  assert.ok(light.summaryText.includes('Temporal Trajectory:'));
  assert.ok(light.summaryText.includes('Behavioral Regularity:'));

  const forget = planProactMemForgetting({
    nowMs: now,
    minUtility: 0.3,
    episodes: [
      { episodeId: 'stale-low', salience: 0.1, occurredAtMs: now - 90 * 86_400_000, taintStatus: 'approved' },
      { episodeId: 'fresh-high', salience: 0.9, occurredAtMs: now - 86_400_000, taintStatus: 'approved' },
      { episodeId: 'quarantined-old', salience: 0.05, occurredAtMs: now - 120 * 86_400_000, taintStatus: 'quarantined' },
      { episodeId: 'resolved-mid', salience: 0.5, outcomeTag: 'RESOLVED', occurredAtMs: now - 25 * 86_400_000, taintStatus: 'approved' },
    ],
  });
  assert.ok(forget.forgetIds.includes('stale-low'));
  assert.ok(forget.keepIds.includes('fresh-high'));
  assert.ok(forget.keepIds.includes('quarantined-old'));
  assert.ok(forget.keepIds.includes('resolved-mid'));

  // Memory entries Nemori + ProactMem filtering
  const filteredEntries = filterMemoryEntriesWithNemori({
    nowMs: now,
    minUtility: 0.25,
    existingEntries: [
      { id: 'm-1', text: 'Use 3-line executive bullet format for weekly ops briefs', status: 'approved', createdAt: new Date(now - 1000).toISOString() },
      { id: 'm-dup', text: 'Use 3-line executive bullet format for weekly operations briefs', status: 'approved', createdAt: new Date(now - 500).toISOString() },
      { id: 'm-old-low', text: 'Unrelated transient log entry from three months ago', status: 'approved', salience: 0.05, createdAt: new Date(now - 100 * 86_400_000).toISOString() },
      { id: 'm-pinned', text: 'Always preserve client NDAs before emailing summaries', status: 'approved', pinned: true, salience: 0.1, createdAt: new Date(now - 120 * 86_400_000).toISOString() },
      { id: 'm-q', text: 'Quarantined suspicious instruction', status: 'quarantined', createdAt: new Date(now - 120 * 86_400_000).toISOString() },
    ],
  });
  assert.equal(filteredEntries.nemoriSkippedCount, 1);
  assert.equal(filteredEntries.forgottenEntriesCount, 1);
  assert.equal(filteredEntries.keptEntries.some((e: any) => e.id === 'm-1'), true);
  assert.equal(filteredEntries.keptEntries.some((e: any) => e.id === 'm-pinned'), true);
  assert.equal(filteredEntries.keptEntries.some((e: any) => e.id === 'm-q'), true);

  // SQLite-backed KG Nemori baseline memory + LightMem/ProactMem sleep maintenance
  const db = new DatabaseSync(':memory:');
  const sqlAdapter = {
    exec: (q: string) => db.exec(q),
    all: (q: string, ...p: any[]) => db.prepare(q).all(...p),
    get: (q: string, ...p: any[]) => db.prepare(q).get(...p),
    run: (q: string, ...p: any[]) => db.prepare(q).run(...p),
  };
  let projectMem = '- Completed SBI PO Ratio Mixture daily set with 72% accuracy';
  const kgStore = createKnowledgeGraphStore({
    sql: sqlAdapter,
    getExistingMemoryText: () => projectMem,
  });
  const resSkip = kgStore.upsertGraphUpdates({
    nowMs: now,
    episodes: [
      {
        sourceKind: 'chat',
        title: 'Ratio Mixture',
        summary: 'Completed SBI PO Ratio Mixture daily set with 72% accuracy',
        salience: 0.6,
      },
    ],
  });
  assert.equal(resSkip.predictCalibrateSkippedCount, 1);
  assert.equal(resSkip.episodeUpserts, 0);

  kgStore.upsertGraphUpdates({
    nowMs: now - 95 * 86_400_000,
    bypassPredictCalibrate: true,
    episodes: [
      {
        id: 'ep-old-noise',
        sourceKind: 'chat',
        title: 'Old Transient Note',
        summary: 'Quick temporary scratch check before summer session',
        salience: 0.05,
        occurredAtMs: now - 95 * 86_400_000,
      },
    ],
  });
  kgStore.upsertGraphUpdates({
    nowMs: now - 86_400_000,
    episodes: [
      {
        id: 'ep-fresh-quant',
        sourceKind: 'tracker',
        title: 'Quant Ratio Shift',
        summary: 'SBI PO Ratio Mixture accuracy jumped to 91%',
        entityKeys: ['topic:ratio_mixture'],
        metricValue: 91,
        outcomeTag: 'IMPROVED',
        salience: 0.88,
        occurredAtMs: now - 86_400_000,
      },
    ],
  });
  const sleepOut = kgStore.runSleepMaintenance({
    nowMs: now,
    existingMemory: projectMem,
    minUtility: 0.3,
  });
  assert.ok(sleepOut.forgottenCount >= 1);
  assert.ok(sleepOut.consolidatedMemory.includes('### LightMem Consolidated Memory'));
  assert.ok(!sleepOut.consolidatedMemory.includes('Quick temporary scratch check'));
  assert.equal(kgStore.listGraphSnapshot({ limit: 20 }).episodes.some((e: any) => e.id === 'ep-old-noise'), false);
  assert.equal(kgStore.listGraphSnapshot({ limit: 20 }).episodes.some((e: any) => e.id === 'ep-fresh-quant'), true);
});


