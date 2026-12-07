import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

function createDomStub() {
  const noop = () => {};
  const makeEl = () => ({
    textContent: '',
    innerHTML: '',
    value: '',
    checked: false,
    className: '',
    dataset: {},
    style: {},
    options: [],
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop,
    appendChild: noop,
    querySelector: () => makeEl(),
    querySelectorAll: () => [makeEl(), makeEl(), makeEl(), makeEl()],
  });
  return {
    getElementById: (id) => {
      if (id === 'kb-data') {
        return { textContent: '{}' };
      }
      return makeEl();
    },
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    body: { appendChild: noop },
    execCommand: noop,
  };
}

function loadKbJsRuntime() {
  const html = fs.readFileSync('index.html', 'utf8');
  const scriptMatches = [...html.matchAll(/<script(?:[^>]*)>([\s\S]*?)<\/script>/g)];
  const kbDataRaw = scriptMatches.find(m => m[0].includes('id="kb-data"'))?.[1] || '{}';
  const mainJs = scriptMatches[scriptMatches.length - 1][1];

  const stubDoc = createDomStub();
  stubDoc.getElementById = (id) => {
    if (id === 'kb-data') return { textContent: kbDataRaw };
    return createDomStub().getElementById(id);
  };

  const sandbox = {
    document: stubDoc,
    window: { location: { protocol: 'http:' } },
    navigator: { clipboard: { writeText: async () => {} } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    performance: { now: () => 0 },
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    btoa: (bin) => Buffer.from(bin, 'binary').toString('base64'),
    console,
    setTimeout,
    clearTimeout,
    URL,
    Int32Array,
    Float32Array,
    Uint8Array,
    Map,
    Set,
    Math,
    JSON,
    Array,
    String,
    Number,
    RegExp,
  };
  vm.createContext(sandbox);
  vm.runInContext(mainJs, sandbox, { filename: 'index-inline.js' });
  Object.assign(sandbox, vm.runInContext('({ SIDX_LINE, DRILL_LINE, VIRTUAL_CATALOG_LINE })', sandbox));
  return sandbox;
}

const kb = loadKbJsRuntime();

test('splitLexWords & tokenizeQuery preserve currency, ratios, fractions, and percentages', () => {
  const tokObj = kb.tokenizeQuery('Ratio 3:4, fraction 1/4, hike 29.9%, bonus ₹500 and Rs. 20,000');
  const toks = tokObj.origTokens;
  for (const expected of ['3:4', '1/4', '29.9%', 'rs500', '500', 'rs20000', '20000']) {
    assert.ok(toks.includes(expected), `Expected token ${expected} in ${JSON.stringify(toks)}`);
  }
});

test('bm25fScore returns 0 on empty/photo tokens (no synthetic 12/11/10/1 corruption)', () => {
  const roll = { kind: 'topic_rollup', title: 'Adjectives', questions: [], keywords: [], concepts: [] };
  const pat = { kind: 'distilled', is_kb_pattern: true, title: 'Pattern', questions: [], keywords: [], concepts: [] };
  const qEmpty = kb.tokenizeQuery('');
  assert.equal(kb.bm25fScore(roll, qEmpty, '', {}, 280).score, 0);
  assert.equal(kb.bm25fScore(pat, qEmpty, '', {}, 280).score, 0);
});

test('prepItemBm25 & bm25fScore use true TF saturation and parse 3:4*2 cleanly', () => {
  const itemHighTf = {
    url: 'https://example.com/a.md',
    doc_id: 'a.md',
    title: 'Quant Practice',
    body_tf: '3:4*4 compound*5 interest*5 ratio*1',
    tok_len: 120,
    questions: [],
    keywords: [],
    concepts: [],
    sections: [],
  };
  const itemLowTf = {
    url: 'https://example.com/b.md',
    doc_id: 'b.md',
    title: 'Quant Practice',
    body_tf: '3:4 compound interest ratio*1',
    tok_len: 120,
    questions: [],
    keywords: [],
    concepts: [],
    sections: [],
  };
  const bmHigh = kb.prepItemBm25(itemHighTf);
  const bmLow = kb.prepItemBm25(itemLowTf);
  assert.equal(bmHigh.bodyTf.get('3:4'), 4);
  assert.equal(bmLow.bodyTf.get('3:4'), 1);

  const q = kb.tokenizeQuery('3:4 compound');
  const scHigh = kb.bm25fScore(itemHighTf, q, '3:4 compound', { '3:4': 2.0, compound: 2.0 }, 120).score;
  const scLow = kb.bm25fScore(itemLowTf, q, '3:4 compound', { '3:4': 2.0, compound: 2.0 }, 120).score;
  assert.ok(scHigh > scLow, `Expected high TF (${scHigh}) > low TF (${scLow})`);
});

test('buildQueryMuveraFDE is mathematically symmetric with Python compute_doc_muvera_fde', () => {
  const fdeRouter = JSON.parse(fs.readFileSync('_ai_bundles/vecs/fde-router.json', 'utf8'));
  kb.fdeRouterObj = fdeRouter;
  kb.muveraTables = null;

  // Ask Python to compute FDE for 2 orthogonal unit 256-dim vectors (triggering empty bucket 1-bit Hamming fill & sqrt normalization)
  const pyOut = execFileSync('python3', ['-c', `
import json, importlib.util, pathlib, base64, struct
spec = importlib.util.spec_from_file_location("build_kb", pathlib.Path("build-kb.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
proj = m.build_muvera_projections()
v1 = [1.0 if i == 0 else (0.5 if i == 17 else 0.0) for i in range(256)]
n1 = sum(x*x for x in v1) ** 0.5; v1 = [x/n1 for x in v1]
v2 = [1.0 if i == 1 else (0.5 if i == 99 else 0.0) for i in range(256)]
n2 = sum(x*x for x in v2) ** 0.5; v2 = [x/n2 for x in v2]
v3 = list(v1) # duplicate vector in same bucket tests sqrt(count) pooling!
b64, sc = m.compute_doc_muvera_fde([v1, v2, v3], proj)
print(json.dumps({"v1": v1, "v2": v2, "b": b64, "s": sc}))
  `], { encoding: 'utf8' });
  const pyObj = JSON.parse(pyOut);
  const pyDecoded = kb.decodeInt8B64(pyObj.b, pyObj.s);

  const q1 = new Float32Array(pyObj.v1);
  const q2 = new Float32Array(pyObj.v2);
  const jsFde = kb.buildQueryMuveraFDE([q1, q2, q1]);
  const cos = kb.dotFloat(jsFde, pyDecoded);
  assert.ok(cos > 0.999, `Expected Python/JS MUVERA FDE cosine > 0.999, got ${cos}`);
});

test('selectStage1Shards routes both topics and general shards appropriately', () => {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const qTok = kb.tokenizeQuery('RBI monetary policy');
  const resAll = kb.selectStage1Shards({
    allTopics: catalog.topics,
    generalShards: catalog.general_shards,
    fdeEntries: [],
    queryVecs: null,
    qTokObj: qTok,
    sessLexByTopic: {},
    activeExam: 'sbi-po',
    activeSearchSubj: 'all-study',
    activeSearchTopicKey: '',
  });
  assert.ok(resAll.targetGeneral.some(s => s.shard_id === 'compendiums'));

  const resLocked = kb.selectStage1Shards({
    allTopics: catalog.topics,
    generalShards: catalog.general_shards,
    fdeEntries: [],
    queryVecs: null,
    qTokObj: qTok,
    sessLexByTopic: {},
    activeExam: 'sbi-po',
    activeSearchSubj: 'english',
    activeSearchTopicKey: catalog.topics[0].topic_key,
  });
  assert.equal(resLocked.targetTopics.length, 1);
  assert.equal(resLocked.targetGeneral.length, 0);
});

test('applyMmrRerank promotes diverse candidate over near-duplicate sibling part', () => {
  const c1 = {
    it: { url: 'https://ex.com/doc-p1.md', doc_id: 'doc', session: 'S1', title: 'Rbi Repo Rate', concepts: ['rbi', 'repo'], keywords: ['rbi', 'repo', 'mpc'] },
    rrf: 0.100,
  };
  const c2Dup = {
    it: { url: 'https://ex.com/doc-p2.md', doc_id: 'doc', session: 'S1', title: 'Rbi Repo Rate', concepts: ['rbi', 'repo'], keywords: ['rbi', 'repo', 'mpc'] },
    rrf: 0.098,
  };
  const c3Div = {
    it: { url: 'https://ex.com/notes.md', doc_id: 'notes', session: 'S2', title: 'Bank Liquidity CRR', concepts: ['crr', 'slr'], keywords: ['liquidity', 'crr'] },
    rrf: 0.092,
  };
  const ranked = kb.applyMmrRerank([c1, c2Dup, c3Div], 40, 30, 0.72);
  assert.equal(ranked[0].it.url, c1.it.url);
  assert.equal(ranked[1].it.url, c3Div.it.url, 'Diverse hit should rank #2 ahead of sibling duplicate');
});

test('composeSmartBundle respects <=20 URL limit, includes hot-core + RETRIEVAL_HINTS, puts best hits last', () => {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const kbData = JSON.parse(fs.readFileSync('index.html', 'utf8').match(/<script id="kb-data"[^>]*>([\s\S]*?)<\/script>/)[1]);

  const cands = [];
  for (let i = 1; i <= 25; i++) {
    cands.push({
      it: {
        url: `https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/s${i % 6}/part-p${i}.md`,
        doc_id: `doc${i}`,
        session: `Sess${i % 6}`,
        topic_key: catalog.topics[0].topic_key,
        kind: 'subtopic',
        turn_range: `T${i}-${i + 4}`,
        part_idx: i,
        total_parts: 25,
        title: `Topic Part ${i}`,
        hooks: [`Hook for part ${i}`],
        is_kb_pattern: i === 2,
      },
      matchedQs: [{ q: `Q${i}. Specific question?`, sc: 10 }],
      vecReason: i === 1 ? 'Trap Match' : '',
      hits: ['Body: test'],
    });
  }

  const bundle = kb.composeSmartBundle({
    candidates: cands,
    leadTopic: catalog.topics[0],
    qRaw: 'mentor weak mistake trap',
    quickUrls: kbData.quick,
    activeSearchTopicKey: '',
    maxUrls: 20,
  });
  assert.ok(bundle.urls.length <= 20);
  assert.ok(bundle.urls[0].includes('hot-core'), 'Core bundle should be loaded first');
  assert.equal(bundle.urls[bundle.urls.length - 1], cands[0].it.url, 'Top detail hit should be placed LAST');
  assert.ok(bundle.payload.includes('[RETRIEVAL_HINTS]'));
  assert.ok(bundle.payload.includes('part-p1.md (T1-5 | Trap Match)'));
});

test('composeVirtualCatalog synthesizes compact <=8.5KB MUVERA Micro-Catalog and detects broad spread', () => {
  const catalog = JSON.parse(fs.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const kbData = JSON.parse(fs.readFileSync('index.html', 'utf8').match(/<script id="kb-data"[^>]*>([\s\S]*?)<\/script>/)[1]);

  const broadCands = [];
  for (let i = 1; i <= 32; i++) {
    broadCands.push({
      it: {
        url: `https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/s${i % 8}/c-s${i}-p1.md`,
        doc_id: `doc${i}`,
        session: `Sess ${i % 8}`,
        topic_key: catalog.topics[0].topic_key,
        kind: 'subtopic',
        turn_range: `T${i}-${i + 5}`,
        part_idx: i,
        total_parts: 32,
        title: `Mega Session Part ${i}`,
        hooks: [`Hook ${i}`],
      },
      rrf: 0.1 - i * 0.001,
      matchedQs: [{ q: `Q${i}. Sample question?`, sc: 8 }],
      vecReason: i === 1 ? 'Trap Match' : 'Problem-Hook Match',
      hits: ['Title: repo'],
    });
  }

  const vBroad = kb.composeVirtualCatalog({
    candidates: broadCands,
    leadTopic: catalog.topics[0],
    qRaw: 'Compare SDF vs MSF traps across sessions',
    quickUrls: kbData.quick,
    activeSearchTopicKey: '',
    bestCluster: { label: 'Monetary Tools', url: 'https://raw.githubusercontent.com/u/r/main/idx-c1.md', score: 0.88 },
    maxCandidates: 36,
    maxBytes: 8200,
  });

  assert.equal(vBroad.recommendCatalog, true);
  assert.ok(vBroad.count >= 20);
  assert.ok(vBroad.payload.length <= 8350);
  assert.ok(vBroad.payload.includes('[CORE_ANCHORS]'));
  assert.ok(vBroad.payload.includes('Cluster Raw Index (Monetary Tools)'));
  assert.ok(vBroad.payload.includes('[MUVERA_RANKED_PARTS'));
  assert.ok(vBroad.payload.includes('Trap Match'));

  const vNarrow = kb.composeVirtualCatalog({
    candidates: broadCands.slice(0, 4).map((c, idx) => ({ ...c, it: { ...c.it, session: 'Sess 1' }, rrf: idx === 0 ? 0.2 : 0.05 })),
    leadTopic: catalog.topics[0],
    qRaw: 'Single narrow rule',
    quickUrls: kbData.quick,
  });
  assert.equal(vNarrow.recommendCatalog, false);
});

test('parseAiPickIds & SIDX_LINE 2-branch protocol behave cleanly', () => {
  const uMap = {
    'https://ex.com/p1.md': 'U1',
    'https://ex.com/p2.md': 'U2',
    'https://ex.com/p3.md': 'U3',
  };
  assert.deepEqual(
    Array.from(kb.parseAiPickIds('```json\n{"selected_uids":["U3","U1"],"reason":"best"}\n```', uMap)),
    ['https://ex.com/p3.md', 'https://ex.com/p1.md']
  );
  assert.deepEqual(Array.from(kb.parseAiPickIds('Pick U2 and U1 please', uMap)), ['https://ex.com/p2.md', 'https://ex.com/p1.md']);
  assert.ok(kb.SIDX_LINE.includes('BRANCH A'));
  assert.ok(kb.SIDX_LINE.includes('BRANCH B'));
  assert.ok(kb.DRILL_LINE.includes('[PARTS]'));
  assert.ok(kb.DRILL_LINE.includes('Cluster Index'));
  assert.ok(kb.VIRTUAL_CATALOG_LINE.includes('[MUVERA_RANKED_PARTS]'));
});

