import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  tokenizeQuery,
  prepItemBm25,
  bm25fScore,
  decodeInt8B64,
  dotFloat,
  decodeBinarySignWords,
  encodeBinarySignB64,
  packBinarySignWords,
  fwhtRotateVec,
  RABITQ_ROT_SEED,
  RABITQ_ROT_METHOD,
  calibratedBinaryErrorMargin,
  prepareShardDocVecs,
  hydrateShardVecIndices,
  queryPcaShardTree,
  buildMuveraProjectionTables,
  buildQueryMuveraFDE,
  centerNormalizeVec,
  selectStage1Shards,
  expandStage1GraphHops,
  AI_STUDIO_SIDX_PROMPT,
  AI_STUDIO_DRILL_PROMPT,
  buildAiStudioPromptExport,
  extractUrlsFromRouterOutput,
} from '../web/lib/search-core.mjs';
import { readVecSlabRanges } from '../server-kb-tools.mjs';

test('tokenizeQuery preserves numbers, percentages, and expands domain synonyms', () => {
  const tokObj = tokenizeQuery('Ratio 3:4, fraction 1/4, hike 29.9%, bonus ₹500 and Rs. 20,000 RBI PSL');
  const toks = tokObj.origTokens;
  for (const expected of ['ratio', '29.9%', '500', '20000', 'rbi', 'psl']) {
    assert.ok(toks.includes(expected), `Expected token ${expected} in ${JSON.stringify(toks)}`);
  }
  assert.ok(tokObj.synTokens.includes('priority'));
});

test('bm25fScore returns kind priority when query tokens are empty and ranks title/question matches higher', () => {
  const roll = { kind: 'topic_rollup', title: 'Adjectives', questions: [], keywords: [], concepts: [] };
  const qEmpty = tokenizeQuery('');
  assert.equal(bm25fScore(roll, qEmpty, '', {}, 280).score, 12);

  const itemHigh = {
    url: 'https://example.com/a.md',
    doc_id: 'a.md',
    title: 'Quant Ratio Compound Practice',
    questions: ['Find 29.9% compound interest on 20,000'],
    body_vocab: 'compound interest ratio 29.9% 20000',
    keywords: ['compound', 'interest'],
    concepts: ['ratio'],
    sections: [],
  };
  const itemLow = {
    url: 'https://example.com/b.md',
    doc_id: 'b.md',
    title: 'General Notes',
    questions: [],
    body_vocab: 'some ratio text',
    keywords: [],
    concepts: [],
    sections: [],
  };
  const bmHigh = prepItemBm25(itemHigh);
  assert.ok(bmHigh.titleWords.has('compound'));
  assert.ok(bmHigh.bodyWords.has('29.9%'));

  const q = tokenizeQuery('29.9% compound');
  const scHigh = bm25fScore(itemHigh, q, '29.9% compound', { '29.9%': 2.5, compound: 2.0 }, 120).score;
  const scLow = bm25fScore(itemLow, q, '29.9% compound', { '29.9%': 2.5, compound: 2.0 }, 120).score;
  assert.ok(scHigh > scLow, `Expected high (${scHigh}) > low (${scLow})`);
});

test('buildQueryMuveraFDE & packBinarySignWords are mathematically consistent with Python build-kb.py', () => {
  const fdeRouter = JSON.parse(fs.readFileSync('_ai_bundles/vecs/fde-router.json', 'utf8'));
  const muveraTables = buildMuveraProjectionTables(fdeRouter);

  const pyOut = execFileSync('python3', ['-c', `
import json, importlib.util, pathlib
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
proj = m.build_muvera_projections()
v1 = [1.0 if i == 0 else (0.5 if i == 17 else 0.0) for i in range(256)]
n1 = sum(x*x for x in v1) ** 0.5; v1 = [x/n1 for x in v1]
v2 = [1.0 if i == 1 else (0.5 if i == 99 else 0.0) for i in range(256)]
n2 = sum(x*x for x in v2) ** 0.5; v2 = [x/n2 for x in v2]
v3 = list(v1)
v_signed = [(-1.0 if i % 3 == 0 else 1.0) * (1.0 / 16.0) for i in range(256)]
b64, sc = m.compute_doc_muvera_fde([v1, v2, v3], proj)
b1 = m.pack_binary_sign_b64(v_signed)
rot_v1 = m.apply_fwht_rotation_py(v1)
b1_v1 = m.pack_binary_sign_b64(v1)
print(json.dumps({"v1": v1, "v2": v2, "b": b64, "s": sc, "v_signed": v_signed, "b1": b1, "rot_v1": rot_v1, "b1_v1": b1_v1}))
  `], { encoding: 'utf8' });
  const pyObj = JSON.parse(pyOut);
  const pyDecoded = decodeInt8B64(pyObj.b, pyObj.s);

  const q1 = new Float32Array(pyObj.v1);
  const q2 = new Float32Array(pyObj.v2);
  const jsFde = buildQueryMuveraFDE([q1, q2, q1], muveraTables);
  const cos = dotFloat(jsFde, pyDecoded);
  // Accounting for 0.18 soft Hamming neighbor fill on doc FDE (~0.946 expected)
  assert.ok(cos > 0.93, `Expected Python/JS MUVERA FDE cosine > 0.93, got ${cos}`);

  // FWHT + Rademacher rotation & bit-exact 1-bit b1 sign code parity
  const jsRotV1 = fwhtRotateVec(pyObj.v1);
  const rotDiff = Math.max(...Array.from(jsRotV1).map((v, i) => Math.abs(v - pyObj.rot_v1[i])));
  assert.ok(rotDiff < 1e-12, `Expected float64 FWHT parity between Python and JS, got maxDiff=${rotDiff}`);
  assert.equal(encodeBinarySignB64(packBinarySignWords(pyObj.v1)), pyObj.b1_v1);

  const jsWords = packBinarySignWords(new Float32Array(pyObj.v_signed));
  const jsB1 = encodeBinarySignB64(jsWords);
  assert.equal(jsB1, pyObj.b1, 'Python pack_binary_sign_b64 must match JS encodeBinarySignB64');
  assert.deepEqual(Array.from(decodeBinarySignWords(pyObj.b1)), Array.from(jsWords));

  // Corpus mean-centering parity against live fde-router.json mean_vec
  assert.ok(Array.isArray(fdeRouter.mean_vec) && fdeRouter.mean_vec.length === 256, 'fde-router.json should store 256d mean_vec');
  assert.ok(muveraTables.meanVec instanceof Float32Array && muveraTables.meanVec.length === 256);
  const pyCenteredOut = execFileSync('python3', ['-c', `
import json, importlib.util, pathlib
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
fde = json.loads(pathlib.Path("_ai_bundles/vecs/fde-router.json").read_text())
raw = [0.25 if i % 5 == 0 else (-0.15 if i % 7 == 0 else 0.05) for i in range(256)]
n = sum(x*x for x in raw) ** 0.5
raw = [x / n for x in raw]
c = m.center_mrl256_unit(raw, fde["mean_vec"])
print(json.dumps({"raw": raw, "centered": c, "b1": m.pack_binary_sign_b64(c)}))
  `], { encoding: 'utf8' });
  const pyC = JSON.parse(pyCenteredOut);
  const jsC = centerNormalizeVec(new Float32Array(pyC.raw), muveraTables.meanVec);
  const cosC = dotFloat(jsC, new Float32Array(pyC.centered));
  assert.ok(cosC > 0.99999, `Expected centered Python/JS cosine > 0.99999, got ${cosC}`);
  assert.equal(encodeBinarySignB64(packBinarySignWords(jsC)), pyC.b1);

  // Split-conformal b1_conformal curve & FWHT rotation metadata in live fde-router.json
  assert.equal(fdeRouter.b1_rot, RABITQ_ROT_METHOD);
  assert.equal(fdeRouter.b1_rot_seed, RABITQ_ROT_SEED);
  const b1c = fdeRouter.b1_conformal;
  assert.equal(b1c.rotation, RABITQ_ROT_METHOD);
  assert.ok(b1c && Array.isArray(b1c.upper_margins) && b1c.upper_margins.length === 10, 'fde-router.json should store 10-bin b1_conformal curve');
  assert.equal(calibratedBinaryErrorMargin(0.35, 256, 0.24, b1c, 'upper'), b1c.upper_margins[3]);
  assert.equal(calibratedBinaryErrorMargin(0.35, 256, 0.24, b1c, 'lower'), b1c.lower_margins[3]);

  assert.ok(fdeRouter.facet_indexes && Array.isArray(fdeRouter.facet_indexes.concept), 'fde-router.json should expose facet_indexes.concept');
  assert.ok(Array.isArray(fdeRouter.facet_indexes.trap) && Array.isArray(fdeRouter.facet_indexes.problems));
  assert.ok(fdeRouter.facet_indexes.concept.length > 0);
});

test('selectStage1Shards & expandStage1GraphHops route topics, general shards, and respect topic lock', () => {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const qTok = tokenizeQuery('RBI monetary policy');
  const resAll = selectStage1Shards({
    allTopics: catalog.topics,
    generalShards: catalog.general_shards,
    fdeEntries: [],
    queryVecs: null,
    qTokObj: qTok,
    topicGraph: catalog.topic_graph || {},
    activeExam: 'sbi-po',
    activeSearchSubj: 'all-study',
    activeSearchTopicKey: '',
  });
  assert.ok(resAll.targetGeneral.some(s => s.shard_id === 'compendiums'));

  const resLocked = selectStage1Shards({
    allTopics: catalog.topics,
    generalShards: catalog.general_shards,
    fdeEntries: [],
    queryVecs: null,
    qTokObj: qTok,
    topicGraph: catalog.topic_graph || {},
    activeExam: 'sbi-po',
    activeSearchSubj: 'english',
    activeSearchTopicKey: catalog.topics[0].topic_key,
  });
  assert.equal(resLocked.targetTopics.length, 1);
  assert.equal(resLocked.targetGeneral.length, 0);

  const hopLocked = expandStage1GraphHops({
    targetTopics: resLocked.targetTopics,
    targetGeneral: [],
    allTopics: catalog.topics,
    generalShards: catalog.general_shards,
    topicGraph: catalog.topic_graph || {},
    activeSearchTopicKey: catalog.topics[0].topic_key,
  });
  assert.equal(hopLocked.graphExpandedTopicKeys.length, 0);
  assert.equal(hopLocked.graphExpandedGeneralIds.length, 0);
});

test('AI Studio 2-branch protocols & router URL extraction behave cleanly', () => {
  assert.ok(AI_STUDIO_SIDX_PROMPT.includes('BRANCH A'));
  assert.ok(AI_STUDIO_SIDX_PROMPT.includes('BRANCH B'));
  assert.ok(AI_STUDIO_DRILL_PROMPT.includes('[PARTS]'));
  assert.ok(AI_STUDIO_DRILL_PROMPT.includes('[BOTTLENECK]'));

  const smartExport = buildAiStudioPromptExport({
    urls: ['https://ex.com/hot-core.md', 'https://ex.com/p1.md'],
    mode: 'smart_bundle',
    question: 'Explain SDF rate',
    topicTitle: 'Monetary Policy',
    outcomesSummary: 'BOTTLENECK',
  });
  assert.ok(smartExport.includes('[COGNITIVE SIGNALS: BOTTLENECK]'));
  assert.ok(smartExport.includes('Question: Explain SDF rate'));

  const known = ['https://ex.com/p1.md', 'https://ex.com/p2.md', 'https://ex.com/p3.md'];
  const picked = extractUrlsFromRouterOutput('Selected U3 and U1 for final answer', known, 10);
  assert.deepEqual(picked, ['https://ex.com/p3.md', 'https://ex.com/p1.md']);
});

test('live split compendiums.json + compendiums.bin hydrates cleanly via Range reads and preserves zero false negatives', async () => {
  const jsonStat = fs.statSync('_ai_bundles/vecs/general/compendiums.json');
  const binStat = fs.statSync('_ai_bundles/vecs/general/compendiums.bin');
  assert.ok(jsonStat.size < 75_000, `Expected split compendiums.json < 75KB, got ${jsonStat.size}`);
  const compShard = JSON.parse(fs.readFileSync('_ai_bundles/vecs/general/compendiums.json', 'utf8'));
  assert.equal(compShard.b1_rot, RABITQ_ROT_METHOD);
  assert.equal(compShard.b1_rot_seed, RABITQ_ROT_SEED);
  assert.equal(compShard.int8_slab, '_ai_bundles/vecs/general/compendiums.bin');
  assert.equal(compShard.int8_format, 'f32_i8_v1');
  assert.equal(compShard.int8_stride, 260);
  assert.equal(compShard.int8_count, compShard.vecs.length);
  assert.equal(binStat.size, compShard.int8_count * compShard.int8_stride);
  assert.equal(compShard.vecs[0].b, undefined);
  assert.equal(compShard.vecs[0].s, undefined);
  assert.ok(compShard.vecs[0].b1);
  assert.ok(compShard.pca_tree && compShard.pca_tree.version === 1, 'compendiums.json must contain pca_tree');
  assert.equal(compShard.pca_tree.vec_count, compShard.vecs.length);
  assert.equal(compShard.pca_tree.leaf_count, 16);

  const vecs = prepareShardDocVecs(compShard);
  // Before slab hydration, .d stays null while b1 is already decoded for Tier-A
  assert.equal(vecs[0].d, null);
  assert.ok(vecs[0].b1 instanceof Uint32Array);

  const allIdx = Array.from({ length: vecs.length }, (_, i) => i);
  const hyd = await hydrateShardVecIndices(compShard, allIdx, (slabPath, ranges) =>
    readVecSlabRanges(process.cwd(), slabPath, ranges)
  );
  assert.equal(hyd.vecsHydrated, vecs.length);
  const qVec = vecs[0].d;
  assert.ok(qVec instanceof Float32Array && qVec.length === 256);
  assert.ok(Math.abs(dotFloat(qVec, qVec) - 1.0) < 0.02);

  let fn = 0;
  for (const tau of [0.24, 0.35, 0.45]) {
    const res = queryPcaShardTree(compShard, [qVec], tau);
    assert.equal(res.used, true);
    assert.equal(res.totalVecs, vecs.length);
    for (let i = 0; i < vecs.length; i++) {
      assert.ok(vecs[i].d instanceof Float32Array);
      if (dotFloat(qVec, vecs[i].d) >= tau && !res.activeMask[i]) fn++;
    }
  }
  assert.equal(fn, 0);
});
