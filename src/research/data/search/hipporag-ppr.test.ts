import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBipartiteEntityPassageGraph,
  classifyHippoQueryMode,
  extractSeedEntitiesFromInputs,
  runHippoRagPpr,
} from "./hipporag-ppr.js";
import { expandStage1GraphHops, runHybridSearchPipeline } from "./pipeline.js";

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
      intent: "multi_hop",
      seedEntities: ["monetary-policy"],
    }),
    "multi_hop"
  );
  assert.equal(
    classifyHippoQueryMode({
      query: "monetary policy liquidity",
      intent: "synthesis",
      seedEntities: ["monetary-policy"],
    }),
    "multi_hop"
  );
});

test("extractSeedEntitiesFromInputs merges PromptPRF, explicit seeds, queryTokens, and rawQ fallback", () => {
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
  assert.ok(terms.includes("repo"));
  assert.ok(terms.includes("current"));

  const rawFallback = extractSeedEntitiesFromInputs({
    rawQ: "how repo-rate impacts financial-inclusion",
  });
  const rawTerms = rawFallback.map(s => s.term);
  assert.ok(rawTerms.includes("repo-rate"));
  assert.ok(rawTerms.includes("financial-inclusion"));
});

test("runHippoRagPpr propagates across RBI -> instrument -> Basel/PSL -> descriptive chains and converges", () => {
  const graph = buildBipartiteEntityPassageGraph({
    allTopics: [
      {
        topic_key: "sbi-po/ga/monetary-policy",
        title: "RBI Monetary Policy & Repo Rate",
        keywords: ["rbi", "mpc", "repo rate", "monetary policy", "npa"],
      },
      {
        topic_key: "sbi-po/ga/basel-iii-crar",
        title: "Basel III CRAR & Capital Adequacy",
        keywords: ["basel", "crar", "cet1", "lcr", "priority sector"],
      },
      {
        topic_key: "sbi-po/ga/psl-inclusion",
        title: "PSL Targets & Financial Inclusion Essay",
        keywords: ["psl", "anbc", "msme", "financial-inclusion"],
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
    seedEntities: [
      { term: "repo rate", weight: 1.0, source: "seed" },
      { term: "monetary policy", weight: 0.85, source: "seed" },
    ],
    seedPassages: ["t:sbi-po/ga/monetary-policy"],
    mode: "multi_hop",
    maxIterations: 40,
  });

  assert.equal(ppr.meta.active, true);
  assert.equal(ppr.meta.converged, true);
  assert.ok((ppr.meta.topPassages || 0) >= 3);
  assert.ok((ppr.passageScores["t:sbi-po/ga/monetary-policy"] || 0) > 0);
  // Multi-hop reach to Basel III and PSL despite zero direct keyword overlap with seedEntities
  assert.ok((ppr.passageScores["t:sbi-po/ga/basel-iii-crar"] || 0) > 0);
  assert.ok((ppr.passageScores["t:sbi-po/ga/psl-inclusion"] || 0) > 0);
  // Unrelated English grammar topic must stay zero
  assert.equal(ppr.passageScores["t:sbi-po/english/adjectives"] || 0, 0);
});

test("expandStage1GraphHops uses HippoRAG 2 PPR for multi-hop discovery while preserving exact lookup and curriculum gating", () => {
  const allTopics = [
    {
      topic_key: "sbi-po/ga/rbi-mpc",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "mains",
      title: "RBI MPC & Repo Corridor",
      keywords: ["rbi", "mpc", "repo rate", "monetary policy", "npa"],
      idx_path: "idx/rbi.json",
    },
    {
      topic_key: "sbi-po/ga/basel-psl",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "mains",
      title: "Basel III CRAR & PSL Norms",
      keywords: ["basel", "crar", "psl", "priority sector", "msme"],
      idx_path: "idx/basel.json",
    },
    {
      topic_key: "sbi-po/ga/descriptive-inclusion",
      exam: "sbi-po",
      subject: "general-awareness",
      stage: "descriptive",
      title: "Mains Descriptive: Financial Inclusion & MSME Credit",
      keywords: ["msme", "agriculture", "cbdc"],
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
      keywords: ["rbi", "basel", "psl", "msme"],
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
    promptPrfEntities: ["RBI", "repo rate", "psl"],
    maxHopTopics: 3,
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

test("buildBipartiteEntityPassageGraph folds topics, general shards, entity bridges, and default chains", () => {
  const graph = buildBipartiteEntityPassageGraph({
    existingGraph: {
      entity_to_passages: {
        repo: ["t:sbi-po/ga/rbi-mpc"],
      },
      passage_to_entities: {
        "t:sbi-po/ga/rbi-mpc": ["monetary policy"],
      },
      entity_to_entities: {
        eblr: ["repo"],
      },
    },
    entityBridge: {
      entities: {
        eblr: ["g:live_web", "t:sbi-po/ga/rbi-mpc"],
        crar: { shards: ["g:compendiums"] },
      },
    },
    allTopics: [
      { topic_key: "sbi-po/ga/rbi-mpc", title: "RBI MPC Repo", keywords: ["rbi", "mpc", "repo rate"] },
    ],
    generalShards: [
      { shard_id: "core", title: "Core Strategy", keywords: ["strategy", "syllabus"] },
      { shard_id: "compendiums", title: "Compendiums", keywords: ["basel", "crar"] },
      { shard_id: "live_web", title: "Live Web", keywords: ["rbi", "policy"] },
    ],
    includeDefaultChains: true,
  });

  assert.ok(graph.passage_to_entities["g:core"]?.includes("strategy"));
  assert.ok(graph.passage_to_entities["g:compendiums"]?.includes("crar"));
  assert.ok(graph.passage_to_entities["g:live_web"]?.includes("eblr"));
  assert.ok(graph.entity_to_passages["eblr"]?.includes("g:live_web"));
  assert.ok(graph.entity_to_passages["eblr"]?.includes("t:sbi-po/ga/rbi-mpc"));
  assert.ok(graph.entity_to_entities["eblr"]?.includes("repo"));
  assert.ok(graph.entity_to_entities["repo rate"]?.includes("monetary policy"));
});

test("runHybridSearchPipeline admits and top-ranks bm===0 multi-hop PPR target inside general shard", async () => {
  const allTopics = [
    {
      topic_key: "sbi-po/ga/rbi-mpc",
      exam: "sbi-po",
      subject: "general-awareness",
      title: "RBI MPC & Repo Rate",
      keywords: ["rbi", "mpc", "repo-rate"],
      idx_path: "idx/rbi.json",
    },
  ];
  const generalShards = [
    {
      shard_id: "compendiums",
      shard_key: "general/compendiums",
      title: "GA Compendium Chapters",
      subjects: ["general-awareness"],
      idx_path: "idx/general/compendiums.json",
    },
  ];
  const shardItems: Record<string, Array<Record<string, unknown>>> = {
    "idx/rbi.json": [
      {
        doc_id: "d1",
        url: "u1",
        title: "RBI Repo Rate Overview",
        subject: "general-awareness",
        topic_key: "sbi-po/ga/rbi-mpc",
        summary: "Repo corridor and MPC stance",
      },
    ],
    "idx/general/compendiums.json": [
      {
        doc_id: "ch-noise-1",
        url: "u-noise-1",
        granularity: "chapter",
        is_compendium: true,
        subject: "general-awareness",
        title: "International Summits and Sports Awards",
        summary: "List of bilateral summits and trophies.",
      },
      {
        doc_id: "ch-psl-target",
        url: "u-psl-target",
        granularity: "chapter",
        is_compendium: true,
        subject: "general-awareness",
        title: "Basel III Capital and Priority Sector Lending Norms",
        summary: "CRAR CET1 and ANBC subtargets for MSME credit inclusion.",
        concepts: ["basel-iii", "crar", "psl", "anbc", "msme-credit"],
      },
    ],
  };

  const out = await runHybridSearchPipeline(
    {
      query: "How does RBI repo-rate affect banking liquidity and capital adequacy essay?",
      promptPrfEntities: ["RBI", "repo-rate"],
      activeExam: "sbi-po",
      activeSearchSubj: "all-study",
      qbatEnabled: false,
      minTopics: 1,
      maxTopics: 1,
      maxHopTopics: 0,
      maxHopGeneral: 1,
      filterEnabled: false,
    },
    {
      loadBootstrap: async () => ({
        catalog: {
          topics: allTopics,
          general_shards: generalShards,
          topic_graph: {},
          entity_passage_graph: {
            version: 1,
            entities: ["rbi", "repo-rate", "basel-iii", "crar", "psl", "msme-credit"],
            passages: ["t:sbi-po/ga/rbi-mpc", "g:compendiums"],
            entity_to_passages: {
              rbi: [{ id: "t:sbi-po/ga/rbi-mpc", w: 0.95 }],
              "repo-rate": [{ id: "t:sbi-po/ga/rbi-mpc", w: 0.95 }],
              "basel-iii": [{ id: "g:compendiums", w: 0.92 }],
              crar: [{ id: "g:compendiums", w: 0.9 }],
              psl: [{ id: "g:compendiums", w: 0.88 }],
              "msme-credit": [{ id: "g:compendiums", w: 0.86 }],
            },
            passage_to_entities: {
              "t:sbi-po/ga/rbi-mpc": [
                { entity: "rbi", w: 0.95 },
                { entity: "repo-rate", w: 0.95 },
              ],
              "g:compendiums": [
                { entity: "basel-iii", w: 0.92 },
                { entity: "crar", w: 0.9 },
                { entity: "psl", w: 0.88 },
                { entity: "msme-credit", w: 0.86 },
              ],
            },
          },
        },
      }),
      loadShards: async () => {},
      getShard: (p: string) => ({ items: shardItems[p] || [] }),
    }
  );

  // Target general shard has 0 direct lexical hits when queried with "repo-rate"; must still admit ch-psl-target
  const pslCand = out.candidates.find((c: { it?: { doc_id?: string } }) => c.it?.doc_id === "ch-psl-target");
  assert.ok(pslCand, "Expected 2-hop PPR chapter ch-psl-target to be admitted without vectors or literal bm match");
  assert.ok((pslCand.pprItemScore || 0) > 0);
  const noiseCand = out.candidates.find((c: { it?: { doc_id?: string } }) => c.it?.doc_id === "ch-noise-1");
  assert.equal(noiseCand, undefined, "Expected unrelated chapter ch-noise-1 in same shard not to be falsely admitted by PPR");
});

test("runHippoRagPpr avoids 1-hop dead-end echo bias so bridge passages outrank dead-end distractors (P20-G2-01)", () => {
  const graph = buildBipartiteEntityPassageGraph({
    existingGraph: {
      entity_to_passages: {
        "successive discount": ["p-disc-formula", "p-distract-disc"],
        "shifted base": ["p-disc-formula", "p-base-example"],
        promo: ["p-distract-disc"],
        markup: ["p-base-example"],
      },
      passage_to_entities: {
        "p-disc-formula": ["successive discount", "shifted base"],
        "p-base-example": ["shifted base", "markup"],
        "p-distract-disc": ["successive discount", "promo"],
      },
      entity_to_entities: {},
    },
    includeDefaultChains: false,
  });

  const ppr = runHippoRagPpr({
    graph,
    seedEntities: [{ term: "successive discount", weight: 1.0, source: "seed" }],
    mode: "multi_hop",
    maxIterations: 40,
  });

  const ids = ppr.rankedPassages.map(p => p.rawId);
  assert.ok(ids.includes("p-disc-formula"));
  assert.ok(ids.includes("p-base-example"));
  assert.ok(
    (ppr.passageScores["p-disc-formula"] || 0) > (ppr.passageScores["p-distract-disc"] || 0),
    `Expected bridge source p-disc-formula (${ppr.passageScores["p-disc-formula"]}) > dead-end distractor p-distract-disc (${ppr.passageScores["p-distract-disc"]})`
  );
});


