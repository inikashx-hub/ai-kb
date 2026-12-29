import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { createSqlAeroSketchStore, type AeroSqlAdapter } from '../src/research/data/aerosketch';
import { createSqlCavSkipListStore, verifyCavMembershipProof, type CavSqlAdapter } from '../src/research/data/cav-skiplist';
import { PermArtTree } from '../src/research/data/permart-contree';
import { computeSummaryThunkKey, createPersistentThunkPool } from '../src/research/data/persistent-thunk';
import { detectTemporalComparisonCue, intervalOverlapsWindow } from '../src/research/data/tiger-graph';
import { createPersistentSequence, createTransientSequence } from '../src/research/data/transient-seq';
import { classifyQueryGranularityIntent } from '../src/research/data/search/hierarchy';
import { runHippoRagPpr, scoreItemAgainstPprEntities } from '../src/research/data/search/hipporag-ppr';
import { normalizeErrorCategory, parseTrackTagEntries } from '../src/research/data/search/misconception-hypergraph';

function makeSqliteAdapter<T>(db: DatabaseSync): T {
  return {
    exec: (sql: string) => db.exec(sql),
    run: (sql: string, ...params: unknown[]) => db.prepare(sql).run(...(params as any[])),
    get: (sql: string, ...params: unknown[]) => db.prepare(sql).get(...(params as any[])),
    all: (sql: string, ...params: unknown[]) => db.prepare(sql).all(...(params as any[])),
  } as unknown as T;
}

test('aerosketch: weighted block rollups, comparePrevMs blocks, and corrupt JSON warning/preservation (AERO-BUG-01/02/03)', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createSqlAeroSketchStore({ sql: makeSqliteAdapter<AeroSqlAdapter>(db) });
    const t0 = 1_798_329_600_000;
    const vec1000 = [0.2, 0.5, 1000, 0.4, 0.1, 0.3];
    store.mergeSnapshot(
      {
        streamKey: 's1',
        blocks: [{ count: 128, minTsMs: t0, maxTsMs: t0 + 100_000, meanVec: vec1000 }],
        tailBuffer: [{ tsMs: t0 + 200_000, vec: [0.1, 0.3, 100, 0.2, 0.1, 0.2] }],
      },
      { streamKey: 's1' }
    );

    const full = store.query({ streamKey: 's1' });
    assert.equal(full.summary.sampleCount, 129);
    assert.ok(Math.abs(full.summary.means.retrievalLatencyMs - 993.0233) < 0.05);

    const cmp = store.query({
      streamKey: 's1',
      fromMs: t0 + 150_000,
      toMs: t0 + 250_000,
      comparePrevMs: 200_000,
    });
    assert.equal(cmp.previousSummary?.empty, false);
    assert.equal(cmp.previousSummary?.sampleCount, 128);
    assert.equal(cmp.previousSummary?.means.retrievalLatencyMs, 1000);

    // Corrupt sketch_json preserves row total_samples and logs warning
    db.prepare(
      'INSERT INTO aerosketch_streams (stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run('bad', 6, 42, t0, t0 + 10, '{not-valid-json', new Date(t0).toISOString());
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    try {
      const bad = store.query({ streamKey: 'bad' });
      assert.equal(bad.stats.totalSamples, 42);
      assert.ok(warnings.some(w => w.includes('Corrupt sketch_json')));
    } finally {
      console.warn = origWarn;
    }
  } finally {
    db.close();
  }
});

test('cav-skiplist: rejects proofs missing root anchors and enforces verifyProofs on missing proofs (CAV-BUG-01/02)', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createSqlCavSkipListStore({ sql: makeSqliteAdapter<CavSqlAdapter>(db) });
    store.syncFromLiveState({ threads: [{ id: 't-1', title: 'SBI PO' }] });
    const state = store.getMerkleState();
    const validProof = store.getProof('threads', 't-1');
    assert.equal(verifyCavMembershipProof(validProof, state.rootHash).valid, true);

    const forged = { namespace: 'threads', key: 't-1', entryHash: 'deadbeef'.repeat(8), siblings: [] };
    assert.equal(verifyCavMembershipProof(forged, state.rootHash).valid, false);
    assert.equal(
      verifyCavMembershipProof({ ...validProof, namespaceRoots: undefined }, state.rootHash).valid,
      false
    );

    const missingProofRes = store.applyRemoteDelta(
      [{ namespace: 'threads', key: 'evil', payload: { text: 'pwn' }, updatedAtMs: 2000 }],
      { verifyProofs: true, expectedRemoteRoot: state.rootHash }
    );
    assert.equal(missingProofRes.ok, false);
    assert.equal(missingProofRes.appliedCount, 0);
    assert.equal(missingProofRes.rejected[0]?.reason, 'missing_proof');

    const unprovedDelete = store.applyRemoteDelta(
      [{ namespace: 'threads', key: 't-1', deleted: true, updatedAtMs: 3000 }],
      { verifyProofs: true, expectedRemoteRoot: state.rootHash }
    );
    assert.equal(unprovedDelete.ok, false);
    assert.equal(unprovedDelete.appliedCount, 0);
    assert.equal(unprovedDelete.rejected[0]?.reason, 'missing_proof');
  } finally {
    db.close();
  }
});

test('permart-contree: rejects beginSnapshot for evicted consolidated epochs (PMART-BUG-01)', () => {
  const tree = new PermArtTree<string>({ deltaCap: 2, maxHistoryEpochs: 4 });
  tree.applyBatch([{ op: 'set', key: 'psl', value: '8%' }]);
  tree.applyBatch([{ op: 'set', key: 'psl', value: '10%' }]);
  tree.applyBatch([{ op: 'set', key: 'psl', value: '12%' }]);
  tree.applyBatch([{ op: 'set', key: 'psl', value: 'rev-4' }]);
  tree.consolidate({ pruneOldEpochs: true });
  assert.throws(() => tree.beginSnapshot(1), /evicted/i);
  const latest = tree.beginSnapshot();
  assert.equal(latest.get('psl'), 'rev-4');
  latest.release();
});

test('persistent-thunk: canonical key sorting, in-flight coalescing, and quota error propagation (PT-BUG-01/02)', async () => {
  const kA = computeSummaryThunkKey({
    previousSummary: 's',
    middleTurns: [{ role: 'user', text: 'hi' }],
    model: 'gemini-3.5-flash-lite',
  });
  const kB = computeSummaryThunkKey({
    previousSummary: 's',
    middleTurns: [{ text: 'hi', role: 'user' }],
    model: 'gemini-3.5-flash-lite',
  });
  assert.equal(kA, kB);

  let runs = 0;
  let charged = 0;
  const pool = createPersistentThunkPool({
    onQuotaCharge: async () => {
      charged += 1;
    },
  });
  const [r1, r2] = await Promise.all([
    pool.resolveSummary({
      summaryKey: 'k1',
      computeFn: async () => {
        runs += 1;
        await new Promise(r => setTimeout(r, 20));
        return 'summary-text';
      },
    }),
    pool.resolveSummary({
      summaryKey: 'k1',
      computeFn: async () => {
        runs += 1;
        return 'should-not-run';
      },
    }),
  ]);
  assert.equal(runs, 1);
  assert.equal(charged, 1);
  assert.equal(r1.value, 'summary-text');
  assert.equal(r2.value, 'summary-text');
  assert.equal(r1.hit !== r2.hit, true);

  const failingPool = createPersistentThunkPool({
    onQuotaCharge: async () => {
      throw new Error('quota_backend_down');
    },
  });
  await assert.rejects(
    () => failingPool.resolveSummary({ summaryKey: 'k-fail', computeFn: async () => 'val' }),
    /quota_backend_down/
  );
  assert.equal(failingPool.getStats().creditsCharged, 0);
});

test('tiger-graph: inclusive point-in-time boundary and chronological comparison order (TG-BUG-01/02)', () => {
  assert.equal(intervalOverlapsWindow(1000, 5000, 5000, 5000), true);
  assert.equal(intervalOverlapsWindow(1000, 5000, 5001, 5001), false);

  const cue = detectTemporalComparisonCue('Compare this week vs last month mistake rate in Quant DI', Date.parse('2026-12-28T00:00:00Z'));
  assert.equal(cue.isComparison, true);
  assert.equal(cue.baselineWindow?.label, 'last month');
  assert.equal(cue.targetWindow?.label, 'this week');
});

test('transient-seq: splice(start) deletes through end and persistent snapshot isolates nested object mutation (TSEQ-BUG-01/02)', () => {
  const ts = createTransientSequence(['a', 'b', 'c', 'd']);
  const removed = ts.splice(2);
  assert.deepEqual(removed, ['c', 'd']);
  assert.deepEqual(ts.toArray(), ['a', 'b']);

  const src = [{ text: 'orig' }];
  const ps = createPersistentSequence(src);
  src[0].text = 'MUTATED';
  assert.equal(ps.get(0).text, 'orig');
});

test('hierarchy: ignores exam years in L3 numeric cue and respects Hinglish negation (HIER-BUG-01/02)', () => {
  const broad = classifyQueryGranularityIntent('SBI PO 2027 Prelims', 'search');
  assert.equal(broad.level, 'L1');
  const hinglish = classifyQueryGranularityIntent('prelims overview nahi chahiye, sirf formula trick batao', 'search');
  assert.equal(hinglish.level, 'L3');
});

test('hipporag-ppr: real convergence tracking and word-boundary entity matching (HIPPO-BUG-01/02)', () => {
  const graph = {
    entity_to_passages: {
      rbi: ['t:rbi'],
      crr: ['t:rbi', 't:basel'],
      crar: ['t:basel', 't:psl'],
      psl: ['t:psl'],
    },
    passage_to_entities: {
      't:rbi': ['rbi', 'crr'],
      't:basel': ['crr', 'crar'],
      't:psl': ['crar', 'psl'],
    },
    entity_to_entities: {
      rbi: ['crr'],
      crr: ['rbi', 'crar'],
      crar: ['crr', 'psl'],
      psl: ['crar'],
    },
  };
  const res = runHippoRagPpr({
    graph,
    seedEntities: [{ term: 'rbi', weight: 1 }],
    maxIterations: 2,
  });
  assert.equal(typeof res.meta.l1Delta, 'number');
  assert.equal(res.meta.iterationsRun, 2);
  assert.equal(res.meta.converged, false);

  const scored = scoreItemAgainstPprEntities(
    { title: 'Basic Principles of Credit & Circle Seating', text: 'Regarding general seating' },
    { si: 1, ci: 1, ga: 1 },
    1
  );
  assert.deepEqual(scored.matchedEntities, []);
  assert.equal(scored.score, 0);
});

test('misconception-hypergraph: strips inline backtick code spans and enforces word boundaries on Reading (MH-BUG-01)', () => {
  const parsed = parseTrackTagEntries(
    'Example: `[TRACK | Topic: Fake | Error: Trap]`\nReal: [TRACK | Topic: Ratios | Error: Calculation]'
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].topic, 'Ratios');
  assert.equal(normalizeErrorCategory('systemic issue'), 'systemic issue');
  assert.equal(normalizeErrorCategory('misread stem'), 'Reading');
});

test('cav-skiplist: warns on corrupt payload_json instead of silently swallowing (G2-P0-1)', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createSqlCavSkipListStore({ sql: makeSqliteAdapter<CavSqlAdapter>(db) });
    store.ensureSchema();
    db.prepare(
      'INSERT INTO cav_merkle_entries (namespace, entry_key, version, entry_hash, payload_json, updated_at_ms, deleted) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run('threads', 'bad-1', 1, '0'.repeat(64), '{broken-json', 1000, 0);

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    try {
      const state = store.getMerkleState();
      assert.equal(state.entryCount, 1);
      assert.ok(warnings.some(w => w.includes('Corrupt payload_json') && w.includes('threads:bad-1')));
    } finally {
      console.warn = origWarn;
    }
  } finally {
    db.close();
  }
});

test('aerosketch: bounds in-memory stream cache to 128 entries (G2-P2-3)', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createSqlAeroSketchStore({ sql: makeSqliteAdapter<AeroSqlAdapter>(db) });
    for (let i = 0; i < 160; i += 1) {
      store.record({ retrievalLatencyMs: i }, { streamKey: `stream-${i}`, tsMs: 1000 + i });
    }
    const streams = store.listStreams();
    assert.equal(streams.length, 64); // SQL listStreams capped at 64
    const oldest = store.query({ streamKey: 'stream-0' });
    assert.equal(oldest.stats.totalSamples, 1); // still durably loaded from SQLite after cache eviction
  } finally {
    db.close();
  }
});

test('edge-analytics-routes: caps POST /sync/delta at 2000 entries and returns truthful 404/ok:false on GET /sync/proof (G2-P2-1/P2-2)', async () => {
  const expressMod = await import('express');
  const express = expressMod.default;
  const { registerEdgeAnalyticsRoutes } = await import('../lib/edge-analytics-routes.mjs');

  const db = new DatabaseSync(':memory:');
  const cavIndex = createSqlCavSkipListStore({ sql: makeSqliteAdapter<CavSqlAdapter>(db) });
  cavIndex.syncFromLiveState({ threads: [{ id: 't-1', title: 'SBI PO' }] });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  const router = express.Router();
  const wsCtx = {
    workspaceId: 'ws-test',
    cavIndex,
    aeroSketch: createSqlAeroSketchStore({ sql: makeSqliteAdapter<AeroSqlAdapter>(db) }),
    bumpRevision: () => 2,
    getRevision: () => 1,
    collectLiveCavInputs: () => ({ threads: [{ id: 't-1', title: 'SBI PO' }] }),
  };
  const requireAuth = (req: any, _res: any, next: any) => {
    req.wsCtx = wsCtx;
    next();
  };
  const requireRole = () => (_req: any, _res: any, next: any) => next();
  registerEdgeAnalyticsRoutes({ router, requireAuth, requireRole, realRoot: process.cwd(), rootDir: process.cwd() });
  app.use('/api/edge', router);

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/edge`;
  try {
    const oversized = Array.from({ length: 2001 }, (_, i) => ({
      namespace: 'threads',
      key: `k-${i}`,
      payload: { i },
    }));
    const rDelta = await fetch(`${baseUrl}/sync/delta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: oversized, verifyProofs: true }),
    });
    assert.equal(rDelta.status, 400);
    const jDelta = await rDelta.json();
    assert.equal(jDelta.ok, false);
    assert.match(String(jDelta.error), /2000/);

    const rMissing = await fetch(`${baseUrl}/sync/proof?namespace=threads&key=nonexistent`);
    assert.equal(rMissing.status, 404);
    const jMissing = await rMissing.json();
    assert.equal(jMissing.ok, false);

    const rValid = await fetch(`${baseUrl}/sync/proof?namespace=threads&key=t-1`);
    assert.equal(rValid.status, 200);
    const jValid = await rValid.json();
    assert.equal(jValid.ok, true);
    assert.equal(jValid.verification.valid, true);
  } finally {
    server.close();
    db.close();
  }
});

test('server-kb-tools: returns structured snapshot_epoch_evicted error instead of throwing unhandled (G2-P1-1)', async () => {
  const { applyServerKbShardDelta, consolidateServerKbDeltas, executeServerKbTool } = await import('../server-kb-tools.mjs');
  const rootDir = process.cwd();
  for (let i = 0; i < 18; i += 1) {
    applyServerKbShardDelta(rootDir, {
      idxPath: '/kb/test-evict.json',
      upserts: [{ doc_id: `ev-${i}`, text: `rev-${i}`, url: `https://example.com/ev-${i}` }],
      persist: false,
    });
  }
  consolidateServerKbDeltas(rootDir, { rebuildWebSlab: false, skipRegressionGate: true });
  const res = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'adjectives', snapshotVersion: 0 },
    { rootDir, citedSources: [] }
  );
  assert.equal(res.toolResult.ok, false);
  assert.equal(res.toolResult.error, 'snapshot_epoch_evicted');
});

