import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVectorRocchioShift, dotFloat, encodeBinarySignB64, packBinarySignWords } from './vectors-predicates';
import { runHybridSearchPipeline } from './pipeline';

function unitVec(coords: number[], dim = 16): Float32Array {
  const out = new Float32Array(dim);
  for (let i = 0; i < coords.length && i < dim; i++) out[i] = coords[i];
  const nrm = Math.sqrt(out.reduce((s, x) => s + x * x, 0)) || 1;
  for (let i = 0; i < dim; i++) out[i] /= nrm;
  return out;
}

test('computeVectorRocchioShift shifts query toward aligned feedback, guards drift, and handles multi-vec & negatives', () => {
  const q: any = unitVec([1, 0, 0, 0], 8);
  q._meanCentered = true;

  // Drift guard: fewer than 2 feedback vectors meeting minFeedbackCos skips shift
  const weak = computeVectorRocchioShift(
    q,
    [
      unitVec([0.1, 0.995, 0, 0], 8),
      unitVec([0.8, 0.6, 0, 0], 8),
    ],
    { minFeedbackCos: 0.25, minFeedbackVecs: 2 }
  );
  assert.equal(weak.shifted, false);
  assert.equal(weak.usedCount, 0);
  assert.ok(Math.abs(dotFloat(weak.vec, q) - 1) < 1e-6);

  // Two strong feedback vectors angled along dim 1 pull shifted vector closer to dim-1 target
  const targetDoc = unitVec([0.28, 0.96, 0, 0], 8);
  const res = computeVectorRocchioShift(
    q,
    [
      { docVecs: [{ d: unitVec([0, 0, 1, 0], 8) }, { d: unitVec([0.75, 0.66, 0, 0], 8) }], weight: 0.9 },
      { docVecs: [{ d: unitVec([0.65, 0.76, 0, 0], 8) }], weight: 0.8 },
    ],
    { alpha: 0.7, beta: 0.3, minFeedbackCos: 0.25 }
  );
  assert.equal(res.shifted, true);
  assert.equal(res.usedCount, 2);
  assert.equal((res.vec as any)._meanCentered, true);
  assert.ok(dotFloat(res.vec, targetDoc) > dotFloat(q, targetDoc));

  // Optional negative feedback repels away from dim 2
  const negTarget = unitVec([0.4, 0, 0.9165, 0], 8);
  const resNeg = computeVectorRocchioShift(
    q,
    [unitVec([0.75, 0.66, 0, 0], 8), unitVec([0.65, 0.76, 0, 0], 8)],
    { alpha: 0.7, beta: 0.3, gamma: 0.2, negativeVecs: [negTarget] }
  );
  assert.equal(resNeg.negUsedCount, 1);
  assert.ok(dotFloat(resNeg.vec, negTarget) < dotFloat(res.vec, negTarget));
});

test('runHybridSearchPipeline Vector PRF shifts Q-RAG residual clause vector and supports opt-out', async () => {
  const dim = 256;
  const makeDir = (c0: number, c1: number, c2 = 0, c3 = 0) => {
    const v = new Float32Array(dim);
    v[0] = c0;
    v[1] = c1;
    v[2] = c2;
    v[3] = c3;
    const nrm = Math.sqrt(c0 * c0 + c1 * c1 + c2 * c2 + c3 * c3) || 1;
    v[0] /= nrm;
    v[1] /= nrm;
    v[2] /= nrm;
    v[3] /= nrm;
    return v;
  };

  // Clause 0 matched well in shard-1 (dims 0/1); Clause 1 is below residualClauseFloor=0.45 in shard-1
  // Pass-1 refined docs still lean >= 0.20 along dim 2 so Q-RAG residual hop Vector PRF shifts c1Vec
  const c0Vec = makeDir(1, 0, 0, 0);
  const c1Vec = makeDir(0, 0, 1, 0);
  const fbA = makeDir(0.975, 0, 0.215, 0);
  const fbB = makeDir(0.975, 0, 0.225, 0);
  const resDoc = makeDir(0, 0.1, 0.99, 0);

  const shard1 = {
    shard_key: '__general__::s1',
    shard_id: 's1',
    items: [
      { doc_id: 'fb-a', url: 'https://kb/fb-a', exam: 'sbi-po', subject: 'ga', title: 'Clause Alpha Guide A', summary: 'Alpha rules.', questions: [] },
      { doc_id: 'fb-b', url: 'https://kb/fb-b', exam: 'sbi-po', subject: 'ga', title: 'Clause Alpha Guide B', summary: 'Alpha overview.', questions: [] },
    ],
  };
  const vShard1 = {
    shard_key: '__general__::s1',
    dim,
    b1_rot: 'none',
    vecs: [
      { f: 'concept', _d: fbA, b1: encodeBinarySignB64(packBinarySignWords(fbA, { rotate: false })) },
      { f: 'concept', _d: fbB, b1: encodeBinarySignB64(packBinarySignWords(fbB, { rotate: false })) },
    ],
    p2v: [[0], [1]],
  };
  const shard2 = {
    shard_key: '__general__::s2',
    shard_id: 's2',
    items: [
      { doc_id: 'res-hit', url: 'https://kb/res-hit', exam: 'sbi-po', subject: 'ga', title: 'Clause Beta Notes', summary: 'Beta specifics.', questions: [] },
    ],
  };
  const vShard2 = {
    shard_key: '__general__::s2',
    dim,
    b1_rot: 'none',
    vecs: [
      { f: 'concept', _d: resDoc, b1: encodeBinarySignB64(packBinarySignWords(resDoc, { rotate: false })) },
    ],
    p2v: [[0]],
  };

  const mkAdapters = () => ({
    loadBootstrap: () => ({
      catalog: {
        total_units: 3,
        topics: [
          { topic_key: 't1', title: 'Alpha Rules', subject: 'ga', idx_path: 'idx/s1.json', vecs_path: 'vecs/s1.json', doc_count: 2 },
          { topic_key: 't2', title: 'Beta Specifics', subject: 'ga', idx_path: 'idx/s2.json', vecs_path: 'vecs/s2.json', doc_count: 1 },
        ],
        general_shards: [],
      },
      fdeRouter: { entries: [] },
      fdeTables: null,
      sessions: [],
    }),
    loadShards: () => {},
    getShard: (p: string) => (p === 'idx/s1.json' ? shard1 : shard2),
    getVecShard: (p: string) => (p === 'vecs/s1.json' ? vShard1 : vShard2),
  });

  const out = await runHybridSearchPipeline(
    {
      query: 'alpha rules and beta specifics',
      queryVecs: [c0Vec, c1Vec],
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
      residualClauseFloor: 0.45,
      minTopics: 1,
      maxTopics: 1,
    },
    mkAdapters()
  );

  assert.equal(out.residualHop.triggered, true);
  assert.equal(out.residualHop.vectorPrfShifted, true);
  assert.ok(out.residualHop.vectorPrfUsedCount >= 2);

  const outOptOut = await runHybridSearchPipeline(
    {
      query: 'alpha rules and beta specifics',
      queryVecs: [c0Vec, c1Vec],
      vectorPrf: false,
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
      residualClauseFloor: 0.45,
      minTopics: 1,
      maxTopics: 1,
    },
    mkAdapters()
  );

  assert.equal(outOptOut.residualHop.triggered, true);
  assert.equal(Boolean(outOptOut.residualHop.vectorPrfShifted), false);
});

