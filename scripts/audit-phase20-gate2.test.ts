import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildObservationFromQuotaToday,
  createSqlAeroSketchStore,
  type AeroSqlAdapter,
} from '../src/research/data/aerosketch.ts';
import {
  createSqlCavSkipListStore,
  verifyCavMembershipProof,
  type CavSqlAdapter,
} from '../src/research/data/cav-skiplist.ts';
import {
  createPermArtShardRegistry,
  PermArtTree,
} from '../src/research/data/permart-contree.ts';
import {
  computeSummaryThunkKey,
  createPersistentThunkPool,
} from '../src/research/data/persistent-thunk.ts';
import {
  allocateSearchAndContextBudgets,
  evaluateQbatDrift,
  extractQueryHardnessFeatures,
  normalizeQbatConfig,
  predictQbatBudget,
  runQbatCalibration,
  solvePerformanceDpBudgets,
} from '../src/research/data/qbat.ts';
import {
  intervalOverlapsWindow,
  resolveTemporalQuerySpec,
  TigerTemporalGraphIndex,
} from '../src/research/data/tiger-graph.ts';
import {
  createPersistentSequence,
  createSnapshotIterator,
  createTransientSequence,
} from '../src/research/data/transient-seq.ts';
import {
  classifyQueryGranularityIntent,
  resolveRetrievalIntentProfile,
} from '../src/research/data/search/hierarchy.ts';
import {
  buildBipartiteEntityPassageGraph,
  extractSeedEntitiesFromInputs,
  runHippoRagPpr,
  scoreItemAgainstPprEntities,
} from '../src/research/data/search/hipporag-ppr.ts';
import {
  buildDualHypergraphIndex,
  extractWebTrapPatterns,
  lookupUnitMisconceptions,
  mergeDualHypergraphDelta,
} from '../src/research/data/search/misconception-hypergraph.ts';

function createMiniSql(): AeroSqlAdapter & CavSqlAdapter {
  const aeroStreams = new Map<string, Record<string, unknown>>();
  const cavEntries = new Map<string, Record<string, unknown>>();
  return {
    exec() {},
    all(sql: string) {
      if (/FROM aerosketch_streams/i.test(sql)) return [...aeroStreams.values()];
      if (/FROM cav_merkle_entries/i.test(sql)) return [...cavEntries.values()];
      return [];
    },
    get(sql: string, ...args: unknown[]) {
      if (/FROM aerosketch_streams/i.test(sql)) return aeroStreams.get(String(args[0] ?? '')) ?? null;
      if (/SELECT MAX\(version\)/i.test(sql)) {
        let mv = 0;
        for (const r of cavEntries.values()) mv = Math.max(mv, Number(r.version || 0));
        return { mv };
      }
      if (/FROM cav_merkle_entries/i.test(sql)) return cavEntries.get(`${args[0]}:${args[1]}`) ?? null;
      return null;
    },
    run(sql: string, ...args: unknown[]) {
      if (/INSERT INTO aerosketch_streams/i.test(sql)) {
        const [stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at] = args;
        aeroStreams.set(String(stream_key), { stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at });
      } else if (/INSERT INTO cav_merkle_entries/i.test(sql)) {
        const [namespace, entry_key, version, entry_hash, payload_json, updated_at_ms] = args;
        cavEntries.set(`${namespace}:${entry_key}`, { namespace, entry_key, version, entry_hash, payload_json, updated_at_ms, deleted: 0 });
      } else if (/UPDATE cav_merkle_entries SET deleted = 1/i.test(sql)) {
        const [version, updated_at_ms, namespace, entry_key] = args;
        const row = cavEntries.get(`${namespace}:${entry_key}`);
        if (row) {
          row.deleted = 1;
          row.version = version;
          row.updated_at_ms = updated_at_ms;
        }
      }
      return { changes: 1 };
    },
  };
}

test('P20-B01 & P20-B02: aerosketch finite cap, tsMs, mergeSnapshot count, and query bounds', () => {
  const obs = buildObservationFromQuotaToday({ dailyCap: 'abc', usedToday: 50 });
  assert.equal(obs.quotaPressure, 0.5);

  const sql = createMiniSql();
  const store = createSqlAeroSketchStore({ sql });
  store.record({ mistakeRate: 0.2, quotaPressure: 0.3 }, { streamKey: 's1', tsMs: 1_000_000 });
  store.record({ mistakeRate: 0.3, quotaPressure: 0.5 }, { streamKey: 's1', tsMs: Number.POSITIVE_INFINITY });
  store.mergeSnapshot(
    { streamKey: 's1', blocks: [{ count: Number.POSITIVE_INFINITY, minTsMs: 1_000_000, maxTsMs: 1_000_000, meanVec: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6] }] },
    { streamKey: 's1' }
  );
  const q = store.query({ streamKey: 's1', fromMs: Number.NaN, toMs: Number.POSITIVE_INFINITY });
  assert.ok(Number.isFinite(q.stats.totalSamples) && q.stats.totalSamples === 2);
  assert.ok(Number.isFinite(q.stats.maxTsMs));
  assert.equal(q.recentSamples.length, 2);
});

test('P20-B03, P20-B04 & P20-B05: cav-skiplist blocks payload substitution, unauth deletes, empty siblings, and Infinity ts', () => {
  const sqlA = createMiniSql();
  const sqlB = createMiniSql();
  const storeA = createSqlCavSkipListStore({ sql: sqlA });
  const storeB = createSqlCavSkipListStore({ sql: sqlB });

  storeA.recordStandingRulesAndAudit({ rules: [{ id: 'r1', text: 'SAFE_RULE' } as never], nowMs: 1_000 });
  const delta = storeA.getDeltaSince(0, { includeProofs: true });

  // P0: genuine proof accepted
  const legit = storeB.applyRemoteDelta(delta.entries, { verifyProofs: true, expectedRemoteRoot: delta.rootHash });
  assert.equal(legit.appliedCount, 1);
  assert.equal(legit.rejected.length, 0);

  // P0: substituted payload rejected
  const tampered = delta.entries.map(e => ({ ...e, payload: { text: 'EVIL_INJECTED_RULE' } }));
  const badSub = storeB.applyRemoteDelta(tampered, { verifyProofs: true, expectedRemoteRoot: delta.rootHash });
  assert.equal(badSub.appliedCount, 0);
  assert.equal(badSub.rejected[0]?.reason, 'leaf_hash_mismatch');

  // P0: unauthenticated delete wipe rejected even when expectedRemoteRoot omitted
  storeB.recordTaintStatus({ episodes: [{ episode_id: 'ep-1', taint_status: 'tainted' }], nowMs: 1_000 });
  const delRes = storeB.applyRemoteDelta([{ namespace: 'taint_status', key: 'episode:ep-1', deleted: true, version: 99 }], { verifyProofs: true });
  assert.equal(delRes.appliedCount, 0);
  assert.equal(delRes.rejected[0]?.reason, 'missing_proof');

  // P1: empty sibling hash rejected and non-finite nowMs sanitized
  const proof = delta.entries[0]?.proof || {};
  assert.equal(verifyCavMembershipProof({ ...proof, siblings: [{ position: 'left', hash: '' }] }, delta.rootHash).valid, false);
  storeB.recordStandingRulesAndAudit({ rules: [{ id: 'r2' }], nowMs: Number.POSITIVE_INFINITY });
  const row = sqlB.get('SELECT updated_at_ms FROM cav_merkle_entries WHERE namespace = ? AND entry_key = ?', 'standing_rules', 'r2');
  assert.ok(Number.isFinite(Number(row?.updated_at_ms)) && Number(row?.updated_at_ms) > 0);
});

test('P20-B06 & P20-B07: permart-contree handles Infinity timestamps, prototype keys, and pinned reader epochs', () => {
  const reg = createPermArtShardRegistry();
  const res = reg.applyShardDelta({ shardId: 's1', upserts: [{ id: '__proto__', title: 'safe' }, { id: 'd1', title: 'ok' }], updatedAtMs: Number.POSITIVE_INFINITY });
  assert.equal(res.ok, true);
  assert.ok(Number.isFinite(res.delta.updatedAtMs));
  const mat = reg.materializeShardSnapshot('s1');
  assert.ok(Array.isArray(mat?.items));
  assert.equal(Object.prototype.hasOwnProperty.call({}, 'title'), false);

  const tree = new PermArtTree<string>({ deltaCap: 2, maxHistoryEpochs: 4 });
  tree.applyBatch([{ op: 'set', key: 'a', value: 'v1' }]);
  const snap = tree.beginSnapshot(1);
  for (let i = 2; i <= 6; i += 1) tree.applyBatch([{ op: 'set', key: 'a', value: `v${i}` }]);
  assert.equal(tree.rangeScan({ version: snap.epoch }).find(r => r.key === 'a')?.value, 'v1');
  snap.release();
});

test('P20-B08 & P20-B09: persistent-thunk guards non-finite stats and circular canonicalJson', async () => {
  const pool = createPersistentThunkPool();
  await pool.resolveOffload({ contentKey: 't1', byteWeight: Number.POSITIVE_INFINITY, creditCost: Number.POSITIVE_INFINITY, saveFn: () => ({ ok: true }) });
  await pool.resolveOffload({ contentKey: 't1', byteWeight: Number.POSITIVE_INFINITY, creditCost: Number.POSITIVE_INFINITY, saveFn: () => ({ ok: true }) });
  const stats = pool.getStats();
  assert.equal(stats.creditsCharged, 0);
  assert.equal(stats.bytesSaved, 0);

  const cyc: Record<string, unknown> = { a: 1, opt: undefined };
  cyc.self = cyc;
  const key = computeSummaryThunkKey({ previousSummary: 'prev', middleTurns: [cyc], model: 'test' });
  assert.ok(key.startsWith('sum_'));
});

test('P20-B10 & P20-B11: qbat finite guards, DP cap, calibration filtering, and positive drift baseline', () => {
  const cfg = normalizeQbatConfig({ sampleCount: Number.POSITIVE_INFINITY });
  const feat = extractQueryHardnessFeatures({ lexicalScores: [0.9, 0.5, 0.2], predicateCount: Number.POSITIVE_INFINITY });
  const pred = predictQbatBudget(feat, { minBudget: Number.NaN, maxBudget: Number.POSITIVE_INFINITY, a: Number.NaN, b: 1, c: 1 });
  const alloc = allocateSearchAndContextBudgets({ features: feat, config: cfg });
  assert.equal(cfg.sampleCount, 0);
  assert.equal(feat.predicateCount, 0);
  assert.ok(Number.isFinite(pred.predictedBudget));
  assert.ok(Number.isFinite(alloc.prediction.predictedBudget));

  const dp = solvePerformanceDpBudgets([[0.5, 0.9]], 0.8, [1, 10_000_000]);
  assert.ok(Array.isArray(dp.finalBudgets));
  const cal = runQbatCalibration({ samples: [{ features: { ambiguityRatio: 0.5, valid: true }, recallByLevel: [0.5, 0.9] }], budgetLevels: [1, Number.POSITIVE_INFINITY], targetRecall: 0.8 });
  assert.equal(cal.ok, false);
  const drift = evaluateQbatDrift([{ ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }], { meanAmbiguity: 0 });
  assert.equal(drift.evaluated, false);
});

test('P20-B12 & P20-B13: tiger-graph handles NaN/inverted intervals, Infinity nowMs, NaN salience, and uppercase tokens', () => {
  assert.equal(intervalOverlapsWindow(100, 'bad', 50, 200), true);
  assert.equal(intervalOverlapsWindow(200, 100, 120, 150), true);
  const spec = resolveTemporalQuerySpec({ recencyDays: 7 }, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(spec.startMs) && Number.isFinite(spec.endMs));

  const idx = new TigerTemporalGraphIndex();
  idx.upsertNode({ id: 'n1', sourceKind: 'kb', title: 'RBI Repo Rate', summary: 'Repo rate is 6.25%', salience: Number.NaN, occurredAtMs: 1000, taintStatus: 'approved' });
  idx.upsertNode({ id: 'n2', sourceKind: 'kb', title: 'CRR Reserve', summary: 'CRR is 4%', salience: 0.8, occurredAtMs: 1000, taintStatus: 'approved' });
  const hits = idx.search({ queryTokens: ['REPO'], limit: 5 }).results;
  assert.equal(hits[0]?.id, 'n1');
  assert.ok(hits.every(h => Number.isFinite(h.score)));
});

test('P20-B14: transient-seq enforces deep snapshot immutability, index bounds, and finite snapshotSeq', () => {
  const nested = { nested: { x: 1 }, arr: [{ y: 2 }] };
  const pseq = createPersistentSequence([nested]);
  nested.nested.x = 999;
  nested.arr[0].y = 888;
  assert.equal(pseq.get(0).nested.x, 1);
  assert.equal(pseq.get(0).arr[0].y, 2);

  const tseq = createTransientSequence(['a']);
  assert.throws(() => tseq.set(-1, 'bad'), RangeError);
  assert.throws(() => tseq.set(1_000_000, 'huge'), RangeError);
  assert.throws(() => tseq.set(1.5, 'frac'), RangeError);

  const it = createSnapshotIterator([1, 2], { snapshotSeq: Number.POSITIVE_INFINITY });
  assert.equal(it.snapshotSeq, 0);
});

test('P20-B15: hierarchy guards prototype lookup and strips English/Hinglish negated L2/L3 cues', () => {
  assert.equal(resolveRetrievalIntentProfile('__proto__').id, 'search');
  assert.equal(resolveRetrievalIntentProfile('constructor').id, 'search');
  assert.equal(classifyQueryGranularityIntent('SBI PO percentage basics, formula nahi chahiye, without trick').level, 'L1');
  assert.equal(classifyQueryGranularityIntent('percentage overview, comparison nahi chahiye').level, 'L1');
});

test('P20-B16 & P20-B17: hipporag-ppr prototype-key safety and finite seed/score guards', () => {
  const g = buildBipartiteEntityPassageGraph({
    existingGraph: {
      entity_to_passages: { constructor: ['p1'], toString: ['p2'] },
      passage_to_entities: { p1: ['constructor'], p2: ['toString'] },
      entity_to_entities: { constructor: ['toString'] },
    },
    includeDefaultChains: false,
  });
  const res = runHippoRagPpr({ graph: g, seedEntities: [{ term: 'constructor', weight: 1 }], mode: 'multi_hop' });
  assert.ok(res.rankedPassages.length > 0 && Number.isFinite(res.rankedPassages[0].score));

  const seeds = extractSeedEntitiesFromInputs({ seedEntities: [{ term: 'rbi', weight: Number.POSITIVE_INFINITY }] });
  const r2 = runHippoRagPpr({ graph: g, seedEntities: seeds, mode: 'multi_hop' });
  assert.ok(r2.rankedPassages.every(p => Number.isFinite(p.score)));
  assert.equal(scoreItemAgainstPprEntities({ title: 'RBI repo rate' }, { rbi: 0.5 }, Number.NaN).score, 0);
});

test('P20-B18: misconception-hypergraph finite counts/limit/version and Hinglish negation', () => {
  const idx = buildDualHypergraphIndex({
    mistakes: [{ topic: 'Percentage', errorType: 'Trap', confidence: 'High', count: Number.POSITIVE_INFINITY }],
    webTraps: [{ trapText: 'Common trap: base shift', occurrences: Number.POSITIVE_INFINITY }],
  });
  assert.equal(idx.stats.totalMistakes, 1);
  const merged = mergeDualHypergraphDelta({ ...idx, version: Number.NaN }, []);
  assert.equal(merged.version, 1);
  const lookup = lookupUnitMisconceptions(idx, { topic: 'Percentage', limit: Number.POSITIVE_INFINITY });
  assert.ok(lookup !== null);
  const traps = extractWebTrapPatterns('Is chapter mein koi trap nahi hai. Trap: koi trap nahi hai.', { title: 'Note' });
  assert.equal(traps.length, 0);
});
