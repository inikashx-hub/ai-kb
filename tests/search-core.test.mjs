import test from "node:test";
import assert from "node:assert/strict";
import {
  FINAL_FILTER_MODEL,
  FINAL_FILTER_LEVEL,
  tokenizeQuery,
  bm25fScore,
  decomposeQueryClauses,
  buildMuveraProjectionTables,
  buildQueryMuveraFDE,
  ballCarving,
  rrfFuseCandidates,
  selectCandidatesForFinalFilter,
  buildFinalFilterPayload,
  applyFinalFilterVerdicts,
  sliceAnchorBlock,
  AI_STUDIO_SIDX_PROMPT,
  buildAiStudioPromptExport,
  extractUrlsFromRouterOutput,
  buildStep1AiStudioRouterPrompt,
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

test("rrfFuseCandidates fuses lexical BM25F and vector Chamfer ranks and prioritizes bottlenecks in tutor intent", () => {
  const c1 = { it: { url: "u1", doc_id: "d1", date: "2026-12-01" }, bm: 15, chamfer: 0.45 };
  const c2 = { it: { url: "u2", doc_id: "d2", date: "2026-12-05" }, bm: 8, chamfer: 0.88 };
  const rankedLex = rrfFuseCandidates([c1, c2], false);
  assert.equal(rankedLex[0].it.doc_id, "d1");

  const rankedHybrid = rrfFuseCandidates([c1, c2], true);
  assert.equal(rankedHybrid[0].it.doc_id, "d2");

  const crushed = { it: { url: "uc", doc_id: "dc", date: "2026-12-02", outcome: "CRUSHED" }, bm: 12, chamfer: 0.7 };
  const bottleneck = { it: { url: "ub", doc_id: "db", date: "2026-12-01", outcome: "BOTTLENECK" }, bm: 12, chamfer: 0.7 };
  const tutorRanked = rrfFuseCandidates([crushed, bottleneck], true, { intent: "tutor" });
  assert.equal(tutorRanked[0].it.doc_id, "db");
});

test("conditional Flash-Lite HIGH final filter bypasses decisive matches and filters ambiguous borderline pools", () => {
  assert.equal(FINAL_FILTER_MODEL, "gemini-3.5-flash-lite");
  assert.equal(FINAL_FILTER_LEVEL, "HIGH");

  const decisive = [
    { it: { doc_id: "d1", part_idx: 1, title: "Exact Hit" }, bm: 22, chamfer: 0.86, rrf: 0.14 },
    { it: { doc_id: "d2", part_idx: 1, title: "Weak Hit" }, bm: 3, chamfer: 0.35, rrf: 0.04 },
  ];
  const skipRes = selectCandidatesForFinalFilter(decisive, { query: "exact hit", useVectors: true });
  assert.equal(skipRes.required, false);
  assert.equal(skipRes.reason, "decisive_top_match");

  const ambiguous = [
    { it: { doc_id: "d1", part_idx: 1, title: "CI Installments", archetypes: ["Installments"] }, bm: 11, chamfer: 0.56, rrf: 0.088 },
    { it: { doc_id: "d2", part_idx: 1, title: "SI Rate Trap", outcome: "BOTTLENECK", summary: "Trap when rate halves" }, bm: 10.5, chamfer: 0.55, rrf: 0.085 },
    { it: { doc_id: "d3", part_idx: 1, title: "Unrelated DI", summary: "Bar graph percentage" }, bm: 9.8, chamfer: 0.42, rrf: 0.079 },
  ];
  const needRes = selectCandidatesForFinalFilter(ambiguous, { query: "compound vs simple interest trap", useVectors: true });
  assert.equal(needRes.required, true);
  assert.equal(needRes.borderline.length, 3);

  const payload = buildFinalFilterPayload("compound vs simple interest trap", needRes.borderline, { intent: "tutor" });
  assert.ok(payload.prompt.includes("d2#1"));
  assert.ok(Array.isArray(payload.responseSchema.required));

  const reranked = applyFinalFilterVerdicts(ambiguous, {
    keep_ids: ["d2#1", "d1#1"],
    drop_ids: ["d3#1"],
    reason: "d2 directly targets interest trap; d3 is DI noise",
  });
  assert.equal(reranked.length, 2);
  assert.equal(reranked[0].it.doc_id, "d2");
  assert.equal(reranked[0].llmVerified, true);
});

test("sliceAnchorBlock preserves matching problem blocks and shifts cleanly within maxChars", () => {
  const md = [
    "# Intro Overview\nGeneral notes about topic setup.\n",
    "Q1. Basic percentage drill.\nAnswer: 20%",
    "Q2. Seller marks goods 40% above CP with commission >20k slab.\nUser Trap: Assumed x=100 linearly.\nModel Thought Shift: Split fixed base from variable commission.\nAnswer: 18%",
    "Q3. Pipe A and Pipe B cistern problem.\nAnswer: 12 hrs",
  ].join("\n\n");
  const slice = sliceAnchorBlock(md, "commission slab >20k thought shift", 260);
  assert.ok(slice.includes("Q2."));
  assert.ok(slice.includes("Model Thought Shift"));
  assert.ok(slice.length <= 260);
});

test("AI Studio 2-branch export, router URL extractor, and Step-1 Flash-Lite schema builder", () => {
  assert.ok(AI_STUDIO_SIDX_PROMPT.includes("BRANCH A"));
  assert.ok(AI_STUDIO_SIDX_PROMPT.includes("BRANCH B"));
  assert.ok(AI_STUDIO_SIDX_PROMPT.includes("Out:BOTTLENECK"));

  const sidxTxt = buildAiStudioPromptExport({
    urls: ["https://example.com/sidx/root.md"],
    mode: "sidx",
    question: "preferable than trap",
  });
  assert.ok(sidxTxt.includes("https://example.com/sidx/root.md"));
  assert.ok(sidxTxt.includes("Question: preferable than trap"));

  const smartTxt = buildAiStudioPromptExport({
    urls: ["https://example.com/l1.md", "https://example.com/l1.md", "https://example.com/l3.md"],
    mode: "smart_bundle",
    question: "Why no than after preferable?",
    topicTitle: "Adjectives",
    outcomesSummary: "BOTTLENECK",
  });
  assert.equal(smartTxt.match(/https:\/\/example\.com\/l1\.md/g)?.length, 1);
  assert.ok(smartTxt.includes("[COGNITIVE SIGNALS: BOTTLENECK]"));

  const parsedUrls = extractUrlsFromRouterOutput(
    "```text\nU2 and https://raw.githubusercontent.com/u/r/main/a.md)\n```",
    ["https://raw.githubusercontent.com/u/r/main/u1.md", "https://raw.githubusercontent.com/u/r/main/u2.md"]
  );
  assert.deepEqual(parsedUrls, [
    "https://raw.githubusercontent.com/u/r/main/a.md",
    "https://raw.githubusercontent.com/u/r/main/u2.md",
  ]);

  const step1 = buildStep1AiStudioRouterPrompt({
    question: "preferable trap",
    rootCatalogText: "[CATALOG]\n- U1 | [english] Adjectives | Out:BOTTLENECK",
    candidateFallback: [{ it: { url: "https://example.com/adj.md", subject: "english", title: "Adjectives", outcome: "BOTTLENECK", archetypes: ["Latinate 'to'"] } }],
  });
  assert.ok(step1.prompt.includes("MINI SEARCH CATALOG"));
  assert.ok(step1.prompt.includes("Out:BOTTLENECK"));
  assert.deepEqual(step1.responseSchema.required, ["branch", "urls", "reason"]);
});


