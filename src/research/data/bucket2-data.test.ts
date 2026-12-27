import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  buildObservationFromQuotaToday,
  createSqlAeroSketchStore,
} from './aerosketch.js';
import {
  createSqlCavSkipListStore,
  diffCavMerkleSummaries,
  verifyCavMembershipProof,
} from './cav-skiplist.js';
import {
  PermArtTree,
  createPermArtShardRegistry,
} from './permart-contree.js';

function createMemorySql() {
  const db = new DatabaseSync(':memory:');
  return {
    exec: (sql: string) => db.exec(sql),
    all: (sql: string, ...params: unknown[]) => db.prepare(sql).all(...(params as [])) as Record<string, unknown>[],
    get: (sql: string, ...params: unknown[]) => db.prepare(sql).get(...(params as [])) as Record<string, unknown> | undefined,
    run: (sql: string, ...params: unknown[]) => db.prepare(sql).run(...(params as [])),
  };
}

test('aerosketch: buildObservationFromQuotaToday clamps values and supplies defaults', () => {
  const obs = buildObservationFromQuotaToday({
    usedToday: 150,
    dailyCap: 100,
    mistakeRate: -0.2,
    retrievalLatencyMs: -50,
    topic: 'quant',
  }, 1_760_000_000_000);
  assert.equal(obs.tsMs, 1_760_000_000_000);
  assert.equal(obs.quotaPressure, 1);
  assert.equal(obs.budgetUtil, 1);
  assert.equal(obs.mistakeRate, 0);
  assert.equal(obs.queryHardness, 0.4);
  assert.equal(obs.retrievalLatencyMs, 0);
  assert.equal(obs.topic, 'quant');
  assert.equal(obs.source, 'quota_today');
});

test('aerosketch: records, queries correlations/windows, persists, and caps compacted blocks', () => {
  const sql = createMemorySql();
  const store = createSqlAeroSketchStore({ sql });

  const baseTs = 1_760_000_000_000;
  store.record({ tsMs: baseTs, mistakeRate: 0.1, queryHardness: 0.2, retrievalLatencyMs: 100, quotaPressure: 0.1 });
  store.recordBatch([
    { tsMs: baseTs + 1000, mistakeRate: 0.3, queryHardness: 0.5, retrievalLatencyMs: 250, quotaPressure: 0.3 },
    { tsMs: baseTs + 2000, mistakeRate: 0.5, queryHardness: 0.8, retrievalLatencyMs: 400, quotaPressure: 0.5 },
  ]);

  const q = store.query({ streamKey: 'global', comparePrevMs: 1500, toMs: baseTs + 2000, fromMs: baseTs + 500 });
  assert.equal(q.summary.empty, false);
  assert.equal(q.summary.sampleCount, 2);
  assert.equal(q.summary.means.queryHardness, 0.65);
  assert.equal(q.summary.pairs.queryHardness__retrievalLatencyMs.correlation, 1);
  assert.equal(q.previousSummary?.sampleCount, 1);

  // Reset cache and confirm persistence
  store.resetMemoryCache();
  assert.equal(store.listStreams().length, 1);
  assert.equal(store.query({ streamKey: 'global' }).summary.sampleCount, 3);

  // Compaction (> 512 tail items) and block cap (<= 64 blocks) on mergeSnapshot
  const bigBatch = Array.from({ length: 520 }, (_, i) => ({
    tsMs: baseTs + 10_000 + i,
    mistakeRate: 0.2,
    queryHardness: 0.4,
    retrievalLatencyMs: 150,
  }));
  store.recordBatch(bigBatch, { streamKey: 'compact' });
  const compacted = store.query({ streamKey: 'compact' });
  assert.equal(compacted.stats.blockCount, 1);
  assert.equal(compacted.stats.tailSize, 392);
  assert.equal(compacted.stats.totalSamples, 520);

  const manyBlocks = Array.from({ length: 80 }, (_, i) => ({
    count: 10,
    minTsMs: baseTs + i * 100,
    maxTsMs: baseTs + i * 100 + 50,
    meanVec: [0.1, 0.2, 100, 0.3, 0.4, 0.5],
  }));
  const merged = store.mergeSnapshot({ blocks: manyBlocks, tailBuffer: [] }, { streamKey: 'compact' });
  assert.equal(merged.stats.blockCount, 64);
});

test('cav-skiplist: syncs namespaces, verifies proofs, replicates deltas, and detects tampering', () => {
  const storeA = createSqlCavSkipListStore({ sql: createMemorySql() });
  const storeB = createSqlCavSkipListStore({ sql: createMemorySql() });

  const liveInputs = {
    threads: [{ id: 'th-1', title: 'DI Drill', role: 'worker', status: 'idle', nodes: [{ id: 'u1' }] }],
    kgEpisodes: [{ episodeId: 'ep-1', taintStatus: 'quarantined', taintedReason: 'injection', sourceKind: 'web', occurredAtMs: 1000 }],
    workspaceId: 'default',
    workspaceTaint: { workspaceTainted: true, files: { 'a.md': true }, taintReasons: ['web'] },
    standingRules: [{ id: 'sr-1', label: 'Allow Python' }],
    standingAudit: [{ id: 'aud-1', ruleId: 'sr-1', decision: 'auto_approved' }],
    nowMs: 2000,
  };

  const first = storeA.syncFromLiveState(liveInputs);
  assert.equal(first.changed, 5);
  // Idempotent re-sync writes zero new versions
  assert.equal(storeA.syncFromLiveState(liveInputs).changed, 0);

  const stateA = storeA.getMerkleState();
  assert.equal(stateA.entryCount, 5);
  const proof = storeA.getProof('taint_status', 'episode:ep-1');
  assert.equal(proof.ok, true);
  assert.equal(verifyCavMembershipProof(proof, stateA.rootHash).valid, true);
  assert.equal(verifyCavMembershipProof({ ...proof, payload: { tampered: true } }, stateA.rootHash).valid, false);
  assert.equal(verifyCavMembershipProof(proof, '0'.repeat(64)).valid, false);

  // Delta replication with proof verification
  const delta = storeA.getDeltaSince(0, { includeProofs: true });
  assert.equal(delta.entries.length, 5);
  const applied = storeB.applyRemoteDelta(delta.entries, { verifyProofs: true, expectedRemoteRoot: stateA.rootHash });
  assert.equal(applied.ok, true);
  assert.equal(applied.rootHash, stateA.rootHash);
  assert.equal(storeB.diffAgainstRemote(stateA).inSync, true);
  assert.equal(diffCavMerkleSummaries(stateA, { rootHash: 'bad', namespaceRoots: {} }).inSync, false);

  // Tampered proof is rejected
  const badDelta = [{ ...delta.entries[0], proof: { ...delta.entries[0].proof, entryHash: 'f'.repeat(64) } }];
  const rejected = storeB.applyRemoteDelta(badDelta, { verifyProofs: true, expectedRemoteRoot: stateA.rootHash });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.rejected.length, 1);

  // Live integrity check detects modification and removal
  assert.equal(storeA.verifyIntegrityAgainstLive(liveInputs).valid, true);
  const tamperedInputs = {
    ...liveInputs,
    kgEpisodes: [{ ...liveInputs.kgEpisodes[0], taintStatus: 'approved' }],
  };
  const check = storeA.verifyIntegrityAgainstLive(tamperedInputs);
  assert.equal(check.valid, false);
  assert.equal(check.mismatches[0].reason, 'hash_mismatch');

  assert.equal(storeA.removeEntry('threads', 'th-1'), true);
  assert.equal(storeA.removeEntry('threads', 'th-1'), false);
  assert.equal(storeA.getMerkleState().entryCount, 4);
});

test('permart-contree: snapshots isolate readers, consolidation honors pins, and shard registry overlays deltas', () => {
  const tree = new PermArtTree<string>({ deltaCap: 2, maxHistoryEpochs: 4 });
  assert.equal(tree.applyBatch([{ op: 'set', key: 'a/1', value: 'v1' }]).epoch, 1);
  assert.equal(tree.applyBatch([{ op: 'upsert', key: 'a/2', value: 'v2' }, { op: 'set', key: 'b/1', value: 'vb' }]).epoch, 2);

  const snap1 = tree.beginSnapshot(1);
  const snap2 = tree.beginSnapshot(2);
  tree.applyBatch([{ op: 'delete', key: 'a/1' }, { op: 'set', key: 'a/3', value: 'v3' }]);

  assert.equal(snap1.get('a/1'), 'v1');
  assert.equal(snap1.has('a/2'), false);
  assert.deepEqual(tree.rangeScan({ snapshot: snap2, prefix: 'a/', limit: 10 }).map(e => e.key), ['a/1', 'a/2']);

  // Third batch exceeds deltaCap=2 and auto-consolidates only epoch 1 (respecting snap1 pin)
  assert.equal(tree.getStats().bufferedDeltas, 2);
  assert.equal(tree.consolidate({ pruneOldEpochs: true }).consolidated, 0);
  snap1.release();
  snap2.release();
  assert.equal(tree.consolidate({ pruneOldEpochs: true }).consolidated, 2);
  assert.equal(tree.getStats().bufferedDeltas, 0);

  // Shard registry delta overlay + live vector extraction
  const registry = createPermArtShardRegistry({ maxRecentDeltas: 8 });
  registry.applyShardDelta({
    idxPath: '/kb/shard-0.json',
    deletes: ['doc-del'],
    upserts: [{ doc_id: 'doc-new', url: 'https://kb/new', vec: [1, 2, 3] }],
    reason: 'unit-test',
  });
  const baseShard = {
    items: [
      { doc_id: 'doc-keep', url: 'https://kb/keep' },
      { doc_id: 'doc-del', url: 'https://kb/del' },
    ],
  };
  const mat = registry.materializeShardSnapshot('/kb/shard-0.json', baseShard);
  assert.ok(mat);
  assert.equal(mat._mvcc, true);
  assert.deepEqual(mat.items?.map(i => i.doc_id), ['doc-keep', 'doc-new']);
  assert.ok(mat._liveVecsByDocKey?.get('doc-new') instanceof Float32Array);
  assert.equal(registry.getRecentDeltas(5).length, 1);
  assert.equal(registry.getStats().recentDeltaCount, 1);
});
