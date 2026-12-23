import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAdaptiveCutoff, selectDiverseCandidates } from './rerank-filter';
import { stitchCoherentDocumentUnits } from './cdu-grounding';
import { evaluateAdaptiveCutoffEfficiency } from '../kb-eval';
import { applyWebAmbiguityFilterResults, buildWebFilterCandidatePool } from '../../mcp/web-search-evidence';

test('selectAdaptiveCutoff detects noise floor, sharp gap drop, convex elbow, and preserves flat/linear pools', () => {
  // 1. Noise floor tail drops sharply below 0.30 * top
  const noiseTail = selectAdaptiveCutoff([1.0, 0.92, 0.18, 0.14, 0.10], { minK: 2, maxK: 5 });
  assert.equal(noiseTail.k, 2);
  assert.equal(noiseTail.reason, 'noise_floor');

  // 2. Sharp gap drop above noise floor
  const sharpGap = selectAdaptiveCutoff([1.0, 0.94, 0.48, 0.45, 0.42], { minK: 2, maxK: 5 });
  assert.equal(sharpGap.k, 2);
  assert.equal(sharpGap.reason, 'gap_drop');
  assert.ok(sharpGap.dropRatio >= 0.32);

  // 3. Gradual convex elbow/knee (no single drop >= 0.32, tail >= 0.30)
  const elbow = selectAdaptiveCutoff([1.0, 0.72, 0.48, 0.44, 0.42], { minK: 2, maxK: 5 });
  assert.equal(elbow.k, 3);
  assert.equal(elbow.reason, 'elbow_knee');
  assert.ok(elbow.elbowDistance >= 0.16);

  // 4. Flat ambiguous scores keep the full pool
  const flatAmbiguous = selectAdaptiveCutoff([1.0, 0.94, 0.90, 0.86, 0.82], { minK: 2, maxK: 5 });
  assert.equal(flatAmbiguous.k, 5);
  assert.equal(flatAmbiguous.reason, 'full_pool');

  // 5. Pure linear decay has zero chord distance and keeps the full pool
  const linearDecay = selectAdaptiveCutoff([1.0, 0.85, 0.70, 0.55, 0.40], { minK: 2, maxK: 5 });
  assert.equal(linearDecay.k, 5);
  assert.equal(linearDecay.reason, 'full_pool');

  // 6. Edge cases
  assert.equal(selectAdaptiveCutoff([], { minK: 2, maxK: 5 }).k, 0);
  assert.equal(selectAdaptiveCutoff([0, 0, 0], { minK: 2, maxK: 5 }).k, 3);
  assert.equal(selectAdaptiveCutoff([0.9], { minK: 2, maxK: 5 }).k, 1);
});

test('selectDiverseCandidates, stitchCoherentDocumentUnits, and buildWebFilterCandidatePool shrink sharp pools while honoring adaptiveK=false', () => {
  const makeCand = (id: string, rrf: number, topic: string) => ({
    rrf,
    it: {
      doc_id: id,
      url: `https://example.org/${id}`,
      subject: 'ga',
      kind: 'session_digest',
      outcome: 'BOTTLENECK',
      title: `${topic} note ${id}`,
      summary: `Summary covering ${topic} details for ${id}.`,
    },
  });

  const sharpPool = [
    makeCand('d1', 1.0, 'monetary policy repo'),
    makeCand('d2', 0.93, 'reverse repo liquidity'),
    makeCand('d3', 0.22, 'unrelated history quiz'),
    makeCand('d4', 0.16, 'geography river map'),
    makeCand('d5', 0.11, 'botany plant cells'),
  ];

  const adaptive = selectDiverseCandidates(sharpPool, { maxSelect: 5 });
  assert.equal(adaptive.length, 2);

  const fixed = selectDiverseCandidates(sharpPool, { maxSelect: 5, adaptiveK: false });
  assert.equal(fixed.length, 5);

  const cduAdaptive = stitchCoherentDocumentUnits(sharpPool, sharpPool, { maxUnits: 5 });
  assert.equal(cduAdaptive.length, 2);

  const cduMinUnits = stitchCoherentDocumentUnits(sharpPool, sharpPool, { maxUnits: 5, minUnits: 3 });
  assert.equal(cduMinUnits.length, 3);

  const cduFixed = stitchCoherentDocumentUnits(sharpPool, sharpPool, { maxUnits: 5, adaptiveK: false });
  assert.equal(cduFixed.length, 5);

  const webAdaptive = buildWebFilterCandidatePool(sharpPool, 5);
  assert.equal(webAdaptive.length, 2);

  const webFixed = buildWebFilterCandidatePool(sharpPool, 5, { adaptiveK: false });
  assert.equal(webFixed.length, 5);
});

test('applyWebAmbiguityFilterResults aligns poolSize, keptCount, and droppedCount with adaptive pools', () => {
  const makeWebCand = (id: string, rrf: number, topic: string) => ({
    rrf,
    bm: rrf * 10,
    chamfer: 0,
    riskScore: 0.1,
    it: {
      url: `https://example.org/${id}`,
      title: `${topic} ${id}`,
      summary: `Evidence for ${topic} ${id}.`,
    },
    hit: {
      id,
      index: 1,
      citeKey: `W${id}`,
      title: `${topic} ${id}`,
      url: `https://example.org/${id}`,
      domain: 'example.org',
      snippet: `Evidence for ${topic} ${id}.`,
      provider: 'tavily' as const,
    },
  });

  const cands = [
    makeWebCand('1', 1.0, 'monetary policy repo'),
    makeWebCand('2', 0.93, 'reverse repo liquidity'),
    makeWebCand('3', 0.22, 'unrelated history'),
    makeWebCand('4', 0.16, 'unrelated geography'),
    makeWebCand('5', 0.11, 'unrelated botany'),
  ];
  const hits = cands.map(c => c.hit);

  const pool = buildWebFilterCandidatePool(cands, 5);
  assert.equal(pool.length, 2);

  // Applying with exact adaptive pool.length aligns telemetry 1:1
  const applied = applyWebAmbiguityFilterResults({
    rerankedCandidates: cands,
    rerankedHits: hits,
    parsedVerdict: { best_ids: ['https://example.org/1'], worst_drop_ids: ['https://example.org/2'] },
    query: 'monetary policy repo',
    maxPool: pool.length,
  });
  assert.equal(applied.poolSize, 2);
  assert.equal(applied.keptCount, 1);
  assert.equal(applied.droppedCount, 1);
  assert.deepEqual(applied.droppedUrls, ['https://example.org/2']);
  assert.equal(applied.candidates.length, 4); // 1 kept + 3 untouched tail items

  // Applying with default adaptiveK (omitted) aligns directly with buildWebFilterCandidatePool
  const appliedDefault = applyWebAmbiguityFilterResults({
    rerankedCandidates: cands,
    rerankedHits: hits,
    parsedVerdict: { best_ids: ['https://example.org/1'], worst_drop_ids: ['https://example.org/2'] },
    query: 'monetary policy repo',
    maxPool: 5,
  });
  assert.equal(appliedDefault.poolSize, 2);
  assert.equal(appliedDefault.keptCount, 1);
  assert.equal(appliedDefault.droppedCount, 1);

  // Explicit adaptiveK: true yields the same aligned pool
  const appliedAdaptive = applyWebAmbiguityFilterResults({
    rerankedCandidates: cands,
    rerankedHits: hits,
    parsedVerdict: { best_ids: ['https://example.org/1'], worst_drop_ids: ['https://example.org/2'] },
    query: 'monetary policy repo',
    maxPool: 5,
    adaptiveK: true,
  });
  assert.equal(appliedAdaptive.poolSize, 2);
  assert.equal(appliedAdaptive.keptCount, 1);
  assert.equal(appliedAdaptive.droppedCount, 1);
});

test('evaluateAdaptiveCutoffEfficiency reports avg kept k, token savings, and recall preservation', () => {
  const summary = evaluateAdaptiveCutoffEfficiency([
    {
      expectedIds: ['d1', 'd2'],
      retrievedIds: ['d1', 'd2', 'd3', 'd4', 'd5'],
      scores: [1.0, 0.92, 0.18, 0.14, 0.10],
      fixedK: 5,
    },
    {
      expectedIds: ['a1', 'a3'],
      retrievedIds: ['a1', 'a2', 'a3', 'a4'],
      scores: [1.0, 0.95, 0.91, 0.87],
      fixedK: 4,
    },
  ]);

  assert.equal(summary.totalQueries, 2);
  assert.equal(summary.avgFixedK, 4.5);
  assert.equal(summary.avgAdaptiveK, 3);
  assert.ok(summary.tokenSavingsPct > 30);
  assert.equal(summary.fixedRecallAtK, 1);
  assert.equal(summary.adaptiveRecallAtK, 1);
  assert.equal(summary.recallDelta, 0);
});
