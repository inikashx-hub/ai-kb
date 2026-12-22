import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  consolidateServerKbDeltas,
  executeServerKbTool,
  getServerLiveBankingIndexMeta,
  getServerMuveraProjectionTables,
  promoteVerifiedServerWebPassages,
  queryServerBiTemporalFacts,
  readVecSlabRanges,
  recordServerBiTemporalSupersessions,
} from '../server-kb-tools.mjs';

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

test('server-kb-tools Step 4: promoteVerifiedServerWebPassages writes MUVERA/LSH/DeltaMem deltas into MVCC and consolidates slab', async () => {
  const fdeTables = getServerMuveraProjectionTables(process.cwd());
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
    process.cwd(),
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
  const cons = consolidateServerKbDeltas(process.cwd(), {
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

  const meta = getServerLiveBankingIndexMeta(process.cwd());
  assert.equal(meta.pendingDeltaCount, 0);
  assert.ok(meta.consolidationCount >= 1);
  assert.ok(meta.verifiedPromotionsCount >= 1);
  assert.equal(meta.hasMuveraTables, true);
  assert.ok(meta.consolidatedSlab?.slabVersion >= 1);

  // Verify the promoted circular is immediately searchable via hybrid search without build-kb.py
  const searchOut = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'RBI/2026-27/188 MPC repo rate 6.00%', topK: 8 },
    { rootDir: process.cwd(), citedSources: [], filterEnabled: false }
  );
  assert.ok(
    searchOut.toolResult.results.some(r => String(r.url || '').includes('Id=18888') || String(r.title || '').includes('RBI/2026-27/188')),
    'Promoted verified circular must appear in hybrid KB search immediately after MVCC delta promotion'
  );
});

test('server-kb-tools Step 5: recordServerBiTemporalSupersessions invalidates stale claims non-destructively and gates search_kb_hybrid', async () => {
  const rec1 = recordServerBiTemporalSupersessions(
    process.cwd(),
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
    process.cwd(),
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
  const currentQ = queryServerBiTemporalFacts(process.cwd(), { query: 'current SLR' });
  assert.equal(currentQ.intent, 'current');
  assert.equal(currentQ.supersededCount, 0);
  assert.equal(currentQ.facts.filter(f => f.factKey === 'slr:pct')[0]?.valueText, '18.00%');

  // Historical comparison query returns both superseded (18.50%) and current (18.00%) with delta
  const histQ = queryServerBiTemporalFacts(process.cwd(), {
    query: 'what changed in SLR from FY25 to FY26?',
  });
  assert.equal(histQ.intent, 'historical_comparison');
  const slrPair = histQ.comparisonPairs.find(p => p.factKey === 'slr:pct');
  assert.ok(slrPair);
  assert.equal(slrPair.from.valueText, '18.50%');
  assert.equal(slrPair.to.valueText, '18.00%');
  assert.equal(slrPair.numericDelta, -0.5);

  // Metadata surfaces bi-temporal counts & edges
  const meta = getServerLiveBankingIndexMeta(process.cwd());
  assert.ok(meta.factsTotal >= 2);
  assert.ok(meta.factsCurrent >= 1);
  assert.ok(meta.factsSuperseded >= 1);
  assert.ok(meta.supersessionEdgesCount >= 1);

  // Hybrid search excludes superseded 18.50% fact by default
  const currentSearch = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'RBI SLR Statutory Liquidity Ratio 18.50%', topK: 8 },
    { rootDir: process.cwd(), citedSources: [], filterEnabled: false }
  );
  assert.equal(
    currentSearch.toolResult.results.some(r => String(r.title || '').includes('SLR: 18.50% (Superseded')),
    false,
    'Default hybrid search must not return superseded bi-temporal facts'
  );
});

