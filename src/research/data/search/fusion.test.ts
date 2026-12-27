import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DENSE_DBSF_MIN_STD,
  assessChannelQuality,
  normalizeDbsf,
  rrfFuseCandidates,
} from './rerank-filter';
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

  // Constant positive channel stays 1.0 even when minStd > 0
  assert.deepEqual(normalizeDbsf([0.5, 0.5, 0.5, 0.5, 0], { minStd: DENSE_DBSF_MIN_STD }), [1, 1, 1, 1, 0]);

  // Ultra-tight dense noise cluster is damped when minStd is supplied
  const noisyTight = [0.307, 0.306, 0.305, 0.304, 0.303, 0.302];
  const rawSpread = normalizeDbsf(noisyTight);
  const dampedSpread = normalizeDbsf(noisyTight, { minStd: DENSE_DBSF_MIN_STD });
  assert.ok(
    dampedSpread[0] - dampedSpread[5] < (rawSpread[0] - rawSpread[5]) * 0.15,
    'minStd must prevent stretching tiny dense jitter across [0, 1]'
  );

  // Heavy-tailed top scores exceeding μ + 3σ keep strict ordering instead of flattening to 1.0
  const heavyTail = [145, 90, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5];
  const htNorm = normalizeDbsf(heavyTail);
  assert.equal(htNorm[0], 1);
  assert.ok(htNorm[1] < 0.99 && htNorm[1] > htNorm[2], 'heavy-tailed #1 and #2 must not flatten to identical 1.0');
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

test('fuseLocalAndWebHitsRrf is scale-invariant across disparate web vs local raw score ranges', () => {
  const webHits = [
    { id: 'w1', index: 1, citeKey: 'W1', title: 'Alpha', url: 'https://ex.com/1', domain: 'ex.com', snippet: 'note', provider: 'brave' as const, score: 1.0 },
    { id: 'w2', index: 2, citeKey: 'W2', title: 'Beta', url: 'https://ex.com/2', domain: 'ex.com', snippet: 'note', provider: 'brave' as const, score: 0.5 },
  ];
  const localHits = [
    { index: 1, citeKey: 'S1', title: 'Alpha', url: 'https://kb/1', relPath: '1.md', snippet: 'note', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const, score: 0.08 },
    { index: 2, citeKey: 'S2', title: 'Beta', url: 'https://kb/2', relPath: '2.md', snippet: 'note', sourceKind: 'local_kb' as const, provider: 'kb_hybrid' as const, score: 0.04 },
  ];
  const out = fuseLocalAndWebHitsRrf({ webHits, localHits, query: 'unrelated' });
  assert.equal(out.unifiedHits[0].unifiedRrfScore, out.unifiedHits[1].unifiedRrfScore);
  assert.equal(out.unifiedHits[2].unifiedRrfScore, out.unifiedHits[3].unifiedRrfScore);
  assert.deepEqual(
    out.unifiedHits.map(u => u.sourceKind),
    ['web', 'local_kb', 'local_kb', 'web']
  );

  // Equal raw scores within each channel (σ = 0 fallback) still interleave fairly despite raw magnitude gap
  const flatOut = fuseLocalAndWebHitsRrf({
    webHits: webHits.map(w => ({ ...w, score: 0.9 })),
    localHits: localHits.map(l => ({ ...l, score: 0.07 })),
    query: 'unrelated',
  });
  assert.deepEqual(
    flatOut.unifiedHits.map(u => u.sourceKind),
    ['web', 'local_kb', 'local_kb', 'web']
  );
});

test('assessChannelQuality identifies empty, small, healthy, low-peak, and flat-spread channels', () => {
  assert.equal(assessChannelQuality([0, 0, 0], 'lex').reason, 'empty');
  assert.equal(assessChannelQuality([0.8, 0.8, 0.8], 'vec').degraded, false);
  assert.equal(assessChannelQuality([0.8, 0.8, 0.8], 'vec').reason, 'too_few');

  assert.equal(assessChannelQuality([0.28, 0.27, 0.26, 0.25], 'vec').reason, 'low_peak');
  assert.equal(assessChannelQuality([0.55, 0.54, 0.535, 0.53], 'vec').reason, 'flat_spread');
  assert.equal(assessChannelQuality([0.84, 0.62, 0.45, 0.30], 'vec').reason, 'ok');

  assert.equal(assessChannelQuality([0.5, 0.4, 0.3, 0.2], 'lex').reason, 'low_peak');
  assert.equal(assessChannelQuality([1.25, 1.24, 1.23, 1.22], 'lex').reason, 'flat_spread');
  assert.equal(assessChannelQuality([8.0, 5.2, 2.4, 1.1], 'lex').reason, 'ok');
});

test('rrfFuseCandidates weakest-link guard isolates a degraded channel and honors opt-out', () => {
  // Flat dense noise (spread ~0.006, peak 0.56) inverted against strong lexical scores
  const flatVecPool = [
    { bm: 9.0, chamfer: 0.55, it: { doc_id: 'lex1', url: 'https://kb/l1', title: 'Lex 1' } },
    { bm: 7.0, chamfer: 0.555, it: { doc_id: 'lex2', url: 'https://kb/l2', title: 'Lex 2' } },
    { bm: 3.0, chamfer: 0.56, it: { doc_id: 'lex3', url: 'https://kb/l3', title: 'Lex 3' } },
    { bm: 1.0, chamfer: 0.565, it: { doc_id: 'lex4', url: 'https://kb/l4', title: 'Lex 4' } },
  ];
  const guardedVec = rrfFuseCandidates(flatVecPool.map(c => ({ ...c })), true, { query: 'repo rate' });
  assert.equal(guardedVec[0].degradedChannel, 'vec');
  assert.equal(guardedVec[0].it.doc_id, 'lex1');
  assert.ok(Math.abs(guardedVec[0].ccScore - guardedVec[0].normBm) < 1e-4);

  // Opting out restores standard convex blending
  const unguardedVec = rrfFuseCandidates(flatVecPool.map(c => ({ ...c })), true, {
    query: 'repo rate',
    weakestLinkGuard: false,
  });
  assert.equal(unguardedVec[0].degradedChannel, null);
  assert.notEqual(unguardedVec[0].ccScore, unguardedVec[0].normBm);

  // Low-peak lexical noise (peak 0.6 < 0.8) falls back cleanly to healthy vectors
  const noisyLexPool = [
    { bm: 0.6, chamfer: 0.30, it: { doc_id: 'v4', url: 'https://kb/v4', title: 'V4' } },
    { bm: 0.5, chamfer: 0.88, it: { doc_id: 'v1', url: 'https://kb/v1', title: 'V1' } },
    { bm: 0.4, chamfer: 0.62, it: { doc_id: 'v2', url: 'https://kb/v2', title: 'V2' } },
    { bm: 0.2, chamfer: 0.44, it: { doc_id: 'v3', url: 'https://kb/v3', title: 'V3' } },
  ];
  const guardedLex = rrfFuseCandidates(noisyLexPool.map(c => ({ ...c })), true, { query: 'monetary stance' });
  assert.equal(guardedLex[0].degradedChannel, 'lex');
  assert.equal(guardedLex[0].it.doc_id, 'v1');
  assert.ok(Math.abs(guardedLex[0].ccScore - guardedLex[0].normChamfer) < 1e-4);

  // When BOTH channels are degraded, neither is dropped
  const bothBadPool = [
    { bm: 0.5, chamfer: 0.28, it: { doc_id: 'b1', url: 'https://kb/b1', title: 'B1' } },
    { bm: 0.4, chamfer: 0.27, it: { doc_id: 'b2', url: 'https://kb/b2', title: 'B2' } },
    { bm: 0.3, chamfer: 0.26, it: { doc_id: 'b3', url: 'https://kb/b3', title: 'B3' } },
    { bm: 0.2, chamfer: 0.25, it: { doc_id: 'b4', url: 'https://kb/b4', title: 'B4' } },
  ];
  const bothBad = rrfFuseCandidates(bothBadPool.map(c => ({ ...c })), true, { query: 'ambiguous' });
  assert.equal(bothBad[0].degradedChannel, null);
});

test('rrfFuseCandidates degraded fallback matches single-channel envelopeScale and ignores sub-threshold vec noise', () => {
  // Degraded vector channel must match pure lexical envelope (no ~2.15x hybrid inflation)
  const flatVecPool = [
    { bm: 9.0, chamfer: 0.55, it: { doc_id: 'lex1', url: 'https://kb/l1', title: 'Lex 1' } },
    { bm: 7.0, chamfer: 0.555, it: { doc_id: 'lex2', url: 'https://kb/l2', title: 'Lex 2' } },
    { bm: 3.0, chamfer: 0.56, it: { doc_id: 'lex3', url: 'https://kb/l3', title: 'Lex 3' } },
    { bm: 1.0, chamfer: 0.565, it: { doc_id: 'lex4', url: 'https://kb/l4', title: 'Lex 4' } },
  ];
  const guardedVec = rrfFuseCandidates(flatVecPool.map(c => ({ ...c })), true, { query: 'repo rate' });
  const lexOnly = rrfFuseCandidates(flatVecPool.map(c => ({ ...c })), false, { query: 'repo rate' });
  assert.equal(guardedVec[0].degradedChannel, 'vec');
  assert.ok(Math.abs(guardedVec[0].rrf - lexOnly[0].rrf) < 1e-6);

  // Degraded lexical channel must match pure vector envelope
  const noisyLexPool = [
    { bm: 0.6, chamfer: 0.30, it: { doc_id: 'v4', url: 'https://kb/v4', title: 'V4' } },
    { bm: 0.5, chamfer: 0.88, it: { doc_id: 'v1', url: 'https://kb/v1', title: 'V1' } },
    { bm: 0.4, chamfer: 0.62, it: { doc_id: 'v2', url: 'https://kb/v2', title: 'V2' } },
    { bm: 0.2, chamfer: 0.44, it: { doc_id: 'v3', url: 'https://kb/v3', title: 'V3' } },
  ];
  const guardedLex = rrfFuseCandidates(noisyLexPool.map(c => ({ ...c })), true, { query: 'monetary stance' });
  const vecOnly = rrfFuseCandidates(
    noisyLexPool.map(c => ({ ...c, bm: 0 })),
    true,
    { query: 'monetary stance' }
  );
  assert.equal(guardedLex[0].degradedChannel, 'lex');
  assert.ok(Math.abs(guardedLex[0].rrf - vecOnly[0].rrf) < 1e-6);

  // Stray sub-0.25 dense noise must not deflate median and mask a flat active vector cluster
  const withSubFloorNoise = [0.55, 0.545, 0.54, 0.535, 0.05, 0.04, 0.03, 0.02];
  assert.equal(assessChannelQuality(withSubFloorNoise, 'vec').reason, 'ok');
  assert.equal(
    assessChannelQuality(withSubFloorNoise, 'vec', { minPositive: 0.25 }).reason,
    'flat_spread'
  );
});

test('assessChannelQuality quickselect median matches sorted reference across duplicates and even/odd lengths', () => {
  const cases = [
    [5, 5, 5, 5, 5, 5],
    [10, 1, 9, 2, 8, 3, 7],
    [10, 1, 9, 2, 8, 3, 7, 4],
    [1.2, 5.0, 1.2, 1.2, 9.0, 1.2, 3.3, 1.2, 4.4],
  ];
  for (const arr of cases) {
    const res = assessChannelQuality(arr, 'lex');
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    const expected = (s.length & 1) ? s[m] : 0.5 * (s[m - 1] + s[m]);
    assert.ok(Math.abs(res.median - expected) < 1e-12);
    assert.equal(res.peak, s[s.length - 1]);
  }
});
