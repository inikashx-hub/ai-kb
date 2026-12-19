import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRunStore } from '../server-runs.mjs';
import { computeExternalStateEpoch } from '../web/lib/agent-runtime-core.mjs';
import { createKnowledgeGraphStore } from '../web/lib/knowledge-graph-core.mjs';
import { DatabaseSync } from 'node:sqlite';

test('ACRFence durable side-effect ledger prevents duplicate writes and tracks external_read_epoch', async () => {
  const store = createAgentRunStore({ dbPath: ':memory:' });
  try {
    const run = store.createRun({
      runId: 'run-acrfence-1',
      jobId: 'job-acrfence-1',
      workspaceId: 'default',
      status: 'running',
    });
    assert.equal(run.runId, 'run-acrfence-1');

    const epoch1 = computeExternalStateEpoch({ wsRevision: 5, kgSnapshotSeq: 2, taintDigest: 'clean' });
    assert.equal(store.updateRunExternalEpoch('run-acrfence-1', epoch1), true);
    const loaded = store.getRun('run-acrfence-1');
    assert.equal(loaded.externalReadEpoch, epoch1);

    const rec = await store.recordCommittedSideEffectAsync({
      runId: 'run-acrfence-1',
      stepSeq: 1000,
      argDigestSha256: 'abc123digest',
      workspaceId: 'default',
      toolName: 'ws_gmail_send_draft',
      callId: 'tc_1',
      externalEpoch: epoch1,
      result: { ok: true, messageId: 'gmail-msg-1' },
    });
    assert.equal(rec.status, 'committed');

    // Same (runId, stepSeq, argDigestSha256) hits ledger and replays result
    const hit = await store.getCommittedSideEffectAsync('run-acrfence-1', 1000, 'abc123digest');
    assert.ok(hit);
    assert.equal(hit.toolName, 'ws_gmail_send_draft');
    assert.equal(hit.result.messageId, 'gmail-msg-1');

    // Different stepSeq or digest misses cleanly
    const missStep = await store.getCommittedSideEffectAsync('run-acrfence-1', 1001, 'abc123digest');
    assert.equal(missStep, null);
    const missDigest = await store.getCommittedSideEffectAsync('run-acrfence-1', 1000, 'different');
    assert.equal(missDigest, null);

    assert.equal(store.listRunSideEffects('run-acrfence-1').length, 1);
  } finally {
    store.close();
  }
});

test('KnowledgeGraphStore wires Nemori predict-calibrate filtering and LightMem + ProactMem runSleepMaintenance', () => {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec: (s) => db.exec(s),
    get: (s, ...p) => db.prepare(s).get(...p),
    all: (s, ...p) => db.prepare(s).all(...p),
    run: (s, ...p) => db.prepare(s).run(...p),
  };
  let seq = 0;
  const kg = createKnowledgeGraphStore({ sql, makeUid: (p = 'id') => `${p}-${++seq}` });
  kg.ensureSchema();

  const now = Date.now();
  const first = kg.upsertGraphUpdates({
    nowMs: now - 40 * 86_400_000,
    authorRole: 'worker',
    selfAuthored: true,
    episodes: [
      {
        title: 'RBI Policy Review',
        summary: 'RBI kept repo rate steady at 6.50 percent for commercial banks',
        sourceKind: 'chat',
        entityKeys: ['topic:rbi'],
        salience: 0.15,
        occurredAtMs: now - 40 * 86_400_000,
      },
    ],
  });
  assert.equal(first.episodeUpserts, 1);

  // Near-duplicate paraphrasal episode gets skipped by Nemori predict-calibrate
  const dup = kg.upsertGraphUpdates({
    nowMs: now - 86_400_000,
    authorRole: 'worker',
    selfAuthored: true,
    episodes: [
      {
        title: 'RBI Policy Review Update',
        summary: 'RBI kept repo rate steady at 6.50 percent for commercial banks today',
        sourceKind: 'chat',
        entityKeys: ['topic:rbi'],
        salience: 0.5,
        occurredAtMs: now - 86_400_000,
      },
    ],
  });
  assert.equal(dup.episodeUpserts, 0);
  assert.equal(dup.predictCalibrateSkippedCount, 1);

  // Novel high-salience episode persists
  const novel = kg.upsertGraphUpdates({
    nowMs: now - 86_400_000,
    authorRole: 'worker',
    selfAuthored: true,
    episodes: [
      {
        title: 'Docker VM Benchmark',
        summary: 'Speculative prefetch cut tool turnaround latency by 42 percent',
        sourceKind: 'tracker',
        entityKeys: ['topic:latency'],
        salience: 0.9,
        metricValue: 42,
        outcomeTag: 'improved',
        occurredAtMs: now - 86_400_000,
      },
    ],
  });
  assert.equal(novel.episodeUpserts, 1);

  const sleep = kg.runSleepMaintenance({ nowMs: now, minUtility: 0.3 });
  assert.equal(sleep.ok, true);
  assert.equal(sleep.forgottenCount, 1);
  assert.ok(sleep.consolidatedMemory.includes('Speculative prefetch cut tool turnaround latency'));
});
