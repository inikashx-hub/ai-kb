import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  createFlintKvStore,
  executeSqlBatchTx,
  executeSqlReadSnapshot,
} from '../web/lib/kdb-flintkv-core.mjs';
import { wrapDoSqlite, wrapNodeSqlite } from '../web/lib/edge-storage-core.mjs';
import { createKnowledgeGraphStore } from '../web/lib/knowledge-graph-core.mjs';
import { atomicWriteFileSync, createCodingSessionManager } from '../server-coding.mjs';
import { POSTGRES_TENANT_DDL, convertQuestionPlaceholdersToDollar } from '../server-postgres.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { createBackgroundJobStore } from '../server-jobs.mjs';

function makeSqliteMockPgPool(sqliteBackingDb = new DatabaseSync(':memory:')) {
  function normalizePgSqlAndParams(rawSql, rawParams = []) {
    let sql = String(rawSql || '')
      .replace(/::jsonb\b/gi, '')
      .replace(/::text\[\]/gi, '')
      .replace(/TIMESTAMPTZ/gi, 'TEXT')
      .replace(/JSONB/gi, 'TEXT')
      .replace(/BOOLEAN/gi, 'INTEGER')
      .replace(/\bNOW\(\)/gi, 'CURRENT_TIMESTAMP')
      .replace(/\bADD COLUMN IF NOT EXISTS\b/gi, 'ADD COLUMN');

    const params = Array.isArray(rawParams)
      ? rawParams.map(v => {
          if (typeof v === 'boolean') return v ? 1 : 0;
          if (Array.isArray(v)) return JSON.stringify(v);
          return v === undefined ? null : v;
        })
      : [];

    let out = '';
    let inSingle = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'" && sql[i - 1] !== '\\') {
        inSingle = !inSingle;
        out += ch;
        continue;
      }
      if (!inSingle && ch === '$' && /\d/.test(sql[i + 1] || '')) {
        let num = '';
        let j = i + 1;
        while (j < sql.length && /\d/.test(sql[j])) {
          num += sql[j];
          j++;
        }
        out += `?${num}`;
        i = j - 1;
        continue;
      }
      out += ch;
    }
    return { sql: out, params };
  }

  let failNextWrites = 0;

  async function query(sql, params = []) {
    const trimmed = String(sql || '').trim();
    if (!trimmed || /^(BEGIN|COMMIT|ROLLBACK)$/i.test(trimmed)) {
      return { rows: [], rowCount: 0 };
    }
    const { sql: normSql, params: normParams } = normalizePgSqlAndParams(trimmed, params);
    const statements = normSql
      .split(/;\s*(?=\n|$)/)
      .map(s => s.trim())
      .filter(Boolean);
    if (statements.length > 1 && normParams.length === 0) {
      for (const s of statements) {
        if (/^\s*ALTER TABLE\b/i.test(s)) {
          try { sqliteBackingDb.exec(s); } catch (err) {
            if (!/duplicate column name/i.test(String(err?.message || ''))) throw err;
          }
        } else {
          sqliteBackingDb.exec(s);
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*ALTER TABLE\b/i.test(normSql)) {
      try { sqliteBackingDb.exec(normSql); } catch (err) {
        if (!/duplicate column name/i.test(String(err?.message || ''))) throw err;
      }
      return { rows: [], rowCount: 0 };
    }
    const isRead = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(normSql) || /\bRETURNING\b/i.test(normSql);
    if (!isRead && failNextWrites > 0) {
      failNextWrites -= 1;
      throw new Error('Simulated PostgreSQL transient outage');
    }
    const stmt = sqliteBackingDb.prepare(normSql);
    if (isRead) {
      const rows = stmt.all(...normParams);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...normParams);
    return { rows: [], rowCount: Number(info?.changes || 0) };
  }

  return {
    db: sqliteBackingDb,
    setFailNextWrites(n) {
      failNextWrites = Number(n) || 0;
    },
    query,
    connect: async () => ({ query, release: () => {} }),
    end: async () => { try { sqliteBackingDb.close(); } catch {} },
  };
}

test('kdb-flintkv-core: atomic multi-key batches, savepoint nesting, and snapshot-consistent iterators', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const sql = wrapNodeSqlite(db);
    const kv = createFlintKvStore({ sql, namespace: 'test_ns', maxVersionsPerKey: 10 });

    const b1 = kv.applyBatch([
      { type: 'put', key: 'doc:a', value: { title: 'Alpha', n: 1 } },
      { type: 'put', key: 'doc:b', value: { title: 'Beta', n: 2 } },
      { type: 'put', key: 'doc:c', value: { title: 'Gamma', n: 3 } },
    ]);
    assert.equal(b1.commitSeq, 1);
    assert.equal(b1.applied, 3);
    assert.equal(kv.get('doc:b')?.value?.title, 'Beta');

    // Mid-batch CAS failure must roll back the entire batch atomically
    assert.throws(() => {
      kv.applyBatch([
        { type: 'put', key: 'doc:a', value: { title: 'Alpha-mutated', n: 99 } },
        { type: 'delete', key: 'doc:c' },
        { type: 'put', key: 'doc:b', value: { title: 'FailCAS' }, expectedSeq: 999 },
      ]);
    }, /CAS mismatch/);

    assert.equal(kv.getCommitSeq(), 1);
    assert.equal(kv.get('doc:a')?.value?.title, 'Alpha');
    assert.equal(kv.get('doc:b')?.value?.title, 'Beta');
    assert.equal(kv.get('doc:c')?.value?.title, 'Gamma');

    // Open a snapshot-consistent iterator before concurrent writes
    const iter = kv.iterateSnapshot({ prefix: 'doc:' });
    assert.equal(iter.snapshotSeq, 1);
    const first = iter.next();
    assert.equal(first.done, false);
    assert.equal(first.value.key, 'doc:a');

    // Mutate keys while iterator is mid-traversal
    const b2 = kv.applyBatch([
      { type: 'put', key: 'doc:b', value: { title: 'Beta-v2', n: 20 } },
      { type: 'delete', key: 'doc:c' },
      { type: 'put', key: 'doc:d', value: { title: 'Delta', n: 4 } },
    ]);
    assert.equal(b2.commitSeq, 2);

    // Remaining items from `iter` MUST reflect commitSeq 1 (not post-mutation seq 2)
    const rest = iter.toArray();
    assert.deepEqual(
      rest.map(e => [e.key, e.value.title]),
      [
        ['doc:b', 'Beta'],
        ['doc:c', 'Gamma'],
      ]
    );

    // Fresh snapshot at HEAD sees commitSeq 2; historical atSeq: 1 still sees seq 1
    assert.deepEqual(
      kv.scanSnapshot({ prefix: 'doc:' }).map(e => [e.key, e.value.title]),
      [
        ['doc:a', 'Alpha'],
        ['doc:b', 'Beta-v2'],
        ['doc:d', 'Delta'],
      ]
    );
    assert.deepEqual(
      kv.scanSnapshot({ prefix: 'doc:', atSeq: 1 }).map(e => [e.key, e.value.title]),
      [
        ['doc:a', 'Alpha'],
        ['doc:b', 'Beta'],
        ['doc:c', 'Gamma'],
      ]
    );

    // Re-entrant savepoint inside outer executeSqlBatchTx + executeSqlReadSnapshot upgrade
    executeSqlReadSnapshot(sql, () => {
      executeSqlBatchTx(sql, () => {
        kv.put('doc:outer', 'kept');
        assert.throws(() => {
          executeSqlBatchTx(sql, () => {
            kv.put('doc:inner', 'rolled_back');
            throw new Error('inner abort');
          });
        }, /inner abort/);
      });
    });
    assert.equal(kv.get('doc:outer')?.value, 'kept');
    assert.equal(kv.get('doc:inner'), null);
  } finally {
    db.close();
  }
});

test('server-coding atomicWriteFileSync preserves existing coding-sessions JSON on mid-write/rename crashes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-atomic-write-'));
  try {
    const targetFile = path.join(tmpRoot, 'coding-sessions', 'ws_crash.json');
    const validPayload = JSON.stringify([{ sessionId: 'cs-1', workspaceId: 'ws_crash', branch: 'agent/ok' }], null, 2);
    atomicWriteFileSync(targetFile, validPayload);
    assert.equal(fs.readFileSync(targetFile, 'utf8'), validPayload);

    // Fault 1: simulate crash midway through writeSync
    const crashWriteFs = {
      ...fs,
      writeSync(fd, buf, offset, _len) {
        fs.writeSync(fd, buf, offset, Math.min(4, buf.length));
        throw new Error('ENOSPC / power-loss during staging write');
      },
    };
    assert.throws(() => {
      atomicWriteFileSync(targetFile, '[{"corrupted":true}]', { fsImpl: crashWriteFs });
    }, /power-loss/);
    assert.equal(fs.readFileSync(targetFile, 'utf8'), validPayload);

    // Fault 2: simulate crash right before renameSync completes
    const crashRenameFs = {
      ...fs,
      renameSync() {
        throw new Error('Simulated crash before renameSync');
      },
    };
    assert.throws(() => {
      atomicWriteFileSync(targetFile, '[{"truncated":', { fsImpl: crashRenameFs });
    }, /before renameSync/);

    // Original file untouched and no lingering .tmp artifacts
    assert.equal(fs.readFileSync(targetFile, 'utf8'), validPayload);
    const leftovers = fs.readdirSync(path.dirname(targetFile)).filter(n => n.includes('.tmp.'));
    assert.deepEqual(leftovers, []);

    // Verify CodingSessionManager uses crash-safe persistence
    const dataDir = path.join(tmpRoot, 'mgr-data');
    const baseDir = path.join(tmpRoot, 'mgr-ws');
    let failRename = false;
    const managerFs = {
      ...fs,
      renameSync(from, to) {
        if (failRename && String(to).endsWith('ws_mgr.json')) {
          throw new Error('Crash during persistWorkspaceSessions');
        }
        return fs.renameSync(from, to);
      },
    };
    const mgr1 = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir, fsImpl: managerFs });
    const s1 = await mgr1.startSession({ workspaceId: 'ws_mgr', title: 'Safe session 1' });
    assert.equal(s1.ok, true);

    failRename = true;
    const s2 = await mgr1.startSession({ workspaceId: 'ws_mgr', title: 'Crashed metadata write' });
    assert.equal(s2.ok, true);

    // A cold restart reads uncorrupted prior metadata containing Safe session 1
    const mgr2 = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });
    const recovered = mgr2.listSessions('ws_mgr');
    assert.equal(recovered.some(s => s.sessionId === s1.session.sessionId), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('server-runs durable pg_sync_outbox recovers SQLite commits after Postgres outage and replays idempotently', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-runs-outbox-'));
  const pgPool = makeSqliteMockPgPool();
  await pgPool.query(POSTGRES_TENANT_DDL);

  const dbPath = path.join(tmpRoot, 'runs.sqlite');
  try {
    // Force Postgres to fail all writes while store1 accepts run mutations
    pgPool.setFailNextWrites(50);

    const store1 = createAgentRunStore({ dbPath, pgPool });
    const run = store1.createRun({
      runId: 'run-outbox-1',
      jobId: 'job-outbox-1',
      threadId: 'thr-outbox-1',
      workspaceId: 'ws_pg',
      status: 'running',
      maxSteps: 10,
    });
    assert.equal(run.runId, 'run-outbox-1');

    store1.appendStep('run-outbox-1', {
      round: 1,
      kind: 'tool',
      toolName: 'search_kb_hybrid',
      status: 'done',
      summary: 'Step 1 persisted despite PG outage',
      durationMs: 42,
    });
    store1.updateRunState('run-outbox-1', 'completed', {
      currentRound: 1,
      text: 'Durable output survived PG outage',
    });
    store1.saveArtifact({
      artifactId: 'art-outbox-1',
      runId: 'run-outbox-1',
      workspaceId: 'ws_pg',
      toolName: 'search_kb_hybrid',
      round: 1,
      content: 'Artifact body committed in same tx outbox',
    });
    store1.setRuntimeKv('cooldowns_test', { idx: 3 });

    // Wait a beat for async drain attempt to fail and record attempt counts
    await store1.flushPendingWrites();
    const outboxBeforeCrash = store1.getOutboxStats();
    assert.ok(outboxBeforeCrash.pendingCount >= 6);
    assert.ok(outboxBeforeCrash.totalAttempts >= 1);

    // PG must still have 0 runs before recovery
    const pgRunsBefore = await pgPool.query('SELECT * FROM agent_runs WHERE run_id = $1', ['run-outbox-1']);
    assert.equal(pgRunsBefore.rows.length, 0);
    store1.close();

    // PG recovers and a new replica / restarted process boots over the same SQLite DB
    pgPool.setFailNextWrites(0);
    const store2 = createAgentRunStore({ dbPath, pgPool });
    await store2.init();

    assert.equal(store2.getOutboxStats().pendingCount, 0);
    const pgRun = await store2.getRunAsync('run-outbox-1');
    assert.equal(pgRun?.status, 'completed');
    assert.equal(pgRun?.text, 'Durable output survived PG outage');
    assert.equal(pgRun?.steps.length, 1);
    assert.equal(pgRun?.steps[0].summary, 'Step 1 persisted despite PG outage');
    assert.equal(pgRun?.artifactCount, 1);

    const art = await store2.getArtifactAsync('art-outbox-1', { runId: 'run-outbox-1' });
    assert.equal(art.ok, true);
    assert.equal(art.content, 'Artifact body committed in same tx outbox');
    assert.deepEqual(await store2.getRuntimeKvAsync('cooldowns_test'), { idx: 3 });

    // Test idempotent replay: re-insert duplicate step/event outbox rows (simulating crash after PG commit before outbox DELETE)
    const inspectDb = new DatabaseSync(dbPath);
    inspectDb.prepare(
      `INSERT INTO pg_sync_outbox (op_type, entity_key, payload_json, attempts, last_error, created_at_ms)
       VALUES (?, ?, ?, 0, '', ?)`
    ).run(
      'run_step_insert',
      'run-outbox-1',
      JSON.stringify({
        sql: `INSERT INTO agent_run_steps (run_id, workspace_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(run_id, seq) DO NOTHING`,
        params: ['run-outbox-1', 'ws_pg', 1, 1, 'tool', 'search_kb_hybrid', 'done', 'Duplicate replay', 42, '', new Date().toISOString()],
      }),
      Date.now()
    );
    inspectDb.close();

    const replayRes = await store2.replayPgOutbox();
    assert.equal(replayRes.pendingCount, 0);
    const pgStepsAfter = await pgPool.query('SELECT * FROM agent_run_steps WHERE run_id = $1', ['run-outbox-1']);
    assert.equal(pgStepsAfter.rows.length, 1);
    store2.close();
  } finally {
    await pgPool.end();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('server-jobs durable pg_sync_outbox recovers completed jobs after Postgres failure', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-jobs-outbox-'));
  const pgPool = makeSqliteMockPgPool();
  await pgPool.query(POSTGRES_TENANT_DDL);
  const dbPath = path.join(tmpRoot, 'jobs.sqlite');

  try {
    pgPool.setFailNextWrites(20);
    const jobs1 = createBackgroundJobStore({ dbPath, pgPool });
    const created = jobs1.createJob({ jobId: 'job-c2-test', workspaceId: 'ws_jobs', kind: 'chat' });
    jobs1.upsertToolEvent(created.jobId, { id: 'tc1', toolName: 'search_kb_hybrid', status: 'done', summary: 'Found 3 notes' });
    jobs1.appendChunk(created.jobId, 'Final answer survived outage.');
    jobs1.finishJob(created.jobId, { model: 'gemini-4-hydrogen' });

    await jobs1.flushPendingWrites();
    assert.equal(jobs1.getOutboxStats().pendingCount, 1); // Coalesced per jobId
    jobs1.close();

    // PG recovers before store reboot
    pgPool.setFailNextWrites(0);
    const jobs2 = createBackgroundJobStore({ dbPath, pgPool });
    await jobs2.init();

    assert.equal(jobs2.getOutboxStats().pendingCount, 0);
    const fetched = await jobs2.getJobAsync('job-c2-test');
    assert.equal(fetched?.status, 'done');
    assert.equal(fetched?.text, 'Final answer survived outage.');
    assert.equal(fetched?.toolCalls.length, 1);
    jobs2.close();
  } finally {
    await pgPool.end();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('knowledge-graph-core: atomic upsertGraphUpdates rollback & snapshot-consistent iterateGraphSnapshot', () => {
  const db = new DatabaseSync(':memory:');
  try {
    let failOnEpisodeInsert = false;
    const baseSql = wrapNodeSqlite(db);
    const faultSql = {
      ...baseSql,
      run(query, ...params) {
        if (failOnEpisodeInsert && /INSERT INTO kg_episodes/i.test(query)) {
          throw new Error('Injected disk error during kg_episodes write');
        }
        return baseSql.run(query, ...params);
      },
    };

    const kg = createKnowledgeGraphStore({ sql: faultSql });
    kg.ensureSchema();

    // Seed baseline state
    const okRes = kg.upsertGraphUpdates({
      entities: [{ type: 'topic', label: 'Profit & Loss', sourceKind: 'chat', salience: 0.8 }],
      episodes: [{ id: 'ep_base', sourceKind: 'chat', title: 'Base Ep', summary: 'Baseline episode ok', salience: 0.8 }],
      nowMs: 1_750_000_000_000,
    });
    assert.equal(okRes.entityUpserts, 1);
    assert.equal(okRes.episodeUpserts, 1);
    assert.equal(okRes.snapshotSeq, 1);

    // Warm up TiGER index so we also verify in-memory index rollback safety
    const tigerBefore = kg.ensureTigerIndex();
    assert.equal(tigerBefore.nodes.size, 1);

    // Inject failure on episode insert AFTER entities & edges have already run in the batch
    failOnEpisodeInsert = true;
    assert.throws(() => {
      kg.upsertGraphUpdates({
        entities: [
          { type: 'topic', label: 'Partial Entity Should Rollback', sourceKind: 'chat', salience: 0.9 },
          { type: 'mistake_pattern', label: 'Partial Pattern Should Rollback', sourceKind: 'tracker', salience: 0.85 },
        ],
        edges: [
          {
            fromKey: 'topic:partial_entity_should_rollback',
            toKey: 'mistake_pattern:partial_pattern_should_rollback',
            relation: 'exhibits_error',
          },
        ],
        episodes: [
          { id: 'ep_fail', sourceKind: 'chat', title: 'Failing Ep', summary: 'Should trigger rollback', salience: 0.9 },
        ],
        nowMs: 1_750_000_010_000,
      });
    }, /Injected disk error/);
    failOnEpisodeInsert = false;

    // Verify ZERO partial entities, edges, version rows, or snapshotSeq drift
    const snap = kg.listGraphSnapshot();
    assert.equal(snap.snapshotSeq, 1);
    assert.equal(snap.stats.entityCount, 1);
    assert.equal(snap.stats.edgeCount, 0);
    assert.equal(snap.stats.episodeCount, 1);
    assert.equal(snap.stats.entityVersionCount, 1);

    // Snapshot-consistent iterator stays isolated from concurrent graph writes
    const iter = kg.iterateGraphSnapshot({ kind: 'episodes' });
    assert.equal(iter.snapshotSeq, 1);
    assert.equal(iter.next().value.id, 'ep_base');

    const okRes2 = kg.upsertGraphUpdates({
      episodes: [{ id: 'ep_later', sourceKind: 'chat', title: 'Later Ep', summary: 'Added mid-iteration', salience: 0.9 }],
      nowMs: 1_750_000_020_000,
    });
    assert.equal(okRes2.snapshotSeq, 2);

    // Mid-flight iterator has no additional items (frozen at seq 1)
    assert.equal(iter.next().done, true);

    // New iterator at seq 2 sees both episodes
    const freshItems = Array.from(kg.iterateGraphSnapshot({ kind: 'episodes' }));
    assert.deepEqual(freshItems.map(x => x.id), ['ep_later', 'ep_base']);
  } finally {
    db.close();
  }
});

test('edge-storage-core wrapDoSqlite uses storageCtx.transactionSync when provided and rolls back mock DO SQL otherwise', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE t (k TEXT PRIMARY KEY, v TEXT)');
    const sqlStorage = {
      exec(query, ...params) {
        if (params.length === 0 && !/^\s*SELECT\b/i.test(query)) {
          db.exec(query);
          return { toArray: () => [] };
        }
        const stmt = db.prepare(query);
        if (/^\s*SELECT\b/i.test(query)) {
          return { toArray: () => stmt.all(...params) };
        }
        stmt.run(...params);
        return { toArray: () => [] };
      },
    };

    let txSyncCalls = 0;
    const doWithCtx = wrapDoSqlite(sqlStorage, {
      transactionSync(fn) {
        txSyncCalls += 1;
        return fn();
      },
    });
    doWithCtx.transaction(() => {
      doWithCtx.run("INSERT INTO t (k, v) VALUES ('a', '1')");
    });
    assert.equal(txSyncCalls, 1);
    assert.equal(doWithCtx.get("SELECT v FROM t WHERE k = 'a'")?.v, '1');

    // Without storageCtx, mock fallback rolls back atomically on error
    const doMock = wrapDoSqlite(sqlStorage);
    assert.throws(() => {
      executeSqlBatchTx(doMock, () => {
        doMock.run("INSERT INTO t (k, v) VALUES ('b', '2')");
        throw new Error('DO tx failure');
      });
    }, /DO tx failure/);
    assert.equal(doMock.get("SELECT v FROM t WHERE k = 'b'"), null);
  } finally {
    db.close();
  }
});
