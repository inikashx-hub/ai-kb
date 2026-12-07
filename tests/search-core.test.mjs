import test from "node:test";
import assert from "node:assert/strict";
import {
  tokenizeQuery,
  bm25fScore,
  decomposeQueryClauses,
  buildMuveraProjectionTables,
  buildQueryMuveraFDE,
  ballCarving,
  rrfFuseCandidates,
} from "../web/lib/search-core.mjs";

test("tokenizeQuery expands banking synonyms and preserves domain terms & comma numbers", () => {
  const tok = tokenizeQuery("What is the RBI PSL target for ₹2,00,000 SDF?");
  assert.ok(tok.origTokens.includes("rbi"));
  assert.ok(tok.origTokens.includes("psl"));
  assert.ok(tok.origTokens.includes("sdf"));
  assert.ok(tok.synTokens.includes("priority"));
  assert.ok(tok.synTokens.includes("standing"));
  assert.equal(tok.origTokens.includes("what"), false);
});

test("bm25fScore ranks exact title/question matches above generic body matches", () => {
  const qRaw = "preferable to latin comparatives";
  const qTok = tokenizeQuery(qRaw);
  const idfMap = { preferable: 2.1, latin: 2.2, comparatives: 1.8 };

  const strong = {
    url: "https://example.com/1",
    doc_id: "doc1",
    kind: "topic_rollup",
    title: "Adjectives: Latin Comparatives and Preferable To",
    questions: ["Why do senior, junior, and preferable take 'to' instead of 'than'?"],
    body_vocab: "preferable latin comparatives senior junior",
  };
  const weak = {
    url: "https://example.com/2",
    doc_id: "doc2",
    kind: "subject",
    title: "General English Grammar",
    questions: ["Basic noun usage"],
    body_vocab: "comparatives sometimes appear in sentences",
  };

  const s1 = bm25fScore(strong, qTok, qRaw, idfMap);
  const s2 = bm25fScore(weak, qTok, qRaw, idfMap);
  assert.ok(s1.score > s2.score);
  assert.ok(s1.matchedQs.length >= 1);
});

test("decomposeQueryClauses & ballCarving handle multi-clause and trap queries cleanly", () => {
  const clauses = decomposeQueryClauses("commission >20k where x=100 fails in profit loss");
  assert.ok(clauses.length >= 3);
  assert.ok(clauses.some(c => c.startsWith("thought process habit trap")));

  const v1 = new Float32Array(256).fill(0);
  v1[0] = 1;
  const v2 = new Float32Array(256).fill(0);
  v2[0] = 0.99;
  v2[1] = 0.14;
  const v3 = new Float32Array(256).fill(0);
  v3[1] = 1;
  const kept = ballCarving([v1, v2, v3], 0.85);
  assert.equal(kept.length, 2);
});

test("MUVERA projection table and FDE produce unit-norm deterministic fixed vectors", () => {
  const mt = buildMuveraProjectionTables({ mrl_dim: 256, reps: 8, ksim: 4, proj: 8 });
  assert.equal(mt.fdeDim, 1024);

  const qVec = new Float32Array(256);
  qVec[0] = 0.6;
  qVec[5] = 0.8;
  const fde1 = buildQueryMuveraFDE([qVec], mt);
  const fde2 = buildQueryMuveraFDE([qVec], mt);
  assert.equal(fde1.length, 1024);
  assert.deepEqual(Array.from(fde1), Array.from(fde2));

  let normSq = 0;
  for (const x of fde1) normSq += x * x;
  assert.ok(Math.abs(Math.sqrt(normSq) - 1.0) < 1e-4);
});

test("rrfFuseCandidates fuses lexical BM25F and vector Chamfer ranks deterministically", () => {
  const c1 = { it: { url: "u1", doc_id: "d1", date: "2026-12-01" }, bm: 15, chamfer: 0.45 };
  const c2 = { it: { url: "u2", doc_id: "d2", date: "2026-12-05" }, bm: 8, chamfer: 0.88 };
  const rankedLex = rrfFuseCandidates([c1, c2], false);
  assert.equal(rankedLex[0].it.doc_id, "d1");

  const rankedHybrid = rrfFuseCandidates([c1, c2], true);
  assert.equal(rankedHybrid[0].it.doc_id, "d2");
});
