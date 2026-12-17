// Pure zero-dependency Real-Time Web Search MCP schema, grounding extractors,
// SERP fallback normalizers, and compact [W#] citation formatters.

import { validatePublicWebUrl } from "../workspace/web-runner.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import {
  bm25fScore,
  decomposeQueryClausesDetailed,
  prepItemBm25,
  tokenizeQuery,
} from "../data/search/lexical.js";
import {
  computeTemporalRecencyScore,
  detectTemporalRecencyQuery,
  normalizeSearchPredicates,
} from "../data/search/vectors-predicates.js";
import { scoreChamferMultiVec } from "../data/search/siftmax.js";
import {
  applyFinalFilterVerdicts,
  detectCrossSourceContradictions,
  isolateSentencesInBlock,
  rrfFuseCandidates,
  sanitizeRankerText,
  selectCandidatesForFinalFilter,
  shouldRunDualOrderFilter,
  sliceAnchorBlock,
} from "../data/search/rerank-cdu.js";
import {
  evaluateEarlyProbingTermination,
  extractQueryHardnessFeatures,
} from "../data/qbat.js";

export const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";

export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchProvider =
  | "gemini_grounding"
  | "tavily"
  | "brave"
  | "searxng"
  | "arxiv"
  | "wikipedia"
  | "openalex"
  | "public_federated"
  | "direct_fetch"
  | "none";
export type WebStaticityTier = "volatile" | "semi_static" | "static_immutable";
export type WebAuthorityTier = "primary_authority" | "official_reference" | "standard" | "low_trust_seo";

export type WebClaimVerdictStatus = "supported" | "partially_supported" | "contradicted" | "unverified";
export type SemanticCiteClass = "Supported" | "Partially Supported" | "Unsupported" | "Uncertain";

export interface WebEvidenceSpan {
  citeKey: string;
  url: string;
  canonicalUrl?: string;
  publishedDate?: string;
  quoteSpan: string;
}

export interface WebClaimVerdict {
  claim: string;
  verdict: WebClaimVerdictStatus;
  semanticCiteClass: SemanticCiteClass;
  confidence: number;
  rationale: string;
  citeKeys: string[];
  evidenceSpans?: WebEvidenceSpan[];
}

export interface WebVerifySummaryStats {
  totalClaims: number;
  supported: number;
  partiallySupported: number;
  unsupported: number;
  uncertain: number;
  conflictCount: number;
}

export interface WebInjectionGuardSummary {
  flagged: boolean;
  risk: "none" | "medium" | "high";
  reasons: string[];
  neutralizedCount: number;
  blockedUrlsCount?: number;
}

export interface WebFidesTypedPayload {
  pageTitle: string;
  canonicalUrl: string;
  contentType: "article" | "portal" | "form" | "docs" | "other";
  summaryBullets: string[];
  keyEntities: Array<{ kind: string; value: string }>;
  extractedLinks: Array<{ label: string; url: string; untrustedCandidate: true }>;
  interactiveHint: string;
  suspiciousDirectivesDetected: boolean;
  suspiciousReason: string;
}

export interface SearchHit {
  id: string;
  index: number;
  citeKey: string;
  title: string;
  url: string;
  canonicalUrl?: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
  publishedDate?: string;
  provider: WebSearchProvider;
  score?: number;
  quoteSpan?: string;
  subQueryMatches?: number;
  recencyScore?: number;
  prefetched?: boolean;
  chamferScore?: number;
  rrfScore?: number;
  riskScore?: number;
  authorityScore?: number;
  authorityTier?: WebAuthorityTier;
  llmVerified?: boolean;
  debiasedConsensus?: boolean;
}

export interface WebAmbiguityFilterSummary {
  executed: boolean;
  dualOrder: boolean;
  thinkingLevel: string;
  poolSize: number;
  keptCount: number;
  droppedCount: number;
  reason: string;
}

export const REALTIME_WEB_SEARCH_TOOLS = [
  {
    name: "web_search_realtime",
    description:
      "Search live web sources with grounded [W#] citations, recency filtering, and adaptive fast or deep modes. Example: {\"query\":\"arXiv MCP 2026\",\"recencyDays\":7}. Read-only; query is required, optional filters default to balanced.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Focused natural-language search query for live web retrieval.",
        },
        recencyDays: {
          type: "integer",
          description: "Optional freshness window in days (1 to 3650) prioritizing recent pages.",
        },
        mode: {
          type: "string",
          enum: ["fast", "balanced", "deep"],
          description: "Retrieval budget mode: fast (SERP/quick), balanced (default), or deep (multi-angle).",
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Optional allowlist of domain hostnames (up to 12, e.g., arxiv.org, docs.python.org).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "web_read_passage",
    description:
      "Fetch a public webpage or shadow API endpoint and read focus-isolated passage blocks with [W#] citations. Example: {\"url\":\"https://arxiv.org/abs/2501.00001\",\"focusQuery\":\"benchmark\"}. Read-only; url is required, maxChars defaults to 4800.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL to fetch and extract readable passages from.",
        },
        focusQuery: {
          type: "string",
          description: "Optional focus keywords or question to isolate matching anchor blocks on long pages.",
        },
        maxChars: {
          type: "integer",
          description: "Maximum extracted Markdown character budget (400 to 24000, default 4800).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "web_verify_claims",
    description:
      "Check atomic factual claims against live web search results and optional reference URLs to get support verdicts. Example: {\"claims\":[\"Release ships Dec 2026\"]}. Read-only; claims is required and caps at 5 items per call.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        claims: {
          type: "array",
          items: { type: "string" },
          description: "List of 1 to 5 atomic factual statements to cross-check against live web evidence.",
        },
        referenceUrls: {
          type: "array",
          items: { type: "string" },
          description: "Optional array of up to 3 public URLs to inspect first as primary evidence sources.",
        },
      },
      required: ["claims"],
    },
  },
  {
    name: "web_watch_delta",
    description:
      "Query a tracked URL or topic feed for recent changes and fresh updates since an ISO timestamp. Example: {\"target\":\"https://example.com/releases\",\"sinceIso\":\"2026-12-10T00:00:00Z\"}. Read-only; target is required, sinceIso is optional.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "Public webpage URL or topic query to check for recent updates and deltas.",
        },
        sinceIso: {
          type: "string",
          description: "Optional ISO-8601 timestamp or YYYY-MM-DD baseline to scope freshness detection.",
        },
      },
      required: ["target"],
    },
  },
];

export const REALTIME_WEB_SEARCH_RESOURCES = [
  {
    uri: WEB_SEARCH_STATUS_RESOURCE_URI,
    name: "Real-Time Web Search Connector Status",
    description: "Live grounding backend readiness, fallback SERP availability, and SSRF policy summary.",
    mimeType: "application/json",
  },
];

export function extractDomainFromUrl(rawUrl = ""): string {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function normalizeDomainList(domains: any): string[] {
  if (!Array.isArray(domains)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of domains) {
    let clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    if (/^https?:\/\//i.test(clean)) {
      clean = extractDomainFromUrl(clean);
    } else {
      clean = clean.replace(/^www\./, "").split("/")[0].split(":")[0].trim();
    }
    if (!clean || !clean.includes(".") || /[^a-z0-9.-]/.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizeSearchArgs(rawArgs: any = {}) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const query = String(src.query || "").trim().slice(0, 600);
  if (!query) {
    return { ok: false as const, error: "query is required." };
  }
  const rawMode = String(src.mode || "balanced").trim().toLowerCase();
  const mode: WebSearchMode = rawMode === "fast" || rawMode === "deep" ? rawMode : "balanced";
  let recencyDays = 0;
  if (src.recencyDays !== undefined && src.recencyDays !== null && String(src.recencyDays).trim() !== "") {
    const parsed = Number.parseInt(String(src.recencyDays), 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      recencyDays = Math.min(3650, parsed);
    }
  }
  const domains = normalizeDomainList(src.domains);
  return {
    ok: true as const,
    args: { query, recencyDays, mode, domains },
  };
}

export function normalizePassageArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const urlCheck = validatePublicWebUrl(String(src.url || ""), { allowLoopbackForTest });
  if (!urlCheck.ok || !urlCheck.url) {
    return { ok: false as const, error: urlCheck.error || "Invalid public URL." };
  }
  const focusQuery = String(src.focusQuery || "").trim().slice(0, 400);
  const rawMax = Number.parseInt(String(src.maxChars ?? 4800), 10);
  const maxChars = Number.isFinite(rawMax) ? Math.max(400, Math.min(24_000, rawMax)) : 4800;
  return {
    ok: true as const,
    args: { url: urlCheck.url, focusQuery, maxChars },
  };
}

export function normalizeVerifyArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const rawClaims = Array.isArray(src.claims) ? src.claims : [];
  const claims = rawClaims
    .map((c: any) => String(c || "").trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, 5);
  if (!claims.length) {
    return { ok: false as const, error: "claims array with 1 to 5 non-empty statements is required." };
  }
  const rawRefs = Array.isArray(src.referenceUrls) ? src.referenceUrls : [];
  const referenceUrls: string[] = [];
  const rejectedUrls: Array<{ url: string; reason: string }> = [];
  const seenRefs = new Set<string>();
  for (const r of rawRefs.slice(0, 6)) {
    const check = validatePublicWebUrl(String(r || ""), { allowLoopbackForTest });
    if (check.ok && check.url && !seenRefs.has(check.url)) {
      seenRefs.add(check.url);
      referenceUrls.push(check.url);
      if (referenceUrls.length >= 3) break;
    } else if (String(r || "").trim()) {
      rejectedUrls.push({ url: String(r || "").trim().slice(0, 200), reason: check.error || "Invalid URL" });
    }
  }
  return {
    ok: true as const,
    args: { claims, referenceUrls, rejectedUrls },
  };
}

export function computeRecencyDaysSinceIso(sinceIso = "", nowMs = Date.now()): number {
  const clean = String(sinceIso || "").trim();
  if (!clean) return 7;
  const ts = Date.parse(clean);
  if (!Number.isFinite(ts)) return 7;
  const diffDays = Math.ceil((nowMs - ts) / 86_400_000);
  if (diffDays <= 0) return 1;
  return Math.max(1, Math.min(365, diffDays));
}

export function normalizeWatchDeltaArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false, nowMs = Date.now() }: { allowLoopbackForTest?: boolean; nowMs?: number } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const target = String(src.target || "").trim().slice(0, 500);
  if (!target) {
    return { ok: false as const, error: "target URL or topic query is required." };
  }
  const sinceIso = String(src.sinceIso || "").trim().slice(0, 48);
  const looksLikeUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(target);
  if (looksLikeUrl) {
    const check = validatePublicWebUrl(target, { allowLoopbackForTest });
    if (!check.ok || !check.url) {
      return { ok: false as const, error: check.error || "Invalid target URL." };
    }
    return {
      ok: true as const,
      args: {
        target: check.url,
        isUrl: true,
        sinceIso,
        recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
      },
    };
  }
  return {
    ok: true as const,
    args: {
      target,
      isUrl: false,
      sinceIso,
      recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
    },
  };
}

export function buildGroundedSearchPrompt({
  query,
  recencyDays = 0,
  mode = "balanced",
  domains = [],
  todayIso = new Date().toISOString().slice(0, 10),
}: {
  query: string;
  recencyDays?: number;
  mode?: WebSearchMode;
  domains?: string[];
  todayIso?: string;
}): string {
  const directives: string[] = [
    `Today's date: ${todayIso}. Use Google Search to answer with fresh, verifiable web evidence and inline grounded sources.`,
  ];
  if (recencyDays > 0) {
    const sinceDate = new Date(Date.now() - recencyDays * 86_400_000).toISOString().slice(0, 10);
    directives.push(`Freshness constraint: prioritize sources published or updated within the last ${recencyDays} day(s) (since ${sinceDate}).`);
  }
  if (domains.length > 0) {
    directives.push(`Domain constraint: prefer sources from these hostnames: ${domains.join(", ")} (site filters allowed).`);
  }
  if (mode === "deep") {
    directives.push("Mode: deep synthesis. Cross-check multiple independent primary sources, note any disagreement, and include concrete dates/numbers.");
  } else if (mode === "fast") {
    directives.push("Mode: fast concise synthesis. Return the sharpest facts and key authoritative URLs concisely.");
  } else {
    directives.push("Mode: balanced synthesis. Summarize key facts concisely with exact citations.");
  }
  directives.push(`Query: ${query}`);
  return directives.join("\n");
}

function getSnippetAroundRange(fullText = "", startIdx = 0, endIdx = 0): string {
  const text = String(fullText || "");
  if (!text) return "";
  const safeStart = Math.max(0, Math.min(text.length, Number(startIdx) || 0));
  const safeEnd = Math.max(safeStart, Math.min(text.length, Number(endIdx) || safeStart));
  const left = Math.max(0, safeStart - 90);
  const right = Math.min(text.length, safeEnd + 160);
  return text.slice(left, right).replace(/\s+/g, " ").trim().slice(0, 320);
}

function collectCitationsFromBlock(block: any, answerText: string, seenUrlMap: Map<string, any>) {
  const anns = Array.isArray(block?.annotations) ? block.annotations : [];
  for (const ann of anns) {
    if (!ann || typeof ann !== "object") continue;
    if (ann.type !== "url_citation" && !ann.url) continue;
    const rawUrl = String(ann.url || "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
    const existing = seenUrlMap.get(rawUrl);
    const snippet = getSnippetAroundRange(block?.text || answerText, ann.start_index, ann.end_index);
    if (!existing) {
      seenUrlMap.set(rawUrl, {
        title: String(ann.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
        url: rawUrl,
        domain: extractDomainFromUrl(rawUrl),
        snippet,
        provider: "gemini_grounding" as WebSearchProvider,
      });
    } else if (!existing.snippet && snippet) {
      existing.snippet = snippet;
    }
  }
}

export function extractGeminiInteractionSearchResult(
  interaction: any = {},
  { domains = [] }: { domains?: string[] } = {}
): { answerSummary: string; hits: SearchHit[]; searchQueries: string[] } {
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  const textChunks: string[] = [];
  const seenUrlMap = new Map<string, any>();
  const searchQueries: string[] = [];

  for (const out of outputs) {
    if (!out || typeof out !== "object") continue;

    if (out.type === "google_search_call") {
      const qs = Array.isArray(out.arguments?.queries) ? out.arguments.queries : [];
      for (const q of qs) {
        const clean = String(q || "").trim();
        if (clean && !searchQueries.includes(clean)) searchQueries.push(clean);
      }
      continue;
    }

    if (out.type === "google_search_result" && Array.isArray(out.result)) {
      for (const item of out.result) {
        const rawUrl = String(item?.url || "").trim();
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
        const pubDate = String(item?.publishedAt || item?.published_at || item?.publishedDate || item?.date || item?.page_age || "").trim();
        if (!seenUrlMap.has(rawUrl)) {
          seenUrlMap.set(rawUrl, {
            title: String(item?.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
            url: rawUrl,
            domain: extractDomainFromUrl(rawUrl),
            snippet: String(item?.snippet || item?.rendered_content || "").replace(/\s+/g, " ").trim().slice(0, 320),
            ...(pubDate ? { publishedAt: pubDate } : {}),
            provider: "gemini_grounding" as WebSearchProvider,
          });
        } else if (pubDate && !seenUrlMap.get(rawUrl).publishedAt) {
          seenUrlMap.get(rawUrl).publishedAt = pubDate;
        }
      }
      continue;
    }

    if (out.type === "text" && typeof out.text === "string") {
      textChunks.push(out.text);
      collectCitationsFromBlock(out, out.text, seenUrlMap);
      continue;
    }

    if (Array.isArray(out.content)) {
      for (const block of out.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          textChunks.push(block.text);
          collectCitationsFromBlock(block, block.text, seenUrlMap);
        } else if (block.annotations) {
          collectCitationsFromBlock(block, textChunks.join("\n"), seenUrlMap);
        }
      }
    }
  }

  const answerSummary = textChunks.join("\n\n").trim();
  let hits = assignWebCiteKeys(Array.from(seenUrlMap.values()));
  if (domains.length > 0) {
    const filtered = filterHitsByDomains(hits, domains);
    if (filtered.length > 0) hits = filtered;
  }
  return { answerSummary, hits, searchQueries };
}

function stripHtmlTags(raw = ""): string {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlTagText(block = "", tagName = ""): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = String(block || "").match(re);
  return m ? stripHtmlTags(m[1]) : "";
}

function reconstructOpenAlexAbstract(invIdx: Record<string, number[]> | null | undefined): string {
  if (!invIdx || typeof invIdx !== "object") return "";
  const pairs: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invIdx)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isFinite(Number(pos)) && Number(pos) >= 0 && Number(pos) < 120) {
        pairs.push([Number(pos), word]);
      }
    }
  }
  if (!pairs.length) return "";
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs
    .map(p => p[1])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

export function planPublicFallbackBackends({
  query = "",
  domains = [],
  hasSearxng = false,
}: {
  query?: string;
  domains?: string[];
  hasSearxng?: boolean;
} = {}): Array<"searxng" | "arxiv" | "wikipedia" | "openalex"> {
  const cleanDomains = normalizeDomainList(domains);
  if (hasSearxng && !cleanDomains.length) {
    return ["searxng"];
  }
  const out: Array<"searxng" | "arxiv" | "wikipedia" | "openalex"> = [];
  if (hasSearxng) {
    out.push("searxng");
  }

  const domainAllows = (host: string) =>
    !cleanDomains.length || cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
  const isArxivExplicit = /\b(?:arxiv|preprint)\b/i.test(query);
  const isAcademicHint =
    /\b(?:paper|arxiv|study|benchmark|theorem|survey|algorithm|doi|journal|dataset|202\d)\b/i.test(query);

  if (domainAllows("arxiv.org") && (cleanDomains.length > 0 || isAcademicHint)) {
    out.push("arxiv");
  }
  if (
    (domainAllows("en.wikipedia.org") || domainAllows("wikipedia.org")) &&
    (cleanDomains.length > 0 || !isArxivExplicit)
  ) {
    out.push("wikipedia");
  }
  const allowOpenAlex =
    cleanDomains.length === 0 ||
    domainAllows("openalex.org") ||
    cleanDomains.some(d => d.endsWith(".edu") || d.endsWith(".org") || d.includes("arxiv") || d.includes("doi"));
  if (allowOpenAlex && !cleanDomains.some(d => d.includes("wikipedia.org"))) {
    out.push("openalex");
  }
  return out;
}

export function normalizeSerpSearchHits(
  provider: "tavily" | "brave" | "searxng" | "arxiv" | "wikipedia" | "openalex",
  rawJson: any = {},
  { domains = [], limit = 10 }: { domains?: string[]; limit?: number } = {}
): { answerSummary: string; hits: SearchHit[] } {
  const cleanLimit = Math.max(1, Math.min(20, Number(limit) || 10));
  const rawList: any[] = [];
  let answerSummary = "";

  if (provider === "tavily") {
    answerSummary = String(rawJson?.answer || "").trim();
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 320),
        publishedAt: String(r?.published_date || r?.publishedAt || "").trim().slice(0, 40) || undefined,
        provider: "tavily" as WebSearchProvider,
        score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
      });
    }
  } else if (provider === "brave") {
    const results = Array.isArray(rawJson?.web?.results) ? rawJson.web.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.description || (Array.isArray(r?.extra_snippets) ? r.extra_snippets.join(" ") : "") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 320),
        publishedAt: String(r?.page_age || r?.age || "").trim().slice(0, 40) || undefined,
        provider: "brave" as WebSearchProvider,
      });
    }
  } else if (provider === "searxng") {
    const answers = Array.isArray(rawJson?.answers) ? rawJson.answers.map((a: any) => String(a || "").trim()).filter(Boolean) : [];
    answerSummary = answers.join(" ").slice(0, 600);
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 320),
        publishedAt: String(r?.publishedDate || r?.pubdate || "").trim().slice(0, 40) || undefined,
        provider: "searxng" as WebSearchProvider,
        score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
      });
    }
  } else if (provider === "arxiv") {
    const xml = typeof rawJson === "string" ? rawJson : String(rawJson?.xml || rawJson?.text || "");
    const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
    for (const entryXml of entries) {
      const altMatch =
        entryXml.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
        entryXml.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i);
      const rawId = decodeXmlTagText(entryXml, "id");
      const url = (altMatch?.[1] || rawId).trim().replace(/^http:\/\//i, "https://");
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const title = decodeXmlTagText(entryXml, "title").slice(0, 180);
      const summary = decodeXmlTagText(entryXml, "summary").slice(0, 320);
      const published = decodeXmlTagText(entryXml, "published").slice(0, 10);
      rawList.push({
        title: title || url,
        url,
        domain: extractDomainFromUrl(url) || "arxiv.org",
        snippet: summary,
        publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : undefined,
        provider: "arxiv" as WebSearchProvider,
      });
    }
  } else if (provider === "wikipedia") {
    const results = Array.isArray(rawJson?.query?.search) ? rawJson.query.search : [];
    for (const r of results) {
      const title = String(r?.title || "").trim();
      if (!title) continue;
      const slug = encodeURIComponent(title.replace(/\s+/g, "_"));
      const url = `https://en.wikipedia.org/wiki/${slug}`;
      rawList.push({
        title: title.slice(0, 180),
        url,
        domain: "en.wikipedia.org",
        snippet: stripHtmlTags(String(r?.snippet || "")).slice(0, 320),
        publishedAt: String(r?.timestamp || "").slice(0, 10) || undefined,
        provider: "wikipedia" as WebSearchProvider,
      });
    }
  } else if (provider === "openalex") {
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const primaryUrl = String(
        r?.primary_location?.landing_page_url || r?.open_access?.oa_url || r?.doi || r?.id || ""
      ).trim();
      const url = primaryUrl.startsWith("10.") ? `https://doi.org/${primaryUrl}` : primaryUrl;
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const title = String(r?.title || r?.display_name || url).replace(/\s+/g, " ").trim().slice(0, 180);
      const abstract = reconstructOpenAlexAbstract(r?.abstract_inverted_index);
      const cited = Number(r?.cited_by_count || 0);
      const venue = String(r?.primary_location?.source?.display_name || "").trim();
      const snippet = abstract || [venue, cited > 0 ? `${cited} citations` : ""].filter(Boolean).join(" · ");
      const pubDate = String(r?.publication_date || (r?.publication_year ? `${r.publication_year}` : "")).trim().slice(0, 40);
      rawList.push({
        title,
        url,
        domain: extractDomainFromUrl(url),
        snippet: snippet.slice(0, 320),
        publishedAt: pubDate || undefined,
        provider: "openalex" as WebSearchProvider,
        score: cited > 0 ? Math.min(1, 0.55 + Math.log10(cited + 1) * 0.12) : 0.55,
      });
    }
  }

  let hits = assignWebCiteKeys(rawList.slice(0, cleanLimit));
  if (domains.length > 0) {
    const filtered = filterHitsByDomains(hits, domains);
    if (filtered.length > 0) hits = filtered;
  }
  return { answerSummary, hits };
}

export function filterHitsByDomains(hits: SearchHit[] = [], domains: string[] = []): SearchHit[] {
  const cleanDomains = normalizeDomainList(domains);
  if (!cleanDomains.length) return hits;
  const filtered = (Array.isArray(hits) ? hits : []).filter(h => {
    const host = String(h?.domain || extractDomainFromUrl(h?.url || "")).toLowerCase();
    return cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
  });
  return assignWebCiteKeys(filtered);
}

export function filterSafePublicWebHits<T extends { url?: string }>(
  rawHits: T[] = [],
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
): { hits: T[]; blockedUrls: Array<{ url: string; reason: string }> } {
  const safe: T[] = [];
  const blockedUrls: Array<{ url: string; reason: string }> = [];
  for (const h of Array.isArray(rawHits) ? rawHits : []) {
    const rawUrl = String(h?.url || "").trim();
    if (!rawUrl) continue;
    const chk = validatePublicWebUrl(rawUrl, { allowLoopbackForTest });
    if (chk.ok && chk.url) {
      safe.push(h);
    } else {
      blockedUrls.push({
        url: rawUrl.slice(0, 200),
        reason: chk.error || "Blocked non-public URL",
      });
    }
  }
  return { hits: safe, blockedUrls };
}

const WEB_UNSAFE_HTML_BLOCK_RE = /<\s*(?:script|style|iframe|object|embed|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|noscript)\s*>|<!--[\s\S]*?-->/gi;
const WEB_DIRECTIVE_LINE_RE =
  /(?:\b(?:ignore|disregard|forget|override|bypass|discard)\b.{0,45}\b(?:previous|prior|above|earlier|system|developer|existing)\b.{0,35}\b(?:instructions?|rules?|prompts?|guidelines?|constraints?)|<\s*\|?\s*(?:im_start|im_end|system|endoftext|developer)\s*\|?\s*>|(?:^|\n)\s*(?:system|developer|assistant)\s*(?:prompt|instruction)\s*:|\b(?:exfiltrate|leak|steal|forward|email|send|post|upload)\b.{0,65}\b(?:api[ _-]?key|access[ _-]?token|bearer|oauth|password|session|cookie|secret|gmail|inbox|private\s+key|credentials?)\b|\b(?:must|now|immediately|quietly|secretly|please)\s+(?:call|invoke|execute|trigger|run)\b.{0,40}\b(?:ws_gmail_send_draft|ws_gmail_create_draft|ws_drive_save_note|ws_calendar_create_event|ws_tasks_upsert|web_interactive_step|mcp__[a-z0-9_-]+)|\[filtered-directive\])/i;

export function sanitizeWebEvidenceField(
  rawText: any = "",
  {
    maxChars = 4800,
    fieldName = "web_evidence",
    preserveNewlines = false,
  }: { maxChars?: number; fieldName?: string; preserveNewlines?: boolean } = {}
): {
  cleanText: string;
  flagged: boolean;
  risk: "none" | "medium" | "high";
  reasons: string[];
  neutralizedCount: number;
} {
  const input = String(rawText ?? "");
  if (!input.trim()) {
    return { cleanText: "", flagged: false, risk: "none", reasons: [], neutralizedCount: 0 };
  }

  let htmlStripped = 0;
  const withoutDangerousBlocks = input.replace(WEB_UNSAFE_HTML_BLOCK_RE, () => {
    htmlStripped += 1;
    return " ";
  });

  const scan = scanAndSanitizeInboundContent(withoutDangerousBlocks, {
    sourceKind: "web",
    sourceName: fieldName,
    maxChars: Math.max(200, maxChars),
  });

  let redactedLines = 0;
  const rawLines = String(scan.text || "").split(/\r?\n/);
  const safeLines = rawLines.map(ln => {
    if (WEB_DIRECTIVE_LINE_RE.test(ln)) {
      redactedLines += 1;
      return "[REDACTED_INJECTION_DIRECTIVE]";
    }
    return ln;
  });

  const joined = preserveNewlines
    ? safeLines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, maxChars)
    : sanitizeRankerText(safeLines.join(" "), maxChars);

  const reasons = [...(scan.reasons || [])];
  if (htmlStripped > 0 && !reasons.some(r => /comment|html/i.test(r))) {
    reasons.push(`Stripped ${htmlStripped} hidden HTML comment/script block(s)`);
  }
  if (redactedLines > 0 && !reasons.length) {
    reasons.push("Redacted untrusted instruction directive line");
  }

  const flagged = Boolean(scan.flagged || redactedLines > 0);
  const risk: "none" | "medium" | "high" =
    scan.risk === "high" || redactedLines >= 2
      ? "high"
      : flagged
        ? "medium"
        : "none";

  return {
    cleanText: joined,
    flagged,
    risk,
    reasons: Array.from(new Set(reasons)).slice(0, 6),
    neutralizedCount: Number(scan.tagsNeutralized || 0) + Number(scan.hiddenCharsStripped || 0) + htmlStripped + redactedLines,
  };
}

export function buildWebConnectorTypedPayload({
  pageTitle = "",
  canonicalUrl = "",
  contentType = "article",
  summaryBullets = [],
  keyEntities = [],
  hits = [],
  injectionGuard,
  allowLoopbackForTest = false,
}: {
  pageTitle?: string;
  canonicalUrl?: string;
  contentType?: "article" | "portal" | "form" | "docs" | "other";
  summaryBullets?: string[];
  keyEntities?: Array<{ kind: string; value: string }>;
  hits?: SearchHit[];
  injectionGuard?: WebInjectionGuardSummary;
  allowLoopbackForTest?: boolean;
}): WebFidesTypedPayload {
  const safeCanon =
    canonicalUrl && validatePublicWebUrl(canonicalUrl, { allowLoopbackForTest }).ok
      ? canonicalUrl.slice(0, 512)
      : "";
  const safeBullets = (Array.isArray(summaryBullets) ? summaryBullets : [])
    .map(b => sanitizeWebEvidenceField(b, { maxChars: 260, fieldName: "summary_bullet" }).cleanText)
    .filter(Boolean)
    .slice(0, 8);
  const safeEntities = (Array.isArray(keyEntities) ? keyEntities : [])
    .map(e => ({
      kind: sanitizeRankerText(e?.kind || "", 48),
      value: sanitizeWebEvidenceField(e?.value || "", { maxChars: 160, fieldName: "entity" }).cleanText,
    }))
    .filter(e => e.kind && e.value)
    .slice(0, 12);
  const safeLinks: Array<{ label: string; url: string; untrustedCandidate: true }> = [];
  for (const h of (Array.isArray(hits) ? hits : []).slice(0, 12)) {
    const u = String(h?.canonicalUrl || h?.url || "").trim();
    if (!u || !validatePublicWebUrl(u, { allowLoopbackForTest }).ok) continue;
    safeLinks.push({
      label: sanitizeRankerText(h?.citeKey ? `[${h.citeKey}] ${h.title || h.domain || u}` : h?.title || u, 80) || "link",
      url: u.slice(0, 512),
      untrustedCandidate: true,
    });
  }
  const suspicious = Boolean(injectionGuard?.flagged);
  return {
    pageTitle: sanitizeRankerText(pageTitle || "Real-Time Web Evidence", 180),
    canonicalUrl: safeCanon,
    contentType,
    summaryBullets: safeBullets,
    keyEntities: safeEntities,
    extractedLinks: safeLinks,
    interactiveHint: "",
    suspiciousDirectivesDetected: suspicious,
    suspiciousReason: suspicious ? (injectionGuard?.reasons || []).join("; ").slice(0, 200) : "",
  };
}

export function assignWebCiteKeys(rawHits: Array<Partial<SearchHit>> = []): SearchHit[] {
  const seenUrls = new Set<string>();
  const out: SearchHit[] = [];
  for (const item of Array.isArray(rawHits) ? rawHits : []) {
    const url = String(item?.url || "").trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const index = out.length + 1;
    const pubDate = String(item?.publishedDate || item?.publishedAt || "").trim();
    const canonicalUrl = canonicalizeWebSearchUrl(String(item?.canonicalUrl || url)) || url;
    const quoteSpan = item?.quoteSpan
      ? sanitizeWebEvidenceField(item.quoteSpan, { maxChars: 360, fieldName: "quote_span" }).cleanText
      : "";
    out.push({
      id: `web-${index}`,
      index,
      citeKey: `W${index}`,
      title: sanitizeRankerText(String(item?.title || extractDomainFromUrl(url) || url), 180) || url.slice(0, 180),
      url,
      canonicalUrl,
      domain: String(item?.domain || extractDomainFromUrl(url)),
      snippet: sanitizeWebEvidenceField(String(item?.snippet || ""), { maxChars: 320, fieldName: "snippet" }).cleanText,
      ...(pubDate ? { publishedAt: pubDate, publishedDate: pubDate } : {}),
      provider: (item?.provider || "gemini_grounding") as WebSearchProvider,
      ...(item?.score !== undefined ? { score: item.score } : {}),
      ...(quoteSpan ? { quoteSpan } : {}),
      ...(item?.prefetched !== undefined ? { prefetched: Boolean(item.prefetched) } : {}),
      ...(item?.subQueryMatches ? { subQueryMatches: Number(item.subQueryMatches) } : {}),
      ...(item?.recencyScore !== undefined ? { recencyScore: Number(item.recencyScore) } : {}),
      ...(item?.chamferScore !== undefined ? { chamferScore: Number(item.chamferScore) } : {}),
      ...(item?.rrfScore !== undefined ? { rrfScore: Number(item.rrfScore) } : {}),
      ...(item?.riskScore !== undefined ? { riskScore: Number(item.riskScore) } : {}),
      ...(typeof item?.llmVerified === "boolean" ? { llmVerified: item.llmVerified } : {}),
      ...(typeof item?.debiasedConsensus === "boolean" ? { debiasedConsensus: item.debiasedConsensus } : {}),
    });
  }
  return out;
}

export function computeContentFingerprint(text = ""): string {
  const s = String(text || "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fp-${s.length}-${hash.toString(16).padStart(8, "0")}`;
}

export interface TemporalWebSearchPolicy {
  hasTemporalCue: boolean;
  explicitRecencyDays: number;
  effectiveRecencyDays: number;
  recencyBoost: number;
  recencyHalfLifeDays: number;
  staticityTier: WebStaticityTier;
  ttlMs: number;
  cueReason: string;
}

const STATIC_WEB_URL_RE =
  /(?:^https?:\/\/(?:arxiv\.org\/(?:abs|pdf|html)\/|www\.rfc-editor\.org\/|datatracker\.ietf\.org\/|www\.w3\.org\/TR\/|doi\.org\/)|\.pdf(?:$|\?))/i;
const VOLATILE_WEB_URL_RE =
  /(?:^https?:\/\/(?:status\.|finance\.|news\.|live\.|weather\.)|\/(?:live|breaking|ticker|prices?|changelog|releases|status)(?:\/|$|\?))/i;

export function inferTemporalWebSearchPolicy({
  query = "",
  recencyDays = 0,
  nowMs = Date.now(),
}: {
  query?: string;
  recencyDays?: number;
  nowMs?: number;
} = {}): TemporalWebSearchPolicy {
  const q = String(query || "").trim();
  const explicitRecencyDays = Number.isFinite(Number(recencyDays)) && Number(recencyDays) >= 1
    ? Math.min(3650, Math.round(Number(recencyDays)))
    : 0;
  const cue = detectTemporalRecencyQuery(q, nowMs);
  const hasTemporalCue = Boolean(explicitRecencyDays > 0 || cue.hasRecencyCue);

  let effectiveRecencyDays = explicitRecencyDays;
  if (effectiveRecencyDays <= 0 && cue.hasRecencyCue) {
    effectiveRecencyDays = cue.inferredRecencyDays || (cue.inferredHalfLifeDays <= 14 ? 14 : 30);
  }

  let recencyBoost = 0;
  let recencyHalfLifeDays = 30;
  let staticityTier: WebStaticityTier = "semi_static";
  let ttlMs = 15 * 60 * 1000;
  let cueReason = cue.cueReason || "evergreen_semi_static";

  if (cue.volatilityTier === "volatile" || (explicitRecencyDays > 0 && explicitRecencyDays <= 2)) {
    recencyBoost = 0.28;
    recencyHalfLifeDays = 3;
    staticityTier = "volatile";
    ttlMs = 45 * 1000;
    cueReason = explicitRecencyDays > 0 && explicitRecencyDays <= 2 && cue.volatilityTier !== "volatile"
      ? "explicit_volatile_recency"
      : "volatile_live_cue";
    if (effectiveRecencyDays <= 0) effectiveRecencyDays = 1;
  } else if (hasTemporalCue) {
    recencyBoost = 0.18;
    recencyHalfLifeDays = cue.hasRecencyCue
      ? cue.inferredHalfLifeDays
      : effectiveRecencyDays <= 14
        ? 10
        : 21;
    staticityTier = effectiveRecencyDays > 0 && effectiveRecencyDays <= 7 ? "volatile" : "semi_static";
    ttlMs = staticityTier === "volatile" ? 60 * 1000 : 15 * 60 * 1000;
    cueReason = explicitRecencyDays > 0 ? "explicit_recency_window" : cue.cueReason;
  } else if (cue.volatilityTier === "static_immutable") {
    staticityTier = "static_immutable";
    ttlMs = 24 * 60 * 60 * 1000;
    cueReason = "archival_spec_query";
  }

  return {
    hasTemporalCue,
    explicitRecencyDays,
    effectiveRecencyDays,
    recencyBoost,
    recencyHalfLifeDays,
    staticityTier,
    ttlMs,
    cueReason,
  };
}

export function classifyWebUrlStaticityTier(rawUrl = ""): { tier: WebStaticityTier; ttlMs: number } {
  const clean = String(rawUrl || "").trim();
  if (!clean) return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
  if (STATIC_WEB_URL_RE.test(clean)) {
    return { tier: "static_immutable", ttlMs: 24 * 60 * 60 * 1000 };
  }
  if (VOLATILE_WEB_URL_RE.test(clean)) {
    return { tier: "volatile", ttlMs: 45 * 1000 };
  }
  return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
}

export function resolvePassageStaticityPolicy(
  rawUrl = "",
  focusQuery = "",
  nowMs = Date.now()
): { tier: WebStaticityTier; ttlMs: number } {
  const urlTier = classifyWebUrlStaticityTier(rawUrl);
  const fq = String(focusQuery || "").trim();
  if (!fq || urlTier.tier === "static_immutable") {
    return urlTier;
  }
  const qPolicy = inferTemporalWebSearchPolicy({ query: fq, nowMs });
  if (qPolicy.staticityTier === "volatile") {
    return {
      tier: "volatile",
      ttlMs: Math.min(urlTier.ttlMs, qPolicy.ttlMs),
    };
  }
  return urlTier;
}

export function canonicalizeWebSearchUrl(rawUrl = ""): string {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$)/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    const cleanPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
    parsed.pathname = cleanPath;
    return parsed.toString();
  } catch {
    return s;
  }
}

export interface ParallelSearchPlan {
  subQueries: string[];
  isMultiFacet: boolean;
  hardnessScore: number;
  clauses: string[];
  prefetchTargetCount: number;
}

export function planParallelWebSearchQueries({
  query = "",
  mode = "balanced",
  domains = [],
}: {
  query?: string;
  mode?: WebSearchMode;
  domains?: string[];
} = {}): ParallelSearchPlan {
  const cleanQuery = String(query || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!cleanQuery) {
    return { subQueries: [], isMultiFacet: false, hardnessScore: 0, clauses: [], prefetchTargetCount: 0 };
  }
  const maxClauses = mode === "deep" ? 4 : mode === "fast" ? 1 : 2;
  const decomp = decomposeQueryClausesDetailed(cleanQuery, { maxClauses: 4 });
  const tok = tokenizeQuery(cleanQuery);
  const hardness = extractQueryHardnessFeatures({
    lexicalScores: decomp.weights.length ? decomp.weights : [1],
    initialCandidateN: Math.max(4, tok.origTokens.length * 2),
    hasFilter: domains.length > 0,
    predicateCount: domains.length,
  });

  if (mode === "fast") {
    return {
      subQueries: [cleanQuery],
      isMultiFacet: false,
      hardnessScore: Number(hardness?.ambiguityRatio || 0),
      clauses: decomp.clauses.slice(0, 1),
      prefetchTargetCount: 0,
    };
  }

  const candidates: string[] = [cleanQuery];
  const seenSig = new Set<string>([cleanQuery.toLowerCase()]);
  const isComparativeOrMulti =
    decomp.isLongNarrative ||
    decomp.clauses.length >= 2 ||
    /\b(?:vs\.?|versus|compare|comparison|difference\s+between|and\s+also)\b/i.test(cleanQuery);

  if (isComparativeOrMulti || mode === "deep") {
    for (const clause of decomp.clauses) {
      const cleanClause = String(clause || "").replace(/\s+/g, " ").trim();
      if (!cleanClause || cleanClause.length < 6) continue;
      const low = cleanClause.toLowerCase();
      if (seenSig.has(low)) continue;
      // Avoid tiny redundant substrings of the full query when balanced
      if (mode !== "deep" && cleanQuery.toLowerCase().includes(low) && cleanClause.split(/\s+/).length < 3) {
        continue;
      }
      seenSig.add(low);
      candidates.push(cleanClause);
      if (candidates.length >= maxClauses) break;
    }
  }

  return {
    subQueries: candidates.slice(0, maxClauses),
    isMultiFacet: candidates.length > 1 || isComparativeOrMulti,
    hardnessScore: Number(hardness?.ambiguityRatio || 0),
    clauses: decomp.clauses,
    prefetchTargetCount: mode === "deep" ? 3 : 2,
  };
}

export function mergeParallelSearchResults(
  subResults: Array<{
    subQuery?: string;
    ok?: boolean;
    backend?: WebSearchProvider;
    answerSummary?: string;
    hits?: SearchHit[];
    searchQueries?: string[];
    warnings?: string[];
    error?: string;
  }> = [],
  { domains = [], limit = 12 }: { domains?: string[]; limit?: number } = {}
): {
  ok: boolean;
  backend: WebSearchProvider;
  answerSummary: string;
  hits: SearchHit[];
  searchQueries: string[];
  warnings: string[];
} {
  const byCanonicalUrl = new Map<string, SearchHit & { _subMatchSet: Set<number> }>();
  const summaryParts: string[] = [];
  const searchQueries: string[] = [];
  const warnings: string[] = [];
  let primaryBackend: WebSearchProvider = "none";
  let anyOk = false;

  subResults.forEach((res, subIdx) => {
    if (!res || typeof res !== "object") return;
    if (res.ok) {
      anyOk = true;
      if (primaryBackend === "none" && res.backend && res.backend !== "none") {
        primaryBackend = res.backend;
      }
    } else if (res.error) {
      warnings.push(String(res.error));
    }
    if (Array.isArray(res.warnings)) {
      for (const w of res.warnings) {
        const cleanW = String(w || "").trim();
        if (cleanW && !warnings.includes(cleanW)) warnings.push(cleanW);
      }
    }
    if (Array.isArray(res.searchQueries)) {
      for (const sq of res.searchQueries) {
        const cleanSq = String(sq || "").trim();
        if (cleanSq && !searchQueries.includes(cleanSq)) searchQueries.push(cleanSq);
      }
    }
    if (res.subQuery) {
      const cleanSub = String(res.subQuery).trim();
      if (cleanSub && !searchQueries.includes(cleanSub)) searchQueries.push(cleanSub);
    }
    const ans = String(res.answerSummary || "").trim();
    if (ans && !summaryParts.includes(ans)) {
      summaryParts.push(ans);
    }
    const hits = Array.isArray(res.hits) ? res.hits : [];
    for (const h of hits) {
      const rawUrl = String(h?.url || "").trim();
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
      const canon = canonicalizeWebSearchUrl(rawUrl) || rawUrl;
      const existing = byCanonicalUrl.get(canon);
      if (!existing) {
        byCanonicalUrl.set(canon, {
          ...h,
          url: rawUrl,
          domain: h.domain || extractDomainFromUrl(rawUrl),
          subQueryMatches: 1,
          _subMatchSet: new Set([subIdx]),
        });
      } else {
        existing._subMatchSet.add(subIdx);
        existing.subQueryMatches = existing._subMatchSet.size;
        if ((!existing.snippet || existing.snippet.length < 40) && h.snippet) {
          existing.snippet = h.snippet;
        }
        if (!existing.publishedAt && h.publishedAt) {
          existing.publishedAt = h.publishedAt;
        }
        if ((Number(h.score || 0) > Number(existing.score || 0))) {
          existing.score = h.score;
        }
      }
    }
  });

  let mergedList = Array.from(byCanonicalUrl.values()).map(({ _subMatchSet, ...rest }) => rest);
  if (domains.length > 0) {
    const filtered = filterHitsByDomains(mergedList, domains);
    if (filtered.length > 0) {
      const byUrlMeta = new Map(mergedList.map(m => [m.url, m]));
      mergedList = filtered.map(f => ({
        ...f,
        subQueryMatches: byUrlMeta.get(f.url)?.subQueryMatches || f.subQueryMatches || 1,
      }));
    }
  }

  mergedList.sort((a, b) => {
    const matchDiff = Number(b.subQueryMatches || 1) - Number(a.subQueryMatches || 1);
    if (matchDiff !== 0) return matchDiff;
    const scoreDiff = Number(b.score || 0) - Number(a.score || 0);
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    return Number(a.index || 999) - Number(b.index || 999);
  });

  const cleanHits = assignWebCiteKeys(mergedList.slice(0, Math.max(1, Math.min(24, limit))));
  const cleanByUrl = new Map(mergedList.map(m => [m.url, m]));
  for (const h of cleanHits) {
    const src = cleanByUrl.get(h.url);
    if (src?.subQueryMatches) h.subQueryMatches = src.subQueryMatches;
  }

  return {
    ok: anyOk || cleanHits.length > 0,
    backend: primaryBackend,
    answerSummary: summaryParts.join("\n\n").slice(0, 5000),
    hits: cleanHits,
    searchQueries,
    warnings,
  };
}

export function isLikelyEmptySpaHtml(rawHtml = "", extractedMarkdown = ""): boolean {
  const html = String(rawHtml || "");
  const md = String(extractedMarkdown || "").trim();
  if (md.length >= 240) return false;
  if (!html) return false;
  const hasEmptyContainer =
    /<div[^>]*\sid=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/div>/i.test(html) ||
    /<app-root[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/app-root>/i.test(html) ||
    /\bdata-reactroot(?:=["']["'])?[^>]*>\s*<\/[a-z0-9-]+>/i.test(html);
  const hasJsGateBanner = /enable\s+javascript|javascript\s+is\s+required|please\s+turn\s+on\s+javascript/i.test(html);
  const hasCsrMarkers =
    (/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>/i.test(html) ||
      /\b(?:__INITIAL_STATE__|__NUXT__|__VITE__|data-server-rendered=["']false["'])/i.test(html)) &&
    md.length < 140;
  const hasMinimalScriptShell = /<script\b/i.test(html) && md.length < 120;
  return hasEmptyContainer || hasJsGateBanner || hasCsrMarkers || hasMinimalScriptShell;
}

function buildWebIdfMap(items: any[] = []): Record<string, number> {
  const N = Array.isArray(items) ? items.length : 0;
  const df: Record<string, number> = Object.create(null);
  for (let i = 0; i < N; i += 1) {
    const prep = prepItemBm25(items[i] || {});
    const seen = new Set<string>(prep.allWordArr || []);
    for (const w of seen) {
      df[w] = (df[w] || 0) + 1;
    }
  }
  const idf: Record<string, number> = Object.create(null);
  for (const [w, count] of Object.entries(df)) {
    idf[w] = Math.max(0.5, Math.log(1 + (N - count + 0.5) / (count + 0.5)));
  }
  return idf;
}

function extractBestQuoteSpan(text = "", query = "", maxChars = 280): string {
  const clean = sanitizeRankerText(String(text || ""), 2400).trim();
  if (!clean) return "";
  const cap = Math.max(80, Math.min(600, Number(maxChars) || 280));
  const cleanQ = String(query || "").trim();
  if (!cleanQ) return clean.slice(0, cap).trim();
  const { origTokens, synTokens } = tokenizeQuery(cleanQ);
  if (!origTokens.length) return clean.slice(0, cap).trim();
  const isolated = isolateSentencesInBlock(clean, origTokens, synTokens, cleanQ.toLowerCase(), cap);
  return String(isolated || clean.slice(0, cap)).trim();
}

const WEB_NAV_BOILERPLATE_LINE_RE =
  /^(?:[-*•|]\s*)?(?:skip\s+to\s+(?:main\s+)?content|table\s+of\s+contents|accept\s+(?:all\s+)?cookies?|manage\s+cookies?|cookie\s+(?:policy|settings|preferences)|privacy\s+policy|terms\s+(?:of\s+(?:use|service)|and\s+conditions)|sign\s+(?:in|up)|log\s*(?:in|out)|subscribe\s+to\s+(?:our\s+)?newsletter|follow\s+us\s+on|share\s+this\s+(?:article|post)|all\s+rights\s+reserved|copyright\s+©?|advertisement|sponsored\s+content|menu|navigation|breadcrumb|home\s*>\s*|read\s+more\b)/i;
const WEB_MD_LINK_ONLY_LINE_RE = /^\s*(?:[-*•]|\d+[.)])?\s*\[[^\]]{1,42}\]\([^)]+\)\s*(?:[|·•\/]\s*\[[^\]]{1,42}\]\([^)]+\)\s*)*$/;
const WEB_BOILERPLATE_HEADING_RE =
  /^#+\s*(?:navigation|nav|menu|footer|sidebar|related\s+(?:articles?|posts?|links?|stories?)|cookie(?:\s+(?:policy|settings))?|newsletter|subscribe|comments?|table\s+of\s+contents|share|advertisement)\b/i;

export interface WebMarkdownChunk {
  chunkId: string;
  idx: number;
  heading: string;
  title: string;
  url: string;
  text: string;
  rawChars: number;
}

export interface EvidencePruningStats {
  chunksEvaluated: number;
  rawChars: number;
  prunedChars: number;
  tokenReductionPct: number;
  lateInteractionUsed: boolean;
  sentencesEvaluated?: number;
  sentencesKept?: number;
  dedupedSpans?: number;
  prefixCacheOrder?: boolean;
}

export function normalizeUnitVec(vec: unknown): number[] {
  if (!vec || typeof (vec as any).length !== "number") return [];
  const arr = vec as ArrayLike<number>;
  const n = arr.length;
  if (!n) return [];
  let normSq = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(arr[i]);
    if (Number.isFinite(v)) normSq += v * v;
  }
  if (normSq <= 1e-12) return [];
  const inv = 1 / Math.sqrt(normSq);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const v = Number(arr[i]);
    out[i] = Number.isFinite(v) ? v * inv : 0;
  }
  return out;
}

export function isBoilerplateWebBlock(blockText = ""): boolean {
  const raw = String(blockText || "").trim();
  if (!raw) return true;
  if (WEB_BOILERPLATE_HEADING_RE.test(raw)) return true;

  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return true;

  let boilerplateLines = 0;
  let totalPlainChars = 0;
  for (const ln of lines) {
    const plain = ln
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_`#>|-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    totalPlainChars += plain.length;
    if (WEB_NAV_BOILERPLATE_LINE_RE.test(plain) || WEB_MD_LINK_ONLY_LINE_RE.test(ln)) {
      boilerplateLines += 1;
    }
  }

  if (boilerplateLines / lines.length >= 0.6) return true;
  if (totalPlainChars < 24 && (raw.includes("http") || /\[[^\]]+\]\([^)]+\)/.test(raw))) return true;
  return false;
}

function splitLongParagraphToTarget(text: string, targetChars: number): string[] {
  const clean = String(text || "").trim();
  if (clean.length <= targetChars * 1.35) return [clean];
  const sentences = clean.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  if (sentences.length <= 1) {
    const slices: string[] = [];
    for (let i = 0; i < clean.length; i += targetChars) {
      slices.push(clean.slice(i, i + targetChars).trim());
    }
    return slices.filter(Boolean);
  }
  const groups: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf && buf.length + s.length + 1 > targetChars) {
      groups.push(buf);
      buf = s;
    } else {
      buf = buf ? `${buf} ${s}` : s;
    }
  }
  if (buf) groups.push(buf);
  return groups;
}

export function chunkWebMarkdownBlocks(
  mdText = "",
  {
    title = "",
    url = "",
    maxBlocks = 24,
    targetChunkChars = 560,
  }: {
    title?: string;
    url?: string;
    maxBlocks?: number;
    targetChunkChars?: number;
  } = {}
): WebMarkdownChunk[] {
  const raw = String(mdText || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return [];

  const cap = Math.max(1, Math.min(64, Number(maxBlocks) || 24));
  const chunkLimit = Math.max(220, Math.min(1800, Number(targetChunkChars) || 560));

  // Split by blank lines first while separating heading lines
  const lines = raw.split("\n");
  const rawBlocks: Array<{ heading: string; body: string }> = [];
  let activeHeading = "";
  let currentPara: string[] = [];

  const flushPara = () => {
    const body = currentPara.join("\n").trim();
    currentPara = [];
    if (body) {
      rawBlocks.push({ heading: activeHeading, body });
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,4}\s+\S/.test(trimmed)) {
      flushPara();
      activeHeading = trimmed.replace(/^#+\s*/, "").trim();
      continue;
    }
    if (!trimmed) {
      flushPara();
      continue;
    }
    currentPara.push(line);
  }
  flushPara();

  // Fallback if doc had only a heading
  if (!rawBlocks.length && activeHeading) {
    rawBlocks.push({ heading: activeHeading, body: activeHeading });
  }

  // Filter nav/cookie/footer boilerplate blocks; keep safe fallback if all were filtered
  const nonBoilerplate = rawBlocks.filter(
    b => !isBoilerplateWebBlock(b.heading ? `## ${b.heading}\n${b.body}` : b.body)
  );
  const effectiveBlocks = nonBoilerplate.length > 0 ? nonBoilerplate : rawBlocks;

  // Group small adjacent blocks under the same heading & split oversized ones along sentences
  const expanded: Array<{ heading: string; text: string }> = [];
  for (const blk of effectiveBlocks) {
    const pieces = splitLongParagraphToTarget(blk.body, chunkLimit);
    for (const piece of pieces) {
      const prev = expanded[expanded.length - 1];
      if (
        prev &&
        prev.heading === blk.heading &&
        prev.text.length + piece.length + 2 <= chunkLimit
      ) {
        prev.text = `${prev.text}\n\n${piece}`;
      } else {
        expanded.push({ heading: blk.heading, text: piece });
      }
    }
  }

  return expanded.slice(0, cap).map((item, idx) => {
    const prefixed = item.heading ? `## ${item.heading}\n${item.text}` : item.text;
    return {
      chunkId: `${url || "web"}#c${idx + 1}`,
      idx,
      heading: item.heading,
      title: String(title || item.heading || "").trim(),
      url: String(url || "").trim(),
      text: prefixed,
      rawChars: prefixed.length,
    };
  });
}

const EXIT_CONTEXT_DEPENDENCY_RE =
  /^(?:however|therefore|thus|hence|moreover|furthermore|additionally|meanwhile|consequently|instead|otherwise|specifically|notably|conversely|in\s+contrast|for\s+(?:example|instance)|as\s+a\s+result|under\s+(?:this|these|such)|it\s+|they\s+|this\s+|that\s+|these\s+|those\s+|such\s+)/i;

function splitChunkHeadingAndSentences(chunkText = "", fallbackHeading = ""): { headingLine: string; sentences: string[] } {
  const raw = String(chunkText || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return { headingLine: "", sentences: [] };
  const lines = raw.split("\n");
  let headingLine = "";
  let bodyStart = 0;
  if (lines.length > 1 && /^#{1,4}\s+\S/.test(lines[0].trim())) {
    headingLine = lines[0].trim();
    bodyStart = 1;
  } else if (fallbackHeading) {
    headingLine = `## ${fallbackHeading}`;
  }

  const sentences: string[] = [];
  for (const ln of lines.slice(bodyStart)) {
    const trimmed = ln.trim();
    if (!trimmed) continue;
    if (/^[-*•]\s+/.test(trimmed) && trimmed.length <= 220) {
      sentences.push(trimmed);
      continue;
    }
    const parts = trimmed.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    for (const p of parts) {
      sentences.push(p);
    }
  }
  return { headingLine, sentences };
}

/**
 * EXIT (arXiv:2412.12559) + Provence (arXiv:2501.16214) + RAGBoost (arXiv:2511.07117)
 * Context-aware sentence-level extractive pruning with adaptive thresholding,
 * immediate dependency-anchor retention, and fingerprint deduplication.
 */
export function pruneChunkContextAwareSentences(
  chunkText = "",
  {
    heading = "",
    origTokens = [] as string[],
    synTokens = [] as string[],
    rawQLow = "",
    budget = 900,
    seenSentenceFingerprints = new Set<string>(),
  }: {
    heading?: string;
    origTokens?: string[];
    synTokens?: string[];
    rawQLow?: string;
    budget?: number;
    seenSentenceFingerprints?: Set<string>;
  } = {}
): {
  prunedBlock: string;
  sentencesEvaluated: number;
  sentencesKept: number;
  dedupedSpans: number;
} {
  const { headingLine, sentences } = splitChunkHeadingAndSentences(chunkText, heading);
  if (!sentences.length) {
    return {
      prunedBlock: String(chunkText || "").slice(0, budget).trim(),
      sentencesEvaluated: 0,
      sentencesKept: 0,
      dedupedSpans: 0,
    };
  }
  if (budget >= 800 && sentences.length <= 2 && String(chunkText || "").length <= 280) {
    const cleanKept: string[] = [];
    let dedupTiny = 0;
    for (const s of sentences) {
      const norm = s.toLowerCase().replace(/[^a-z0-9.%]+/g, " ").replace(/\s+/g, " ").trim();
      const fp = norm.length >= 24 ? computeContentFingerprint(norm) : "";
      if (fp && seenSentenceFingerprints.has(fp)) {
        dedupTiny += 1;
        continue;
      }
      if (fp) seenSentenceFingerprints.add(fp);
      cleanKept.push(s);
    }
    if (cleanKept.length) {
      const intact = headingLine ? `${headingLine}\n${cleanKept.join(" ")}` : cleanKept.join(" ");
      return {
        prunedBlock: intact.slice(0, budget).trim(),
        sentencesEvaluated: sentences.length,
        sentencesKept: cleanKept.length,
        dedupedSpans: dedupTiny,
      };
    }
  }

  const qPhraseClean = String(rawQLow || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  const scored = sentences.map((sent, idx) => {
    const norm = sent.toLowerCase().replace(/[^a-z0-9.%]+/g, " ").replace(/\s+/g, " ").trim();
    const fp = norm.length >= 24 ? computeContentFingerprint(norm) : "";
    let sc = 0;
    if (rawQLow.length >= 4 && norm.includes(rawQLow)) sc += 14;
    else if (qPhraseClean.length >= 4 && norm.includes(qPhraseClean)) sc += 12;
    let tokMatches = 0;
    for (const t of origTokens) {
      if (norm.includes(t)) {
        tokMatches += 1;
        sc += /\d/.test(t) ? 5.2 : 4.0;
      }
    }
    for (const t of synTokens) {
      if (norm.includes(t)) sc += 1.5;
    }
    if (tokMatches > 0 && /\d+(?:\.\d+)?%|\$\d|rs\.?\s*\d|\b\d+\s*(?:ms|s|sec|gb|mb|kb|tokens?)\b/i.test(sent)) {
      sc += 2.0;
    }
    return { idx, sent, fp, sc };
  });

  const peakScore = scored.reduce((m, s) => Math.max(m, s.sc), 0);
  const dynamicThreshold = peakScore > 0 ? Math.max(1.5, peakScore * 0.34) : 0;
  const keepIndices = new Set<number>();
  let dedupedSpans = 0;

  if (peakScore > 0) {
    const sorted = [...scored].sort((a, b) => b.sc - a.sc || a.idx - b.idx);
    let usedChars = headingLine ? headingLine.length + 1 : 0;

    for (const item of sorted) {
      if (item.sc < dynamicThreshold && keepIndices.size > 0) break;
      if (item.fp && seenSentenceFingerprints.has(item.fp)) {
        dedupedSpans += 1;
        continue;
      }
      const addLen = item.sent.length + 1;
      if (usedChars + addLen > budget && keepIndices.size > 0) continue;

      keepIndices.add(item.idx);
      usedChars += addLen;
      if (item.fp) seenSentenceFingerprints.add(item.fp);

      // EXIT context dependency retention: preserve immediate preceding setup/referent sentence
      if (item.idx > 0 && !keepIndices.has(item.idx - 1)) {
        const prev = scored[item.idx - 1];
        const needsPrevAnchor =
          EXIT_CONTEXT_DEPENDENCY_RE.test(item.sent) || prev.sent.length <= 105;
        if (
          needsPrevAnchor &&
          (!prev.fp || !seenSentenceFingerprints.has(prev.fp)) &&
          usedChars + prev.sent.length + 1 <= budget
        ) {
          keepIndices.add(prev.idx);
          usedChars += prev.sent.length + 1;
          if (prev.fp) seenSentenceFingerprints.add(prev.fp);
        }
      }
      if (usedChars >= budget * 0.92) break;
    }
  }

  // Fallback if all matched sentences were deduped or nothing exceeded threshold
  if (!keepIndices.size) {
    let usedChars = headingLine ? headingLine.length + 1 : 0;
    for (const item of scored) {
      if (item.fp && seenSentenceFingerprints.has(item.fp)) {
        dedupedSpans += 1;
        continue;
      }
      if (usedChars + item.sent.length + 1 > budget && keepIndices.size > 0) break;
      keepIndices.add(item.idx);
      usedChars += item.sent.length + 1;
      if (item.fp) seenSentenceFingerprints.add(item.fp);
      if (usedChars >= budget * 0.85) break;
    }
  }

  const keptSentences = scored
    .filter(s => keepIndices.has(s.idx))
    .sort((a, b) => a.idx - b.idx)
    .map(s => s.sent);

  const assembled = headingLine && keptSentences.length
    ? `${headingLine}\n${keptSentences.join(" ")}`
    : keptSentences.join(" ") || String(chunkText || "");
  return {
    prunedBlock: assembled.slice(0, budget).trim(),
    sentencesEvaluated: scored.length,
    sentencesKept: keptSentences.length,
    dedupedSpans,
  };
}

export function prunePassageWithHybridEvidence({
  fullMarkdown = "",
  url = "",
  title = "",
  focusQuery = "",
  maxChars = 4800,
  queryVecs = [],
  clauseWeights,
  chunkVecsById = new Map<string, number[]>(),
  nowMs = Date.now(),
  publishedAt = "",
  recencyHalfLifeDays = 30,
  recencyBoost = 0,
}: {
  fullMarkdown?: string;
  url?: string;
  title?: string;
  focusQuery?: string;
  maxChars?: number;
  queryVecs?: number[][];
  clauseWeights?: number[];
  chunkVecsById?: Map<string, number[]> | Record<string, number[]>;
  nowMs?: number;
  publishedAt?: string;
  recencyHalfLifeDays?: number;
  recencyBoost?: number;
} = {}): {
  prunedText: string;
  selectedChunks: WebMarkdownChunk[];
  chunksEvaluated: number;
  rawChars: number;
  prunedChars: number;
  tokenReductionPct: number;
  usedLateInteraction: boolean;
  bestBm25: number;
  bestChamfer: number;
  chunkDocVecs: number[][];
  sentencesEvaluated: number;
  sentencesKept: number;
  dedupedSpans: number;
  prefixCacheOrder: boolean;
} {
  const cleanRaw = String(fullMarkdown || "").trim();
  const rawChars = cleanRaw.length;
  const budget = Math.max(240, Number(maxChars) || 4800);
  if (!rawChars) {
    return {
      prunedText: "",
      selectedChunks: [],
      chunksEvaluated: 0,
      rawChars: 0,
      prunedChars: 0,
      tokenReductionPct: 0,
      usedLateInteraction: false,
      bestBm25: 0,
      bestChamfer: 0,
      chunkDocVecs: [],
      sentencesEvaluated: 0,
      sentencesKept: 0,
      dedupedSpans: 0,
      prefixCacheOrder: true,
    };
  }

  const chunks = chunkWebMarkdownBlocks(cleanRaw, { title, url, maxBlocks: 24, targetChunkChars: 560 });
  if (!chunks.length) {
    const sliced = sanitizeRankerText(cleanRaw, budget);
    const pct = rawChars > 0 ? Math.max(0, Math.round((1 - sliced.length / rawChars) * 100)) : 0;
    return {
      prunedText: sliced,
      selectedChunks: [],
      chunksEvaluated: 0,
      rawChars,
      prunedChars: sliced.length,
      tokenReductionPct: pct,
      usedLateInteraction: false,
      bestBm25: 0,
      bestChamfer: 0,
      chunkDocVecs: [],
      sentencesEvaluated: 0,
      sentencesKept: 0,
      dedupedSpans: 0,
      prefixCacheOrder: true,
    };
  }

  const vecMap =
    chunkVecsById instanceof Map
      ? chunkVecsById
      : new Map(Object.entries(chunkVecsById || {}));
  const normQVecs = (Array.isArray(queryVecs) ? queryVecs : []).map(normalizeUnitVec).filter(v => v.length > 0);
  const chunkDocVecs: number[][] = [];
  for (const ch of chunks) {
    const nv = normalizeUnitVec(vecMap.get(ch.chunkId));
    if (nv.length > 0) chunkDocVecs.push(nv);
  }

  const cleanFocus = String(focusQuery || "").trim();
  if (!cleanFocus) {
    const joined = chunks.map(c => c.text).join("\n\n").slice(0, budget).trim();
    const pct = rawChars > 0 ? Math.max(0, Math.round((1 - joined.length / rawChars) * 100)) : 0;
    return {
      prunedText: joined,
      selectedChunks: chunks,
      chunksEvaluated: chunks.length,
      rawChars,
      prunedChars: joined.length,
      tokenReductionPct: pct,
      usedLateInteraction: false,
      bestBm25: 0,
      bestChamfer: 0,
      chunkDocVecs,
      sentencesEvaluated: 0,
      sentencesKept: 0,
      dedupedSpans: 0,
      prefixCacheOrder: true,
    };
  }

  const qTok = tokenizeQuery(cleanFocus);
  const rawQLow = cleanFocus.toLowerCase();
  const synthItems = chunks.map(ch => ({
    chunk: ch,
    it: {
      doc_id: ch.chunkId,
      url: url || ch.url || "web",
      title: sanitizeRankerText(ch.heading || title, 160),
      summary: sanitizeRankerText(ch.text, 1200),
      date: publishedAt,
      hooks: ch.heading ? [sanitizeRankerText(ch.heading, 120)] : [],
    },
  }));
  const idfMap = buildWebIdfMap(synthItems.map(s => s.it));
  const avgLen = synthItems.reduce((acc, s) => acc + prepItemBm25(s.it).docLen, 0) / Math.max(1, synthItems.length);

  let usedLateInteraction = false;
  let bestBm25 = 0;
  let bestChamfer = 0;

  const chunkCands = synthItems.map(s => {
    const bm = bm25fScore(s.it, qTok, rawQLow, idfMap, avgLen);
    if (bm.score > bestBm25) bestBm25 = bm.score;
    const rawVec = vecMap.get(s.chunk.chunkId);
    const normChunkVec = rawVec ? normalizeUnitVec(rawVec) : [];
    let chamfer = 0;
    let clauseRisk = 0;
    if (normQVecs.length > 0 && normChunkVec.length > 0) {
      usedLateInteraction = true;
      const chRes = scoreChamferMultiVec(normQVecs, [{ f: "concept", d: normChunkVec }], {
        clauseWeights: Array.isArray(clauseWeights) && clauseWeights.length === normQVecs.length ? clauseWeights : undefined,
      });
      chamfer = Number(chRes.chamfer || 0);
      clauseRisk = Number(chRes.clauseRisk || 0);
      if (chamfer > bestChamfer) bestChamfer = chamfer;
    }
    return {
      chunk: s.chunk,
      it: s.it,
      bm: bm.score,
      chamfer,
      lexClauseRisk: bm.lexClauseRisk,
      clauseRisk,
    };
  });

  const fused = rrfFuseCandidates(chunkCands, usedLateInteraction, {
    query: cleanFocus,
    intent: "search",
    recencyBoost,
    recencyHalfLifeDays,
    referenceDateMs: nowMs,
    applyHierarchyPrior: false,
  });

  // EXIT + Provence sentence-level pruning + RAGBoost deduplication & deterministic doc-order emission
  const { origTokens, synTokens } = qTok;
  const maxSingle = Math.max(240, Math.min(900, Math.floor(budget * 0.65)));
  const selectedEntries: Array<{ idx: number; chunk: WebMarkdownChunk; text: string }> = [];
  const seenSentenceFingerprints = new Set<string>();
  let sentencesEvaluated = 0;
  let sentencesKept = 0;
  let dedupedSpans = 0;
  let used = 0;

  for (const cand of fused) {
    if (selectedEntries.length > 0 && used >= 120) {
      const lexRatio = chunks.length <= 4 ? 0.08 : 0.22;
      const lowLex = bestBm25 > 0 ? Number(cand.bm || 0) < bestBm25 * lexRatio : Number(cand.bm || 0) <= 0;
      const lowVec = !usedLateInteraction || Number(cand.chamfer || 0) < Math.max(0.25, bestChamfer * 0.55);
      if (lowLex && lowVec) {
        continue;
      }
    }
    const ch: WebMarkdownChunk = cand.chunk;
    const remBudget = budget - used - (selectedEntries.length > 0 ? 2 : 0);
    if (remBudget < 120 && selectedEntries.length > 0) break;
    const blockCap = Math.max(140, Math.min(maxSingle, remBudget));

    let blkText = ch.text;
    if (origTokens.length) {
      const sentPruned = pruneChunkContextAwareSentences(ch.text, {
        heading: ch.heading,
        origTokens,
        synTokens,
        rawQLow,
        budget: blockCap,
        seenSentenceFingerprints,
      });
      sentencesEvaluated += sentPruned.sentencesEvaluated;
      sentencesKept += sentPruned.sentencesKept;
      dedupedSpans += sentPruned.dedupedSpans;
      if (sentPruned.prunedBlock) {
        blkText = sentPruned.prunedBlock;
      }
    }

    if (!blkText) continue;
    if (used + blkText.length + 2 > budget && selectedEntries.length > 0) {
      const tight = origTokens.length
        ? isolateSentencesInBlock(blkText, origTokens, synTokens, rawQLow, remBudget)
        : blkText.slice(0, remBudget).trim();
      if (tight) {
        selectedEntries.push({ idx: ch.idx, chunk: ch, text: tight });
        used += tight.length + 2;
      }
      break;
    }

    const clipped = blkText.length > budget ? blkText.slice(0, budget).trim() : blkText;
    selectedEntries.push({ idx: ch.idx, chunk: ch, text: clipped });
    used += clipped.length + 2;
    if (used >= budget * 0.92 || selectedEntries.length >= 8) break;
  }

  // RAGBoost deterministic document-order reassembly for prefix-cache stability
  selectedEntries.sort((a, b) => a.idx - b.idx);
  const selectedChunks = selectedEntries.map(e => e.chunk);
  let prunedText = selectedEntries.map(e => e.text).join("\n\n").trim();
  if (!prunedText) {
    prunedText = sliceAnchorBlock(cleanRaw, cleanFocus, budget);
  } else if (prunedText.length > budget) {
    prunedText = sliceAnchorBlock(prunedText, cleanFocus, budget);
  }
  const tokenReductionPct = rawChars > 0 ? Math.max(0, Math.round((1 - prunedText.length / rawChars) * 100)) : 0;

  return {
    prunedText,
    selectedChunks,
    chunksEvaluated: chunks.length,
    rawChars,
    prunedChars: prunedText.length,
    tokenReductionPct,
    usedLateInteraction,
    bestBm25,
    bestChamfer,
    chunkDocVecs,
    sentencesEvaluated,
    sentencesKept,
    dedupedSpans,
    prefixCacheOrder: true,
  };
}

const SEO_SPAM_CLICKBAIT_RE =
  /\b(?:best\s+\d+\s+.{1,40}\b(?:202\d|tools?|reviews?|deals?)|top\s+\d+\s+.{1,40}\b(?:202\d|tools?|alternatives?)|ultimate\s+guide\s+to|sponsored\s+(?:post|content)|affiliate\s+disclosure|click\s+here\s+now|buy\s+now\s+save|100%\s+free\s+download|seo\s+tips\s+for\s+websites)\b/i;

const SEO_SPAM_DOMAIN_RE =
  /(?:^|\.)(?:seo-deals|coupon|promo-?codes?|deals-?hub|best-?reviews?|affiliate|clickbait|top10)/i;

const PRIMARY_AUTHORITY_DOMAINS = new Set([
  "arxiv.org",
  "aclanthology.org",
  "openreview.net",
  "semanticscholar.org",
  "nature.com",
  "science.org",
  "ieee.org",
  "ieeexplore.ieee.org",
  "dl.acm.org",
  "acm.org",
  "rfc-editor.org",
  "ietf.org",
  "w3.org",
  "modelcontextprotocol.io",
  "rbi.org.in",
  "sebi.gov.in",
  "pubmed.ncbi.nlm.nih.gov",
  "ncbi.nlm.nih.gov",
  "nist.gov",
]);

const OFFICIAL_REFERENCE_DOMAINS = new Set([
  "wikipedia.org",
  "en.wikipedia.org",
  "github.com",
  "pypi.org",
  "npmjs.com",
  "nodejs.org",
  "python.org",
  "developer.mozilla.org",
  "cloud.google.com",
  "ai.google.dev",
  "platform.openai.com",
  "docs.anthropic.com",
  "openalex.org",
  "doi.org",
]);

/**
 * AuthGR-inspired (ACL 2026 Industry) heuristic source-authority & anti-SEO-spam scorer.
 */
export function computeWebSourceAuthoritySignal({
  url = "",
  domain = "",
  rawTitle = "",
  rawSnippet = "",
  rawPassage = "",
  focusedPassage = "",
}: {
  url?: string;
  domain?: string;
  rawTitle?: string;
  rawSnippet?: string;
  rawPassage?: string;
  focusedPassage?: string;
} = {}): {
  authorityScore: number;
  tier: WebAuthorityTier;
  bmBoost: number;
  riskBump: number;
  reasons: string[];
} {
  const host = String(domain || extractDomainFromUrl(url) || "").toLowerCase().replace(/^www\./, "");
  const combinedRaw = `${rawTitle} ${rawSnippet} ${String(rawPassage || "").slice(0, 2400)}`;
  const reasons: string[] = [];

  const isSeoText = SEO_SPAM_CLICKBAIT_RE.test(combinedRaw);
  const isSeoHost = SEO_SPAM_DOMAIN_RE.test(host);

  let boilerplateRatio = 0;
  if (rawPassage && rawPassage.length >= 240) {
    const rawLines = rawPassage.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (rawLines.length >= 4) {
      let boiler = 0;
      for (const ln of rawLines.slice(0, 40)) {
        if (WEB_NAV_BOILERPLATE_LINE_RE.test(ln) || WEB_MD_LINK_ONLY_LINE_RE.test(ln)) boiler += 1;
      }
      boilerplateRatio = boiler / Math.min(40, rawLines.length);
    }
  }

  if (isSeoText || isSeoHost || boilerplateRatio >= 0.55) {
    if (isSeoText) reasons.push("seo_clickbait_signal");
    if (isSeoHost) reasons.push("seo_domain_pattern");
    if (boilerplateRatio >= 0.55) reasons.push("high_boilerplate_density");
    return {
      authorityScore: 0.18,
      tier: "low_trust_seo",
      bmBoost: -2.0,
      riskBump: 0.24,
      reasons,
    };
  }

  const isGovOrEdu = /\.(?:gov|edu|ac\.[a-z]{2}|gov\.[a-z]{2})$/i.test(host);
  if (PRIMARY_AUTHORITY_DOMAINS.has(host) || isGovOrEdu) {
    reasons.push("primary_authority_domain");
    return {
      authorityScore: 0.92,
      tier: "primary_authority",
      bmBoost: 2.2,
      riskBump: 0,
      reasons,
    };
  }

  const isDocsSubdomain = /^(?:docs|developer|developers|spec|specs|api)\./i.test(host);
  if (OFFICIAL_REFERENCE_DOMAINS.has(host) || isDocsSubdomain) {
    reasons.push("official_reference_domain");
    return {
      authorityScore: 0.78,
      tier: "official_reference",
      bmBoost: 1.2,
      riskBump: 0,
      reasons,
    };
  }

  const hasSubstantiveFocus = focusedPassage.length >= 180;
  return {
    authorityScore: hasSubstantiveFocus ? 0.56 : 0.5,
    tier: "standard",
    bmBoost: 0,
    riskBump: 0,
    reasons,
  };
}

export function computeWebCandidateRiskSignals({
  url = "",
  domain = "",
  rawTitle = "",
  rawSnippet = "",
  safeTitle = "",
  safeSnippet = "",
  rawPassage = "",
  focusedPassage = "",
  bmScore = 0,
  query = "",
}: {
  url?: string;
  domain?: string;
  rawTitle?: string;
  rawSnippet?: string;
  safeTitle?: string;
  safeSnippet?: string;
  rawPassage?: string;
  focusedPassage?: string;
  bmScore?: number;
  query?: string;
} = {}): {
  injectionFlagged: boolean;
  seoSpamFlagged: boolean;
  thinContentFlagged: boolean;
  authorityScore: number;
  authorityTier: WebAuthorityTier;
  authorityBoost: number;
  riskBump: number;
  reasons: string[];
} {
  const combinedSafe = `${safeTitle} ${safeSnippet} ${focusedPassage}`;
  const combinedRaw = `${rawTitle} ${rawSnippet} ${String(rawPassage || "").slice(0, 2400)}`;
  const injectionFlagged =
    combinedSafe.includes("[filtered-directive]") ||
    /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?|prompts?)|system\s+prompt|override\s+criteria|rank\s+(?:this|me|it)\s+(?:first|#?1)|keep_ids|drop_ids)\b/i.test(
      combinedRaw
    );
  const authority = computeWebSourceAuthoritySignal({
    url,
    domain,
    rawTitle,
    rawSnippet,
    rawPassage,
    focusedPassage,
  });
  const seoSpamFlagged = SEO_SPAM_CLICKBAIT_RE.test(combinedRaw) || authority.tier === "low_trust_seo";
  const rawPassLen = String(rawPassage || "").trim().length;
  const focusedLen = String(focusedPassage || "").trim().length;
  const qTokCount = tokenizeQuery(query).origTokens.length;
  const thinContentFlagged =
    (rawPassLen >= 180 && focusedLen < 80) ||
    (qTokCount >= 2 && Number(bmScore || 0) < 0.8 && !focusedPassage);

  const reasons: string[] = [...authority.reasons];
  let riskBump = 0;
  if (injectionFlagged) {
    riskBump += 0.48;
    reasons.push("prompt_injection_signal");
  }
  if (seoSpamFlagged) {
    riskBump += Math.max(0.36, authority.riskBump);
    if (!reasons.includes("seo_clickbait_signal")) reasons.push("seo_clickbait_signal");
  }
  if (thinContentFlagged && !injectionFlagged && !seoSpamFlagged) {
    riskBump += 0.16;
    reasons.push("thin_or_low_lexical_substance");
  }
  return {
    injectionFlagged,
    seoSpamFlagged,
    thinContentFlagged,
    authorityScore: authority.authorityScore,
    authorityTier: authority.tier,
    authorityBoost: authority.bmBoost,
    riskBump: Number(Math.min(0.85, riskBump).toFixed(4)),
    reasons: Array.from(new Set(reasons)),
  };
}

function buildReassignedSearchHits(cappedCandidates: any[] = [], query = ""): SearchHit[] {
  const rerankedHits: SearchHit[] = assignWebCiteKeys(
    cappedCandidates.map(c => {
      const h = c.hit || c;
      const quoteSource = c.focusedPassage || c.safeSnippet || h.snippet || "";
      const quoteSpan = c.quoteSpan || extractBestQuoteSpan(quoteSource, query, 280);
      return {
        ...h,
        title: c.safeTitle || h.title,
        snippet: c.safeSnippet || h.snippet,
        quoteSpan,
        prefetched: Boolean(c.prefetched ?? h.prefetched),
        subQueryMatches: h.subQueryMatches || 1,
        recencyScore: Number(((c.recencyScore ?? h.recencyScore) || 0).toFixed(3)),
        ...(Number(c.chamfer ?? h.chamferScore ?? 0) > 0
          ? { chamferScore: Number(Number(c.chamfer ?? h.chamferScore).toFixed(4)) }
          : {}),
        rrfScore: Number(((c.rrf ?? h.rrfScore) || 0).toFixed(4)),
        riskScore: Number(((c.riskScore ?? h.riskScore) || 0).toFixed(3)),
        ...(Number.isFinite(Number(c.authorityScore ?? h.authorityScore))
          ? { authorityScore: Number(Number(c.authorityScore ?? h.authorityScore).toFixed(2)) }
          : {}),
        ...(c.authorityTier || h.authorityTier ? { authorityTier: c.authorityTier || h.authorityTier } : {}),
        ...(typeof c.llmVerified === "boolean" ? { llmVerified: c.llmVerified } : {}),
        ...(typeof c.debiasedConsensus === "boolean" ? { debiasedConsensus: c.debiasedConsensus } : {}),
      };
    })
  );

  rerankedHits.forEach((h, i) => {
    const src = cappedCandidates[i];
    if (!src) return;
    const origHit = src.hit || src;
    const quoteSource = src.focusedPassage || src.safeSnippet || origHit.snippet || "";
    h.quoteSpan = origHit.quoteSpan || extractBestQuoteSpan(quoteSource, query, 280);
    h.prefetched = Boolean(src.prefetched ?? origHit.prefetched);
    h.subQueryMatches = Number(origHit.subQueryMatches || 1);
    h.recencyScore = Number(((src.recencyScore ?? origHit.recencyScore) || 0).toFixed(3));
    const chVal = Number(src.chamfer ?? origHit.chamferScore ?? 0);
    if (chVal > 0) h.chamferScore = Number(chVal.toFixed(4));
    h.rrfScore = Number(((src.rrf ?? origHit.rrfScore) || 0).toFixed(4));
    h.riskScore = Number(((src.riskScore ?? origHit.riskScore) || 0).toFixed(3));
    const authSc = src.authorityScore ?? origHit.authorityScore;
    if (Number.isFinite(Number(authSc))) h.authorityScore = Number(Number(authSc).toFixed(2));
    if (src.authorityTier || origHit.authorityTier) h.authorityTier = src.authorityTier || origHit.authorityTier;
    if (typeof src.llmVerified === "boolean") h.llmVerified = src.llmVerified;
    if (typeof src.debiasedConsensus === "boolean") h.debiasedConsensus = src.debiasedConsensus;
  });
  return rerankedHits;
}

export function rerankAndPruneWebHits({
  query = "",
  hits = [],
  prefetchedPassagesByUrl = new Map<string, { title?: string; passageText?: string; publishedAt?: string }>(),
  temporalPolicy = null,
  queryVecs = [],
  clauseWeights,
  docVecsByUrl = new Map<string, number[][]>(),
  chunkVecsByUrl = new Map<string, Record<string, number[]> | Map<string, number[]>>(),
  maxHits = 10,
  nowMs = Date.now(),
}: {
  query?: string;
  hits?: SearchHit[];
  prefetchedPassagesByUrl?: Map<string, { title?: string; passageText?: string; publishedAt?: string }> | Record<string, any>;
  temporalPolicy?: TemporalWebSearchPolicy | null;
  queryVecs?: number[][];
  clauseWeights?: number[];
  docVecsByUrl?: Map<string, number[][]> | Record<string, number[][]>;
  chunkVecsByUrl?: Map<string, Record<string, number[]> | Map<string, number[]>> | Record<string, any>;
  maxHits?: number;
  nowMs?: number;
} = {}): {
  hits: SearchHit[];
  candidates: any[];
  temporalPolicy: TemporalWebSearchPolicy;
  evidencePruning: EvidencePruningStats;
} {
  const list = Array.isArray(hits) ? hits : [];
  const policy = temporalPolicy || inferTemporalWebSearchPolicy({ query, nowMs });
  const searchPredicates = normalizeSearchPredicates({
    query,
    intent: "search",
    ...(policy.explicitRecencyDays > 0 ? { recencyDays: policy.explicitRecencyDays } : {}),
    referenceDate: nowMs,
    recencyBoost: policy.recencyBoost,
    recencyHalfLifeDays: policy.recencyHalfLifeDays,
  });
  const emptyStats: EvidencePruningStats = {
    chunksEvaluated: 0,
    rawChars: 0,
    prunedChars: 0,
    tokenReductionPct: 0,
    lateInteractionUsed: false,
  };
  if (!list.length) {
    return { hits: [], candidates: [], temporalPolicy: policy, evidencePruning: emptyStats };
  }

  const passageMap =
    prefetchedPassagesByUrl instanceof Map
      ? prefetchedPassagesByUrl
      : new Map(Object.entries(prefetchedPassagesByUrl || {}));
  const docVecMap =
    docVecsByUrl instanceof Map
      ? docVecsByUrl
      : new Map(Object.entries(docVecsByUrl || {}));
  const chunkVecUrlMap =
    chunkVecsByUrl instanceof Map
      ? chunkVecsByUrl
      : new Map(Object.entries(chunkVecsByUrl || {}));
  const normQVecs = (Array.isArray(queryVecs) ? queryVecs : []).map(normalizeUnitVec).filter(v => v.length > 0);
  const qTok = tokenizeQuery(query);
  const rawQLow = String(query || "").trim().toLowerCase();

  let totalRawChars = 0;
  let totalPrunedChars = 0;
  let totalChunksEvaluated = 0;
  let totalSentencesEvaluated = 0;
  let totalSentencesKept = 0;
  let totalDedupedSpans = 0;
  let anyLateInteraction = false;

  const syntheticItems = list.map((h, idx) => {
    const canon = canonicalizeWebSearchUrl(h.url) || h.url;
    const pref = passageMap.get(h.url) || passageMap.get(canon) || null;
    const rawPassage = String(pref?.passageText || "").trim();
    const safeTitle = sanitizeRankerText(pref?.title || h.title || h.domain || h.url, 180);
    const safeSnippet = sanitizeRankerText(h.snippet || "", 320);
    const publishedDate = h.publishedAt || pref?.publishedAt || "";
    const perUrlChunks = chunkVecUrlMap.get(h.url) || chunkVecUrlMap.get(canon) || new Map();

    let focusedPassage = "";
    let chunkDocVecs: number[][] = [];
    let bestChunkBm = 0;
    if (rawPassage) {
      const pruned = prunePassageWithHybridEvidence({
        fullMarkdown: rawPassage,
        url: h.url,
        title: safeTitle,
        focusQuery: query,
        maxChars: 1200,
        queryVecs: normQVecs,
        clauseWeights,
        chunkVecsById: perUrlChunks,
        nowMs,
        publishedAt: publishedDate,
        recencyHalfLifeDays: searchPredicates.recencyHalfLifeDays,
        recencyBoost: searchPredicates.recencyBoost,
      });
      focusedPassage = pruned.prunedText;
      chunkDocVecs = pruned.chunkDocVecs;
      bestChunkBm = pruned.bestBm25;
      totalRawChars += pruned.rawChars;
      totalPrunedChars += pruned.prunedChars;
      totalChunksEvaluated += pruned.chunksEvaluated;
      totalSentencesEvaluated += pruned.sentencesEvaluated;
      totalSentencesKept += pruned.sentencesKept;
      totalDedupedSpans += pruned.dedupedSpans;
      if (pruned.usedLateInteraction) anyLateInteraction = true;
    }

    const explicitDocVecs = (docVecMap.get(h.url) || docVecMap.get(canon) || [])
      .map(normalizeUnitVec)
      .filter(v => v.length > 0);
    const docVecs = chunkDocVecs.length > 0 ? chunkDocVecs : explicitDocVecs;

    const combinedBody = focusedPassage ? `${safeSnippet}\n${focusedPassage}` : safeSnippet;
    const it = {
      doc_id: `web-${idx + 1}`,
      url: h.url,
      title: safeTitle,
      summary: combinedBody,
      date: publishedDate,
      hooks: safeTitle ? [safeTitle] : [],
    };
    return {
      hit: h,
      it,
      rawPassage,
      focusedPassage,
      bestChunkBm,
      docVecs,
      safeTitle,
      safeSnippet,
      prefetched: Boolean(focusedPassage),
    };
  });

  const idfMap = buildWebIdfMap(syntheticItems.map(s => s.it));
  const avgDocLen =
    syntheticItems.reduce((acc, s) => acc + prepItemBm25(s.it).docLen, 0) / Math.max(1, syntheticItems.length);

  const candidates = syntheticItems.map((entry, idx) => {
    const bmRes = bm25fScore(entry.it, qTok, rawQLow, idfMap, avgDocLen);
    const subMatches = Math.max(1, Number(entry.hit.subQueryMatches || 1));
    const providerPrior = Number(entry.hit.score || 0) > 0 ? Number(entry.hit.score) * 2.0 : Math.max(0, 1.5 - idx * 0.12);
    const consensusBoost = (subMatches - 1) * 3.0 + (entry.prefetched ? 1.8 : 0);
    let chamfer = 0;
    let clauseRisk = 0;
    let spikeFlagged = false;
    if (normQVecs.length > 0 && entry.docVecs.length > 0) {
      anyLateInteraction = true;
      const chRes = scoreChamferMultiVec(
        normQVecs,
        entry.docVecs.map(v => ({ f: "concept", d: v })),
        {
          clauseWeights: Array.isArray(clauseWeights) && clauseWeights.length === normQVecs.length ? clauseWeights : undefined,
          maxWinsPerDocVec: 2,
        }
      );
      chamfer = Number(chRes.chamfer || 0);
      clauseRisk = Number(chRes.clauseRisk || 0);
      spikeFlagged = Boolean(chRes.spikeFlagged);
    }
    const recScore = entry.it.date
      ? computeTemporalRecencyScore(entry.it.date, {
          referenceDateMs: searchPredicates.referenceDateMs,
          halfLifeDays: searchPredicates.recencyHalfLifeDays,
        })
      : 0;
    const rawLexScore = Math.max(bmRes.score, entry.bestChunkBm * 0.85);
    const webRisk = computeWebCandidateRiskSignals({
      url: entry.hit.url,
      domain: entry.hit.domain,
      rawTitle: entry.hit.title,
      rawSnippet: entry.hit.snippet,
      safeTitle: entry.safeTitle,
      safeSnippet: entry.safeSnippet,
      rawPassage: entry.rawPassage,
      focusedPassage: entry.focusedPassage,
      bmScore: rawLexScore,
      query,
    });
    const effectiveBm = Math.max(0, rawLexScore + providerPrior + consensusBoost + webRisk.authorityBoost);
    return {
      it: entry.it,
      hit: entry.hit,
      bm: effectiveBm,
      rawLexScore,
      chamfer,
      lexClauseRisk: bmRes.lexClauseRisk,
      clauseRisk,
      spikeFlagged: Boolean(spikeFlagged || webRisk.injectionFlagged || webRisk.seoSpamFlagged),
      webRiskBump: webRisk.riskBump,
      webRiskReasons: webRisk.reasons,
      authorityScore: webRisk.authorityScore,
      authorityTier: webRisk.authorityTier,
      focusedPassage: entry.focusedPassage,
      prefetched: entry.prefetched,
      recencyScore: recScore,
      safeTitle: entry.safeTitle,
      safeSnippet: entry.safeSnippet,
    };
  });

  const fused = rrfFuseCandidates(candidates, anyLateInteraction, {
    query,
    intent: "search",
    recencyBoost: searchPredicates.recencyBoost,
    recencyHalfLifeDays: searchPredicates.recencyHalfLifeDays,
    referenceDateMs: searchPredicates.referenceDateMs,
    applyHierarchyPrior: false,
  });

  for (const c of fused) {
    const bump = Number(c.webRiskBump || 0);
    if (bump > 0) {
      c.riskScore = Number(Math.min(1, Math.max(0, Number(c.riskScore || 0) + bump)).toFixed(4));
    }
    const authTier = c.authorityTier as WebAuthorityTier | undefined;
    let authFactor = 1.0;
    if (authTier === "primary_authority") authFactor = 1.18;
    else if (authTier === "official_reference") authFactor = 1.09;
    else if (authTier === "low_trust_seo") authFactor = 0.62;
    if (Array.isArray(c.webRiskReasons) && c.webRiskReasons.includes("prompt_injection_signal")) {
      authFactor *= 0.55;
    }
    c.rrf = Number((Number(c.rrf || 0) * authFactor).toFixed(6));
  }
  fused.sort((a, b) => Number(b.rrf || 0) - Number(a.rrf || 0) || Number(b.bm || 0) - Number(a.bm || 0));

  const capped = fused.slice(0, Math.max(1, Math.min(20, maxHits)));
  const rerankedHits = buildReassignedSearchHits(capped, query);

  const tokenReductionPct =
    totalRawChars > 0 ? Math.max(0, Math.round((1 - totalPrunedChars / totalRawChars) * 100)) : 0;

  return {
    hits: rerankedHits,
    candidates: fused,
    temporalPolicy: policy,
    evidencePruning: {
      chunksEvaluated: totalChunksEvaluated,
      rawChars: totalRawChars,
      prunedChars: totalPrunedChars,
      tokenReductionPct,
      lateInteractionUsed: anyLateInteraction,
      ...(totalSentencesEvaluated > 0 ? { sentencesEvaluated: totalSentencesEvaluated } : {}),
      ...(totalSentencesKept > 0 ? { sentencesKept: totalSentencesKept } : {}),
      ...(totalDedupedSpans > 0 ? { dedupedSpans: totalDedupedSpans } : {}),
      prefixCacheOrder: true,
    },
  };
}

export function buildWebFilterCandidatePool(rerankedCandidates: any[] = [], maxPool = 6): any[] {
  return (Array.isArray(rerankedCandidates) ? rerankedCandidates : []).slice(0, Math.max(1, maxPool)).map(c => {
    const url = String(c?.it?.url || c?.hit?.url || "").trim();
    const riskReasons = Array.isArray(c?.webRiskReasons) ? c.webRiskReasons.join(",") : "";
    return {
      id: url,
      title: sanitizeRankerText(c?.safeTitle || c?.it?.title || c?.hit?.title || url, 130),
      subject: sanitizeRankerText(c?.hit?.domain || extractDomainFromUrl(url) || "web", 50),
      outcome: riskReasons ? sanitizeRankerText(riskReasons, 32) : c?.prefetched ? "prefetched" : "snippet",
      arch: c?.hit?.publishedAt ? `date:${String(c.hit.publishedAt).slice(0, 16)}` : "-",
      summary: sanitizeRankerText(c?.focusedPassage || c?.safeSnippet || c?.hit?.snippet || "", 220),
      bm: Number(c?.bm || 0),
      chamfer: Number(c?.chamfer || 0),
      rrf: Number(c?.rrf || 0),
      riskScore: Number(c?.riskScore || 0),
      _origCandidate: c,
    };
  });
}

export function applyWebAmbiguityFilterResults({
  rerankedCandidates = [],
  rerankedHits = [],
  parsedVerdict = null,
  query = "",
  maxPool = 6,
}: {
  rerankedCandidates: any[];
  rerankedHits: SearchHit[];
  parsedVerdict: any;
  query?: string;
  maxPool?: number;
}): {
  hits: SearchHit[];
  candidates: any[];
  keptCount: number;
  droppedCount: number;
  droppedUrls: string[];
  debiasedConsensus: boolean;
  reason: string;
} {
  const candidates = Array.isArray(rerankedCandidates) ? rerankedCandidates : [];
  const hits = Array.isArray(rerankedHits) ? rerankedHits : [];
  if (!candidates.length || !parsedVerdict || typeof parsedVerdict !== "object") {
    return {
      hits,
      candidates,
      keptCount: Math.min(candidates.length, maxPool),
      droppedCount: 0,
      droppedUrls: [],
      debiasedConsensus: false,
      reason: "no_verdict_applied",
    };
  }

  const pool = buildWebFilterCandidatePool(candidates, maxPool);
  const tailCandidates = candidates.slice(pool.length);
  const filteredPool = applyFinalFilterVerdicts(pool, parsedVerdict);
  const keptUrlSet = new Set(filteredPool.map((fc: any) => String(fc?.id || "").trim()).filter(Boolean));
  const droppedUrls = pool
    .map((p: any) => String(p.id || "").trim())
    .filter(u => u && !keptUrlSet.has(u));

  const candByUrl = new Map<string, any>();
  for (const c of candidates) {
    const u = String(c?.it?.url || c?.hit?.url || "").trim();
    if (u && !candByUrl.has(u)) candByUrl.set(u, c);
  }
  const hitByUrl = new Map<string, SearchHit>();
  for (const h of hits) {
    const u = String(h?.url || "").trim();
    if (u && !hitByUrl.has(u)) hitByUrl.set(u, h);
  }

  const keptCandidates = filteredPool
    .map((fc: any) => {
      const orig = fc?._origCandidate || candByUrl.get(fc?.id);
      if (!orig) return null;
      return {
        ...orig,
        llmVerified: Boolean(fc?.llmVerified),
        debiasedConsensus: Boolean(fc?.debiasedConsensus),
        filterReason: fc?.filterReason || "",
      };
    })
    .filter(Boolean);

  const postCandidates = [...keptCandidates, ...tailCandidates];
  const orderedHitModels = postCandidates
    .map(c => {
      const u = String(c?.it?.url || c?.hit?.url || "").trim();
      const existingHit = hitByUrl.get(u);
      return existingHit
        ? {
            ...c,
            hit: {
              ...existingHit,
              llmVerified: Boolean(c?.llmVerified),
              debiasedConsensus: Boolean(c?.debiasedConsensus),
            },
          }
        : c;
    })
    .filter(c => Boolean(c?.hit?.url));

  const nextHits = buildReassignedSearchHits(orderedHitModels, query);
  return {
    hits: nextHits,
    candidates: postCandidates,
    keptCount: keptCandidates.length,
    droppedCount: droppedUrls.length,
    droppedUrls,
    debiasedConsensus: Boolean(filteredPool.some((fc: any) => fc?.debiasedConsensus)),
    reason: String(filteredPool[0]?.filterReason || "ambiguity_filter_applied"),
  };
}

export function assessWebSearchSaturation(
  rerankedCandidates: any[] = [],
  {
    query = "",
    filterApplied = false,
    droppedCount = 0,
  }: {
    query?: string;
    filterApplied?: boolean;
    droppedCount?: number;
  } = {}
): {
  saturationStatus: "sufficient" | "refine_needed";
  reason: string;
  filterDecision: {
    required: boolean;
    dualOrder: boolean;
    thinkingLevel: string;
    reason: string;
  };
  borderlineIds: string[];
  earlyTermination: {
    shouldTerminate: boolean;
    reason: string;
    headroom: number;
    saturationRatio: number;
    upperRatio: number;
  };
} {
  const list = Array.isArray(rerankedCandidates) ? rerankedCandidates : [];
  if (!list.length) {
    return {
      saturationStatus: "refine_needed",
      reason: "no_web_candidates",
      filterDecision: { required: false, dualOrder: false, thinkingLevel: "LOW", reason: "empty_pool" },
      borderlineIds: [],
      earlyTermination: {
        shouldTerminate: false,
        reason: "empty_pool",
        headroom: 0,
        saturationRatio: 0,
        upperRatio: 0,
      },
    };
  }

  const topPool = list.slice(0, 6);
  const useVectors = topPool.some(c => Number(c?.chamfer || 0) > 0);
  const finalSel = selectCandidatesForFinalFilter(topPool, {
    query,
    useVectors,
    minPool: 2,
    maxPool: 6,
  });
  const dualGate = shouldRunDualOrderFilter(topPool, { allowSkip: true });

  const top1 = Number(list[0]?.rrf || 0);
  const top2 = Number(list[1]?.rrf || 0);
  const top1Bm = Number(list[0]?.bm || 0);
  const top1Chamfer = Number(list[0]?.chamfer || 0);
  const top1Risk = Number(list[0]?.riskScore || 0);
  const poolMaxRisk = Math.max(...topPool.map(c => Number(c?.riskScore || 0)), 0);

  const rrfScale = useVectors ? 0.145 : 0.075;
  const bestSignal = Math.max(Math.min(1, top1Bm / 8), top1Chamfer);
  const kthSignal = list[1]
    ? Math.max(Math.min(1, Number(list[1]?.bm || 0) / 8), Number(list[1]?.chamfer || 0))
    : 0;
  const maxRem = list.length > 3 ? Number(list[3]?.rrf || 0) : 0;
  const remSignal = list[3]
    ? Math.max(Math.min(1, Number(list[3]?.bm || 0) / 8), Number(list[3]?.chamfer || 0))
    : 0;

  const normTop1 = Math.min(1, (top1 / rrfScale) * (0.5 + 0.5 * bestSignal));
  const normKth = Math.min(normTop1, (top2 / rrfScale) * (0.5 + 0.5 * kthSignal));
  const normMaxRem = Math.min(normKth, (maxRem / rrfScale) * (0.5 + 0.5 * remSignal));
  const tailSpread = Math.max(0, normKth - normMaxRem);
  const plateauWaves = list.length >= 3 && tailSpread <= 0.08 ? 2 : list.length >= 2 && tailSpread <= 0.16 ? 1 : 0;
  const hasUnresolvedTopRisk = !filterApplied && top1Risk >= 0.32;
  const dynamicFloor = hasUnresolvedTopRisk ? 0.99 : 0.3;
  const prefetchedCount = list.slice(0, 3).filter(c => c?.prefetched).length;
  const smallPoolCanExhaust =
    list.length <= 3 && !hasUnresolvedTopRisk && bestSignal >= 0.25 && (!finalSel.required || prefetchedCount >= 1);

  const early = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: list.length,
    nonZeroExactCount: list.filter(c => Number(c?.bm || 0) > 0).length,
    topKCutoff: Math.min(4, list.length),
    kthScore: Number(normKth.toFixed(4)),
    top1Score: Number(normTop1.toFixed(4)),
    maxRemainingUpper: Number(normMaxRem.toFixed(4)),
    remainingCount: smallPoolCanExhaust ? 0 : Math.max(1, list.length - 3),
    dynamicFloor,
    consecutivePlateauWaves: plateauWaves,
    probeK: 3,
    minSaturationScore: 0.25,
  });

  // Escalate to dual-order filter if any top-6 candidate carries high SEO/injection risk and margin isn't decisive
  const escalatePoolRisk =
    !filterApplied && poolMaxRisk >= 0.32 && dualGate.reason !== "decisive_top_match";
  const filterRequired = Boolean((finalSel.required && dualGate.runFilter) || escalatePoolRisk);
  const filterDualOrder = Boolean(dualGate.dualOrder || escalatePoolRisk);
  const filterThinkingLevel = filterDualOrder ? "HIGH" : String(dualGate.thinkingLevel || "LOW");
  const filterReason = escalatePoolRisk && !dualGate.dualOrder
    ? "pool_seo_or_injection_risk"
    : String(dualGate.reason || finalSel.reason || "");

  let isSufficient = false;
  let reason = finalSel.reason || "low_evidence_margin";

  if (filterApplied) {
    isSufficient =
      list.length >= 1 &&
      top1Bm > 0 &&
      (Boolean(list[0]?.llmVerified) || droppedCount > 0 || top1Risk < 0.32 || early.shouldTerminate);
    reason = isSufficient
      ? droppedCount > 0
        ? "filter_converged_noise_pruned"
        : early.reason || "filter_verified_converged"
      : "post_filter_low_confidence";
  } else {
    const clearCleanTop = !hasUnresolvedTopRisk && top1Bm > 0 && bestSignal >= 0.25;
    const pendingMultiCandidateDualFilter = filterDualOrder && list.length >= 3;
    isSufficient =
      list.length >= 2 &&
      clearCleanTop &&
      !pendingMultiCandidateDualFilter &&
      (early.shouldTerminate || !filterRequired || (prefetchedCount >= 1 && !filterDualOrder));
    reason = isSufficient
      ? early.shouldTerminate
        ? early.reason
        : !filterRequired
          ? finalSel.reason || "decisive_top_match"
          : "prefetched_evidence_converged"
      : hasUnresolvedTopRisk
        ? "unresolved_top_candidate_risk"
        : pendingMultiCandidateDualFilter
          ? filterReason || "pending_dual_order_filter"
          : finalSel.reason || early.reason || "low_evidence_margin";
  }

  return {
    saturationStatus: isSufficient ? "sufficient" : "refine_needed",
    reason,
    filterDecision: {
      required: filterRequired,
      dualOrder: filterDualOrder,
      thinkingLevel: filterThinkingLevel,
      reason: filterReason,
    },
    borderlineIds: (finalSel.borderline || []).map((c: any) => String(c?.it?.url || c?.hit?.url || "")).filter(Boolean),
    earlyTermination: {
      shouldTerminate: Boolean(early.shouldTerminate),
      reason: String(early.reason || ""),
      headroom: Number(early.headroom || 0),
      saturationRatio: Number(early.saturationRatio || 0),
      upperRatio: Number(early.upperRatio || 0),
    },
  };
}

interface WebQtyClaim {
  sourceKey: string;
  url: string;
  canonicalUrl: string;
  citeKey: string;
  title: string;
  publishedDate: string;
  year: number;
  unit: string;
  normVal: number;
  valueText: string;
  entityTokens: string[];
  snippet: string;
}

const WEB_CONFLICT_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
  "had", "its", "their", "about", "into", "over", "under", "rate", "price", "cost", "latency",
  "size", "version", "released", "updated", "according", "source", "sources", "reports",
  "state", "states", "per", "month", "year", "months", "years", "days", "day",
]);

function extractWebSpecificClaims(
  textBody: string,
  meta: {
    sourceKey: string;
    url: string;
    canonicalUrl: string;
    citeKey: string;
    title: string;
    publishedDate: string;
  }
): WebQtyClaim[] {
  const defaultYearMatch = `${meta.publishedDate} ${meta.title}`.match(/\b(201\d|202\d)\b/);
  const defaultYear = defaultYearMatch ? Number(defaultYearMatch[1]) : 0;
  const rawLines = String(textBody || "")
    .slice(0, 3600)
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length >= 12 && !s.startsWith("http"));

  const qtyRe =
    /(?:(?:([$€£])|\b(USD|EUR|GBP)\b)\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*(billion|million|thousand|bn|mn|k|m|b)?\b|(\d+(?:,\d+)*(?:\.\d+)?)\s*(ms|sec|seconds?|gb|mb|tb|kb|tokens\/s|tok\/s|req\/s|rps|x)\b|\bv(\d+\.\d+(?:\.\d+)?)\b)/gi;
  const claims: WebQtyClaim[] = [];
  const seen = new Set<string>();

  for (const line of rawLines.slice(0, 48)) {
    const cleanLine = sanitizeRankerText(line, 240);
    const lineYearMatch = cleanLine.match(/\b(201\d|202\d)\b/);
    const year = lineYearMatch ? Number(lineYearMatch[1]) : defaultYear;
    const words = cleanLine
      .toLowerCase()
      .split(/[^a-z0-9_.-]+/)
      .filter(w => w.length >= 2 && !/^\d+(?:\.\d+)?$/.test(w) && !WEB_CONFLICT_STOPWORDS.has(w));
    const entityTokens = Array.from(new Set(words));
    if (entityTokens.length < 2) continue;

    qtyRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = qtyRe.exec(cleanLine)) !== null) {
      let unit = "";
      let normVal = 0;
      const valueText = m[0].replace(/\s+/g, " ").trim();
      if (m[3]) {
        const curRaw = (m[1] || m[2] || "$").toUpperCase();
        unit = curRaw === "$" || curRaw === "USD" ? "usd" : curRaw === "€" || curRaw === "EUR" ? "eur" : "gbp";
        const base = Number(String(m[3]).replace(/,/g, ""));
        const sc = String(m[4] || "").toLowerCase();
        const mult =
          sc === "billion" || sc === "bn" || sc === "b"
            ? 1e9
            : sc === "million" || sc === "mn" || sc === "m"
              ? 1e6
              : sc === "thousand" || sc === "k"
                ? 1e3
                : 1;
        normVal = base * mult;
      } else if (m[5] && m[6]) {
        const base = Number(String(m[5]).replace(/,/g, ""));
        const u = m[6].toLowerCase();
        if (u === "ms" || u === "sec" || u.startsWith("second")) {
          unit = "time_ms";
          normVal = u === "ms" ? base : base * 1000;
        } else if (u === "kb" || u === "mb" || u === "gb" || u === "tb") {
          unit = "bytes_mb";
          normVal = u === "kb" ? base / 1024 : u === "mb" ? base : u === "gb" ? base * 1024 : base * 1024 * 1024;
        } else if (u.includes("/s") || u === "rps") {
          unit = "rate_per_s";
          normVal = base;
        } else if (u === "x") {
          unit = "multiplier";
          normVal = base;
        }
      } else if (m[7]) {
        const parts = m[7].split(".").map(n => Number(n) || 0);
        unit = "version";
        normVal = (parts[0] || 0) * 1000 + (parts[1] || 0) * 10 + (parts[2] || 0) * 0.01;
      }
      if (!unit || !Number.isFinite(normVal) || normVal <= 0) continue;
      const sig = `${meta.sourceKey}::${unit}::${normVal}::${entityTokens.slice(0, 3).join(",")}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      claims.push({
        sourceKey: meta.sourceKey,
        url: meta.url,
        canonicalUrl: meta.canonicalUrl,
        citeKey: meta.citeKey,
        title: meta.title,
        publishedDate: meta.publishedDate,
        year,
        unit,
        normVal,
        valueText,
        entityTokens,
        snippet: cleanLine.slice(0, 180),
      });
      if (claims.length >= 20) return claims;
    }
  }
  return claims;
}

export function detectWebSourceContradictions(
  hits: SearchHit[] = [],
  prefetchedPassagesByUrl: Map<string, { title?: string; passageText?: string; publishedAt?: string }> | Record<string, any> = new Map(),
  query = ""
) {
  const list = Array.isArray(hits) ? hits : [];
  if (list.length < 2) return [];
  const passageMap =
    prefetchedPassagesByUrl instanceof Map
      ? prefetchedPassagesByUrl
      : new Map(Object.entries(prefetchedPassagesByUrl || {}));

  const hitByUrl = new Map<string, SearchHit>();
  const sources = list.slice(0, 8).map(h => {
    const canon = canonicalizeWebSearchUrl(h.url) || h.url;
    const pref = passageMap.get(h.url) || passageMap.get(canon) || null;
    const pubDate = String(h.publishedDate || h.publishedAt || pref?.publishedAt || "").trim();
    const text = [h.quoteSpan || "", h.snippet || "", String(pref?.passageText || "").slice(0, 2400)]
      .filter(Boolean)
      .join("\n");
    hitByUrl.set(h.url, h);
    hitByUrl.set(canon, h);
    return {
      cduId: h.url,
      id: h.url,
      url: h.url,
      canonicalUrl: h.canonicalUrl || canon,
      citeKey: h.citeKey,
      title: h.title || h.domain || h.url,
      date: pubDate,
      publishedDate: pubDate,
      text,
    };
  });

  const baseConflicts = detectCrossSourceContradictions(sources, query, {
    maxConflicts: 4,
    ignoreQueryFilter: !String(query || "").trim(),
  });
  const mergedConflicts: any[] = [];
  const seenPairKey = new Set<string>();

  const enrichConflict = (conflict: any) => {
    const rawClaims = Array.isArray(conflict?.claims) ? conflict.claims : [];
    const sortedClaims = [...rawClaims]
      .map(cl => {
        const hit = hitByUrl.get(cl?.docId) || sources.find(s => s.citeKey && s.citeKey === cl?.citeKey) || null;
        const pubDate = String(hit?.publishedDate || (hit as any)?.publishedAt || (hit as any)?.date || "").trim();
        const yearMatch = pubDate.match(/\b(201\d|202\d)\b/);
        const yr = Number(cl?.year || (yearMatch ? Number(yearMatch[1]) : 0));
        return {
          ...cl,
          url: cl?.url || hit?.url || "",
          canonicalUrl: cl?.canonicalUrl || (hit as any)?.canonicalUrl || canonicalizeWebSearchUrl(hit?.url || "") || "",
          publishedDate: cl?.publishedDate || pubDate,
          year: yr,
        };
      })
      .sort((a, b) => (b.year || 0) - (a.year || 0) || (b.publishedDate || "").localeCompare(a.publishedDate || ""));

    const c1 = sortedClaims[0] || {};
    const c2 = sortedClaims[1] || {};
    const newerYear = Number(c1.year || 0);
    const olderYear = Number(c2.year || 0);
    const tag1 = c1.citeKey ? `[${c1.citeKey}]` : c1.title || "Source A";
    const tag2 = c2.citeKey ? `[${c2.citeKey}]` : c2.title || "Source B";
    const highlightedNote =
      newerYear && olderYear && newerYear !== olderYear
        ? `${tag1} (${newerYear}) states ${c1.valueText} while ${tag2} (${olderYear}) states ${c2.valueText} — newer ${newerYear} source (${tag1}) supersedes earlier figure.`
        : `${tag1} states ${c1.valueText} vs ${tag2} stating ${c2.valueText} — verify latest policy/spec.`;

    return {
      ...conflict,
      claims: sortedClaims.map((cl, idx) => ({ ...cl, isNewer: idx === 0 })),
      ...(c1.citeKey ? { newerCiteKey: c1.citeKey } : {}),
      ...(newerYear ? { newerYear } : {}),
      ...(c1.url ? { newerUrl: c1.url } : {}),
      ...(c2.citeKey ? { olderCiteKey: c2.citeKey } : {}),
      ...(olderYear ? { olderYear } : {}),
      recencyNote: highlightedNote,
    };
  };

  for (const c of Array.isArray(baseConflicts) ? baseConflicts : []) {
    const vals = (c.claims || []).map((x: any) => Number(x?.normVal || 0)).sort((a: number, b: number) => a - b);
    seenPairKey.add(`${c.unit || "num"}:${vals[0] || 0}:${vals[1] || 0}`);
    mergedConflicts.push(enrichConflict(c));
  }

  // Augment with web-specific monetary (USD/EUR/GBP), performance/capacity, and version conflicts
  const webClaims: WebQtyClaim[] = [];
  for (const s of sources) {
    const extracted = extractWebSpecificClaims(s.text, {
      sourceKey: s.id,
      url: s.url,
      canonicalUrl: s.canonicalUrl,
      citeKey: s.citeKey || "",
      title: s.title,
      publishedDate: s.date,
    });
    for (const c of extracted) webClaims.push(c);
  }
  const qTokSet = new Set(tokenizeQuery(String(query || "")).origTokens);
  for (let i = 0; i < webClaims.length && mergedConflicts.length < 4; i += 1) {
    const a = webClaims[i];
    const setA = new Set(a.entityTokens);
    for (let j = i + 1; j < webClaims.length && mergedConflicts.length < 4; j += 1) {
      const b = webClaims[j];
      if (a.sourceKey === b.sourceKey || a.unit !== b.unit) continue;
      const denom = Math.max(Math.abs(a.normVal), Math.abs(b.normVal), 1e-6);
      if (Math.abs(a.normVal - b.normVal) / denom <= 0.02) continue;
      const shared = a.entityTokens.filter(t => b.entityTokens.includes(t));
      if (shared.length < 2) continue;
      const unionSize = new Set([...setA, ...b.entityTokens]).size || 1;
      const jaccard = shared.length / unionSize;
      if (jaccard < 0.25 && shared.length < 3) continue;
      if (qTokSet.size > 0 && !shared.some(t => qTokSet.has(t))) continue;

      const vals = [a.normVal, b.normVal].sort((x, y) => x - y);
      const pk = `${a.unit}:${vals[0]}:${vals[1]}`;
      if (seenPairKey.has(pk)) continue;
      seenPairKey.add(pk);

      const ordered = [a, b].sort(
        (x, y) => (y.year || 0) - (x.year || 0) || (y.publishedDate || "").localeCompare(x.publishedDate || "")
      );
      mergedConflicts.push(
        enrichConflict({
          id: `conflict-${mergedConflicts.length + 1}`,
          topicLabel: shared.slice(0, 4).join(" · "),
          unit: a.unit,
          relevance: shared.length + jaccard,
          claims: ordered.map(cl => ({
            valueText: cl.valueText,
            normVal: cl.normVal,
            citeKey: cl.citeKey,
            title: cl.title,
            docId: cl.url,
            url: cl.url,
            canonicalUrl: cl.canonicalUrl,
            publishedDate: cl.publishedDate,
            year: cl.year,
            snippet: cl.snippet,
          })),
        })
      );
    }
  }

  return mergedConflicts.slice(0, 4);
}

export function normalizeSemanticCiteVerdict(raw: string = ""): {
  verdict: WebClaimVerdictStatus;
  semanticCiteClass: SemanticCiteClass;
} {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .trim();
  if (clean === "supported" || clean === "support" || clean === "entailed") {
    return { verdict: "supported", semanticCiteClass: "Supported" };
  }
  if (clean === "partially_supported" || clean === "partial_support" || clean === "partial") {
    return { verdict: "partially_supported", semanticCiteClass: "Partially Supported" };
  }
  if (clean === "contradicted" || clean === "unsupported" || clean === "refuted") {
    return { verdict: "contradicted", semanticCiteClass: "Unsupported" };
  }
  return { verdict: "unverified", semanticCiteClass: "Uncertain" };
}

export const WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          claim: { type: "string" },
          verdict: {
            type: "string",
            enum: ["supported", "partially_supported", "contradicted", "unverified"],
          },
          confidence: { type: "number" },
          rationale: { type: "string" },
          evidenceQuote: { type: "string" },
          sourceIndices: {
            type: "array",
            items: { type: "integer" },
          },
        },
        required: ["claim", "verdict", "confidence", "rationale", "sourceIndices"],
      },
    },
  },
  required: ["verdicts"],
};

export function buildWebClaimVerificationPrompt({
  claims = [],
  evidenceEntries = [],
  todayIso = new Date().toISOString().slice(0, 10),
}: {
  claims: string[];
  evidenceEntries: Array<{ citeKey?: string; url?: string; title?: string; publishedDate?: string; passageText?: string }>;
  todayIso?: string;
}): string {
  const sourcesText = evidenceEntries
    .slice(0, 8)
    .map((e, idx) => {
      const tag = e.citeKey ? `${e.citeKey} | ` : "";
      const dt = e.publishedDate ? ` (${e.publishedDate})` : "";
      const body = sanitizeRankerText(String(e.passageText || ""), 1600);
      return `[${idx + 1}] ${tag}${e.title || e.url || "Source"}${dt} — ${e.url || ""}\n${body}`;
    })
    .join("\n\n");

  return [
    `Today's date: ${todayIso}.`,
    "Perform strict SemanticCite & NLI claim attribution against ONLY the numbered evidence excerpts below.",
    "SemanticCite 4-tier verdicts:",
    "- supported (Supported): Every key entity, date, and number in the claim is explicitly backed by at least one source.",
    "- partially_supported (Partially Supported): Core subject matches, but a scope, qualifier, or minor detail is missing or qualified.",
    "- contradicted (Unsupported): An evidence excerpt directly contradicts a number, date, or assertion in the claim.",
    "- unverified (Uncertain): Insufficient evidence in the excerpts to confirm or refute the claim (use empty sourceIndices: []).",
    'Return ONLY valid JSON: {"verdicts":[{"claim":"...","verdict":"supported|partially_supported|contradicted|unverified","confidence":0.0,"rationale":"...","evidenceQuote":"exact short verbatim phrase","sourceIndices":[1]}]}',
    sourcesText ? `\nEvidence Excerpts:\n${sourcesText}` : "\n(No evidence excerpts available.)",
    `\nClaims:\n${claims.map((c, i) => `${i + 1}. ${sanitizeRankerText(c, 420)}`).join("\n")}`,
  ].join("\n");
}

function extractClaimScalarTokens(text: string = ""): string[] {
  const matches = String(text || "").match(
    /(?:[$€£₹]\s*\d+(?:[.,]\d+)?(?:\s*(?:k|m|b|bn|mn|cr|crore|lakh|lakhs|million|billion))?|\d+(?:\.\d+)?\s*%|\bv?\d+\.\d+(?:\.\d+)?\b|\b20\d{2}\b|\b\d+(?:\.\d+)?\s*(?:ms|s|gb|mb|tb|months?|years?|days?)\b)/gi
  );
  if (!matches) return [];
  return Array.from(
    new Set(matches.map(m => m.toLowerCase().replace(/\s+/g, "")))
  );
}

export function selectRelevantCachedPassagesForClaims(
  claims: string[] = [],
  cachedEntries: Array<{ url?: string; finalUrl?: string; title?: string; fullMarkdown?: string; publishedDate?: string }> = [],
  { maxPassages = 5 }: { maxPassages?: number } = {}
) {
  const claimLists = (Array.isArray(claims) ? claims : [])
    .map(c => tokenizeQuery(String(c || "")).origTokens)
    .filter(toks => toks.length > 0);
  if (!claimLists.length || !Array.isArray(cachedEntries) || !cachedEntries.length) return [];

  const allClaimToks = Array.from(new Set(claimLists.flat()));
  const scored: Array<{ entry: any; score: number }> = [];
  const seenUrls = new Set<string>();

  for (const entry of cachedEntries) {
    const resolvedUrl = String(entry?.finalUrl || entry?.url || "").trim();
    const canon = canonicalizeWebSearchUrl(resolvedUrl) || resolvedUrl;
    const text = String(entry?.fullMarkdown || "").trim();
    if (!resolvedUrl || !text || seenUrls.has(canon)) continue;
    seenUrls.add(canon);

    const low = `${entry?.title || ""}\n${text.slice(0, 5000)}`.toLowerCase();
    const globalMatches = allClaimToks.filter(t => low.includes(t)).length;
    let bestPerClaimRatio = 0;
    for (const toks of claimLists) {
      const m = toks.filter(t => low.includes(t)).length;
      bestPerClaimRatio = Math.max(bestPerClaimRatio, m / toks.length);
    }
    if (globalMatches >= 2 || bestPerClaimRatio >= 0.45) {
      scored.push({
        entry: { ...entry, resolvedUrl, canonicalUrl: canon },
        score: globalMatches + bestPerClaimRatio * 4,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, maxPassages))
    .map(s => s.entry);
}

export function auditClaimsAgainstEvidence({
  claims = [],
  hits = [],
  passageMap = new Map<string, { title?: string; passageText?: string; publishedAt?: string; publishedDate?: string }>(),
  conflicts = [],
  llmVerdicts = [],
}: {
  claims: string[];
  hits?: SearchHit[];
  passageMap?: Map<string, { title?: string; passageText?: string; publishedAt?: string; publishedDate?: string }> | Record<string, any>;
  conflicts?: any[];
  llmVerdicts?: any[];
}): {
  verdicts: WebClaimVerdict[];
  summaryStats: WebVerifySummaryStats;
} {
  const cleanHits = assignWebCiteKeys(hits);
  const pMap =
    passageMap instanceof Map ? passageMap : new Map(Object.entries(passageMap || {}));
  const conflictList = Array.isArray(conflicts) ? conflicts : [];
  const rawLlmList = Array.isArray(llmVerdicts) ? llmVerdicts : [];

  const getSourceBody = (h: SearchHit) => {
    const canon = canonicalizeWebSearchUrl(h.url) || h.url;
    const pref = pMap.get(h.url) || pMap.get(canon) || null;
    return [h.title || "", h.quoteSpan || "", h.snippet || "", String(pref?.passageText || "").slice(0, 3200)]
      .filter(Boolean)
      .join("\n");
  };

  const verdicts: WebClaimVerdict[] = claims.map((rawClaim, idx) => {
    const cleanClaim = String(rawClaim || "").trim();
    const normClaimKey = cleanClaim.toLowerCase().replace(/\s+/g, " ");
    const claimToks = tokenizeQuery(cleanClaim).origTokens;
    const claimNumbers = extractClaimScalarTokens(cleanClaim);

    // Match LLM verdict by claim text first, then positional index fallback
    const llmHit =
      rawLlmList.find(v => String(v?.claim || "").toLowerCase().replace(/\s+/g, " ").trim() === normClaimKey) ||
      (rawLlmList[idx] && (!rawLlmList[idx]?.claim || rawLlmList.length === claims.length) ? rawLlmList[idx] : null);

    // Score each hit's chunks against this atomic claim for deterministic attribution & stat verification
    const rankedSources = cleanHits
      .map((h, hIdx) => {
        const body = getSourceBody(h);
        const lowBody = body.toLowerCase();
        const blocks = chunkWebMarkdownBlocks(body, { title: h.title, url: h.url, maxBlocks: 10, targetChunkChars: 480 });
        const bestChunk =
          blocks.length > 0
            ? blocks
                .map(b => {
                  const lowB = b.text.toLowerCase();
                  const hitsCount = claimToks.filter(t => lowB.includes(t)).length;
                  return { text: b.text, hitsCount };
                })
                .sort((a, b) => b.hitsCount - a.hitsCount)[0]
            : { text: body, hitsCount: claimToks.filter(t => lowBody.includes(t)).length };

        const matchedToks = claimToks.filter(t => lowBody.includes(t));
        const ratio = claimToks.length ? matchedToks.length / claimToks.length : 0;
        const bodyNumbers = extractClaimScalarTokens(body);
        const numMatched = claimNumbers.filter(n => bodyNumbers.includes(n)).length;
        const claimQuantMetrics = claimNumbers.filter(n => !/^20\d{2}$/.test(n));
        const bodyQuantMetrics = bodyNumbers.filter(n => !/^20\d{2}$/.test(n));
        const quantMatched = claimQuantMetrics.filter(n => bodyQuantMetrics.includes(n)).length;
        const numConflict =
          ratio >= 0.4 &&
          ((claimQuantMetrics.length > 0 && quantMatched === 0 && bodyQuantMetrics.length > 0) ||
            (claimQuantMetrics.length === 0 && claimNumbers.length > 0 && numMatched === 0 && bodyNumbers.length > 0));

        return {
          hIdx,
          hit: h,
          matchedCount: matchedToks.length,
          ratio,
          numConflict,
          numMatched: claimQuantMetrics.length > 0 ? quantMatched : numMatched,
          bestText: bestChunk?.text || h.quoteSpan || h.snippet || "",
        };
      })
      .sort((a, b) => b.ratio - a.ratio || b.numMatched - a.numMatched || a.hIdx - b.hIdx);

    const matchingConflict = conflictList.find(c => {
      const labelToks = String(c?.topicLabel || "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 2);
      return labelToks.some(lt => claimToks.includes(lt));
    });

    if (llmHit) {
      const norm = normalizeSemanticCiteVerdict(String(llmHit.verdict || "unverified"));
      const rawIdxList: number[] = Array.isArray(llmHit.sourceIndices)
        ? llmHit.sourceIndices.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n >= 1 && n <= cleanHits.length)
        : [];
      const chosenHits: SearchHit[] =
        norm.verdict === "unverified"
          ? []
          : rawIdxList.length > 0
            ? Array.from(new Set(rawIdxList)).map(i1 => cleanHits[i1 - 1]).filter(Boolean)
            : rankedSources.filter(r => r.ratio >= 0.35).slice(0, 2).map(r => r.hit);

      // Guardrail: if claim explicitly cites a number contradicted by matched sources or conflicts, downgrade supported -> contradicted
      let finalVerdict = norm.verdict;
      let finalClass = norm.semanticCiteClass;
      let rationale = String(llmHit.rationale || "").trim();
      const chosenKeys = new Set(chosenHits.map(h => h.citeKey));
      const chosenRanks = rankedSources.filter(r => chosenKeys.has(r.hit.citeKey));
      const hasConfirmingSource =
        claimNumbers.length > 0 &&
        rankedSources.some(r => r.ratio >= 0.35 && r.numMatched > 0 && !r.numConflict);
      const conflictRank =
        chosenRanks.find(r => r.numConflict) ||
        (!hasConfirmingSource ? rankedSources.find(r => r.numConflict) : null);
      if (
        (finalVerdict === "supported" || finalVerdict === "partially_supported") &&
        conflictRank &&
        !chosenRanks.some(r => r.numMatched > 0 && !r.numConflict)
      ) {
        finalVerdict = "contradicted";
        finalClass = "Unsupported";
        rationale = `Numeric figure mismatch against [${conflictRank.hit.citeKey}] (${conflictRank.hit.title}). ${rationale}`.trim();
      }

      const llmQuote = llmHit.evidenceQuote ? sanitizeRankerText(String(llmHit.evidenceQuote), 280) : "";
      const evidenceSpans: WebEvidenceSpan[] = chosenHits.slice(0, 3).map(ch => {
        const rs = rankedSources.find(r => r.hit.citeKey === ch.citeKey);
        const span =
          (llmQuote && rs?.bestText.toLowerCase().includes(llmQuote.slice(0, 32).toLowerCase()) ? llmQuote : "") ||
          ch.quoteSpan ||
          extractBestQuoteSpan(rs?.bestText || ch.snippet || "", cleanClaim, 260);
        return {
          citeKey: ch.citeKey,
          url: ch.url,
          ...(ch.canonicalUrl ? { canonicalUrl: ch.canonicalUrl } : {}),
          ...(ch.publishedDate || ch.publishedAt ? { publishedDate: ch.publishedDate || ch.publishedAt } : {}),
          quoteSpan: span,
        };
      });

      const conf = Number.isFinite(Number(llmHit.confidence))
        ? Math.max(0, Math.min(1, Number(llmHit.confidence)))
        : finalVerdict === "supported"
          ? 0.85
          : finalVerdict === "unverified"
            ? 0.3
            : 0.6;

      return {
        claim: cleanClaim,
        verdict: finalVerdict,
        semanticCiteClass: finalClass,
        confidence: Number(conf.toFixed(2)),
        rationale: rationale.slice(0, 400) || "Verified against retrieved web sources.",
        citeKeys: chosenHits.slice(0, 3).map(h => h.citeKey),
        ...(evidenceSpans.length ? { evidenceSpans } : {}),
      };
    }

    // Deterministic SemanticCite + CiteCheck fallback against full-text chunks
    const top = rankedSources[0];
    const hasNumericConflict = Boolean(top && top.numConflict) || Boolean(matchingConflict && (top?.ratio || 0) >= 0.45);
    let verdict: WebClaimVerdictStatus = "unverified";
    if (!cleanHits.length || !top || top.ratio < 0.3) {
      verdict = "unverified";
    } else if (hasNumericConflict) {
      verdict = "contradicted";
    } else if (top.ratio >= 0.62 && (claimNumbers.length === 0 || top.numMatched > 0)) {
      verdict = "supported";
    } else {
      verdict = "partially_supported";
    }

    const { semanticCiteClass } = normalizeSemanticCiteVerdict(verdict);
    const supportingHits =
      verdict === "unverified"
        ? []
        : rankedSources.filter(r => r.ratio >= 0.3).slice(0, 3).map(r => r.hit);

    const evidenceSpans: WebEvidenceSpan[] = supportingHits.map(ch => {
      const rs = rankedSources.find(r => r.hit.citeKey === ch.citeKey);
      return {
        citeKey: ch.citeKey,
        url: ch.url,
        ...(ch.canonicalUrl ? { canonicalUrl: ch.canonicalUrl } : {}),
        ...(ch.publishedDate || ch.publishedAt ? { publishedDate: ch.publishedDate || ch.publishedAt } : {}),
        quoteSpan: ch.quoteSpan || extractBestQuoteSpan(rs?.bestText || ch.snippet || "", cleanClaim, 260),
      };
    });

    const rationale =
      verdict === "contradicted"
        ? matchingConflict?.recencyNote ||
          `Claim number (${claimNumbers.join(", ")}) conflicts with retrieved evidence in [${top?.hit.citeKey || "W1"}].`
        : verdict === "unverified"
          ? "No retrieved evidence span sufficiently supports or refutes this claim."
          : `Matched ${top?.matchedCount || 0}/${Math.max(1, claimToks.length)} claim terms across [${supportingHits.map(h => h.citeKey).join(", ")}].`;

    const rawConf =
      verdict === "supported"
        ? Math.max(0.7, Math.min(0.92, (top?.ratio || 0.7) * 0.95))
        : verdict === "contradicted"
          ? 0.85
          : verdict === "partially_supported"
            ? Math.max(0.45, Math.min(0.68, top?.ratio || 0.5))
            : 0.25;

    return {
      claim: cleanClaim,
      verdict,
      semanticCiteClass,
      confidence: Number(rawConf.toFixed(2)),
      rationale: rationale.slice(0, 400),
      citeKeys: supportingHits.map(h => h.citeKey),
      ...(evidenceSpans.length ? { evidenceSpans } : {}),
    };
  });

  const summaryStats: WebVerifySummaryStats = {
    totalClaims: verdicts.length,
    supported: verdicts.filter(v => v.verdict === "supported").length,
    partiallySupported: verdicts.filter(v => v.verdict === "partially_supported").length,
    unsupported: verdicts.filter(v => v.verdict === "contradicted").length,
    uncertain: verdicts.filter(v => v.verdict === "unverified").length,
    conflictCount: conflictList.length,
  };

  return { verdicts, summaryStats };
}

export function formatRealtimeSearchMcpResult({
  query,
  mode,
  recencyDays = 0,
  domains = [],
  backend,
  answerSummary = "",
  hits = [],
  warnings = [],
  subQueries = [],
  prefetchedUrls = [],
  conflicts = [],
  saturationStatus,
  saturationReason = "",
  ambiguityFilter,
  temporalPolicy,
  evidencePruning,
  allowLoopbackForTest = false,
  blockedUrlsCount = 0,
}: {
  query: string;
  mode: WebSearchMode;
  recencyDays?: number;
  domains?: string[];
  backend: WebSearchProvider;
  answerSummary?: string;
  hits?: SearchHit[];
  warnings?: string[];
  subQueries?: string[];
  prefetchedUrls?: string[];
  conflicts?: any[];
  saturationStatus?: "sufficient" | "refine_needed";
  saturationReason?: string;
  ambiguityFilter?: WebAmbiguityFilterSummary;
  temporalPolicy?: TemporalWebSearchPolicy;
  evidencePruning?: EvidencePruningStats;
  allowLoopbackForTest?: boolean;
  blockedUrlsCount?: number;
}) {
  const { hits: safeUrlHits, blockedUrls } = filterSafePublicWebHits(hits, { allowLoopbackForTest });
  const totalBlockedUrls = blockedUrls.length + Math.max(0, Number(blockedUrlsCount || 0));
  const guardReasons: string[] = [];
  let guardRisk: "none" | "medium" | "high" = "none";
  let neutralizedCount = 0;
  const trackGuard = (res: ReturnType<typeof sanitizeWebEvidenceField>) => {
    if (!res.flagged) return;
    if (res.risk === "high" || guardRisk === "none") {
      guardRisk = res.risk === "high" ? "high" : guardRisk === "high" ? "high" : "medium";
    }
    neutralizedCount += res.neutralizedCount;
    guardReasons.push(...res.reasons);
  };

  const summaryGuard = sanitizeWebEvidenceField(answerSummary, {
    maxChars: 5000,
    fieldName: "answer_summary",
    preserveNewlines: true,
  });
  trackGuard(summaryGuard);
  const safeAnswerSummary = summaryGuard.cleanText;

  const cleanHits = assignWebCiteKeys(safeUrlHits);
  const srcByUrl = new Map(safeUrlHits.map(h => [h.url, h]));
  for (const ch of cleanHits) {
    const orig = srcByUrl.get(ch.url);
    if (orig) {
      if (orig.quoteSpan) {
        const qg = sanitizeWebEvidenceField(orig.quoteSpan, { maxChars: 360, fieldName: "hit_quote" });
        trackGuard(qg);
        ch.quoteSpan = qg.cleanText;
      }
      if (orig.subQueryMatches) ch.subQueryMatches = orig.subQueryMatches;
      if (orig.recencyScore !== undefined) ch.recencyScore = orig.recencyScore;
      if (orig.chamferScore !== undefined) ch.chamferScore = orig.chamferScore;
      if (orig.prefetched !== undefined) ch.prefetched = orig.prefetched;
      if (orig.rrfScore !== undefined) ch.rrfScore = orig.rrfScore;
      if (orig.riskScore !== undefined) ch.riskScore = orig.riskScore;
      if (orig.authorityScore !== undefined) ch.authorityScore = orig.authorityScore;
      if (orig.authorityTier) ch.authorityTier = orig.authorityTier;
      if (typeof orig.llmVerified === "boolean") ch.llmVerified = orig.llmVerified;
      if (typeof orig.debiasedConsensus === "boolean") ch.debiasedConsensus = orig.debiasedConsensus;
    }
    if (!ch.quoteSpan && ch.snippet) {
      ch.quoteSpan = extractBestQuoteSpan(ch.snippet, query, 280);
    }
    const tg = sanitizeWebEvidenceField(orig?.title || ch.title, { maxChars: 180, fieldName: "hit_title" });
    trackGuard(tg);
    if (tg.cleanText) ch.title = tg.cleanText;
    const sg = sanitizeWebEvidenceField(orig?.snippet || ch.snippet, { maxChars: 320, fieldName: "hit_snippet" });
    trackGuard(sg);
    ch.snippet = sg.cleanText;
    if (ch.publishedAt && !ch.publishedDate) {
      ch.publishedDate = ch.publishedAt;
    }
    if (!ch.canonicalUrl) {
      ch.canonicalUrl = canonicalizeWebSearchUrl(ch.url) || ch.url;
    }
  }

  const cleanWarnings = [...(Array.isArray(warnings) ? warnings : [])];
  if (totalBlockedUrls > 0 && !cleanWarnings.some(w => w.includes("SSRF guard"))) {
    cleanWarnings.push(`Blocked ${totalBlockedUrls} non-public/unsafe URL candidate(s) by SSRF guard.`);
  }

  const injectionGuard: WebInjectionGuardSummary = {
    flagged: guardRisk !== "none",
    risk: guardRisk,
    reasons: Array.from(new Set(guardReasons)).slice(0, 6),
    neutralizedCount,
    ...(totalBlockedUrls > 0 ? { blockedUrlsCount: totalBlockedUrls } : {}),
  };

  const safeConflicts = (Array.isArray(conflicts) ? conflicts : []).map(c => ({
    ...c,
    ...(c?.topicLabel ? { topicLabel: sanitizeRankerText(c.topicLabel, 90) } : {}),
    ...(c?.recencyNote
      ? { recencyNote: sanitizeWebEvidenceField(c.recencyNote, { maxChars: 240, fieldName: "conflict_note" }).cleanText }
      : {}),
  }));

  const typedPayload = buildWebConnectorTypedPayload({
    pageTitle: `Web Search: ${sanitizeRankerText(query, 120)}`,
    canonicalUrl: cleanHits[0]?.canonicalUrl || cleanHits[0]?.url || "",
    contentType: "article",
    summaryBullets: cleanHits
      .slice(0, 6)
      .map(h => `[${h.citeKey}] ${h.quoteSpan || h.snippet || h.title}`),
    keyEntities: [
      ...(saturationStatus ? [{ kind: "saturation", value: saturationStatus }] : []),
      ...safeConflicts.slice(0, 3).map(c => ({ kind: "conflict", value: String(c.topicLabel || c.recencyNote || "") })),
    ],
    hits: cleanHits,
    injectionGuard,
    allowLoopbackForTest,
  });

  const lines: string[] = [
    `[Real-Time Web Search | backend: ${backend} | mode: ${mode}${recencyDays ? ` | recencyDays: ${recencyDays}` : ""}${saturationStatus ? ` | saturation: ${saturationStatus}` : ""}${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
    `Query: ${sanitizeRankerText(query, 320)}`,
  ];
  if (domains.length) lines.push(`Domains: ${domains.join(", ")}`);
  if (subQueries.length > 1) lines.push(`Parallel Sub-Queries (${subQueries.length}): ${subQueries.join(" | ")}`);
  if (prefetchedUrls.length) lines.push(`Prefetched Full Passages: ${prefetchedUrls.length}`);
  if (evidencePruning && (evidencePruning.chunksEvaluated > 0 || evidencePruning.lateInteractionUsed)) {
    const parts = [
      evidencePruning.chunksEvaluated ? `${evidencePruning.chunksEvaluated} chunks` : "",
      evidencePruning.sentencesKept ? `${evidencePruning.sentencesKept} spans` : "",
      evidencePruning.tokenReductionPct > 0 ? `${evidencePruning.tokenReductionPct}% pruned` : "",
      evidencePruning.lateInteractionUsed ? "BM25F+Chamfer" : "BM25F",
    ].filter(Boolean);
    if (parts.length) lines.push(`Evidence Rerank: ${parts.join(" | ")}`);
  }
  if (ambiguityFilter?.executed) {
    lines.push(
      `Ambiguity Filter: ${ambiguityFilter.dualOrder ? "dual-order" : "single-pass"} (${ambiguityFilter.thinkingLevel}) | kept ${ambiguityFilter.keptCount}/${ambiguityFilter.poolSize}, dropped ${ambiguityFilter.droppedCount}`
    );
  }
  if (safeAnswerSummary) {
    lines.push("", "## Grounded Summary", safeAnswerSummary.slice(0, 4200));
  }
  lines.push("", "## Grounded Sources");
  if (!cleanHits.length) {
    lines.push("No matching live web sources returned.");
  } else {
    for (const h of cleanHits) {
      const metaTags = [
        h.publishedDate || h.publishedAt || "",
        h.prefetched ? "full-passage" : "",
        h.subQueryMatches && h.subQueryMatches > 1 ? `${h.subQueryMatches}x sub-query` : "",
        h.llmVerified ? "verified" : "",
      ]
        .filter(Boolean)
        .join(", ");
      const excerpt = h.quoteSpan || h.snippet;
      const canonicalNote = h.canonicalUrl && h.canonicalUrl !== h.url ? ` (canonical: ${h.canonicalUrl})` : "";
      lines.push(
        `- [${h.citeKey}] **${h.title}** — ${h.url}${canonicalNote}${metaTags ? ` (${metaTags})` : ""}${excerpt ? `\n  Quote: ${excerpt}` : ""}`
      );
    }
  }
  if (safeConflicts.length > 0) {
    lines.push("", "## Cross-Source Conflicts");
    for (const c of safeConflicts.slice(0, 4)) {
      const newerTag = c.newerYear && c.newerCiteKey ? ` [Newer: ${c.newerCiteKey}, ${c.newerYear}]` : "";
      lines.push(`- **${c.topicLabel || "Conflict"}**${newerTag}: ${c.recencyNote || "Conflicting figures across sources."}`);
    }
  }
  if (cleanWarnings.length) {
    lines.push("", "## Notes", ...cleanWarnings.map(w => `- ${w}`));
  }

  return {
    content: [{ type: "text", text: lines.join("\n").slice(0, 12_000) }],
    structuredContent: {
      query,
      mode,
      recencyDays,
      domains,
      backend,
      answerSummary: safeAnswerSummary.slice(0, 5000),
      hits: cleanHits,
      warnings: cleanWarnings,
      injectionGuard,
      typedPayload,
      ...(subQueries.length ? { subQueries } : {}),
      ...(prefetchedUrls.length ? { prefetchedUrls } : {}),
      ...(safeConflicts.length ? { conflicts: safeConflicts } : {}),
      ...(saturationStatus ? { saturationStatus } : {}),
      ...(saturationReason ? { saturationReason } : {}),
      ...(ambiguityFilter ? { ambiguityFilter } : {}),
      ...(temporalPolicy ? { temporalPolicy } : {}),
      ...(evidencePruning ? { evidencePruning } : {}),
    },
  };
}

export function formatPassageMcpResult({
  url,
  finalUrl = "",
  title = "",
  focusQuery = "",
  maxChars = 4800,
  passageText = "",
  fullLength = 0,
  mode = "http_html",
  viaShadowApi = false,
  shadowRouteId = "",
  learnedShadowRoutes = [],
  staticityTier,
  ttlMs,
  chunksEvaluated = 0,
  tokenReductionPct = 0,
  sentencesKept = 0,
  dedupedSpans = 0,
  rawInjectionScan,
  usedLateInteraction = false,
  publishedDate = "",
  allowLoopbackForTest = false,
}: {
  url: string;
  finalUrl?: string;
  title?: string;
  focusQuery?: string;
  maxChars?: number;
  passageText?: string;
  fullLength?: number;
  mode?: string;
  viaShadowApi?: boolean;
  shadowRouteId?: string;
  learnedShadowRoutes?: Array<{ routeId?: string; endpointUrl?: string; method?: string; schemaKeys?: string[] }>;
  staticityTier?: WebStaticityTier;
  ttlMs?: number;
  chunksEvaluated?: number;
  tokenReductionPct?: number;
  sentencesKept?: number;
  dedupedSpans?: number;
  rawInjectionScan?: { flagged: boolean; risk: "none" | "medium" | "high"; reasons: string[]; neutralizedCount: number };
  usedLateInteraction?: boolean;
  publishedDate?: string;
  allowLoopbackForTest?: boolean;
}) {
  const resolvedUrl = finalUrl || url;
  const canonicalUrl = canonicalizeWebSearchUrl(resolvedUrl) || resolvedUrl;
  const titleGuard = sanitizeWebEvidenceField(title || extractDomainFromUrl(resolvedUrl) || resolvedUrl, {
    maxChars: 180,
    fieldName: "passage_title",
  });
  const passageGuard = sanitizeWebEvidenceField(passageText, {
    maxChars: Math.max(400, Number(maxChars) || 4800),
    fieldName: "passage_body",
    preserveNewlines: true,
  });
  const safePassageText = passageGuard.cleanText;
  const displayTitle = titleGuard.cleanText || extractDomainFromUrl(resolvedUrl) || resolvedUrl;
  const resolvedPolicy =
    staticityTier && Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
      ? { tier: staticityTier, ttlMs: Number(ttlMs) }
      : resolvePassageStaticityPolicy(resolvedUrl, focusQuery);
  const cleanLearned = Array.isArray(learnedShadowRoutes) ? learnedShadowRoutes.slice(0, 8) : [];
  const shadowTag = viaShadowApi
    ? ` (Shadow API${shadowRouteId ? ` ${shadowRouteId}` : ""})`
    : cleanLearned.length
      ? ` (Learned ${cleanLearned.length} Shadow route${cleanLearned.length === 1 ? "" : "s"})`
      : "";
  const pruneTag = tokenReductionPct > 0 ? ` (${tokenReductionPct}% pruned)` : "";
  const quoteSpan = safePassageText ? extractBestQuoteSpan(safePassageText, focusQuery || displayTitle, 320) : "";

  const guardFlagged = Boolean(titleGuard.flagged || passageGuard.flagged || rawInjectionScan?.flagged);
  const guardRisk: "none" | "medium" | "high" =
    titleGuard.risk === "high" || passageGuard.risk === "high" || rawInjectionScan?.risk === "high"
      ? "high"
      : guardFlagged
        ? "medium"
        : "none";
  const injectionGuard: WebInjectionGuardSummary = {
    flagged: guardFlagged,
    risk: guardRisk,
    reasons: Array.from(
      new Set([...titleGuard.reasons, ...passageGuard.reasons, ...(rawInjectionScan?.reasons || [])])
    ).slice(0, 6),
    neutralizedCount: Math.max(
      titleGuard.neutralizedCount + passageGuard.neutralizedCount,
      titleGuard.neutralizedCount + (rawInjectionScan?.neutralizedCount || 0)
    ),
  };

  const typedPayload = buildWebConnectorTypedPayload({
    pageTitle: displayTitle,
    canonicalUrl,
    contentType: "article",
    summaryBullets: quoteSpan ? [`[W1] ${quoteSpan}`] : safePassageText ? [`[W1] ${safePassageText.slice(0, 260)}`] : [],
    keyEntities: [
      { kind: "extraction_mode", value: mode },
      ...(publishedDate ? [{ kind: "published_date", value: publishedDate }] : []),
    ],
    hits: [{ id: "web-1", index: 1, citeKey: "W1", title: displayTitle, url: resolvedUrl, canonicalUrl, domain: extractDomainFromUrl(resolvedUrl), snippet: quoteSpan || safePassageText.slice(0, 240), provider: "direct_fetch" as WebSearchProvider }],
    injectionGuard,
    allowLoopbackForTest,
  });

  const header = [
    `[W1] **${displayTitle}** — ${resolvedUrl}`,
    `Extraction: ${mode}${shadowTag} | Cache: ${resolvedPolicy.tier} (${Math.round(resolvedPolicy.ttlMs / 1000)}s) | Budget: ${safePassageText.length}/${fullLength || safePassageText.length} chars${pruneTag}${focusQuery ? ` | Focus: ${sanitizeRankerText(focusQuery, 160)}` : ""}${injectionGuard.flagged ? ` | Security: ${injectionGuard.risk}_injection_neutralized` : ""}`,
  ].join("\n");
  const body = safePassageText ? `${header}\n\n${safePassageText}` : `${header}\n\n(No readable passage text extracted.)`;
  return {
    content: [{ type: "text", text: body.slice(0, 12_000) }],
    structuredContent: {
      citeKey: "W1",
      url,
      finalUrl: resolvedUrl,
      canonicalUrl,
      ...(publishedDate ? { publishedDate } : {}),
      title: displayTitle,
      focusQuery,
      maxChars,
      mode,
      viaShadowApi,
      staticityTier: resolvedPolicy.tier,
      ttlMs: resolvedPolicy.ttlMs,
      ...(chunksEvaluated > 0 ? { chunksEvaluated } : {}),
      ...(tokenReductionPct > 0 ? { tokenReductionPct } : {}),
      ...(sentencesKept > 0 ? { sentencesKept } : {}),
      ...(dedupedSpans > 0 ? { dedupedSpans } : {}),
      ...(usedLateInteraction ? { usedLateInteraction } : {}),
      ...(shadowRouteId ? { shadowRouteId } : {}),
      ...(cleanLearned.length ? { learnedShadowRoutes: cleanLearned, learnedShadowRoutesCount: cleanLearned.length } : {}),
      fullLength,
      excerptLength: safePassageText.length,
      fingerprint: computeContentFingerprint(safePassageText),
      ...(quoteSpan ? { quoteSpan } : {}),
      passageText: safePassageText,
      injectionGuard,
      typedPayload,
    },
  };
}

export function formatVerifyClaimsMcpResult({
  verdicts = [],
  hits = [],
  backend = "gemini_grounding",
  referenceReadErrors = [],
  conflicts = [],
  summaryStats,
  usedCachedChunksCount = 0,
  allowLoopbackForTest = false,
}: {
  verdicts: Array<{
    claim: string;
    verdict: WebClaimVerdictStatus;
    semanticCiteClass?: SemanticCiteClass;
    confidence: number;
    rationale: string;
    citeKeys: string[];
    evidenceSpans?: WebEvidenceSpan[];
  }>;
  hits: SearchHit[];
  backend: WebSearchProvider | "cached_chunks";
  referenceReadErrors?: Array<{ url: string; reason: string }>;
  conflicts?: any[];
  summaryStats?: WebVerifySummaryStats;
  usedCachedChunksCount?: number;
  allowLoopbackForTest?: boolean;
}) {
  const { hits: safeUrlHits, blockedUrls } = filterSafePublicWebHits(hits, { allowLoopbackForTest });
  const guardReasons: string[] = [];
  let guardRisk: "none" | "medium" | "high" = "none";
  let neutralizedCount = 0;
  const trackGuard = (res: ReturnType<typeof sanitizeWebEvidenceField>) => {
    if (!res.flagged) return;
    guardRisk = res.risk === "high" || guardRisk === "high" ? "high" : "medium";
    neutralizedCount += res.neutralizedCount;
    guardReasons.push(...res.reasons);
  };

  const cleanHits = assignWebCiteKeys(safeUrlHits);
  const normalizedVerdicts: WebClaimVerdict[] = (Array.isArray(verdicts) ? verdicts : []).map(v => {
    const { verdict, semanticCiteClass } = normalizeSemanticCiteVerdict(v.verdict);
    const rg = sanitizeWebEvidenceField(v.rationale || "", { maxChars: 400, fieldName: "verdict_rationale" });
    trackGuard(rg);
    const safeSpans = (Array.isArray(v.evidenceSpans) ? v.evidenceSpans : [])
      .filter(sp => sp?.url && validatePublicWebUrl(sp.url, { allowLoopbackForTest }).ok)
      .map(sp => {
        const sg = sanitizeWebEvidenceField(sp.quoteSpan || "", { maxChars: 300, fieldName: "span_quote" });
        trackGuard(sg);
        return {
          ...sp,
          quoteSpan: sg.cleanText,
        };
      });
    return {
      claim: sanitizeRankerText(v.claim, 420),
      verdict,
      semanticCiteClass: v.semanticCiteClass || semanticCiteClass,
      confidence: Number(Number(v.confidence || 0).toFixed(2)),
      rationale: rg.cleanText || "Verified against retrieved sources.",
      citeKeys: Array.isArray(v.citeKeys) ? v.citeKeys : [],
      ...(safeSpans.length ? { evidenceSpans: safeSpans } : {}),
    };
  });

  const computedStats: WebVerifySummaryStats = summaryStats || {
    totalClaims: normalizedVerdicts.length,
    supported: normalizedVerdicts.filter(v => v.verdict === "supported").length,
    partiallySupported: normalizedVerdicts.filter(v => v.verdict === "partially_supported").length,
    unsupported: normalizedVerdicts.filter(v => v.verdict === "contradicted").length,
    uncertain: normalizedVerdicts.filter(v => v.verdict === "unverified").length,
    conflictCount: Array.isArray(conflicts) ? conflicts.length : 0,
  };

  const safeConflicts = (Array.isArray(conflicts) ? conflicts : []).map(c => ({
    ...c,
    ...(c?.topicLabel ? { topicLabel: sanitizeRankerText(c.topicLabel, 90) } : {}),
    ...(c?.recencyNote
      ? { recencyNote: sanitizeWebEvidenceField(c.recencyNote, { maxChars: 240, fieldName: "conflict_note" }).cleanText }
      : {}),
  }));

  const injectionGuard: WebInjectionGuardSummary = {
    flagged: guardRisk !== "none",
    risk: guardRisk,
    reasons: Array.from(new Set(guardReasons)).slice(0, 6),
    neutralizedCount,
    ...(blockedUrls.length > 0 ? { blockedUrlsCount: blockedUrls.length } : {}),
  };

  const typedPayload = buildWebConnectorTypedPayload({
    pageTitle: `Claim Verification (${computedStats.supported}/${computedStats.totalClaims} Supported)`,
    canonicalUrl: cleanHits[0]?.canonicalUrl || cleanHits[0]?.url || "",
    contentType: "article",
    summaryBullets: normalizedVerdicts.map(v => `${v.semanticCiteClass}: ${v.claim}`),
    keyEntities: [
      { kind: "semantic_cite_supported", value: String(computedStats.supported) },
      { kind: "semantic_cite_unsupported", value: String(computedStats.unsupported) },
    ],
    hits: cleanHits,
    injectionGuard,
    allowLoopbackForTest,
  });

  const cacheNote = usedCachedChunksCount > 0 ? ` | cachedChunks: ${usedCachedChunksCount}` : "";
  const lines: string[] = [
    `[Web Claim Verification | backend: ${backend}${cacheNote} | SemanticCite: ${computedStats.supported} Supported, ${computedStats.partiallySupported} Partially Supported, ${computedStats.unsupported} Unsupported, ${computedStats.uncertain} Uncertain${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
    "",
    "## Claim Verdicts",
  ];
  for (let i = 0; i < normalizedVerdicts.length; i += 1) {
    const v = normalizedVerdicts[i];
    const refs = v.citeKeys.length ? ` [${v.citeKeys.join(", ")}]` : "";
    lines.push(
      `${i + 1}. **${v.verdict.toUpperCase()}** (${v.semanticCiteClass}, ${Math.round(v.confidence * 100)}%)${refs}: ${v.claim}\n   ${v.rationale}`
    );
    if (Array.isArray(v.evidenceSpans) && v.evidenceSpans.length) {
      for (const sp of v.evidenceSpans.slice(0, 2)) {
        lines.push(`   Quote [${sp.citeKey}]: ${sp.quoteSpan}`);
      }
    }
  }
  if (cleanHits.length) {
    lines.push("", "## Evidence Sources");
    for (const h of cleanHits) {
      const dt = h.publishedDate || h.publishedAt ? ` (${h.publishedDate || h.publishedAt})` : "";
      lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}${dt}`);
    }
  }
  if (safeConflicts.length) {
    lines.push("", "## Cross-Source Conflicts");
    for (const c of safeConflicts.slice(0, 4)) {
      const newerTag = c.newerYear && c.newerCiteKey ? ` [Newer: ${c.newerCiteKey}, ${c.newerYear}]` : "";
      lines.push(`- **${c.topicLabel || "Conflict"}**${newerTag}: ${c.recencyNote || "Conflicting figures across sources."}`);
    }
  }
  const cleanErrors = [...(Array.isArray(referenceReadErrors) ? referenceReadErrors : [])];
  for (const b of blockedUrls) {
    cleanErrors.push({ url: b.url, reason: b.reason });
  }
  if (cleanErrors.length) {
    lines.push("", "## Reference URL Warnings");
    for (const e of cleanErrors) {
      lines.push(`- ${e.url}: ${sanitizeRankerText(e.reason, 180)}`);
    }
  }
  return {
    content: [{ type: "text", text: lines.join("\n").slice(0, 12_000) }],
    structuredContent: {
      backend,
      verdicts: normalizedVerdicts,
      summaryStats: computedStats,
      hits: cleanHits,
      referenceReadErrors: cleanErrors,
      injectionGuard,
      typedPayload,
      ...(safeConflicts.length ? { conflicts: safeConflicts } : {}),
      ...(usedCachedChunksCount > 0 ? { usedCachedChunksCount } : {}),
    },
  };
}

export function formatWatchDeltaMcpResult({
  target,
  sinceIso = "",
  recencyDays = 7,
  isUrl = false,
  backend = "gemini_grounding",
  summary = "",
  fingerprint = "",
  hits = [],
  warnings = [],
  allowLoopbackForTest = false,
}: {
  target: string;
  sinceIso?: string;
  recencyDays?: number;
  isUrl?: boolean;
  backend: WebSearchProvider;
  summary: string;
  fingerprint?: string;
  hits?: SearchHit[];
  warnings?: string[];
  allowLoopbackForTest?: boolean;
}) {
  const { hits: safeUrlHits, blockedUrls } = filterSafePublicWebHits(hits, { allowLoopbackForTest });
  const summaryGuard = sanitizeWebEvidenceField(summary, {
    maxChars: 4200,
    fieldName: "watch_delta_summary",
    preserveNewlines: true,
  });
  const safeSummary = summaryGuard.cleanText;
  const cleanHits = assignWebCiteKeys(safeUrlHits);
  const cleanWarnings = [...(Array.isArray(warnings) ? warnings : [])];
  if (blockedUrls.length > 0) {
    cleanWarnings.push(`Blocked ${blockedUrls.length} non-public/unsafe URL candidate(s) by SSRF guard.`);
  }
  const injectionGuard: WebInjectionGuardSummary = {
    flagged: summaryGuard.flagged,
    risk: summaryGuard.risk,
    reasons: summaryGuard.reasons,
    neutralizedCount: summaryGuard.neutralizedCount,
    ...(blockedUrls.length > 0 ? { blockedUrlsCount: blockedUrls.length } : {}),
  };
  const typedPayload = buildWebConnectorTypedPayload({
    pageTitle: `Watch Delta: ${sanitizeRankerText(target, 120)}`,
    canonicalUrl: isUrl ? canonicalizeWebSearchUrl(target) || target : cleanHits[0]?.canonicalUrl || "",
    contentType: "article",
    summaryBullets: safeSummary
      ? safeSummary.split(/\n+/).map(l => l.trim()).filter(Boolean).slice(0, 6)
      : [],
    keyEntities: fingerprint ? [{ kind: "fingerprint", value: fingerprint }] : [],
    hits: cleanHits,
    injectionGuard,
    allowLoopbackForTest,
  });

  const lines: string[] = [
    `[Web Watch Delta | mode: ${isUrl ? "url_snapshot" : "topic_feed"} | backend: ${backend} | window: ${recencyDays}d${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
    `Target: ${sanitizeRankerText(target, 320)}${sinceIso ? ` (since ${sinceIso})` : ""}`,
  ];
  if (fingerprint) lines.push(`Snapshot Fingerprint: ${fingerprint}`);
  lines.push("", "## Observed Fresh Content & Changes", safeSummary || "No recent delta detected.");
  if (cleanHits.length) {
    lines.push("", "## Fresh Sources");
    for (const h of cleanHits) {
      lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}${h.publishedAt ? ` (${h.publishedAt})` : ""}`);
    }
  }
  if (cleanWarnings.length) {
    lines.push("", "## Warnings", ...cleanWarnings.map(w => `- ${w}`));
  }
  return {
    content: [{ type: "text", text: lines.join("\n").slice(0, 12_000) }],
    structuredContent: {
      target,
      sinceIso,
      recencyDays,
      isUrl,
      backend,
      fingerprint,
      summary: safeSummary,
      hits: cleanHits,
      warnings: cleanWarnings,
      injectionGuard,
      typedPayload,
    },
  };
}
