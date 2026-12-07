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
  vm.runInNewContext(mainJs, sandbox, { filename: 'index-inline.js' });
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
