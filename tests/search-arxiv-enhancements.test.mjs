import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  BM25_PLUS_DELTA,
  SMOOTH_MAX_DEFAULT_BLEND,
  SMOOTH_MAX_DEFAULT_TEMP,
  assessChannelQuality,
  bm25fScore,
  buildFlixShardIndex,
  buildMuveraProjectionTables,
  calibrateSufficiencyThreshold,
  centerNormalizeVec,
  centerQueryVecs,
  computeBm25BodyWeight,
  evaluateRetrievalSufficiency,
  normalizeEmpiricalCdf,
  queryFlixShard,
  rrfFuseCandidates,
  runHybridSearchPipeline,
  scoreChamferMultiVec,
  selectDiverseCandidates,
  stitchCoherentDocumentUnits,
  tokenizeQuery,
} from '../web/lib/search-core.mjs';
import {
  calibrateSufficiencyGateFromCases,
  evaluateBm25PlusLongVsShortRecall,
  evaluateFusionTaxWinLoss,
} from '../web/lib/kb-eval-core.mjs';
import { executeKbToolCore } from '../web/research/data/kb-tools.js';
import { buildToolInstructionsSection } from '../web/research/studio/project-helpers.js';

function makeUnitVec(seedVec) {
  const norm = Math.sqrt(seedVec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return seedVec.map(v => v / norm);
}

test('BM25+ lower-bound TF floor boosts matched long documents monotonically without altering legacy default', () => {
  const query = 'compound interest formula';
  const qTok = tokenizeQuery(query);
  const idf = { compound: 2.1, interest: 1.6, formula: 1.9 };
  const filler = Array.from({ length: 420 }, (_, i) => `fillerword${i}:1`).join(' ');
  const longDoc = {
    doc_id: 'long-compendium',
    title: 'Quantitative Aptitude Compendium',
    body_tf: `compound:1 interest:1 formula:1 ${filler}`,
  };
  const shortDoc = {
    doc_id: 'short-note',
    title: 'Quick Note',
    body_tf: 'compound:1 interest:1 formula:1',
  };

  const legacyLong = bm25fScore(longDoc, qTok, query, idf, 200);
  const zeroDeltaLong = bm25fScore(longDoc, qTok, query, idf, 200, undefined, { bm25PlusDelta: 0 });
  const plusLong = bm25fScore(longDoc, qTok, query, idf, 200, undefined, { bm25PlusDelta: 0.75 });
  const legacyShort = bm25fScore(shortDoc, qTok, query, idf, 200);
  const plusShort = bm25fScore(shortDoc, qTok, query, idf, 200, undefined, { bm25PlusDelta: 0.75 });

  assert.equal(legacyLong.score, zeroDeltaLong.score);
  assert.ok(plusLong.score > legacyLong.score, 'BM25+ delta must raise long-doc matched score');
  // Ratio gain on the penalized long doc should exceed the short doc gain.
  assert.ok(
    plusLong.score / legacyLong.score > plusShort.score / legacyShort.score,
    'BM25+ must relatively lift penalized long docs more than short docs'
  );
  // Zero-match doc must still score strictly 0 (score-shift property).
  const miss = bm25fScore({ doc_id: 'miss', title: 'History', body_tf: 'battle*3' }, qTok, query, idf, 200, undefined, { bm25PlusDelta: 1.0 });
  assert.equal(miss.score, 0);

  // FLIX shard omits unused eager bm25p_w bloat and stays lean/compatible with JS & Python.
  const flixItems = [
    { doc_id: 'long-1', title: 'Compendium', body_tf: 'compound*2 interest*1', summary: 'Long reference chapter.' },
    { doc_id: 'short-1', title: 'Quick Note', body_tf: 'interest*1', summary: 'Short note.' },
  ];
  const flixShard = { items: flixItems.map(x => ({ ...x })) };
  const jsFlix = buildFlixShardIndex(flixShard);
  assert.equal(BM25_PLUS_DELTA, 0);
  assert.equal(jsFlix.bm25p_w, undefined);
  assert.equal(jsFlix.bm25p_delta, undefined);
  assert.equal(jsFlix.bm25p_scale, undefined);

  const qRes = queryFlixShard(flixShard, { qTokObj: tokenizeQuery('compound interest'), rawQ: 'compound interest' });
  assert.equal(qRes.hasEagerBm25p, false);
  const eagerScores = qRes.scoreEagerBm25pBody(['compound', 'interest'], { compound: 2.0, interest: 1.5 });
  assert.equal(eagerScores[0], 0);
  assert.equal(eagerScores[1], 0);

  const pyFlixOut = execFileSync('python3', ['-c', `
import json, importlib.util, pathlib
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
items = json.loads(r'''${JSON.stringify(flixItems)}''')
print(json.dumps(m.build_flix_shard_index_py(items)))
  `], { encoding: 'utf8' });
  const pyFlix = JSON.parse(pyFlixOut);
  assert.equal(pyFlix.bm25p_w, undefined);
  assert.equal(pyFlix.bm25p_delta, undefined);
  assert.equal(pyFlix.bm25p_scale, undefined);
  assert.deepEqual(jsFlix.dl, pyFlix.dl);
  assert.equal(jsFlix.avg_dl, pyFlix.avg_dl);

  const recallReport = evaluateBm25PlusLongVsShortRecall([
    { id: 'c1', lengthBucket: 'long_compendium', expectedIds: ['long-1'], legacyRetrievedIds: ['other'], bm25PlusRetrievedIds: ['long-1'] },
    { id: 'c2', lengthBucket: 'short_note', expectedIds: ['short-1'], legacyRetrievedIds: ['short-1'], bm25PlusRetrievedIds: ['short-1'] },
  ], 1);
  assert.equal(recallReport.longCompendium.legacyHitRate, 0);
  assert.equal(recallReport.longCompendium.bm25PlusHitRate, 1);
  assert.equal(recallReport.longCompendium.delta, 1);
  assert.equal(recallReport.shortNote.delta, 0);
});

test('normalizeEmpiricalCdf handles ties, non-positives, and singletons without Gaussian assumptions', () => {
  assert.deepEqual(normalizeEmpiricalCdf([]), []);
  assert.deepEqual(normalizeEmpiricalCdf([0, -2, NaN]), [0, 0, 0]);
  assert.deepEqual(normalizeEmpiricalCdf([0, 42, -1]), [0, 1, 0]);
  // Sorted positive values: [2, 2, 10, 100] -> avg ranks [1.5, 1.5, 3, 4] / 4
  const ecdf = normalizeEmpiricalCdf([10, 0, 100, 2, 2]);
  assert.deepEqual(ecdf, [0.75, 0, 1.0, 0.375, 0.375]);
});

test('assessChannelQuality exposes peakMargin and Fusion-Tax guard rescues dominant single-channel hit', () => {
  const lexQ = assessChannelQuality([18, 5, 4, 3, 2], 'lex');
  assert.ok(lexQ.peakMargin > 0.7);
  assert.equal(lexQ.secondPeak, 5);

  const mk = (id, bm, chamfer) => ({
    it: { doc_id: id, title: id, date: '2026-01-01' },
    bm,
    chamfer,
    clauseRisk: 0,
    lexClauseRisk: 0,
  });
  // Exact-match doc wins decisively on BM25 (missing from dense index), while dense peers form a flat cluster.
  const pool = () => [
    mk('exact-target', 10, 0),
    mk('dense-noise-1', 5.5, 0.62),
    mk('dense-noise-2', 4.0, 0.60),
    mk('dense-noise-3', 3.5, 0.59),
    mk('dense-noise-4', 3.0, 0.58),
    mk('dense-noise-5', 2.5, 0.57),
  ];

  const metaOff = {};
  const fusedOff = rrfFuseCandidates(pool(), true, {
    fusionTaxGuard: false,
    weakestLinkGuard: false,
    metaOut: metaOff,
  });
  assert.equal(metaOff.fusionTaxBypass, null);
  assert.equal(fusedOff[0].it.doc_id, 'dense-noise-1');
  assert.equal(fusedOff.findIndex(c => c.it.doc_id === 'exact-target'), 4);

  const metaOnEcdf = {};
  const fusedOnEcdf = rrfFuseCandidates(pool(), true, {
    fusionTaxGuard: true,
    weakestLinkGuard: false,
    scoreNorm: 'ecdf',
    metaOut: metaOnEcdf,
  });
  assert.equal(metaOnEcdf.fusionTaxBypass, 'lex');
  assert.equal(metaOnEcdf.scoreNorm, 'ecdf');
  assert.equal(fusedOnEcdf[0].it.doc_id, 'exact-target');

  const metaOnDbsf = {};
  const fusedOnDbsf = rrfFuseCandidates(pool(), true, {
    fusionTaxGuard: true,
    weakestLinkGuard: false,
    scoreNorm: 'dbsf',
    metaOut: metaOnDbsf,
  });
  assert.equal(metaOnDbsf.fusionTaxBypass, 'lex');
  assert.equal(metaOnDbsf.scoreNorm, 'dbsf');
  assert.equal(fusedOnDbsf[0].it.doc_id, 'exact-target');

  // coverageRatio reflects fraction of pool with active positive scores
  const covQ = assessChannelQuality([10, 0, 5, 0], 'lex');
  assert.equal(covQ.coverageRatio, 0.5);
  assert.equal(assessChannelQuality([0, 0], 'vec').coverageRatio, 0);

  // Small pools (< 4 hits on the flat channel) must NOT trigger dominance bypass
  const tinyFlatVecPool = [
    mk('exact-target', 10, 0),
    mk('dense-noise-1', 5.5, 0.62),
    mk('dense-noise-2', 4.0, 0.60),
    mk('dense-noise-3', 3.5, 0.59),
  ];
  const metaTiny = {};
  rrfFuseCandidates(tinyFlatVecPool, true, {
    fusionTaxGuard: true,
    weakestLinkGuard: false,
    metaOut: metaTiny,
  });
  assert.equal(metaTiny.fusionTaxBypass, null);

  // Per-query win/loss benchmark tracks individual regressions cleanly
  const wl = evaluateFusionTaxWinLoss([
    { id: 'q1', expectedIds: ['a'], baselineIds: ['b', 'a'], candidateIds: ['a', 'b'] },
    { id: 'q2', expectedIds: ['a'], baselineIds: ['a', 'b'], candidateIds: ['b', 'a'] },
    { id: 'q3', expectedIds: ['a'], baselineIds: ['a'], candidateIds: ['a'] },
  ], 3);
  assert.equal(wl.wins, 1);
  assert.equal(wl.losses, 1);
  assert.equal(wl.ties, 1);
  assert.deepEqual(wl.regressedIds, ['q2']);
});

test('Smooth-MaxSim LogSumExp dampens isolated spike hijacking and stays <= hard MaxSim', () => {
  const q = makeUnitVec([1, 0, 0, 0]);
  // Spike doc: 1 exact boilerplate match + 3 completely unrelated facets
  const spikeDoc = [
    { f: 'boilerplate', d: makeUnitVec([1, 0, 0, 0]) },
    { f: 'concept', d: makeUnitVec([0, 1, 0, 0]) },
    { f: 'concept', d: makeUnitVec([0, 0, 1, 0]) },
    { f: 'concept', d: makeUnitVec([0, 0, 0, 1]) },
  ];
  // Corroborated doc: 3 strong matches + 1 moderate match
  const strongDoc = [
    { f: 'concept', d: makeUnitVec([0.92, 0.39, 0, 0]) },
    { f: 'concept', d: makeUnitVec([0.92, 0, 0.39, 0]) },
    { f: 'concept', d: makeUnitVec([0.92, 0, 0, 0.39]) },
    { f: 'concept', d: makeUnitVec([0.85, 0.52, 0, 0]) },
  ];

  const hardSpike = scoreChamferMultiVec([q], spikeDoc);
  const hardStrong = scoreChamferMultiVec([q], strongDoc);
  assert.equal(hardSpike.smoothApplied, false);
  assert.ok(hardSpike.chamfer > hardStrong.chamfer, 'hard MaxSim lets single spike win');

  const smoothSpike = scoreChamferMultiVec([q], spikeDoc, { smoothMaxTemp: 0.2, smoothMaxBlend: 0.6 });
  const smoothStrong = scoreChamferMultiVec([q], strongDoc, { smoothMaxTemp: 0.2, smoothMaxBlend: 0.6 });
  assert.equal(smoothSpike.smoothApplied, true);
  assert.equal(SMOOTH_MAX_DEFAULT_TEMP, 0.2);
  assert.equal(SMOOTH_MAX_DEFAULT_BLEND, 0.35);
  assert.ok(smoothSpike.chamfer <= hardSpike.chamfer + 1e-9, 'mean-calibrated LSE must never exceed hard MaxSim');
  assert.ok(smoothStrong.chamfer <= hardStrong.chamfer + 1e-9);
  assert.ok(smoothStrong.chamfer > smoothSpike.chamfer, 'Smooth-MaxSim promotes corroborated facets above isolated spike');

  // Verify pipeline defaults enable Smooth-MaxSim and forward it into resSiftOpts (residual hop)
  const pipelineSrc = execFileSync('python3', ['-c', 'print(open("src/research/data/search/pipeline.ts", encoding="utf-8").read())'], { encoding: 'utf8' });
  assert.equal((pipelineSrc.match(/SMOOTH_MAX_DEFAULT_TEMP/g) || []).length >= 4, true);
  assert.equal((pipelineSrc.match(/SMOOTH_MAX_DEFAULT_BLEND/g) || []).length >= 4, true);
});

test('Zero-LLM retrieval sufficiency gate and split-conformal calibration flag weak evidence accurately', async () => {
  const empty = evaluateRetrievalSufficiency({ candidates: [] });
  assert.equal(empty.sufficient, false);
  assert.equal(empty.recommendWebEscalation, true);
  assert.equal(empty.action, 'escalate_web_or_abstain');
  assert.match(empty.guidance, /web|abstain/i);
  assert.equal(empty.reason, 'empty_candidates');

  const strong = evaluateRetrievalSufficiency({
    candidates: [
      { rrf: 0.12, bm: 14, chamfer: 0.78 },
      { rrf: 0.06, bm: 5, chamfer: 0.45 },
      { rrf: 0.04, bm: 3, chamfer: 0.38 },
      { rrf: 0.03, bm: 2, chamfer: 0.32 },
    ],
    useVectors: true,
    isMultiClause: true,
    minClauseSim: 0.62,
  });
  assert.equal(strong.sufficient, true);
  assert.equal(strong.recommendWebEscalation, false);
  assert.equal(strong.action, 'answer');
  assert.equal(strong.reason, 'strong_evidence');

  // Even at default threshold (0.48) with strong top-1 score, missing one query clause fails sufficiency.
  const missingClauseDefaultThresh = evaluateRetrievalSufficiency({
    candidates: [
      { rrf: 0.12, bm: 14, chamfer: 0.78 },
      { rrf: 0.06, bm: 5, chamfer: 0.45 },
      { rrf: 0.04, bm: 3, chamfer: 0.38 },
      { rrf: 0.03, bm: 2, chamfer: 0.32 },
    ],
    useVectors: true,
    isMultiClause: true,
    minClauseSim: 0.20,
  });
  assert.equal(missingClauseDefaultThresh.sufficient, false);
  assert.equal(missingClauseDefaultThresh.recommendWebEscalation, true);
  assert.equal(missingClauseDefaultThresh.reason, 'missing_clause_coverage');

  const tau = calibrateSufficiencyThreshold([0.1, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55], 0.2);
  // n = 9, ceil((9 + 1) * (1 - 0.2)) - 1 = 7 -> valid[7] = 0.5
  assert.equal(tau, 0.5);

  const calReport = calibrateSufficiencyGateFromCases(
    [
      { id: 'n1', hasSufficientEvidence: false, sufficiencyScore: 0.15 },
      { id: 'n2', hasSufficientEvidence: false, sufficiencyScore: 0.25 },
      { id: 'n3', hasSufficientEvidence: false, sufficiencyScore: 0.32 },
      { id: 'n4', hasSufficientEvidence: false, retrievalSufficiency: { score: 0.44 } },
      { id: 'p1', hasSufficientEvidence: true, retrievalSufficiency: { score: 0.76 } },
      { id: 'p2', hasSufficientEvidence: true, retrievalSufficiency: { score: 0.84 } },
    ],
    { alpha: 0.2 }
  );
  assert.equal(calReport.threshold, 0.44);
  assert.equal(calReport.falseSufficientRate, 0.25);
  assert.equal(calReport.trueSufficientRecall, 1);

  // executeKbToolCore surfaces retrievalSufficiency, webEscalationRecommended, and caveat when weak
  const weakToolOut = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'quantum cryptography Basel IV draft', topK: 3 },
    { filterEnabled: false },
    {
      pipelineAdapters: {
        loadBootstrap: () => ({
          catalog: { topics: [], general_shards: [{ shard_id: 's', idx_path: '_ai_bundles/idx/s.json', units_count: 1 }], global_df: {}, total_units: 1 },
          fdeRouter: { entries: [] },
          fdeTables: null,
          sessions: [],
        }),
        loadShards: () => {},
        getShard: () => ({
          shard_id: 's',
          idx_path: '_ai_bundles/idx/s.json',
          items: [{ doc_id: 'd1', url: 'kb://d1', title: 'Unrelated Note', summary: 'Ratio basics.' }],
        }),
        getVecShard: () => null,
      },
    }
  );
  assert.equal(weakToolOut.toolResult.retrievalSufficiency.sufficient, false);
  assert.equal(weakToolOut.toolResult.webEscalationRecommended, true);
  assert.match(weakToolOut.toolResult.sufficiencyCaveat, /web|abstain/i);
  assert.match(weakToolOut.summary, /INSUFFICIENT_CONTEXT/);

  const instr = buildToolInstructionsSection('tutor');
  assert.match(instr, /Retrieval Sufficiency Gate/i);
  assert.match(instr, /web_browse_extract/i);
});

test('runHybridSearchPipeline surfaces retrievalSufficiency and forwards bm25PlusDelta / fusionTaxGuard / scoreNorm', async () => {
  const shardId = 'arxiv_eval';
  const idxPath = '_ai_bundles/idx/arxiv_eval.json';
  const shard = {
    shard_id: shardId,
    idx_path: idxPath,
    items: [
      {
        doc_id: 'doc-1',
        url: 'kb://doc-1',
        title: 'RBI Standing Deposit Facility Rules',
        summary: 'SDF absorbs excess liquidity without collateral at 25 bps below repo rate.',
        body_tf: 'sdf:3 standing:2 deposit:2 facility:2 collateral:2 repo:2 rbi:2',
        keywords: ['sdf', 'rbi', 'repo', 'collateral'],
      },
      {
        doc_id: 'doc-2',
        url: 'kb://doc-2',
        title: 'English Grammar Prepositions',
        summary: 'Common preposition errors in banking exams.',
        body_tf: 'preposition:3 grammar:2 error:2',
        keywords: ['grammar', 'preposition'],
      },
      {
        doc_id: 'doc-3',
        url: 'kb://doc-3',
        title: 'Seasonal Money Market Notes',
        summary: 'Short liquidity update for treasury desks.',
        body_tf: 'treasury:2 seasonal:1',
        keywords: ['treasury'],
      },
    ],
  };
  const catalog = {
    topics: [],
    general_shards: [{ shard_id: shardId, idx_path: idxPath, units_count: shard.items.length }],
    global_df: { sdf: 1, rbi: 1, collateral: 1 },
    total_units: shard.items.length,
  };
  const res = await runHybridSearchPipeline(
    {
      query: 'SDF collateral RBI',
      intent: 'search',
      bm25PlusDelta: 0.75,
      scoreNorm: 'ecdf',
      fusionTaxGuard: true,
      enableResidualHop: false,
      filterEnabled: false,
    },
    {
      loadBootstrap: () => ({ catalog, fdeRouter: { entries: [] }, fdeTables: null, sessions: [] }),
      loadShards: () => {},
      getShard: p => (String(p).replace(/^\/+/, '') === idxPath ? shard : null),
      getVecShard: () => null,
    }
  );

  assert.equal(res.candidates[0].it.doc_id, 'doc-1');
  assert.equal(res.fusionTaxBypass, null);
  assert.equal(res.scoreNorm, 'ecdf');
  assert.ok(res.retrievalSufficiency && typeof res.retrievalSufficiency.sufficient === 'boolean');
  assert.equal(res.retrievalSufficiency.sufficient, true);
  assert.equal(res.retrievalSufficiency.recommendWebEscalation, false);

  // Pipeline defaults to BM25_PLUS_DELTA when bm25PlusDelta is omitted, and respects explicit opt-out (0).
  const loadOpts = {
    loadBootstrap: () => ({ catalog, fdeRouter: { entries: [] }, fdeTables: null, sessions: [] }),
    loadShards: () => {},
    getShard: p => (String(p).replace(/^\/+/, '') === idxPath ? shard : null),
    getVecShard: () => null,
  };
  const bodyQuery = 'liquidity absorbs';
  const resDefault = await runHybridSearchPipeline(
    { query: bodyQuery, intent: 'search', enableResidualHop: false, filterEnabled: false },
    loadOpts
  );
  const resExplicit = await runHybridSearchPipeline(
    { query: bodyQuery, intent: 'search', bm25PlusDelta: BM25_PLUS_DELTA, enableResidualHop: false, filterEnabled: false },
    loadOpts
  );
  const resOptIn = await runHybridSearchPipeline(
    { query: bodyQuery, intent: 'search', bm25PlusDelta: 0.75, enableResidualHop: false, filterEnabled: false },
    loadOpts
  );
  assert.equal(resDefault.candidates[0].bm, resExplicit.candidates[0].bm);
  assert.equal(resDefault.scoreNorm, 'dbsf');
  assert.equal(resDefault.diversityMode, 'mmr');
  assert.equal(resDefault.coherentUnits[0].ccbqpWeight, undefined);
  assert.ok(resOptIn.candidates[0].bm > resDefault.candidates[0].bm);

  const resCcbqp = await runHybridSearchPipeline(
    { query: bodyQuery, intent: 'search', diversityMode: 'ccbqp', enableResidualHop: false, filterEnabled: false },
    loadOpts
  );
  assert.equal(resCcbqp.diversityMode, 'ccbqp');
  assert.equal(typeof resCcbqp.coherentUnits[0].ccbqpWeight, 'number');
});

test('CCBQP Frank-Wolfe diversity selection suppresses near-duplicates, honors relevance floor, and keeps MMR default', () => {
  const mk = (docId, rrf, title, summary, kind = 'session_digest', outcome = 'BOTTLENECK') => ({
    rrf,
    it: {
      doc_id: docId,
      url: `https://kb/${docId}.md`,
      subject: 'ga',
      kind,
      outcome,
      title,
      summary,
    },
  });

  const pool = [
    mk('doc-1', 1.0, 'RBI Repo Rate Cut Monetary Policy Committee', 'Repo rate stands at 6.00% effective February following MPC review.'),
    mk('doc-2', 0.94, 'RBI Repo Rate Cut Monetary Policy Committee Update', 'Repo rate stands at 6.00% effective February following MPC review.'),
    mk('doc-3', 0.89, 'Basel III Capital Adequacy CRAR Buffer', 'Scheduled commercial banks maintain minimum tier-one capital ratio under CRAR.', 'topic_mastery', 'PASS'),
    mk('doc-4', 0.88, 'Basel III Capital Adequacy CRAR Buffer Notes', 'Scheduled commercial banks maintain minimum tier-one capital ratio under CRAR.', 'topic_mastery', 'PASS'),
    mk('doc-5', 0.84, 'Priority Sector Lending Agriculture Targets', 'Domestic banks allocate 40 percent ANBC to priority sectors including MSME.', 'compendium', 'NONE'),
  ];

  // Default MMR stays untouched (no ccbqpWeight field)
  const mmrRes = selectDiverseCandidates(pool, { maxSelect: 3, adaptiveK: false });
  assert.equal(mmrRes[0].ccbqpWeight, undefined);

  // CCBQP locks top-1, attaches ccbqpWeight, avoids clone of doc-1 and clone pair (doc-3, doc-4)
  const ccbqpRes = selectDiverseCandidates(pool, {
    maxSelect: 3,
    adaptiveK: false,
    selectionMode: 'ccbqp',
    ccbqpIterations: 25,
  });
  assert.equal(ccbqpRes.length, 3);
  assert.equal(ccbqpRes[0].it.doc_id, 'doc-1');
  assert.equal(typeof ccbqpRes[0].ccbqpWeight, 'number');
  const ids = ccbqpRes.map(c => c.it.doc_id);
  assert.ok(!ids.includes('doc-2'), 'CCBQP must suppress near-duplicate of top-1');
  assert.ok(ids.includes('doc-5'), 'CCBQP must pick distinct Priority Sector Lending cluster');
  assert.equal(
    Number(ids.includes('doc-3')) + Number(ids.includes('doc-4')),
    1,
    'CCBQP must pick exactly one from the redundant Basel pair'
  );

  // Weak unrelated noise must still be blocked by minRelevanceRatio even at high lambda (strict linear mask)
  const withNoise = [
    pool[0],
    pool[1],
    mk('doc-noise', 0.30, 'Ancient Harappan Seals Pottery', 'Indus valley trade seals and granaries.', 'compendium', 'NONE'),
  ];
  const floored = selectDiverseCandidates(withNoise, {
    maxSelect: 2,
    adaptiveK: false,
    selectionMode: 'ccbqp',
    lambda: 0.95,
    minRelevanceRatio: 0.35,
  });
  assert.deepEqual(floored.map(c => c.it.doc_id), ['doc-1', 'doc-2']);

  // stitchCoherentDocumentUnits forwards diversityMode / selectionMode & ccbqpIterations cleanly
  const cduMmr = stitchCoherentDocumentUnits(pool, pool, { maxUnits: 3, adaptiveK: false });
  assert.equal(cduMmr[0].ccbqpWeight, undefined);
  const cduCcbqp = stitchCoherentDocumentUnits(pool, pool, {
    maxUnits: 3,
    adaptiveK: false,
    diversityMode: 'ccbqp',
    ccbqpIterations: 25,
  });
  assert.equal(typeof cduCcbqp[0].ccbqpWeight, 'number');
  assert.ok(!cduCcbqp.some(u => u.it.doc_id === 'doc-2'));
});

test('ABTT top-k PC removal works in JS router parsing, centerNormalizeVec, and matches Python build-kb.py', () => {
  const tables = buildMuveraProjectionTables({
    mrl_dim: 4,
    reps: 1,
    ksim: 1,
    proj: 2,
    mean_vec: [0.1, 0.0, 0.0, 0.0],
    top_pcs: [
      [2, 0, 0, 0], // unnormalized -> should normalize to [1,0,0,0]
      [0, 1], // wrong dim -> ignored
      [0, 0, 0, 0], // zero vector -> ignored
      [0, 0.5, 0, 0], // normalizes to [0,1,0,0]
    ],
  });
  assert.equal(tables.topPcs.length, 2);
  assert.ok(Math.abs(tables.topPcs[0][0] - 1) < 1e-6);
  assert.ok(Math.abs(tables.topPcs[1][1] - 1) < 1e-6);

  const raw = [0.6, 0.8, 0.3, 0.4];
  const legacy = centerNormalizeVec(raw, tables.meanVec);
  const noPcs = centerNormalizeVec(raw, tables.meanVec, []);
  assert.deepEqual(Array.from(legacy), Array.from(noPcs));

  const projected = centerQueryVecs([raw], tables.meanVec, tables.topPcs)[0];
  assert.ok(Math.abs(projected[0]) < 1e-6, 'PC0 component must be removed');
  assert.ok(Math.abs(projected[1]) < 1e-6, 'PC1 component must be removed');
  const norm = Math.sqrt(projected.reduce((acc, v) => acc + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-6, 'projected vector must be unit length');
  // Calling a second time must not double-project
  const reprojected = centerNormalizeVec(projected, tables.meanVec, [[0, 0, 1, 0]]);
  assert.deepEqual(Array.from(reprojected), Array.from(projected));

  // Verify Python build-kb.py ABTT helpers produce orthonormal PCs and match JS projection
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      [
        'import json, math, sys',
        'sys.path.insert(0, ".")',
        'import importlib.util',
        'spec = importlib.util.spec_from_file_location("build_kb", "build-kb.py")',
        'm = importlib.util.module_from_spec(spec)',
        'spec.loader.exec_module(m)',
        'vecs = {',
        '  "a": [0.95, 0.10, 0.25, 0.05],',
        '  "b": [0.90, -0.10, -0.35, 0.10],',
        '  "c": [0.85, 0.20, 0.40, -0.15],',
        '  "d": [0.88, -0.25, -0.30, -0.05],',
        '  "e": [0.92, 0.15, 0.10, 0.30],',
        '}',
        'mean_v = [sum(v[j] for v in vecs.values())/len(vecs) for j in range(4)]',
        'pcs = m.compute_corpus_top_pcs_mrl256(vecs, mean_vec=mean_v, top_k=2, max_iters=32)',
        'proj = m.abtt_project_mrl256_unit(vecs["a"], mean_v, pcs)',
        'print(json.dumps({"mean": mean_v, "pcs": pcs, "proj": proj, "sample": vecs["a"]}))',
      ].join('\n'),
    ],
    { encoding: 'utf8' }
  ).trim();
  const parsed = JSON.parse(pyOut);
  assert.equal(parsed.pcs.length, 2);
  const pcDot = parsed.pcs[0].reduce((acc, v, i) => acc + v * parsed.pcs[1][i], 0);
  assert.ok(Math.abs(pcDot) < 1e-4, `top PCs must be orthogonal, got dot=${pcDot}`);
  const jsProj = centerNormalizeVec(parsed.sample, parsed.mean, parsed.pcs);
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(jsProj[i] - parsed.proj[i]) < 1e-5, `JS/Python ABTT mismatch at dim ${i}`);
  }
  // Confirm build-kb.py wires ABTT into the production build path (not dead code)
  const buildSrc = execFileSync('python3', ['-c', 'print(open("build-kb.py", encoding="utf-8").read())'], { encoding: 'utf8' });
  assert.match(buildSrc, /apply_abtt_mrl256\(\s*vecs_256\s*,\s*top_k\s*=\s*2\s*\)/);
  assert.match(buildSrc, /top_pcs\s*=\s*corpus_top_pcs/);
});

test('semantic.py slice_chapter_body emits deterministic contextual prefixes with Part-1 anchor, prev tail, and production wiring', () => {
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      [
        'import json, sys',
        'sys.path.insert(0, ".")',
        'import semantic',
        'body = "## Standing Deposit Facility\\nSDF absorbs surplus liquidity without collateral.\\n" + ("Line detail about liquidity absorption.\\n" * 6)',
        'default_s = semantic.slice_chapter_body(1, "Monetary Policy Tools", body, 0)',
        'ctx_s = semantic.slice_chapter_body(1, "Monetary Policy Tools", body, 0, doc_context_prefix="RBI Policy Notes", include_context_prefix=True)',
        'long_body = (',
        '    "## Policy Corridor Overview\\n"',
        '    "| Tool | Rate | Collateral |\\n"',
        '    "|---|---|---|\\n"',
        '    "| SDF | Repo - 25 bps | None |\\n"',
        '    "Formula: SDF Rate = Policy Repo Rate - 0.25%. Always check collateral rules first.\\n"',
        '    + "".join(f"Point {i}. Banks park overnight surplus funds under standing deposit facility rules. " for i in range(1, 55))',
        '    + "\\nFinal boundary sentence from part one about LAF corridor.\\n"',
        '    + "".join(f"Mid-chapter note {i} covers MSF penal borrowing margin requirements in detail.\\n" for i in range(1, 45))',
        ')',
        'multi_s = semantic.slice_chapter_body(1, "Monetary Policy Tools", long_body, 100, doc_context_prefix="RBI Handbook", include_context_prefix=True)',
        'kb_doc = "# Book\\n## Table of Contents\\n1. Monetary Policy Tools\\n## 1. Monetary Policy Tools\\n" + long_body',
        'kb_slices = semantic.split_kb_chapters(kb_doc, "RBI Compendium")',
        'units = []',
        'add_uids = semantic.add_sliced_doc_units("core/rbi.md", "RBI Notes", "sbi-po", "general-awareness", "rbi", "core", 0, "core/rbi.md#core", "RBI", long_body, units)',
        'print(json.dumps({',
        '    "default_text": default_s[0][4],',
        '    "ctx_text": ctx_s[0][4],',
        '    "d_span": [default_s[0][5], default_s[0][6]],',
        '    "c_span": [ctx_s[0][5], ctx_s[0][6]],',
        '    "multi_count": len(multi_s),',
        '    "p1_text": multi_s[0][4],',
        '    "p2_text": multi_s[1][4] if len(multi_s) > 1 else "",',
        '    "max_len": max(len(x[4]) for x in multi_s),',
        '    "kb_p2": kb_slices[1][4] if len(kb_slices) > 1 else "",',
        '    "unit_texts": [u["text"] for u in units],',
        '    "add_uids": add_uids,',
        '}))',
      ].join('\n'),
    ],
    { encoding: 'utf8' }
  ).trim();
  const parsed = JSON.parse(pyOut);
  assert.ok(parsed.default_text.startsWith('Chapter: Monetary Policy Tools\n'));
  assert.ok(
    parsed.ctx_text.startsWith('Context: RBI Policy Notes | Monetary Policy Tools | Standing Deposit Facility\n'),
    `unexpected contextual prefix: ${parsed.ctx_text.slice(0, 120)}`
  );
  assert.deepEqual(parsed.c_span, parsed.d_span);

  assert.ok(parsed.multi_count >= 2, `expected multi-part slice, got ${parsed.multi_count}`);
  assert.ok(parsed.p1_text.startsWith('Context: RBI Handbook | Monetary Policy Tools | Policy Corridor Overview (Part 1/'));
  assert.ok(!parsed.p1_text.includes('\nAnchor: '), 'Part 1 must not repeat its own anchor');
  assert.ok(parsed.p2_text.startsWith('Context: RBI Handbook | Monetary Policy Tools'), `unexpected p2 prefix: ${parsed.p2_text.slice(0, 120)}`);
  assert.ok(parsed.p2_text.includes('\nAnchor: Cols: Tool, Rate, Collateral; '), `Part 2 missing Part-1 table/formula anchor: ${parsed.p2_text.slice(0, 280)}`);
  assert.ok(parsed.p2_text.includes('\nPrev: '), `Part 2 missing previous-slice tail sentence: ${parsed.p2_text.slice(0, 320)}`);
  assert.ok(parsed.max_len <= 2200, `slice exceeded MAX_EMBED_TEXT_CHARS budget: ${parsed.max_len}`);

  // Production wiring: split_kb_chapters & add_sliced_doc_units propagate contextual prefixes
  assert.ok(parsed.kb_p2.includes('Context: RBI Compendium | '), `split_kb_chapters missing contextual prefix: ${parsed.kb_p2.slice(0, 160)}`);
  assert.ok(parsed.kb_p2.includes('\nAnchor: Cols: Tool, Rate, Collateral; '), 'split_kb_chapters Part 2 missing Part-1 anchor');
  assert.ok(parsed.add_uids.length >= 2);
  assert.ok(parsed.unit_texts[1].includes('Context: SBI-PO general-awareness | RBI Notes'), `add_sliced_doc_units missing context prefix: ${parsed.unit_texts[1].slice(0, 160)}`);
  assert.ok(parsed.unit_texts[1].includes('\nAnchor: Cols: Tool, Rate, Collateral; '), 'add_sliced_doc_units Part 2 missing Part-1 anchor');

  // Prefix hygiene: skip metadata lines, generic 1-word headings/tails, and mid-word column cuts
  const hygOut = execFileSync('python3', ['-c', `
import json, sys
sys.path.insert(0, ".")
import semantic
meta_doc = "> Source: chats/misc/notes.md\\nUpdated: 2026-12-01\\nCumulative Sessions Folded: 12\\n| Status Tier | Adjective Subtype / Rule Cluster | Evidence & Readiness Status |\\n|---|---|---|\\n| Core | Comparative rules | Tested |\\nKey rule: Use than after comparative adjectives when comparing two items."
hint_generic = semantic.extract_window_context_hint("### Statements:\\nAll banks follow policy rules.")
anchor_clean = semantic.extract_part1_context_anchor(meta_doc)
tail_clean = semantic.extract_prev_slice_tail("Preceding rule explains the repo corridor floor clearly.\\nConclusions:")
print(json.dumps({"hint": hint_generic, "anchor": anchor_clean, "tail": tail_clean}))
  `], { encoding: 'utf8' }).trim();
  const hyg = JSON.parse(hygOut);
  assert.equal(hyg.hint, '');
  assert.ok(!/Source:|Updated:|Cumulative Sessions/i.test(hyg.anchor), `metadata leaked into anchor: ${hyg.anchor}`);
  assert.ok(!/Evidence & Readiness St\b/.test(hyg.anchor), `column truncated mid-word: ${hyg.anchor}`);
  assert.ok(hyg.anchor.includes('Key rule:'), `expected real rule line in anchor: ${hyg.anchor}`);
  assert.ok(!/^Conclusions:?$/i.test(hyg.tail) && hyg.tail.includes('repo corridor floor'), `bad prev tail: ${hyg.tail}`);
});

test('queryFlixShard and runHybridSearchPipeline honor explicit includeMisc: true over default all-study scope', async () => {
  const shardId = 'distilled_misc';
  const idxPath = '_ai_bundles/idx/distilled_misc.json';
  const shard = {
    shard_id: shardId,
    idx_path: idxPath,
    items: [
      {
        doc_id: 'dist-mcp',
        url: 'kb://dist-mcp',
        subject: 'distilled',
        source_subject: 'miscellaneous',
        title: 'MCP Scaling and Plug-and-Play Connectors',
        summary: 'Tool routing architecture across MCP servers.',
        body_tf: 'mcp:4 scaling:3 connectors:3 routing:2',
      },
      {
        doc_id: 'study-rbi',
        url: 'kb://study-rbi',
        subject: 'general-awareness',
        title: 'RBI Policy Overview',
        summary: 'Monetary policy framework and repo rate.',
        body_tf: 'rbi:3 repo:2 policy:2',
      },
    ],
  };
  buildFlixShardIndex(shard);

  const qTok = tokenizeQuery('mcp scaling connectors');
  const qExcluded = queryFlixShard(shard, { qTokObj: qTok, rawQ: 'mcp scaling connectors', subjectSpec: { mode: 'all-study', subjects: null } });
  assert.equal(qExcluded.lexMatchMask.words[0] & 1, 0, 'all-study without includeMisc must exclude misc_eff');

  const qIncluded = queryFlixShard(shard, {
    qTokObj: qTok,
    rawQ: 'mcp scaling connectors',
    subjectSpec: { mode: 'all-study', subjects: null },
    includeMisc: true,
  });
  assert.equal(qIncluded.lexMatchMask.words[0] & 1, 1, 'explicit includeMisc: true must include misc_eff items');

  const catalog = {
    topics: [],
    general_shards: [{ shard_id: shardId, idx_path: idxPath, units_count: shard.items.length }],
    global_df: { mcp: 1, scaling: 1, connectors: 1 },
    total_units: shard.items.length,
  };
  const pipeOut = await runHybridSearchPipeline(
    { query: 'mcp scaling connectors', intent: 'search', includeMisc: true, enableResidualHop: false, filterEnabled: false },
    {
      loadBootstrap: () => ({ catalog, fdeRouter: { entries: [] }, fdeTables: null, sessions: [] }),
      loadShards: () => {},
      getShard: p => (String(p).replace(/^\/+/, '') === idxPath ? shard : null),
      getVecShard: () => null,
    }
  );
  assert.equal(pipeOut.candidates[0]?.it?.doc_id, 'dist-mcp');
});


