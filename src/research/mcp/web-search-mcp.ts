// Pure zero-dependency Real-Time Web Search MCP schema, grounding extractors,
// SERP fallback normalizers, and compact [W#] citation formatters.

import { validatePublicWebUrl } from "../workspace/web-runner.js";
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
export type WebSearchProvider = "gemini_grounding" | "tavily" | "brave" | "direct_fetch" | "none";
export type WebStaticityTier = "volatile" | "semi_static" | "static_immutable";

export interface SearchHit {
  id: string;
  index: number;
  citeKey: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
  provider: WebSearchProvider;
  score?: number;
  quoteSpan?: string;
  subQueryMatches?: number;
  recencyScore?: number;
  prefetched?: boolean;
  chamferScore?: number;
  rrfScore?: number;
  riskScore?: number;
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

export function normalizeSerpSearchHits(
  provider: "tavily" | "brave",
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
  } else {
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

export function assignWebCiteKeys(rawHits: Array<Partial<SearchHit>> = []): SearchHit[] {
  const seenUrls = new Set<string>();
  const out: SearchHit[] = [];
  for (const item of Array.isArray(rawHits) ? rawHits : []) {
    const url = String(item?.url || "").trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const index = out.length + 1;
    out.push({
      id: `web-${index}`,
      index,
      citeKey: `W${index}`,
      title: String(item?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
      url,
      domain: String(item?.domain || extractDomainFromUrl(url)),
      snippet: String(item?.snippet || "").trim().slice(0, 320),
      ...(item?.publishedAt ? { publishedAt: String(item.publishedAt) } : {}),
      provider: (item?.provider || "gemini_grounding") as WebSearchProvider,
      ...(item?.score !== undefined ? { score: item.score } : {}),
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

  // Assemble top fused chunks in rank order, trimming individual blocks cleanly via isolateSentencesInBlock
  const { origTokens, synTokens } = qTok;
  const maxSingle = Math.max(320, Math.min(900, Math.floor(budget * 0.55)));
  const selectedChunks: WebMarkdownChunk[] = [];
  const pieces: string[] = [];
  let used = 0;
  for (const cand of fused) {
    if (selectedChunks.length > 0 && used >= 140) {
      const lowLex = bestBm25 > 0 ? Number(cand.bm || 0) < bestBm25 * 0.25 : Number(cand.bm || 0) <= 0;
      const lowVec = !usedLateInteraction || Number(cand.chamfer || 0) < Math.max(0.25, bestChamfer * 0.55);
      if (lowLex && lowVec) {
        continue;
      }
    }
    const ch: WebMarkdownChunk = cand.chunk;
    let blkText = ch.text;
    if (blkText.length > maxSingle && origTokens.length) {
      blkText = isolateSentencesInBlock(blkText, origTokens, synTokens, rawQLow, maxSingle);
    }
    if (used + blkText.length + 2 > budget) {
      const rem = budget - used - 2;
      if (rem >= 160 && origTokens.length) {
        const tight = isolateSentencesInBlock(blkText, origTokens, synTokens, rawQLow, rem);
        if (tight) {
          pieces.push(tight);
          selectedChunks.push(ch);
          used += tight.length + 2;
        }
      }
      if (!pieces.length) {
        pieces.push(blkText.slice(0, budget).trim());
        selectedChunks.push(ch);
      }
      break;
    }
    pieces.push(blkText);
    selectedChunks.push(ch);
    used += blkText.length + 2;
    if (used >= budget * 0.92 || selectedChunks.length >= 8) break;
  }

  let prunedText = pieces.join("\n\n").trim();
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
  };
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
    const effectiveBm = Math.max(bmRes.score, entry.bestChunkBm * 0.85) + providerPrior + consensusBoost;
    return {
      it: entry.it,
      hit: entry.hit,
      bm: effectiveBm,
      chamfer,
      lexClauseRisk: bmRes.lexClauseRisk,
      clauseRisk,
      spikeFlagged,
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

  const capped = fused.slice(0, Math.max(1, Math.min(20, maxHits)));
  const rerankedHits: SearchHit[] = assignWebCiteKeys(
    capped.map(c => {
      const quoteSource = c.focusedPassage || c.safeSnippet || c.hit.snippet || "";
      const quoteSpan = extractBestQuoteSpan(quoteSource, query, 280);
      return {
        ...c.hit,
        title: c.safeTitle || c.hit.title,
        snippet: c.safeSnippet || c.hit.snippet,
        quoteSpan,
        prefetched: c.prefetched,
        subQueryMatches: c.hit.subQueryMatches || 1,
        recencyScore: Number((c.recencyScore || 0).toFixed(3)),
        ...(c.chamfer > 0 ? { chamferScore: Number(c.chamfer.toFixed(4)) } : {}),
        rrfScore: Number((c.rrf || 0).toFixed(4)),
        riskScore: Number((c.riskScore || 0).toFixed(3)),
      };
    })
  );

  // Preserve extended rerank fields after assignWebCiteKeys
  rerankedHits.forEach((h, i) => {
    const src = capped[i];
    if (!src) return;
    const quoteSource = src.focusedPassage || src.safeSnippet || src.hit.snippet || "";
    h.quoteSpan = extractBestQuoteSpan(quoteSource, query, 280);
    h.prefetched = Boolean(src.prefetched);
    h.subQueryMatches = Number(src.hit.subQueryMatches || 1);
    h.recencyScore = Number((src.recencyScore || 0).toFixed(3));
    if (src.chamfer > 0) h.chamferScore = Number(src.chamfer.toFixed(4));
    h.rrfScore = Number((src.rrf || 0).toFixed(4));
    h.riskScore = Number((src.riskScore || 0).toFixed(3));
  });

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
    },
  };
}

export function assessWebSearchSaturation(
  rerankedCandidates: any[] = [],
  { query = "" }: { query?: string } = {}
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
} {
  const list = Array.isArray(rerankedCandidates) ? rerankedCandidates : [];
  if (!list.length) {
    return {
      saturationStatus: "refine_needed",
      reason: "no_web_candidates",
      filterDecision: { required: false, dualOrder: false, thinkingLevel: "LOW", reason: "empty_pool" },
      borderlineIds: [],
    };
  }
  const finalSel = selectCandidatesForFinalFilter(list, {
    query,
    useVectors: false,
    minPool: 2,
    maxPool: 6,
  });
  const dualGate = shouldRunDualOrderFilter(list, { allowSkip: true });
  const top1 = Number(list[0]?.rrf || 0);
  const top2 = Number(list[1]?.rrf || 0);
  const maxRem = list.length > 3 ? Number(list[3]?.rrf || 0) : 0;
  const early = evaluateEarlyProbingTermination({
    enabled: true,
    refinedCount: list.length,
    nonZeroExactCount: list.filter(c => Number(c?.bm || 0) > 0).length,
    topKCutoff: Math.min(4, list.length),
    kthScore: Math.min(1, top2 * 10),
    top1Score: Math.min(1, top1 * 10),
    maxRemainingUpper: Math.min(1, maxRem * 10),
    remainingCount: Math.max(0, list.length - 3),
    probeK: 3,
    minSaturationScore: 0.25,
  });

  const prefetchedCount = list.slice(0, 3).filter(c => c?.prefetched).length;
  const isSufficient =
    list.length >= 2 &&
    (early.shouldTerminate || !finalSel.required || prefetchedCount >= 1) &&
    Number(list[0]?.bm || 0) > 0;

  return {
    saturationStatus: isSufficient ? "sufficient" : "refine_needed",
    reason: isSufficient ? (early.reason || finalSel.reason || "converged") : (finalSel.reason || "low_evidence_margin"),
    filterDecision: {
      required: Boolean(finalSel.required && dualGate.runFilter),
      dualOrder: Boolean(dualGate.dualOrder),
      thinkingLevel: String(dualGate.thinkingLevel || "LOW"),
      reason: String(dualGate.reason || finalSel.reason || ""),
    },
    borderlineIds: (finalSel.borderline || []).map((c: any) => String(c?.it?.url || c?.hit?.url || "")).filter(Boolean),
  };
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

  const sources = list.slice(0, 8).map(h => {
    const canon = canonicalizeWebSearchUrl(h.url) || h.url;
    const pref = passageMap.get(h.url) || passageMap.get(canon) || null;
    const text = [h.quoteSpan || "", h.snippet || "", String(pref?.passageText || "").slice(0, 2400)]
      .filter(Boolean)
      .join("\n");
    return {
      cduId: h.url,
      id: h.url,
      citeKey: h.citeKey,
      title: h.title || h.domain || h.url,
      date: h.publishedAt || pref?.publishedAt || "",
      text,
    };
  });

  const baseConflicts = detectCrossSourceContradictions(sources, query, {
    maxConflicts: 4,
    ignoreQueryFilter: !String(query || "").trim(),
  });
  return Array.isArray(baseConflicts) ? baseConflicts : [];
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
  temporalPolicy,
  evidencePruning,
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
  temporalPolicy?: TemporalWebSearchPolicy;
  evidencePruning?: EvidencePruningStats;
}) {
  const cleanHits = assignWebCiteKeys(hits);
  const srcByUrl = new Map((Array.isArray(hits) ? hits : []).map(h => [h.url, h]));
  for (const ch of cleanHits) {
    const orig = srcByUrl.get(ch.url);
    if (orig) {
      if (orig.quoteSpan) ch.quoteSpan = orig.quoteSpan;
      if (orig.subQueryMatches) ch.subQueryMatches = orig.subQueryMatches;
      if (orig.recencyScore !== undefined) ch.recencyScore = orig.recencyScore;
      if (orig.chamferScore !== undefined) ch.chamferScore = orig.chamferScore;
      if (orig.prefetched !== undefined) ch.prefetched = orig.prefetched;
      if (orig.rrfScore !== undefined) ch.rrfScore = orig.rrfScore;
      if (orig.riskScore !== undefined) ch.riskScore = orig.riskScore;
    }
  }

  const lines: string[] = [
    `[Real-Time Web Search | backend: ${backend} | mode: ${mode}${recencyDays ? ` | recencyDays: ${recencyDays}` : ""}${saturationStatus ? ` | saturation: ${saturationStatus}` : ""}]`,
    `Query: ${query}`,
  ];
  if (domains.length) lines.push(`Domains: ${domains.join(", ")}`);
  if (subQueries.length > 1) lines.push(`Parallel Sub-Queries (${subQueries.length}): ${subQueries.join(" | ")}`);
  if (prefetchedUrls.length) lines.push(`Prefetched Full Passages: ${prefetchedUrls.length}`);
  if (evidencePruning && (evidencePruning.chunksEvaluated > 0 || evidencePruning.lateInteractionUsed)) {
    const parts = [
      evidencePruning.chunksEvaluated ? `${evidencePruning.chunksEvaluated} chunks` : "",
      evidencePruning.tokenReductionPct > 0 ? `${evidencePruning.tokenReductionPct}% pruned` : "",
      evidencePruning.lateInteractionUsed ? "BM25F+Chamfer" : "BM25F",
    ].filter(Boolean);
    if (parts.length) lines.push(`Evidence Rerank: ${parts.join(" | ")}`);
  }
  if (answerSummary) {
    lines.push("", "## Grounded Summary", answerSummary.slice(0, 4200));
  }
  lines.push("", "## Grounded Sources");
  if (!cleanHits.length) {
    lines.push("No matching live web sources returned.");
  } else {
    for (const h of cleanHits) {
      const metaTags = [
        h.publishedAt || "",
        h.prefetched ? "full-passage" : "",
        h.subQueryMatches && h.subQueryMatches > 1 ? `${h.subQueryMatches}x sub-query` : "",
      ]
        .filter(Boolean)
        .join(", ");
      const excerpt = h.quoteSpan || h.snippet;
      lines.push(
        `- [${h.citeKey}] **${h.title}** — ${h.url}${metaTags ? ` (${metaTags})` : ""}${excerpt ? `\n  Quote: ${excerpt}` : ""}`
      );
    }
  }
  if (Array.isArray(conflicts) && conflicts.length > 0) {
    lines.push("", "## Cross-Source Conflicts");
    for (const c of conflicts.slice(0, 4)) {
      lines.push(`- **${c.topicLabel || "Conflict"}**: ${c.recencyNote || "Conflicting figures across sources."}`);
    }
  }
  if (warnings.length) {
    lines.push("", "## Notes", ...warnings.map(w => `- ${w}`));
  }

  return {
    content: [{ type: "text", text: lines.join("\n").slice(0, 12_000) }],
    structuredContent: {
      query,
      mode,
      recencyDays,
      domains,
      backend,
      answerSummary: answerSummary.slice(0, 5000),
      hits: cleanHits,
      warnings,
      ...(subQueries.length ? { subQueries } : {}),
      ...(prefetchedUrls.length ? { prefetchedUrls } : {}),
      ...(Array.isArray(conflicts) && conflicts.length ? { conflicts } : {}),
      ...(saturationStatus ? { saturationStatus } : {}),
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
  usedLateInteraction = false,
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
  usedLateInteraction?: boolean;
}) {
  const resolvedUrl = finalUrl || url;
  const displayTitle = title || extractDomainFromUrl(resolvedUrl) || resolvedUrl;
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
  const header = [
    `[W1] **${displayTitle}** — ${resolvedUrl}`,
    `Extraction: ${mode}${shadowTag} | Cache: ${resolvedPolicy.tier} (${Math.round(resolvedPolicy.ttlMs / 1000)}s) | Budget: ${passageText.length}/${fullLength || passageText.length} chars${pruneTag}${focusQuery ? ` | Focus: ${focusQuery}` : ""}`,
  ].join("\n");
  const body = passageText ? `${header}\n\n${passageText}` : `${header}\n\n(No readable passage text extracted.)`;
  return {
    content: [{ type: "text", text: body.slice(0, 12_000) }],
    structuredContent: {
      citeKey: "W1",
      url,
      finalUrl: resolvedUrl,
      title: displayTitle,
      focusQuery,
      maxChars,
      mode,
      viaShadowApi,
      staticityTier: resolvedPolicy.tier,
      ttlMs: resolvedPolicy.ttlMs,
      ...(chunksEvaluated > 0 ? { chunksEvaluated } : {}),
      ...(tokenReductionPct > 0 ? { tokenReductionPct } : {}),
      ...(usedLateInteraction ? { usedLateInteraction } : {}),
      ...(shadowRouteId ? { shadowRouteId } : {}),
      ...(cleanLearned.length ? { learnedShadowRoutes: cleanLearned, learnedShadowRoutesCount: cleanLearned.length } : {}),
      fullLength,
      excerptLength: passageText.length,
      fingerprint: computeContentFingerprint(passageText),
      passageText,
    },
  };
}

export function formatVerifyClaimsMcpResult({
  verdicts = [],
  hits = [],
  backend = "gemini_grounding",
  referenceReadErrors = [],
}: {
  verdicts: Array<{
    claim: string;
    verdict: "supported" | "partially_supported" | "contradicted" | "unverified";
    confidence: number;
    rationale: string;
    citeKeys: string[];
  }>;
  hits: SearchHit[];
  backend: WebSearchProvider;
  referenceReadErrors?: Array<{ url: string; reason: string }>;
}) {
  const cleanHits = assignWebCiteKeys(hits);
  const lines: string[] = [`[Web Claim Verification | backend: ${backend}]`, "", "## Claim Verdicts"];
  for (let i = 0; i < verdicts.length; i += 1) {
    const v = verdicts[i];
    const refs = v.citeKeys.length ? ` [${v.citeKeys.join(", ")}]` : "";
    lines.push(`${i + 1}. **${v.verdict.toUpperCase()}** (${Math.round(v.confidence * 100)}%)${refs}: ${v.claim}\n   ${v.rationale}`);
  }
  if (cleanHits.length) {
    lines.push("", "## Evidence Sources");
    for (const h of cleanHits) {
      lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}`);
    }
  }
  if (referenceReadErrors.length) {
    lines.push("", "## Reference URL Warnings");
    for (const e of referenceReadErrors) {
      lines.push(`- ${e.url}: ${e.reason}`);
    }
  }
  return {
    content: [{ type: "text", text: lines.join("\n").slice(0, 12_000) }],
    structuredContent: {
      backend,
      verdicts,
      hits: cleanHits,
      referenceReadErrors,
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
}) {
  const cleanHits = assignWebCiteKeys(hits);
  const lines: string[] = [
    `[Web Watch Delta | mode: ${isUrl ? "url_snapshot" : "topic_feed"} | backend: ${backend} | window: ${recencyDays}d]`,
    `Target: ${target}${sinceIso ? ` (since ${sinceIso})` : ""}`,
  ];
  if (fingerprint) lines.push(`Snapshot Fingerprint: ${fingerprint}`);
  lines.push("", "## Observed Fresh Content & Changes", summary || "No recent delta detected.");
  if (cleanHits.length) {
    lines.push("", "## Fresh Sources");
    for (const h of cleanHits) {
      lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}${h.publishedAt ? ` (${h.publishedAt})` : ""}`);
    }
  }
  if (warnings.length) {
    lines.push("", "## Warnings", ...warnings.map(w => `- ${w}`));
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
      summary,
      hits: cleanHits,
      warnings,
    },
  };
}
