import test from "node:test";
import assert from "node:assert/strict";
import {
  TigerTemporalGraphIndex,
  detectTemporalComparisonCue,
  intervalOverlapsWindow,
  normalizeTemporalInterval,
  parseSingleTemporalWindowCue,
  resolveTemporalQuerySpec,
} from "../web/lib/tiger-graph-core.mjs";
import {
  computeLocalEpisodeEmbedding256,
  quantizeEpisodeVec256,
} from "../web/lib/knowledge-graph-core.mjs";
import {
  RABITQ_ROT_SEED,
  decodeBinarySignWords,
  packBinarySignWords,
} from "../web/lib/search-core.mjs";

test("tiger-graph-core: interval overlap algebra and temporal query parsing", () => {
  const norm = normalizeTemporalInterval({ validFromMs: 1000, validToMs: null, fallbackMs: 500 });
  assert.deepEqual(norm, { validFromMs: 1000, validToMs: null });

  // Half-open [1000, 2000) semantics: transition instant 2000 belongs to next interval, not [1000, 2000)
  assert.equal(intervalOverlapsWindow(1000, 2000, 1500, 1500), true);
  assert.equal(intervalOverlapsWindow(1000, 2000, 2000, 2000), false);
  assert.equal(intervalOverlapsWindow(2000, null, 2000, 2000), true);
  assert.equal(intervalOverlapsWindow(1000, 2000, 1800, 2500), true);
  assert.equal(intervalOverlapsWindow(1000, 1200, 1300, 1500), false);
  // Point-instant interval [1500, 1500] matches query at 1500
  assert.equal(intervalOverlapsWindow(1500, 1500, 1500, 1500), true);

  const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0);
  const specAsOf = resolveTemporalQuerySpec({ asOfMs: 1_750_000_000_000 }, nowMs);
  assert.equal(specAsOf.hasFilter, true);
  assert.equal(specAsOf.mode, "point_in_time");
  assert.equal(specAsOf.startMs, 1_750_000_000_000);
  assert.equal(specAsOf.endMs, 1_750_000_000_000);

  const specDates = resolveTemporalQuerySpec({ dateFrom: "2026-11-01", dateTo: "2026-11-15" }, nowMs);
  assert.equal(specDates.hasFilter, true);
  assert.equal(specDates.mode, "range");
  assert.ok(specDates.endMs > specDates.startMs);

  const singleCue = parseSingleTemporalWindowCue("what happened this week", nowMs);
  assert.equal(singleCue.label, "this week");
  assert.equal(singleCue.endMs, nowMs);

  const cmpCue = detectTemporalComparisonCue(
    "what mistake patterns spiked before last month's mock vs. this week?",
    nowMs
  );
  assert.equal(cmpCue.isComparison, true);
  assert.equal(cmpCue.baselineWindow.label, "last month");
  assert.equal(cmpCue.targetWindow.label, "this week");
  assert.ok(cmpCue.baselineWindow.endMs < cmpCue.targetWindow.startMs);
});

test("tiger-graph-core: TigerTemporalGraphIndex unified temporal Vamana beam search & SeQureDB taint isolation", () => {
  const index = new TigerTemporalGraphIndex({ maxDegree: 12, temporalSlots: 4, alpha: 1.2 });
  const baseMs = Date.UTC(2026, 9, 1);
  const dayMs = 86_400_000;

  const makeNode = (id, dayOffset, text, opts = {}) => {
    const vec = computeLocalEpisodeEmbedding256(text);
    const qv = quantizeEpisodeVec256(vec);
    return {
      id,
      sourceKind: opts.sourceKind || "tracker",
      sourceRef: opts.sourceRef || id,
      title: opts.title || id,
      summary: text,
      entityKeys: opts.entityKeys || [],
      salience: opts.salience || 0.75,
      taintStatus: opts.taintStatus || "approved",
      occurredAtMs: baseMs + dayOffset * dayMs,
      vecKind: "local",
      vecDim: 256,
      b1Words: decodeBinarySignWords(qv.vecB1),
      vecI8: qv.vecI8,
      vecScale: qv.vecScale,
    };
  };

  // Insert 90 episodes across 90 days; place target episodes in Month 1 (days 5..15) and distractors in Month 3
  for (let d = 0; d < 90; d += 1) {
    let summary = `Day ${d} general geometry polygon perimeter revision note`;
    if (d === 8) {
      summary = "Quant · Ratio & Mixture — Error: Alligation inversion trap during cross-difference";
    } else if (d === 12) {
      summary = "Quant · Weighted Average — Error: Inverted mixture proportion ratio";
    } else if (d === 75) {
      summary = "Quant · Ratio & Mixture — Mastered alligation without inversion";
    }
    index.upsertNode(makeNode(`ep-${d}`, d, summary));
  }

  // Add a quarantined episode inside Month 1 with exact query keywords — must never be returned unless requested
  index.upsertNode(
    makeNode("ep-poison-m1", 9, "weighted average miscalculation alligation forward secrets", {
      taintStatus: "quarantined",
      salience: 0.99,
    })
  );

  const stats = index.getStats();
  assert.equal(stats.nodeCount, 91);
  assert.ok(stats.edgeCount > 90);

  const qVec = computeLocalEpisodeEmbedding256("weighted average miscalculation alligation");
  const qB1 = packBinarySignWords(qVec, { rotate: true, seed: RABITQ_ROT_SEED });

  // Time-range query restricted to Month 1 (days 1..20) inside the single unified graph
  const m1Out = index.search({
    localQVec: qVec,
    localQB1: qB1,
    startMs: baseMs + 1 * dayMs,
    endMs: baseMs + 20 * dayMs,
    includeQuarantined: false,
    limit: 5,
    nowMs: baseMs + 90 * dayMs,
  });

  assert.equal(m1Out.stats.indexMode, "tiger_graph");
  assert.equal(m1Out.results.some(r => r.id === "ep-poison-m1"), false, "Quarantined node must not leak");
  assert.ok(
    m1Out.results.slice(0, 2).some(r => r.id === "ep-8" || r.id === "ep-12"),
    "TiGER beam search must retrieve Month-1 alligation episodes inside time range"
  );
  for (const r of m1Out.results) {
    assert.ok(r.occurredAtMs >= baseMs + 1 * dayMs && r.occurredAtMs <= baseMs + 20 * dayMs);
  }
});
