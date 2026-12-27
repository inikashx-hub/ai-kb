import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTokenJaccard,
  extractCandidateLexicalTokenSet,
  selectDiverseCandidates,
} from './rerank-filter';
import { prepItemBm25 } from './lexical';

test('computeTokenJaccard returns exact set similarity and handles empty sets', () => {
  assert.equal(computeTokenJaccard(new Set(), new Set(['a'])), 0);
  assert.equal(computeTokenJaccard(new Set(['a', 'b']), new Set(['c', 'd'])), 0);
  assert.equal(computeTokenJaccard(new Set(['a', 'b']), new Set(['a', 'b'])), 1);
  assert.equal(computeTokenJaccard(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd'])), 0.5);
});

test('extractCandidateLexicalTokenSet reuses cached _bm tokens and filters stopwords', () => {
  const item = {
    title: 'The Capital Adequacy Ratio and Liquidity',
    summary: 'This is a summary about Basel norms.',
    questions: ['What is the tier one capital rule?'],
  };
  prepItemBm25(item);
  const tokens = extractCandidateLexicalTokenSet({ it: item });
  assert.ok(tokens.has('capital'));
  assert.ok(tokens.has('adequacy'));
  assert.ok(tokens.has('basel'));
  assert.equal(tokens.has('the'), false);
  assert.equal(tokens.has('and'), false);
});

test('selectDiverseCandidates demotes cross-document lexical near-duplicates in favor of distinct content', () => {
  const makeCand = (docId: string, rrf: number, title: string, summary: string) => ({
    rrf,
    it: {
      doc_id: docId,
      url: `https://kb/${docId}.md`,
      subject: 'ga',
      kind: 'session_digest',
      outcome: 'BOTTLENECK',
      title,
      summary,
    },
  });

  // Top 1 and Near-Dup share almost identical lexical content despite distinct doc_id/URL.
  // Distinct has slightly lower RRF but covers complementary content in the same metadata bucket.
  const pool = [
    makeCand('doc-1', 1.0, 'RBI Repo Rate Cut Monetary Policy Committee', 'Repo rate stands at 6.00% effective February following MPC review.'),
    makeCand('doc-2', 0.91, 'RBI Repo Rate Cut Monetary Policy Committee Update', 'Repo rate stands at 6.00% effective February after MPC review.'),
    makeCand('doc-3', 0.82, 'Basel III Capital Adequacy CRAR Norms', 'Scheduled banks maintain minimum tier-one capital buffer under CRAR.'),
  ];

  // With default lexical Jaccard diversity penalty enabled, doc-3 beats near-duplicate doc-2
  const withLex = selectDiverseCandidates(pool, { maxSelect: 2 });
  assert.deepEqual(withLex.map(c => c.it.doc_id), ['doc-1', 'doc-3']);

  // With lexical penalty disabled (0), pure metadata-bucket MMR picks doc-2 due to higher RRF
  const withoutLex = selectDiverseCandidates(pool, { maxSelect: 2, lexicalPenaltyWeight: 0 });
  assert.deepEqual(withoutLex.map(c => c.it.doc_id), ['doc-1', 'doc-2']);

  // Relevance floor still prevents weak unrelated noise from leapfrogging
  const withWeakNoise = [
    pool[0],
    pool[1],
    makeCand('doc-noise', 0.15, 'Unrelated Ancient History Quiz', 'Harappan seals and pottery trade routes.'),
  ];
  const floored = selectDiverseCandidates(withWeakNoise, { maxSelect: 2 });
  assert.deepEqual(floored.map(c => c.it.doc_id), ['doc-1', 'doc-2']);
});

test('extractCandidateLexicalTokenSet stays compact by excluding bloated bodyWords/qWords', () => {
  const item: Record<string, any> = {
    title: 'Basel Capital Adequacy',
    summary: 'Minimum tier-one CRAR norms for banks.',
    questions: Array.from({ length: 10 }, (_, i) => `questiontoken${i} unique filler`),
    body_tf: Array.from({ length: 50 }, (_, i) => `bodytoken${i}*2`).join(' '),
  };
  prepItemBm25(item);
  const tokens = extractCandidateLexicalTokenSet({ it: item });
  assert.equal(tokens.has('basel'), true);
  assert.equal(tokens.has('crar'), true);
  assert.equal(tokens.has('bodytoken0'), false);
  assert.equal(tokens.has('questiontoken0'), false);
});

test('selectDiverseCandidates suppresses verbatim cross-doc clones even at 0.96x top-1 score', () => {
  const mk = (docId: string, rrf: number, title: string, summary: string) => ({
    rrf,
    it: {
      doc_id: docId,
      url: `https://kb/${docId}.md`,
      subject: 'ga',
      kind: 'session_digest',
      outcome: 'BOTTLENECK',
      title,
      summary,
    },
  });
  const pool = [
    mk('orig', 1.0, 'RBI Repo Rate Cut Monetary Policy Committee', 'Repo rate stands at 6.00% effective February following MPC review.'),
    mk('clone', 0.96, 'RBI Repo Rate Cut Monetary Policy Committee', 'Repo rate stands at 6.00% effective February following MPC review.'),
    mk('distinct', 0.80, 'Statutory Liquidity Ratio Cash Reserve Norms', 'Scheduled banks maintain SLR and CRR reserve ratios under RBI rules.'),
  ];
  const selected = selectDiverseCandidates(pool, { maxSelect: 2, adaptiveK: false });
  assert.deepEqual(selected.map(c => c.it.doc_id), ['orig', 'distinct']);
});

