import test from "node:test";
import assert from "node:assert/strict";
import { createRealtimeWebSearchExecutor } from "../server-web-search-mcp.mjs";
import {
  buildKnowledgeTracingState,
  evaluateQueryKnowledgeTracing,
} from "../web/lib/search-core.mjs";
import { rerankAndPruneWebHits } from "../web/lib/web-search-mcp-core.mjs";

const FIXED_NOW_MS = Date.parse("2026-12-22T00:00:00Z");

const TEST_RADAR_MD = `# Weak Areas & Mistake Radar

> Auto-generated on \`2026-12-22\` | Tracked Mistakes: **5**

## 🔥 Due Today for Spaced Revision
- **Quant → % Change Base** (3x, 11d ago · ⚡ 2 High-Conf) [Score: 8.9 · Scaffold] — Drill: Always confirm base denominator | Pair: Successive %
- **General Awareness → SDF vs Reverse Repo** (2x, 7d ago · ⚡ 1 High-Conf) [Score: 8.3 · Scaffold] — Drill: Collateral-free SDF floor | Pair: Reverse Repo (collateralized)

## Top Recurring Weak Topics
- **Quant → % Change Base** (3x, 2 High-Conf) [Score: 8.9 · Scaffold] | Pair: Successive %
- **General Awareness → SDF vs Reverse Repo** (2x, 1 High-Conf) [Score: 8.3 · Scaffold] | Pair: Reverse Repo
`;

test("rerankAndPruneWebHits applies KT boost to weak-topic drill hit without boosting low-trust SEO", () => {
  const ktState = buildKnowledgeTracingState({
    radarMarkdown: TEST_RADAR_MD,
    nowMs: FIXED_NOW_MS,
  });
  const ktProfile = evaluateQueryKnowledgeTracing(ktState, "SDF vs Reverse Repo rate rules");
  assert.equal(ktProfile.matched, true);

  const reranked = rerankAndPruneWebHits({
    query: "SDF vs Reverse Repo rate rules",
    hits: [
      {
        id: "h1",
        index: 1,
        citeKey: "W1",
        title: "General Macroeconomic Overview 2026",
        url: "https://example.org/macro-overview",
        domain: "example.org",
        snippet: "Overview of central bank instruments including SDF and Reverse Repo rates.",
        provider: "direct_fetch",
        score: 0.90,
      },
      {
        id: "h2",
        index: 2,
        citeKey: "W2",
        title: "SDF vs Reverse Repo Trap Checklist & Worked Example",
        url: "https://rbi.org.in/scripts/sdf-reverse-repo-guide",
        domain: "rbi.org.in",
        snippet: "SDF vs Reverse Repo collateral rule, common trap pitfall, and worked practice comparison.",
        provider: "direct_fetch",
        score: 0.85,
      },
      {
        id: "h3",
        index: 3,
        citeKey: "W3",
        title: "Best Coaching for SBI PO SDF Reverse Repo Guaranteed Selection",
        url: "https://top10coaching.example/sdf-trick",
        domain: "top10coaching.example",
        snippet: "SDF vs Reverse Repo free pdf download crack SBI PO in 10 days guaranteed selection.",
        provider: "direct_fetch",
        score: 0.95,
      },
    ],
    knowledgeTracing: ktProfile,
    nowMs: FIXED_NOW_MS,
  });

  assert.ok(reranked.knowledgeTracing?.matched);
  assert.ok(reranked.knowledgeTracing.boostedHitsCount >= 1);
  assert.equal(
    reranked.hits[0].url,
    "https://rbi.org.in/scripts/sdf-reverse-repo-guide",
    "Authoritative weak-topic drill hit should rank #1 after KT boost"
  );
  assert.ok(Number(reranked.hits[0].ktBoost || 1) > 1.15);
  assert.equal(reranked.hits[0].ktHighConf, true);

  const seoHit = reranked.hits.find(h => h.domain.includes("top10coaching"));
  if (seoHit) {
    assert.equal(seoHit.authorityTier, "low_trust_seo");
    assert.equal(seoHit.ktBoost, undefined, "Low-trust SEO hit must never receive KT boost");
  }
});

test("server-web-search-mcp Step 8: escalates mode to deep, triggers round-2 residual search, and serves kt_queue watch delta", async () => {
  const seenQueries = [];
  const exec = createRealtimeWebSearchExecutor({
    allowLoopbackForTest: true,
    enableBrowserFallback: false,
    enableKbHybrid: false,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableSpeculativePrefetch: false,
    knowledgeTracingRadarMarkdown: TEST_RADAR_MD,
    nowFn: () => FIXED_NOW_MS,
    env: { SEARXNG_URL: "http://127.0.0.1:9999" },
    fetchImpl: async rawUrl => {
      const u = new URL(String(rawUrl));
      const q = u.searchParams.get("q") || "";
      seenQueries.push(q);
      const body = {
        results: [
          {
            title: `SBI PO Data Interpretation % Change Base Trap Guide (${q.slice(0, 24)})`,
            url: `https://rbi.org.in/study/di-base-${seenQueries.length}`,
            content:
              "Data Interpretation growth share requires checking the % Change Base denominator. Worked example & common mistake trap comparison.",
            publishedDate: "2026-12-20",
          },
          {
            title: "SBI PO Mains Ratio & Successive % Practice Drill",
            url: `https://sbi.co.in/study/ratio-di-${seenQueries.length}`,
            content: "Compare % Change Base vs Successive % in multi-step Data Interpretation caselets.",
            publishedDate: "2026-12-18",
          },
        ],
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  // 1. Status resource advertises all Step 8 capabilities
  const statusRes = exec.readResource("websearch://status");
  const statusJson = JSON.parse(statusRes.contents[0].text);
  assert.equal(statusJson.pipelineCapabilities.knowledgeTracingRerank, true);
  assert.equal(statusJson.pipelineCapabilities.cpfPrerequisiteDecay, true);
  assert.equal(statusJson.pipelineCapabilities.karlRetentionScheduling, true);
  assert.equal(statusJson.pipelineCapabilities.careKtEvidencePriority, true);
  assert.equal(statusJson.pipelineCapabilities.qbatKtBudgetEscalation, true);

  // 2. Balanced search on downstream DI topic penalized by decayed % Change Base escalates to mode: deep + round-2
  const searchRes = await exec.executeTool("web_search_realtime", {
    query: "SBI PO Data Interpretation growth percentage",
    mode: "balanced",
    scope: "web",
  });
  assert.equal(searchRes.isError, undefined);
  const sc = searchRes.structuredContent;
  assert.equal(sc.mode, "deep", "KT/CPF prerequisite decay should escalate balanced mode to deep");
  assert.equal(sc.knowledgeTracing?.matched, true);
  assert.equal(sc.knowledgeTracing?.qbatEscalated, true);
  assert.ok(sc.knowledgeTracing?.triggeredByPrereqs?.includes("quant::percent-change-base"));
  assert.equal(sc.qbat?.recommendedSearchMode, "deep");
  assert.equal(sc.qbat?.residualSearchBudget?.forceRound2, true);
  assert.equal(sc.residualSearch?.executed, true, "Forced KT round-2 residual search should execute");
  assert.match(searchRes.content[0].text, /KT Priority \(TutorLLM\+CPF\):/);

  // 3. Proactive watch-delta with target="kt_queue" selects top decaying/high-conf topic and returns refreshQueue
  const watchRes = await exec.executeTool("web_watch_delta", {
    target: "kt_queue",
  });
  assert.equal(watchRes.isError, undefined);
  const wsc = watchRes.structuredContent;
  assert.ok(Array.isArray(wsc.refreshQueue) && wsc.refreshQueue.length >= 2);
  assert.match(watchRes.content[0].text, /Proactive Refresh Queue \(KT\/CPF\/KARL\)/);
  assert.match(wsc.target, /SDF vs Reverse Repo|% Change Base/i);
});
