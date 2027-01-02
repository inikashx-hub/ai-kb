import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRealtimeWebSearchExecutor } from "../server-web-search-mcp.mjs";

test("PYQ compendium chapters reference real distilled/kb pattern files and build daily CA plans", async () => {
  const {
    PYQ_COMPENDIUM_CHAPTERS,
    detectDailyCurrentAffairsIntent,
    matchPyqCompendiumChapters,
    buildPyqCurrentAffairsPlan,
    annotateHitsWithPyqBlueprint,
    formatPyqCurrentAffairsSection,
    planPublicFallbackBackends,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  assert.equal(PYQ_COMPENDIUM_CHAPTERS.length, 18);
  for (const ch of PYQ_COMPENDIUM_CHAPTERS) {
    const absPath = path.resolve("distilled", "kb", ch.patternFile);
    assert.ok(fs.existsSync(absPath), `Missing PYQ pattern file on disk: ${ch.patternFile}`);
  }

  // Daily intent detection
  const daily = detectDailyCurrentAffairsIntent("today's daily current affairs on RBI monetary policy and repo rate");
  assert.equal(daily.isDaily, true);
  assert.equal(daily.recencyHintDays, 2);

  // Chapter matching ranks ch01 RBI highest for monetary policy query
  const matched = matchPyqCompendiumChapters("RBI MPC repo rate SDF CRR circular penalty", 3);
  assert.equal(matched[0].chapter.id, "ch01");

  // Broad daily CA digest defaults to hybrid scope and top-weight chapters
  const broadPlan = buildPyqCurrentAffairsPlan("daily current affairs based on previous year questions compendium", {
    enableKbHybrid: true,
    nowIsoDate: "2026-12-24",
  });
  assert.equal(broadPlan.isDailyCurrentAffairs, true);
  assert.equal(broadPlan.recommendedScope, "hybrid");
  assert.ok(broadPlan.recommendedRecencyDays <= 3 && broadPlan.recommendedRecencyDays >= 1);
  assert.ok(broadPlan.expandedSubQueries.length >= 2);
  assert.ok(broadPlan.trapChecklist.length >= 1);

  const section = formatPyqCurrentAffairsSection(broadPlan);
  assert.match(section, /PYQ Exam-Priority Study Digest:/);
  assert.match(section, /Examiner Traps to Verify:/);

  // Annotation detects archetypes and rewards official authority domains
  const rbiPlan = buildPyqCurrentAffairsPlan("daily current affairs RBI repo rate 2026", {
    enableKbHybrid: true,
    nowIsoDate: "2026-12-24",
  });
  const annotated = annotateHitsWithPyqBlueprint(
    [
      {
        title: "RBI MPC keeps Repo Rate unchanged at 6.25% in December 2026 circular",
        snippet: "Standing Deposit Facility stands at 6.00% effective immediately under Master Direction.",
        domain: "rbi.org.in",
        url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=999",
      },
    ],
    rbiPlan
  );
  assert.ok(annotated[0].pyqChapters?.some(c => c.startsWith("ch01:")));
  assert.ok(annotated[0].pyqArchetypes?.includes("Numerical Threshold"));
  assert.ok(annotated[0].pyqArchetypes?.includes("Circular / Regulatory Action"));
  assert.ok(annotated[0].pyqTrapCues?.length >= 1);

  // Zero-key fallback routing excludes arXiv/OpenAlex noise for daily CA queries
  const rbiBackends = planPublicFallbackBackends({ query: "RBI repo rate 2026" });
  assert.ok(rbiBackends.includes("rbi_rss"));
  assert.ok(rbiBackends.includes("pib_rss"));

  const dailyBackends = planPublicFallbackBackends({ query: "daily current affairs December 2026" });
  assert.ok(dailyBackends.includes("rbi_rss"));
  assert.ok(dailyBackends.includes("pib_rss"));
  assert.equal(dailyBackends.includes("arxiv"), false);
  assert.equal(dailyBackends.includes("openalex"), false);

  // Bare General Awareness and Hindi/Hinglish GA triggers activate daily CA intent & authority routing
  assert.equal(detectDailyCurrentAffairsIntent("general awareness").isDaily, true);
  assert.equal(detectDailyCurrentAffairsIntent("GA digest for SBI PO").isDaily, true);
  const hinglishDaily = detectDailyCurrentAffairsIntent("aaj ka current affairs RBI repo rate");
  assert.equal(hinglishDaily.isDaily, true);
  assert.equal(hinglishDaily.recencyHintDays, 2);
  assert.equal(detectDailyCurrentAffairsIntent("pichle hafte ka samachar").recencyHintDays, 7);
  assert.equal(detectDailyCurrentAffairsIntent("आज का सामान्य जागरूकता और करेंट अफेयर्स").isDaily, true);

  const hinglishBackends = planPublicFallbackBackends({ query: "aaj ka samachar" });
  assert.ok(hinglishBackends.includes("rbi_rss"));
  assert.ok(hinglishBackends.includes("pib_rss"));
  assert.equal(hinglishBackends.includes("arxiv"), false);

  const unBackends = planPublicFallbackBackends({ query: "United Nations COP30 climate summit" });
  assert.ok(unBackends.includes("un_news_rss"));

  const wtoBackends = planPublicFallbackBackends({ query: "WTO trade agreement tariff update" });
  assert.ok(wtoBackends.includes("wto_news_rss"));

  const hinglishPlan = buildPyqCurrentAffairsPlan("aaj ka current affairs RBI repo rate", {
    enableKbHybrid: true,
    nowIsoDate: "2026-12-30",
  });
  assert.equal(hinglishPlan.isDailyCurrentAffairs, true);
  assert.ok(!/^aaj\s+ka\b/i.test(hinglishPlan.expandedSubQueries[0] || ""));
});

test("createRealtimeWebSearchExecutor executes PYQ-aligned daily current affairs with local pattern fusion", async () => {
  const exec = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    enableKbHybrid: true,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    getGeminiApiKeys: () => ["AIzaFakeKeyPyq"],
    runKbToolImpl: async () => ({ toolResult: { results: [] } }),
    getServerAiClient: async () => ({
      interactions: {
        create: async () => ({
          outputs: [
            {
              type: "google_search_result",
              result: [
                {
                  title: "RBI notifies revised UCB exposure limits circular 2026",
                  url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=202601",
                  snippet: "RBI issued a circular revising Urban Cooperative Bank exposure caps to 15% of Tier-I capital.",
                  publishedAt: "2026-12-24",
                },
                {
                  title: "PIB Cabinet approves PM scheme Rs 12000 crore outlay",
                  url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=202602",
                  snippet: "Cabinet approved new nodal ministry implementation with revised beneficiary income ceiling.",
                  publishedAt: "2026-12-24",
                },
              ],
            },
            { type: "text", text: "Today's RBI and PIB exam-relevant updates." },
          ],
        }),
      },
    }),
  });

  const statusJson = JSON.parse(exec.readResource("websearch://status").contents[0].text);
  assert.equal(statusJson.pipelineCapabilities.pyqCompendiumCurrentAffairs, true);

  const res = await exec.executeTool("web_search_realtime", {
    query: "daily current affairs RBI circulars and government schemes",
    mode: "balanced",
  });
  assert.equal(res.isError, undefined);
  const sc = res.structuredContent;
  assert.equal(sc.scope, "hybrid");
  assert.equal(sc.pyqCurrentAffairs?.isDailyCurrentAffairs, true);
  assert.ok(sc.pyqCurrentAffairs?.matchedChapters?.some(c => c.id === "ch01"));
  assert.ok(sc.pyqCurrentAffairs?.matchedChapters?.some(c => c.id === "ch04"));
  assert.ok(sc.localHits?.some(h => String(h.url || "").includes("distilled/kb/document-bf3fcd-")));
  assert.ok(sc.hits?.some(h => h.pyqArchetypes?.includes("Numerical Threshold")));
  assert.match(res.content[0].text, /PYQ Exam-Priority Study Digest:/);
});

test("PYQ daily CA filters noise, fixes ch16 false positives, formats target dates, and diversifies 20 hits", async () => {
  const {
    PYQ_DAILY_CA_EXCLUDED_DOMAINS,
    matchPyqCompendiumChapters,
    extractPyqTargetDateInfo,
    buildPyqCurrentAffairsPlan,
    isPyqDailyCaNoisyHit,
    filterAndDiversifyPyqDailyCaHits,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. ch16 must NOT false-positive on "Auction of State Government Securities"
  const stateSecMatches = matchPyqCompendiumChapters("RBI announces Auction of State Government Securities", 3);
  assert.equal(stateSecMatches.some(m => m.chapter.id === "ch16" && m.matchedTerms.includes("state")), false);

  // 2. Date extraction & human-readable sub-query expansion
  const dateInfo = extractPyqTargetDateInfo(
    "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    "2026-12-24"
  );
  assert.equal(dateInfo.isoDate, "2026-12-24");
  assert.equal(dateInfo.humanDate, "24 December 2026");

  const plan = buildPyqCurrentAffairsPlan(
    "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    { enableKbHybrid: true, nowIsoDate: "2026-12-24" }
  );
  assert.equal(plan.targetDateIso, "2026-12-24");
  assert.equal(plan.expandedSubQueries.length, 4);
  assert.ok(plan.expandedSubQueries.every(sq => !/current affairs/i.test(sq)), "Sub-queries must avoid 'current affairs' SEO aggregator magnet");
  assert.ok(plan.expandedSubQueries.some(sq => sq.includes("24 December 2026")) && plan.expandedSubQueries.some(sq => sq.includes("December 2026")));

  // 3. Noise exclusion blocks social/video/RSS feeds unless domain is explicitly requested
  assert.ok(PYQ_DAILY_CA_EXCLUDED_DOMAINS.includes("youtube.com"));
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.youtube.com/watch?v=abc", domain: "youtube.com", title: "CA video" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.youtube.com/watch?v=abc", domain: "youtube.com", title: "CA video" }, { domains: ["youtube.com"] }), false);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.instagram.com/reel/xyz/", domain: "instagram.com", title: "Reel" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.linkedin.com/posts/ca", domain: "linkedin.com", title: "Post" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://x.com/news/status/1", domain: "x.com", title: "Tweet" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://rbi.org.in/pressreleases_rss.xml", domain: "rbi.org.in", title: "RBI RSS" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=123", domain: "pib.gov.in", title: "PIB release" }), false);

  // 4. Deduplicate repetitive RBI MPC cluster and diversify up to 20 clean hits
  const rawPool = [
    { url: "https://www.youtube.com/watch?v=noise1", domain: "youtube.com", title: "24 Dec Current Affairs Video", score: 0.99 },
    { url: "https://rbi.org.in/pressreleases_rss.xml", domain: "rbi.org.in", title: "RBI RSS XML", score: 0.98 },
    { url: "https://www.livemint.com/rbi-mpc-1", domain: "livemint.com", title: "RBI MPC keeps Repo Rate unchanged at 6%", publishedAt: "2026-12-04", score: 0.95 },
    { url: "https://economictimes.indiatimes.com/rbi-mpc-2", domain: "economictimes.indiatimes.com", title: "RBI Monetary Policy Committee keeps Repo Rate unchanged at 6%", publishedAt: "2026-12-04", score: 0.94 },
    { url: "https://www.business-standard.com/rbi-mpc-3", domain: "business-standard.com", title: "RBI MPC holds repo rate steady at 6%", publishedAt: "2026-12-04", score: 0.93 },
    { url: "https://www.moneycontrol.com/rbi-mpc-4", domain: "moneycontrol.com", title: "RBI Monetary Policy holds repo rate at 6%", publishedAt: "2026-12-04", score: 0.92 },
  ];
  const topics = [
    ["ch02", "SEBI revises mutual fund TER framework circular", "sebi.gov.in"],
    ["ch03", "Union Budget FY27 fiscal deficit projection updated", "finmin.gov.in"],
    ["ch04", "Cabinet approves PM Surya Ghar scheme Rs 75000 crore", "pib.gov.in"],
    ["ch05", "Sanjay Malhotra appointed RBI Governor committee head", "pib.gov.in"],
    ["ch06", "Sahitya Akademi Award 2026 winners conferred", "thehindu.com"],
    ["ch07", "BRICS Finance Summit hosted in New Delhi", "mea.gov.in"],
    ["ch08", "RBI Financial Stability Report December 2026 index", "rbi.org.in"],
    ["ch09", "India signs ADB loan agreement of $500 million", "adb.org"],
    ["ch10", "ISRO PSLV C62 satellite launch mission succeeds", "isro.gov.in"],
    ["ch11", "ICC Champions Trophy cricket tournament hosted", "olympics.com"],
    ["ch12", "Veteran economist memoir book authored", "indianexpress.com"],
    ["ch13", "National Consumer Rights Day observed on 24 December 2026", "pib.gov.in"],
    ["ch14", "WTO Geneva director general welcomes new member", "wto.org"],
    ["ch15", "Supreme Court constitutional bench judgment verdict", "sci.gov.in"],
    ["ch16", "New Ramsar wetland site designated near Kaziranga national park", "moef.gov.in"],
    ["ch17", "UNESCO GI tag granted to traditional handicraft festival", "unesco.org"],
    ["ch18", "Iceland capital Reykjavik currency krona static gk", "mea.gov.in"],
    ["ch01", "RBI imposes monetary penalty on co-operative bank under Master Direction", "rbi.org.in"],
    ["ch04", "Digital India Mission portal launched for MSME credit", "mygov.in"],
    ["ch10", "DRDO tests Agni missile defence exercise", "drdo.gov.in"],
  ];
  for (let i = 0; i < topics.length; i += 1) {
    rawPool.push({
      url: `https://news-${i}.example.org/item-${i}`,
      domain: topics[i][2],
      title: topics[i][1],
      snippet: `${topics[i][1]} on 24 December 2026.`,
      publishedAt: "2026-12-24",
      score: 0.88 - i * 0.01,
    });
  }

  const diversified = filterAndDiversifyPyqDailyCaHits(rawPool, plan, { maxHits: 20 });
  assert.equal(diversified.length, 20);
  assert.equal(diversified.some(h => /youtube\.com|pressreleases_rss\.xml/.test(h.url)), false);
  const mpcCount = diversified.filter(h => /repo rate/i.test(h.title)).length;
  assert.ok(mpcCount <= 2, `Expected duplicate Dec 4 MPC articles to be deduplicated, got ${mpcCount}`);
});

test("createRealtimeWebSearchExecutor deep daily CA sends Tavily exclude_domains and caps cleanly at 20", async () => {
  const tavilyBodies = [];
  const exec = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: { TAVILY_API_KEY: "tvly-test-key" },
    enableKbHybrid: true,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    getGeminiApiKeys: () => [],
    runKbToolImpl: async () => ({ toolResult: { results: [] } }),
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.tavily.com/search");
      const body = JSON.parse(init.body);
      tavilyBodies.push(body);
      const idxBase = tavilyBodies.length;
      const results = [
        {
          title: `YouTube noise ${idxBase}`,
          url: `https://www.youtube.com/watch?v=noise_${idxBase}`,
          content: "Watch video.",
          score: 0.99,
        },
        {
          title: `RBI RSS XML ${idxBase}`,
          url: `https://rbi.org.in/pressreleases_rss.xml?v=${idxBase}`,
          content: "RSS feed",
          score: 0.98,
        },
      ];
      for (let i = 0; i < 8; i += 1) {
        const id = idxBase * 10 + i;
        results.push({
          title: `Current affairs update #${id} RBI PIB 24 December 2026`,
          url: `https://source-${id}.example.com/news/${id}`,
          content: `Verified exam current affairs item ${id} published 24 December 2026 with ₹${100 + id} crore outlay.`,
          published_date: "2026-12-24",
          score: 0.9 - i * 0.03,
        });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ answer: `Summary batch ${idxBase}`, results }),
      };
    },
  });

  const res = await exec.executeTool("web_search_realtime", {
    query: "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    mode: "deep",
    scope: "hybrid",
    recencyDays: 2,
  });
  assert.equal(res.isError, undefined);
  assert.equal(tavilyBodies.length, 4);
  assert.ok(tavilyBodies.every(b => Array.isArray(b.exclude_domains) && b.exclude_domains.includes("youtube.com")));
  assert.ok(tavilyBodies.every(b => b.search_depth === "basic" && b.include_answer === false && b.max_results === 10));
  assert.ok(tavilyBodies.every(b => !/comprehensive 20/i.test(b.query)));
  const sc = res.structuredContent;
  assert.equal(sc.backend, "tavily");
  assert.equal(sc.hits.length, 20);
  assert.equal(sc.hits.some(h => /youtube\.com|pressreleases_rss\.xml/.test(h.url)), false);
  assert.equal(sc.pyqCurrentAffairs?.optimization?.tavilyDepth, "basic");
  assert.equal(sc.pyqCurrentAffairs?.optimization?.cacheKeyMode, "canonical_date");
});

test("PYQ daily CA filters category/pagination/hub pages and off-month PDFs while normalizing Exa results", async () => {
  const {
    isPyqDailyCaNoisyHit,
    normalizeSerpSearchHits,
    formatExaDateBounds,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://www.oliveboard.in/blog/category/rbi?page=2", domain: "oliveboard.in", title: "RBI Category" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://www.studyiq.com/articles/category/current-affairs-2/", domain: "studyiq.com", title: "CA Category" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://www.livemint.com/news", domain: "livemint.com", title: "Latest News" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://static-site.example.org/2026/Apr/M202604011.pdf", domain: "static-site.example.org", title: "April Magazine" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=999", domain: "rbi.org.in", title: "RBI Release" },
      { targetIsoDate: "2026-12-24" }
    ),
    false
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=123", domain: "pib.gov.in", title: "PIB Release" },
      { targetIsoDate: "2026-12-24" }
    ),
    false
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://currentaffairspulse.com/current-affairs-24-december-2026", domain: "currentaffairspulse.com", title: "24 Dec 2026 CA" },
      { targetIsoDate: "2026-12-24" }
    ),
    false
  );

  const bounds = formatExaDateBounds({ recencyDays: 2, targetDateIso: "2026-12-24" });
  assert.equal(bounds.startPublishedDate, "2026-12-22T00:00:00.000Z");
  assert.equal(bounds.endPublishedDate, "2026-12-25T23:59:59.999Z");

  const exaNorm = normalizeSerpSearchHits(
    "exa",
    {
      results: [
        {
          title: "RBI MPC December 2026 Policy Circular",
          url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=9001",
          publishedDate: "2026-12-24T08:00:00.000Z",
          score: 0.91,
          highlights: ["Repo rate maintained at 6.25% under LAF corridor.", "Inflation forecast revised to 4.5%."],
        },
      ],
    },
    { query: "RBI repo rate December 2026", limit: 10 }
  );
  assert.equal(exaNorm.hits.length, 1);
  assert.equal(exaNorm.hits[0].provider, "exa");
  assert.match(exaNorm.hits[0].snippet, /Repo rate maintained at 6\.25%/);
  assert.equal(exaNorm.hits[0].publishedAt, "2026-12-24T08:00:00.000Z");
});

test("createRealtimeWebSearchExecutor combines Tavily + Exa + always-on RBI/PIB RSS and supports Exa-only fallback", async () => {
  const tavilyRequests = [];
  const exaRequests = [];
  const rssUrls = [];

  const execDual = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: { TAVILY_API_KEY: "tvly-dual", EXA_API_KEY: "exa-dual" },
    enableKbHybrid: true,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    enableAuthorityFeedsInLiveSearch: true,
    getGeminiApiKeys: () => [],
    runKbToolImpl: async () => ({ toolResult: { results: [] } }),
    fetchImpl: async (url, init) => {
      const sUrl = String(url);
      if (sUrl === "https://api.tavily.com/search") {
        const body = JSON.parse(init.body);
        tavilyRequests.push(body);
        const batch = tavilyRequests.length;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            answer: `Tavily batch ${batch}`,
            results: [
              {
                title: "Noisy Archive Category Page",
                url: `https://noise-cat.example.com/category/rbi?page=${batch}`,
                content: "Category archive page",
                score: 0.99,
              },
              {
                title: "April 2026 Stale Magazine PDF",
                url: `https://stale-pdf.example.org/2026/Apr/M2026040${batch}.pdf`,
                content: "April 2026 PDF",
                score: 0.98,
              },
              ...Array.from({ length: 4 }, (_, i) => ({
                title: `Tavily CA Update ${batch}-${i} Cabinet PIB 24 December 2026`,
                url: `https://tv-${batch}-${i}.example.org/article-${batch}-${i}`,
                content: `Union Cabinet approved scheme #${batch}${i} with Rs ${200 + i} crore outlay on 24 December 2026.`,
                published_date: "2026-12-24",
                score: 0.88 - i * 0.02,
              })),
            ],
          }),
        };
      }
      if (sUrl === "https://api.exa.ai/search") {
        const body = JSON.parse(init.body);
        exaRequests.push(body);
        const batch = exaRequests.length;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: Array.from({ length: 4 }, (_, i) => ({
              title: `Exa Verified Update ${batch}-${i} India Summit 24 December 2026`,
              url: `https://ex-${batch}-${i}.example.org/dispatch-${batch}-${i}`,
              publishedDate: "2026-12-24T09:00:00.000Z",
              score: 0.9 - i * 0.02,
              highlights: [`India launched initiative #${batch}${i} on 24 December 2026 with RBI/SEBI oversight.`],
            })),
          }),
        };
      }
      if (sUrl.includes("rbi.org.in") || sUrl.includes("pib.gov.in") || sUrl.includes("sebi.gov.in") || sUrl.includes("indiabudget.gov.in")) {
        rssUrls.push(sUrl);
        const isRbi = sUrl.includes("rbi.org.in");
        const xml = isRbi
          ? `<rss><channel><item><title>RBI Issues Master Direction on UCB Limits 24 Dec 2026</title><link>https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=99421</link><description>RBI circular capping exposure at 15% Tier-1 capital effective 24 December 2026.</description><pubDate>Thu, 24 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>`
          : `<rss><channel><item><title>PIB Press Release on National Consumer Day 24 Dec 2026</title><link>https://www.pib.gov.in/PressReleasePage.aspx?PRID=99422</link><description>Ministry of Consumer Affairs launches Jago Grahak Jago portal on 24 December 2026.</description><pubDate>Thu, 24 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
        return {
          ok: true,
          status: 200,
          text: async () => xml,
        };
      }
      throw new Error(`Unexpected fetch URL: ${sUrl}`);
    },
  });

  const statusObj = JSON.parse(execDual.readResource("websearch://status").contents[0].text);
  assert.equal(statusObj.backends.tavilyFallback, true);
  assert.equal(statusObj.backends.exaFallback, true);
  assert.equal(statusObj.backends.dualSerpFusion, true);
  assert.equal(statusObj.backends.alwaysOnAuthorityFeeds, true);

  const dualRes = await execDual.executeTool("web_search_realtime", {
    query: "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    mode: "deep",
    scope: "hybrid",
    recencyDays: 2,
  });
  assert.equal(dualRes.isError, undefined);
  assert.equal(tavilyRequests.length, 2);
  assert.equal(exaRequests.length, 2);
  assert.ok(tavilyRequests.every(b => b.search_depth === "basic" && b.include_answer === false && b.max_results === 10));
  assert.ok(exaRequests.every(b => b.startPublishedDate === "2026-12-20T00:00:00.000Z" && b.numResults === 10 && b.contents?.highlights));
  assert.ok(rssUrls.some(u => u.includes("rbi.org.in")));
  assert.ok(rssUrls.some(u => u.includes("pib.gov.in")));
  assert.equal(rssUrls.some(u => u.includes("indiabudget.gov.in")), false, "Static budget_releases PDFs should be skipped on general daily CA");

  const dualSc = dualRes.structuredContent;
  assert.equal(dualSc.backend, "tavily_exa");
  assert.ok(dualSc.hits.length >= 16 && dualSc.hits.length <= 20);
  assert.equal(dualSc.pyqCurrentAffairs?.optimization?.providerRouting, "complementary_split");
  assert.equal(dualSc.pyqCurrentAffairs?.optimization?.subQueriesExecuted, 4);
  assert.equal(dualSc.hits.some(h => /\/category\/|M2026040/.test(h.url)), false);
  assert.ok(dualSc.hits.some(h => h.url.includes("rbi.org.in/scripts/NotificationUser.aspx?Id=99421")));
  assert.ok(dualSc.hits.some(h => h.url.includes("pib.gov.in/PressReleasePage.aspx?PRID=99422")));
  assert.ok(dualSc.hits.some(h => h.provider === "exa"));
  assert.ok(dualSc.hits.some(h => h.provider === "tavily"));

  // Exa-only fallback check
  const execExaOnly = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: { EXA_API_KEY: "exa-only" },
    enableKbHybrid: false,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    enableAuthorityFeedsInLiveSearch: false,
    getGeminiApiKeys: () => [],
    fetchImpl: async (url) => {
      assert.equal(String(url), "https://api.exa.ai/search");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "Exa Single Provider RBI Update 24 December 2026",
              url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=777",
              publishedDate: "2026-12-24",
              highlights: ["RBI updates digital lending framework circular on 24 December 2026."],
              score: 0.94,
            },
          ],
        }),
      };
    },
  });
  const exaOnlyRes = await execExaOnly.executeTool("web_search_realtime", {
    query: "RBI digital lending circular 24 December 2026",
    mode: "fast",
    scope: "web",
    recencyDays: 2,
  });
  assert.equal(exaOnlyRes.isError, undefined);
  assert.equal(exaOnlyRes.structuredContent.backend, "exa");
  assert.equal(exaOnlyRes.structuredContent.hits[0].provider, "exa");
});

test("PYQ daily CA reuses canonical date cache across rephrasings and skips Round-2 residual paid calls when pool reaches 20", async () => {
  let tavilyCalls = 0;
  const exec = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: { TAVILY_API_KEY: "tvly-budget" },
    enableKbHybrid: true,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: true,
    enableSpeculativePrefetch: false,
    enableAuthorityFeedsInLiveSearch: false,
    nowFn: () => Date.parse("2026-12-24T10:00:00.000Z"),
    getGeminiApiKeys: () => [],
    runKbToolImpl: async () => ({ toolResult: { results: [] } }),
    fetchImpl: async (url) => {
      assert.equal(String(url), "https://api.tavily.com/search");
      tavilyCalls += 1;
      const batch = tavilyCalls;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: Array.from({ length: 6 }, (_, i) => ({
            title: `Budget Verified Update ${batch}-${i} on 24 December 2026`,
            url: `https://budget-${batch}-${i}.example.org/news/${batch}-${i}`,
            content: `Exam-relevant development #${batch}${i} with Rs ${100 + i} crore outlay on 24 December 2026.`,
            published_date: "2026-12-24",
            score: 0.9 - i * 0.02,
          })),
        }),
      };
    },
  });

  const first = await exec.executeTool("web_search_realtime", {
    query: "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    mode: "deep",
    scope: "hybrid",
    recencyDays: 2,
  });
  assert.equal(first.isError, undefined);
  assert.equal(tavilyCalls, 4, "Should run only 4 clean Round-1 sub-queries and skip paid Round-2 residual calls");
  assert.equal(first.structuredContent.hits.length, 20);
  assert.equal(first.structuredContent.pyqCurrentAffairs?.optimization?.residualSkippedReason, "daily_ca_pool_saturated");
  assert.equal(first.structuredContent.pyqCurrentAffairs?.optimization?.cacheTtlMs, 30 * 60 * 1000);

  // Rephrased same-day request must hit canonical cache at 0 extra Tavily calls
  const second = await exec.executeTool("web_search_realtime", {
    query: "daily current affairs for 24 December 2026",
    mode: "deep",
    scope: "hybrid",
    recencyDays: 2,
  });
  assert.equal(second.isError, undefined);
  assert.equal(tavilyCalls, 4, "Rephrased same-day digest must reuse canonical date cache with zero new API calls");
  assert.equal(second.structuredContent.hits.length, 20);
});

test("PYQ daily CA excludes SEBI recovery notices, stale roundup URLs, generic hubs, parses RFC-1123 dates, filters non-daily PYQ noise, and skips Gemini probe on dual SERP", async () => {
  const {
    isPyqDailyCaNoisyHit,
    scorePyqTargetDateFreshness,
    filterAndDiversifyPyqDailyCaHits,
    buildPyqCurrentAffairsPlan,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. SEBI recovery-proceeding individual PAN notices excluded in daily CA, allowed for non-daily reference
  const sebiRecovery = {
    url: "https://www.sebi.gov.in/enforcement/recovery-proceedings/dec-2026/notice-of-attachment_12345.html",
    domain: "sebi.gov.in",
    title: "Notice of Attachment against Saket Jalan (PAN: ABCDE1234F)",
  };
  assert.equal(isPyqDailyCaNoisyHit(sebiRecovery, { targetIsoDate: "2026-12-24", isDailyCurrentAffairs: true }), true);
  assert.equal(isPyqDailyCaNoisyHit(sebiRecovery, { targetIsoDate: "2026-12-24", isDailyCurrentAffairs: false }), false);

  // Genuine SEBI Board Meeting kept
  assert.equal(
    isPyqDailyCaNoisyHit(
      {
        url: "https://www.sebi.gov.in/media-and-notifications/press-releases/dec-2026/sebi-board-meeting-22-dec-2026_999.html",
        domain: "sebi.gov.in",
        title: "Key decisions taken in the SEBI Board Meeting dated 22nd December, 2026",
      },
      { targetIsoDate: "2026-12-24", isDailyCurrentAffairs: true }
    ),
    false
  );

  // 2. Generic hubs and stale daily roundup slugs filtered
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://currentaffairspulse.com/banking-current-affairs", domain: "currentaffairspulse.com", title: "Banking CA" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://vittarthi.com/markets/india", domain: "vittarthi.com", title: "India Markets" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit(
      { url: "https://gsmitra.in/pib-news-today-19-december-2026", domain: "gsmitra.in", title: "PIB News 19 Dec" },
      { targetIsoDate: "2026-12-24" }
    ),
    true
  );

  // 3. RFC-1123 freshness scoring ranks Dec 23-24 far above Dec 19
  const freshRfc = scorePyqTargetDateFreshness(
    { title: "RBI circular", url: "https://rbi.org.in/a", publishedAt: "Wed, 23 Dec 2026 04:00:58 GMT" },
    "2026-12-24",
    "24 December 2026"
  );
  const staleRfc = scorePyqTargetDateFreshness(
    { title: "The Hindu news", url: "https://thehindu.com/b", publishedAt: "Sat, 19 Dec 2026 12:00:00 GMT" },
    "2026-12-24",
    "24 December 2026"
  );
  assert.ok(freshRfc > staleRfc + 2, `Expected RFC-1123 Dec 23 (${freshRfc}) >> Dec 19 (${staleRfc})`);

  // 4. Undated authority feed docs must NOT outrank fresh dated news
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 24 December 2026", { nowIsoDate: "2026-12-24" });
  const ranked = filterAndDiversifyPyqDailyCaHits(
    [
      {
        title: "Outcome Budget 2026 PDF",
        url: "https://www.indiabudget.gov.in/doc/OutcomeBudgetE2026_2027.pdf",
        domain: "indiabudget.gov.in",
        provider: "budget_releases",
        score: 0.85,
      },
      {
        title: "PIB announces National Consumer Rights Day initiatives",
        url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=999001",
        domain: "pib.gov.in",
        provider: "exa",
        publishedAt: "2026-12-24T09:00:00.000Z",
        score: 0.82,
      },
    ],
    plan,
    { maxHits: 1, targetIsoDate: "2026-12-24" }
  );
  assert.equal(ranked[0].provider, "exa");

  // 5. Dual-SERP daily CA skips Gemini grounding probe entirely (0 Gemini calls, 0 429 warnings)
  let geminiCalls = 0;
  const execDualSkip = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: { TAVILY_API_KEY: "tvly-k", EXA_API_KEY: "exa-k" },
    enableKbHybrid: false,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    enableAuthorityFeedsInLiveSearch: false,
    getGeminiApiKeys: () => ["AIzaFakeKey"],
    getServerAiClient: async () => ({
      interactions: {
        create: async () => {
          geminiCalls += 1;
          throw new Error("429 quota exceeded");
        },
      },
    }),
    fetchImpl: async (url) => {
      const sUrl = String(url);
      if (sUrl === "https://api.tavily.com/search") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [
              { title: "LinkedIn Noise", url: "https://www.linkedin.com/posts/123", content: "post", score: 0.99 },
              { title: "Category Noise", url: "https://corplawupdates.in/category/rbi?page=2", content: "cat", score: 0.98 },
              { title: "RBI Circular 24 Dec 2026", url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=555", content: "RBI rule", published_date: "2026-12-24", score: 0.9 },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            { title: "SEBI Update 24 Dec 2026", url: "https://www.sebi.gov.in/media-and-notifications/press-releases/dec-2026/update_1.html", publishedDate: "2026-12-24", highlights: ["SEBI board decisions on 24 December 2026."], score: 0.91 },
          ],
        }),
      };
    },
  });

  const dualSkipRes = await execDualSkip.executeTool("web_search_realtime", {
    query: "comprehensive 20 current affairs based on pyq compendium for 24th December 2026",
    mode: "deep",
    scope: "web",
    recencyDays: 2,
  });
  assert.equal(geminiCalls, 0, "Dual-SERP daily CA must skip initial Gemini probe completely");
  assert.equal(dualSkipRes.structuredContent.warnings.some(w => /429|quota/i.test(w)), false);

  // 6. Non-daily isPyqGrounded query filters LinkedIn and /category/?page=2
  const nonDailyRes = await execDualSkip.executeTool("web_search_realtime", {
    query: "RBI circular monetary policy banking regulations SEBI notifications 24 December 2026",
    mode: "balanced",
    scope: "web",
  });
  assert.equal(nonDailyRes.structuredContent.hits.some(h => /linkedin\.com|\/category\//i.test(h.url)), false);
});

test("AffairsCloud 25 Dec 2026 benchmark: classifies wrappers vs primary stories, maps chapters/sections, extracts exam facts, and formats section digest", async () => {
  const {
    classifyPyqDailyCaSourceKind,
    extractPyqExamFacts,
    annotateHitsWithPyqBlueprint,
    buildPyqDailyCaCoverageReport,
    filterAndDiversifyPyqDailyCaHits,
    formatPyqCurrentAffairsSection,
    buildPyqCurrentAffairsPlan,
    getPyqChapterSectionLabel,
    matchPyqCompendiumChapters,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. Wrapper digest pages detected & excluded when atomic stories exist
  const wrapperUrls = [
    ["https://jkadworld.com/next-exam/daily-current-affairs-24th-dec-2026/", "Daily Current Affairs 24th Dec 2026 | JKUpdates"],
    ["https://virulworld.com/current-affairs-24-december-2026/", "Current Affairs 24 December 2026"],
    ["https://www.khanglobalstudies.com/current-affairs/daily-current-affairs/2026-12-24/news-in-short-23-12-26-", "NEWS IN SHORT | Current Affairs"],
    ["https://questionpaper4exam.com/daily-current-affairs-24-december-2026/", "Daily Current Affairs 24 December 2026 – UPSC, SSC & Banking Notes"],
    ["https://farziupsc.com/exams/upsc/compilation", "UPSC CSE Monthly Current Affairs Compilation"],
    ["https://www.bankersadda.com/daily-current-affairs-and-gk-updates-24th-december-2026/", "Daily Current Affairs and GK Updates (24th December, 2026)"],
    ["https://caalley.com/more/newsletter-archives/daily-newsletter-december-24-2026", "Daily Newsletter - December 24, 2026"],
  ];
  for (const [url, title] of wrapperUrls) {
    assert.equal(classifyPyqDailyCaSourceKind({ url, title }), "aggregator_wrapper", `Expected wrapper for ${url}`);
  }
  assert.equal(
    classifyPyqDailyCaSourceKind({ url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13808", title: "RBI Directions" }),
    "official_primary"
  );
  assert.equal(
    classifyPyqDailyCaSourceKind({ url: "https://www.moneycontrol.com/news/business/banks/rbi-bars-exclusivity-14111072.html", title: "RBI bars exclusivity" }),
    "reputed_press"
  );

  // 2. Benchmark stories from AffairsCloud 25 Dec 2026 map to accurate chapters & extract exam facts
  const benchmark = [
    {
      title: "MoCI Provisional Data: India's Core Sector Growth Slows to 4.5% in November 2026; Electricity Output Rises 12.1%",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=90001",
      snippet: "DPIIT Index of Core Industries (ICI) with Base Year 2022-23 grew 4.5%; electricity up 12.1% (weightage 30.932%).",
      publishedAt: "2026-12-24",
      expectCh: "ch03",
    },
    {
      title: "MNRE Gets Additional Rs 27,455.04 Crore for PM-SGMBY; Applications Reopen on January 4, 2027",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=90002",
      snippet: "PM Surya Ghar Muft Bijli Yojana gets Rs 27,455.04 crore under supplementary demands; loan via JanSamarth portal in 7 days.",
      publishedAt: "2026-12-24",
      expectCh: "ch04",
    },
    {
      title: "RBI Releases Final Amendment Directions 2026 for G-Secs Secondary Market",
      url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=90003",
      snippet: "RBI barred outsourcing control functions; all secondary market G-secs settled on DvP via CCIL within T+1.",
      publishedAt: "2026-12-24",
      expectCh: "ch02",
    },
    {
      title: "NaBFID Raises USD 1 Billion Syndicated Term Loan Led by Citi for Renewable Energy",
      url: "https://www.thehindu.com/business/nabfid-loan-90004.ece",
      snippet: "15-year MIGA guarantee backs USD 1 billion syndicated loan for 2.4 GW solar and 2.0 GWh BESS.",
      publishedAt: "2026-12-24",
      expectCh: "ch02",
    },
    {
      title: "UN General Assembly Appoints Guyana's Catherine Pollard as Caretaker UN Secretary-General",
      url: "https://www.un.org/press/en/2026/ga90005.doc.htm",
      snippet: "UNSC Resolution 2846 (2026) recommended Pollard; succeeds António Guterres.",
      publishedAt: "2026-12-23",
      expectCh: "ch05",
    },
    {
      title: "Former Nokia India Head Tarun Chhabra Appointed CMD of BSNL",
      url: "https://economictimes.indiatimes.com/industry/telecom/bsnl-cmd-90006.cms",
      snippet: "ACC approved 3-year tenure under Article 111 of Articles of Association; HQ New Delhi.",
      publishedAt: "2026-12-24",
      expectCh: "ch05",
    },
    {
      title: "MoD Signs Rs 440 Crore Contract with BEL for Two Shakti Electronic Warfare Systems",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=90007",
      snippet: "Developed by DLRL under DRDO and manufactured by Bharat Electronics Limited (BEL), headquartered in Bengaluru.",
      publishedAt: "2026-12-24",
      expectCh: "ch10",
    },
    {
      title: "International Paleontology Team Identifies 65-Million-Year-Old Fossil Turtle Species Gokakelys eos in Karnataka",
      url: "https://www.thehindu.com/sci-tech/turtle-fossil-90008.ece",
      snippet: "Endemic turtle fossil preserved in Deccan Traps sediments in Belagavi, Karnataka.",
      publishedAt: "2026-12-24",
      expectCh: "ch16",
    },
    {
      title: "Asian Youth Archery Championships 2026: India Tops Medal Table with 19 Medals",
      url: "https://sportstar.thehindu.com/archery/ayac-2026-90009.ece",
      snippet: "2nd edition held in Sharjah, UAE; India secured 19 medals (10 gold, 7 silver, 2 bronze).",
      publishedAt: "2026-12-22",
      expectCh: "ch11",
    },
    {
      title: "National Consumer Rights Day 2026 Observed on 24 December",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=90010",
      snippet: "Marks 40 years of Consumer Protection Act, 1986. Theme: Technology-Enabled Consumer Protection: Safe Products and Smart Governance.",
      publishedAt: "2026-12-24",
      expectCh: "ch13",
    },
    {
      title: "Union Minister Releases Commemorative Postage Stamp on Jataka Tales",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=90011",
      snippet: "India Post issued 6 stamps valued at Rs 10 each depicting Buddhist stories.",
      publishedAt: "2026-12-24",
      expectCh: "ch17",
    },
  ];

  for (const item of benchmark) {
    const ch = matchPyqCompendiumChapters(`${item.title} ${item.snippet}`, 1)[0];
    assert.equal(ch.chapter.id, item.expectCh, `Expected ${item.expectCh} for "${item.title}", got ${ch.chapter.id}`);
  }
  assert.equal(getPyqChapterSectionLabel("ch03"), "Economy & Budget");

  const coreFacts = extractPyqExamFacts(`${benchmark[0].title}. ${benchmark[0].snippet}`);
  assert.ok(coreFacts.numbers?.some(n => /4\.5%/.test(n)));
  assert.ok(coreFacts.staticAnchors?.some(a => /Base Year 2022-23/i.test(a)));

  const unFacts = extractPyqExamFacts(`${benchmark[4].title}. ${benchmark[4].snippet}`);
  assert.ok(unFacts.staticAnchors?.some(a => /Resolution 2846/i.test(a)));

  const dayFacts = extractPyqExamFacts(`${benchmark[9].title}. ${benchmark[9].snippet}`);
  assert.ok(dayFacts.staticAnchors?.some(a => /Consumer Protection Act, 1986/i.test(a)));
  assert.ok(dayFacts.staticAnchors?.some(a => /Technology-Enabled Consumer Protection/i.test(a)));

  // 3. Diversifier excludes wrappers when atomic stories exist, annotates, reports coverage, and formats digest
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 24 December 2026", { nowIsoDate: "2026-12-24" });
  const mixedPool = [
    ...wrapperUrls.map(([url, title], i) => ({ url, title, snippet: "Wrapper digest", publishedAt: "2026-12-24", score: 0.99 - i * 0.005 })),
    ...benchmark.map((b, i) => ({ ...b, citeKey: `W${i + 1}`, score: 0.85 - i * 0.01 })),
  ];
  const selected = filterAndDiversifyPyqDailyCaHits(mixedPool, plan, { maxHits: 12, targetIsoDate: "2026-12-24" });
  assert.equal(selected.some(h => classifyPyqDailyCaSourceKind(h) === "aggregator_wrapper"), false);

  const annotated = annotateHitsWithPyqBlueprint(selected, plan);
  const coverage = buildPyqDailyCaCoverageReport(annotated);
  assert.equal(coverage.atomicStoryPct, 100);
  assert.ok(coverage.withNumbersPct >= 50);
  assert.ok(coverage.withStaticAnchorsPct >= 30);

  const formatted = formatPyqCurrentAffairsSection(plan, annotated, coverage);
  assert.match(formatted, /Structured Exam Digest \(by PYQ Section\):/);
  assert.match(formatted, /### Banking & Finance/);
  assert.match(formatted, /### Economy & Budget/);
  assert.match(formatted, /- Focus Areas:/);
  assert.doesNotMatch(formatted, /Sub-weights:|Weighted Index:/);

  // 4. Regression guards from live 25 Dec 2026 run
  const noFalseFacts = extractPyqExamFacts(
    "UPSC Current Affairs 2026 | Theme: Apply Normal Theme - Apply Grey Theme Print this page Change Language"
  );
  assert.equal(noFalseFacts.numbers, undefined, "'Affairs 2026' must NOT parse as 'rs 2026'");
  assert.equal(noFalseFacts.staticAnchors, undefined, "UI theme switcher boilerplate must NOT parse as exam Theme");

  const { isPyqDailyCaNoisyHit } = await import("../web/lib/web-search-mcp-core.mjs");
  assert.equal(classifyPyqDailyCaSourceKind({ url: "https://www.pw.live/upsc/exams/master-upsc-current-affairs", title: "PW OnlyIAS UPSC Current Affairs 2026: 24 December" }), "aggregator_wrapper");
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://ddnews.gov.in/dr-v-narayanan/", title: "इसरो के नए प्रमुख होंगे डॉ. वी नारायणन" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://nbccindia.in/webEnglish/Tenders", title: "TENDERS | NBCC" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.vedantu.com/general-knowledge/famous-indian-sportspersons", title: "Famous Indian Sportspersons" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=64247", title: "Money Market Operations as on December 23, 2026" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=64251", title: "Scheme for writing books originally in Hindi on Economics/Banking/Financial subjects" }, { targetIsoDate: "2026-12-25" }), true);
});

test("weighted search index prioritizes Banking/RBI/Schemes, demotes obituaries, and deduplicates appointment pairs", async () => {
  const {
    arePyqTitlesSameEvent,
    buildPyqWeightedSearchIndex,
    getPyqChapterWeightEntry,
    classifyPyqDailyCaSourceKind,
    extractPyqExamFacts,
    filterAndDiversifyPyqDailyCaHits,
    annotateHitsWithPyqBlueprint,
    buildPyqDailyCaCoverageReport,
    buildPyqCurrentAffairsPlan,
    formatPyqCurrentAffairsSection,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. Weighted search index covers all 18 chapters sorted by weight descending
  const index = buildPyqWeightedSearchIndex();
  assert.equal(index.length, 18);
  assert.equal(index[0].chapterId, "ch02");
  assert.equal(index[1].chapterId, "ch01");
  assert.equal(index[2].chapterId, "ch04");
  assert.equal(index[index.length - 1].chapterId, "ch12");
  const shareSum = index.reduce((acc, e) => acc + e.sharePct, 0);
  assert.ok(shareSum >= 98 && shareSum <= 102, `Expected sharePct sum ~100, got ${shareSum}`);

  // 2. Weight ordering & obituary-only demotion below books/authors
  assert.ok(getPyqChapterWeightEntry("ch02").weight > getPyqChapterWeightEntry("ch01").weight);
  assert.ok(getPyqChapterWeightEntry("ch01").weight > getPyqChapterWeightEntry("ch04").weight);
  assert.ok(getPyqChapterWeightEntry("ch04").weight > getPyqChapterWeightEntry("ch10").weight);
  assert.ok(getPyqChapterWeightEntry("ch10").weight > getPyqChapterWeightEntry("ch13").weight);
  assert.ok(getPyqChapterWeightEntry("ch13").weight > getPyqChapterWeightEntry("ch12", "New book authored by economist").weight);
  assert.equal(getPyqChapterWeightEntry("ch12", "Veteran actor passes away at 84, obituary").weight, 0.3);
  assert.equal(getPyqChapterWeightEntry("ch12", "Veteran actor passes away at 84, obituary").isObituaryDemoted, true);

  // 3. Reputed press & richer static anchors
  assert.equal(
    classifyPyqDailyCaSourceKind({
      url: "https://www.indiatoday.in/world/story/catherine-pollard-un-caretaker-12345.html",
      title: "Catherine Pollard appointed UN caretaker chief",
    }),
    "reputed_press"
  );
  const rbiFacts = extractPyqExamFacts(
    "RBI releases Final Amendment Directions 2026 harmonising control functions and secondary market G-secs"
  );
  assert.ok(rbiFacts.staticAnchors?.some(a => /Amendment Directions 2026/i.test(a)));
  const unFacts = extractPyqExamFacts(
    "Catherine Pollard becomes first woman to head the United Nations as caretaker chief"
  );
  assert.ok(unFacts.staticAnchors?.some(a => /first woman/i.test(a)));
  const bsnlFacts = extractPyqExamFacts(
    "Tarun Chhabra becomes first private-sector executive to head BSNL"
  );
  assert.ok(bsnlFacts.staticAnchors?.some(a => /first private-sector/i.test(a)));

  // 4. Duplicate appointment pairs from live 25 Dec 2026 run deduplicate cleanly
  const tarunA = "Nokia's ex-country head Tarun Chhabra appointed CMD of BSNL for 3-year tenure";
  const tarunB = "Tarun Chhabra appointed BSNL CMD: Former Nokia India head becomes first industry executive";
  assert.equal(arePyqTitlesSameEvent(tarunA, tarunB), true);

  const pollardA = "India extends support to Catherine Pollard as UN caretaker Secretary-General";
  const pollardB = "Catherine Pollard appointed UN caretaker chief amid deadlock at UNGA";
  assert.equal(arePyqTitlesSameEvent(pollardA, pollardB), true);

  assert.equal(arePyqTitlesSameEvent(tarunA, pollardA), false);

  const plan = buildPyqCurrentAffairsPlan("daily current affairs 25 December 2026", { nowIsoDate: "2026-12-25" });
  const pool = [
    { title: tarunA, url: "https://www.thehindubusinessline.com/info-tech/bsnl-cmd-1.ece", snippet: "ACC approves 3-year tenure at BSNL", publishedAt: "2026-12-24", score: 0.9 },
    { title: tarunB, url: "https://economictimes.indiatimes.com/industry/telecom/bsnl-cmd-2.cms", snippet: "Former Nokia India head takes charge", publishedAt: "2026-12-24", score: 0.88 },
    { title: pollardA, url: "https://www.newsonair.gov.in/catherine-pollard-un-1/", snippet: "UN caretaker Secretary-General support", publishedAt: "2026-12-24", score: 0.89 },
    { title: pollardB, url: "https://www.indiatoday.in/world/story/catherine-pollard-2.html", snippet: "UNGA approves Catherine Pollard as first woman caretaker", publishedAt: "2026-12-24", score: 0.86 },
    { title: "RBI issues Final Amendment Directions 2026 on G-Secs DvP T+1 settlement via CCIL", url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=99101", snippet: "RBI monetary policy and banking circular", publishedAt: "2026-12-24", provider: "rbi_rss", score: 0.72 },
    { title: "NaBFID raises USD 1 billion syndicated term loan backed by MIGA for solar", url: "https://www.thehindu.com/business/nabfid-99102.ece", snippet: "Banking infrastructure financing", publishedAt: "2026-12-24", score: 0.7 },
    { title: "MNRE gets Rs 27,455 crore additional outlay for PM Surya Ghar Muft Bijli Yojana", url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=99103", snippet: "Flagship solar scheme outlay via JanSamarth", publishedAt: "2026-12-24", provider: "pib_rss", score: 0.71 },
    { title: "Veteran local poet passes away at 82", url: "https://example.org/obituary-poet-1", snippet: "Obituary: noted poet passed away after illness, demise condoled", publishedAt: "2026-12-24", score: 0.92 },
    { title: "Former state minister passes away at 79", url: "https://example.org/obituary-minister-2", snippet: "Obituary: former minister dies at 79", publishedAt: "2026-12-24", score: 0.91 },
  ];

  const picked = filterAndDiversifyPyqDailyCaHits(pool, plan, { maxHits: 5, targetIsoDate: "2026-12-25" });
  assert.equal(picked.length, 5);
  assert.equal(picked.filter(h => /tarun chhabra/i.test(h.title)).length, 1);
  assert.equal(picked.filter(h => /catherine pollard/i.test(h.title)).length, 1);
  assert.equal(picked.some(h => /passes away/i.test(h.title)), false, "Obituaries must be displaced by higher-weight Tier 1/2 stories");
  assert.ok(picked.slice(0, 2).every(h => /rbi|pm surya ghar/i.test(h.title)), "Top 2 slots should be distinct Tier 1 core pillars (RBI/Banking & Schemes)");
  assert.equal(picked.filter(h => /rbi|nabfid|pm surya ghar/i.test(h.title)).length, 3, "All 3 Tier 1 stories must be retained in top 5");

  const annotated = annotateHitsWithPyqBlueprint(picked, plan);
  const coverage = buildPyqDailyCaCoverageReport(annotated);
  assert.ok(coverage.weightedIndex.avgWeight >= 1.4, `Expected high avgWeight, got ${coverage.weightedIndex.avgWeight}`);
  assert.ok(coverage.weightedIndex.tierCounts.tier1_core >= 3);
  assert.equal(coverage.weightedIndex.tierCounts.tier4_low, 0);

  const md = formatPyqCurrentAffairsSection(plan, annotated, coverage);
  assert.match(md, /PYQ Exam-Priority Study Digest:/);
  assert.match(md, /\[T1\] /);
  assert.match(md, /https:\/\//);
  assert.doesNotMatch(md, /Weighted Index:|Sub-weights:/);

  // 5. Fact sub-weights: regulatory/monetary/statutory > routine bulletin > obituary
  const { computePyqFactSubWeight, isPyqDailyCaNoisyHit } = await import("../web/lib/web-search-mcp-core.mjs");
  const highFact = computePyqFactSubWeight(
    "RBI releases Final Amendment Directions 2026 on G-Secs DvP T+1 settlement; Rs 27,455 crore outlay"
  );
  assert.ok(highFact.multiplier >= 1.5, `Expected boosted multiplier >= 1.5, got ${highFact.multiplier}`);
  assert.ok(highFact.signals.includes("regulatory_rule_or_rate"));
  assert.ok(highFact.signals.includes("monetary_outlay_or_deal"));
  assert.ok(highFact.signals.includes("statutory_or_resolution"));

  const routineFact = computePyqFactSubWeight("Result of Underwriting Auction conducted on December 24, 2026");
  assert.ok(routineFact.multiplier < 1.0, `Expected penalized routine multiplier < 1, got ${routineFact.multiplier}`);
  assert.ok(routineFact.signals.includes("routine_bulletin_or_auction"));

  const obitFact = computePyqFactSubWeight("Veteran local poet passes away at 82, obituary");
  assert.ok(obitFact.multiplier <= 0.65, `Expected low obituary multiplier <= 0.65, got ${obitFact.multiplier}`);
  assert.ok(obitFact.signals.includes("obituary_only"));

  // 6. Synonym deduplication (GSecs / G-secs, short-sell / short sales)
  assert.equal(
    arePyqTitlesSameEvent(
      "New direction mandates RBI approval for non-banks to short-sell GSecs - The HinduBusinessLine",
      "RBI mandates its approval for short sales in G-secs by select entities"
    ),
    true
  );

  // 7. Bare official portal/index pages filtered out on daily CA
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx", title: "Press Releases / Official Website of Reserve Bank of India" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.pib.gov.in/PressReleasePage.aspx", title: "Press Release Page / Press Information Bureau" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.pib.gov.in/factsheet", title: "Factsheet Details:Factsheet Details / PIB" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.rbi.org.in/scripts/BS_ViewBulletin.aspx", title: "RBI Bulletin – December 2026" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(isPyqDailyCaNoisyHit({ url: "https://www.pib.gov.in/PressReleasePage.aspx", title: "Press Release: Press Information Bureau" }, { targetIsoDate: "2026-12-25" }), true);
  assert.equal(classifyPyqDailyCaSourceKind({ url: "https://indianexpress.com/article/education/school-assembly-news-headlines-today-22-december-2026/", title: "School Assembly News Headlines Today (22 December 2026)" }), "aggregator_wrapper");
  assert.equal(
    arePyqTitlesSameEvent(
      "Catherine Pollard appointed UN caretaker chief amid Security Council deadlock",
      "India voices support for Catherine Pollard; criticises UNSC's inability to name Guterres successor"
    ),
    true
  );

  // 8. Auto-delivery document formatter wraps PYQ-ordered sections inside <kb-artifact>
  const { shouldAutoDeliverDailyCaDocument, formatPyqCurrentAffairsDocument } = await import("../web/lib/web-search-mcp-core.mjs");
  assert.equal(shouldAutoDeliverDailyCaDocument("daily current affairs"), true);
  assert.equal(shouldAutoDeliverDailyCaDocument("Give me current affairs for 25 December 2026"), true);
  assert.equal(shouldAutoDeliverDailyCaDocument("quiz me on today's current affairs"), false);
  assert.equal(shouldAutoDeliverDailyCaDocument("compare today's current affairs with last week"), false);

  const doc = formatPyqCurrentAffairsDocument(
    plan,
    annotated,
    coverage,
    { exaCalls: 2, tavilyCalls: 2, tavilyCredits: 2, rssCalls: 4, estimatedExaUsd: 0.014 }
  );
  assert.match(doc.wrappedArtifact, /<kb-artifact title="Daily Current Affairs — 25 December 2026 \(PYQ-Weighted\)" key="daily-ca-2026-12-25" type="markdown">/);
  assert.match(doc.wrappedArtifact, /<\/kb-artifact>/);
  assert.match(doc.markdown, /\| Section \(PYQ Priority Order\) \| Stories \| Total Effective Weight \|/);
  assert.match(doc.markdown, /Exa 2 calls \(\$0\.014\) · Tavily 2 calls \(2 credits\) · RSS 4 free calls/);
  assert.ok(
    doc.markdown.indexOf("## Banking & Finance") < doc.markdown.indexOf("## Appointments & Resignations"),
    "Higher-weight Banking & Finance section must appear before lower-weight sections"
  );
});

test("ch04 Schemes 12-field sub-weight template boosts multi-field Cabinet notes, demotes generic state/PR fluff, and flags collisions", async () => {
  const {
    PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES,
    extractPyqExamFacts,
    computePyqFactSubWeight,
    annotateHitsWithPyqBlueprint,
    buildPyqCurrentAffairsPlan,
    buildPyqDailyCaCoverageReport,
    formatPyqCurrentAffairsDocument,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  const ch04Tpl = PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES.ch04;
  assert.ok(ch04Tpl, "ch04 template must be registered");
  assert.equal(ch04Tpl.templateId, "ch04_schemes_12field");
  assert.equal(ch04Tpl.corpusCount, 342);
  assert.ok(ch04Tpl.checklistFields.length >= 6);

  // 1. Rich ch04 fact extraction: ID digits, revision deltas, SDG links, exclusions, acronym collisions
  const richSchemeText =
    "Cabinet approves PMKSY Phase II (RBSK 2.0) with Rs 8,314 crore outlay (Central Sector 60:40 state share) effective from 1 April 2027, implemented by NITI Aayog in partnership with UNDP via 14-digit ABHA and 18-digit UDID on the JanSamarth portal. Premium revised from Rs 330 to Rs 436, excluding North Eastern states from cap, aligned with UN SDG 12 and Mission LiFE. Also check SAKSHAM and PMVVY vs PMMVY and DAY-NRLM.";
  const richFacts = extractPyqExamFacts(richSchemeText);
  assert.ok(richFacts.idDigits?.some(d => /14-digit ABHA/i.test(d)));
  assert.ok(richFacts.idDigits?.some(d => /18-digit UDID/i.test(d)));
  assert.ok(richFacts.revisionDeltas?.some(r => /from Rs 330 to Rs 436/i.test(r)));
  assert.ok(richFacts.revisionDeltas?.some(r => /RBSK 2\.0/i.test(r)));
  assert.ok(richFacts.sdgLinks?.some(s => /SDG 12/i.test(s)));
  assert.ok(richFacts.exclusions?.some(e => /excluding North Eastern states/i.test(e)));
  const colAcronyms = (richFacts.acronymCollisions || []).map(c => c.acronym);
  assert.ok(colAcronyms.includes("PMKSY"));
  assert.ok(colAcronyms.includes("SAKSHAM"));
  assert.ok(colAcronyms.includes("PMVVY"));
  assert.ok(colAcronyms.includes("PMMVY"));
  assert.ok(colAcronyms.includes("DAY-NRLM"));

  // 2. ch04 template boosts rich multi-field scheme release far above standalone state & PR fluff
  const richSub = computePyqFactSubWeight(richSchemeText, richFacts, "ch04");
  assert.equal(richSub.templateId, "ch04_schemes_12field");
  assert.ok(richSub.multiplier >= 1.7, `Expected boosted ch04 multiplier >= 1.7, got ${richSub.multiplier}`);
  assert.ok(richSub.signals.includes("portal_app_or_id_digits"));
  assert.ok(richSub.signals.includes("phase_or_revision_delta"));
  assert.ok(richSub.signals.includes("outlay_breakdown_or_share"));
  assert.ok(richSub.signals.includes("hard_cap_slab_or_exception"));
  assert.ok(richSub.signals.includes("four_layer_ownership"));
  assert.ok(richSub.signals.includes("time_anchor_5type"));
  assert.ok(richSub.signals.includes("un_sdg_linkage"));
  assert.ok(richSub.signals.includes("interior_acronym_or_collision"));

  const genericStateText = "Mukhyamantri Yuva Swabhiman state welfare scheme launched by state government for local youth";
  const genericStateSub = computePyqFactSubWeight(genericStateText, extractPyqExamFacts(genericStateText), "ch04");
  assert.equal(genericStateSub.templateId, "ch04_schemes_12field");
  assert.ok(genericStateSub.signals.includes("standalone_state_scheme_generic"));
  assert.ok(genericStateSub.multiplier <= 0.8, `Expected demoted state-only multiplier <= 0.8, got ${genericStateSub.multiplier}`);

  const prFluffText = "Celebrity appointed brand ambassador and flagged off awareness rally under yojana";
  const prFluffSub = computePyqFactSubWeight(prFluffText, extractPyqExamFacts(prFluffText), "ch04");
  assert.ok(prFluffSub.signals.includes("headline_only_pr_fluff"));
  assert.ok(prFluffSub.multiplier <= 0.85, `Expected demoted PR fluff multiplier <= 0.85, got ${prFluffSub.multiplier}`);

  // 3. Unmapped/general chapter falls back cleanly to generic sub-weights, while ch05 uses its dedicated template
  const genericFallbackSub = computePyqFactSubWeight(
    "Catherine Pollard appointed UN caretaker Secretary-General under Resolution 2846 (2026), first woman chief",
    extractPyqExamFacts("Catherine Pollard appointed UN caretaker Secretary-General under Resolution 2846 (2026), first woman chief"),
    "general"
  );
  assert.equal(genericFallbackSub.templateId, undefined);
  assert.ok(genericFallbackSub.signals.includes("statutory_or_resolution"));
  assert.ok(genericFallbackSub.signals.includes("first_ever_milestone"));

  const apptSub = computePyqFactSubWeight(
    "Catherine Pollard appointed UN caretaker Secretary-General under Resolution 2846 (2026), first woman chief",
    extractPyqExamFacts("Catherine Pollard appointed UN caretaker Secretary-General under Resolution 2846 (2026), first woman chief"),
    "ch05"
  );
  assert.equal(apptSub.templateId, "ch05_appointments_139");
  assert.ok(apptSub.signals.includes("appt_banking_regulatory_or_global_org"));
  assert.ok(apptSub.signals.includes("appt_first_ever_milestone"));

  // 4. Document formatter renders ch04 bullets, template label, collision alerts & 12-field checklist
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 25 December 2026", { nowIsoDate: "2026-12-25" });
  const annotated = annotateHitsWithPyqBlueprint(
    [
      {
        title: "Cabinet approves PMKSY Phase II scheme revision with Rs 8,314 crore outlay",
        snippet: richSchemeText,
        url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=998877",
        domain: "pib.gov.in",
        publishedAt: "2026-12-25",
        citeKey: "W1",
      },
    ],
    plan
  );
  assert.equal(annotated[0].pyqSubWeightTemplate, "ch04_schemes_12field");
  const doc = formatPyqCurrentAffairsDocument(
    plan,
    annotated,
    buildPyqDailyCaCoverageReport(annotated),
    { exaCalls: 2, tavilyCalls: 2, tavilyCredits: 2, rssCalls: 4, estimatedExaUsd: 0.014 }
  );
  assert.match(doc.markdown, /\*\*ID \/ Digit Count:\*\* .*14-digit ABHA/);
  assert.match(doc.markdown, /\*\*Revision \/ Phase Delta:\*\* .*from Rs 330 to Rs 436/);
  assert.match(doc.markdown, /\*\*SDG \/ Sustainability Link:\*\* .*SDG 12/);
  assert.match(doc.markdown, /\*\*Exclusions \/ Exceptions:\*\* .*excluding North Eastern states/);
  assert.match(doc.markdown, /\*\*Acronym Collision Alert:\*\* .*PMKSY/);
  assert.match(doc.markdown, /_\(ch04_schemes_12field\)_/);
  assert.match(doc.markdown, /### 12-Field Examiner-Proof Scheme Check \(ch04\)/);
});

test("Tier-1 templates ch01 (RBI, 224 Qs) and ch02 (Banking, 642 Qs) boost rule-dense releases, demote routine/promo fluff, and render Tier-1 checklists", async () => {
  const {
    PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES,
    extractPyqExamFacts,
    computePyqFactSubWeight,
    annotateHitsWithPyqBlueprint,
    buildPyqCurrentAffairsPlan,
    buildPyqDailyCaCoverageReport,
    formatPyqCurrentAffairsDocument,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  assert.equal(PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES.ch01.templateId, "ch01_rbi_monetary_224");
  assert.equal(PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES.ch01.corpusCount, 224);
  assert.equal(PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES.ch02.templateId, "ch02_banking_finance_642");
  assert.equal(PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES.ch02.corpusCount, 642);

  // 1. ch01 high-value RBI circular (entity prefix, PSL/SLR threshold, portal, FREE-AI, penalty revision) vs routine VRR auction
  const rbiRichText =
    "RBI issues Master Direction revising UCB PSL target to 60% and SCB bulk deposit from Rs 2 crore to Rs 3 crore effective from 1 January 2027, via PRAVAAH and UDGAM portals under Section 42 of RBI Act; FREE-AI 7 sutras exclude Salary Earners Banks.";
  const rbiRichFacts = extractPyqExamFacts(rbiRichText);
  assert.ok(rbiRichFacts.revisionDeltas?.some(r => /from Rs 2 crore to Rs 3 crore/i.test(r)));
  const rbiRichSub = computePyqFactSubWeight(rbiRichText, rbiRichFacts, "ch01");
  assert.equal(rbiRichSub.templateId, "ch01_rbi_monetary_224");
  assert.ok(rbiRichSub.multiplier >= 1.75, `Expected high ch01 multiplier >= 1.75, got ${rbiRichSub.multiplier}`);
  assert.ok(rbiRichSub.signals.includes("rbi_numerical_ratio_or_cap"));
  assert.ok(rbiRichSub.signals.includes("rbi_entity_prefix_and_exclusion"));
  assert.ok(rbiRichSub.signals.includes("rbi_regulatory_action_or_revision"));
  assert.ok(rbiRichSub.signals.includes("rbi_portal_cbdc_or_dpi"));
  assert.ok(rbiRichSub.signals.includes("rbi_static_act_or_mechanics"));

  const rbiRoutineSub = computePyqFactSubWeight(
    "Result of VRR auction and T-bill auction conducted today",
    {},
    "ch01"
  );
  assert.ok(rbiRoutineSub.signals.includes("rbi_routine_ops_or_auction"));
  assert.ok(rbiRoutineSub.multiplier < 1.0, `Expected demoted routine auction < 1.0, got ${rbiRoutineSub.multiplier}`);

  // 2. ch02 high-value Banking/Finance release (SEBI/CCIL/DvP/T+1, 22-char UTR, NPCI Project Nexus, D-SII, PMLA) vs promo card offer
  const bfRichText =
    "SEBI and RBI mandate G-Secs secondary market DvP T+1 settlement via CCIL alongside NPCI Project Nexus UPI rail with 22-char RTGS UTR tracking; NBFC NOF Rs 10 crore and PMLA 10% beneficial owner rules exclude GST from TReDS.";
  const bfRichFacts = extractPyqExamFacts(bfRichText);
  assert.ok(bfRichFacts.idDigits?.some(d => /22-char RTGS UTR/i.test(d)));
  const bfRichSub = computePyqFactSubWeight(bfRichText, bfRichFacts, "ch02");
  assert.equal(bfRichSub.templateId, "ch02_banking_finance_642");
  assert.ok(bfRichSub.multiplier >= 1.75, `Expected high ch02 multiplier >= 1.75, got ${bfRichSub.multiplier}`);
  assert.ok(bfRichSub.signals.includes("bf_regulatory_norm_or_capital_ratio"));
  assert.ok(bfRichSub.signals.includes("bf_payment_rail_upi_or_cyber"));
  assert.ok(bfRichSub.signals.includes("bf_capital_market_bond_or_resolution"));
  assert.ok(bfRichSub.signals.includes("bf_statutory_act_or_committee"));
  assert.ok(bfRichSub.signals.includes("bf_single_letter_acronym_or_exclusion"));

  const bfPromoSub = computePyqFactSubWeight(
    "Private lender launches festive offer and cashback offer on credit card with discount on shopping",
    {},
    "ch02"
  );
  assert.ok(bfPromoSub.signals.includes("bf_promotional_or_routine_noise"));
  assert.ok(bfPromoSub.multiplier < 1.0, `Expected demoted promo offer < 1.0, got ${bfPromoSub.multiplier}`);

  // 3. Full artifact document annotates all Tier-1 items and renders ch02 & ch01 checklists
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 25 December 2026", { nowIsoDate: "2026-12-25" });
  const annotated = annotateHitsWithPyqBlueprint(
    [
      {
        title: "RBI MPC and PRAVAAH Master Direction on UCB PSL 60% and SLR daily maintenance",
        snippet: rbiRichText,
        url: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=99111",
        domain: "rbi.org.in",
        publishedAt: "2026-12-25",
        citeKey: "W1",
      },
      {
        title: "SEBI and CCIL mandate G-Secs secondary market DvP T+1 settlement with NPCI Project Nexus",
        snippet: bfRichText,
        url: "https://www.sebi.gov.in/media/gsec-dvp-99112.html",
        domain: "sebi.gov.in",
        publishedAt: "2026-12-25",
        citeKey: "W2",
      },
    ],
    plan
  );
  assert.ok(annotated.some(h => h.pyqSubWeightTemplate === "ch01_rbi_monetary_224"));
  assert.ok(annotated.some(h => h.pyqSubWeightTemplate === "ch02_banking_finance_642"));

  const doc = formatPyqCurrentAffairsDocument(
    plan,
    annotated,
    buildPyqDailyCaCoverageReport(annotated),
    { exaCalls: 2, tavilyCalls: 2, tavilyCredits: 2, rssCalls: 4, estimatedExaUsd: 0.014 }
  );
  assert.match(doc.markdown, /_\(ch01_rbi_monetary_224\)_/);
  assert.match(doc.markdown, /_\(ch02_banking_finance_642\)_/);
  assert.match(doc.markdown, /### Banking & Financial Awareness Exam Check \(ch02\)/);
  assert.match(doc.markdown, /### RBI & Monetary Policy Exam Check \(ch01\)/);
});

test("all 18 PYQ chapters have calibrated sub-weight templates, high/low discrimination, snippet cleaning & dynamic checklists", async () => {
  const {
    PYQ_COMPENDIUM_CHAPTERS,
    PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES,
    extractPyqExamFacts,
    computePyqFactSubWeight,
    annotateHitsWithPyqBlueprint,
    buildPyqCurrentAffairsPlan,
    buildPyqDailyCaCoverageReport,
    formatPyqCurrentAffairsDocument,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. Every single chapter ch01..ch18 is registered with exact corpusCount
  for (const ch of PYQ_COMPENDIUM_CHAPTERS) {
    const tpl = PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[ch.id];
    assert.ok(tpl, `Missing sub-weight template for ${ch.id}`);
    assert.equal(tpl.corpusCount, ch.questionCount, `corpusCount mismatch for ${ch.id}`);
    assert.ok(tpl.rules.length >= 4, `Expected >=4 rules for ${ch.id}, got ${tpl.rules.length}`);
    assert.ok(tpl.checklistFields.length >= 3, `Expected >=3 checklistFields for ${ch.id}`);
    assert.ok(tpl.checklistLabel.includes(ch.id), `Expected checklistLabel for ${ch.id} to mention chapter id`);
  }

  // 2. High-yield vs low-yield pairs across all 15 non-Tier-1 chapters
  const chapterPairs = [
    [
      "ch03",
      "Union Budget sets Urban Challenge Fund and 55th GST Council revises slab as ICI Base Year 2022-23 weightage shifts under RoDTEP",
      "Petrol and diesel prices today alongside gold rate today see minor intraday trading moves",
    ],
    [
      "ch05",
      "Former Nokia India head Tarun Chhabra appointed CMD of BSNL for 3-year tenure under ACC, becoming first private-sector executive succeeding A. Robert J. Ravi",
      "Luxury watch label ropes in celebrity as brand ambassador and hires vice president of marketing",
    ],
    [
      "ch06",
      "Author wins International Booker Prize £50,000 for novel originally in Hindi translated from Banu Mushtaq tradition; Rashtriya Vigyan Puraskar conferred",
      "TV channel hosts reality show winner at style icon award red carpet glam night",
    ],
    [
      "ch07",
      "Inaugural BRICS Ministerial in Kazan announces Rio next host under Global Biofuels Alliance theme: Youth Leadership for Sustainability",
      "Early bird tickets available: book your pass and sponsor booth for regional expo",
    ],
    [
      "ch08",
      "WIPO Global Innovation Index places India's rank 39th across 80 parameters while Swachh Survekshan >10 lakh bracket winners announced by NITI Aayog",
      "Travel magazine poll ranks best restaurants list and most attractive celebs",
    ],
    [
      "ch09",
      "ADB signs $500 million SMILE loan for 15-year framework while CCI approves 9.99% equity stake alongside KABIL critical minerals FTA ECTA",
      "League team signs jersey sponsor and official beverage partner loyalty rewards tie-up",
    ],
    [
      "ch10",
      "ISRO and IN-SPACe track PSLV rocket alongside DRDO DLRL BEL Shakti Electronic Warfare and Matsya 6000 Samudrayaan milestone",
      "Budget brand holds smartphone launch featuring 50 camera megapixel gaming phone",
    ],
    [
      "ch11",
      "2nd edition in Sharjah sees India top medal table with 19 medals for the first time defeating Chinese Taipei ahead of LA 2028 in 48 kg class",
      "Fantasy XI probable playing 11 and IPL rumour warm-up match preview",
    ],
    [
      "ch12",
      "Former RBI Governor Raghuram Rajan memoir authored by economist and International Booker shortlist translated from Kannada",
      "Local theatre artist passes away at 78, obituary condoled by friends",
    ],
    [
      "ch13",
      "National Consumer Rights Day marks 40 years of Consumer Protection Act, 1986 with Theme: Technology-Enabled Consumer Protection",
      "Happy world peace day quotes status and images wishes you joy",
    ],
    [
      "ch14",
      "IOC headquartered in Lausanne alongside BRICS 10th member accession and MIGA political risk guarantee under Paris Agreement below 2C",
      "Ambassadors exchange warm greetings and courtesy call reaffirmed warm ties",
    ],
    [
      "ch15",
      "Supreme Court verdict clarifies 4th Schedule and Article 112 while Solicitor General is ACC appointed rather than President; FCRA under MHA and e-EPIC",
      "Opposition leader speaks at election rally trading charges with manifesto jibe",
    ],
    [
      "ch16",
      "Sundarban and Vembanad Kol Ramsar sites joined by Udaipur Jheel as Section 38V Tiger Reserve and 14-digit ULPIN Bhu-Aadhaar expand",
      "Pleasant weather and light drizzle in city as minimum temperature settled at 19C",
    ],
    [
      "ch17",
      "Sarnath becomes 45th UNESCO World Heritage Site featuring Dhamek Stupa while Gyaan Bharatam and GI-tagged Bidriware launched alongside Hemis Ladakh festival",
      "Blockbuster film box office collection soars after trailer crosses 50 million views at fashion week runway",
    ],
    [
      "ch18",
      "AWBI relocated to Ballabgarh while Nobel Peace Prize is awarded in Oslo, Census 2011 smallest minority Parsi and Kuwaiti Dinar top currency",
      "Ten weekend getaway spots and hidden gems to travel with best hotels for vacation",
    ],
  ];

  for (const [chId, highText, lowText] of chapterPairs) {
    const highSub = computePyqFactSubWeight(highText, extractPyqExamFacts(highText), chId);
    const lowSub = computePyqFactSubWeight(lowText, extractPyqExamFacts(lowText), chId);
    assert.equal(highSub.templateId, PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[chId].templateId);
    assert.ok(
      highSub.multiplier >= 1.35,
      `Expected high multiplier >= 1.35 for ${chId}, got ${highSub.multiplier} (signals: ${highSub.signals.join(",")})`
    );
    assert.ok(
      lowSub.multiplier < 1.0,
      `Expected demoted multiplier < 1.0 for ${chId}, got ${lowSub.multiplier} (signals: ${lowSub.signals.join(",")})`
    );
  }

  // 3. Eminent pioneer obituary exception inside ch12 stays above ordinary local obituary
  const eminentObit = computePyqFactSubWeight(
    "Padma Vibhushan former ISRO chief passes away at 86, obituary",
    {},
    "ch12"
  );
  const localObit = computePyqFactSubWeight(
    "Local former club president passes away at 80, obituary",
    {},
    "ch12"
  );
  assert.ok(
    eminentObit.multiplier > localObit.multiplier,
    `Expected Padma/ISRO obituary (${eminentObit.multiplier}) > local obituary (${localObit.multiplier})`
  );

  // 4. Document formatter strips stray markdown headings in snippets & renders Tier-2/3 checklists dynamically in PYQ weight order
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 25 December 2026", { nowIsoDate: "2026-12-25" });
  const mixedItems = [
    {
      title: "MoCI Core Sector Growth slows to 4.5% under Base Year 2022-23",
      snippet: "## Core Sector Highlight\nUnion Budget UIDF and ICI weightage shifts across sectors.",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=88001",
      domain: "pib.gov.in",
      publishedAt: "2026-12-25",
      citeKey: "W1",
    },
    {
      title: "DRDO DLRL and BEL sign Rs 440 crore Shakti Electronic Warfare contract with ISRO IN-SPACe support",
      snippet: "Indigenous naval Shakti Electronic Warfare defence system developed by DLRL.",
      url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=88002",
      domain: "pib.gov.in",
      publishedAt: "2026-12-25",
      citeKey: "W2",
    },
    {
      title: "Author wins International Booker Prize £50,000 for work originally in Hindi",
      snippet: "Booker Prize honours translated literature originally in Hindi.",
      url: "https://www.thehindu.com/books/booker-88003.ece",
      domain: "thehindu.com",
      publishedAt: "2026-12-25",
      citeKey: "W3",
    },
  ];
  const annotated = annotateHitsWithPyqBlueprint(mixedItems, plan);
  const doc = formatPyqCurrentAffairsDocument(
    plan,
    annotated,
    buildPyqDailyCaCoverageReport(annotated),
    { exaCalls: 2, tavilyCalls: 2, tavilyCredits: 2, rssCalls: 4, estimatedExaUsd: 0.014 }
  );
  assert.doesNotMatch(doc.markdown, /## Core Sector Highlight/);
  assert.match(doc.markdown, /### Science, Tech & Defence Exam Check \(ch10\)/);
  assert.match(doc.markdown, /### Economy & Union Budget Exam Check \(ch03\)/);
  assert.match(doc.markdown, /### Awards & Honours Exam Check \(ch06\)/);
  assert.ok(
    doc.markdown.indexOf("### Science, Tech & Defence Exam Check (ch10)") <
      doc.markdown.indexOf("### Economy & Union Budget Exam Check (ch03)"),
    "Checklists must be ordered by descending PYQ weightage (ch10 > ch03)"
  );
  assert.ok(
    doc.markdown.indexOf("### Economy & Union Budget Exam Check (ch03)") <
      doc.markdown.indexOf("### Awards & Honours Exam Check (ch06)"),
    "Checklists must be ordered by descending PYQ weightage (ch03 > ch06)"
  );
});

test("unified calibrated GA scoring removes day-3/3.5 cliffs, length-normalizes concave sub-weights, rewards cross-paradigm consensus, and keeps diversity monotone", async () => {
  const {
    scorePyqTargetDateFreshness,
    computePyqFactSubWeight,
    mergeParallelSearchResults,
    rerankAndPruneWebHits,
    filterAndDiversifyPyqDailyCaHits,
    buildPyqCurrentAffairsPlan,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  // 1. Smooth continuous freshness decay: no jump across day 3.0 -> 3.1
  const d30 = scorePyqTargetDateFreshness(
    { title: "RBI circular", url: "https://rbi.org.in/1", publishedAt: "2026-12-22T00:00:00Z" },
    "2026-12-25"
  );
  const d31 = scorePyqTargetDateFreshness(
    { title: "RBI circular", url: "https://rbi.org.in/1", publishedAt: "2026-12-21T21:36:00Z" },
    "2026-12-25"
  );
  assert.ok(d30 > d31, "Decay must be strictly decreasing with age");
  assert.ok(d30 - d31 < 0.15, `Expected smooth day-3 boundary delta < 0.15, got ${(d30 - d31).toFixed(3)}`);

  // 2. Concave + BM25-style length norm prevents padded fluff from inflating sub-weight over crisp release
  const coreText = "RBI releases Final Amendment Directions 2026 on G-Secs DvP T+1 settlement; Rs 27,455 crore outlay.";
  const paddedText = `${coreText} ${"Background commentary without new statutory rules or numeric anchors. ".repeat(30)}`;
  const crispSub = computePyqFactSubWeight(coreText);
  const paddedSub = computePyqFactSubWeight(paddedText);
  assert.ok(crispSub.multiplier > paddedSub.multiplier, `Expected crisp (${crispSub.multiplier}) > padded (${paddedSub.multiplier})`);

  // 3. Cross-paradigm consensus: independent provider families outrank same-provider repeats
  const merged = mergeParallelSearchResults([
    {
      subQuery: "rbi dvp",
      ok: true,
      backend: "rbi_rss",
      hits: [
        { title: "RBI DvP T+1 Circular", url: "https://www.rbi.org.in/dvp", snippet: "RBI Master Direction", provider: "rbi_rss", score: 0.8 },
        { title: "Repeated Host Article", url: "https://example.com/rep", snippet: "RBI Master Direction", provider: "tavily", score: 0.8 },
      ],
    },
    {
      subQuery: "rbi gsec",
      ok: true,
      backend: "exa",
      hits: [
        { title: "RBI DvP T+1 Circular", url: "https://www.rbi.org.in/dvp", snippet: "RBI Master Direction", provider: "exa", score: 0.8 },
        { title: "Repeated Host Article", url: "https://example.com/rep", snippet: "RBI Master Direction", provider: "tavily", score: 0.8 },
      ],
    },
  ]);
  const crossHit = merged.hits.find(h => h.url === "https://www.rbi.org.in/dvp");
  const repeatHit = merged.hits.find(h => h.url === "https://example.com/rep");
  assert.equal(crossHit.consensusProviders, 2);
  assert.equal(repeatHit.consensusProviders || 1, 1);

  const reranked = rerankAndPruneWebHits({
    query: "RBI Master Direction DvP T+1",
    hits: merged.hits,
    nowMs: Date.parse("2026-12-25T00:00:00Z"),
    maxHits: 2,
  });
  assert.equal(reranked.hits[0].url, "https://www.rbi.org.in/dvp");

  // 4. Official RSS feeds collapse into one provider family (no fake multi-provider boost)
  const rssOnly = mergeParallelSearchResults([
    { subQuery: "q1", ok: true, backend: "rbi_rss", hits: [{ title: "Same", url: "https://www.rbi.org.in/x", snippet: "s", provider: "rbi_rss", score: 0.8 }] },
    { subQuery: "q2", ok: true, backend: "pib_rss", hits: [{ title: "Same", url: "https://www.rbi.org.in/x", snippet: "s", provider: "pib_rss", score: 0.8 }] },
  ]);
  assert.equal(rssOnly.hits[0].consensusProviders || 1, 1);

  // 5. Monotone diversity keeps multiple Tier-1 stories ahead of low-weight filler without day-3.5 cliff
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 25 December 2026", { nowIsoDate: "2026-12-25" });
  const picked = filterAndDiversifyPyqDailyCaHits(
    [
      { title: "RBI circular on PSL 60% norm", url: "https://www.rbi.org.in/1", provider: "rbi_rss", publishedAt: "2026-12-22", score: 0.8 },
      { title: "RBI circular on SLR maintenance", url: "https://www.rbi.org.in/2", provider: "rbi_rss", publishedAt: "2026-12-21", score: 0.8 },
      { title: "SEBI mutual fund TER framework", url: "https://www.sebi.gov.in/3", provider: "sebi_rss", publishedAt: "2026-12-24", score: 0.8 },
      { title: "Local poet obituary passes away", url: "https://example.org/4", publishedAt: "2026-12-25", score: 0.9 },
    ],
    plan,
    { maxHits: 3, targetIsoDate: "2026-12-25" }
  );
  assert.equal(picked.some(h => /obituary/i.test(h.title)), false);
  assert.equal(picked.length, 3);
});

test("live official RSS fixes: decodes numeric entities, blocks title-date double-count, and demotes routine VRR/SEBI orders", async () => {
  const { normalizeSerpSearchHits } = await import("../web/research/mcp/web-search-normalize.js");
  const {
    scorePyqTargetDateFreshness,
    computePyqFactSubWeight,
  } = await import("../web/research/mcp/pyq-current-affairs.js");

  // 1. Numeric decimal & hex HTML entities (e.g. &#8377; / &#x20B9;) decode cleanly in real RBI RSS XML
  const rss = `<rss version="2.0"><channel><item>
    <title>Underwriting Auction for G-Secs for &#8377;36,000 crore &amp; &#x20B9;8,000 crore T-Bills</title>
    <link>https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=999</link>
    <description>Notified amount &nbsp;&#8377;36,000 crore&apos;s cut-off.</description>
    <pubDate>Thu, 31 Dec 2026 06:00:00 GMT</pubDate>
  </item></channel></rss>`;
  const { hits } = normalizeSerpSearchHits("rbi_rss", rss, { query: "", limit: 5 });
  assert.equal(hits.length, 1);
  assert.equal(/&#\d+;|&#x[0-9a-f]+;/i.test(hits[0].title + hits[0].snippet), false);
  assert.match(hits[0].title, /₹36,000 crore & ₹8,000 crore/);

  // 2. Structured publishedAt must NOT double-count target date echoed in the title (no 6.30 spike)
  const vrrFresh = scorePyqTargetDateFreshness(
    {
      title: "RBI to conduct Overnight Variable Rate Repo (VRR) auction under LAF on December 31, 2026",
      url: "https://www.rbi.org.in/vrr",
      publishedAt: "2026-12-31",
    },
    "2026-12-31",
    "31 December 2026"
  );
  assert.equal(vrrFresh, 3.5, `Expected no title-date double-count (3.5), got ${vrrFresh}`);

  // Undated feeds (e.g. PIB/SEBI without pubDate) still get text-level date cue fallback
  const undatedExact = scorePyqTargetDateFreshness(
    { title: "Policy circular released on 31 December 2026", url: "https://www.pib.gov.in/1" },
    "2026-12-31",
    "31 December 2026"
  );
  assert.equal(undatedExact, 2.8);

  // 3. Routine (VRR) auction, fortnightly bank statement, and individual SEBI recovery/settlement orders demote below policy circulars
  const vrrSub = computePyqFactSubWeight(
    "RBI to conduct Overnight Variable Rate Repo (VRR) auction under LAF on December 31, 2026",
    {},
    "ch01"
  );
  const stmtSub = computePyqFactSubWeight(
    "Scheduled Banks’ Statement of Position in India as on December 15, 2026",
    {},
    "ch01"
  );
  const sebiRecoverySub = computePyqFactSubWeight(
    "SEBI Order for Compliance - Completion Order for Recovery Certificate No. 7981 of 2024 against XYZ Pvt Ltd",
    {},
    "ch02"
  );
  const sebiSettlementSub = computePyqFactSubWeight(
    "Settlement order in respect of Summary Settlement Applications in the matter of Altacura AI Fund LLP",
    {},
    "ch02"
  );
  const fsrSub = computePyqFactSubWeight(
    "RBI releases the Financial Stability Report, December 2026 covering CRAR and GNPA ratio",
    { numbers: ["2.6%"] },
    "ch08"
  );
  assert.ok(vrrSub.signals.includes("routine_bulletin_or_auction"));
  assert.ok(stmtSub.signals.includes("routine_bulletin_or_auction"));
  assert.ok(sebiRecoverySub.signals.includes("routine_bulletin_or_auction"));
  assert.ok(sebiSettlementSub.signals.includes("routine_bulletin_or_auction"));
  assert.ok(vrrSub.multiplier < 1.0, `Expected routine VRR < 1.0, got ${vrrSub.multiplier}`);
  assert.ok(sebiRecoverySub.multiplier < 1.0, `Expected SEBI recovery order < 1.0, got ${sebiRecoverySub.multiplier}`);
  assert.ok(fsrSub.multiplier > 1.0, `Expected FSR > 1.0, got ${fsrSub.multiplier}`);

  // 4. Single freshness channel: 2-day-old flagship RBI Digital Banking direction beats same-day routine VRR auction
  const {
    buildPyqCurrentAffairsPlan,
    filterAndDiversifyPyqDailyCaHits,
    matchPyqCompendiumChapters,
  } = await import("../web/research/mcp/pyq-current-affairs.js");
  const plan = buildPyqCurrentAffairsPlan("daily current affairs 31 December 2026", { nowIsoDate: "2026-12-31" });
  const rbiPick = filterAndDiversifyPyqDailyCaHits(
    [
      {
        title: "RBI to conduct Overnight Variable Rate Repo (VRR) auction under LAF on December 31, 2026",
        url: "https://www.rbi.org.in/vrr",
        domain: "rbi.org.in",
        provider: "rbi_rss",
        publishedAt: "2026-12-31",
        score: 0.6,
      },
      {
        title: "Reserve Bank of India (Commercial Banks – Digital Banking Channels Authorisation) Amendment Directions, 2026",
        url: "https://www.rbi.org.in/digital-banking",
        domain: "rbi.org.in",
        provider: "rbi_rss",
        publishedAt: "2026-12-29",
        score: 0.6,
      },
    ],
    plan,
    { maxHits: 1, targetIsoDate: "2026-12-31" }
  );
  assert.equal(rbiPick[0].url, "https://www.rbi.org.in/digital-banking");

  // 5. UN briefing merely quoting "Secretary-General" must NOT pollute ch05 (Appointments & Resignations)
  const unMatches = matchPyqCompendiumChapters(
    "Security Council LIVE: US attack on Cuba. UN Secretary-General António Guterres addressed the Security Council.",
    2
  );
  assert.equal(unMatches.some(m => m.chapter.id === "ch05"), false);
  const realApptMatches = matchPyqCompendiumChapters(
    "Former Deputy Governor appointed as new Chairman of SEBI for a 3-year tenure",
    2
  );
  assert.equal(realApptMatches[0].chapter.id, "ch05");

  // 6. Canonical SEBI/G-Sec/T-Bill terms route to ch02 (not ch04/ch10/ch15) & routine auctions cap below 0.70
  assert.equal(
    matchPyqCompendiumChapters("Securities and Exchange Board of India (Foreign Portfolio Investors) (Second Amendment) Regulations, 2026", 1)[0].chapter.id,
    "ch02"
  );
  assert.equal(
    matchPyqCompendiumChapters("Underwriting Auction for sale of Government Securities for ₹36,000 crore under Scheme of Underwriting", 1)[0].chapter.id,
    "ch02"
  );
  assert.equal(
    matchPyqCompendiumChapters("Settlement order in respect of Summary Settlement Applications in the matter of Altacura AI Absolute Return Fund LLP", 1)[0].chapter.id,
    "ch02"
  );
  const tbillSub = computePyqFactSubWeight(
    "91-Day, 182-Day and 364-Day T-Bill Auction Result: Cut-off 6.45% for ₹8,000 Crore",
    { numbers: ["6.45%", "₹8,000 Crore"] },
    "ch02"
  );
  assert.ok(tbillSub.multiplier <= 0.7, `Expected routine T-Bill auction <= 0.70, got ${tbillSub.multiplier}`);

  // 7. Live SEBI ("31 Dec, 2026 +0530") and TZ-less RBI ("Tue, 29 Dec 2026 16:25:00") pubDate formats parse cleanly
  const sebiXml = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
    <item>
      <title>SEBI (Issue of Capital and Disclosure Requirements) (Second Amendment) Regulations, 2026</title>
      <description>SEBI amends ICDR norms for faster IPO allotments.</description>
      <link>https://www.sebi.gov.in/legal/regulations/dec-2026/icdr-amendment_106564.html</link>
      <pubDate>31 Dec, 2026 +0530</pubDate>
    </item>
  </channel></rss>`;
  const sebiParsed = normalizeSerpSearchHits("sebi_rss", sebiXml, { limit: 4 });
  assert.equal(sebiParsed.hits.length, 1);
  assert.equal(sebiParsed.hits[0].publishedAt, "2026-12-31");

  const rbiXml = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
    <item>
      <title>RBI Master Direction on Digital Lending Updates</title>
      <description>Directs NBFCs to disclose APR clearly.</description>
      <link>https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=29122</link>
      <pubDate>Tue, 29 Dec 2026 16:25:00</pubDate>
    </item>
  </channel></rss>`;
  const rbiParsed = normalizeSerpSearchHits("rbi_rss", rbiXml, { limit: 4 });
  assert.equal(rbiParsed.hits.length, 1);
  assert.equal(rbiParsed.hits[0].publishedAt, "2026-12-29");
});

test("headline extraction, multi-headline weight planning, Bing News RSS unwrap, and SEBI order noise filter", async () => {
  const {
    extractProvidedHeadlines,
    buildPyqCurrentAffairsPlan,
    normalizeSerpSearchHits,
    isPyqDailyCaNoisyHit,
    filterAndDiversifyPyqDailyCaHits,
    annotateHitsWithPyqBlueprint,
    formatPyqCurrentAffairsDocument,
    shouldAutoDeliverDailyCaDocument,
    BANKING_AUTHORITY_FEEDS,
  } = await import("../web/lib/web-search-mcp-core.mjs");

  assert.equal(BANKING_AUTHORITY_FEEDS.rbi_press_releases, "https://m.rbi.org.in/pressreleases_rss.xml");

  const longHeadlinePrompt = [
    "Search and retrieve exam relevant current affairs based on PYQ weights and sub-weights from these headlines:",
    "1. Reserve Bank of India releases revised Priority Sector Lending master directions raising renewable energy loan limit to Rs 35 crore for commercial banks and regional rural banks",
    "2. SEBI amends Mutual Fund Total Expense Ratio framework and disclosure rules for asset management companies effective April 2027 across equity and debt schemes",
    "3. Union Cabinet approves PM Surya Ghar Muft Bijli Yojana phase two expansion with central subsidy outlay of Rs 75021 crore targeting rooftop solar adoption",
    "4. ISRO successfully launches PSLV-C62 mission deploying earth observation satellite from Sriharikota Satish Dhawan Space Centre into sun-synchronous polar orbit",
    "5. WIPO releases Global Innovation Index 2026 ranking India among top 40 economies worldwide with Switzerland retaining first position in innovation performance",
  ].join("\n");
  assert.ok(longHeadlinePrompt.length > 600, "Fixture must exceed old 600-char limit");
  assert.equal(shouldAutoDeliverDailyCaDocument(longHeadlinePrompt), true);

  const extracted = extractProvidedHeadlines(longHeadlinePrompt, 12);
  assert.equal(extracted.length, 5);
  assert.match(extracted[4], /WIPO.*Global Innovation Index 2026/i);

  const plan = buildPyqCurrentAffairsPlan(longHeadlinePrompt, { enableKbHybrid: true, nowIsoDate: "2026-12-24" });
  assert.equal(plan.providedHeadlines?.length, 5);
  assert.equal(plan.expandedSubQueries.length, 5);
  assert.ok(plan.expandedSubQueries.some(q => /WIPO.*Global Innovation Index/i.test(q)), "5th headline must not be truncated");
  assert.ok(plan.matchedChapters.some(m => m.chapter.id === "ch01"));
  assert.ok(plan.matchedChapters.some(m => m.chapter.id === "ch02"));
  assert.ok(plan.matchedChapters.some(m => m.chapter.id === "ch08" || m.chapter.id === "ch10"));

  // Inline semicolon-separated headlines
  const semi = extractProvidedHeadlines("Headlines: RBI hikes repo rate 25 bps; ISRO launches PSLV C62; WIPO Global Innovation Index 2026", 12);
  assert.equal(semi.length, 3);

  // Bing News RSS unwraps valid apiclick redirect URLs and blocks unsafe schemes
  const bingXml = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
    <item>
      <title>RBI revises PSL renewable energy limit to Rs 35 crore</title>
      <description>Reserve Bank of India updates Priority Sector Lending master directions.</description>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=123&amp;url=https%3A%2F%2Fwww.livemint.com%2Findustry%2Fbanking%2Frbi-psl-35-crore.html&amp;c=1</link>
      <pubDate>Thu, 24 Dec 2026 08:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Bad redirect item</title>
      <description>Should not unwrap javascript scheme.</description>
      <link>https://www.bing.com/news/apiclick.aspx?url=javascript%3Aalert(1)</link>
      <pubDate>Thu, 24 Dec 2026 08:30:00 GMT</pubDate>
    </item>
  </channel></rss>`;
  const bingParsed = normalizeSerpSearchHits("bing_news_rss", bingXml, { limit: 6, query: "RBI PSL renewable energy" });
  assert.equal(bingParsed.hits.length, 1);
  assert.equal(bingParsed.hits[0].url, "https://www.livemint.com/industry/banking/rbi-psl-35-crore.html");
  assert.equal(bingParsed.hits[0].provider, "bing_news_rss");

  // SEBI individual appeal/enforcement orders are blocked while broad amendments pass
  assert.equal(
    isPyqDailyCaNoisyHit({
      url: "https://www.sebi.gov.in/enforcement/orders/dec-2026/order-in-appeal-7215_999.html",
      domain: "sebi.gov.in",
      title: "Appeal No. 7215 of 2026 filed by Dhiraj Pal",
      snippet: "Order passed by adjudicating officer in individual recovery proceeding.",
    }),
    true
  );
  assert.equal(
    isPyqDailyCaNoisyHit({
      url: "https://www.sebi.gov.in/legal/regulations/dec-2026/mutual-fund-amendment_1001.html",
      domain: "sebi.gov.in",
      title: "SEBI (Mutual Funds) Amendment Regulations 2026",
      snippet: "SEBI amends TER limit guidelines for asset management companies.",
    }),
    false
  );

  // Prefetched passage boosts fact sub-weight & Pass 0 preserves every matched headline
  const hitsPool = [
    {
      citeKey: "W1",
      url: "https://www.livemint.com/rbi-psl",
      domain: "livemint.com",
      title: "RBI releases revised Priority Sector Lending master directions",
      snippet: "RBI updates renewable energy loan limits.",
      publishedAt: "2026-12-24",
      score: 0.72,
    },
    {
      citeKey: "W2",
      url: "https://www.wipo.int/gii-2026",
      domain: "wipo.int",
      title: "WIPO releases Global Innovation Index 2026",
      snippet: "India ranked 39th while Switzerland tops GII 2026.",
      publishedAt: "2026-12-24",
      score: 0.68,
    },
  ];
  const prefMap = new Map([
    [
      "https://www.livemint.com/rbi-psl",
      {
        title: "RBI releases revised Priority Sector Lending master directions",
        passageText: "Under the Banking Regulation Act, 1949, RBI raised the Priority Sector Lending limit for renewable energy from Rs 30 crore to Rs 35 crore effective April 1, 2027, excluding discoms above threshold.",
      },
    ],
  ]);
  const diversified = filterAndDiversifyPyqDailyCaHits(hitsPool, plan, {
    maxHits: 10,
    prefetchedPassagesByUrl: prefMap,
  });
  assert.equal(diversified.length, 2);
  const annotated = annotateHitsWithPyqBlueprint(diversified, plan, prefMap);
  const rbiAnn = annotated.find(h => h.url === "https://www.livemint.com/rbi-psl");
  assert.ok(rbiAnn.pyqFactSubWeight > 1, `Expected prefetched passage to boost sub-weight, got ${rbiAnn.pyqFactSubWeight}`);
  const doc = formatPyqCurrentAffairsDocument(plan, annotated);
  assert.match(doc.markdown, /## Headline Coverage & Exam Weight \(2\/5 Matched\)/);
  assert.match(doc.markdown, /GAP/);
});

test("createRealtimeWebSearchExecutor handles pasted headlines via Bing News RSS and cools down Gemini 429 fast", async () => {
  let geminiCalls = 0;
  const fetchedUrls = [];
  const exec = createRealtimeWebSearchExecutor({
    rootDir: process.cwd(),
    env: {},
    enableKbHybrid: false,
    enableAutoIndexBanking: false,
    enableAmbiguityFilter: false,
    enableResidualSearch: false,
    enableSpeculativePrefetch: false,
    enablePublicFallback: true,
    getGeminiApiKeys: () => ["fake-key"],
    getServerAiClient: async () => ({
      interactions: {
        create: async () => {
          geminiCalls += 1;
          const err = new Error("429 You exceeded your current quota");
          err.status = 429;
          throw err;
        },
      },
    }),
    fetchImpl: async url => {
      const u = String(url);
      fetchedUrls.push(u);
      if (u.includes("bing.com/news/search")) {
        const q = new URL(u).searchParams.get("q") || "";
        const itemTitle = /WIPO/i.test(q)
          ? "WIPO Global Innovation Index 2026: India ranked 39th"
          : /ISRO/i.test(q)
            ? "ISRO PSLV-C62 launches earth observation satellite"
            : "RBI revises Priority Sector Lending limit to Rs 35 crore";
        const itemUrl = /WIPO/i.test(q)
          ? "https://www.thehindu.com/news/wipo-gii-2026.ece"
          : /ISRO/i.test(q)
            ? "https://www.isro.gov.in/pslv-c62-launch.html"
            : "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=991";
        const xml = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><item>
          <title>${itemTitle}</title>
          <description>${itemTitle} with Rs 35 crore and 39th rank.</description>
          <link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent(itemUrl)}</link>
          <pubDate>Thu, 24 Dec 2026 09:00:00 GMT</pubDate>
        </item></channel></rss>`;
        return new Response(xml, { status: 200, headers: { "Content-Type": "application/rss+xml" } });
      }
      if (u.includes("wikipedia.org") || u.includes("arxiv.org") || u.includes("openalex.org")) {
        throw new Error(`Unexpected academic/wiki fallback hit for headline mode: ${u}`);
      }
      return new Response("<rss><channel></channel></rss>", { status: 200 });
    },
  });

  const query = [
    "Retrieve exam relevant current affairs with weights and sub-weights for these headlines:",
    "1. RBI revises Priority Sector Lending limit to Rs 35 crore",
    "2. ISRO PSLV-C62 launches earth observation satellite",
    "3. WIPO Global Innovation Index 2026 India ranked 39th",
  ].join("\n");

  const res = await exec.executeTool("web_search_realtime", { query, mode: "deep", scope: "web" });
  assert.ok(!res.isError, res.content?.[0]?.text);
  assert.equal(geminiCalls, 1, "Only sub-query 0 should probe Gemini before cooling down");
  assert.equal(res.structuredContent.pyqCurrentAffairs.headlineMatches.length, 3);
  const matchedCount = res.structuredContent.pyqCurrentAffairs.headlineMatches.filter(m => m.matched).length;
  assert.equal(matchedCount, 3);
  assert.ok(fetchedUrls.some(u => u.includes("bing.com/news/search")));
  assert.equal(fetchedUrls.some(u => u.includes("wikipedia.org") || u.includes("arxiv.org")), false);
  assert.match(res.content[0].text, /Headline Coverage \(3\/3 matched/);
});

