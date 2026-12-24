import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlixShardIndex } from './succinct-flix';
import { runHybridSearchPipeline } from './pipeline';

test('runHybridSearchPipeline RM3 rescues missed vocabulary hits, preserves FliX laziness, and honors opt-out', async () => {
  const mkItems = () => [
    {
      doc_id: 'd1',
      url: 'https://kb/d1',
      exam: 'sbi-po',
      subject: 'ga',
      title: 'Basel Capital Ratio Mechanics',
      concepts: ['tier1', 'solvency', 'buffer'],
      summary: 'Capital ratio guidelines covering tier1 solvency buffer rules.',
      questions: [],
    },
    {
      doc_id: 'd2',
      url: 'https://kb/d2',
      exam: 'sbi-po',
      subject: 'ga',
      title: 'Basel Adequacy and Solvency Review',
      concepts: ['tier1', 'solvency', 'buffer'],
      summary: 'Practical guide to tier1 solvency buffer thresholds.',
      questions: [],
    },
    {
      doc_id: 'd3',
      url: 'https://kb/d3',
      exam: 'sbi-po',
      subject: 'ga',
      title: 'Bank Tier1 Solvency Buffer Rules',
      concepts: ['tier1', 'solvency', 'buffer'],
      summary: 'Minimum tier1 solvency buffer requirements for lenders.',
      questions: [],
    },
    {
      doc_id: 'd4',
      url: 'https://kb/d4',
      exam: 'sbi-po',
      subject: 'ga',
      title: 'Monetary Transmission Alpha Beta',
      concepts: ['unrelated'],
      summary: 'Completely unrelated topic alpha beta gamma.',
      questions: [],
    },
  ];

  const makeBootstrap = () => ({
    catalog: {
      total_units: 4,
      topics: [],
      general_shards: [
        { shard_id: 'test', title: 'Test', idx_path: 'idx/test.json', subjects: ['ga'] },
      ],
      global_df: { basel: 2, tier1: 3, solvency: 3, buffer: 3 },
    },
    fdeRouter: { entries: [] },
    fdeTables: null,
    sessions: [],
  });

  const shardPlain = { shard_key: '__general__::test', shard_id: 'test', items: mkItems() };
  const builtFlix = { shard_key: '__general__::test', shard_id: 'test', items: mkItems() };
  buildFlixShardIndex(builtFlix);
  const shardFlix = {
    shard_key: '__general__::test',
    shard_id: 'test',
    items: mkItems(),
    _flix: (builtFlix as any)._flix,
  };

  const outPlain = await runHybridSearchPipeline(
    {
      query: 'basel',
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
    },
    { loadBootstrap: makeBootstrap, loadShards: () => {}, getShard: () => shardPlain }
  );

  const outFlix = await runHybridSearchPipeline(
    {
      query: 'basel',
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
    },
    { loadBootstrap: makeBootstrap, loadShards: () => {}, getShard: () => shardFlix }
  );

  // d3 contains no "basel" token, so RM3 rescues it via shared consensus terms (tier1/solvency/buffer)
  assert.equal(outPlain.rm3Expansion.active, true);
  assert.ok(outPlain.rm3Expansion.rescuedCount >= 1);
  assert.ok(outPlain.candidates.some((c: any) => c.it.doc_id === 'd3'));
  assert.equal(outPlain.candidates.some((c: any) => c.it.doc_id === 'd4'), false);

  // FliX must produce identical candidates & scores while leaving unrelated item #3's _bm uninitialized
  assert.deepEqual(
    outFlix.candidates.map((c: any) => c.it.doc_id),
    outPlain.candidates.map((c: any) => c.it.doc_id)
  );
  for (let i = 0; i < outPlain.candidates.length; i++) {
    assert.ok(Math.abs(outFlix.candidates[i].bm - outPlain.candidates[i].bm) < 1e-6);
  }
  assert.equal((shardFlix.items[3] as any)._bm, undefined);

  // Opt-out via rm3Expansion: false leaves d3 out and disables expansion
  const outNoRm3 = await runHybridSearchPipeline(
    {
      query: 'basel',
      intent: 'search',
      activeExam: 'sbi-po',
      activeSearchSubj: 'all',
      rm3Expansion: false,
      filterEnabled: false,
      computeCdus: false,
      computeConflicts: false,
    },
    { loadBootstrap: makeBootstrap, loadShards: () => {}, getShard: () => ({ shard_key: '__general__::test', shard_id: 'test', items: mkItems() }) }
  );
  assert.equal(outNoRm3.rm3Expansion.active, false);
  assert.equal(outNoRm3.candidates.some((c: any) => c.it.doc_id === 'd3'), false);
});
