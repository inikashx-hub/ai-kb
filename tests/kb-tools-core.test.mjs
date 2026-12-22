import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractRelPathFromUrl,
  getKbToolLayerHint,
  findAdjacentShardParts,
  extractWeakRadarFromHotCore,
  executeKbToolCore,
} from '../web/lib/kb-tools-core.mjs';

test('getKbToolLayerHint and extractRelPathFromUrl normalize URLs and labels', () => {
  assert.equal(getKbToolLayerHint('search_kb_hybrid'), 'Stage-1/2/3 Hybrid');
  assert.equal(getKbToolLayerHint('read_topic_mastery'), 'L1 Precache');
  assert.equal(getKbToolLayerHint('read_pack_section'), 'CDU + Pack');
  assert.equal(getKbToolLayerHint('get_weak_radar_and_clusters'), 'Semantic + Radar');

  assert.equal(
    extractRelPathFromUrl('https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/quant/p1.md'),
    '_ai_bundles/packs/quant/p1.md'
  );
  assert.equal(
    extractRelPathFromUrl('https://b2.example.com/bucket/vault/note.md', 'https://b2.example.com/bucket'),
    'vault/note.md'
  );
  assert.equal(extractRelPathFromUrl('/_ai_bundles/hot-core.md'), '_ai_bundles/hot-core.md');
});

test('findAdjacentShardParts recovers p+1 or p-1 respecting base doc and chapter boundaries', () => {
  const shardItems = [
    {
      doc_id: 'chats/compendium.md',
      url: 'https://x.test/_ai_bundles/packs/ch01-rbi-p1.md',
      title: 'RBI Compendium [Part 1/3 · Ch01 RBI Policy]',
      part_idx: 1,
      total_parts: 3,
    },
    {
      doc_id: 'chats/compendium.md',
      url: 'https://x.test/_ai_bundles/packs/ch01-rbi-p2.md',
      title: 'RBI Compendium [Part 2/3 · Ch01 RBI Policy]',
      part_idx: 2,
      total_parts: 3,
    },
    {
      doc_id: 'chats/compendium.md',
      url: 'https://x.test/_ai_bundles/packs/ch01-rbi-p3.md',
      title: 'RBI Compendium [Part 3/3 · Ch01 RBI Policy]',
      part_idx: 3,
      total_parts: 3,
    },
    {
      doc_id: 'chats/compendium.md',
      url: 'https://x.test/_ai_bundles/packs/ch02-banking-p1.md',
      title: 'RBI Compendium [Part 1/2 · Ch02 Banking]',
      part_idx: 1,
      total_parts: 2,
    },
    {
      doc_id: 'chats/other.md',
      url: 'https://x.test/_ai_bundles/packs/other-p2.md',
      title: 'Other [Part 2/2]',
      part_idx: 2,
      total_parts: 2,
    },
  ];

  // From p1 of ch01 -> stitches [p1, p2]
  const fromP1 = findAdjacentShardParts(shardItems, shardItems[0], 1);
  assert.deepEqual(fromP1.map(x => x.part_idx), [1, 2]);
  assert.equal(fromP1[1].url.endsWith('ch01-rbi-p2.md'), true);

  // From p3 (tail) of ch01 -> falls back to p-1 -> [p2, p3]
  const fromP3 = findAdjacentShardParts(shardItems, shardItems[2], 1);
  assert.deepEqual(fromP3.map(x => x.part_idx), [2, 3]);

  // From p1 of ch02 (even though ch01 has part 2) -> chapter boundary stops cross-chapter stitching
  const fromCh2P1 = findAdjacentShardParts(shardItems, shardItems[3], 1);
  assert.deepEqual(fromCh2P1.map(x => x.url), [shardItems[3].url]);
});

test('extractWeakRadarFromHotCore aggregates [TRACK] logs, vault tracks, bullets, and subjectFilter', () => {
  const md = `
# Weak Radar
- **Quant: Compound Interest** (4): Slab splitting error
- **English: Adjectives** (2): senior takes to not than
- [TRACK | subject: Quant | topic: Time & Work | error: Forgot efficiency LCM | action: Normalize units first]
- [TRACK | subject: Reasoning | topic: Seating | error: Missed inward direction | action: Sketch both cases]
`;
  const all = extractWeakRadarFromHotCore(md, [
    '[TRACK | subject: Quant | topic: Ratios | error: Did not balance common term | action: Scale B first]',
  ]);
  assert.ok(all.topTopics.some(([k, v]) => k === 'Quant: Compound Interest' && v === 4));
  assert.ok(all.mistakes.some(m => m.topic === 'Time & Work'));
  assert.ok(all.mistakes.some(m => m.topic === 'Ratios'));

  const quantOnly = extractWeakRadarFromHotCore(md, [], 'quant');
  assert.equal(quantOnly.mistakes.every(m => m.subject.toLowerCase().includes('quant')), true);
  assert.equal(quantOnly.topTopics.some(([k]) => k.includes('English')), false);
});

test('executeKbToolCore handles all 4 tools, ensureReady, CDU sibling stitching, S1/S2 numbering, and abort', async () => {
  let ensureCount = 0;
  const part1 = 'https://cdn.example/_ai_bundles/packs/quant/si-ci-p1.md';
  const part2 = 'https://cdn.example/_ai_bundles/packs/quant/si-ci-p2.md';
  const shard = {
    shard_key: 'sbi-po/quant/si-ci',
    items: [
      {
        doc_id: 'chats/si-ci.md',
        url: part1,
        topic_key: 'sbi-po/quant/si-ci',
        subject: 'quant',
        kind: 'subtopic',
        title: 'SI CI Practice [Part 1/2]',
        part_idx: 1,
        total_parts: 2,
        concepts: ['compound', 'interest', 'slab'],
        questions: ['How to compute 2-year compound interest?'],
        body_tf: 'compound*4 interest*4 slab*3 effective rate',
        tok_len: 120,
        summary: 'SI CI part 1',
      },
      {
        doc_id: 'chats/si-ci.md',
        url: part2,
        topic_key: 'sbi-po/quant/si-ci',
        subject: 'quant',
        kind: 'subtopic',
        title: 'SI CI Practice [Part 2/2]',
        part_idx: 2,
        total_parts: 2,
        concepts: ['compound', 'difference'],
        questions: ['How to find CI - SI difference?'],
        body_tf: 'difference*3 ci*3 si*3 two years',
        tok_len: 95,
        summary: 'SI CI part 2',
      },
    ],
  };

  const adapters = {
    ensureReady: async () => {
      ensureCount++;
    },
    getTopics: async () => [
      {
        topic_key: 'sbi-po/quant/si-ci',
        topic_slug: 'si-ci',
        title: 'SI & CI',
        subject: 'quant',
        l1_url: 'https://cdn.example/_ai_bundles/topics/si-ci.md',
        l1_rel_path: '_ai_bundles/topics/si-ci.md',
      },
    ],
    loadMasteryMarkdown: async () => '# SI & CI L1 Mastery\nFormula summary: CI - SI = P(r/100)^2.',
    getLoadedShards: () => [shard],
    loadPackText: async (url) => {
      if (url === part1) return '# Part 1\nUse slab method for 2-year compounding: R1 + R2 + R1R2/100.';
      if (url === part2) return '# Part 2\nCI minus SI shortcut for two years equals P*(r/100)^2.';
      return '';
    },
    getRadarData: async () => ({
      topTopics: [['Quant: SI & CI', 3]],
      mistakes: [{ subject: 'Quant', topic: 'SI & CI', error: 'Slab sign', action: 'Keep decimal places' }],
      semanticClusters: [{ label: 'Interest Models', concepts: ['Effective rate', 'Installments'] }],
    }),
    pipelineAdapters: {
      isAborted: () => false,
      loadBootstrap: async () => ({
        catalog: {
          topics: [{ topic_key: 'sbi-po/quant/si-ci', idx_path: 'idx/topics/si-ci.json', title: 'SI & CI', subject: 'quant' }],
          general_shards: [],
          topic_graph: {},
        },
        fdeRouter: null,
        fdeTables: null,
        sessions: {},
      }),
      loadShards: async () => {},
      getShard: (k) => (k === 'idx/topics/si-ci.json' ? shard : null),
      getVecShard: () => null,
      embedQuery: async () => [],
      filterCandidates: async () => null,
    },
  };

  const ctx = {
    topicScope: 'sbi-po/quant/si-ci',
    filterEnabled: false,
    citedSources: [{ citeKey: 'S1', id: 'initial-1', title: 'Initial Context', text: 'Pre-retrieved context' }],
  };

  // 1. search_kb_hybrid honors topicScope and filterEnabled: false
  const sRes = await executeKbToolCore('search_kb_hybrid', { query: 'compound interest', topK: 3 }, ctx, adapters);
  assert.equal(ensureCount, 1);
  assert.equal(sRes.toolResult.topicKey, 'sbi-po/quant/si-ci');
  assert.equal(sRes.toolResult.finalFilter.used, false);
  assert.equal(sRes.toolResult.finalFilter.reason, 'disabled_by_routing');
  assert.ok(sRes.toolResult.results.length >= 1);

  // 2. read_topic_mastery assigns S2 without overwriting S1
  const mRes = await executeKbToolCore('read_topic_mastery', { topicKey: 'sbi-po/quant/si-ci' }, ctx, adapters);
  assert.equal(mRes.toolResult.found, true);
  assert.equal(mRes.toolResult.citeKey, 'S2');
  assert.equal(mRes.addedSources[0].citeKey, 'S2');

  // 3. read_pack_section stitches p1 + p2 into CDU and assigns S3
  const pRes = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: part1, query: 'shortcut for two years' },
    ctx,
    adapters
  );
  assert.equal(pRes.toolResult.found, true);
  assert.equal(pRes.toolResult.isCoherentUnit, true);
  assert.deepEqual(pRes.toolResult.partRange, [1, 2]);
  assert.equal(pRes.toolResult.partCount, 2);
  assert.equal(pRes.toolResult.citeKey, 'S3');
  assert.equal(pRes.addedSources[0].isCoherentUnit, true);
  assert.deepEqual(pRes.addedSources[0].partRange, [1, 2]);
  assert.match(pRes.toolResult.excerpt, /slab method/i);
  assert.match(pRes.toolResult.excerpt, /CI minus SI shortcut/i);

  // 4. get_weak_radar_and_clusters assigns S4
  const rRes = await executeKbToolCore('get_weak_radar_and_clusters', { subject: 'quant' }, ctx, adapters);
  assert.equal(rRes.toolResult.citeKey, 'S4');
  assert.equal(rRes.toolResult.recurringWeakTopics[0][0], 'Quant: SI & CI');
  assert.equal(rRes.toolResult.semanticClusters.length, 1);

  // 5. Missing topic returns availableTopics list cleanly
  const miss = await executeKbToolCore('read_topic_mastery', { topicKey: 'unknown-xyz' }, ctx, adapters);
  assert.equal(miss.toolResult.found, false);
  assert.equal(miss.toolResult.availableTopics.length, 1);

  // 6. Abort signal respected
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    executeKbToolCore(
      'search_kb_hybrid',
      { query: 'compound' },
      { abortSignal: ac.signal, citedSources: [] },
      {
        ensureReady: async (sig) => {
          if (sig?.aborted) {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            throw e;
          }
        },
        pipelineAdapters: adapters.pipelineAdapters,
      }
    ),
    err => err?.name === 'AbortError'
  );
});

test('Phase 1: search_kb_hybrid & read_pack_section forward intent/subject/outcomeFilter and preserve rich metadata', async () => {
  const urlBn = 'https://cdn.example/_ai_bundles/packs/quant/si-bn-p1.md';
  const urlCr = 'https://cdn.example/_ai_bundles/packs/quant/si-cr-p1.md';
  const shard = {
    shard_key: 'sbi-po/quant/si-ci',
    items: [
      {
        doc_id: 'chats/si-bn.md',
        url: urlBn,
        topic_key: 'sbi-po/quant/si-ci',
        subject: 'quant',
        kind: 'subtopic',
        outcome: 'BOTTLENECK',
        hooks: ['Never add simple percentages in 2-year compounding'],
        archetypes: ['Installments', 'Difference Shortcut'],
        title: 'SI CI Bottleneck Traps [Part 1/1]',
        part_idx: 1,
        total_parts: 1,
        concepts: ['compound', 'interest', 'trap'],
        questions: ['How to avoid slab trap in CI?'],
        body_vocab: 'compound*4 interest*4 trap*3 slab',
        tok_len: 110,
      },
      {
        doc_id: 'chats/si-cr.md',
        url: urlCr,
        topic_key: 'sbi-po/quant/si-ci',
        subject: 'quant',
        kind: 'subtopic',
        outcome: 'CRUSHED',
        hooks: ['Base formula check'],
        archetypes: ['Drill'],
        title: 'SI CI Crushed Review [Part 1/1]',
        part_idx: 1,
        total_parts: 1,
        concepts: ['compound', 'interest'],
        questions: ['Basic CI calculation?'],
        body_vocab: 'compound*3 interest*3 basic',
        tok_len: 90,
      },
    ],
  };

  const adapters = {
    loadPackText: async (u) => (u === urlBn ? '# Bottleneck Pack\nSlab trap explained clearly.' : '# Crushed Pack\nBasic CI.'),
    getLoadedShards: () => [shard],
    pipelineAdapters: {
      isAborted: () => false,
      loadBootstrap: async () => ({
        catalog: {
          topics: [{ topic_key: 'sbi-po/quant/si-ci', idx_path: 'idx/si.json', title: 'SI & CI', subject: 'quant' }],
          general_shards: [],
          topic_graph: {},
        },
        fdeRouter: null,
        fdeTables: null,
        sessions: [],
      }),
      loadShards: async () => {},
      getShard: (k) => (k === 'idx/si.json' ? shard : null),
      getVecShard: () => null,
      embedQuery: async () => [],
      filterCandidates: async () => null,
    },
  };

  const ctx = { citedSources: [], filterEnabled: false };
  const res = await executeKbToolCore(
    'search_kb_hybrid',
    {
      query: 'compound interest',
      intent: 'studio_remediate',
      subject: 'quant',
      outcomeFilter: 'BOTTLENECK',
      topK: 4,
    },
    ctx,
    adapters
  );

  assert.equal(res.toolResult.intent, 'studio_remediate');
  assert.equal(res.toolResult.subject, 'quant');
  assert.equal(res.toolResult.outcomeFilter, 'BOTTLENECK');
  assert.equal(res.toolResult.results.length, 1);
  assert.equal(res.toolResult.results[0].outcome, 'BOTTLENECK');
  assert.equal(res.toolResult.results[0].hooks[0], 'Never add simple percentages in 2-year compounding');
  assert.ok(Array.isArray(res.toolResult.results[0].hits));
  assert.equal(res.toolResult.coherentUnits[0].outcome, 'BOTTLENECK');
  assert.ok(Array.isArray(res.toolResult.coherentUnits[0].matchedQuestions));

  const pack = await executeKbToolCore('read_pack_section', { urlOrDocId: urlBn, query: 'slab trap' }, ctx, adapters);
  assert.equal(pack.toolResult.found, true);
  assert.equal(pack.toolResult.outcome, 'BOTTLENECK');
  assert.equal(pack.toolResult.topicKey, 'sbi-po/quant/si-ci');
  assert.equal(pack.addedSources[0].outcome, 'BOTTLENECK');
  assert.equal(pack.addedSources[0].hooks[0], 'Never add simple percentages in 2-year compounding');
  assert.equal(pack.addedSources[0].matchedQuestions[0], 'How to avoid slab trap in CI?');

  const synthDefault = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'compound interest', topK: 3 },
    { citedSources: [], filterEnabled: false, defaultIntent: 'synth_verify' },
    adapters
  );
  assert.equal(synthDefault.toolResult.intent, 'synth_verify');

  const explicitOverride = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'compound interest', intent: 'studio_remediate', topK: 3 },
    { citedSources: [], filterEnabled: false, defaultIntent: 'synth_verify' },
    adapters
  );
  assert.equal(explicitOverride.toolResult.intent, 'studio_remediate');

  // Bridge provenance test
  const bridgedAdapters = {
    ...adapters,
    pipelineAdapters: {
      ...adapters.pipelineAdapters,
      loadBootstrap: async () => ({
        catalog: {
          topics: [
            { topic_key: 'sbi-po/quant/si-ci', idx_path: 'idx/topics/si-ci.json', title: 'SI & CI', subject: 'quant' },
            { topic_key: 'sbi-po/quant/mixtures', idx_path: 'idx/topics/mix.json', title: 'Mixtures', subject: 'quant' },
          ],
          general_shards: [],
          topic_graph: {},
          entity_bridge: {
            version: 1,
            max_shards_per_key: 4,
            shards: ['t:sbi-po/quant/mixtures'],
            entries: { alligation: [0] },
          },
        },
        fdeRouter: null,
        fdeTables: null,
        sessions: [],
      }),
      getShard: (k) => {
        if (k === 'idx/topics/mix.json') {
          return {
            items: [
              {
                doc_id: 'chats/mix.md',
                url: 'https://cdn.example/_ai_bundles/packs/quant/mix-p1.md',
                topic_key: 'sbi-po/quant/mixtures',
                subject: 'quant',
                kind: 'subtopic',
                outcome: 'SPEED_DRILL',
                title: 'Replacement Ratio Drill',
                concepts: ['alligation'],
                questions: ['Use alligation on 20% replacement?'],
                body_tf: 'alligation*4 replacement*3',
                tok_len: 80,
                summary: 'Alligation shortcut',
              },
            ],
          };
        }
        return adapters.pipelineAdapters.getShard(k);
      },
    },
  };
  const bridgeRes = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'alligation', topK: 3 },
    { citedSources: [], filterEnabled: false },
    bridgedAdapters
  );
  assert.equal(bridgeRes.toolResult.results[0].viaBridge, true);
  assert.match(bridgeRes.toolResult.results[0].bridgeReason, /alligation/);
  assert.equal(bridgeRes.toolResult.coherentUnits[0].viaBridge, true);
});

test('QBAT contextBudget dynamically scales topK, read_pack_section maxChars, and read_topic_mastery caps (qbat_lean vs qbat_expanded)', async () => {
  const { buildMuveraProjectionTables, buildQueryMuveraFDE, packBinarySignWords, encodeBinarySignB64 } = await import(
    '../web/lib/search-core.mjs'
  );

  const fdeTables = buildMuveraProjectionTables();
  const makeUnit = (dim) => {
    const v = new Float32Array(256);
    v[dim % 256] = 1;
    return v;
  };
  const qVec = makeUnit(0);
  const fq = buildQueryMuveraFDE([qVec], fdeTables);
  const scaleFq = (sim) => {
    let maxAbs = 0;
    for (let i = 0; i < fq.length; i++) maxAbs = Math.max(maxAbs, Math.abs(fq[i] * sim));
    const s = Math.max(1e-6, maxAbs) / 127;
    let bin = '';
    for (let i = 0; i < fq.length; i++) {
      const q = Math.max(-127, Math.min(127, Math.round((fq[i] * sim) / s)));
      bin += String.fromCharCode(q < 0 ? q + 256 : q);
    }
    return { b: btoa(bin), s };
  };

  const topics = Array.from({ length: 8 }, (_, i) => ({
    topic_key: `sbi-po/quant/t-${i}`,
    topic_slug: `t-${i}`,
    title: i === 0 ? 'Algebra Formulas' : `Topic ${i}`,
    subject: 'quant',
    keywords: i === 0 ? ['algebra', 'formulas'] : ['general'],
    idx_path: `idx/t-${i}.json`,
    l1_url: `https://cdn.example/_ai_bundles/topics/t-${i}.md`,
    l1_rel_path: `_ai_bundles/topics/t-${i}.md`,
  }));

  const makeShardItems = (i) =>
    Array.from({ length: 2 }, (_, j) => ({
      doc_id: `doc-${i}-${j}`,
      url: `https://cdn.example/_ai_bundles/packs/t-${i}-p${j + 1}.md`,
      topic_key: `sbi-po/quant/t-${i}`,
      subject: 'quant',
      kind: 'subtopic',
      title: `Pack ${i}-${j} [Part 1/1]`,
      part_idx: 1,
      total_parts: 1,
      body_vocab: `algebra shared token ${i} ${j}`,
    }));

  const longPackText = Array.from({ length: 120 }, (_, i) =>
    `### Q${i + 1}: Algebra Trap & Rule\nRemember algebra formula ${i + 1} with binomial identity and denominator check.\n`
  ).join('\n');
  const longMasteryText = Array.from({ length: 140 }, (_, i) =>
    `## Concept ${i + 1}\nDetailed algebra mastery breakdown section ${i + 1} covering recurring errors and speed checks.\n`
  ).join('\n');

  const easyFde = topics.map((t, i) => ({
    topic_key: t.topic_key,
    subject: 'quant',
    kind: 'topic_cluster',
    ...scaleFq(i === 0 ? 0.94 : 0.12 + i * 0.04),
  }));
  const hardFde = topics.map((t, i) => ({
    topic_key: t.topic_key,
    subject: 'quant',
    kind: 'topic_cluster',
    ...scaleFq(0.50 + i * 0.003),
  }));

  const makeAdapters = (fdeList) => ({
    getTopics: async () => topics,
    loadMasteryMarkdown: async () => longMasteryText,
    loadPackText: async () => longPackText,
    getLoadedShards: () => topics.map((t, i) => ({ items: makeShardItems(i) })),
    pipelineAdapters: {
      isAborted: () => false,
      loadBootstrap: async () => ({
        catalog: { topics, general_shards: [], topic_graph: {} },
        fdeRouter: { entries: fdeList },
        fdeTables,
        sessions: [],
      }),
      loadShards: async () => {},
      getShard: (p) => {
        const m = String(p || '').match(/t-(\d+)\.json/);
        return m ? { items: makeShardItems(Number(m[1])) } : null;
      },
      getVecShard: () => null,
      embedQuery: async () => [qVec],
      filterCandidates: async () => null,
    },
  });

  // 1. Easy single-cluster query -> qbat_lean (smaller topK, smaller maxChars in read_pack_section & read_topic_mastery)
  const leanCtx = { citedSources: [], filterEnabled: false, qbatConfig: { enabled: true, mode: 'consistency' } };
  const leanSearch = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'algebra shared token' },
    leanCtx,
    makeAdapters(easyFde)
  );
  assert.equal(leanSearch.toolResult.qbat?.active, true);
  assert.equal(leanSearch.toolResult.qbat?.tierLabel, 'qbat_lean');
  assert.ok(leanSearch.toolResult.effectiveTopK <= 3);
  assert.ok(leanSearch.toolResult.results.length <= leanSearch.toolResult.effectiveTopK);
  assert.equal(leanCtx.qbatInfo?.tierLabel, 'qbat_lean');

  const leanPack = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: 'https://cdn.example/_ai_bundles/packs/t-0-p1.md', query: 'algebra formula' },
    leanCtx,
    makeAdapters(easyFde)
  );
  assert.equal(leanPack.toolResult.qbatTier, 'qbat_lean');
  assert.equal(leanPack.toolResult.maxCharsBudget, leanSearch.toolResult.qbat.contextBudget.perDocChars);
  assert.ok(leanPack.toolResult.chars <= leanPack.toolResult.maxCharsBudget);
  assert.ok(leanPack.toolResult.maxCharsBudget < 3500);

  const leanMastery = await executeKbToolCore(
    'read_topic_mastery',
    { topicKey: 'sbi-po/quant/t-0', query: 'algebra mastery' },
    leanCtx,
    makeAdapters(easyFde)
  );
  assert.equal(leanMastery.toolResult.qbatTier, 'qbat_lean');
  assert.equal(leanMastery.toolResult.maxCharsBudget, leanSearch.toolResult.qbat.contextBudget.perTopicRollupChars);
  assert.ok(leanMastery.toolResult.chars <= leanMastery.toolResult.maxCharsBudget);

  // 2. Hard equidistant boundary query -> qbat_expanded (larger topK & larger perDocChars/perTopicRollupChars)
  const expandedCtx = { citedSources: [], filterEnabled: false, qbatConfig: { enabled: true, mode: 'consistency' } };
  const expandedSearch = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'algebra shared token' },
    expandedCtx,
    makeAdapters(hardFde)
  );
  assert.equal(expandedSearch.toolResult.qbat?.active, true);
  assert.equal(expandedSearch.toolResult.qbat?.tierLabel, 'qbat_expanded');
  assert.ok(expandedSearch.toolResult.effectiveTopK > leanSearch.toolResult.effectiveTopK);
  assert.ok(expandedSearch.toolResult.results.length > leanSearch.toolResult.results.length);

  const expandedPack = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: 'https://cdn.example/_ai_bundles/packs/t-0-p1.md', query: 'algebra formula' },
    expandedCtx,
    makeAdapters(hardFde)
  );
  assert.equal(expandedPack.toolResult.qbatTier, 'qbat_expanded');
  assert.ok(expandedPack.toolResult.maxCharsBudget > leanPack.toolResult.maxCharsBudget);
  assert.ok(expandedPack.toolResult.chars > leanPack.toolResult.chars);

  const expandedMastery = await executeKbToolCore(
    'read_topic_mastery',
    { topicKey: 'sbi-po/quant/t-0', query: 'algebra mastery' },
    expandedCtx,
    makeAdapters(hardFde)
  );
  assert.equal(expandedMastery.toolResult.qbatTier, 'qbat_expanded');
  assert.ok(expandedMastery.toolResult.maxCharsBudget > leanMastery.toolResult.maxCharsBudget);
  assert.ok(expandedMastery.toolResult.chars > leanMastery.toolResult.chars);

  // 3. Explicit args.maxChars override and non-QBAT fallback remain intact
  const overridePack = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: 'https://cdn.example/_ai_bundles/packs/t-0-p1.md', query: 'algebra formula', maxChars: 1400 },
    leanCtx,
    makeAdapters(easyFde)
  );
  assert.equal(overridePack.toolResult.maxCharsBudget, 1400);
  assert.ok(overridePack.toolResult.chars <= 1400);

  const noQbatPack = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: 'https://cdn.example/_ai_bundles/packs/t-0-p1.md', query: 'algebra formula' },
    { citedSources: [], qbatEnabled: false },
    makeAdapters(easyFde)
  );
  assert.equal(noQbatPack.toolResult.maxCharsBudget, 4800);
  assert.equal(noQbatPack.toolResult.qbatTier, '');
});

test('kb-tools-core forwards temporal, subject, and outcome predicates and returns predicatePushdown telemetry', async () => {
  const topics = [
    {
      topic_key: 'sbi-po/quant/t-new',
      topic_slug: 't-new',
      title: 'Quant Recent',
      subject: 'quant',
      outcomes: ['BOTTLENECK'],
      min_date: '2026-12-01',
      max_date: '2026-12-12',
      keywords: ['percentage'],
      idx_path: 'idx/t-new.json',
    },
    {
      topic_key: 'sbi-po/quant/t-old',
      topic_slug: 't-old',
      title: 'Quant Old',
      subject: 'quant',
      outcomes: ['CRUSHED'],
      min_date: '2026-01-01',
      max_date: '2026-02-01',
      keywords: ['percentage'],
      idx_path: 'idx/t-old.json',
    },
    {
      topic_key: 'sbi-po/english/t-eng',
      topic_slug: 't-eng',
      title: 'English Grammar',
      subject: 'english',
      outcomes: ['BOTTLENECK'],
      min_date: '2026-12-10',
      max_date: '2026-12-10',
      keywords: ['percentage'],
      idx_path: 'idx/t-eng.json',
    },
  ];
  const shards = {
    'idx/t-new.json': {
      items: [
        {
          doc_id: 'q-new-weak',
          url: 'https://cdn.example/q-new-weak.md',
          topic_key: 'sbi-po/quant/t-new',
          subject: 'quant',
          outcome: 'BOTTLENECK',
          date: '2026-12-12',
          title: 'Percentage Trap Recent',
          body_vocab: 'percentage revision rule',
        },
        {
          doc_id: 'q-new-stale',
          url: 'https://cdn.example/q-new-stale.md',
          topic_key: 'sbi-po/quant/t-new',
          subject: 'quant',
          outcome: 'BOTTLENECK',
          date: '2026-10-01',
          title: 'Percentage Trap Stale',
          body_vocab: 'percentage revision rule',
        },
      ],
    },
    'idx/t-eng.json': {
      items: [
        {
          doc_id: 'e-weak',
          url: 'https://cdn.example/e-weak.md',
          topic_key: 'sbi-po/english/t-eng',
          subject: 'english',
          outcome: 'BOTTLENECK',
          date: '2026-12-10',
          title: 'English Percentage Usage',
          body_vocab: 'percentage revision rule',
        },
      ],
    },
  };

  const out = await executeKbToolCore(
    'search_kb_hybrid',
    {
      query: 'percentage revision',
      subject: 'quant,english',
      outcomeFilter: 'WEAK',
      dateFrom: '2026-12-01',
      recencyDays: 10,
      recencyBoost: 0.2,
      referenceDate: '2026-12-15',
    },
    { citedSources: [], filterEnabled: false },
    {
      pipelineAdapters: {
        isAborted: () => false,
        loadBootstrap: async () => ({
          catalog: { topics, general_shards: [], topic_graph: {} },
          fdeRouter: { entries: [] },
          sessions: [],
        }),
        loadShards: async () => {},
        getShard: p => shards[p] || null,
        getVecShard: () => null,
        embedQuery: async () => null,
        filterCandidates: async () => null,
      },
    }
  );

  assert.equal(out.toolResult.dateFrom, '2026-12-01');
  assert.equal(out.toolResult.recencyDays, 10);
  assert.ok(out.toolResult.predicatePushdown);
  assert.deepEqual(out.toolResult.predicatePushdown.outcomeFilter, ['BOTTLENECK', 'SPEED_DRILL']);
  assert.deepEqual(out.toolResult.predicatePushdown.subjects, ['quant', 'english']);
  assert.ok(out.toolResult.predicatePushdown.stage1.prunedShards >= 1);
  assert.deepEqual(
    out.toolResult.results.map(r => r.docId).sort(),
    ['e-weak', 'q-new-weak']
  );
});

test('search_kb_hybrid exposes filter-aware QBAT earlyStopBudget & earlyTermination telemetry cleanly', async () => {
  const mkUnit = (fn) => {
    const out = new Array(256).fill(0);
    let n2 = 0;
    for (let i = 0; i < 256; i++) {
      out[i] = fn(i);
      n2 += out[i] * out[i];
    }
    const inv = 1 / Math.sqrt(n2 || 1);
    return out.map(v => v * inv);
  };
  const qv = mkUnit(i => Math.sin(i * 0.51 + 0.2));
  const encodeVec = v => {
    let m = 0;
    for (const x of v) m = Math.max(m, Math.abs(x));
    const s = m / 127.0;
    let bin = '';
    for (const x of v) bin += String.fromCharCode(Math.max(-127, Math.min(127, Math.round(x / s))) & 0xff);
    return { b: btoa(bin), s };
  };
  const topics = [
    { topic_key: 'quant/a', subject: 'quant', outcomes: ['BOTTLENECK', 'CRUSHED'], title: 'Alpha Quant', idx_path: 'idx/a.json', vecs_path: 'vecs/a.json', keywords: ['ratio'] },
    { topic_key: 'quant/b', subject: 'quant', outcomes: ['CRUSHED'], title: 'Beta Quant', idx_path: 'idx/b.json', vecs_path: 'vecs/b.json', keywords: ['ratio'] },
  ];
  const itemsA = Array.from({ length: 16 }, (_, i) => ({
    doc_id: `qa-${i}`,
    url: `https://example.com/qa-${i}.md`,
    topic_key: 'quant/a',
    subject: 'quant',
    outcome: i < 4 ? 'BOTTLENECK' : 'CRUSHED',
    kind: 'subtopic',
    title: `Quant Item ${i}`,
    body: 'ratio proportion derivation',
  }));
  const vecA = {
    vecs: itemsA.map((_, i) => ({ f: 'concept', ...encodeVec(mkUnit(k => qv[k] * (0.92 - i * 0.03) + Math.cos(k * (i + 1)) * 0.1)) })),
    p2v: itemsA.map((_, i) => [i]),
  };
  const out = await executeKbToolCore(
    'search_kb_hybrid',
    {
      query: 'ratio derivation',
      subject: 'quant',
      outcomeFilter: 'BOTTLENECK',
      topK: 4,
      earlyTermination: true,
    },
    { citedSources: [], filterEnabled: false, qbatConfig: { enabled: true, mode: 'auto' } },
    {
      pipelineAdapters: {
        isAborted: () => false,
        loadBootstrap: async () => ({
          catalog: { topics, general_shards: [], topic_graph: {} },
          fdeRouter: { entries: [] },
          sessions: [],
        }),
        loadShards: async () => {},
        getShard: p => (p === 'idx/a.json' ? { items: itemsA } : { items: [] }),
        getVecShard: p => (p === 'vecs/a.json' ? vecA : null),
        embedQuery: async () => [qv],
        filterCandidates: async () => null,
      },
    }
  );

  assert.equal(out.toolResult.qbat?.active, true);
  assert.ok(out.toolResult.qbat?.earlyStopBudget);
  assert.ok(out.toolResult.qbat?.earlyTermination);
  assert.equal(out.toolResult.siftMaxStats.filterSelectivity, 0.25);
  assert.equal(out.toolResult.results.length, 4);
  assert.ok(out.toolResult.results.every(r => r.outcome === 'BOTTLENECK'));
});

test('Step 4/6: canonical radar topic keys unify ->, →, and : while preserving conf and date for TutorLLM priority', async () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const oldIso = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);
  const md = `
# Weak Radar
- **Quant -> SI & CI** (2): Recurring slab trap
- [TRACK | subject: Quant | topic: SI & CI | error: Slab sign | action: Check decimal | conf: Low | date: ${oldIso}]
- [TRACK | subject: Quant | topic: SI & CI | error: Slab sign | action: Check decimal | conf: high | date: ${todayIso}]
- [TRACK | subject: GA | topic: Monetary Policy | error: SDF vs Reverse Repo | action: Compare collateral]
`;
  const extracted = extractWeakRadarFromHotCore(md, [
    {
      tag: '[TRACK | subject: Quant | topic: SI & CI | error: Half-yearly compounding | action: Halve rate first]',
      conf: 'High',
      date: todayIso,
    },
    '[TRACK | subject: quant | topic: si & ci | error: Three-year cube | action: Use ratio method]',
  ]);

  assert.equal(extracted.topTopics.filter(([k]) => /si & ci/i.test(k)).length, 1);
  const slab = extracted.mistakes.find(m => m.error === 'Slab sign');
  assert.equal(slab?.conf, 'High');
  assert.equal(slab?.date, todayIso);
  const halfYear = extracted.mistakes.find(m => m.error === 'Half-yearly compounding');
  assert.equal(halfYear?.conf, 'High');
  assert.equal(halfYear?.date, todayIso);

  const runWithSeparator = async (sep) => {
    const out = await executeKbToolCore(
      'get_weak_radar_and_clusters',
      {},
      { citedSources: [] },
      {
        getRadarData: async () => ({
          topTopics: [
            [`Quant${sep}SI & CI`, 1],
            [`English${sep}Phrasal Verbs`, 1],
          ],
          mistakes: [
            {
              subject: 'Quant',
              topic: 'SI & CI',
              error: 'Slab sign',
              action: 'Check decimal',
              conf: 'High',
              date: oldIso,
            },
            {
              subject: 'Quant',
              topic: 'SI & CI',
              error: 'Half-yearly',
              action: 'Halve rate',
              conf: 'High',
              date: todayIso,
            },
            {
              subject: 'English',
              topic: 'Phrasal Verbs',
              error: 'Confused particle',
              action: 'Drill pairs',
              date: todayIso,
            },
          ],
          semanticClusters: [],
        }),
      }
    );
    return out.addedSources[0].text;
  };

  for (const sep of [' -> ', ' → ', ': ']) {
    const text = await runWithSeparator(sep);
    // 2 High-Conf mistakes -> tier escalates to "Worked + Faded Step"; ageDays ≈ 0 gives English score 1 vs Quant ~1.4
    assert.match(text, /Quant(?:\s*->\s*|\s*→\s*|:\s*)SI & CI \[Score: 1\.\d+ · Worked \+ Faded Step\]/);
    assert.match(text, /English(?:\s*->\s*|\s*→\s*|:\s*)Phrasal Verbs \[Score: 1(\.0)? · Prelims Cold Sprint\]/);
    assert.match(text, /High-Conf/);
  }
});

test("Step 6: get_weak_radar_and_clusters computes TASA priority and High-Conf across >10 mistakes and exposes topFocus", async () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const fillerMistakes = Array.from({ length: 12 }, (_, i) => ({
    subject: 'English',
    topic: `Filler ${i + 1}`,
    error: 'Reading',
    action: 'Re-read',
    date: todayIso,
  }));
  const olderHighConf = {
    subject: 'GA',
    topic: 'SDF',
    error: 'Conceptual',
    action: 'Compare Reverse Repo',
    conf: 'High',
    date: '2026-11-25',
  };
  const out = await executeKbToolCore(
    'get_weak_radar_and_clusters',
    {},
    { citedSources: [] },
    {
      getRadarData: async () => ({
        topTopics: [
          ['GA -> SDF', 1],
          ['English -> Filler 1', 1],
        ],
        mistakes: [...fillerMistakes, olderHighConf],
        semanticClusters: [],
      }),
    }
  );
  assert.equal(out.toolResult.recentMistakes.length, 10);
  assert.equal(out.toolResult.topFocus[0].label, 'GA -> SDF');
  assert.equal(out.toolResult.topFocus[0].hc, 1);
  assert.equal(out.toolResult.topFocus[0].tier, 'Mains Trap + Hint Cue');
  assert.ok(out.toolResult.topFocus[0].priority > out.toolResult.topFocus[1].priority);
});

test("Step 6: get_weak_radar_and_clusters routes scaffold tiers by true accuracyPct and decays by lastCorrectDate", async () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const out = await executeKbToolCore(
    'get_weak_radar_and_clusters',
    {},
    { citedSources: [] },
    {
      getRadarData: async () => ({
        topTopics: [
          ['Quant -> Inequalities', 1],
          ['Quant -> Percentages', 2],
        ],
        mistakes: [
          { subject: 'Quant', topic: 'Inequalities', error: 'Conceptual', action: 'Sign case-split', date: todayIso },
          { subject: 'Quant', topic: 'Percentages', error: 'Calculation', action: 'Check base', date: todayIso },
        ],
        topicStats: {
          'Quant -> Inequalities': { correct: 1, wrong: 3, lastCorrectDate: '2026-11-20' },
          'Quant -> Percentages': { correct: 9, wrong: 1, lastCorrectDate: todayIso },
        },
        semanticClusters: [],
      }),
    }
  );
  const ineq = out.toolResult.topFocus.find((x) => x.label === 'Quant -> Inequalities');
  const pct = out.toolResult.topFocus.find((x) => x.label === 'Quant -> Percentages');
  assert.equal(ineq.accuracyPct, 25);
  assert.equal(ineq.tier, 'Worked + Faded Step');
  assert.equal(pct.accuracyPct, 90);
  assert.equal(pct.tier, 'Prelims Cold Sprint');
  assert.ok(ineq.priority > pct.priority);
});

test('Step 2: search_kb_hybrid and grep_kb_corpus forward and enforce pre-retrieval exam/stage/syllabusNodes gating', async () => {
  const capturedSearchParams = [];
  const prelimShard = {
    items: [
      {
        doc_id: 'sbipo/prelims-speed.md',
        url: 'https://x.test/sbipo/prelims-speed.md',
        exam: 'sbi-po',
        exam_mask: 1,
        subject: 'maths',
        stages: ['prelims'],
        stage_mask: 1,
        syllabus_nodes: ['quant-speed-math'],
        syllabus_mask: 1,
        title: 'Prelims Repo Simplification Speed Drill',
        keywords: ['repo', 'simplification'],
        summary: 'Prelims repo simplification note',
        body_vocab: 'repo simplification prelims',
      },
    ],
  };
  const mainsShard = {
    items: [
      {
        doc_id: 'sbipo/mains-repo.md',
        url: 'https://x.test/sbipo/mains-repo.md',
        exam: 'sbi-po',
        exam_mask: 1,
        subject: 'general-awareness',
        stages: ['mains'],
        stage_mask: 2,
        syllabus_nodes: ['ga-monetary-policy'],
        syllabus_mask: 1024,
        title: 'Mains RBI Repo Rate Circular',
        keywords: ['repo', 'mpc'],
        summary: 'RBI MPC policy repo rate note',
        body_vocab: 'repo rate mpc rbi mains',
      },
    ],
  };

  const loadedPaths = [];
  const hybridOut = await executeKbToolCore(
    'search_kb_hybrid',
    {
      query: 'repo',
      exam: 'sbi-po',
      stage: 'mains',
      syllabusNodes: ['ga-monetary-policy'],
      curriculumStrict: true,
    },
    { citedSources: [], filterEnabled: false },
    {
      pipelineAdapters: {
        loadBootstrap: () => ({
          catalog: {
            total_units: 2,
            topics: [
              {
                topic_key: 'sbipo/prelims',
                idx_path: 'idx/prelims.json',
                exam: 'sbi-po',
                exam_mask: 1,
                subject: 'maths',
                stages: ['prelims'],
                stage_mask: 1,
                syllabus_nodes: ['quant-speed-math'],
                syllabus_mask: 1,
                units_count: 1,
              },
              {
                topic_key: 'sbipo/mains',
                idx_path: 'idx/mains.json',
                exam: 'sbi-po',
                exam_mask: 1,
                subject: 'general-awareness',
                stages: ['mains'],
                stage_mask: 2,
                syllabus_nodes: ['ga-monetary-policy'],
                syllabus_mask: 1024,
                units_count: 1,
              },
            ],
            general_shards: [],
          },
          fdeRouter: { entries: [] },
          fdeTables: null,
          sessions: [],
        }),
        loadShards: (descs) => {
          for (const d of descs) loadedPaths.push(d.idx_path);
        },
        getShard: (p) => (p === 'idx/mains.json' ? mainsShard : prelimShard),
      },
    }
  );
  assert.deepEqual(loadedPaths, ['idx/mains.json']);
  assert.equal(hybridOut.toolResult.results.length, 1);
  assert.equal(hybridOut.toolResult.results[0].docId, 'sbipo/mains-repo.md');
  assert.equal(hybridOut.toolResult.predicatePushdown.stageMask, 2);
  assert.equal(hybridOut.toolResult.predicatePushdown.syllabusMask, 1024);

  const grepOut = await executeKbToolCore(
    'grep_kb_corpus',
    {
      pattern: 'repo',
      exam: 'sbi-po',
      stage: 'mains',
      syllabusNodes: ['ga-monetary-policy'],
      scanPacks: false,
    },
    { citedSources: [] },
    {
      getLoadedShards: () => [prelimShard, mainsShard],
    }
  );
  assert.equal(grepOut.toolResult.found, true);
  assert.equal(grepOut.toolResult.matches.length, 1);
  assert.equal(grepOut.toolResult.matches[0].docId, 'sbipo/mains-repo.md');
  assert.equal(grepOut.toolResult.itemsScanned, 1);
  assert.equal(grepOut.toolResult.predicateSkippedCount, 1);
});






