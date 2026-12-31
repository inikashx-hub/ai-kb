import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  consolidateServerKbDeltas,
  executeServerKbTool,
  getServerLiveBankingIndexMeta,
  getServerMuveraProjectionTables,
  ingestServerBankingWebHits,
  promoteVerifiedServerWebPassages,
  queryServerBiTemporalFacts,
  readVecSlabRanges,
  recordServerBiTemporalSupersessions,
  resetServerKbCacheForTest,
} from '../server-kb-tools.mjs';

function makeIsolatedCatalogRoot(prefix = '/tmp/aikb-kbtools-') {
  const tempRoot = fs.mkdtempSync(prefix);
  fs.symlinkSync(path.resolve(process.cwd(), '_ai_bundles'), path.join(tempRoot, '_ai_bundles'), 'dir');
  return tempRoot;
}

test('readVecSlabRanges slices live .bin slabs accurately and rejects disallowed paths', () => {
  const slabPath = '_ai_bundles/vecs/general/compendiums.bin';
  const rawBin = fs.readFileSync(slabPath);
  const ranges = [
    { start: 0, end: 260 },
    { start: 5 * 260, end: 7 * 260 },
  ];
  const res = readVecSlabRanges(process.cwd(), slabPath, ranges);
  assert.equal(res.length, 2);
  assert.equal(res[0].bytesTransferred, 260);
  assert.deepEqual(Buffer.from(res[0].bytes), rawBin.subarray(0, 260));
  assert.equal(res[1].bytesTransferred, 520);
  assert.deepEqual(Buffer.from(res[1].bytes), rawBin.subarray(5 * 260, 7 * 260));

  // Traversal & non-.bin allowlist blocks
  assert.deepEqual(readVecSlabRanges(process.cwd(), '_ai_bundles/vecs/../../package.json', [{ start: 0, end: 32 }]), []);
  assert.deepEqual(readVecSlabRanges(process.cwd(), '_ai_bundles/vecs/general/compendiums.json', [{ start: 0, end: 32 }]), []);
  assert.deepEqual(readVecSlabRanges(process.cwd(), 'server.js', [{ start: 0, end: 32 }]), []);
});

test('executeServerKbTool search_kb_hybrid honors topicScope fallback, filterEnabled, AbortSignal, CDUs, and conflicts', async () => {
  const baseline = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'adjectives', topK: 4 },
    {
      rootDir: process.cwd(),
      topicScope: 'sbi-po/english/adjectives',
      citedSources: [],
    }
  );
  assert.equal(baseline.toolResult.topicKey, 'sbi-po/english/adjectives');
  assert.ok(baseline.toolResult.results.length > 0);
  assert.ok(Array.isArray(baseline.toolResult.coherentUnits));
  assert.ok(Array.isArray(baseline.toolResult.conflicts));

  let filterCalled = 0;
  const filterOff = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'compound interest commission slab', topK: 4 },
    {
      rootDir: process.cwd(),
      citedSources: [],
      filterEnabled: false,
      embedClauses: async clauses =>
        clauses.map((_, idx) => {
          const v = new Float32Array(256);
          v[idx % 256] = 1;
          return v;
        }),
      filterCandidates: async () => {
        filterCalled++;
        return null;
      },
    }
  );
  assert.equal(filterCalled, 0);
  assert.equal(filterOff.toolResult.finalFilter.used, false);
  assert.equal(filterOff.toolResult.finalFilter.reason, 'disabled_by_routing');

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    executeServerKbTool(
      'search_kb_hybrid',
      { query: 'adjectives', topK: 4 },
      { rootDir: process.cwd(), citedSources: [], abortSignal: ac.signal }
    ),
    err => err?.name === 'AbortError'
  );

  const intentFiltered = await executeServerKbTool(
    'search_kb_hybrid',
    {
      query: 'adjectives comparative',
      subject: 'english',
      intent: 'studio_remediate',
      outcomeFilter: 'WEAK',
      topK: 4,
    },
    { rootDir: process.cwd(), citedSources: [], filterEnabled: false }
  );
  assert.equal(intentFiltered.toolResult.intent, 'studio_remediate');
  assert.equal(intentFiltered.toolResult.subject, 'english');
  assert.equal(intentFiltered.toolResult.outcomeFilter, 'WEAK');
});

test('executeServerKbTool read_pack_section stitches adjacent sibling parts and preserves citeKeys', async () => {
  const ctx = {
    rootDir: process.cwd(),
    citedSources: [
      {
        citeKey: 'S1',
        id: 'seed-1',
        title: 'Seeded Context',
        text: 'Existing tutor context',
      },
    ],
  };
  const part1Ref =
    '_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch01-rbi-monetary-policy-224-qs-p1.md';
  const res = await executeServerKbTool(
    'read_pack_section',
    {
      urlOrDocId: part1Ref,
      query: 'Statutory Liquidity Ratio Whole Time Directors WTDs MPC',
      maxChars: 6500,
    },
    ctx
  );

  assert.equal(res.toolResult.found, true);
  assert.equal(res.toolResult.citeKey, 'S2');
  assert.equal(res.toolResult.isCoherentUnit, true);
  assert.deepEqual(res.toolResult.partRange, [1, 2]);
  assert.equal(res.toolResult.partCount, 2);
  assert.equal(res.addedSources[0].citeKey, 'S2');
  assert.equal(res.addedSources[0].isCoherentUnit, true);
  assert.equal(res.layerLabel, 'CDU + Sibling Pack');
  assert.match(res.toolResult.excerpt, /RBI & Monetary Policy/i);
  assert.match(res.toolResult.excerpt, /Whole Time Directors|Monetary Policy|Statutory Liquidity Ratio/i);
});

test('server-kb-tools Step 4: promoteVerifiedServerWebPassages writes MUVERA/LSH/DeltaMem deltas into MVCC and consolidates slab', async (t) => {
  const testRoot = makeIsolatedCatalogRoot('/tmp/aikb-step4-');
  t.after(() => {
    resetServerKbCacheForTest(testRoot);
    fs.rmSync(testRoot, { recursive: true, force: true });
  });
  const fdeTables = getServerMuveraProjectionTables(testRoot);
  assert.ok(fdeTables && fdeTables.dim > 0 && fdeTables.reps > 0);

  const mkVec = (seed = 1) =>
    Array.from({ length: fdeTables.dim }, (_, idx) => Math.sin((idx + 1) * seed * 0.13));

  const rbiHit = {
    citeKey: 'W1',
    title: 'RBI/2026-27/188: Monetary Policy Committee keeps Repo Rate at 6.00%',
    url: 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=18888',
    domain: 'rbi.org.in',
    snippet: 'MPC unanimously retained the policy repo rate at 6.00%; SDF remains 5.75% and MSF 6.25%.',
    publishedAt: '2026-08-08',
    provider: 'rbi_rss',
    authorityTier: 'primary_authority',
    authorityScore: 0.97,
    syllabusMeta: {
      exam: 'sbi-po',
      stage: 'mains',
      subject: 'general-awareness',
      authorityKind: 'central_bank',
      circularId: 'RBI/2026-27/188',
      effectiveDate: '2026-08-08',
      syllabusNodes: ['ga-monetary-policy'],
    },
  };
  const seoHit = {
    citeKey: 'W2',
    title: 'Best coaching SBI PO Repo Rate free PDF download',
    url: 'https://fake-coaching.example/repo-pdf',
    domain: 'fake-coaching.example',
    snippet: 'Use coupon code TOPPER50 for guaranteed selection.',
    provider: 'tavily',
    authorityTier: 'low_trust_seo',
    authorityScore: 0.12,
    syllabusMeta: rbiHit.syllabusMeta,
  };

  const verdicts = [
    {
      claim: 'Policy repo rate is 6.00%',
      verdict: 'supported',
      semanticCiteClass: 'Supported',
      confidence: 0.92,
      citeKeys: ['W1', 'W2'],
      evidenceSpans: [
        { citeKey: 'W1', url: rbiHit.url, quoteSpan: 'policy repo rate at 6.00%', quoteFingerprint: 'fp_rbi_188' },
      ],
    },
  ];

  const promo = promoteVerifiedServerWebPassages(
    testRoot,
    {
      verdicts,
      hits: [rbiHit, seoHit],
      fullTextByUrl: {
        [rbiHit.url]: 'Reserve Bank of India Monetary Policy Statement. Policy repo rate stands at 6.00%. SDF 5.75%. MSF 6.25%.',
      },
      vecsByUrl: { [rbiHit.url]: mkVec(2) },
      query: 'RBI repo rate 2026',
      backend: 'direct_fetch',
      reason: 'step4_mvcc_test',
    },
    {
      policy: { consolidateDeltaThreshold: 2 },
      nowMs: Date.parse('2026-08-09T09:00:00Z'),
    }
  );

  assert.equal(promo.ok, true);
  assert.equal(promo.promotedCount, 1);
  assert.equal(promo.rejectedCount, 1);
  assert.equal(promo.rejectionReasons.low_trust_seo_blocked, 1);
  assert.equal(promo.withEmbeddingsCount, 1);
  assert.equal(promo.withMuveraFdeCount, 1);
  assert.equal(promo.withLshCount, 1);
  assert.equal(promo.consolidated, false);
  assert.ok(promo.pendingDeltaCount >= 1);
  assert.ok(promo.baseConceptsLinked.length >= 1);

  // Explicit consolidation compacts MVCC epochs & builds EraRAG/DeltaMem/PCA slab
  const cons = consolidateServerKbDeltas(testRoot, {
    pruneOldEpochs: true,
    rebuildWebSlab: true,
    nowMs: Date.parse('2026-08-09T09:05:00Z'),
  });
  assert.equal(cons.ok, true);
  assert.ok(cons.webSlab);
  assert.ok(cons.webSlab.slabVersion >= 1);
  assert.ok(cons.webSlab.embeddedCount >= 1);
  assert.ok(cons.webSlab.muveraFdeCount >= 1);
  assert.ok(cons.webSlab.lshBucketCount >= 1);
  assert.equal(cons.webSlab.pcaSummary.hasCentroid, true);

  const meta = getServerLiveBankingIndexMeta(testRoot);
  assert.equal(meta.pendingDeltaCount, 0);
  assert.ok(meta.consolidationCount >= 1);
  assert.ok(meta.verifiedPromotionsCount >= 1);
  assert.equal(meta.hasMuveraTables, true);
  assert.ok(meta.consolidatedSlab?.slabVersion >= 1);

  // Verify the promoted circular is immediately searchable via hybrid search without build-kb.py
  const searchOut = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'RBI/2026-27/188 MPC repo rate 6.00%', topK: 8 },
    { rootDir: testRoot, citedSources: [], filterEnabled: false }
  );
  assert.ok(
    searchOut.toolResult.results.some(r => String(r.url || '').includes('Id=18888') || String(r.title || '').includes('RBI/2026-27/188')),
    'Promoted verified circular must appear in hybrid KB search immediately after MVCC delta promotion'
  );

  // Regression: upgrading a prefetched circular (with vec/FDE/LSH) to verified WITHOUT a new vector preserves vec/FDE/LSH
  const prefetchHit = {
    citeKey: 'W3',
    title: 'RBI/2026-27/212: Revised Liquidity Corridor Norms',
    url: 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=21212',
    domain: 'rbi.org.in',
    snippet: 'Standing Deposit Facility (SDF) remains 25 bps below Repo Rate.',
    publishedAt: '2026-08-12',
    provider: 'rbi_rss',
    authorityTier: 'primary_authority',
    authorityScore: 0.96,
    syllabusMeta: {
      ...rbiHit.syllabusMeta,
      circularId: 'RBI/2026-27/212',
    },
  };
  const pf = promoteVerifiedServerWebPassages(
    testRoot,
    {
      verdicts: [],
      hits: [prefetchHit],
      fullTextByUrl: { [prefetchHit.url]: prefetchHit.snippet },
      vecsByUrl: { [prefetchHit.url]: mkVec(3) },
      query: 'RBI liquidity corridor',
      backend: 'rbi_rss',
    },
    { policy: { requireSemanticCiteVerdict: false, allowOfficialAuthorityPrefetch: true, consolidateDeltaThreshold: 10 }, autoConsolidate: false }
  );
  assert.equal(pf.promotedCount, 1);
  assert.equal(pf.withMuveraFdeCount, 1);

  const upg = promoteVerifiedServerWebPassages(
    testRoot,
    {
      verdicts: [
        {
          claim: 'SDF remains 25 bps below Repo Rate',
          verdict: 'supported',
          semanticCiteClass: 'Supported',
          confidence: 0.91,
          citeKeys: ['W3'],
          evidenceSpans: [{ citeKey: 'W3', url: prefetchHit.url, quoteSpan: '25 bps below Repo Rate' }],
        },
      ],
      hits: [prefetchHit],
      fullTextByUrl: { [prefetchHit.url]: prefetchHit.snippet },
      query: 'RBI liquidity corridor',
      backend: 'direct_fetch',
    },
    { autoConsolidate: false }
  );
  assert.equal(upg.promotedCount, 1);
  assert.ok(upg.shardDescriptor.embedded_units_count >= 2);
  const consAfter = consolidateServerKbDeltas(testRoot, { rebuildWebSlab: true });
  assert.equal(consAfter.ok, true);
  assert.ok(consAfter.webSlab.embeddedCount >= 2, 'Carried-forward vector must survive verification upgrade consolidation');
  assert.ok(consAfter.webSlab.muveraFdeCount >= 2, 'Carried-forward MUVERA FDE must survive verification upgrade consolidation');
});

test('server-kb-tools Step 5: recordServerBiTemporalSupersessions invalidates stale claims non-destructively and gates search_kb_hybrid', async (t) => {
  const testRoot = makeIsolatedCatalogRoot('/tmp/aikb-step5-');
  t.after(() => {
    resetServerKbCacheForTest(testRoot);
    fs.rmSync(testRoot, { recursive: true, force: true });
  });
  const rec1 = recordServerBiTemporalSupersessions(
    testRoot,
    {
      facts: [
        {
          factKey: 'slr:pct',
          label: 'SLR',
          valueText: '18.50%',
          numericValue: 18.5,
          unit: 'pct',
          valid_from: '2025-04-01',
          valid_to: null,
          ingested_at: '2025-04-01T08:00:00.000Z',
          is_current: true,
          temporal_status: 'current',
          url: 'https://www.rbi.org.in/Scripts/slr-fy25',
          title: 'RBI SLR Circular FY25',
          snippet: 'Statutory Liquidity Ratio SLR fixed at 18.50% w.e.f. 2025-04-01.',
        },
      ],
      reason: 'step5_seed_fy25',
    },
    { nowMs: Date.parse('2025-04-01T08:00:00.000Z') }
  );
  assert.equal(rec1.ok, true);
  assert.equal(rec1.edges.length, 0);
  const oldFactId = rec1.upsertedFactIds[0];

  const rec2 = recordServerBiTemporalSupersessions(
    testRoot,
    {
      facts: [
        {
          factKey: 'slr:pct',
          label: 'SLR',
          valueText: '18.00%',
          numericValue: 18.0,
          unit: 'pct',
          valid_from: '2026-04-01',
          valid_to: null,
          ingested_at: '2026-04-01T08:00:00.000Z',
          is_current: true,
          temporal_status: 'current',
          url: 'https://www.rbi.org.in/Scripts/slr-fy26',
          title: 'RBI SLR Circular FY26',
          snippet: 'Statutory Liquidity Ratio SLR revised to 18.00% w.e.f. 2026-04-01.',
        },
      ],
      reason: 'step5_update_fy26',
    },
    { nowMs: Date.parse('2026-04-01T08:00:00.000Z') }
  );
  assert.equal(rec2.ok, true);
  assert.equal(rec2.edges.length, 1);
  assert.equal(rec2.edges[0].supersedes_id, oldFactId);
  assert.equal(rec2.edges[0].old_value, '18.50%');
  assert.equal(rec2.edges[0].new_value, '18.00%');
  assert.equal(rec2.invalidatedCount, 1);
  assert.ok(rec2.supersededFacts >= 1);

  // Default query returns only the current SLR value (18.00%)
  const currentQ = queryServerBiTemporalFacts(testRoot, { query: 'current SLR' });
  assert.equal(currentQ.intent, 'current');
  assert.equal(currentQ.supersededCount, 0);
  assert.equal(currentQ.facts.filter(f => f.factKey === 'slr:pct')[0]?.valueText, '18.00%');

  // Historical comparison query returns both superseded (18.50%) and current (18.00%) with delta
  const histQ = queryServerBiTemporalFacts(testRoot, {
    query: 'what changed in SLR from FY25 to FY26?',
  });
  assert.equal(histQ.intent, 'historical_comparison');
  const slrPair = histQ.comparisonPairs.find(p => p.factKey === 'slr:pct');
  assert.ok(slrPair);
  assert.equal(slrPair.from.valueText, '18.50%');
  assert.equal(slrPair.to.valueText, '18.00%');
  assert.equal(slrPair.numericDelta, -0.5);

  // Metadata surfaces bi-temporal counts & edges
  const meta = getServerLiveBankingIndexMeta(testRoot);
  assert.ok(meta.factsTotal >= 2);
  assert.ok(meta.factsCurrent >= 1);
  assert.ok(meta.factsSuperseded >= 1);
  assert.ok(meta.supersessionEdgesCount >= 1);

  // Hybrid search excludes superseded 18.50% fact by default
  const currentSearch = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'RBI SLR Statutory Liquidity Ratio 18.50%', topK: 8 },
    { rootDir: testRoot, citedSources: [], filterEnabled: false }
  );
  assert.equal(
    currentSearch.toolResult.results.some(r => String(r.title || '').includes('SLR: 18.50% (Superseded')),
    false,
    'Default hybrid search must not return superseded bi-temporal facts'
  );
});

test('server-kb-tools Step 5 regression: filterShardBiTemporal strips _flix when superseded items are removed', async () => {
  const { buildFlixShardIndex } = await import('../web/lib/search-core.mjs');
  const { applyServerKbShardDelta } = await import('../server-kb-tools.mjs');
  const fsMod = await import('node:fs');

  const catalog = JSON.parse(fsMod.readFileSync('_ai_bundles/idx/catalog.json', 'utf8'));
  const firstGeneral = (catalog.general_shards || []).find(s => s?.idx_path && fsMod.existsSync(s.idx_path));
  assert.ok(firstGeneral, 'Expected at least one general shard on disk');

  // Seed a live shard delta containing both a superseded and current item, and confirm
  // even when _flix is attached to a shard with superseded items, filtering does not shift indices.
  const shardPath = firstGeneral.idx_path;
  const origShard = JSON.parse(fsMod.readFileSync(shardPath, 'utf8'));
  assert.ok(Array.isArray(origShard.items) && origShard.items.length > 0);

  // Build an isolated in-memory _flix shard check via runHybridSearchPipeline + filterShardBiTemporal behavior
  const tempRoot = fsMod.mkdtempSync('/tmp/aikb-flix-bitemp-');
  try {
    fsMod.mkdirSync(`${tempRoot}/_ai_bundles/idx`, { recursive: true });
    const customShardRel = '_ai_bundles/idx/custom-bitemp.json';
    const customShard = {
      shard_id: 'custom-bitemp',
      shard_key: 'sbi-po/custom-bitemp',
      items: [
        {
          doc_id: 'fact:repo_old',
          url: 'https://www.rbi.org.in/repo-old',
          title: 'Old Superseded Repo Rate 6.50% Sentinel',
          subject: 'general-awareness',
          source_subject: 'general-awareness',
          kind: 'subtopic',
          summary: 'Sentinel old repo rate 6.50%',
          body_vocab: 'sentinel old repo rate 6.50',
          is_current: false,
          valid_from: '2025-02-07',
          valid_to: '2026-04-09',
        },
        {
          doc_id: 'fact:repo_cur',
          url: 'https://www.rbi.org.in/repo-cur',
          title: 'Current Repo Rate 6.00% Sentinel',
          subject: 'general-awareness',
          source_subject: 'general-awareness',
          kind: 'subtopic',
          summary: 'Sentinel current repo rate 6.00%',
          body_vocab: 'sentinel current repo rate 6.00',
          is_current: true,
          valid_from: '2026-04-09',
          valid_to: null,
        },
      ],
    };
    customShard._flix = buildFlixShardIndex({ items: customShard.items.map(x => ({ ...x })) });
    fsMod.writeFileSync(`${tempRoot}/${customShardRel}`, JSON.stringify(customShard));
    fsMod.writeFileSync(
      `${tempRoot}/_ai_bundles/idx/catalog.json`,
      JSON.stringify({
        topics: [],
        general_shards: [
          {
            shard_id: 'custom-bitemp',
            shard_key: 'sbi-po/custom-bitemp',
            idx_path: customShardRel,
            units_count: 2,
          },
        ],
        global_df: { sentinel: 2, repo: 2, rate: 2 },
        total_units: 2,
      })
    );

    const out = await executeServerKbTool(
      'search_kb_hybrid',
      { query: 'Sentinel current repo rate', topK: 4 },
      { rootDir: tempRoot, citedSources: [], filterEnabled: false }
    );
    const urls = out.toolResult.results.map(r => r.url);
    assert.ok(urls.includes('https://www.rbi.org.in/repo-cur'));
    assert.equal(urls.includes('https://www.rbi.org.in/repo-old'), false);
  } finally {
    void applyServerKbShardDelta;
    fsMod.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('server-kb-tools Step 4+5 persistence: delta slab, MVCC items, factsById, and supersessionEdges survive restart', async () => {
  const tempRoot = fs.mkdtempSync('/tmp/aikb-persist-live-');
  const stateFile = `${tempRoot}/tracker/live_web_index_state.json`;
  try {
    fs.mkdirSync(`${tempRoot}/_ai_bundles/idx`, { recursive: true });
    fs.writeFileSync(
      `${tempRoot}/_ai_bundles/idx/catalog.json`,
      JSON.stringify({
        topics: [],
        general_shards: [],
        global_df: { repo: 2, rate: 2, mpc: 2, sdf: 1 },
        total_units: 0,
      })
    );

    const fdeTables = getServerMuveraProjectionTables(tempRoot);
    const vec = Array.from({ length: fdeTables.dim }, (_, idx) => Math.cos((idx + 1) * 0.17));
    const rbiHit = {
      citeKey: 'W1',
      title: 'RBI/2026-27/301: MPC retains Repo Rate at 5.25%',
      url: 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=30101',
      domain: 'rbi.org.in',
      snippet: 'Policy repo rate stands at 5.25%; SDF 5.00% and MSF 5.50%.',
      publishedAt: '2026-09-01',
      provider: 'rbi_rss',
      authorityTier: 'primary_authority',
      authorityScore: 0.98,
      syllabusMeta: {
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityKind: 'central_bank',
        circularId: 'RBI/2026-27/301',
        effectiveDate: '2026-09-01',
        syllabusNodes: ['ga-monetary-policy'],
      },
    };
    const promo = promoteVerifiedServerWebPassages(
      tempRoot,
      {
        verdicts: [
          {
            claim: 'Policy repo rate is 5.25%',
            verdict: 'supported',
            semanticCiteClass: 'Supported',
            confidence: 0.95,
            citeKeys: ['W1'],
            evidenceSpans: [{ citeKey: 'W1', url: rbiHit.url, quoteSpan: 'repo rate stands at 5.25%' }],
          },
        ],
        hits: [rbiHit],
        fullTextByUrl: { [rbiHit.url]: 'Reserve Bank of India MPC statement. Policy repo rate stands at 5.25%; SDF 5.00%.' },
        vecsByUrl: { [rbiHit.url]: vec },
        query: 'RBI repo rate 2026',
        backend: 'rbi_rss',
        reason: 'persist_roundtrip_test',
      },
      { autoConsolidate: false, nowMs: Date.parse('2026-09-01T10:00:00Z') }
    );
    assert.equal(promo.ok, true);
    assert.equal(promo.persistedState, true);

    const cons = consolidateServerKbDeltas(tempRoot, {
      pruneOldEpochs: true,
      rebuildWebSlab: true,
      nowMs: Date.parse('2026-09-01T10:05:00Z'),
    });
    assert.equal(cons.ok, true);
    assert.ok(fs.existsSync(stateFile), 'Expected tracker/live_web_index_state.json to be written atomically');

    recordServerBiTemporalSupersessions(
      tempRoot,
      {
        facts: [
          {
            factKey: 'repo_rate:pct',
            label: 'Repo Rate',
            valueText: '6.00%',
            numericValue: 6.0,
            unit: 'pct',
            valid_from: '2025-06-01',
            valid_to: null,
            ingested_at: '2025-06-01T08:00:00.000Z',
            is_current: true,
            temporal_status: 'current',
            url: 'https://www.rbi.org.in/Scripts/repo-fy25',
            title: 'RBI Repo FY25',
            snippet: 'Policy Repo Rate set at 6.00% w.e.f. 2025-06-01.',
          },
        ],
        reason: 'persist_seed_fy25',
      },
      { nowMs: Date.parse('2025-06-01T08:00:00.000Z') }
    );
    const rec2 = recordServerBiTemporalSupersessions(
      tempRoot,
      {
        facts: [
          {
            factKey: 'repo_rate:pct',
            label: 'Repo Rate',
            valueText: '5.25%',
            numericValue: 5.25,
            unit: 'pct',
            valid_from: '2026-04-09',
            valid_to: null,
            ingested_at: '2026-04-09T08:00:00.000Z',
            is_current: true,
            temporal_status: 'current',
            url: 'https://www.rbi.org.in/Scripts/repo-fy26',
            title: 'RBI Repo FY26',
            snippet: 'Policy Repo Rate revised to 5.25% w.e.f. 2026-04-09.',
          },
        ],
        reason: 'persist_update_fy26',
      },
      { nowMs: Date.parse('2026-04-09T08:00:00.000Z') }
    );
    assert.equal(rec2.persistedState, true);
    assert.equal(rec2.edges.length, 1);
    const expectedEdgeId = rec2.edges[0].edgeId;

    // Opt-out persist:false does not overwrite disk state
    const beforeSnapshot = fs.readFileSync(stateFile, 'utf8');
    const ephemeral = recordServerBiTemporalSupersessions(
      tempRoot,
      {
        facts: [
          {
            factKey: 'crr:pct',
            label: 'CRR',
            valueText: '3.00%',
            numericValue: 3.0,
            unit: 'pct',
            valid_from: '2026-04-09',
            valid_to: null,
            ingested_at: '2026-04-09T08:00:00.000Z',
            is_current: true,
            temporal_status: 'current',
            url: 'https://www.rbi.org.in/Scripts/crr-ephemeral',
            title: 'CRR Ephemeral',
            snippet: 'CRR 3.00%',
          },
        ],
      },
      { persist: false }
    );
    assert.equal(ephemeral.persistedState, false);
    assert.equal(fs.readFileSync(stateFile, 'utf8'), beforeSnapshot);

    // Simulate full process restart by clearing in-memory cache
    resetServerKbCacheForTest(tempRoot);

    const metaAfter = getServerLiveBankingIndexMeta(tempRoot);
    assert.equal(metaAfter.totalIndexed >= 1, true);
    assert.equal(metaAfter.consolidationCount, 1);
    assert.equal(metaAfter.consolidatedSlab?.slabVersion, 1);
    assert.equal(metaAfter.factsTotal, 2);
    assert.equal(metaAfter.factsCurrent, 1);
    assert.equal(metaAfter.factsSuperseded, 1);
    assert.equal(metaAfter.supersessionEdgesCount, 1);
    assert.equal(metaAfter.recentSupersessions[0]?.edgeId, expectedEdgeId);

    const curQ = queryServerBiTemporalFacts(tempRoot, { query: 'current repo rate' });
    assert.equal(curQ.facts.find(f => f.factKey === 'repo_rate:pct')?.valueText, '5.25%');

    const histQ = queryServerBiTemporalFacts(tempRoot, { query: 'what changed in repo rate from FY25 to FY26?' });
    const pair = histQ.comparisonPairs.find(p => p.factKey === 'repo_rate:pct');
    assert.ok(pair);
    assert.equal(pair.from.valueText, '6.00%');
    assert.equal(pair.to.valueText, '5.25%');
    assert.equal(pair.numericDelta, -0.75);

    const searchAfter = await executeServerKbTool(
      'search_kb_hybrid',
      { query: 'RBI/2026-27/301 MPC repo rate 5.25%', topK: 6 },
      { rootDir: tempRoot, citedSources: [], filterEnabled: false }
    );
    assert.ok(
      searchAfter.toolResult.results.some(r => String(r.url || '').includes('Id=30101')),
      'Promoted verified circular must remain searchable immediately after simulated restart'
    );

    // Corrupt snapshot file recovers gracefully without crashing
    resetServerKbCacheForTest(tempRoot);
    fs.writeFileSync(stateFile, '{not valid json', 'utf8');
    const metaCorrupt = getServerLiveBankingIndexMeta(tempRoot);
    assert.equal(metaCorrupt.totalIndexed, 0);
    assert.equal(metaCorrupt.factsTotal, 0);
  } finally {
    resetServerKbCacheForTest(tempRoot);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ingestServerBankingWebHits indexes authoritative banking hits, rejects low_trust_seo/invalid URLs, and deduplicates repeat URLs', async (t) => {
  const testRoot = makeIsolatedCatalogRoot('/tmp/aikb-banking-ingest-');
  t.after(() => {
    resetServerKbCacheForTest(testRoot);
    fs.rmSync(testRoot, { recursive: true, force: true });
  });

  const officialHit = {
    title: 'RBI/2026-27/402: Revised Priority Sector Lending Targets for Small Finance Banks',
    url: 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=40201',
    snippet: 'Priority sector lending target revised to 60% of ANBC effective April 2026.',
    publishedAt: '2026-04-15',
    provider: 'rbi_rss',
    authorityTier: 'primary_authority',
    authorityScore: 0.97,
    syllabusMeta: {
      exam: 'sbi-po',
      stage: 'mains',
      subject: 'general-awareness',
      syllabusNodes: ['ga-priority-sector-lending'],
    },
  };
  const seoHit = {
    title: 'Download Free PSL Notes PDF Crack SBI PO',
    url: 'https://spam-coaching.example/psl-pdf',
    snippet: 'Guaranteed selection coupon',
    authorityTier: 'low_trust_seo',
    authorityScore: 0.1,
  };
  const badHit = {
    title: 'Broken local file link',
    url: 'javascript:alert(1)',
    snippet: 'Bad URL scheme',
    authorityTier: 'standard',
  };

  const first = ingestServerBankingWebHits(
    testRoot,
    [officialHit, seoHit, badHit],
    { query: 'RBI priority sector lending', reason: 'test_banking_ingest' }
  );

  assert.equal(first.ok, true);
  assert.equal(first.shardId, 'live-banking-web');
  assert.equal(first.idxPath, '_ai_bundles/idx/general/live-banking-web.json');
  assert.equal(first.upserts, 1);
  assert.equal(first.skipped, 0);
  assert.equal(first.rejected, 2);
  assert.equal(first.totalIndexed, 1);
  assert.equal(first.pendingDeltaCount, 1);
  assert.equal(first.shardDescriptor?.doc_count, 1);

  const dup = ingestServerBankingWebHits(
    testRoot,
    [officialHit],
    { query: 'RBI priority sector lending', reason: 'test_banking_ingest_repeat' }
  );
  assert.equal(dup.ok, true);
  assert.equal(dup.upserts, 0);
  assert.equal(dup.skipped, 1);
  assert.equal(dup.rejected, 0);
  assert.equal(dup.totalIndexed, 1);

  const searchOut = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'RBI/2026-27/402 Priority Sector Lending Small Finance Banks', topK: 6 },
    { rootDir: testRoot, citedSources: [], filterEnabled: false }
  );
  assert.ok(
    searchOut.toolResult.results.some(r => String(r.url || '').includes('Id=40201')),
    'Indexed banking hit should be searchable immediately in hybrid KB search'
  );
});
