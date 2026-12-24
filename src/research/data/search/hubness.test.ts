import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreChamferMultiVec } from './siftmax.js';
import { prepareShardDocVecs } from './vectors-predicates.js';

function unitVec(coords: number[]): Float32Array {
  const nrm = Math.sqrt(coords.reduce((s, x) => s + x * x, 0)) || 1;
  return new Float32Array(coords.map(x => x / nrm));
}

test('scoreChamferMultiVec leaves legacy doc vectors without hubness untouched', () => {
  const q = [unitVec([1, 0, 0, 0])];
  const rawDocs = [unitVec([0.8, 0.6, 0, 0])];
  const objDocs = [{ f: 'concept', d: unitVec([0.8, 0.6, 0, 0]) }];

  const rawRes = scoreChamferMultiVec(q, rawDocs);
  const objRes = scoreChamferMultiVec(q, objDocs);
  assert.equal(rawRes.hubAdjusted, false);
  assert.equal(objRes.hubAdjusted, false);
  assert.ok(Math.abs(rawRes.chamfer - 0.8) < 1e-6);
  assert.ok(Math.abs(objRes.chamfer - 0.8) < 1e-6);
});

test('scoreChamferMultiVec applies CSLS hubness penalty and honors opt-out and hubLambda', () => {
  const q = [unitVec([1, 0, 0, 0])];
  // Hub doc has higher raw cosine (0.85) than specific doc (0.78),
  // but carries hubness excess h = 0.24 (default penalty = 0.5 * 0.24 = 0.12 -> 0.73).
  const hubDoc = [{ f: 'concept', d: unitVec([0.85, Math.sqrt(1 - 0.85 * 0.85), 0, 0]), h: 0.24 }];
  const specificDoc = [{ f: 'concept', d: unitVec([0.78, Math.sqrt(1 - 0.78 * 0.78), 0, 0]) }];

  const hubPen = scoreChamferMultiVec(q, hubDoc);
  const spec = scoreChamferMultiVec(q, specificDoc);
  assert.equal(hubPen.hubAdjusted, true);
  assert.equal(spec.hubAdjusted, false);
  assert.ok(Math.abs(hubPen.chamfer - 0.73) < 1e-5);
  assert.ok(spec.chamfer > hubPen.chamfer);

  // Opt-out restores raw cosine ordering
  const hubOptOut = scoreChamferMultiVec(q, hubDoc, { hubPenalty: false });
  assert.equal(hubOptOut.hubAdjusted, false);
  assert.ok(Math.abs(hubOptOut.chamfer - 0.85) < 1e-5);

  // Custom hubLambda scales penalty linearly
  const hubMild = scoreChamferMultiVec(q, hubDoc, { hubLambda: 0.25 });
  assert.ok(Math.abs(hubMild.chamfer - (0.85 - 0.06)) < 1e-5);
});

test('scoreChamferMultiVec clamps invalid, negative, and oversized hubness values', () => {
  const q = [unitVec([1, 0, 0, 0])];
  const d = unitVec([0.2, Math.sqrt(1 - 0.04), 0, 0]);

  assert.equal(scoreChamferMultiVec(q, [{ f: 'concept', d, h: -0.3 }]).hubAdjusted, false);
  assert.equal(scoreChamferMultiVec(q, [{ f: 'concept', d, h: Number.NaN }]).hubAdjusted, false);

  // Oversized h is clamped at 0.5 -> penalty 0.25, resulting sim clamped at 0
  const overRes = scoreChamferMultiVec(q, [{ f: 'concept', d, h: 1.5 }]);
  assert.equal(overRes.hubAdjusted, true);
  assert.equal(overRes.chamfer, 0);
});

test('prepareShardDocVecs preserves sparse hubness field for split shard scoring', () => {
  const vecData = {
    dim: 4,
    b1_rot: 'none',
    vecs: [
      { f: 'concept', _d: unitVec([0.9, 0.4359, 0, 0]), h: 0.2 },
      { f: 'concept', _d: unitVec([0.85, 0.5268, 0, 0]) },
    ],
  };
  const wrapped = prepareShardDocVecs(vecData)!;
  assert.equal(wrapped[0].h, 0.2);
  assert.equal(wrapped[1].h, 0);

  const q = [unitVec([1, 0, 0, 0])];
  const resHub = scoreChamferMultiVec(q, [wrapped[0]]);
  const resClean = scoreChamferMultiVec(q, [wrapped[1]]);
  assert.equal(resHub.hubAdjusted, true);
  assert.equal(resClean.hubAdjusted, false);
  assert.ok(resClean.chamfer > resHub.chamfer);
});

test('scoreChamferMultiVec does not apply hubness penalty to negated clauses', () => {
  const qPos = unitVec([1, 0, 0, 0]);
  const qNeg = unitVec([0, 1, 0, 0]);
  // Positive match 0.8 on qPos, strong excluded match 0.6 on qNeg, hub excess h = 0.24 (hPen = 0.12)
  const rawVec = unitVec([0.8, 0.6, 0, 0]);
  const hubRes = scoreChamferMultiVec([qPos, qNeg], [{ f: 'concept', d: rawVec, h: 0.24 }], {
    clauseSigns: [1, -1],
  });
  const nonHubRes = scoreChamferMultiVec([qPos, qNeg], [{ f: 'concept', d: rawVec }], {
    clauseSigns: [1, -1],
  });
  // negPenalty must stay 0.45 * (0.6 - 0.32) (not softened by hubness penalty)
  assert.ok(Math.abs(hubRes.negPenalty - nonHubRes.negPenalty) < 1e-6);
  assert.ok(Math.abs(hubRes.negPenalty - 0.45 * (0.6 - 0.32)) < 1e-5);
  // Positive clause still gets hubness penalty (0.8 - 0.12 = 0.68)
  assert.ok(hubRes.chamfer < nonHubRes.chamfer);
});
