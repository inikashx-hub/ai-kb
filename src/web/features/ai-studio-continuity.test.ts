import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_STUDIO_MAX_HOT_CORE_PARTS,
  AI_STUDIO_SETUP_CHECKLIST,
  AI_STUDIO_URL_CONTEXT_MAX,
  buildAiStudioContinuityPreview,
  buildAiStudioSystemInstructionsTemplate,
  buildContinuityUrls,
  buildMockAttemptHeader,
  buildSessionCloseoutPrompt,
  resolveSidxShard,
  resolveSidxShards,
} from "./ai-studio-continuity";
import {
  buildStep1AiStudioRouterPrompt,
  evaluateCragRouteGate,
} from "../../research/data/search/cdu-grounding";

const REAL_QUICK = {
  sidx_root: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/root.md",
  core_plus_recent: [
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md",
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent.md",
  ],
};

const REAL_SHARDS = [
  { label: "Core Semantic", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-core-semantic.md" },
  { label: "General Awareness", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness.md" },
  { label: "English", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-english.md" },
];

test("resolveSidxShard matches real build-kb.py label/url shards and skips all-study", () => {
  assert.equal(resolveSidxShard(REAL_SHARDS, "all-study"), null);
  assert.equal(
    resolveSidxShard(REAL_SHARDS, "general-awareness")?.url,
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness.md"
  );
  assert.equal(
    resolveSidxShard(REAL_SHARDS, "english")?.label,
    "English"
  );
  assert.equal(
    resolveSidxShard([{ subject: "quant", label: "Quant DI", url: "https://example.com/sidx/q.md" }], "quant")?.url,
    "https://example.com/sidx/q.md"
  );
});

test("buildContinuityUrls places hot-core at primacy, hot-recent/shard in middle, sidx/root at recency", () => {
  const urls = buildContinuityUrls({
    quick: REAL_QUICK,
    shardUrl: REAL_SHARDS[2].url,
    topicUrls: [
      "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/english/adjectives/mastery-sbi-po-english-adjectives-p1.md",
      "javascript:alert(1)",
      REAL_QUICK.core_plus_recent[0],
    ],
    includeCatalog: true,
    maxUrls: 12,
  });

  assert.equal(urls[0], REAL_QUICK.core_plus_recent[0]);
  assert.equal(urls[1], REAL_QUICK.core_plus_recent[1]);
  assert.equal(urls[2], REAL_SHARDS[2].url);
  assert.equal(urls[urls.length - 1], REAL_QUICK.sidx_root);
  assert.equal(urls.filter(u => u === REAL_QUICK.core_plus_recent[0]).length, 1);
  assert.equal(urls.some(u => u.startsWith("javascript:")), false);
});

test("buildContinuityUrls enforces Google AI Studio 20-URL ceiling", () => {
  const many = Array.from({ length: 30 }, (_, i) => `https://example.com/part-${i + 1}.md`);
  const urls = buildContinuityUrls({ quick: REAL_QUICK, topicUrls: many, maxUrls: 25 });
  assert.equal(urls.length, AI_STUDIO_URL_CONTEXT_MAX);
  assert.equal(urls[0], REAL_QUICK.core_plus_recent[0]);
  assert.equal(urls[urls.length - 1], REAL_QUICK.sidx_root);
});

test("buildContinuityUrls preserves multi-part hot-core and hot-recent bundles in order", () => {
  const urls = buildContinuityUrls({
    quick: {
      sidx_root: REAL_QUICK.sidx_root,
      core_plus_recent: [
        "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core-p3.md",
        "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md",
        "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core-p2.md",
        "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent-p2.md",
        "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent.md",
      ],
    },
    includeCatalog: true,
    maxUrls: 12,
  });

  assert.deepEqual(urls, [
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md",
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core-p2.md",
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core-p3.md",
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent.md",
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent-p2.md",
    REAL_QUICK.sidx_root,
  ]);
});

test("resolveSidxShards matches split cat-<subject>-pN.md shards and preview caps extreme hot-core overflow", () => {
  const splitShards = [
    { label: "General Awareness (Part 2)", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness-p2.md" },
    { label: "General Awareness (Part 1)", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness-p1.md" },
    { label: "English", url: "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-english.md" },
  ];
  assert.deepEqual(
    resolveSidxShards(splitShards, "general-awareness").map(s => s.url),
    [
      "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness-p1.md",
      "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness-p2.md",
    ]
  );

  const manyCore = [
    "https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md",
    ...Array.from({ length: 5 }, (_, i) => `https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core-p${i + 2}.md`),
    REAL_QUICK.core_plus_recent[1],
  ];
  const preview = buildAiStudioContinuityPreview({
    mode: "continuity",
    quick: { sidx_root: REAL_QUICK.sidx_root, core_plus_recent: manyCore },
    shards: splitShards,
    subject: "general-awareness",
    maxUrls: 12,
  });

  const coreCount = preview.urls.filter(u => /hot[-_]?core/.test(u)).length;
  assert.equal(coreCount, AI_STUDIO_MAX_HOT_CORE_PARTS);
  assert.equal(preview.includesRecent, true);
  assert.equal(preview.includesCatalog, true);
  assert.equal(preview.urls.some(u => u.includes("cat-general-awareness-p1.md")), true);
  assert.equal(preview.urls.some(u => u.includes("cat-general-awareness-p2.md")), true);
  assert.match(preview.rolloverWarning, /capped at 4/);
  assert.match(preview.promptText, /# OVERFLOW:/);
  assert.match(preview.promptText, /L1 Mastery/);
});

test("continuity preview includes proactive starter, closeout delta prompt, and 60k-80k rollover rule", () => {
  const preview = buildAiStudioContinuityPreview({
    mode: "continuity",
    quick: REAL_QUICK,
    shards: REAL_SHARDS,
    subject: "english",
    maxUrls: 12,
  });

  assert.equal(preview.kind, "continuity");
  assert.equal(preview.includesCore, true);
  assert.equal(preview.includesRecent, true);
  assert.equal(preview.includesCatalog, true);
  assert.equal(preview.matchedShardLabel, "English");
  assert.match(preview.promptText, /Two-Beat Blind Audit/);
  assert.match(preview.promptText, /60k-80k tokens/);
  assert.match(preview.promptText, /never wait until 500k tokens/);
  assert.match(preview.closeoutText, /ADD:/);
  assert.match(preview.closeoutText, /EDIT:/);
  assert.match(preview.closeoutText, /EVICT:/);
  assert.match(preview.closeoutText, /LINKS_TO:/);
  assert.match(preview.closeoutText, /VERIFIED\/DRAFT/);
  assert.match(preview.closeoutText, /SUPERSEDES:/);
  assert.match(preview.closeoutText, /CALIBRATION:/);
  assert.match(preview.closeoutText, /NEXT-SESSION KICKOFF:/);
  assert.match(preview.closeoutText, /NEXT DRILL:/);
  assert.equal(buildSessionCloseoutPrompt("Adjectives").includes("Focus on: Adjectives"), true);
  assert.equal(preview.setupChecklist.length, AI_STUDIO_SETUP_CHECKLIST.length);
  assert.match(preview.promptText, /State–Evidence Separation/);
  assert.match(preview.promptText, /\[STATE \| Open \| RecurringTrap \| Done\]/);
  assert.match(preview.promptText, /150k-250k if clean\/pruned/);
});

test("buildAiStudioSystemInstructionsTemplate and buildMockAttemptHeader cover official Playground controls", () => {
  const sys = buildAiStudioSystemInstructionsTemplate();
  assert.match(sys, /Two-Beat Blind Audit/);
  assert.match(sys, /MODE: ATTEMPT \| BET: SOLVE\/50-50\/SKIP/);
  assert.match(sys, /Just-in-Time Trigger Flash/);
  assert.match(sys, /Code execution/);
  assert.match(sys, /\[VERIFIED\]/);
  assert.match(sys, /\[DRAFT\]/);
  assert.match(sys, /\[SUPERSEDES: <old>\]/);
  assert.match(sys, /\[STATE \| Open:/);
  assert.match(sys, /Sleep-Time Rollover/);

  assert.equal(
    buildMockAttemptHeader("ATTEMPT", "50-50"),
    "MODE: ATTEMPT | BET: 50-50\n[Paste mock question + your raw thought process below]"
  );
  assert.equal(
    buildMockAttemptHeader("REVEAL", "SKIP").startsWith("MODE: REVEAL | BET: SKIP"),
    true
  );
});

test("buildStep1AiStudioRouterPrompt resolves multi-URL candidates missing a direct url field", () => {
  const out = buildStep1AiStudioRouterPrompt({
    question: "adjectives trap",
    candidateFallback: [
      {
        title: "Adjectives Pack",
        subject: "english",
        kind: "pack",
        urls: ["https://example.com/english/adjectives-p1.md"],
      },
      {
        title: "RBI Topic",
        subject: "general-awareness",
        kind: "topic",
        l1_url: "https://example.com/ga/rbi-l1.md",
      },
    ],
  });

  assert.deepEqual(out.knownUrls, [
    "https://example.com/english/adjectives-p1.md",
    "https://example.com/ga/rbi-l1.md",
  ]);
  assert.equal(out.idToUrl.U1, "https://example.com/english/adjectives-p1.md");
  assert.equal(out.idToUrl.U2, "https://example.com/ga/rbi-l1.md");
});

test("evaluateCragRouteGate treats same-topic L1/L2/L3 ties as confident but keeps cross-topic ties ambiguous", () => {
  const sameTopic = evaluateCragRouteGate(
    [
      { title: "Adjectives L2 Digest", topicKey: "sbi-po/english/adjectives", score: 8 },
      { title: "Adjectives Subtopic", topicKey: "sbi-po/english/adjectives", score: 8 },
      { title: "Adjectives Topic", topicKey: "sbi-po/english/adjectives", score: 7 },
      { title: "Distilled All", topicKey: "", score: 2 },
    ],
    "adjectives",
    ["adjectives"]
  );
  assert.equal(sameTopic.state, "correct");
  assert.equal(sameTopic.mode, "smart_bundle");

  const crossTopic = evaluateCragRouteGate(
    [
      { title: "PSL Agri", topicKey: "sbi-po/ga/psl-agri", score: 10 },
      { title: "PSL MSME", topicKey: "sbi-po/ga/psl-msme", score: 9.6 },
    ],
    "psl",
    ["psl"]
  );
  assert.equal(crossTopic.state, "ambiguous");
  assert.equal(crossTopic.mode, "sidx");
});
