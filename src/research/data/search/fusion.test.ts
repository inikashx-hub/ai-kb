import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDbsf, rrfFuseCandidates } from './rerank-filter';
import { fuseLocalAndWebHitsRrf } from '../../mcp/web-search-planning';

test('normalizeDbsf clips outliers, preserves zero-channel absence, and falls back cleanly', () => {
  assert.deepEqual(normalizeDbsf([]), []);
  assert.deepEqual(normalizeDbsf([0, 0, 0]), [0, 0, 0]);
  assert.deepEqual(normalizeDbsf([5, 0, 0, 0, 0]), [1, 0, 0, 0, 0]);
  // < 4 positive entries uses ratio-to-max
  const small = normalizeDbsf([10, 5, 0, 2]);
  assert.equal(small[0], 1);
  assert.equal(small[1], 0.5);
  assert.equal(small[2], 0);
  assert.equal(small[3], 0.2);

  // >= 4 equal positive entries (σ = 0) stays 1 for positives, 0 for absent
  assert.deepEqual(normalizeDbsf([4, 4, 4, 4, 0]), [1, 1, 1, 1, 0]);

  // Dense tight cluster spreads meaningful relative gaps instead of flattening
  const dense = normalizeDbsf([0.85, 0.82, 0.79, 0.76, 0.75, 0]);
  assert.equal(dense[5], 0);
  assert.ok(dense[0] > dense[1] && dense[1] > dense[2] && dense[2] > dense[3] && dense[3] > dense[4]);
  assert.ok(dense[0] - dense[4] > 0.35, 'DBSF should separate tight dense scores cleanly');
});

test('rrfFuseCandidates uses convex DBSF fusion to preserve magnitude gaps and legacy envelope', () => {
  // Rank-only RRF would score A and B almost identically despite B having a massive vector margin drop
  // while A is strong in both channels and C has a tiny BM margin.
  const candidates = [
    { bm: 8.0, chamfer: 0.84, it: { doc_id: 'd1', url: 'https://kb/1', title: 'Doc 1' } },
    { bm: 7.8, chamfer: 0.30, it: { doc_id: 'd2', url: 'https://kb/2', title: 'Doc 2' } },
    { bm: 2.0, chamfer: 0.83, it: { doc_id: 'd3', url: 'https://kb/3', title: 'Doc 3' } },
    { bm: 1.8, chamfer: 0.28, it: { doc_id: 'd4', url: 'https://kb/4', title: 'Doc 4' } },
  ];
  const fused = rrfFuseCandidates(candidates, true, { query: 'monetary policy' });
  assert.equal(fused[0].it.doc_id, 'd1');
  // Doc 3 (huge chamfer lead over Doc 2) should beat Doc 2 (tiny bm lead over Doc 1) under convex DBSF
  assert.equal(fused[1].it.doc_id, 'd3');
  assert.ok(fused[0].rrf <= 0.16 && fused[0].rrf > 0, 'keeps legacy hybrid RRF envelope scale');
  assert.ok(fused[0].ccScore >= 0 && fused[0].ccScore <= 1);
  assert.ok(fused[0].normBm > fused[3].normBm);
  assert.ok(fused[0].normChamfer > fused[1].normChamfer);
});

test('fuseLocalAndWebHitsRrf balances scoreless ties with alternating interleave instead of web-only bias', () => {
  const webHits = [
    { id: 'w1', index: 1, citeKey: 'W1', title: 'Alpha', url: 'https://ex.com/1', domain: 'ex.com', snippet: 'note', provider: 'brave' as const },
    { id: 'w2', index: 2, citeKey: 'W2', title: 'Beta', url: 'https://ex.com/2', domain: 'ex.com', snippet: 'note', provider: 'brave' as const },
  ];
  const localHits = [
    { index: 1, citeKey: 'S1', title: 'Alpha', url: 'https://kb/1', relPath: '1.md', snippet: 'note', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const },
    { index: 2, citeKey: 'S2', title: 'Beta', url: 'https://kb/2', relPath: '2.md', snippet: 'note', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const },
  ];
  const out = fuseLocalAndWebHitsRrf({ webHits, localHits, query: 'unrelated' });
  assert.deepEqual(
    out.unifiedHits.map(u => u.sourceKind),
    ['web', 'local_kb', 'local_kb', 'web']
  );
});

test('fuseLocalAndWebHitsRrf preserves intra-channel score margins via DBSF when scores exist', () => {
  const webHits = [
    { id: 'w1', index: 1, citeKey: 'W1', title: 'Top Web', url: 'https://ex.com/1', domain: 'ex.com', snippet: 'repo', provider: 'brave' as const, score: 0.9 },
    { id: 'w2', index: 2, citeKey: 'W2', title: 'Weak Web', url: 'https://ex.com/2', domain: 'ex.com', snippet: 'repo', provider: 'brave' as const, score: 0.1 },
  ];
  const localHits = [
    { index: 1, citeKey: 'S1', title: 'Top Local', url: 'https://kb/1', relPath: '1.md', snippet: 'repo', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const, score: 0.8 },
    { index: 2, citeKey: 'S2', title: 'Close Local', url: 'https://kb/2', relPath: '2.md', snippet: 'repo', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const, score: 0.78 },
  ];
  const out = fuseLocalAndWebHitsRrf({ webHits, localHits, query: 'repo' });
  // Close Local (0.78/0.80 = 0.975) must outrank Weak Web (0.10/0.90 = 0.111) under DBSF
  const weakWebIdx = out.unifiedHits.findIndex(u => u.url === 'https://ex.com/2');
  const closeLocalIdx = out.unifiedHits.findIndex(u => u.url === 'https://kb/2');
  assert.ok(closeLocalIdx < weakWebIdx);
});
