import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BM25_BODY_BASE_WEIGHT,
  BM25_BODY_K1,
  bm25fScore,
  extractLexicalSubClauses,
  extractRm3ExpansionTerms,
  parseBodyTf,
  prepItemBm25,
  scoreRm3ExpansionOnItem,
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
  const expectedFour = BM25_BODY_BASE_WEIGHT * ((4 * (BM25_BODY_K1 + 1)) / (4 + BM25_BODY_K1 * expectedLenNorm)) * idf.repo;
  assert.ok(Math.abs(fourTimes.score - expectedFour) < 1e-6);

  // Even extreme body repetition (tf=500) must stay strictly below exact question (3.8) and title (4.2) matches
  const extremeBody = bm25fScore({ ...base, body_tf: 'repo*500 policy*1' }, q, 'repo', idf, 20);
  const questionOnly = bm25fScore({ title: 'Monetary Policy Note', summary: 'Overview note.', questions: ['What is repo?'] }, q, 'repo', idf, 20);
  const titleOnly = bm25fScore({ title: 'Repo Overview', summary: 'Overview note.', questions: [] }, q, 'repo', idf, 20);
  assert.ok(extremeBody.score < questionOnly.score, 'extreme body TF must stay below exact question match');
  assert.ok(extremeBody.score < titleOnly.score, 'extreme body TF must stay below exact title match');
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

test('bm25fScore matches stopword-bridged and hyphenated bigrams without cross-field bleed', () => {
  const qStop = tokenizeQuery('rate of interest');
  const idfStop = { rate: 1.5, interest: 1.8 };
  const stopTitle = { title: 'Rate of Interest Calculation', summary: 'Formula.', questions: [] };
  const scStop = bm25fScore(stopTitle, qStop, 'rate of interest formula', idfStop, 20);
  assert.ok(scStop.hits.includes('Title Bigram'), 'stopword-bridged query must match Title Bigram');

  const qHyphen = tokenizeQuery('credit-risk rules');
  const idfHyphen = { 'credit-risk': 2.0, credit: 1.4, risk: 1.5, rules: 1.2 };
  const splitTitle = { title: 'Basel Credit Risk Framework', summary: 'Guide.', questions: [] };
  const scHyphen = bm25fScore(splitTitle, qHyphen, 'credit-risk framework', idfHyphen, 20);
  assert.ok(scHyphen.hits.includes('Title Bigram'), 'hyphenated query must match space-separated title bigram');

  const crossFieldItem = {
    title: 'Basel Capital',
    subtypes: ['Adequacy Rules'],
    archetypes: ['Ratio Check'],
    hooks: [],
    questions: [],
  };
  const prepCross = prepItemBm25(crossFieldItem);
  assert.equal(prepCross.titleBigrams.has('capital adequacy'), false, 'must not bleed across title and subtypes');
  assert.equal(prepCross.titleBigrams.has('rules ratio'), false, 'must not bleed across subtypes and archetypes');
  assert.equal(prepCross.titleBigrams.has('basel capital'), true);
  assert.equal(prepCross.titleBigrams.has('adequacy rules'), true);
});

test('bm25fScore with hoisted precomputedSubClauses matches inline parsing identically', () => {
  const rawQ = 'capital adequacy and repo rate norms';
  const q = tokenizeQuery(rawQ);
  const subClauses = extractLexicalSubClauses(rawQ);
  assert.ok(subClauses.length >= 2);
  const idf = { capital: 1.5, adequacy: 2.0, repo: 1.8, rate: 1.3, norms: 1.2 };
  const item = {
    title: 'Basel Capital Adequacy Framework',
    summary: 'Covers minimum tier-1 capital norms.',
    questions: [],
  };
  const inlineRes = bm25fScore(item, q, rawQ, idf, 20);
  const hoistedRes = bm25fScore(item, q, rawQ, idf, 20, subClauses);
  assert.equal(hoistedRes.score, inlineRes.score);
  assert.equal(hoistedRes.lexClauseRisk, inlineRes.lexClauseRisk);
  assert.equal(hoistedRes.lexMinCov, inlineRes.lexMinCov);
});

test('extractRm3ExpansionTerms selects consensus domain terms and rejects single-doc noise', () => {
  const qTok = tokenizeQuery('monetary transmission');
  const feedback = [
    {
      bm: 12.4,
      it: {
        title: 'Repo Corridor and Standing Deposit Facility',
        concepts: ['repo', 'liquidity', 'corridor'],
        summary: 'Transmission depends on repo and sdf liquidity alignment.',
        body_vocab: 'repo liquidity corridor policy',
      },
    },
    {
      bm: 9.8,
      it: {
        title: 'Liquidity Alignment via Repo Rate',
        concepts: ['repo', 'corridor'],
        summary: 'Central bank liquidity operations anchor overnight rates.',
        body_vocab: 'repo liquidity quirkflukeone',
      },
    },
    {
      bm: 6.2,
      it: {
        title: 'Policy Corridor Mechanics',
        concepts: ['corridor', 'liquidity'],
        summary: 'Corridor symmetry guides money market transmission.',
        body_vocab: 'liquidity corridor quirkfluketwo',
      },
    },
  ];

  const rm3 = extractRm3ExpansionTerms(feedback, qTok, {
    fbDocs: 3,
    maxTerms: 5,
    lambda: 0.65,
    totalDocs: 50,
  });

  assert.equal(rm3.fbDocCount, 3);
  assert.equal(rm3.lambda, 0.65);
  const terms = rm3.terms.map(t => t.term);
  assert.ok(terms.includes('liquidity'));
  assert.ok(terms.includes('corridor'));
  assert.ok(terms.includes('repo'));
  // Original query tokens and single-doc flukes must not appear
  assert.equal(terms.includes('monetary'), false);
  assert.equal(terms.includes('transmission'), false);
  assert.equal(terms.includes('quirkflukeone'), false);
  assert.equal(terms.includes('quirkfluketwo'), false);

  // Normalized weights sum to (1 - lambda) = 0.35
  const totalWeight = rm3.terms.reduce((acc, t) => acc + t.weight, 0);
  assert.ok(Math.abs(totalWeight - 0.35) < 1e-4);

  // Empty / fewer than 2 positive docs returns empty terms safely
  assert.equal(extractRm3ExpansionTerms([], qTok).terms.length, 0);
  assert.equal(extractRm3ExpansionTerms([feedback[0]], qTok).terms.length, 0);
});

test('scoreRm3ExpansionOnItem rewards consensus hits while respecting maxBoost cap', () => {
  const qTok = tokenizeQuery('monetary transmission');
  const rm3 = extractRm3ExpansionTerms(
    [
      { bm: 10, it: { title: 'Repo Corridor Framework', concepts: ['liquidity', 'repo'], summary: 'corridor repo liquidity' } },
      { bm: 9, it: { title: 'Corridor Liquidity Notes', concepts: ['liquidity', 'corridor'], summary: 'repo liquidity alignment' } },
    ],
    qTok,
    { maxTerms: 4, totalDocs: 40 }
  );
  assert.ok(rm3.terms.length >= 2);

  const missedSynonymDoc = {
    title: 'Overnight Call Money Corridor and Liquidity',
    concepts: ['repo', 'liquidity', 'corridor'],
    summary: 'How central bank corridor keeps repo rates stable.',
    questions: [],
  };
  const unrelatedDoc = {
    title: 'Geometry Circle Theorems',
    concepts: ['chord', 'tangent'],
    summary: 'Inscribed angles and secants.',
    questions: [],
  };

  const hit = scoreRm3ExpansionOnItem(missedSynonymDoc, rm3, { avgDocLen: 40, maxBoost: 6.0 });
  const miss = scoreRm3ExpansionOnItem(unrelatedDoc, rm3, { avgDocLen: 40, maxBoost: 6.0 });

  assert.ok(hit.boost > 0 && hit.boost <= 6.0);
  assert.ok(hit.matchedTerms >= 2);
  assert.equal(miss.boost, 0);
  assert.equal(miss.matchedTerms, 0);
});

