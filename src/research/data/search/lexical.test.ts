import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BM25_BODY_K1,
  bm25fScore,
  parseBodyTf,
  prepItemBm25,
  tokenizeQuery,
} from './lexical';

test('parseBodyTf retains term counts, merges duplicates, and handles edge cases', () => {
  const parsed = parseBodyTf('repo*3, rate*2; co-lending*4 repo*1 bare zero*0 invalid*abc');
  assert.equal(parsed.tfMap.get('repo'), 4);
  assert.equal(parsed.tfMap.get('rate'), 2);
  assert.equal(parsed.tfMap.get('co-lending'), 4);
  assert.equal(parsed.tfMap.get('co'), 4);
  assert.equal(parsed.tfMap.get('lending'), 4);
  assert.equal(parsed.tfMap.get('bare'), 1);
  assert.equal(parsed.tfMap.has('zero'), false);
  assert.equal(parsed.tfMap.has('invalid'), false);
  assert.match(parsed.plainText, /\brepo\b/);
  assert.doesNotMatch(parsed.plainText, /\*/);

  const empty = parseBodyTf('');
  assert.equal(empty.plainText, '');
  assert.equal(empty.tfMap.size, 0);
});

test('bm25fScore rewards higher body_tf frequencies with sublinear BM25 saturation', () => {
  const q = tokenizeQuery('repo');
  const idf = { repo: 2.0 };
  const base = { title: 'Monetary Policy Note', summary: 'Overview note.', questions: [] };
  const once = bm25fScore({ ...base, body_tf: 'repo*1 policy*1' }, q, 'repo', idf, 20);
  const fourTimes = bm25fScore({ ...base, body_tf: 'repo*4 policy*1' }, q, 'repo', idf, 20);
  const fortyTimes = bm25fScore({ ...base, body_tf: 'repo*40 policy*1' }, q, 'repo', idf, 20);

  assert.ok(fourTimes.score > once.score, 'tf=4 must outscore tf=1');
  assert.ok(fortyTimes.score > fourTimes.score, 'tf=40 must still slightly outscore tf=4');
  // Sublinear saturation: gain from 1->4 exceeds gain from 4->40
  const gainLow = fourTimes.score - once.score;
  const gainHigh = fortyTimes.score - fourTimes.score;
  assert.ok(gainLow > gainHigh, 'BM25 saturation must diminish marginal TF gain');
  assert.ok(fourTimes.hits.some(h => h.includes('x4')));

  // Sanity check against closed-form BM25 TF formula at docLen=20, avgDocLen=20 (lenNorm uses max(40, avgDocLen))
  const expectedLenNorm = 0.72 + 0.28 * (20 / Math.max(40, 20));
  const expectedFour = 2.0 * ((4 * (BM25_BODY_K1 + 1)) / (4 + BM25_BODY_K1 * expectedLenNorm)) * idf.repo;
  assert.ok(Math.abs(fourTimes.score - expectedFour) < 1e-6);
});

test('bm25fScore applies adjacent-bigram proximity bonus in order without cross-question bleed', () => {
  const q = tokenizeQuery('capital adequacy norms');
  const idf = { capital: 1.5, adequacy: 2.0, norms: 1.8 };

  const adjacentTitle = {
    title: 'Basel Capital Adequacy Rules',
    summary: 'Overview of norms.',
    questions: [],
  };
  const scatteredTitle = {
    title: 'Capital Rules and Adequacy Review',
    summary: 'Overview of norms.',
    questions: [],
  };
  const reversedTitle = {
    title: 'Adequacy Capital Rules',
    summary: 'Overview of norms.',
    questions: [],
  };

  const scAdj = bm25fScore(adjacentTitle, q, 'capital adequacy norms', idf, 20);
  const scScat = bm25fScore(scatteredTitle, q, 'capital adequacy norms', idf, 20);
  const scRev = bm25fScore(reversedTitle, q, 'capital adequacy norms', idf, 20);

  assert.ok(scAdj.score > scScat.score, 'adjacent bigram must beat scattered words');
  assert.ok(scAdj.score > scRev.score, 'ordered bigram must beat reversed order');
  assert.ok(scAdj.hits.includes('Title Bigram'));

  // Question boundary must NOT create a fake bigram between Q1 end and Q2 start
  const crossBoundaryItem = {
    title: 'Banking Basics',
    questions: ['Define capital', 'adequacy definition'],
  };
  const prep = prepItemBm25(crossBoundaryItem);
  assert.equal(prep.qBigrams.has('capital adequacy'), false);
});
