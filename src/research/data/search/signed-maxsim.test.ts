import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decomposeQueryClausesDetailed,
  detectClausePolarity,
} from './lexical.js';
import { scoreChamferMultiVec } from './siftmax.js';

function unitVec(coords: number[]): Float32Array {
  const nrm = Math.sqrt(coords.reduce((s, x) => s + x * x, 0)) || 1;
  return new Float32Array(coords.map(x => x / nrm));
}

test('detectClausePolarity flags leading exclusion cues and guards root, trap, and not-only clauses', () => {
  assert.equal(detectClausePolarity('without inflation'), -1);
  assert.equal(detectClausePolarity('except when compounded'), -1);
  assert.equal(detectClausePolarity('excluding boats and streams'), -1);
  assert.equal(detectClausePolarity('instead of simple interest'), -1);
  assert.equal(detectClausePolarity('rather than fiscal policy'), -1);
  assert.equal(detectClausePolarity('not basel iii'), -1);
  assert.equal(detectClausePolarity('do not use formula'), -1);

  assert.equal(detectClausePolarity('not only repo rate'), 1);
  assert.equal(detectClausePolarity('without inflation', { isRoot: true }), 1);
  assert.equal(detectClausePolarity('never repeat', { isTrapLens: true }), 1);
  assert.equal(detectClausePolarity('capital adequacy norms'), 1);
});

test('decomposeQueryClausesDetailed emits parallel signs and preserves exclusion markers on split', () => {
  const pos = decomposeQueryClausesDetailed('simple interest and compound interest');
  assert.equal(pos.hasNegation, false);
  assert.equal(pos.signs.length, pos.clauses.length);
  assert.ok(pos.signs.every(s => s === 1));

  const negRather = decomposeQueryClausesDetailed('monetary policy rather than fiscal policy');
  assert.equal(negRather.hasNegation, true);
  assert.equal(negRather.signs.length, negRather.clauses.length);
  assert.equal(negRather.signs[0], 1);
  assert.ok(negRather.clauses.some((c, i) => /rather than/i.test(c) && negRather.signs[i] === -1));

  const negWithout = decomposeQueryClausesDetailed('profit and loss without discounts');
  assert.equal(negWithout.hasNegation, true);
  assert.ok(negWithout.clauses.some((c, i) => /^without\b/i.test(c) && negWithout.signs[i] === -1));

  const negNot = decomposeQueryClausesDetailed('capital adequacy norms, not basel iii');
  assert.equal(negNot.hasNegation, true);
  assert.ok(negNot.clauses.some((c, i) => /^not\b/i.test(c) && negNot.signs[i] === -1));

  const empty = decomposeQueryClausesDetailed('');
  assert.equal(empty.hasNegation, false);
  assert.deepEqual(empty.signs, []);
});

test('scoreChamferMultiVec Signed MaxSim demotes excluded matches without polluting risk or facet', () => {
  // Query: positive [1,0,0,0] AND negated [0,1,0,0]
  const qPos = unitVec([1, 0, 0, 0]);
  const qNeg = unitVec([0, 1, 0, 0]);

  const cleanDoc = [
    { f: 'concept', d: unitVec([0.9, 0, Math.sqrt(1 - 0.81), 0]) },
  ];
  const violatingDoc = [
    { f: 'concept', d: unitVec([0.9, 0, Math.sqrt(1 - 0.81), 0]) },
    { f: 'trap', d: unitVec([0, 0.95, Math.sqrt(1 - 0.95 * 0.95), 0]) },
  ];

  const cleanRes = scoreChamferMultiVec([qPos, qNeg], cleanDoc, { clauseSigns: [1, -1] });
  const badRes = scoreChamferMultiVec([qPos, qNeg], violatingDoc, { clauseSigns: [1, -1] });

  assert.equal(cleanRes.signedApplied, true);
  assert.equal(cleanRes.negPenalty, 0);
  assert.equal(cleanRes.clauseRisk, 0);
  assert.ok(Math.abs(cleanRes.chamfer - 0.9) < 1e-5);

  assert.equal(badRes.signedApplied, true);
  assert.ok(Math.abs(badRes.negPenalty - 0.45 * 0.95) < 1e-5);
  assert.equal(badRes.bestFacet, 'concept'); // negated 'trap' vector must NOT hijack bestFacet
  assert.ok(cleanRes.chamfer > badRes.chamfer);

  // Opt-out disables Signed MaxSim completely
  const optOut = scoreChamferMultiVec([qPos, qNeg], violatingDoc, {
    clauseSigns: [1, -1],
    signedMaxSim: false,
  });
  assert.equal(optOut.signedApplied, false);
  assert.equal(optOut.negPenalty, 0);
  assert.ok(optOut.chamfer > cleanRes.chamfer);

  // Custom negLambda scales penalty and floors score at 0
  const harsh = scoreChamferMultiVec([qPos, qNeg], violatingDoc, {
    clauseSigns: [1, -1],
    negLambda: 1.2,
  });
  assert.equal(harsh.chamfer, 0);
});

test('scoreChamferMultiVec leaves all-positive and handles all-negative clauseSigns safely', () => {
  const q1 = unitVec([1, 0, 0, 0]);
  const q2 = unitVec([0, 1, 0, 0]);
  const d = [{ f: 'concept', d: unitVec([0.8, 0.6, 0, 0]) }];

  const noSigns = scoreChamferMultiVec([q1, q2], d);
  const allPos = scoreChamferMultiVec([q1, q2], d, { clauseSigns: [1, 1] });
  assert.equal(allPos.signedApplied, false);
  assert.equal(allPos.negPenalty, 0);
  assert.equal(allPos.chamfer, noSigns.chamfer);

  const allNeg = scoreChamferMultiVec([q1, q2], d, { clauseSigns: [-1, -1] });
  assert.equal(allNeg.signedApplied, true);
  assert.equal(allNeg.chamfer, 0);
  assert.ok(Number.isFinite(allNeg.negPenalty) && allNeg.negPenalty > 0);
});
