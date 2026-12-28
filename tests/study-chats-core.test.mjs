import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  STUDY_CHAT_VEC_DIM,
  buildFts5MatchQuery,
  buildStudyChatSnippet,
  chunkStudyThreadForSearch,
  computeStudyChatHash,
  createStudyChatSqlStore,
  decodeFloat32VecBlob,
  encodeFloat32VecBlob,
  inferStudyChatOrganization,
  normalizeChatOrganization,
  normalizeChatTags,
  searchStudyChatsHybrid,
} from "../web/lib/study-chats-core.mjs";

function makeNodeSqliteAdapter(db) {
  return {
    exec: (sql) => db.exec(sql),
    all: (sql, ...params) => db.prepare(sql).all(...params),
    get: (sql, ...params) => db.prepare(sql).get(...params) || null,
    run: (sql, ...params) => db.prepare(sql).run(...params),
  };
}

function makeUnitVec(hotIndices = []) {
  const vec = new Float32Array(STUDY_CHAT_VEC_DIM);
  for (const idx of hotIndices) {
    vec[((idx % STUDY_CHAT_VEC_DIM) + STUDY_CHAT_VEC_DIM) % STUDY_CHAT_VEC_DIM] = 1;
  }
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  return vec;
}

test("study-chats-core: normalizes tags, infers subject/folder/error tags from [TRACK] & titles", () => {
  assert.deepEqual(
    normalizeChatTags("  #Ratio-Trap,  Mistake Bank ; ratio-trap, P&L Revision  "),
    ["ratio-trap", "mistake-bank", "pl-revision"]
  );

  const inferredQuant = inferStudyChatOrganization({
    title: "Evening Practice Drill",
    topicScope: "Mixtures & Ratios",
    nodes: [
      { id: "n1", role: "user", text: "Solve milk and water vessel replacement." },
      {
        id: "n2",
        role: "model",
        text: "Watch out for the final ratio.\n[TRACK | subject: Quant | topic: Ratios | error: base-mismatch]",
      },
    ],
  });
  assert.equal(inferredQuant.subject, "Quant");
  assert.equal(inferredQuant.folder, "Ratios");
  assert.deepEqual(inferredQuant.tags, ["base-mismatch"]);

  const org = normalizeChatOrganization(
    { folder: "RBI Policy", tags: ["monetary", "repo-rate"], archived: true, notes: "Check SDF floor" },
    { id: "t1", title: "RBI MPC Notes", pinned: true }
  );
  assert.equal(org.subject, "GA");
  assert.equal(org.folder, "RBI Policy");
  assert.deepEqual(org.tags, ["monetary", "repo-rate"]);
  assert.equal(org.archived, true);
  assert.equal(org.pinned, true);
  assert.equal(org.notes, "Check SDF floor");
});

test("study-chats-core: chunks branch-ordered turns and side messages cleanly", () => {
  const thread = {
    id: "w_chunk_1",
    title: "Ratio & Replacement",
    updatedAt: "2026-12-13",
    activeRootId: "u1",
    org: { subject: "Quant", folder: "Mixtures", tags: ["ratio-trap"] },
    nodes: [
      { id: "u1", role: "user", text: "Why use remaining fraction k instead of removed?", activeChildId: "m1" },
      { id: "m1", role: "model", text: "Because remaining concentration scales multiplicatively: (1 - x/V)^n.", activeChildId: "u2" },
      { id: "m_alt", role: "model", text: "Inactive branch note." },
      { id: "u2", role: "user", text: "Got it. Any denominator trap?" },
    ],
    sideMessages: [{ id: "s1", role: "model", text: "Btw: always verify total volume after second pour." }],
  };

  const chunks = chunkStudyThreadForSearch(thread, { maxChunkChars: 420 });
  assert.ok(chunks.length >= 1);
  assert.equal(chunks[0].subject, "Quant");
  assert.equal(chunks[0].folder, "Mixtures");
  assert.equal(chunks[0].turnCount, 4);
  const fullJoined = chunks.map(c => c.bodyText).join("\n");
  assert.match(fullJoined, /multiplicatively/);
  assert.match(fullJoined, /second pour/);

  const emptyChunks = chunkStudyThreadForSearch({
    id: "w_empty",
    title: "Circular Seating Plan",
    org: { subject: "Reasoning", folder: "Seating", notes: "Facing inside vs outside check" },
    nodes: [],
  });
  assert.equal(emptyChunks.length, 1);
  assert.match(emptyChunks[0].bodyText, /Facing inside vs outside/);

  assert.notEqual(
    computeStudyChatHash(thread, { subject: "Quant", folder: "Mixtures", tags: ["a"], archived: false, pinned: false, notes: "" }),
    computeStudyChatHash(thread, { subject: "Quant", folder: "Mixtures", tags: ["a"], archived: true, pinned: false, notes: "" })
  );
});

test("study-chats-core: Float32 vector round-trip & FTS5 synonym query formatting", () => {
  const original = makeUnitVec([3, 19, 128, 255]);
  const blob = encodeFloat32VecBlob(original);
  assert.equal(blob.byteLength, STUDY_CHAT_VEC_DIM * 4);
  const decoded = decodeFloat32VecBlob(blob);
  assert.equal(decoded.length, STUDY_CHAT_VEC_DIM);
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(decoded[i] - original[i]) < 1e-6);
  }

  const ftsQuery = buildFts5MatchQuery("p&l trap");
  assert.match(ftsQuery, /"profit"\*/);
  assert.match(ftsQuery, /"discount"\*/);

  const snip = buildStudyChatSnippet(
    "Long opening sentence about geometry and triangles before discussing the exact weighted average allegation formula used in SBI PO Prelims.",
    "allegation",
    115
  );
  assert.match(snip, /allegation/i);
});

test("study-chats-core: hybrid search fuses BM25F + 256-dim Chamfer vectors and supports dual-order Filter", async () => {
  const chunks = [
    ...chunkStudyThreadForSearch({
      id: "th_profit",
      title: "Successive Markup & Discount",
      org: { subject: "Quant", folder: "Profit & Loss", tags: ["p-l"], pinned: false, archived: false },
      nodes: [
        { id: "n1", role: "user", text: "How do markup percentage and discount percentage combine?" },
        { id: "n2", role: "model", text: "Net profit = M - D - (M*D)/100 when cost price base is 100." },
      ],
    }),
    ...chunkStudyThreadForSearch({
      id: "th_vector_match",
      title: "Commercial Arithmetic Drill",
      org: { subject: "Quant", folder: "Arithmetic", tags: ["high-yield"], pinned: true, archived: true },
      nodes: [
        { id: "n1", role: "user", text: "Why does dishonest trader weight cheat change effective gain?" },
        { id: "n2", role: "model", text: "Selling 800g instead of 1000g gives 25% extra margin regardless of tag price." },
      ],
    }),
  ];

  const chunkVecsMap = new Map([
    ["th_profit#chunk-0", makeUnitVec([1, 2, 3])],
    ["th_vector_match#chunk-0", makeUnitVec([42, 77, 109])],
  ]);

  // Pure semantic match on th_vector_match even with zero lexical overlap in query
  const semOut = await searchStudyChatsHybrid({
    query: "deceptive balance weights",
    chunks,
    chunkVecsMap,
    queryVecs: [makeUnitVec([42, 77, 109])],
    archivedFilter: "all",
    topK: 5,
  });
  assert.equal(semOut.hasVecs, true);
  assert.equal(semOut.retrievalLabel, "MUVERA + BM25F + RRF");
  assert.equal(semOut.hits[0].threadId, "th_vector_match");
  assert.ok(semOut.hits[0].chamfer > 0.99);

  // Scoped archivedFilter = "active" excludes archived thread
  const activeOnly = await searchStudyChatsHybrid({
    query: "profit discount markup",
    chunks,
    chunkVecsMap,
    queryVecs: [makeUnitVec([42, 77, 109])],
    archivedFilter: "active",
  });
  assert.equal(activeOnly.hits.length, 1);
  assert.equal(activeOnly.hits[0].threadId, "th_profit");

  // Decisive match skips unnecessary Flash-Lite call
  const decisiveOut = await searchStudyChatsHybrid({
    query: "profit discount markup",
    chunks,
    chunkVecsMap,
    queryVecs: [makeUnitVec([1, 2, 3])],
    filterEnabled: true,
    filterCandidates: async () => {
      throw new Error("Should not invoke Flash-Lite on decisive top match");
    },
  });
  assert.equal(decisiveOut.filterInfo.used, false);
  assert.equal(decisiveOut.hits[0].threadId, "th_profit");

  // Borderline close candidates invoke dual-order Flash-Lite reranker
  const tieChunks = [
    ...chunkStudyThreadForSearch({
      id: "th_tie_a",
      title: "Ratio Profit Drill A",
      nodes: [{ id: "u1", role: "user", text: "Profit margin discount percentage drill A." }],
    }),
    ...chunkStudyThreadForSearch({
      id: "th_tie_b",
      title: "Ratio Profit Drill B",
      nodes: [{ id: "u1", role: "user", text: "Profit margin discount percentage drill B." }],
    }),
  ];
  const filteredOut = await searchStudyChatsHybrid({
    query: "profit margin discount",
    chunks: tieChunks,
    filterEnabled: true,
    filterCandidates: async ({ dual }) => {
      assert.ok(Array.isArray(dual.candidateIds) && dual.candidateIds.length === 2);
      const keepId = dual.candidateIds.find(id => id.includes("th_tie_b"));
      const dropId = dual.candidateIds.find(id => id.includes("th_tie_a"));
      return {
        forward: {
          keep_ids: [keepId],
          drop_ids: [dropId],
          reason: "Direct profit formula",
        },
        reverse: {
          keep_ids: [keepId],
          drop_ids: [dropId],
          reason: "Direct profit formula",
        },
      };
    },
  });
  assert.equal(filteredOut.filterInfo.used, true);
  assert.equal(filteredOut.hits[0].threadId, "th_tie_b");
  assert.equal(filteredOut.hits[0].llmVerified, true);
});

test("study-chats-core: SQLite store persists >30 threads, FTS5 search, vectors, organizeChat & deleteChat", async () => {
  const db = new DatabaseSync(":memory:");
  const store = createStudyChatSqlStore({ sql: makeNodeSqliteAdapter(db), supportsFts5: true });
  store.ensureSchema();

  const bulkThreads = Array.from({ length: 32 }, (_, i) => ({
    id: `w_bulk_${i}`,
    title: i === 5 ? "Repo Rate & SDF Corridor" : `Practice Thread ${i}`,
    role: "worker",
    status: "idle",
    updatedAt: `2026-12-${String((i % 28) + 1).padStart(2, "0")}`,
    org: {
      subject: i === 5 ? "GA" : "Quant",
      folder: i === 5 ? "RBI Monetary Policy" : "General Drill",
      tags: i === 5 ? ["rbi", "laf"] : ["drill"],
      archived: i === 5,
      pinned: i === 5,
    },
    nodes: [
      {
        id: "u1",
        role: "user",
        text: i === 5 ? "Explain Standing Deposit Facility floor rate vs MSF ceiling." : `Solve practice question set ${i}.`,
      },
      {
        id: "m1",
        role: "model",
        text: i === 5 ? "SDF absorbs uncollateralized liquidity under LAF without SLR securities." : `Worked steps for set ${i}.`,
      },
    ],
  }));

  const upOut = store.upsertThreads(bulkThreads);
  assert.equal(upOut.upserted, 32);
  assert.equal(upOut.ftsAvailable, true);

  // Organize & update notes on a chat
  const organized = store.organizeChat("w_bulk_2", {
    title: "Updated Speed Math Tricks",
    subject: "Quant",
    folder: "Speed Math",
    tags: ["approximation", "bodmas"],
    archived: true,
    notes: "Round denominators to nearest 5% first",
  });
  assert.equal(organized.org.folder, "Speed Math");
  assert.equal(organized.org.archived, true);

  // Faceted list
  const archivedOnly = store.listChats({ archivedFilter: "archived" });
  assert.equal(archivedOnly.counts.total, 32);
  assert.equal(archivedOnly.counts.archived, 2);
  assert.deepEqual(archivedOnly.chats.map(c => c.threadId).sort(), ["w_bulk_2", "w_bulk_5"]);

  // Save vector & test FTS5 + vector retrieval on archived thread
  const unembedded = store.getUnembeddedChunks(10);
  assert.ok(unembedded.length >= 2);
  store.saveChunkVector("w_bulk_5#chunk-0", makeUnitVec([9, 18, 27]));

  const cand = store.getCandidateChunksForSearch({
    query: "Standing Deposit Facility",
    archivedFilter: "archived",
  });
  assert.equal(cand.chunks.some(c => c.threadId === "w_bulk_5"), true);
  assert.ok(cand.chunkVecsMap.has("w_bulk_5#chunk-0"));
  const archSearch = await searchStudyChatsHybrid({
    query: "Standing Deposit Facility",
    chunks: cand.chunks,
    chunkVecsMap: cand.chunkVecsMap,
    queryVecs: [makeUnitVec([9, 18, 27])],
    archivedFilter: "archived",
  });
  assert.equal(archSearch.hits.length, 1);
  assert.equal(archSearch.hits[0].threadId, "w_bulk_5");

  const stats = store.getStats();
  assert.equal(stats.totalChats, 32);
  assert.equal(stats.embeddedChunks, 1);
  assert.equal(stats.ftsAvailable, true);

  // Delete chat cleans study_chats, chunks, and FTS5 rows
  assert.equal(store.deleteChat("w_bulk_2"), true);
  assert.equal(store.getChatById("w_bulk_2"), null);
  assert.equal(store.getStats().totalChats, 31);
  db.close();
});

test("study-chats-core: PermART MVCC provides linearizable search snapshots, delta log, consolidation & restart hydration", () => {
  const db = new DatabaseSync(":memory:");
  const store = createStudyChatSqlStore({ sql: makeNodeSqliteAdapter(db), supportsFts5: true });
  store.ensureSchema();

  store.upsertThreads([
    {
      id: "mvcc_th_1",
      title: "Basel III LCR Rules",
      org: { subject: "GA", folder: "Banking", tags: ["basel"] },
      nodes: [
        { id: "u1", role: "user", text: "What is minimum LCR requirement?" },
        { id: "m1", role: "model", text: "HQLA divided by 30-day net cash outflows must be at least 100%." },
      ],
    },
    {
      id: "mvcc_th_2",
      title: "Time & Work Efficiency",
      org: { subject: "Quant", folder: "Arithmetic", tags: ["efficiency"] },
      nodes: [
        { id: "u1", role: "user", text: "Compare pipe filling and leak drain." },
        { id: "m1", role: "model", text: "Subtract negative leak efficiency from inlet rate." },
      ],
    },
  ]);

  const snapBefore = store.beginSearchSnapshot();
  const epochBefore = snapBefore.version;
  assert.ok(epochBefore >= 1);

  // Concurrently add thread 3, embed thread 1, and delete thread 2 while snapBefore is pinned
  store.upsertThreads([
    {
      id: "mvcc_th_3",
      title: "Circular Arrangement Inside/Outside",
      org: { subject: "Reasoning", folder: "Puzzles", tags: ["seating"] },
      nodes: [{ id: "u1", role: "user", text: "Track left/right reversals for center vs outward." }],
    },
  ]);
  store.saveChunkVector("mvcc_th_1#chunk-0", makeUnitVec([4, 15, 92]));
  store.deleteChat("mvcc_th_2");

  // Pinned snapshot still sees mvcc_th_2 and does NOT see mvcc_th_3 or thread 1 vector
  const viewBefore = store.getCandidateChunksForSearch({ snapshot: snapBefore });
  assert.equal(viewBefore.mvccEpoch, epochBefore);
  assert.equal(viewBefore.chunks.some(c => c.threadId === "mvcc_th_2"), true);
  assert.equal(viewBefore.chunks.some(c => c.threadId === "mvcc_th_3"), false);
  assert.equal(viewBefore.chunkVecsMap.has("mvcc_th_1#chunk-0"), false);

  // Fresh latest snapshot observes mvcc_th_3, thread 1 vector, and deletion of mvcc_th_2
  const snapAfter = store.beginSearchSnapshot();
  const viewAfter = store.getCandidateChunksForSearch({ snapshot: snapAfter });
  assert.equal(viewAfter.chunks.some(c => c.threadId === "mvcc_th_2"), false);
  assert.equal(viewAfter.chunks.some(c => c.threadId === "mvcc_th_3"), true);
  assert.equal(viewAfter.chunkVecsMap.has("mvcc_th_1#chunk-0"), true);

  const deltaLog = store.getDeltaLogSince(epochBefore, 20);
  assert.ok(deltaLog.length >= 3);
  assert.equal(deltaLog.some(r => r.thread_id === "mvcc_th_3" && r.op === "upsert"), true);
  assert.equal(deltaLog.some(r => r.thread_id === "mvcc_th_1" && r.op === "vector_upsert"), true);
  assert.equal(deltaLog.some(r => r.thread_id === "mvcc_th_2" && r.op === "delete"), true);

  snapBefore.release();
  snapAfter.release();

  const cons = store.consolidateMvcc({ pruneOldEpochs: true });
  assert.ok(cons.epoch >= epochBefore);
  assert.equal(store.getMvccStats().bufferedDeltas, 0);

  // Re-opening store over persisted SQLite cleanly hydrates ART from study_chat_chunks
  const reopened = createStudyChatSqlStore({ sql: makeNodeSqliteAdapter(db), supportsFts5: true });
  const snapReopened = reopened.beginSearchSnapshot();
  const viewReopened = reopened.getCandidateChunksForSearch({ snapshot: snapReopened });
  assert.equal(viewReopened.chunks.some(c => c.threadId === "mvcc_th_1"), true);
  assert.equal(viewReopened.chunks.some(c => c.threadId === "mvcc_th_3"), true);
  assert.equal(viewReopened.chunkVecsMap.has("mvcc_th_1#chunk-0"), true);
  snapReopened.release();

  db.close();
});

test("study-chats-core: MVCC snapshot search filters metadata before applying result cap", () => {
  const db = new DatabaseSync(":memory:");
  const store = createStudyChatSqlStore({ sql: makeNodeSqliteAdapter(db), supportsFts5: false });
  store.upsertThreads([
    {
      id: "mvcc-old-quant",
      title: "Old Quant Thread",
      org: { subject: "Quant", folder: "Arithmetic", tags: ["alligation"] },
      nodes: [{ id: "oq", role: "user", text: "Alligation weighted mean" }],
    },
    ...Array.from({ length: 245 }, (_, i) => ({
      id: `a-noise-${String(i).padStart(3, "0")}`,
      title: `GA Noise ${i}`,
      org: { subject: "GA", folder: "Banking", tags: [] },
      nodes: [{ id: `n-${i}`, role: "user", text: `RBI news ${i}` }],
    })),
  ]);
  const snap = store.beginSearchSnapshot();
  const res = store.getCandidateChunksForSearch({
    query: "Alligation",
    subject: "Quant",
    ftsLimit: 100,
    fallbackLimit: 100,
    snapshot: snap,
  });
  snap.release();
  assert.equal(res.chunks.length, 1);
  assert.equal(res.chunks[0].threadId, "mvcc-old-quant");
  db.close();
});

test("Phase 10 TRL-3 P2/P3: preserves Unicode tags, avoids lone UTF-16 surrogates when chunking, and guards [TRACK] metadata against prototype pollution", () => {
  assert.deepEqual(normalizeChatTags(["ब्याज", "मौद्रिक नीति", "RBI"]), [
    "ब्याज",
    "मौद्रिक-नीति",
    "rbi",
  ]);

  const emoji = "😀";
  const prefix = "User: ";
  const body = `${"a".repeat(400 - prefix.length - 1)}${emoji} tail text`;
  const chunks = chunkStudyThreadForSearch(
    {
      id: "w_emoji",
      title: "Surrogate Split Check",
      nodes: [{ id: "n1", role: "user", text: body }],
    },
    { maxChunkChars: 400, overlapChars: 0 }
  );
  assert.ok(chunks.length >= 2);
  for (const ch of chunks) {
    assert.equal(ch.bodyText, ch.bodyText.toWellFormed());
  }

  const org = inferStudyChatOrganization({
    title: "Prototype Guard Check",
    nodes: [
      {
        id: "m1",
        role: "model",
        text: "[TRACK | constructor: polluted | __proto__: bad | subject: Quant | topic: Ratios | error: base-shift]",
      },
    ],
  });
  assert.equal(org.subject, "Quant");
  assert.equal(org.folder, "Ratios");
  assert.deepEqual(org.tags, ["base-shift"]);
  assert.equal(({}).polluted, undefined);
});



