import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';

import {
  AEROSKETCH_DIM,
  AEROSKETCH_FEATURES,
  buildObservationFromQuotaToday,
  compareAeroWindows,
  createAeroSketchStream,
  createSqlAeroSketchStore,
  frequentDirectionsCompress,
  hydrateAeroSketch,
  jacobiEigenSymmetric,
  mergeAeroBlocks,
  mergeDistributedAeroSketches,
  queryAeroSlidingWindow,
  queryAeroWindow,
  serializeAeroSketch,
} from '../web/lib/aerosketch-core.mjs';
import {
  buildQbatAeroObservation,
  evaluateQbatSketchWindowCorrelation,
} from '../web/lib/qbat-core.mjs';
import { summarizeTelemetryForAeroSketch } from '../web/lib/proactivity-core.mjs';
import { wrapNodeSqlite } from '../web/lib/edge-storage-core.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';

test('jacobiEigenSymmetric and frequentDirectionsCompress preserve dominant covariance in bounded sketch rows', () => {
  const mat = [
    [5, 2, 0],
    [2, 5, 0],
    [0, 0, 1],
  ];
  const { values, vectors } = jacobiEigenSymmetric(mat);
  assert.ok(Math.abs(values[0] - 7) < 1e-4);
  assert.ok(Math.abs(values[1] - 3) < 1e-4);
  assert.ok(Math.abs(values[2] - 1) < 1e-4);
  assert.equal(vectors.length, 3);

  // Rank-2 signal embedded in 6D rows with small noise
  const rows = [];
  const d = AEROSKETCH_DIM;
  for (let i = 0; i < 32; i++) {
    const t = (i - 16) / 16;
    rows.push([
      0.2 + 0.15 * t,
      0.5 + 0.4 * t,
      200 + 180 * t,
      0.4 + 0.25 * t,
      0.1 + 0.05 * ((i % 3) - 1),
      0.05 + 0.01 * (i % 2),
    ]);
  }
  const mean = Array(d).fill(0);
  for (const r of rows) {
    for (let j = 0; j < d; j++) mean[j] += r[j] / rows.length;
  }
  const centered = rows.map(r => r.map((v, j) => v - mean[j]));
  const sketchRows = frequentDirectionsCompress(centered, 4, d);
  assert.ok(sketchRows.length <= 4);

  // Exact scatter vs FD scatter Frobenius norm stays small relative to total scatter
  const covExact = Array.from({ length: d }, () => Array(d).fill(0));
  const covSketch = Array.from({ length: d }, () => Array(d).fill(0));
  for (const r of centered) {
    for (let a = 0; a < d; a++) {
      for (let b = 0; b < d; b++) covExact[a][b] += r[a] * r[b];
    }
  }
  for (const r of sketchRows) {
    for (let a = 0; a < d; a++) {
      for (let b = 0; b < d; b++) covSketch[a][b] += r[a] * r[b];
    }
  }
  let exactLatVar = covExact[2][2];
  let sketchLatVar = covSketch[2][2];
  assert.ok(sketchLatVar > 0);
  assert.ok(Math.abs(sketchLatVar - exactLatVar) / exactLatVar < 0.25);
});

test('AeroSketch maintains bounded blocks across 140+ samples and queries arbitrary historical & sliding windows accurately', () => {
  const sketch = createAeroSketchStream({
    streamKey: 'study-analytics',
    blockCapacity: 10,
    maxBlocks: 8,
    sketchRows: 5,
  });

  const DAY_MS = 86_400_000;
  const BASE = Date.UTC(2026, 9, 1);

  // Regime 1 (Days 0-39): low mistakes (~0.12), low latency (~140ms)
  for (let i = 0; i < 40; i++) {
    sketch.pushObservation({
      tsMs: BASE + i * DAY_MS,
      mistakeRate: 0.1 + (i % 4) * 0.015,
      queryHardness: 0.25 + (i % 3) * 0.04,
      retrievalLatencyMs: 130 + (i % 5) * 8,
      budgetUtil: 0.35,
      quotaPressure: 0.15,
      selectivityInv: 0.1,
      topic: 'quant/ratios',
      source: 'study_session',
    });
  }

  // Regime 2 (Days 40-99): high hardness correlated linearly with high retrieval latency
  for (let i = 40; i < 100; i++) {
    const hardness = 0.2 + ((i - 40) % 10) * 0.075;
    sketch.pushObservation({
      tsMs: BASE + i * DAY_MS,
      mistakeRate: 0.18 + hardness * 0.25,
      queryHardness: hardness,
      retrievalLatencyMs: 120 + hardness * 420,
      budgetUtil: 0.4 + hardness * 0.45,
      quotaPressure: 0.35,
      selectivityInv: 0.55,
      topic: 'reasoning/puzzles',
      source: 'qbat_search',
    });
  }

  // Regime 3 (Days 100-139): recent mistakeRate + latency spike
  for (let i = 100; i < 140; i++) {
    sketch.pushObservation({
      tsMs: BASE + i * DAY_MS,
      mistakeRate: 0.44 + (i % 4) * 0.03,
      queryHardness: 0.78 + (i % 3) * 0.05,
      retrievalLatencyMs: 410 + (i % 5) * 15,
      budgetUtil: 0.85,
      quotaPressure: 0.7,
      selectivityInv: 0.65,
      topic: 'reasoning/puzzles',
      source: 'mock_review',
    });
  }

  const stats = sketch.getStats();
  assert.equal(stats.totalSamples, 140);
  assert.ok(stats.compactions > 0, 'Expected Frequent Directions block compaction to keep blocks bounded');
  assert.ok(stats.blockCount <= 8, `Expected blockCount <= 8, got ${stats.blockCount}`);

  // Query arbitrary historical Regime 2 window [Day 45, Day 95]
  const reg2 = queryAeroWindow(sketch, BASE + 45 * DAY_MS, BASE + 95 * DAY_MS);
  assert.equal(reg2.empty, false);
  assert.ok(reg2.sampleCount >= 40);
  assert.ok(
    reg2.pairs.queryHardness__retrievalLatencyMs.correlation > 0.75,
    `Expected strong positive hardness-latency correlation, got ${reg2.pairs.queryHardness__retrievalLatencyMs.correlation}`
  );
  assert.equal(reg2.features.length, AEROSKETCH_FEATURES.length);

  // Sliding window over last 15 days (inside Regime 3)
  const slide = queryAeroSlidingWindow(sketch, 15 * DAY_MS, BASE + 139 * DAY_MS);
  assert.ok(slide.means.mistakeRate >= 0.4);
  assert.ok(slide.means.retrievalLatencyMs >= 380);

  // Window comparison between Regime 1 baseline and Regime 3 recent spike
  const cmp = compareAeroWindows(
    sketch,
    { fromMs: BASE, toMs: BASE + 39 * DAY_MS },
    { fromMs: BASE + 100 * DAY_MS, toMs: BASE + 139 * DAY_MS }
  );
  assert.equal(cmp.mistakeSpikeDetected, true);
  assert.equal(cmp.latencySpikeDetected, true);
  assert.ok(cmp.meanDeltas.mistakeRate.delta >= 0.25);
});

test('AeroSketch distributed merge, QBAT/proactivity helpers, quota_today parsing, and SQLite persistence round-trip cleanly', () => {
  const replicaA = createAeroSketchStream({ streamKey: 'ws_dist', blockCapacity: 6, maxBlocks: 12 });
  const replicaB = createAeroSketchStream({ streamKey: 'ws_dist', blockCapacity: 6, maxBlocks: 12 });
  const T0 = 1_760_000_000_000;

  for (let i = 0; i < 8; i++) {
    replicaA.pushObservation({
      tsMs: T0 + i * 10_000,
      mistakeRate: 0.15,
      queryHardness: 0.4,
      retrievalLatencyMs: 180,
      topic: 'polity',
      source: 'edge',
    });
  }
  // Share a snapshot from A to B then add disjoint events to each
  const baseMerged = mergeDistributedAeroSketches(replicaA, replicaB);
  for (let i = 8; i < 12; i++) {
    replicaB.pushObservation({
      tsMs: T0 + i * 10_000,
      mistakeRate: 0.35,
      queryHardness: 0.8,
      retrievalLatencyMs: 390,
      topic: 'economy',
      source: 'do_worker',
    });
  }
  const combined = mergeDistributedAeroSketches(baseMerged, replicaB);
  const combinedSummary = queryAeroWindow(combined, T0, T0 + 20 * 10_000);
  assert.equal(combinedSummary.sampleCount, 12);

  // Round-trip serialization/hydration
  const snap = serializeAeroSketch(combined);
  const rehydrated = hydrateAeroSketch(snap);
  assert.equal(rehydrated.getStats().totalSamples, 12);

  // quota_today.json parsing
  const quotaObs = buildObservationFromQuotaToday({
    pacific_date: '2026-12-15',
    counts: { gemini_key_1: 18, gemini_key_2: 12 },
    exhausted: { gemini_key_1: true },
    key_count: 2,
    rpm_429s: { gemini_key_1: 4 },
    updated_at: '2026-12-15T12:00:00Z',
  });
  assert.ok(quotaObs.vec[4] > 0.3);
  assert.ok(quotaObs.vec[3] > 0.4);

  // QBAT & proactivity helpers
  const qbatObs = buildQbatAeroObservation({
    allocation: {
      prediction: { hardnessScore: 0.85, predictedBudget: 10, maxBudget: 12 },
      features: { valid: true, filterSelectivity: 0.25 },
    },
    latencyMs: 460,
    mistakeRate: 0.32,
    quotaPressure: 0.4,
    topic: 'quant/mixtures',
  });
  assert.equal(qbatObs.queryHardness, 0.85);
  assert.equal(qbatObs.selectivityInv, 0.75);

  const proObs = summarizeTelemetryForAeroSketch({
    telemetry: {
      dueCards: 20,
      mistakes: [{ topic: 'Mixtures' }, { topic: 'Geometry' }],
      mocks: [{ accuracyPct: 60 }],
      topTopics: ['Mixtures'],
    },
    quotaSummary: { peakRatio: 0.42 },
    queryHardness: 0.7,
    retrievalLatencyMs: 280,
  });
  assert.equal(proObs.quotaPressure, 0.42);
  assert.ok(proObs.mistakeRate > 0.2);

  // QBAT correlation check across strongly correlated window
  const corrStream = createAeroSketchStream({ streamKey: 'qbat-check', blockCapacity: 8 });
  for (let i = 0; i < 12; i++) {
    const h = 0.2 + i * 0.065;
    corrStream.pushObservation({
      tsMs: T0 + i * 5000,
      queryHardness: h,
      retrievalLatencyMs: 180 + h * 450,
      mistakeRate: 0.1 + h * 0.3,
    });
  }
  const evalOut = evaluateQbatSketchWindowCorrelation(corrStream.queryWindow(T0, T0 + 100_000));
  assert.equal(evalOut.evaluated, true);
  assert.equal(evalOut.recalibrationRecommended, true);

  // SQLite persistent store round-trip across cache reset
  const db = new DatabaseSync(':memory:');
  const sql = wrapNodeSqlite(db);
  const store = createSqlAeroSketchStore({ sql, maxBlocks: 16 });
  store.recordBatch(
    [
      { tsMs: T0 + 1000, mistakeRate: 0.12, queryHardness: 0.3, retrievalLatencyMs: 140 },
      { tsMs: T0 + 2000, mistakeRate: 0.48, queryHardness: 0.85, retrievalLatencyMs: 420 },
    ],
    { streamKey: 'sql-check', tsMs: T0 + 2000 }
  );
  store.resetMemoryCache();
  const sqlQuery = store.query({ streamKey: 'sql-check' });
  assert.equal(sqlQuery.summary.sampleCount, 2);
  assert.ok(sqlQuery.summary.means.retrievalLatencyMs > 200);
  db.close();
});

test('server-edge AeroSketch routes record batches, merge replicas, ingest tracker/quota_today.json, and answer window queries', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-aero-edge-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'tracker'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'tracker', 'quota_today.json'),
      JSON.stringify({
        pacific_date: '2026-12-15',
        counts: { key_a: 24, key_b: 14 },
        exhausted: { key_a: true },
        key_count: 2,
        rpm_429s: { key_a: 3 },
        updated_at: '2026-12-15T10:00:00Z',
      }),
      'utf8'
    );

    const edge = createLocalEdgeRouter({ dbPath: ':memory:', rootDir: tmpRoot, startScheduler: false });
    const app = express();
    app.use(express.json());
    app.use('/api/edge', edge.router);
    const srv = http.createServer(app);
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const origin = `http://127.0.0.1:${port}`;
    const baseUrl = `${origin}/api/edge`;

    try {
      const boot = await fetch(`${baseUrl}/auth/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ passcode: 'aero-edge-secret', label: 'AeroTest' }),
      });
      assert.equal(boot.status, 201);
      const cookie = String(boot.headers.get('set-cookie') || '').split(';')[0];

      const T0 = Date.UTC(2026, 11, 1);
      const HOUR = 3_600_000;
      const batchObs = [];
      for (let i = 0; i < 16; i++) {
        const h = i < 8 ? 0.25 : 0.85;
        batchObs.push({
          tsMs: T0 + i * HOUR,
          mistakeRate: i < 8 ? 0.1 : 0.42,
          queryHardness: h,
          retrievalLatencyMs: i < 8 ? 140 : 410,
          budgetUtil: h,
          topic: i < 8 ? 'quant' : 'logic',
        });
      }

      const recRes = await fetch(`${baseUrl}/analytics/sketch/record`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
        body: JSON.stringify({ streamKey: 'edge-qbat', observations: batchObs }),
      });
      assert.equal(recRes.status, 200);
      const recJson = await recRes.json();
      assert.equal(recJson.recorded, 16);

      // Query comparison across recent half vs prior half
      const qRes = await fetch(
        `${baseUrl}/analytics/sketch?streamKey=edge-qbat&fromMs=${T0 + 8 * HOUR}&toMs=${T0 + 16 * HOUR}&comparePrevMs=${8 * HOUR}`,
        { headers: { Cookie: cookie } }
      );
      assert.equal(qRes.status, 200);
      const qJson = await qRes.json();
      assert.equal(qJson.summary.sampleCount, 8);
      assert.equal(qJson.comparison.mistakeSpikeDetected, true);
      assert.equal(qJson.comparison.latencySpikeDetected, true);

      // Merge remote AeroSketch replica snapshot
      const remote = createAeroSketchStream({ streamKey: 'edge-qbat' });
      remote.pushObservation({ tsMs: T0 + 20 * HOUR, mistakeRate: 0.05, queryHardness: 0.2, retrievalLatencyMs: 90 });
      const mergeRes = await fetch(`${baseUrl}/analytics/sketch/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
        body: JSON.stringify({ streamKey: 'edge-qbat', snapshot: serializeAeroSketch(remote) }),
      });
      assert.equal(mergeRes.status, 200);
      const mergeJson = await mergeRes.json();
      assert.equal(mergeJson.stats.totalSamples, 17);

      // Ingest tracker/quota_today.json
      const ingestRes = await fetch(`${baseUrl}/analytics/sketch/ingest-tracker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
        body: JSON.stringify({ streamKey: 'tracker-quota' }),
      });
      assert.equal(ingestRes.status, 200);
      const ingestJson = await ingestRes.json();
      assert.equal(ingestJson.stats.totalSamples, 1);
      assert.ok(ingestJson.observation.vec[4] > 0.3);
    } finally {
      srv.close();
      edge.dispose?.();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
