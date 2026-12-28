import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { executeSqlBatchTx } from './kdb-flintkv.js';
import {
  MOD61,
  formatHash61Hex,
  powBase61,
  createFeavlDocHistoryStore as createHashropeFeavlMem,
  createSqlFeavlDocRevisionStore as createHashropeFeavlSql,
} from './hashrope.js';
import {
  createFeavlDocHistoryStore,
  createSqlFeavlDocRevisionStore,
} from './feavl.js';
import { makeEntityKey, normalizeKgEpisode } from './kg-extractors.js';
import { createKgStoreInfra, type KgSqlAdapter } from './kg-store-schema.js';
import { runRememAgenticRetriever } from './remem-episodic.js';
import { createKnowledgeGraphStore } from './knowledge-graph.js';
import { buildSymbolicProbeMatcher, executeKbToolCore } from './kb-tools.js';
import {
  evaluateCurriculumLeakage,
  evaluateRetrievalHitRate,
  evaluateSourceAuthorityRubric,
  evaluateStaleFactErrorRate,
  scoreGroundedAnswerCoverage,
} from './kb-eval.js';
import * as dataBarrel from './index.js';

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

test('KF-01: executeSqlBatchTx rolls back and rethrows when COMMIT fails', () => {
  const ops: string[] = [];
  const fakeSql = {
    exec(stmt: string) {
      ops.push(stmt);
      if (stmt === 'COMMIT') throw new Error('disk_full_on_commit');
    },
  };
  assert.throws(
    () => executeSqlBatchTx(fakeSql, () => 'committed_ok'),
    /disk_full_on_commit/
  );
  assert.ok(ops.includes('COMMIT'));
  assert.ok(ops.includes('ROLLBACK'));
});

test('HR-01: formatHash61Hex folds modulo MOD61 and powBase61 handles >= 2^31 exponents', () => {
  assert.equal(formatHash61Hex(MOD61), '0000000000000000');
  assert.equal(formatHash61Hex(MOD61 + 2n), '0000000000000002');
  assert.equal(formatHash61Hex(-1n), (MOD61 - 1n).toString(16).padStart(16, '0'));
  assert.notEqual(powBase61(2 ** 31), 1n);
});

test('FV-01: FeAVL in-memory and SQL stores agree on UTF-8 byte lengths and warn on mirror sync error', () => {
  const unicode = '₹100 करोड़';
  const expectedBytes = new TextEncoder().encode(unicode).byteLength;

  const mem = createFeavlDocHistoryStore();
  const memCommit = mem.commitVersion('notes/budget.md', unicode);
  const memVers = mem.listVersions('notes/budget.md');
  assert.equal(memCommit.contentBytes, expectedBytes);
  assert.equal(memVers[0].byteLength, expectedBytes);
  assert.equal(memVers[0].contentBytes, expectedBytes);

  const hrMem = createHashropeFeavlMem();
  const hrMemCommit = hrMem.commitVersion('notes/budget.md', unicode);
  assert.equal(hrMemCommit.contentBytes, expectedBytes);
  assert.equal(hrMem.listVersions('notes/budget.md')[0].byteLength, expectedBytes);

  const db = new DatabaseSync(':memory:');
  const sql = makeSqliteAdapter(db);
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };
  try {
    const sqlStore = createSqlFeavlDocRevisionStore({ sql });
    const sqlCommit = sqlStore.commitDoc({ keyPath: 'notes/budget.md', content: unicode, updateWorkspaceDocs: true });
    assert.equal(sqlCommit.contentBytes, expectedBytes);
    assert.equal(sqlStore.listVersions('notes/budget.md')[0].byteLength, expectedBytes);
    assert.equal(warnings.length >= 1, true);

    const hrSqlStore = createHashropeFeavlSql({ sql });
    const hrSqlCommit = hrSqlStore.commitDoc({ keyPath: 'notes/budget2.md', content: unicode, updateWorkspaceDocs: true });
    assert.equal(hrSqlCommit.contentBytes, expectedBytes);
  } finally {
    console.warn = origWarn;
    db.close();
  }
});

test('KE-01: makeEntityKey and normalizeKgEpisode derive deterministic keys for Indic and symbol-only inputs', () => {
  const k1 = makeEntityKey('concept', 'मुद्रास्फीति दर');
  const k2 = makeEntityKey('concept', 'ब्याज दर');
  assert.notEqual(k1, 'concept:unknown');
  assert.notEqual(k2, 'concept:unknown');
  assert.notEqual(k1, k2);
  assert.equal(makeEntityKey('concept', ''), 'concept:unknown');

  const ep1 = normalizeKgEpisode({ id: '!!!', summary: 'First symbol-only episode summary text' }, 1_700_000_000_000);
  const ep2 = normalizeKgEpisode({ id: '???', summary: 'Second symbol-only episode summary text' }, 1_700_000_000_000);
  assert.ok(ep1 && ep1.id.length > 0);
  assert.ok(ep2 && ep2.id.length > 0);
  assert.notEqual(ep1.id, ep2.id);
});

test('KS-01: ensureSchema does not latch schemaReady=true on failed migration and records snapshot-seq errors', () => {
  const db = new DatabaseSync(':memory:');
  const base = makeSqliteAdapter(db);
  let failMigration = true;
  let failSeq = false;
  const wrapped: KgSqlAdapter = {
    exec: (s) => base.exec(s),
    all: (s, ...p) => base.all(s, ...p),
    get: (s, ...p) => {
      if (failSeq && s.includes('kg_tx_meta')) throw new Error('tx_meta_read_fail');
      return base.get(s, ...p);
    },
    run: (s, ...p) => {
      if (failMigration && s.startsWith('UPDATE kg_entities SET valid_from_ms')) {
        throw new Error('migration_boom');
      }
      if (failSeq && s.includes('kg_tx_meta')) throw new Error('tx_meta_write_fail');
      return base.run(s, ...p);
    },
  };
  const infra = createKgStoreInfra(wrapped);
  infra.ensureSchema();
  assert.equal(infra.isSchemaReady(), false);
  assert.equal(infra.getSchemaHealth().migrationSucceeded, false);
  assert.match(String(infra.getSchemaHealth().lastMigrationError || ''), /migration_boom/);

  failMigration = false;
  infra.ensureSchema();
  assert.equal(infra.isSchemaReady(), true);
  assert.equal(infra.getSchemaHealth().migrationSucceeded, true);
  assert.equal(infra.getSchemaHealth().lastMigrationError, null);

  failSeq = true;
  assert.equal(infra.getSnapshotSeq(), 0);
  assert.match(String(infra.getSchemaHealth().lastSnapshotSeqError || ''), /tx_meta_read_fail/);
  assert.equal(infra.bumpSnapshotSeq(1234), 0);
  assert.match(String(infra.getSchemaHealth().lastSnapshotSeqError || ''), /tx_meta_write_fail/);
  db.close();
});

test('RE-01: runRememAgenticRetriever records agenticStepFn failures instead of swallowing silently', async () => {
  const now = 1_760_000_000_000;
  const day = 86_400_000;
  const episodes = [
    { id: 'ep-1', title: 'Rate Shock', summary: 'RBI hiked repo rate sharply affecting banks', entityKeys: ['concept:rbi'], occurredAtMs: now - 3 * day, taintStatus: 'approved' },
    { id: 'ep-2', title: 'Yield Move', summary: 'Bond yields climbed after RBI repo rate move', entityKeys: ['concept:rbi', 'concept:yields'], occurredAtMs: now - 2 * day, taintStatus: 'approved' },
    { id: 'ep-3', title: 'NIM Shift', summary: 'Bank NIM adjusted after bond yields move', entityKeys: ['concept:yields'], occurredAtMs: now - day, taintStatus: 'approved' },
  ];
  const res = await runRememAgenticRetriever({
    query: 'repo rate shock',
    episodes,
    entities: [
      { key: 'concept:rbi', label: 'RBI' },
      { key: 'concept:yields', label: 'Bond Yields' },
    ],
    facts: [],
    causalLinks: [
      { linkId: 'l1', fromEpisodeId: 'ep-1', toEpisodeId: 'ep-2', relation: 'CAUSES', weight: 1, deltaMs: day, deltaDays: 1, sharedEntities: ['concept:rbi'], rationale: 'direct' },
      { linkId: 'l2', fromEpisodeId: 'ep-2', toEpisodeId: 'ep-3', relation: 'EVOLVES_INTO', weight: 1, deltaMs: day, deltaDays: 1, sharedEntities: ['concept:yields'], rationale: 'follow-on' },
    ],
    maxHops: 4,
    limitEpisodes: 5,
    nowMs: now,
    agenticStepFn: async () => {
      throw new Error('gemini_step_timeout');
    },
  });
  assert.ok(res.agenticErrorCount >= 1);
  assert.match(String(res.lastAgenticError || ''), /gemini_step_timeout/);
  assert.ok(res.reasoningTrace.some((t: any) => t.action === 'agentic_error_fallback'));
});

test('KG-01 & KG-02: listGraphSnapshot filters before LIMIT 200 with truncation flags and retireGraphFact preserves validToMs=0', () => {
  const db = new DatabaseSync(':memory:');
  const sql = makeSqliteAdapter(db);
  const kg = createKnowledgeGraphStore({ sql });
  const entities = [];
  for (let i = 0; i < 220; i += 1) {
    entities.push({
      key: `concept:bulk_${i}`,
      type: 'concept',
      label: `Bulk Concept ${i}`,
      summary: 'High salience filler entity',
      salience: 0.9 - i * 0.001,
    });
  }
  entities.push({
    key: 'concept:rare_anchor',
    type: 'concept',
    label: 'RareAnchorToken',
    summary: 'Low salience exact match target',
    salience: 0.1,
  });
  kg.upsertGraphUpdates({ entities, edges: [], episodes: [] });

  const unfiltered = kg.listGraphSnapshot({ limit: 50 });
  assert.equal(unfiltered.truncated.entities, true);
  assert.equal(unfiltered.stats.truncated, true);

  const filtered = kg.listGraphSnapshot({ query: 'RareAnchorToken', limit: 50 });
  assert.equal(filtered.entities.length, 1);
  assert.equal(filtered.entities[0].label, 'RareAnchorToken');
  assert.equal(filtered.truncated.entities, false);

  const retired = kg.retireGraphFact({ entityKey: 'concept:rare_anchor', validToMs: 0 });
  assert.equal(retired.ok, true);
  assert.equal(retired.validToMs, 0);
  const row = sql.get('SELECT valid_to_ms FROM kg_entities WHERE entity_key = ?', 'concept:rare_anchor');
  assert.equal(Number(row?.valid_to_ms), 0);
  db.close();
});

test('KT-01 & KT-02: predicatePushdown preserves canonical subjects and buildSymbolicProbeMatcher rejects alternation ReDoS', async () => {
  const redos = buildSymbolicProbeMatcher('/^(a|a)+$/');
  assert.equal(redos.mode, 'literal');
  assert.ok(redos.regexFallbackReason.length > 0);

  const safeAlt = buildSymbolicProbeMatcher('/\\b(rbi|sebi)\\b/i');
  assert.equal(safeAlt.mode, 'regex');
  assert.equal(safeAlt.scoreText('RBI circular').matched, true);

  const out = await executeKbToolCore(
    'search_kb_hybrid',
    { query: 'percentage', subject: 'quant,english' },
    { citedSources: [], filterEnabled: false },
    {
      pipelineAdapters: {
        isAborted: () => false,
        loadBootstrap: async () => ({ catalog: { topics: [], general_shards: [], topic_graph: {} }, fdeRouter: { entries: [] }, sessions: [] }),
        loadShards: async () => {},
        getShard: () => null,
        getVecShard: () => null,
        embedQuery: async () => null,
        filterCandidates: async () => null,
      },
    }
  );
  assert.deepEqual(out.toolResult.predicatePushdown.subjects, ['quant', 'english']);
});

test('EV-01: explicit k=0 and minOverlapRatio=0 are honored rather than treated as falsy', () => {
  const hit = evaluateRetrievalHitRate(['a'], ['a'], 0);
  assert.equal(hit.matchedCount, 0);
  assert.equal(hit.recallAtK, 0);

  const auth = evaluateSourceAuthorityRubric([{ url: 'https://rbi.org.in/note', authorityTier: 'primary_authority' }], 0);
  assert.equal(auth.authorityScore, 0);

  const leak = evaluateCurriculumLeakage([{ id: '1', exam: 'upsc', title: 'Polity' }], { targetExam: 'sbi-po' }, 0);
  assert.equal(leak.curriculumLeakageRate, 0);
  assert.deepEqual(leak.leakedHitIds, []);

  const stale = evaluateStaleFactErrorRate([{ id: '1', isSuperseded: true, text: 'old' }], {}, 0);
  assert.equal(stale.staleFactErrorRate, 0);
  assert.deepEqual(stale.staleHitIds, []);

  const cov = scoreGroundedAnswerCoverage({
    answerText: 'completely unrelated tokens',
    sourceSnippets: ['monetary policy circular'],
    minOverlapRatio: 0,
  });
  assert.equal(cov.overlapRatio, 0);
  assert.equal(cov.grounded, true);
});

test('DB-01: data/index.ts exports kg-store-schema, remaining kg-extractors helpers, and standalone feavl stores', () => {
  assert.equal(typeof dataBarrel.createKgStoreInfra, 'function');
  assert.equal(typeof dataBarrel.cleanText, 'function');
  assert.equal(typeof dataBarrel.normalizeUnit256, 'function');
  assert.equal(typeof dataBarrel.createStandaloneFeavlDocHistoryStore, 'function');
  assert.equal(typeof dataBarrel.createStandaloneSqlFeavlDocRevisionStore, 'function');
});
