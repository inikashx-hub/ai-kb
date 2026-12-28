import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { executeSqlBatchTx, executeSqlReadSnapshot } from './kdb-flintkv.js';
import {
  createRopeStore,
  fromArrayToRope,
  ropeToArray,
  hydrateRopeFromSnapshot,
  sliceRope,
  createFeavlDocHistoryStore as createHashropeFeavlMem,
} from './hashrope.js';
import { createFeavlDocHistoryStore } from './feavl.js';
import { cleanText, normalizeKgEntity, normalizeKgEpisode } from './kg-extractors.js';
import { createKgStoreInfra, type KgSqlAdapter } from './kg-store-schema.js';
import {
  consolidateLightMemSleepCycle,
  evaluateNemoriPredictionError,
  filterMemoryEntriesWithNemori,
  planProactMemForgetting,
} from './remem-episodic.js';
import { createKnowledgeGraphStore } from './knowledge-graph.js';
import { executeKbToolCore, extractRelPathFromUrl } from './kb-tools.js';
import {
  calibrateSufficiencyGateFromCases,
  evaluateConsolidationRegressionGate,
  evaluateRetrievalHitRate,
  evaluateSpanTokenEfficiencyRubric,
  evaluateTableCellExactMatch,
} from './kb-eval.js';

function makeSqliteAdapter(db: DatabaseSync): KgSqlAdapter {
  return {
    all: (sqlText, ...params) => db.prepare(sqlText).all(...(params as any[])) as any[],
    get: (sqlText, ...params) => db.prepare(sqlText).get(...(params as any[])) as any,
    run: (sqlText, ...params) => db.prepare(sqlText).run(...(params as any[])) as any,
    exec: (sqlText) => {
      db.exec(sqlText);
    },
  };
}

test('KF-02 & KF-03: non-function callbacks throw TypeError and secondary tx errors are logged', () => {
  const fakeSql = { exec() {} };
  assert.throws(() => executeSqlBatchTx(fakeSql, null as any), TypeError);
  assert.throws(() => executeSqlReadSnapshot(fakeSql, 'nope' as any), TypeError);

  const g = globalThis as any;
  const prevDebug = g.__AIKB_DEBUG_ERRORS;
  const prevConsoleDebug = console.debug;
  const logs: string[] = [];
  g.__AIKB_DEBUG_ERRORS = true;
  console.debug = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    const flakySql = {
      exec(stmt: string) {
        if (stmt === 'BEGIN IMMEDIATE' || stmt === 'BEGIN' || stmt === 'COMMIT') {
          throw new Error(`tx_fail:${stmt}`);
        }
      },
    };
    const res = executeSqlBatchTx(flakySql, () => 'fallback_ok');
    assert.equal(res, 'fallback_ok');
    assert.ok(logs.some((l) => l.includes('swallowed:kdb-flintkv:begin-immediate')));
    assert.ok(logs.some((l) => l.includes('swallowed:kdb-flintkv:begin-fallback')));
  } finally {
    g.__AIKB_DEBUG_ERRORS = prevDebug;
    console.debug = prevConsoleDebug;
  }
});

test('HR-02: createRopeStore and hydrateRopeFromSnapshot skip malformed non-hex hashes safely', () => {
  const store = createRopeStore([
    { hash: 'not-a-hex-hash!!!', kind: 'leaf', text: 'bad', len: 3, height: 0 },
    { hash: '000000000000000a', kind: 'leaf', text: 'good', len: 4, height: 0 },
  ]);
  assert.equal(store.size, 1);
  assert.ok(store.get('000000000000000a'));

  const hydrated = hydrateRopeFromSnapshot({
    rootHash: '000000000000000a',
    ropeNodes: [
      { hash: 'zzzzzz', kind: 'leaf', text: 'corrupt', len: 7, height: 0 },
      { hash: '000000000000000a', kind: 'leaf', text: 'good', len: 4, height: 0 },
    ],
  });
  assert.equal(hydrated.invalidNodeCount, 1);
  assert.equal(hydrated.items.length, 1);
});

test('HR-03: sliceRope honors explicit end=0 and clamps negative indices cleanly', () => {
  const store = createRopeStore();
  const root = fromArrayToRope(store, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(sliceRope(store, root, 0, 0), '');
  assert.deepEqual(ropeToArray(store, sliceRope(store, root, 0, 2)), ['a', 'b']);
  assert.deepEqual(ropeToArray(store, sliceRope(store, root, -2)), ['d', 'e']);
  assert.deepEqual(ropeToArray(store, sliceRope(store, root, -4, -1)), ['b', 'c', 'd']);
  assert.equal(sliceRope(store, root, 3, 2), '');
});

test('HR-04 & FV-03: web/lib/feavl-core.mjs re-exports canonical compiled feavl.js', async () => {
  const coreMod: any = await import('../../../web/lib/feavl-core.mjs');
  const compiledFeavlMod: any = await import('../../../web/research/data/feavl.js');
  assert.equal(coreMod.createFeavlDocHistoryStore, compiledFeavlMod.createFeavlDocHistoryStore);
  assert.equal(coreMod.createSqlFeavlDocRevisionStore, compiledFeavlMod.createSqlFeavlDocRevisionStore);
});

test('FV-02: resolveVersionIndex rejects trailing junk like "1abc" on both feavl and hashrope stores', () => {
  for (const factory of [createFeavlDocHistoryStore, createHashropeFeavlMem]) {
    const store = factory();
    store.commitVersion('notes/test.md', 'v1 body');
    assert.equal(store.getVersionContent('notes/test.md', '1abc'), null);
    assert.equal(store.getVersionContent('notes/test.md', 'v1'), 'v1 body');
    assert.equal(store.getVersionContent('notes/test.md', '1'), 'v1 body');
  }
});

test('KE-02 & KE-03: cleanText strips format/bidi chars, salience=0 preserved, short dense vec reports fallback reason', () => {
  assert.equal(cleanText('hello\u200B\u202Eworld'), 'helloworld');

  const ent = normalizeKgEntity({ type: 'concept', label: 'ZeroSalience', salience: 0 });
  assert.ok(ent);
  assert.equal(ent.salience, 0);

  const ep = normalizeKgEpisode(
    {
      id: 'ep-short-vec',
      summary: 'Short dense vector fallback check episode',
      salience: 0,
      embedding: [0.1, 0.2, 0.3, 0.4],
    },
    1_700_000_000_000
  );
  assert.ok(ep);
  assert.equal(ep.salience, 0);
  assert.equal((ep as any).vecFallbackReason, 'dense_vector_too_short:4');
});

test('KS-02: verifyKgEpisodeRowProvenance rejects unendorsed legacy external_untrusted rows', () => {
  const db = new DatabaseSync(':memory:');
  const sql = makeSqliteAdapter(db);
  const infra = createKgStoreInfra(sql);
  infra.ensureSchema();
  const verdict = infra.verifyKgEpisodeRowProvenance({
    episode_id: 'legacy-ext-1',
    author_role: 'external_untrusted',
    trust_role: 'external_untrusted',
    self_authored: 0,
    endorsed_by: null,
    provenance_hash: '',
    provenance_json: '',
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.legacy, true);
  db.close();
});

test('KS-03: syncRememIndexingForStoreTx queries edges for indexed episode entity keys beyond global LIMIT 400', () => {
  const db = new DatabaseSync(':memory:');
  const sql = makeSqliteAdapter(db);
  const infra = createKgStoreInfra(sql);
  infra.ensureSchema();
  const now = 1_760_000_000_000;

  const insertEdge = db.prepare(
    `INSERT INTO kg_edges (edge_id, from_key, to_key, relation, weight, source_kind, last_seen_ms, valid_from_ms)
     VALUES (?, ?, ?, 'RELATED_TO', 1.0, 'chat', ?, ?)`
  );
  for (let i = 0; i < 420; i += 1) {
    insertEdge.run(`filler-${i}`, `concept:filler_a_${i}`, `concept:filler_b_${i}`, now, now);
  }
  insertEdge.run('target-edge-1', 'concept:target_a', 'concept:target_b', now - 1_000_000, now - 1_000_000);

  db.prepare(
    `INSERT INTO kg_entities (entity_key, entity_type, label, summary, source_kind, salience, mention_count, last_seen_ms, valid_from_ms)
     VALUES (?, 'concept', ?, '', 'chat', 0.8, 1, ?, ?)`
  ).run('concept:target_a', 'Target A', now, now);
  db.prepare(
    `INSERT INTO kg_entities (entity_key, entity_type, label, summary, source_kind, salience, mention_count, last_seen_ms, valid_from_ms)
     VALUES (?, 'concept', ?, '', 'chat', 0.8, 1, ?, ?)`
  ).run('concept:target_b', 'Target B', now, now);

  db.prepare(
    `INSERT INTO kg_episodes (episode_id, content_hash, source_kind, title, summary, entity_keys_json, occurred_at_ms, salience, source_ref, taint_status, author_role, trust_role, self_authored)
     VALUES ('ep-target-1', 'hash1', 'chat', 'Target Episode', 'Target A connects to Target B clearly.', '["concept:target_a","concept:target_b"]', ?, 0.9, '', 'approved', 'worker', 'worker', 1)`
  ).run(now);

  const res = infra.syncRememIndexingForStoreTx({ maxEpisodes: 10, nowMs: now });
  assert.ok(res.factsIndexed >= 1);
  const edgeFacts = sql.all("SELECT * FROM kg_facts WHERE episode_id = 'ep-target-1' AND object_label = 'Target B'");
  assert.ok(edgeFacts.length >= 1, 'expected target edge beyond global LIMIT 400 to be indexed');
  db.close();
});

test('RE-02 & RE-03: LightMem zero caps, Nemori maxActiveEntries with quarantined items, and ProactMem zero halfLife/minUtility', () => {
  const now = 1_760_000_000_000;
  const day = 86_400_000;

  const sleep = consolidateLightMemSleepCycle({
    episodes: [
      { id: 'e1', summary: 'First long memory event summary text for cap verification', occurredAtMs: now - day },
      { id: 'e2', summary: 'Second long memory event summary text for cap verification', occurredAtMs: now },
    ],
    existingMemory: 'Manual note prefix line that is quite long to exceed fifty characters easily.',
    maxRecentEvents: 0,
    maxChars: 50,
    nowMs: now,
  });
  assert.equal(sleep.recentEvents.length, 0);
  assert.ok(sleep.summaryText.length <= 50);

  const nemori = filterMemoryEntriesWithNemori({
    existingEntries: [
      { id: 'q1', text: 'Quarantined untrusted entry alpha', status: 'quarantined' },
      { id: 'q2', text: 'Quarantined untrusted entry beta', status: 'quarantined' },
      { id: 'a1', text: 'Approved entry discussing RBI monetary policy repo rate', status: 'approved', forcePersist: true },
      { id: 'a2', text: 'Approved entry discussing SEBI mutual fund regulations', status: 'approved', forcePersist: true },
      { id: 'a3', text: 'Approved entry discussing inflation targeting CPI basket', status: 'approved', forcePersist: true },
    ],
    maxActiveEntries: 3,
    nowMs: now,
  });
  assert.ok(nemori.keptEntries.length <= 3);

  const forgot = planProactMemForgetting({
    episodes: [
      { id: 'old-zero', salience: 0, occurredAtMs: now - day, entityKeys: [] },
      { id: 'fresh-zero', salience: 0, occurredAtMs: now, entityKeys: [] },
    ],
    halfLifeDays: 0,
    minUtility: 0,
    gracePeriodDays: 0,
    nowMs: now,
  });
  const oldScore = forgot.scored.find((s) => s.episodeId === 'old-zero');
  const freshScore = forgot.scored.find((s) => s.episodeId === 'fresh-zero');
  assert.equal(oldScore?.utility, 0);
  assert.equal(freshScore?.utility, 0.45);
  assert.equal(oldScore?.retain, true);
});

test('KG-03: corrupted JSON metadata in knowledge-graph store logs via logSwallowed without crashing', () => {
  const db = new DatabaseSync(':memory:');
  const sql = makeSqliteAdapter(db);
  const kg = createKnowledgeGraphStore({ sql });
  kg.upsertGraphUpdates({
    entities: [{ key: 'concept:json_bad', type: 'concept', label: 'BadJson', summary: 'Check corrupt json handling' }],
    edges: [],
    episodes: [{ id: 'ep-json-bad', summary: 'Episode with corrupted metadata JSON', entityKeys: ['concept:json_bad'] }],
  });
  db.prepare("UPDATE kg_entities SET meta_json = '{bad-json' WHERE entity_key = 'concept:json_bad'").run();
  db.prepare("UPDATE kg_episodes SET entity_keys_json = '{bad-json' WHERE episode_id = 'ep-json-bad'").run();

  const g = globalThis as any;
  const prevDebug = g.__AIKB_DEBUG_ERRORS;
  const prevConsoleDebug = console.debug;
  const logs: string[] = [];
  g.__AIKB_DEBUG_ERRORS = true;
  console.debug = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    const snap = kg.listGraphSnapshot({ limit: 10 });
    assert.ok(snap.entities.length >= 1);
    assert.ok(logs.some((l) => l.includes('swallowed:knowledge-graph:')));
  } finally {
    g.__AIKB_DEBUG_ERRORS = prevDebug;
    console.debug = prevConsoleDebug;
    db.close();
  }
});

test('KT-03: grep_kb_corpus honors explicit maxPacks=0/maxMatches=0 and read_pack_section reports siblingFetchErrors', async () => {
  let packFetches = 0;
  const shardItem = {
    url: 'packs/part1.md',
    doc_id: 'doc-rbi-p1',
    topic_key: 'rbi',
    subject: 'economy',
    title: 'RBI Policy Part 1',
    summary: 'repo rate policy update',
    part_idx: 1,
    total_parts: 2,
    cdu_id: 'cdu-rbi',
  };
  const siblingItem = {
    url: 'packs/part2.md',
    doc_id: 'doc-rbi-p2',
    topic_key: 'rbi',
    subject: 'economy',
    title: 'RBI Policy Part 2',
    summary: 'repo rate policy follow-up',
    part_idx: 2,
    total_parts: 2,
    cdu_id: 'cdu-rbi',
  };
  const adapters = {
    isAborted: () => false,
    loadBootstrap: async () => ({
      catalog: { topics: [{ topic_key: 'rbi', shard_id: 's1' }], general_shards: [], topic_graph: {} },
      fdeRouter: { entries: [] },
      sessions: [],
    }),
    loadShards: async () => {},
    getShard: () => ({ shard_id: 's1', items: [shardItem, siblingItem] }),
    getLoadedShards: () => [{ shard_id: 's1', items: [shardItem, siblingItem] }],
    findShardHit: async () => ({ item: shardItem, shard: { shard_id: 's1', items: [shardItem, siblingItem] } }),
    loadPackText: async (url: string) => {
      packFetches += 1;
      if (url === 'packs/part2.md') throw new Error('sibling_503');
      return '# RBI Policy\nRepo rate stands at 6.00%.';
    },
  };

  const grepZero = await executeKbToolCore(
    'grep_kb_corpus',
    { pattern: 'repo rate', maxPacks: 0, maxMatches: 0, scanPacks: true },
    { citedSources: [], filterEnabled: false },
    adapters
  );
  assert.equal(packFetches, 0);
  assert.equal(grepZero.toolResult.matches.length, 0);

  const readOut = await executeKbToolCore(
    'read_pack_section',
    { urlOrDocId: 'packs/part1.md', includeSiblings: true },
    { citedSources: [], filterEnabled: false },
    adapters
  );
  assert.equal(readOut.toolResult.siblingFetchErrors, 1);
});

test('EV-02 & EV-03: stale repo rate check, uncalibrated sufficiency report, escaped pipes, and zero compression on bloat', () => {
  const staleGate = evaluateConsolidationRegressionGate({
    slabItems: [{ id: 'stale-1', text: 'Current RBI Repo Rate at 6.5% unchanged.' }],
    cases: [],
  });
  assert.ok(staleGate.directDefects.includes('stale_repo_rate_in_slab:stale-1'));

  const transitionGate = evaluateConsolidationRegressionGate({
    slabItems: [{ id: 'ok-1', text: 'RBI Repo Rate cut from 6.5% to 6.00%.' }],
    cases: [],
  });
  assert.ok(!transitionGate.directDefects.includes('stale_repo_rate_in_slab:ok-1'));

  const uncal = calibrateSufficiencyGateFromCases([]);
  assert.equal(uncal.calibrated, false);
  assert.equal(uncal.threshold, 0);

  const tableEm = evaluateTableCellExactMatch(
    [
      {
        id: 'tbl-1',
        markdown: '| Policy | Rate \\| Note |\n| --- | --- |\n| Repo | 6.00% \\| Cut |',
      },
    ],
    [{ row: 'Repo', col: 'Rate | Note', value: '6.00% | Cut' }]
  );
  assert.equal(tableEm.tableCellExactMatch, 1);
  assert.equal(tableEm.matchedTableCells, 1);

  const bloated = evaluateSpanTokenEfficiencyRubric({
    evidenceSpans: ['6.00%'],
    expectedTerms: ['6.00%'],
    rawChars: 100,
    prunedChars: 250,
  });
  assert.equal(bloated.compressionScore, 0);
});

test('TRL-2 KT2-02 & EV2-01: extractRelPathFromUrl rejects unsafe schemes and evaluateRetrievalHitRate deduplicates hits', () => {
  assert.equal(extractRelPathFromUrl('javascript:alert(1)'), '');
  assert.equal(extractRelPathFromUrl('DATA:text/html,<script>alert(1)</script>'), '');
  assert.equal(extractRelPathFromUrl('vbscript:msgbox(1)'), '');
  assert.equal(extractRelPathFromUrl('//evil.example/_ai_bundles/a.md'), '');
  assert.equal(extractRelPathFromUrl('/_ai_bundles/packs/quant/p1.md'), '_ai_bundles/packs/quant/p1.md');
  assert.equal(
    extractRelPathFromUrl('https://raw.githubusercontent.com/u/r/main/_ai_bundles/ga/rbi.md'),
    '_ai_bundles/ga/rbi.md'
  );

  const dup = evaluateRetrievalHitRate(['a'], ['a', 'a', 'b'], 5);
  assert.equal(dup.matchedCount, 1);
  assert.equal(dup.recallAtK, 1);
  assert.equal(dup.mrr, 1);

  const partial = evaluateRetrievalHitRate(['a', 'c'], ['b', 'a', 'a'], 5);
  assert.equal(partial.matchedCount, 1);
  assert.equal(partial.recallAtK, 0.5);
  assert.equal(partial.mrr, 0.5);
});

test('TRL-2 remem-episodic logs malformed entity_keys_json parse errors instead of swallowing silently', () => {
  const g = globalThis as any;
  const prevDebug = g.__AIKB_DEBUG_ERRORS;
  const prevConsoleDebug = console.debug;
  const logs: string[] = [];
  g.__AIKB_DEBUG_ERRORS = true;
  console.debug = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    evaluateNemoriPredictionError({
      candidateEpisode: { episodeId: 'ep-new', title: 'RBI repo', entityKeys: ['concept:repo'] },
      existingEpisodes: [{ episodeId: 'ep-old', title: 'RBI repo', entity_keys_json: '{bad' }],
    });
    consolidateLightMemSleepCycle({
      episodes: [{ episodeId: 'ep-bad', title: 'Bad', entity_keys_json: '{bad' }],
    });
    planProactMemForgetting({
      episodes: [{ episodeId: 'ep-bad', title: 'Bad', entity_keys_json: '{bad' }],
    });
    assert.ok(logs.some((l) => l.includes('remem-episodic:predictability-entity-keys')));
    assert.ok(logs.some((l) => l.includes('remem-episodic:sleep-entity-keys')));
    assert.ok(logs.some((l) => l.includes('remem-episodic:forgetting-entity-keys')));
  } finally {
    g.__AIKB_DEBUG_ERRORS = prevDebug;
    console.debug = prevConsoleDebug;
  }
});
