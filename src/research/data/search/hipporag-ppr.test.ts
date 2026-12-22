import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBipartiteEntityPassageGraph,
  classifyHippoQueryMode,
  extractSeedEntitiesFromInputs,
  normalizeHippoEntityTerm,
  runHippoRagPpr,
} from "./hipporag-ppr.js";
import { expandStage1GraphHops, runHybridSearchPipeline } from "./pipeline.js";

test("normalizeHippoEntityTerm preserves banking codes and drops stopwords", () => {
  assert.equal(normalizeHippoEntityTerm("Repo_Rate"), "repo-rate");
  assert.equal(normalizeHippoEntityTerm("Basel III"), "basel-iii");
  assert.equal(normalizeHippoEntityTerm("SDF"), "sdf");
  assert.equal(normalizeHippoEntityTerm("Section 45ZB"), "section-45zb");
  assert.equal(normalizeHippoEntityTerm("the"), "");
  assert.equal(normalizeHippoEntityTerm("banking"), "");
  assert.equal(normalizeHippoEntityTerm("x"), "");
});

test("classifyHippoQueryMode separates exact factual lookup from multi-hop Mains/Descriptive queries", () => {
  assert.equal(
    classifyHippoQueryMode({
      query: "What is the current Repo Rate?",
      seedEntities: ["repo-rate"],
    }),
    "exact_lookup"
  );
  assert.equal(
    classifyHippoQueryMode({
      query: "How does RBI repo rate affect bank NIM, PSL lending, and Basel III CRAR? Explain for Mains descriptive essay.",
      seedEntities: ["rbi", "repo-rate", "psl", "basel-iii"],
    }),
    "multi_hop"
  );
  assert.equal(
    classifyHippoQueryMode({
      query: "monetary policy liquidity",
      intent: "descriptive",
      seedEntities: ["monetary-policy"],
    }),
    "multi_hop"
  );
});

test("extractSeedEntitiesFromInputs merges PromptPRF, explicit seeds, and banking phrases", () => {
  const seeds = extractSeedEntitiesFromInputs({
    seedEntities: ["Basel-III"],
    promptPrfEntities: ["RBI", "SDF", "PSL"],
    queryTokens: ["repo", "current"],
    rawQ: "how repo rate impacts financial inclusion",
  });
  const terms = seeds.map(s => s.term);
  assert.ok(terms.includes("basel-iii"));
  assert.ok(terms.includes("rbi"));
  assert.ok(terms.includes("sdf"));
  assert.ok(terms.includes("psl"));
  assert.ok(terms.includes("financial-inclusion"));
  assert.ok(!terms.includes("current"));
});

test("runHippoRagPpr propagates across RBI -> instrument -> Basel/PSL -> descriptive chains and converges", () => {
  const graph = buildBipartiteEntityPassageGraph({
    allTopics: [
      {
        topic_key: "sbi-po/ga/monetary-policy",
        title: "RBI Monetary Policy & Repo Rate",
        keywords: ["rbi", "mpc", "repo-rate", "sdf"],
      },
      {
        topic_key: "sbi-po/ga/basel-iii-crar",
        title: "Basel III CRAR & Capital Adequacy",
        keywords: ["basel-iii", "crar", "cet1", "lcr"],
      },
      {
        topic_key: "sbi-po/ga/psl-inclusion",
        title: "PSL Targets & Financial Inclusion Essay",
        keywords: ["psl", "anbc", "msme-credit", "financial-inclusion"],
      },
      {
        topic_key: "sbi-po/english/adjectives",
        title: "English Adjectives Grammar",
        keywords: ["adjective", "comparative", "superlative"],
      },
    ],
    includeDefaultChains: true,
  });

  const ppr = runHippoRagPpr({
    graph,
    seedEntities: ["repo-rate", "mpc"],
    seedPassages: ["t:sbi-po/ga/monetary-policy"],
    mode: "multi_hop",
    maxIterations: 40,
    tolerance: 1e-6,
  });

  assert.equal(ppr.meta.active, true);
  assert.equal(ppr.meta.converged, true);
  assert.ok(ppr.meta.multiHopCount >= 1);
  assert.ok(ppr.scoresByPassage["sbi-po/ga/monetary-policy"]?.pprScore > 0);
  // Multi-hop reach to Basel III and PSL despite zero direct keyword overlap with seedEntities
  assert.ok((ppr.scoresByPassage["sbi-po/ga/basel-iii-crar"]?.pprScore || 0) > 0);
  assert.ok((ppr.scoresByPassage["sbi-po/ga/psl-inclusion"]?.pprScore || 0) > 0);
  // Unrelated English grammar topic must stay near zero
  assert.equal(ppr.scoresByPassage["sbi-po/english/adjectives"]?.pprScore || 0, 0);
});

test("expandStage1GraphHops uses HippoRAG 2 PPR for multi-hop discovery while preserving exact lookup and curriculum gating", () => {
  const allTopics = [
    {
      topic_key: "sbi-po/ga/rbi-mpc",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "mains",
      title: "RBI MPC & Repo Corridor",
      keywords: ["rbi", "mpc", "repo-rate", "sdf"],
      idx_path: "idx/rbi.json",
    },
    {
      topic_key: "sbi-po/ga/basel-psl",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "mains",
      title: "Basel III CRAR & PSL Norms",
      keywords: ["basel-iii", "crar", "psl", "anbc"],
      idx_path: "idx/basel.json",
    },
    {
      topic_key: "sbi-po/ga/descriptive-inclusion",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "descriptive",
      title: "Mains Descriptive: Financial Inclusion & MSME Credit",
      keywords: ["financial-inclusion", "msme-credit", "cbdc"],
      idx_path: "idx/desc.json",
    },
    {
      topic_key: "sbi-po/ga/direct-neighbor",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "mains",
      title: "Static Headquarters List",
      keywords: ["headquarters", "static"],
      idx_path: "idx/static.json",
    },
    {
      topic_key: "upsc/econ/macro-essay",
      exam: "upsc",
      subject: "general-awareness",
      stage: "mains",
      title: "UPSC Macro Economics Essay",
      keywords: ["rbi", "basel-iii", "psl", "financial-inclusion"],
      idx_path: "idx/upsc.json",
    },
  ];

  // Static headquarters has a direct 1-hop topicGraph edge; basel-psl & descriptive-inclusion do NOT!
  const topicGraph = {
    "sbi-po/ga/rbi-mpc": [{ topic_key: "sbi-po/ga/direct-neighbor", score: 0.62, truss: 2, triangles: 0 }],
  };

  // 1. Multi-hop Mains Descriptive query seeded with PromptPRF entities
  const multi = expandStage1GraphHops({
    targetTopics: [allTopics[0]],
    targetGeneral: [],
    allTopics,
    generalShards: [],
    topicGraph,
    activeExam: "sbi-po",
    activeSearchSubj: "all-study",
    query: "How does RBI repo rate policy connect to Basel III CRAR, PSL targets, and financial inclusion descriptive essay?",
    promptPrfEntities: ["RBI", "repo-rate", "PSL"],
    maxHopTopics: 2,
    maxHopGeneral: 0,
  });

  assert.equal(multi.pprMeta.active, true);
  assert.equal(multi.pprMeta.mode, "multi_hop");
  assert.ok(
    multi.graphExpandedTopicKeys.includes("sbi-po/ga/basel-psl") ||
      multi.graphExpandedTopicKeys.includes("sbi-po/ga/descriptive-inclusion"),
    `Expected multi-hop banking topic to be expanded, got ${JSON.stringify(multi.graphExpandedTopicKeys)}`
  );
  // Pre-retrieval exam gate must prevent UPSC leakage
  assert.ok(!multi.graphExpandedTopicKeys.includes("upsc/econ/macro-essay"));
  // Interpretability reason mentions PPR
  const reasonHit = multi.graphExpandedTopicKeys
    .map(k => multi.graphEdgeReasons[k] || "")
    .some(r => /PPR \d+-hop/i.test(r));
  assert.equal(reasonHit, true);

  // 2. Exact factual lookup keeps direct 1-hop neighbor ahead without flooding speculative multi-hop topics
  const exact = expandStage1GraphHops({
    targetTopics: [allTopics[0]],
    targetGeneral: [],
    allTopics,
    generalShards: [],
    topicGraph,
    activeExam: "sbi-po",
    activeSearchSubj: "all-study",
    query: "What is the current repo rate?",
    promptPrfEntities: ["repo-rate"],
    maxHopTopics: 1,
    maxHopGeneral: 0,
  });
  assert.equal(exact.pprMeta.mode, "exact_lookup");
  assert.deepEqual(exact.graphExpandedTopicKeys, ["sbi-po/ga/direct-neighbor"]);

  // 3. Topic lock disables expansion completely
  const locked = expandStage1GraphHops({
    targetTopics: [allTopics[0]],
    allTopics,
    topicGraph,
    activeSearchTopicKey: "sbi-po/ga/rbi-mpc",
    promptPrfEntities: ["RBI", "repo-rate"],
  });
  assert.deepEqual(locked.graphExpandedTopicKeys, []);
  assert.equal(locked.pprMeta.active, false);
});

test("runHybridSearchPipeline exposes pprMeta and pulls multi-hop bipartite passages", async () => {
  const allTopics = [
    {
      topic_key: "sbi-po/ga/rbi-mpc",
      exam: "sbi-po",
      subject: "general-awareness",
      title: "RBI MPC & Repo Rate",
      keywords: ["rbi", "mpc", "repo-rate"],
      idx_path: "idx/rbi.json",
    },
    {
      topic_key: "sbi-po/ga/basel-psl",
      exam: "sbi-po",
      subject: "general-awareness",
      title: "Basel III & PSL Rules",
      keywords: ["basel-iii", "crar", "psl"],
      idx_path: "idx/basel.json",
    },
  ];
  const shardItems: Record<string, Array<Record<string, unknown>>> = {
    "idx/rbi.json": [
      { doc_id: "d1", url: "u1", title: "RBI MPC Policy", subject: "general-awareness", topic_key: "sbi-po/ga/rbi-mpc", summary: "Repo rate corridor decisions" },
    ],
    "idx/basel.json": [
      { doc_id: "d2", url: "u2", title: "Basel III & PSL Impact", subject: "general-awareness", topic_key: "sbi-po/ga/basel-psl", summary: "Capital adequacy and priority sector lending transmission" },
    ],
  };

  const out = await runHybridSearchPipeline(
    {
      query: "How does RBI repo rate affect banking liquidity and capital transmission?",
      promptPrfEntities: ["RBI", "repo-rate"],
      activeExam: "sbi-po",
      activeSearchSubj: "all-study",
      qbatEnabled: false,
      minTopics: 1,
      maxTopics: 1,
      maxHopTopics: 1,
      maxHopGeneral: 0,
      filterEnabled: false,
    },
    {
      loadBootstrap: async () => ({
        catalog: {
          topics: allTopics,
          general_shards: [],
          topic_graph: {},
          entity_passage_graph: {
            version: 1,
            entities: ["rbi", "repo-rate", "basel-iii", "psl"],
            passages: ["t:sbi-po/ga/rbi-mpc", "t:sbi-po/ga/basel-psl"],
            entity_to_passages: {
              rbi: [{ id: "t:sbi-po/ga/rbi-mpc", w: 0.95 }],
              "repo-rate": [{ id: "t:sbi-po/ga/rbi-mpc", w: 0.95 }],
              "basel-iii": [{ id: "t:sbi-po/ga/basel-psl", w: 0.92 }],
              psl: [{ id: "t:sbi-po/ga/basel-psl", w: 0.92 }],
            },
            passage_to_entities: {
              "t:sbi-po/ga/rbi-mpc": [
                { entity: "rbi", w: 0.95 },
                { entity: "repo-rate", w: 0.95 },
              ],
              "t:sbi-po/ga/basel-psl": [
                { entity: "basel-iii", w: 0.92 },
                { entity: "psl", w: 0.92 },
              ],
            },
          },
        },
      }),
      loadShards: async () => {},
      getShard: (p: string) => ({ items: shardItems[p] || [] }),
    }
  );

  assert.equal(out.pprMeta?.active, true);
  assert.equal(out.pprMeta?.mode, "multi_hop");
  assert.equal(out.graphTopicSet.has("sbi-po/ga/basel-psl"), true);
  assert.ok(out.pprScoresByKey["sbi-po/ga/basel-psl"] > 0);
});
