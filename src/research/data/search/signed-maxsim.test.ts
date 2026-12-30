import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decomposeQueryClausesDetailed,
  detectClausePolarity,
  stripNegatedClausesForLexical,
} from './lexical.js';
import {
  scoreChamferMultiVec,
  siftMaxEstimateBinary,
  siftMaxScoreItem,
} from './siftmax.js';
import { ballCarving, packBinarySignWords } from './vectors-predicates.js';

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

test('decomposeQueryClausesDetailed emits parallel signs and strips exclusion markers from negative clauses', () => {
  const pos = decomposeQueryClausesDetailed('simple interest and compound interest');
  assert.equal(pos.hasNegation, false);
  assert.equal(pos.signs.length, pos.clauses.length);
  assert.ok(pos.signs.every(s => s === 1));

  const negRather = decomposeQueryClausesDetailed('monetary policy rather than fiscal policy');
  assert.equal(negRather.hasNegation, true);
  assert.equal(negRather.signs.length, negRather.clauses.length);
  assert.equal(negRather.signs[0], 1);
  assert.ok(negRather.clauses.some((c, i) => /^fiscal policy$/i.test(c) && negRather.signs[i] === -1));

  const negWithout = decomposeQueryClausesDetailed('profit and loss without discounts');
  assert.equal(negWithout.hasNegation, true);
  assert.ok(negWithout.clauses.some((c, i) => /^discounts$/i.test(c) && negWithout.signs[i] === -1));

  const negNot = decomposeQueryClausesDetailed('capital adequacy norms, not basel iii');
  assert.equal(negNot.hasNegation, true);
  assert.ok(negNot.clauses.some((c, i) => /^basel iii$/i.test(c) && negNot.signs[i] === -1));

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
  assert.ok(Math.abs(badRes.negPenalty - 0.45 * (0.95 - 0.32)) < 1e-5);
  assert.equal(badRes.bestFacet, 'concept'); // negated 'trap' vector must NOT hijack bestFacet
  assert.ok(cleanRes.chamfer > badRes.chamfer);

  // Background cosine <= default negMargin (0.32) produces zero false negation penalty
  const weakNegDoc = [
    { f: 'concept', d: unitVec([0.9, 0.25, Math.sqrt(1 - 0.81 - 0.0625), 0]) },
  ];
  const weakNegRes = scoreChamferMultiVec([qPos, qNeg], weakNegDoc, { clauseSigns: [1, -1] });
  assert.equal(weakNegRes.negPenalty, 0);
  const weakNegNoMargin = scoreChamferMultiVec([qPos, qNeg], weakNegDoc, { clauseSigns: [1, -1], negMargin: 0 });
  assert.ok(weakNegNoMargin.negPenalty > 0);

  // Opt-out disables Signed MaxSim completely
  const optOut = scoreChamferMultiVec([qPos, qNeg], violatingDoc, {
    clauseSigns: [1, -1],
    signedMaxSim: false,
  });
  assert.equal(optOut.signedApplied, false);
  assert.equal(optOut.negPenalty, 0);
  assert.ok(optOut.chamfer > cleanRes.chamfer);

  // Custom negLambda scales excess penalty above negMargin; negMargin: 0 floors at 0
  const harsh = scoreChamferMultiVec([qPos, qNeg], violatingDoc, {
    clauseSigns: [1, -1],
    negLambda: 1.2,
  });
  assert.ok(harsh.chamfer < badRes.chamfer);
  const harshNoMargin = scoreChamferMultiVec([qPos, qNeg], violatingDoc, {
    clauseSigns: [1, -1],
    negLambda: 1.2,
    negMargin: 0,
  });
  assert.equal(harshNoMargin.chamfer, 0);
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

test('decomposeQueryClausesDetailed splits bare negation cues and strips markers without breaking not-only or do-not', () => {
  const bareExcept = decomposeQueryClausesDetailed('RBI norms except NBFCs');
  assert.equal(bareExcept.hasNegation, true);
  assert.ok(bareExcept.clauses.some((c, i) => /^NBFCs$/i.test(c) && bareExcept.signs[i] === -1));

  const bareNot = decomposeQueryClausesDetailed('capital adequacy not Basel III');
  assert.equal(bareNot.hasNegation, true);
  assert.ok(bareNot.clauses.some((c, i) => /^Basel III$/i.test(c) && bareNot.signs[i] === -1));

  const doNot = decomposeQueryClausesDetailed('banking ratios do not use formula');
  assert.equal(doNot.hasNegation, true);
  assert.ok(doNot.clauses.some((c, i) => /^formula$/i.test(c) && doNot.signs[i] === -1));

  const otherThan = decomposeQueryClausesDetailed('interest other than simple interest');
  assert.equal(otherThan.hasNegation, true);
  assert.ok(otherThan.clauses.some((c, i) => /^simple interest$/i.test(c) && otherThan.signs[i] === -1));

  const notOnly = decomposeQueryClausesDetailed('not only repo rate but also CRR');
  assert.equal(notOnly.hasNegation, false);
  assert.ok(notOnly.signs.every(s => s === 1));

  const hinglishAvoid = decomposeQueryClausesDetailed('percentage base shift error kaise avoid kare DI mein');
  assert.equal(hinglishAvoid.hasNegation, false);
  assert.ok(hinglishAvoid.signs.every(s => s === 1));

  const howToAvoid = decomposeQueryClausesDetailed('how to avoid trap errors in DI percentage');
  assert.equal(howToAvoid.hasNegation, false);
  assert.ok(howToAvoid.signs.every(s => s === 1));

  const realAvoid = decomposeQueryClausesDetailed('solve ratio, avoid algebra');
  assert.equal(realAvoid.hasNegation, true);
  assert.ok(realAvoid.clauses.some((c, i) => /^algebra$/i.test(c) && realAvoid.signs[i] === -1));

  const stripped = stripNegatedClausesForLexical('banking current affairs without sports news');
  assert.match(stripped, /banking current affairs/i);
  assert.doesNotMatch(stripped, /\bsports\b|\bnews\b/i);
});

test('siftMaxEstimateBinary and siftMaxScoreItem preserve upper-bound soundness on Signed MaxSim contrast queries', () => {
  const qPos = unitVec([1, 0, 0, 0]);
  const qNeg = unitVec([0, 1, 0, 0]);
  const idealVec = unitVec([0.6, 0, 0, 0.8]);
  const docVecs = [
    { f: 'concept', d: idealVec, b1: packBinarySignWords(idealVec, { rotate: false }) },
  ];
  const qSignWords = [
    packBinarySignWords(qPos, { rotate: false }),
    packBinarySignWords(qNeg, { rotate: false }),
  ];

  const exact = scoreChamferMultiVec([qPos, qNeg], docVecs, { clauseSigns: [1, -1] });
  const est = siftMaxEstimateBinary({
    queryVecs: [qPos, qNeg],
    qSignWords,
    docVecs,
    dim: 4,
    boundMargin: 0.24,
    b1Rot: false,
    clauseSigns: [1, -1],
  });
  assert.ok(Math.abs(exact.chamfer - 0.6) < 1e-5);
  assert.equal(exact.negPenalty, 0);
  assert.ok(
    est.binUpper >= exact.chamfer,
    `Stage-A binUpper (${est.binUpper}) must not drop below exactChamfer (${exact.chamfer}) on contrast query`
  );

  // siftMaxScoreItem must NOT falsely prune the ideal match when pruneFloor is below exactChamfer
  const scored = siftMaxScoreItem({
    queryVecs: [qPos, qNeg],
    qSignWords,
    docVecs,
    dim: 4,
    boundMargin: 0.24,
    pruneFloor: 0.45,
    chamferOpts: { clauseSigns: [1, -1] },
  });
  assert.equal(scored.pruned, false);
  assert.equal(scored.refined, true);
  assert.ok(Math.abs(scored.chamfer - 0.6) < 1e-5);

  // All-negative query yields zero Stage-A bound
  const allNegEst = siftMaxEstimateBinary({
    queryVecs: [qPos, qNeg],
    qSignWords,
    docVecs,
    dim: 4,
    b1Rot: false,
    clauseSigns: [-1, -1],
  });
  assert.equal(allNegEst.binEst, 0);
  assert.equal(allNegEst.binUpper, 0);
});

test('ballCarving preserves aligned clauseSigns alongside clauseWeights', () => {
  const v1 = unitVec([1, 0, 0, 0]);
  const v1Dup = unitVec([0.99, 0.1, 0, 0]);
  const vNeg = unitVec([0, 1, 0, 0]);
  const carved: any = ballCarving([v1, v1Dup, vNeg], 0.85, [1.2, 1.0, 0.8], [1, 1, -1]);
  assert.equal(carved.length, 2);
  assert.deepEqual(carved.clauseSigns, [1, -1]);
  assert.equal(carved.clauseWeights.length, 2);
});
