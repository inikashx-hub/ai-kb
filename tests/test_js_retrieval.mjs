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
  encodeSuccinctSortedArray,
  packSparseFdeBinary,
  hydrateFdeRouterBinarySlab,
  decodeSparseFde,
  dotSparseFde,
  centerNormalizeVec,
  selectStage1Shards,
  expandStage1GraphHops,
  AI_STUDIO_SIDX_PROMPT,
  AI_STUDIO_DRILL_PROMPT,
  buildAiStudioPromptExport,
  extractUrlsFromRouterOutput,
  QuadRankBitVec,
  RRRBitVec,
  buildFlixShardIndex,
  queryFlixShard,
  runHybridSearchPipeline,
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
  assert.ok(compShard.pca_tree && (compShard.pca_tree.version === 1 || compShard.pca_tree.version === 2), 'compendiums.json must contain pca_tree');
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

test('SuccinctSortedArray + FDER02 fde-router.bin binary codec matches Python byte-for-byte and hydrates live router', () => {
  const fdeRouter = JSON.parse(fs.readFileSync('_ai_bundles/vecs/fde-router.json', 'utf8'));
  const binStat = fs.statSync('_ai_bundles/vecs/fde-router.bin');
  const jsonStat = fs.statSync('_ai_bundles/vecs/fde-router.json');
  assert.equal(fdeRouter.fde_encoding, 'sparse_ef_i8_v2');
  assert.equal(fdeRouter.fde_slab, '_ai_bundles/vecs/fde-router.bin');
  assert.equal(fdeRouter.fde_slab_format, 'fder_ef_i8_v2');
  assert.equal(binStat.size, fdeRouter.fde_slab_bytes);
  assert.ok(jsonStat.size < 55_000, `Expected compact fde-router.json < 55KB, got ${jsonStat.size}`);
  assert.ok(Number.isInteger(fdeRouter.entries[0].fv));
  assert.equal(fdeRouter.entries[0].b, undefined);
  assert.equal(fdeRouter.entries[0].si, undefined);

  const binBytes = fs.readFileSync('_ai_bundles/vecs/fde-router.bin');
  const hyd = hydrateFdeRouterBinarySlab(fdeRouter, binBytes);
  assert.equal(hyd.vectorsLoaded, fdeRouter.fde_slab_count);
  assert.ok(hyd.entriesHydrated >= fdeRouter.entries.length);
  const firstDecoded = decodeSparseFde(fdeRouter.entries[0], 1024);
  assert.ok(firstDecoded instanceof Float32Array && firstDecoded.length === 1024);
  const selfSim = dotSparseFde(firstDecoded, fdeRouter.entries[0]);
  assert.ok(selfSim > 0.95 && selfSim < 1.05, `Expected unit self-dot ~1.0, got ${selfSim}`);

  // Python <-> JS byte-exact Elias-Fano & binary record parity
  const sortedIdx = [1, 7, 19, 64, 128, 255, 311, 512, 777, 1020];
  const jsEf = encodeSuccinctSortedArray(sortedIdx, 1024);
  const sampleFde = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) sampleFde[i] = (i % 2 === 0 ? 1 : -1) * (1.0 / (1 + (i % 19)));
  const jsBin = packSparseFdeBinary(sampleFde, 192);

  const pyOut = execFileSync('python3', ['-c', `
import json, base64, importlib.util, pathlib
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
lb, ef_bytes = m.encode_succinct_sorted_array_py(${JSON.stringify(sortedIdx)}, universe=1024)
sample = [(1.0 if i % 2 == 0 else -1.0) * (1.0 / (1 + (i % 19))) for i in range(1024)]
bin_rec = m.pack_sparse_fde_binary_py(sample, top_k=192)
print(json.dumps({
  "lb": lb,
  "ef": base64.b64encode(ef_bytes).decode("ascii"),
  "rec": base64.b64encode(bin_rec).decode("ascii"),
}))
  `], { encoding: 'utf8' });
  const pyObj = JSON.parse(pyOut);
  assert.equal(jsEf.lowBits, pyObj.lb);
  assert.equal(Buffer.from(jsEf.bytes).toString('base64'), pyObj.ef);
  assert.equal(Buffer.from(jsBin).toString('base64'), pyObj.rec);
});

test('FliX FLIX01 + RRRBitVec matches Python byte-for-byte and preserves exact scores on live shards', async () => {
  // 1. Live shard _flix metadata & Python <-> JS FLIX01 / RRRBitVec byte-level parity
  const sampleItems = [
    { doc_id: 'd0', kind: 'subtopic', subject: 'quant', outcome: 'BOTTLENECK', title: 'Ratio and Proportion 29.9%', keywords: ['ratio'], body_vocab: 'proportion compounded', summary: 'First item' },
    { doc_id: 'd1', kind: 'topic_rollup', subject: 'english', title: 'Latin Comparatives', keywords: ['adjectives'], body_vocab: 'preferable senior', summary: 'Second item' },
    { doc_id: 'd2', kind: 'distilled', subject: 'distilled', source_subject: 'miscellaneous', title: 'Misc Digest Note', keywords: ['misc'], body_vocab: 'strategy revision', summary: 'Third item' },
  ];
  const jsFlix = buildFlixShardIndex({ items: sampleItems.map(x => ({ ...x })) });
  const rrrBits = [0, 2, 15, 29, 44];
  const jsRrrB64 = RRRBitVec.fromIndices(64, rrrBits).encodeB64();

  const pyOut = execFileSync('python3', ['-c', `
import json, base64, importlib.util, pathlib
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
items = json.loads(r'''${JSON.stringify(sampleItems)}''')
flix = m.build_flix_shard_index_py(items)
rrr_b64 = base64.b64encode(m.encode_rrr_bitvec_py(64, ${JSON.stringify(rrrBits)})).decode("ascii")
print(json.dumps({"flix": flix, "rrr_b64": rrr_b64}))
  `], { encoding: 'utf8' });
  const pyObj = JSON.parse(pyOut);

  assert.equal(jsRrrB64, pyObj.rrr_b64);
  assert.equal(jsFlix.vbin, pyObj.flix.vbin);
  assert.deepEqual(jsFlix.dl, pyObj.flix.dl);
  assert.deepEqual(jsFlix.pred, pyObj.flix.pred);

  // 2. Live shards (_ai_bundles/idx/general/compendiums.json & patterns.json) strict score parity with vs without _flix
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  for (const shardPath of ['_ai_bundles/idx/general/compendiums.json', '_ai_bundles/idx/general/patterns.json']) {
    const rawShard = JSON.parse(fs.readFileSync(shardPath, 'utf8'));
    assert.ok(rawShard._flix && rawShard._flix.v === 1, `${shardPath} must embed _flix v1`);
    const qRes = queryFlixShard(rawShard, { qTokObj: tokenizeQuery('ratio'), rawQ: 'ratio', includeMisc: true });
    assert.ok(qRes.subjectMask instanceof QuadRankBitVec);
    assert.ok(qRes.lexMatchMask.popcount > 0);
  }

  for (const query of ['syllogism possibility', 'error spotting adjectives', 'compound interest 20,000']) {
    const loadFresh = (stripFlix) => {
      const shards = new Map();
      const register = (p) => {
        if (!p || shards.has(p) || !fs.existsSync(p)) return;
        const d = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (stripFlix) delete d._flix;
        shards.set(p, d);
      };
      for (const t of catalog.topics || []) register(t.idx_path);
      for (const g of catalog.general_shards || []) register(g.idx_path);
      return shards;
    };
    const baseShards = loadFresh(true);
    const flixShards = loadFresh(false);
    const makeAdapters = (map) => ({
      loadBootstrap: () => ({ catalog, fdeRouter: { entries: [] }, fdeTables: null, sessions: [] }),
      loadShards: () => {},
      getShard: (p) => map.get(p) || null,
    });
    const outBase = await runHybridSearchPipeline(
      { query, intent: 'search', activeExam: 'sbi-po', activeSearchSubj: 'all', includeMisc: true, filterEnabled: false },
      makeAdapters(baseShards)
    );
    const outFlix = await runHybridSearchPipeline(
      { query, intent: 'search', activeExam: 'sbi-po', activeSearchSubj: 'all', includeMisc: true, filterEnabled: false },
      makeAdapters(flixShards)
    );
    assert.equal(outFlix.flixStats.flixUsed, true);
    assert.deepEqual(
      outFlix.candidates.map(c => c.it.doc_id),
      outBase.candidates.map(c => c.it.doc_id)
    );
    for (let i = 0; i < outBase.candidates.length; i++) {
      assert.ok(Math.abs(outFlix.candidates[i].bm - outBase.candidates[i].bm) < 1e-6);
      assert.ok(Math.abs(outFlix.candidates[i].rrf - outBase.candidates[i].rrf) < 1e-6);
    }
  }
});


