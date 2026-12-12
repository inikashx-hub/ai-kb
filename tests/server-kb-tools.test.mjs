import test from 'node:test';
import assert from 'node:assert/strict';
import { executeServerKbTool } from '../server-kb-tools.mjs';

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

