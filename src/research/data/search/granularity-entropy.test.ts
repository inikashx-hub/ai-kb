import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyQueryGranularityIntent,
  computeEntropyGatedGranularityPrior,
} from './hierarchy';
import { rrfFuseCandidates } from './rerank-filter';
import { runHybridSearchPipeline } from './pipeline';

test('computeEntropyGatedGranularityPrior defers on high entropy and adapts on peaked granularity mass', () => {
  // Short query heuristically biases toward L1
  const shortPrior = classifyQueryGranularityIntent('basel norms', 'search');
  assert.equal(shortPrior.level, 'L1');
  assert.ok(shortPrior.weights.L1 > shortPrior.weights.L3);

  // 1. High-entropy (tied L1/L2/L3) or small/single-level pools keep static intent weights
  const smallPool = computeEntropyGatedGranularityPrior(shortPrior, [
    { granularity: 'L1', score: 0.9 },
    { granularity: 'L3', score: 0.9 },
  ]);
  assert.equal(smallPool.entropyGated, false);
  assert.equal(smallPool.gate, 0);
  assert.deepEqual(smallPool.weights, shortPrior.weights);

  const tiedUniform = computeEntropyGatedGranularityPrior(shortPrior, [
    { granularity: 'L1', score: 0.8 },
    { granularity: 'L2', score: 0.8 },
    { granularity: 'L3', score: 0.8 },
  ]);
  assert.equal(tiedUniform.entropyGated, false);
  assert.ok(tiedUniform.entropy >= 0.99);
  assert.deepEqual(tiedUniform.weights, shortPrior.weights);

  const singleLevel = computeEntropyGatedGranularityPrior(shortPrior, [
    { granularity: 'L3', score: 0.9 },
    { granularity: 'L3', score: 0.8 },
    { granularity: 'L3', score: 0.7 },
  ]);
  assert.equal(singleLevel.entropyGated, false);
  assert.equal(singleLevel.dominantLevel, 'L3');

  // 2. Low-entropy peaked L3 evidence overrides static L1 bias smoothly
  const peakedL3 = computeEntropyGatedGranularityPrior(shortPrior, [
    { granularity: 'L3', score: 0.95 },
    { granularity: 'L3', score: 0.91 },
    { granularity: 'L3', score: 0.87 },
    { granularity: 'L1', score: 0.18 },
  ]);
  assert.equal(peakedL3.entropyGated, true);
  assert.equal(peakedL3.dominantLevel, 'L3');
  assert.ok(peakedL3.entropy < 0.25);
  assert.ok(peakedL3.gate > 0.6);
  assert.ok(peakedL3.weights.L3 > peakedL3.weights.L1);
  assert.ok(peakedL3.massByLevel.L3 > 0.95);

  // 3. Opt-out restores static weights
  const optedOut = computeEntropyGatedGranularityPrior(
    shortPrior,
    [
      { granularity: 'L3', score: 0.95 },
      { granularity: 'L3', score: 0.91 },
      { granularity: 'L1', score: 0.18 },
    ],
    { enabled: false }
  );
  assert.equal(optedOut.entropyGated, false);
  assert.deepEqual(optedOut.weights, shortPrior.weights);
});

test('rrfFuseCandidates applies entropy-gated L1/L2/L3 priors and supports opt-out', () => {
  const mkCand = (id: string, granularity: 'L1' | 'L2' | 'L3', bm: number, chamfer: number) => ({
    bm,
    chamfer,
    hits: [],
    matchedQs: [],
    it: {
      doc_id: id,
      url: `https://kb/${id}`,
      title: `${granularity} Doc ${id}`,
      granularity,
      doc_type: granularity === 'L1' ? 'topic_mastery' : granularity === 'L2' ? 'l2_digest' : 'study_part',
    },
  });

  // High-entropy tied pool defers to broad query intent (L1 beats L3)
  const tiedPool = [
    mkCand('l3a', 'L3', 10, 0.72),
    mkCand('l1a', 'L1', 10, 0.72),
    mkCand('l2a', 'L2', 10, 0.72),
  ];
  const tiedFused = rrfFuseCandidates(tiedPool, true, {
    query: 'complete overview fundamentals mastery',
    intent: 'tutor',
  });
  assert.equal(tiedFused[0].granularity, 'L1');
  assert.ok(tiedFused[0].hierarchyWeight > tiedFused.find(c => c.granularity === 'L3')!.hierarchyWeight);

  // Low-entropy peaked L3 cluster flips static short-query L1 bias onto L3 dominance
  const skewedL3Pool = [
    mkCand('l3a', 'L3', 14.0, 0.90),
    mkCand('l3b', 'L3', 13.5, 0.88),
    mkCand('l3c', 'L3', 13.0, 0.86),
    mkCand('l1a', 'L1', 2.0, 0.30),
  ];
  const gatedFused = rrfFuseCandidates(skewedL3Pool.map(c => ({ ...c })), true, {
    query: 'basel norms',
    intent: 'search',
  });
  const l3WeightGated = gatedFused.find(c => c.granularity === 'L3')!.hierarchyWeight;
  const l1WeightGated = gatedFused.find(c => c.granularity === 'L1')!.hierarchyWeight;
  assert.ok(l3WeightGated > l1WeightGated, 'Peaked L3 pool should get higher L3 weight than noisy L1');

  const ungatedFused = rrfFuseCandidates(skewedL3Pool.map(c => ({ ...c })), true, {
    query: 'basel norms',
    intent: 'search',
    entropyGranularityGate: false,
  });
  const l3WeightStatic = ungatedFused.find(c => c.granularity === 'L3')!.hierarchyWeight;
  const l1WeightStatic = ungatedFused.find(c => c.granularity === 'L1')!.hierarchyWeight;
  assert.ok(l1WeightStatic > l3WeightStatic, 'Opt-out preserves static L1 heuristic bias');
});

test('runHybridSearchPipeline exposes entropy-gated hierarchyPrior summary and honors opt-out', async () => {
  const shardItems = [
    { doc_id: 'l3-1', url: 'https://kb/1', exam: 'sbi-po', subject: 'ga', granularity: 'L3', doc_type: 'study_part', title: 'Basel Tier 1 Ratio Drill', summary: 'Basel tier 1 ratio calculation example basel tier 1.', questions: ['Calculate basel tier 1'] },
    { doc_id: 'l3-2', url: 'https://kb/2', exam: 'sbi-po', subject: 'ga', granularity: 'L3', doc_type: 'study_part', title: 'Basel Leverage Ratio Drill', summary: 'Basel leverage ratio exact formula basel.', questions: ['Apply basel leverage ratio'] },
    { doc_id: 'l3-3', url: 'https://kb/3', exam: 'sbi-po', subject: 'ga', granularity: 'L3', doc_type: 'study_part', title: 'Basel Liquidity Buffer Drill', summary: 'Basel lcr calculation steps basel.', questions: [] },
    { doc_id: 'l1-1', url: 'https://kb/4', exam: 'sbi-po', subject: 'ga', granularity: 'L1', doc_type: 'topic_mastery', kind: 'topic_rollup', is_topic_mastery: true, title: 'General Banking Index Overview', summary: 'Brief note mentioning basel once.', questions: [] },
  ];

  const adapters = {
    loadBootstrap: () => ({
      catalog: {
        total_units: 4,
        topics: [],
        general_shards: [
          { shard_id: 'test', title: 'Test', idx_path: 'idx/test.json', subjects: ['ga'] },
        ],
      },
      fdeRouter: { entries: [] },
      fdeTables: null,
      sessions: [],
    }),
    loadShards: () => {},
    getShard: () => ({ shard_key: '__general__::test', shard_id: 'test', items: shardItems }),
  };

  const outGated = await runHybridSearchPipeline(
    {
      query: 'basel',
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      enableVectors: false,
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
      rm3Expansion: false,
    },
    adapters
  );

  assert.equal(outGated.hierarchyPrior.entropyGated, true);
  assert.equal(outGated.hierarchyPrior.dominantLevel, 'L3');
  assert.ok(outGated.hierarchyPrior.gate > 0.4);
  assert.ok(outGated.hierarchyPrior.weights.L3 > outGated.hierarchyPrior.weights.L1);

  const outUngated = await runHybridSearchPipeline(
    {
      query: 'basel',
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      enableVectors: false,
      entropyGranularityGate: false,
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
      rm3Expansion: false,
    },
    adapters
  );

  assert.equal(outUngated.hierarchyPrior.entropyGated, false);
  assert.equal(outUngated.hierarchyPrior.gate, 0);
  assert.ok(outUngated.hierarchyPrior.weights.L1 > outUngated.hierarchyPrior.weights.L3);
});
