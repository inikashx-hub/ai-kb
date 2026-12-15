import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PERM_ART_DEFAULT_DELTA_CAP,
  PERM_ART_NODE_TYPES,
  PermArtTree,
  bytesStartsWith,
  compareArtBytes,
  createPermArtShardRegistry,
  decodeArtKey,
  encodeArtKey,
} from "../web/lib/permart-contree-core.mjs";
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  executeServerKbTool,
  getServerKbMvccStats,
} from "../server-kb-tools.mjs";

function makeUnitVec(hotIndices = []) {
  const vec = new Array(256).fill(0);
  for (const idx of hotIndices) {
    vec[((idx % 256) + 256) % 256] = 1;
  }
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] = Number((vec[i] / norm).toFixed(6));
  return vec;
}

test("permart-contree: key byte encoding, comparison & prefix helpers round-trip cleanly", () => {
  const bytesA = encodeArtKey("kb/quant/ratios#01");
  const bytesB = encodeArtKey("kb/quant/ratios#02");
  const pref = encodeArtKey("kb/quant/");
  assert.equal(decodeArtKey(bytesA), "kb/quant/ratios#01");
  assert.ok(compareArtBytes(bytesA, bytesB) < 0);
  assert.equal(bytesStartsWith(bytesA, pref), true);
  assert.equal(bytesStartsWith(bytesA, bytesB), false);
});

test("permart-contree: promotes Node4 -> Node16 -> Node48 -> Node256 & splits compressed prefixes cleanly", () => {
  const tree = new PermArtTree({ deltaCap: 4, maxHistoryEpochs: 32 });
  const batch = [];
  for (let i = 0; i < 270; i++) {
    const key = `shard/${String.fromCharCode(65 + (i % 26))}/${String(i).padStart(3, "0")}`;
    batch.push({ op: "upsert", key, value: { id: i, tag: key } });
  }
  // Prefix split stress cases: one long common prefix then diverging byte
  batch.push({ op: "upsert", key: "alpha/beta/gamma/one", value: { id: 1001 } });
  batch.push({ op: "upsert", key: "alpha/beta/delta/two", value: { id: 1002 } });
  batch.push({ op: "upsert", key: "alpha/beta/delta/two/nested", value: { id: 1003 } });

  const res = tree.applyBatch(batch);
  assert.equal(res.epoch, 1);
  assert.equal(res.applied, 273);
  assert.equal(tree.getStats().keyCount, 273);
  assert.equal(tree.get("alpha/beta/gamma/one")?.id, 1001);
  assert.equal(tree.get("alpha/beta/delta/two")?.id, 1002);
  assert.equal(tree.get("alpha/beta/delta/two/nested")?.id, 1003);

  for (let i = 0; i < 270; i++) {
    const key = `shard/${String.fromCharCode(65 + (i % 26))}/${String(i).padStart(3, "0")}`;
    assert.equal(tree.get(key)?.id, i);
  }

  const stats = tree.getStats();
  assert.ok(stats.internalNodes >= 2);
  assert.ok(PERM_ART_NODE_TYPES.NODE48);
  assert.ok(PERM_ART_DEFAULT_DELTA_CAP >= 4);
});

test("permart-contree: in-node MVCC delta tail, auto-consolidation, and linearizable snapshot isolation", () => {
  const tree = new PermArtTree({ deltaCap: 3, maxHistoryEpochs: 16 });
  tree.applyBatch([
    { op: "upsert", key: "doc/a", value: { rev: 1, label: "Alpha v1" } },
    { op: "upsert", key: "doc/b", value: { rev: 1, label: "Beta v1" } },
    { op: "upsert", key: "doc/c", value: { rev: 1, label: "Gamma v1" } },
  ]);

  const snap1 = tree.beginSnapshot();
  assert.equal(snap1.version, 1);

  // Delta updates + delete commit epoch 2 and epoch 3
  tree.set("doc/b", { rev: 2, label: "Beta v2" });
  tree.delete("doc/a");
  const snap2 = tree.beginSnapshot();
  assert.equal(snap2.version, 3);

  tree.set("doc/d", { rev: 3, label: "Delta v3" });
  // Push enough deltas on the same node to trigger auto-consolidation
  tree.set("doc/c", { rev: 2, label: "Gamma v2" });
  tree.set("doc/c", { rev: 3, label: "Gamma v3" });
  tree.set("doc/c", { rev: 4, label: "Gamma v4" });

  // Snapshot 1 MUST still observe original pre-mutation state (linearizability)
  const scan1 = tree.rangeScan({ snapshot: snap1 });
  assert.deepEqual(
    scan1.map(r => [r.key, r.value.label]),
    [
      ["doc/a", "Alpha v1"],
      ["doc/b", "Beta v1"],
      ["doc/c", "Gamma v1"],
    ]
  );

  // Snapshot 2 observes epoch 3 (doc/a deleted, doc/b updated, doc/d not yet added)
  const scan2 = tree.rangeScan({ snapshot: snap2, prefix: "doc/" });
  assert.deepEqual(
    scan2.map(r => [r.key, r.value.label]),
    [
      ["doc/b", "Beta v2"],
      ["doc/c", "Gamma v1"],
    ]
  );

  // Latest sees everything including doc/c v4 and doc/d v3
  const scanLatest = tree.rangeScan({ prefix: "doc/" });
  assert.deepEqual(
    scanLatest.map(r => [r.key, r.value.label]),
    [
      ["doc/b", "Beta v2"],
      ["doc/c", "Gamma v4"],
      ["doc/d", "Delta v3"],
    ]
  );

  // Bounded rangeScan [startKey, endKey)
  const bounded = tree.rangeScan({ startKey: "doc/b", endKey: "doc/d", inclusiveEnd: false });
  assert.deepEqual(bounded.map(r => r.key), ["doc/b", "doc/c"]);

  // Release snapshots -> consolidate & prune stale historical epochs
  snap1.release();
  snap2.release();
  const cons = tree.consolidate({ pruneOldEpochs: true });
  assert.ok(cons.prunedEpochs >= 1);
  assert.equal(tree.getStats().bufferedDeltas, 0);
  assert.equal(tree.get("doc/c")?.rev, 4);
  assert.equal(tree.get("doc/a"), undefined);
  assert.equal(tree.getEntry("doc/a"), null);
});

test("permart-contree: shard registry overlays deltas & tombstones atop immutable base shards", () => {
  const reg = createPermArtShardRegistry({ deltaCap: 4 });
  const baseShard = {
    topic_key: "quant/mixtures",
    _flix: { version: 1 },
    items: [
      { doc_id: "doc-1", url: "core/q1.md", title: "Old Mixture Base", summary: "milk water ratio 1" },
      { doc_id: "doc-2", url: "core/q2.md", title: "Vessel Removal Rule", summary: "remaining fraction formula" },
    ],
  };

  // Zero-copy fast path when no deltas exist
  const snap0 = reg.beginSnapshot();
  assert.strictEqual(reg.materializeShardSnapshot("_ai_bundles/idx/topics/mixtures.json", baseShard, snap0), baseShard);

  // Apply incremental upsert, update, delete, and live 256-dim vector
  const liveVec = makeUnitVec([5, 41, 137]);
  reg.applyShardDelta({
    idxPath: "_ai_bundles/idx/topics/mixtures.json",
    upserts: [
      {
        doc_id: "doc-1",
        url: "core/q1.md",
        title: "Updated Mixture Note",
        summary: "milk water replacement generalized",
      },
      {
        doc_id: "doc-live-3",
        url: "core/live-q3.md",
        title: "Fresh Vessel Trap",
        summary: "live semantic delta insertion",
        vec: liveVec,
      },
    ],
    deletes: ["doc-2"],
    reason: "live_note_edit",
  });

  const snap1 = reg.beginSnapshot();
  // Snapshot 0 remains untouched (zero-copy original)
  assert.strictEqual(reg.materializeShardSnapshot("_ai_bundles/idx/topics/mixtures.json", baseShard, snap0), baseShard);

  // Snapshot 1 reflects live upsert, override, delete, and live vector without mutating baseShard
  const mat1 = reg.materializeShardSnapshot("_ai_bundles/idx/topics/mixtures.json", baseShard, snap1);
  assert.notStrictEqual(mat1, baseShard);
  assert.equal(mat1._flix, null);
  assert.equal(mat1._mvcc.epoch, snap1.version);
  assert.equal(mat1.items.length, 2);
  assert.equal(mat1.items[0].title, "Updated Mixture Note");
  assert.equal(mat1.items[1].doc_id, "doc-live-3");
  assert.equal(mat1.items.some(it => it.doc_id === "doc-2"), false);
  assert.ok(mat1._liveVecsByDocKey.get("doc-live-3"));
  assert.equal(baseShard.items.length, 2);
  assert.equal(baseShard.items[0].title, "Old Mixture Base");

  snap0.release();
  snap1.release();
  const cons = reg.consolidate({ pruneOldEpochs: true });
  assert.equal(cons.epoch >= 1, true);
});

test("server-kb-tools: executes live incremental delta updates via PermART MVCC without touching static JSON shards", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-permart-"));
  try {
    const idxDir = path.join(tmpDir, "_ai_bundles", "idx", "topics");
    const vecsDir = path.join(tmpDir, "_ai_bundles", "vecs");
    fs.mkdirSync(idxDir, { recursive: true });
    fs.mkdirSync(vecsDir, { recursive: true });

    const shardRel = "_ai_bundles/idx/topics/quant-mix.json";
    fs.writeFileSync(
      path.join(tmpDir, "_ai_bundles", "idx", "catalog.json"),
      JSON.stringify({
        topics: [
          {
            topic_key: "quant/mix",
            exam: "sbi-po",
            subject: "quant",
            title: "Quant Mixtures & Replacements",
            keywords: ["mixture", "replacement", "vessel"],
            idx_path: shardRel,
          },
        ],
        general_shards: [],
        topic_graph: {},
        total_units: 2,
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, shardRel),
      JSON.stringify({
        topic_key: "quant/mix",
        items: [
          {
            doc_id: "base-q1",
            url: "core/quant-base-1.md",
            subject: "Quant",
            title: "Original Vessel Concentration",
            summary: "milk and water concentration base formula",
          },
          {
            doc_id: "base-q2",
            url: "core/quant-base-2.md",
            subject: "Quant",
            title: "Obsolete Alligation Note",
            summary: "obsolete placeholder mixture ratio",
          },
        ],
      })
    );

    const before = await executeServerKbTool(
      "search_kb_hybrid",
      { query: "obsolete placeholder mixture", topicScope: "quant/mix", topK: 5, filterEnabled: false },
      { rootDir: tmpDir }
    );
    assert.equal(before.toolResult.results.some(r => r.docId === "base-q2"), true);

    const preDeltaEpoch = getServerKbMvccStats(tmpDir).epoch;
    assert.equal(preDeltaEpoch, 0);

    // Apply live delta: delete base-q2 and insert a fresh delta doc without touching files on disk
    const deltaOut = applyServerKbShardDelta(tmpDir, {
      idxPath: shardRel,
      upserts: [
        {
          doc_id: "live-q3",
          url: "core/quant-live-3.md",
          subject: "Quant",
          title: "Successive Vessel Replacement Formula",
          summary: "multiply remaining fraction iteratively across pours",
        },
      ],
      deletes: ["base-q2"],
      reason: "test_live_update",
    });
    assert.equal(deltaOut.epoch, 1);

    const after = await executeServerKbTool(
      "search_kb_hybrid",
      { query: "successive vessel replacement pours", topicScope: "quant/mix", topK: 5, filterEnabled: false },
      { rootDir: tmpDir }
    );
    assert.equal(after.toolResult.results.some(r => r.docId === "live-q3"), true);
    assert.equal(after.toolResult.results.some(r => r.docId === "base-q2"), false);
    assert.equal(after.toolResult.mvcc.shardsWithDeltas, 1);

    // Pinned historical snapshot at preDeltaEpoch (0) still observes obsolete base-q2
    const atEpoch0 = await executeServerKbTool(
      "search_kb_hybrid",
      { query: "obsolete placeholder mixture", topicScope: "quant/mix", topK: 5, filterEnabled: false },
      { rootDir: tmpDir, snapshotVersion: preDeltaEpoch }
    );
    assert.equal(atEpoch0.toolResult.results.some(r => r.docId === "base-q2"), true);
    assert.equal(atEpoch0.toolResult.results.some(r => r.docId === "live-q3"), false);

    const cons = consolidateServerKbDeltas(tmpDir, { pruneOldEpochs: true });
    assert.equal(cons.epoch >= 1, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
