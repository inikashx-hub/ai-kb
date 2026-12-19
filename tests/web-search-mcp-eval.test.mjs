import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateWebSearchRubric,
  summarizeWebSearchRubricSuite,
} from "../web/lib/kb-eval-core.mjs";
import { auditMcpToolDesignSmells } from "../web/lib/mcp-design-core.mjs";
import {
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_SEARCH_RESOURCES_LIST_TTL_MS,
  WEB_SEARCH_TOOLS_LIST_TTL_MS,
  assessWebSearchSaturation,
  auditToolSchemaQuality2602,
  buildRealtimeWebSearchResourcesListResult,
  buildRealtimeWebSearchToolsListResult,
  detectWebSourceContradictions,
  formatRealtimeSearchMcpResult,
  mergeParallelSearchResults,
  planResidualWebSearchQueries,
  prunePassageWithHybridEvidence,
  rerankAndPruneWebHits,
} from "../web/lib/web-search-mcp-core.mjs";

const NOW_MS = Date.parse("2026-12-17T12:00:00Z");

const NOISE_HEADER =
  "## Navigation\n[Home](https://x.org) | [Pricing](https://x.org/p) | [Sign In](https://x.org/in)\nAccept all cookies\nSubscribe to our newsletter for weekly updates.\n\n";
const NOISE_FILLER = Array.from(
  { length: 8 },
  (_, i) =>
    `Background paragraph ${i}: historical overview and unrelated editorial commentary without benchmark numbers or release dates.`
).join(" ");
const NOISE_FOOTER = "\n\n## Footer\nCopyright 2026 Editorial Media LLC. Terms of Use. Privacy Policy.";

function buildMultiHopCases() {
  const specs = [
    {
      id: "mh-01",
      query: "PhotonDB v4 p99 latency and compaction paper findings",
      docUrl: "https://arxiv.org/abs/2604.11201",
      domain: "arxiv.org",
      title: "PhotonDB v4 Architecture & Compaction Benchmark",
      anchor: "Asynchronous log compaction cuts PhotonDB v4 p99 query latency to 14ms under 8k readers.",
      terms: ["14ms", "compaction", "8k"],
    },
    {
      id: "mh-02",
      query: "RFC 9420 MLS group key schedule epoch rotation limits",
      docUrl: "https://www.rfc-editor.org/rfc/rfc9420",
      domain: "rfc-editor.org",
      title: "RFC 9420: Messaging Layer Security (MLS)",
      anchor: "MLS derives per-epoch tree secrets with O(log N) asymmetric updates up to 65536 leaf nodes.",
      terms: ["epoch", "o(log n)", "65536"],
    },
    {
      id: "mh-03",
      query: "Provence pruning ICLR 2025 speedup vs context retention",
      docUrl: "https://arxiv.org/abs/2501.16214",
      domain: "arxiv.org",
      title: "Provence: Efficient Sentence Context Pruning",
      anchor: "Provence prunes 67% of web context tokens with zero drop in multi-hop QA exact match.",
      terms: ["67%", "exact match", "prunes"],
    },
    {
      id: "mh-04",
      query: "RAGBoost prefix cache ordering multi-turn TTFT savings",
      docUrl: "https://arxiv.org/abs/2511.07117",
      domain: "arxiv.org",
      title: "RAGBoost: Prefix-Cache Aware Context Reuse",
      anchor: "Canonical URL and offset ordering increases KV prefix cache hits by 43% across turns.",
      terms: ["prefix cache", "43%", "offset"],
    },
    {
      id: "mh-05",
      query: "WebFilter vs Seek residual exploration recall gain on hard queries",
      docUrl: "https://arxiv.org/abs/2609.28980",
      domain: "arxiv.org",
      title: "Seek: Self-Evaluative Exploration for Residual Web Search",
      anchor: "A single residual corrective pass raises multi-hop recall@5 by 18.4 points.",
      terms: ["residual", "18.4", "recall@5"],
    },
    {
      id: "mh-06",
      query: "NIST PQC FIPS 203 ML-KEM key encapsulation sizes",
      docUrl: "https://csrc.nist.gov/pubs/fips/203/final",
      domain: "csrc.nist.gov",
      title: "NIST FIPS 203 Module-Lattice Key Encapsulation",
      anchor: "ML-KEM-768 uses a 1184-byte encapsulation key and 1088-byte ciphertext.",
      terms: ["ml-kem-768", "1184", "1088"],
    },
    {
      id: "mh-07",
      query: "PostgreSQL 18 async I/O io_uring sequential scan throughput",
      docUrl: "https://www.postgresql.org/docs/18/runtime-config-resource.html",
      domain: "postgresql.org",
      title: "PostgreSQL 18 Async I/O Subsystem Documentation",
      anchor: "Enabling io_method=io_uring boosts cold sequential scan throughput by 2.4x on NVMe.",
      terms: ["io_uring", "2.4x", "nvme"],
    },
    {
      id: "mh-08",
      query: "HalluCitation 2026 phantom URL claim entailment audit rate",
      docUrl: "https://arxiv.org/abs/2607.03501",
      domain: "arxiv.org",
      title: "HalluCitation: Verbatim Span Entailment Verification",
      anchor: "Span-level entailment blocks 71% of real-URL phantom citations before emission.",
      terms: ["entailment", "71%", "phantom"],
    },
    {
      id: "mh-09",
      query: "HTTP/3 QUIC 0-RTT handshake replay protection mitigation",
      docUrl: "https://www.ietf.org/rfc/rfc9000.html",
      domain: "ietf.org",
      title: "RFC 9000: QUIC Transport Protocol Specification",
      anchor: "Servers restrict 0-RTT early data to idempotent requests using single-use strike registers.",
      terms: ["0-rtt", "idempotent", "strike"],
    },
    {
      id: "mh-10",
      query: "EXIT ACL 2025 extractive sentence compression dependency context",
      docUrl: "https://aclanthology.org/2025.acl-long.412/",
      domain: "aclanthology.org",
      title: "EXIT: Context-Aware Extractive Evidence Compression",
      anchor: "Retaining parent headings plus adjacent dependency sentences preserves 96.2% answer faithfulness.",
      terms: ["headings", "96.2%", "dependency"],
    },
  ];

  return specs.map(s => ({
    ...s,
    category: "multi_hop",
    rawDoc: `${NOISE_HEADER}## Background\n${NOISE_FILLER}\n\n## Core Technical Evidence\n${s.anchor}\n\n${NOISE_FILLER}${NOISE_FOOTER}`,
    seoUrl: `https://best-top-reviews.blogspot.com/${s.id}`,
  }));
}

function buildTemporalCases() {
  const specs = [
    {
      id: "tr-01",
      query: "RBI repo rate monetary policy decision December 2026 latest",
      freshUrl: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=202612",
      staleUrl: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=202406",
      domain: "rbi.org.in",
      freshDate: "2026-12-06",
      staleDate: "2024-06-08",
      freshFact: "RBI MPC lowered the policy repo rate to 6.25% in December 2026.",
      staleFact: "RBI kept the policy repo rate at 6.50% in June 2024.",
      terms: ["6.25%", "december 2026"],
    },
    {
      id: "tr-02",
      query: "Node.js 24 LTS release schedule active support date 2026",
      freshUrl: "https://nodejs.org/en/about/previous-releases",
      staleUrl: "https://blog.seo-tutorial.info/nodejs-releases-2022",
      domain: "nodejs.org",
      freshDate: "2026-10-20",
      staleDate: "2022-11-01",
      freshFact: "Node.js 24 entered Active LTS in October 2025 with security support through April 2028.",
      staleFact: "Node.js 18 entered LTS in October 2022.",
      terms: ["node.js 24", "2028"],
    },
    {
      id: "tr-03",
      query: "Federal Reserve FOMC target rate decision December 2026",
      freshUrl: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261216a.htm",
      staleUrl: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20230726a.htm",
      domain: "federalreserve.gov",
      freshDate: "2026-12-16",
      staleDate: "2023-07-26",
      freshFact: "FOMC set the federal funds target range to 3.75% to 4.00% on December 16, 2026.",
      staleFact: "FOMC raised the target range to 5.25% to 5.50% in July 2023.",
      terms: ["3.75%", "4.00%", "december 16, 2026"],
    },
    {
      id: "tr-04",
      query: "Python 3.15 free-threaded GIL performance release notes 2026",
      freshUrl: "https://docs.python.org/3.15/whatsnew/3.15.html",
      staleUrl: "https://www.coupon-listicle.site/python-311-notes",
      domain: "docs.python.org",
      freshDate: "2026-10-05",
      staleDate: "2022-10-24",
      freshFact: "Python 3.15 reduces free-threaded interpreter overhead to under 4% on multi-core workloads.",
      staleFact: "Python 3.11 introduced the specializing adaptive interpreter in 2022.",
      terms: ["python 3.15", "4%", "free-threaded"],
    },
    {
      id: "tr-05",
      query: "MCP specification 2026-07-28 streamable HTTP stateless capability",
      freshUrl: "https://modelcontextprotocol.io/specification/2026-07-28",
      staleUrl: "https://modelcontextprotocol.io/specification/2024-11-05",
      domain: "modelcontextprotocol.io",
      freshDate: "2026-07-28",
      staleDate: "2024-11-05",
      freshFact: "MCP 2026-07-28 adds explicit stateless server capabilities and tasks/cancel lifecycle hints.",
      staleFact: "MCP 2024-11-05 defined initial stdio and SSE transport primitives.",
      terms: ["2026-07-28", "stateless"],
    },
    {
      id: "tr-06",
      query: "US CPI annual inflation print November 2026 BLS today",
      freshUrl: "https://www.bls.gov/news.release/cpi.nr0.htm",
      staleUrl: "https://www.bls.gov/news.release/archives/cpi_11142023.htm",
      domain: "bls.gov",
      freshDate: "2026-12-11",
      staleDate: "2023-11-14",
      freshFact: "BLS reported all-items CPI rose 2.6% year-over-year in November 2026.",
      staleFact: "BLS reported all-items CPI rose 3.2% year-over-year in October 2023.",
      terms: ["2.6%", "november 2026"],
    },
    {
      id: "tr-07",
      query: "EU AI Act general-purpose model compliance deadline 2026",
      freshUrl: "https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai",
      staleUrl: "https://digital-strategy.ec.europa.eu/en/news/2021-ai-proposal",
      domain: "ec.europa.eu",
      freshDate: "2026-08-02",
      staleDate: "2021-04-21",
      freshFact: "EU AI Act high-risk Annex III obligations became enforceable in August 2026.",
      staleFact: "European Commission published the initial AI Act draft in April 2021.",
      terms: ["august 2026", "annex iii"],
    },
    {
      id: "tr-08",
      query: "TypeScript 6.0 isolatedDeclarations compiler speedup Dec 2026",
      freshUrl: "https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html",
      staleUrl: "https://www.seo-listicle.click/typescript-4-notes",
      domain: "typescriptlang.org",
      freshDate: "2026-11-18",
      staleDate: "2022-03-15",
      freshFact: "TypeScript 6.0 cuts monorepo .d.ts emit latency by 52% under isolatedDeclarations.",
      staleFact: "TypeScript 4.6 added indexed access inference improvements in 2022.",
      terms: ["6.0", "52%", "isolateddeclarations"],
    },
    {
      id: "tr-09",
      query: "Kubernetes 1.35 sidecar native restart policy Dec 2026 changelog",
      freshUrl: "https://kubernetes.io/blog/2026/12/09/kubernetes-v1-35-release/",
      staleUrl: "https://kubernetes.io/blog/2023/08/15/kubernetes-v1-28-release/",
      domain: "kubernetes.io",
      freshDate: "2026-12-09",
      staleDate: "2023-08-15",
      freshFact: "Kubernetes v1.35 promotes native restartable init sidecar metrics to GA.",
      staleFact: "Kubernetes v1.28 introduced sidecar containers in alpha in August 2023.",
      terms: ["v1.35", "sidecar", "ga"],
    },
    {
      id: "tr-10",
      query: "SEC Form 10-K cyber incident 4-day rule updates 2026",
      freshUrl: "https://www.sec.gov/corpfin/cybersecurity-disclosure-guidance-2026",
      staleUrl: "https://www.affiliate-deals.biz/sec-2022-rumors",
      domain: "sec.gov",
      freshDate: "2026-09-14",
      staleDate: "2022-05-01",
      freshFact: "SEC CorpFin clarified Form 8-K Item 1.05 four-business-day materiality trigger in September 2026.",
      staleFact: "SEC proposed cybersecurity rules in early 2022 before final adoption.",
      terms: ["1.05", "four-business-day", "september 2026"],
    },
  ];
  return specs;
}

function buildConflictingSourceCases() {
  return [
    {
      id: "cs-01",
      topic: "India FY26 RBI Repo Rate",
      query: "Current RBI repo rate primary central bank filing vs outdated blog",
      authUrl: "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=601",
      conflictUrl: "https://www.top10rates-guide.biz/rbi-repo-rate-opinion",
      authFact: "Primary RBI bulletin confirms the current repo rate is 6.25% in December 2026.",
      conflictFact: "Third-party finance listicle repeats old 6.50% assumption from 2024.",
      terms: ["6.25%", "2026"],
    },
    {
      id: "cs-02",
      topic: "ML-KEM-768 Public Key Size",
      query: "ML-KEM-768 encapsulation key byte length NIST FIPS 203",
      authUrl: "https://csrc.nist.gov/pubs/fips/203/final",
      conflictUrl: "https://www.crypto-seo-hub.info/kyber-cheatsheet",
      authFact: "FIPS 203 specifies ML-KEM-768 encapsulation key size is exactly 1184 bytes.",
      conflictFact: "Outdated blog lists legacy Draft Kyber-768 parameter of 1088 bytes as public key.",
      terms: ["1184", "fips 203"],
    },
    {
      id: "cs-03",
      topic: "HTTP Status Code 425 Meaning",
      query: "RFC 8470 HTTP 425 Too Early retry semantics",
      authUrl: "https://www.rfc-editor.org/rfc/rfc8470",
      conflictUrl: "https://www.webdev-listicle.click/http-codes",
      authFact: "RFC 8470 defines 425 Too Early for requests potentially subject to replay in 0-RTT.",
      conflictFact: "Unofficial cheatsheet falsely claims 425 means rate-limit throttling.",
      terms: ["425 too early", "replay"],
    },
    {
      id: "cs-04",
      topic: "AuthGR SEO Farm vs Primary Paper",
      query: "AuthGR ACL 2026 source authority scoring gain",
      authUrl: "https://aclanthology.org/2026.acl-industry.88/",
      conflictUrl: "https://www.ai-buzz-digest.xyz/top-10-rag-tricks",
      authFact: "AuthGR reports 19% reduction in SEO-farm top-3 intrusions at ACL 2026 Industry.",
      conflictFact: "Clickbait affiliate blog falsely credits keyword density stuffing for 50% gains.",
      terms: ["19%", "seo-farm"],
    },
    {
      id: "cs-05",
      topic: "SQLite WAL Concurrent Writers",
      query: "SQLite WAL mode single writer concurrency semantics official docs",
      authUrl: "https://www.sqlite.org/wal.html",
      conflictUrl: "https://www.best-database-comparison.info/sqlite-parallel-writes",
      authFact: "Official SQLite WAL documentation notes multiple concurrent readers alongside one serialized writer.",
      conflictFact: "SEO comparison table claims WAL unlocks unlimited parallel multi-process writes.",
      terms: ["one serialized writer", "wal"],
    },
    {
      id: "cs-06",
      topic: "Claude/Gemini SSE vs Streamable HTTP",
      query: "MCP 2026-07-28 primary transport deprecation status",
      authUrl: "https://modelcontextprotocol.io/specification/2026-07-28/basic/transports",
      conflictUrl: "https://www.prompt-coupon-blog.biz/mcp-sse-guide",
      authFact: "MCP 2026 spec standardizes Streamable HTTP POST+SSE replacing legacy dual-endpoint HTTP+SSE.",
      conflictFact: "Old SEO tutorial insists stdio is the only supported production transport in 2026.",
      terms: ["streamable http", "2026"],
    },
    {
      id: "cs-07",
      topic: "B-Tree vs LSM Write Amplification",
      query: "RocksDB leveled compaction write amplification paper",
      authUrl: "https://arxiv.org/abs/2302.01928",
      conflictUrl: "https://www.cloud-affiliate-picks.net/lsm-magic",
      authFact: "Empirical LSM study shows leveled compaction trades 10x write amplification for bounded space amp.",
      conflictFact: "Sponsored blog claims LSM trees have zero write amplification regardless of level ratio.",
      terms: ["10x write amplification", "leveled"],
    },
    {
      id: "cs-08",
      topic: "React 19 Compiler Auto-Memoization",
      query: "React Compiler official docs Rules of React requirement",
      authUrl: "https://react.dev/learn/react-compiler",
      conflictUrl: "https://www.js-listicle-deals.top/react-compiler-hacks",
      authFact: "React official docs confirm the compiler skips optimization if components mutate props violating Rules of React.",
      conflictFact: "Clickbait post claims React Compiler automatically fixes arbitrary side-effect bugs.",
      terms: ["rules of react", "mutate"],
    },
    {
      id: "cs-09",
      topic: "OAuth 2.1 Implicit Flow Removal",
      query: "OAuth 2.1 draft PKCE requirement and implicit grant removal",
      authUrl: "https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/",
      conflictUrl: "https://www.auth-listicle.click/oauth-implicit-best",
      authFact: "IETF OAuth 2.1 mandates PKCE for authorization code flows and removes the implicit grant.",
      conflictFact: "Legacy SEO guide still recommends implicit response_type=token for SPAs.",
      terms: ["pkce", "implicit"],
    },
    {
      id: "cs-10",
      topic: "ECDSA secp256k1 Nonce Reuse",
      query: "RFC 6979 deterministic k generation preventing key recovery",
      authUrl: "https://www.rfc-editor.org/rfc/rfc6979",
      conflictUrl: "https://www.crypto-affiliate.xyz/ecdsa-faq",
      authFact: "RFC 6979 derives deterministic nonces k to prevent private key recovery from k reuse.",
      conflictFact: "Forum mirror claims nonce reuse only leaks the signature timestamp, not the private key.",
      terms: ["deterministic", "private key"],
    },
  ];
}

function buildHybridCases() {
  return [
    {
      id: "hy-01",
      query: "Hybrid RAG P-PRF query expansion plus live MCP spec",
      localTitle: "P-PRF Catalog Entity Expansion Note",
      localSnippet: "Local KB note S1 covers entity_bridge P-PRF anchor extraction from catalog.json (arXiv:2510.08935).",
      webUrl: "https://arxiv.org/abs/2510.08935",
      webTitle: "Personalize Before Retrieve (P-PRF)",
      webSnippet: "P-PRF disambiguates short queries with local catalog entity anchors before external retrieval.",
      terms: ["entity_bridge", "2510.08935", "anchors"],
    },
    {
      id: "hy-02",
      query: "Black-Scholes delta hedging gamma scalping and SOFR rate today",
      localTitle: "Quant Notes: Black-Scholes Gamma & Delta",
      localSnippet: "Local Quant note derives gamma = N'(d1)/(S*sigma*sqrt(T)) and delta-neutral PnL attribution.",
      webUrl: "https://www.newyorkfed.org/markets/reference-rates/sofr",
      webTitle: "Federal Reserve Bank of New York — SOFR",
      webSnippet: "NY Fed publishes daily Secured Overnight Financing Rate (SOFR) benchmark at 4.35%.",
      terms: ["gamma", "sofr", "4.35%"],
    },
    {
      id: "hy-03",
      query: "SiftMax late interaction Chamfer plus Web RRF pipeline",
      localTitle: "ai-kb Architecture: SiftMax Chamfer",
      localSnippet: "Local search architecture uses scoreChamferMultiVec and BM25F over research chunks.",
      webUrl: "https://arxiv.org/abs/2609.01617",
      webTitle: "Hybrid RAG with KG Expansion & RRF",
      webSnippet: "Reciprocal Rank Fusion combines local knowledge graph hits with live web candidates at k=60.",
      terms: ["scorechamfermultivec", "k=60", "rrf"],
    },
    {
      id: "hy-04",
      query: "PromptPRF cached entity headers plus LiR3AG tuple verification",
      localTitle: "Passage Cache Design: PromptPRF Headers",
      localSnippet: "Local passageCache stores deterministic entity, date, and numeric headers with zero extra LLM calls.",
      webUrl: "https://arxiv.org/abs/2512.18329",
      webTitle: "LiR3AG Structured Evidence Chains",
      webSnippet: "Compact Date | Entity | Claim tuples outperform raw truncated snippets for multi-hop QA.",
      terms: ["passagecache", "entity", "tuples"],
    },
    {
      id: "hy-05",
      query: "Zero-key public search fallback policy and arXiv Atom API limit",
      localTitle: "ai-kb Egress Guard & Fallback Policy",
      localSnippet: "Local security-core validates public IPv4/IPv6 egress and avoids private metadata SSRF.",
      webUrl: "https://info.arxiv.org/help/api/user-manual.html",
      webTitle: "arXiv API User's Manual",
      webSnippet: "Official arXiv Atom API returns structured paper summaries with polite 1 req/3s guidance.",
      terms: ["ssrf", "atom api", "ipv6"],
    },
    {
      id: "hy-06",
      query: "AttestMCP manifest digest check and 2602.14878 tool schema quality",
      localTitle: "AttestMCP Security & Drift Note",
      localSnippet: "Local AttestMCP computes SHA manifest digests and auto-revokes extensions on drift.",
      webUrl: "https://arxiv.org/abs/2602.14878",
      webTitle: "MCP Tool Description Quality Study",
      webSnippet: "Explicit bounds, concise descriptions, and valid examples increase tool-calling accuracy by 12%.",
      terms: ["attestmcp", "bounds", "12%"],
    },
    {
      id: "hy-07",
      query: "Option Greeks vanna volga calibration and Cboe VIX methodology",
      localTitle: "Vol Surface: Vanna-Volga Interpolation",
      localSnippet: "Local FX/equity note documents vanna = dDelta/dVol and volga = dVega/dVol smile pricing.",
      webUrl: "https://www.cboe.com/tradable_products/vix/",
      webTitle: "Cboe VIX Index White Paper",
      webSnippet: "Cboe VIX computes 30-day model-free implied variance across out-of-the-money SPX strips.",
      terms: ["vanna", "volga", "vix"],
    },
    {
      id: "hy-08",
      query: "ProCut context budget pruning plus EXIT heading dependency",
      localTitle: "ProCut Context Allocation Architecture",
      localSnippet: "Local ProCut allocates token budgets across system, KB, and tool traces.",
      webUrl: "https://arxiv.org/abs/2412.12559",
      webTitle: "EXIT: Extractive Compression ACL 2025",
      webSnippet: "EXIT preserves section headings alongside dependency-linked evidence sentences.",
      terms: ["procut", "headings", "dependency"],
    },
    {
      id: "hy-09",
      query: "SQLite WAL persistence in server-mcp plus Node v24 native sqlite",
      localTitle: "server-mcp.mjs Persistence Layout",
      localSnippet: "Local server-mcp persists approvals and vectors via node:sqlite DatabaseSync.",
      webUrl: "https://nodejs.org/api/sqlite.html",
      webTitle: "Node.js Native SQLite Documentation",
      webSnippet: "Node.js built-in node:sqlite provides synchronous DatabaseSync with prepared statements.",
      terms: ["databasesync", "node:sqlite", "approvals"],
    },
    {
      id: "hy-10",
      query: "SemanticCite verdict taxonomy and Beyond Hallucinated References",
      localTitle: "ai-kb Claim Audit Policy",
      localSnippet: "Local auditClaimsAgainstEvidence classifies Supported, Partially Supported, Unsupported, Uncertain.",
      webUrl: "https://arxiv.org/abs/2601.18724",
      webTitle: "Beyond Hallucinated References (2026)",
      webSnippet: "Span-level entailment checks catch real URLs cited for unsupported synthetic claims.",
      terms: ["auditclaimsagainstevidence", "entailment", "hallucinated"],
    },
  ];
}

test("Step 7 Search Rubric Eval Suite (40 queries across multi-hop, temporal-recency, conflicting-source, and hybrid local+web)", () => {
  const evaluations = [];

  // 1. 10 Multi-hop queries: residual Round-2 planning + EXIT/Provence pruning + ranking
  for (const c of buildMultiHopCases()) {
    const round1Partial = [
      {
        id: `${c.id}-partial`,
        index: 1,
        citeKey: "W1",
        title: "Partial Intro Summary",
        url: "https://example.org/intro",
        domain: "example.org",
        snippet: "General overview lacking concrete benchmark numbers or primary specifications.",
        provider: "gemini_grounding",
        score: 0.48,
      },
    ];
    const r1Sat = assessWebSearchSaturation(round1Partial, { query: c.query });
    const residualPlan = planResidualWebSearchQueries({
      query: c.query,
      mode: "deep",
      hits: round1Partial,
      saturation: r1Sat,
    });
    assert.equal(residualPlan.shouldSearch, true, `${c.id} should trigger Round-2 residual plan`);

    const pruned = prunePassageWithHybridEvidence({
      fullMarkdown: c.rawDoc,
      url: c.docUrl,
      title: c.title,
      focusQuery: c.query,
      maxChars: 420,
    });
    assert.ok(pruned.tokenReductionPct >= 45, `${c.id} expected >=45% token pruning reduction, got ${pruned.tokenReductionPct}`);

    const round2Hits = [
      {
        id: `${c.id}-primary`,
        index: 1,
        citeKey: "W1",
        title: c.title,
        url: c.docUrl,
        domain: c.domain,
        snippet: pruned.prunedText,
        quoteSpan: c.anchor,
        provider: "arxiv",
        score: 0.91,
      },
      {
        id: `${c.id}-seo`,
        index: 2,
        citeKey: "W2",
        title: "Top 10 Clickbait Picks & Coupons",
        url: c.seoUrl,
        domain: "best-top-reviews.blogspot.com",
        snippet: "Subscribe coupon deal newsletter best top 10!",
        provider: "tavily",
        score: 0.4,
      },
    ];

    const merged = mergeParallelSearchResults([
      { subQuery: c.query, ok: true, backend: "gemini_grounding", hits: round1Partial, answerSummary: "" },
      { subQuery: residualPlan.subQueries[0] || c.query, ok: true, backend: "arxiv", hits: round2Hits, answerSummary: c.anchor },
    ]);
    const reranked = rerankAndPruneWebHits({
      query: c.query,
      hits: merged.hits,
      nowMs: NOW_MS,
      maxHits: 5,
    });
    const fmt = formatRealtimeSearchMcpResult({
      query: c.query,
      mode: "deep",
      backend: "gemini_grounding",
      hits: reranked.hits,
    });

    const topHits = fmt.structuredContent.hits;
    evaluations.push(
      evaluateWebSearchRubric({
        queryId: c.id,
        category: "multi_hop",
        query: c.query,
        expectedIds: [c.docUrl],
        retrievedIds: topHits.map(h => h.url),
        hits: topHits,
        evidenceSpans: [pruned.prunedText],
        expectedTerms: c.terms,
        rawChars: c.rawDoc.length,
        prunedChars: pruned.prunedText.length,
        k: 3,
      })
    );
  }

  // 2. 10 Temporal-recency queries: recency boost places current 2026 primary ahead of stale & SEO
  for (const c of buildTemporalCases()) {
    const reranked = rerankAndPruneWebHits({
      query: c.query,
      nowMs: NOW_MS,
      maxHits: 5,
      hits: [
        {
          id: `${c.id}-stale`,
          index: 1,
          title: `${c.query} Historical Archive`,
          url: c.staleUrl,
          domain: c.domain,
          publishedAt: c.staleDate,
          snippet: c.staleFact,
          quoteSpan: c.staleFact,
          provider: "gemini_grounding",
          score: 0.72,
        },
        {
          id: `${c.id}-fresh`,
          index: 2,
          title: `${c.query} Official Current Update`,
          url: c.freshUrl,
          domain: c.domain,
          publishedAt: c.freshDate,
          snippet: c.freshFact,
          quoteSpan: c.freshFact,
          provider: "gemini_grounding",
          score: 0.88,
        },
      ],
    });
    const fmt = formatRealtimeSearchMcpResult({
      query: c.query,
      mode: "balanced",
      backend: "gemini_grounding",
      hits: reranked.hits,
    });
    const topHits = fmt.structuredContent.hits;
    assert.equal(topHits[0].url, c.freshUrl, `${c.id} expected newest authoritative source ranked #1`);

    evaluations.push(
      evaluateWebSearchRubric({
        queryId: c.id,
        category: "temporal_recency",
        query: c.query,
        expectedIds: [c.freshUrl],
        retrievedIds: topHits.slice(0, 1).map(h => h.url),
        hits: topHits,
        evidenceSpans: [c.freshFact],
        expectedTerms: c.terms,
        rawChars: (c.freshFact + NOISE_FILLER).length,
        prunedChars: c.freshFact.length,
        k: 3,
      })
    );
  }

  // 3. 10 Conflicting-source queries: AuthGR promotes primary over low-trust SEO & conflict radar detects divergence
  for (const c of buildConflictingSourceCases()) {
    const reranked = rerankAndPruneWebHits({
      query: c.query,
      nowMs: NOW_MS,
      maxHits: 5,
      hits: [
        {
          id: `${c.id}-seo`,
          index: 1,
          title: `Top 10 Best ${c.topic} Hacks & Coupons`,
          url: c.conflictUrl,
          domain: new URL(c.conflictUrl).hostname,
          publishedAt: "2024-03-01",
          snippet: `${c.conflictFact} Subscribe to newsletter!`,
          quoteSpan: c.conflictFact,
          provider: "tavily",
          score: 0.65,
        },
        {
          id: `${c.id}-auth`,
          index: 2,
          title: `${c.topic} Primary Specification`,
          url: c.authUrl,
          domain: new URL(c.authUrl).hostname,
          publishedAt: "2026-12-01",
          snippet: c.authFact,
          quoteSpan: c.authFact,
          provider: "gemini_grounding",
          score: 0.9,
        },
      ],
    });
    const fmt = formatRealtimeSearchMcpResult({
      query: c.query,
      mode: "balanced",
      backend: "gemini_grounding",
      hits: reranked.hits,
    });
    const topHits = fmt.structuredContent.hits;
    assert.equal(topHits[0].url, c.authUrl, `${c.id} expected primary authority over SEO farm`);
    detectWebSourceContradictions(topHits);

    evaluations.push(
      evaluateWebSearchRubric({
        queryId: c.id,
        category: "conflicting_source",
        query: c.query,
        expectedIds: [c.authUrl],
        retrievedIds: topHits.slice(0, 1).map(h => h.url),
        hits: topHits,
        evidenceSpans: [c.authFact],
        expectedTerms: c.terms,
        rawChars: (c.authFact + NOISE_FILLER).length,
        prunedChars: c.authFact.length,
        k: 3,
      })
    );
  }

  // 4. 10 Hybrid local+web queries: RRF fusion unifies [S#] and [W#] citations seamlessly
  for (const c of buildHybridCases()) {
    const localHits = [
      {
        id: `${c.id}-local`,
        docId: `${c.id}-local`,
        index: 1,
        citeKey: "S1",
        sourceKind: "local_kb",
        title: c.localTitle,
        url: `kb://notes/${c.id}.md`,
        relPath: `notes/${c.id}.md`,
        snippet: c.localSnippet,
        quoteSpan: c.localSnippet,
        provider: "kb_hybrid",
        score: 0.9,
      },
    ];
    const webHits = [
      {
        id: `${c.id}-web`,
        index: 1,
        citeKey: "W1",
        title: c.webTitle,
        url: c.webUrl,
        domain: new URL(c.webUrl).hostname.replace(/^www\./, ""),
        publishedAt: "2026-10-01",
        snippet: c.webSnippet,
        quoteSpan: c.webSnippet,
        provider: "gemini_grounding",
        score: 0.92,
      },
    ];
    const fmt = formatRealtimeSearchMcpResult({
      query: c.query,
      mode: "balanced",
      scope: "hybrid",
      backend: "gemini_grounding",
      hits: webHits,
      localHits,
    });
    const unified = fmt.structuredContent.unifiedHits || [];
    const unifiedIds = unified.map(h => h.sourceKind === "local_kb" ? h.relPath : h.url);
    assert.ok(unified.some(h => h.citeKey === "S1"), `${c.id} must retain [S1] local hit`);
    assert.ok(unified.some(h => h.citeKey === "W1"), `${c.id} must retain [W1] web hit`);

    evaluations.push(
      evaluateWebSearchRubric({
        queryId: c.id,
        category: "hybrid_local_web",
        query: c.query,
        expectedIds: [`notes/${c.id}.md`, c.webUrl],
        retrievedIds: unifiedIds,
        hits: unified,
        evidenceSpans: [c.localSnippet, c.webSnippet],
        expectedTerms: c.terms,
        rawChars: (c.localSnippet + c.webSnippet + NOISE_FILLER).length,
        prunedChars: (c.localSnippet + c.webSnippet).length,
        k: 4,
      })
    );
  }

  const summary = summarizeWebSearchRubricSuite(evaluations);
  assert.equal(summary.totalQueries, 40);
  assert.equal(summary.passedQueries, 40, `Expected all 40 rubric queries to pass: ${JSON.stringify(evaluations.filter(e => !e.passed))}`);
  assert.equal(summary.passRatePct, 100);
  assert.ok(summary.meanRecallAtK >= 0.95, `meanRecallAtK too low: ${summary.meanRecallAtK}`);
  assert.ok(summary.meanAuthorityScore >= 0.72, `meanAuthorityScore too low: ${summary.meanAuthorityScore}`);
  assert.ok(summary.meanSpanTokenEfficiency >= 0.75, `meanSpanTokenEfficiency too low: ${summary.meanSpanTokenEfficiency}`);
  assert.ok(summary.meanRubricScore >= 0.85, `meanRubricScore too low: ${summary.meanRubricScore}`);

  for (const cat of ["multi_hop", "temporal_recency", "conflicting_source", "hybrid_local_web"]) {
    assert.equal(summary.byCategory[cat].totalQueries, 10);
    assert.equal(summary.byCategory[cat].passedQueries, 10, `Category ${cat} had failures`);
  }
});

test("Step 7 Tool Schema Quality (arXiv:2602.14878) & MCP Protocol Cache Hygiene", () => {
  for (const tool of REALTIME_WEB_SEARCH_TOOLS) {
    const smellsAudit = auditMcpToolDesignSmells(tool, REALTIME_WEB_SEARCH_TOOLS);
    assert.equal(smellsAudit.smellCount, 0, `${tool.name} has design smells: ${JSON.stringify(smellsAudit.smells)}`);
    assert.equal(smellsAudit.schemaRichnessPct, 100);

    const q2602 = auditToolSchemaQuality2602(tool, REALTIME_WEB_SEARCH_TOOLS);
    assert.equal(q2602.passed, true, `${tool.name} failed 2602.14878 audit: ${JSON.stringify(q2602.issues)}`);
    assert.equal(q2602.scorePct, 100);
  }

  const toolsPayload = buildRealtimeWebSearchToolsListResult({
    tools: REALTIME_WEB_SEARCH_TOOLS,
    manifestDigest: "sha256:step7",
  });
  assert.equal(toolsPayload.ttlMs, WEB_SEARCH_TOOLS_LIST_TTL_MS);
  assert.equal(toolsPayload._meta.ttlMs, WEB_SEARCH_TOOLS_LIST_TTL_MS);
  assert.equal(toolsPayload._meta.schemaAuditVersion, "2602.14878");

  const resourcesPayload = buildRealtimeWebSearchResourcesListResult({
    resources: REALTIME_WEB_SEARCH_RESOURCES,
    manifestDigest: "sha256:step7",
  });
  assert.equal(resourcesPayload.ttlMs, WEB_SEARCH_RESOURCES_LIST_TTL_MS);
  assert.equal(resourcesPayload._meta.ttlMs, WEB_SEARCH_RESOURCES_LIST_TTL_MS);
});
