import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import { executeServerKbTool } from "./server-kb-tools.mjs";
import {
  collectGeminiApiKeys,
  isKeyAuthOrDisabledError,
  isVertexExpressKey,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from "./server-keys.mjs";
import {
  detectBrowserCapability,
  fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiWithRedirectGuard,
  runWebBrowseExtract,
  sharedShadowRouteGraph,
} from "./server-browser.mjs";
import { resolveAndValidatePublicHost } from "./server-egress-proxy.mjs";
import {
  extractReadableHtmlDocument,
  validatePublicWebUrl,
} from "./web/lib/web-runner-core.mjs";
import {
  formatShadowJsonToMarkdown,
  planShadowApiExecution,
} from "./web/lib/shadow-api-core.mjs";
import {
  FINAL_FILTER_MODEL,
  buildDualOrderFilterPayloads,
  decomposeQueryClausesDetailed,
} from "./web/lib/search-core.mjs";
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
  BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA,
  WEB_SEARCH_RESOURCES_LIST_TTL_MS,
  WEB_SEARCH_STATUS_RESOURCE_URI,
  WEB_SEARCH_TOOLS_LIST_TTL_MS,
  applyWebAmbiguityFilterResults,
  assessWebSearchSaturation,
  assignWebCiteKeys,
  auditClaimsAgainstEvidence,
  auditToolSchemaQuality2602,
  buildGroundedSearchPrompt,
  buildRealtimeWebSearchResourcesListResult,
  buildRealtimeWebSearchToolsListResult,
  buildWebClaimVerificationPrompt,
  buildWebFilterCandidatePool,
  canonicalizeWebSearchUrl,
  chunkWebMarkdownBlocks,
  classifyWebUrlStaticityTier,
  collectPromptPrfFeatureContext,
  computeContentFingerprint,
  detectWebSourceContradictions,
  extractDomainFromUrl,
  extractGeminiInteractionSearchResult,
  extractKbCatalogPrfAnchors,
  extractPromptPrfFeatures,
  filterSafePublicWebHits,
  formatPassageMcpResult,
  formatRealtimeSearchMcpResult,
  formatVerifyClaimsMcpResult,
  formatWatchDeltaMcpResult,
  inferTemporalWebSearchPolicy,
  isLikelyEmptySpaHtml,
  locateVerbatimQuoteSpan,
  mergeParallelSearchResults,
  normalizeKbHybridSearchHits,
  normalizePassageArgs,
  normalizeSearchArgs,
  normalizeSerpSearchHits,
  normalizeVerifyArgs,
  normalizeWatchDeltaArgs,
  planParallelWebSearchQueries,
  planPublicFallbackBackends,
  planResidualWebSearchQueries,
  prunePassageWithHybridEvidence,
  rerankAndPruneWebHits,
  resolvePassageStaticityPolicy,
  resolveWebSearchScope,
  sanitizeWebEvidenceField,
  selectRelevantCachedPassagesForClaims,
  stripSearchOperatorsForPublicApis,
} from "./web/lib/web-search-mcp-core.mjs";

const SEARCH_MODEL = "gemini-4-hydrogen";

function buildDefaultOrderedKeyEntries(keys = []) {
  return (Array.isArray(keys) ? keys : [])
    .map((apiKey, idx) => ({ idx, apiKey: String(apiKey || "").trim() }))
    .filter(e => e.apiKey);
}

function buildDefaultAiClient({ apiKey = "", useVertex = false } = {}) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) return null;
  const opts = {
    apiKey: cleanKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  };
  if (useVertex && isVertexExpressKey(cleanKey)) {
    opts.vertexai = true;
  }
  return new GoogleGenAI(opts);
}

function parseJsonObjectFromText(raw = "") {
  const text = String(raw || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

function createTimedLruCache({ maxEntries = 120, nowFn = () => Date.now() } = {}) {
  const store = new Map();
  let hits = 0;
  let misses = 0;

  const get = key => {
    const entry = store.get(key);
    if (!entry) {
      misses += 1;
      return null;
    }
    if (nowFn() >= entry.expiresAtMs) {
      store.delete(key);
      misses += 1;
      return null;
    }
    store.delete(key);
    store.set(key, entry);
    hits += 1;
    return entry.value;
  };

  const set = (key, value, ttlMs) => {
    const ttl = Math.max(1000, Number(ttlMs) || 60_000);
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    const nowMs = nowFn();
    store.set(key, {
      value,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + ttl,
    });
  };

  const listValues = () => {
    const nowMs = nowFn();
    const out = [];
    for (const [key, entry] of store.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        store.delete(key);
        continue;
      }
      out.push(entry.value);
    }
    return out;
  };

  const getStats = () => ({ size: store.size, hits, misses });

  return { get, set, listValues, getStats };
}

export function createRealtimeWebSearchExecutor({
  getGeminiApiKeys = null,
  getOrderedKeyEntries = null,
  getServerAiClient = null,
  getCooldownTracker = null,
  embedTextsImpl = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  fetchPublicHtmlImpl = fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiImpl = fetchShadowApiWithRedirectGuard,
  resolvePublicHostImpl = null,
  browseExtractImpl = runWebBrowseExtract,
  detectBrowserCapabilityImpl = detectBrowserCapability,
  allowLoopbackForTest = false,
  shadowRouteGraph = sharedShadowRouteGraph,
  workspaceId = "default",
  rootDir = process.cwd(),
  loadKbCatalogImpl = null,
  searchKbHybridImpl = null,
  enableKbHybrid = true,
  enableCache = true,
  enableSpeculativePrefetch = true,
  enableBrowserFallback = true,
  enableAmbiguityFilter = true,
  enablePublicFallback = true,
  enableResidualSearch = true,
  nowFn = () => Date.now(),
} = {}) {
  const effectiveResolvePublicHost =
    typeof resolvePublicHostImpl === "function"
      ? resolvePublicHostImpl
      : fetchPublicHtmlImpl === fetchPublicHtmlWithRedirectGuard
        ? resolveAndValidatePublicHost
        : null;
  const passageCache = createTimedLruCache({ maxEntries: 120, nowFn });
  const searchCache = createTimedLruCache({ maxEntries: 80, nowFn });
  let cachedDiskCatalog = undefined;

  async function resolveKbCatalog() {
    if (typeof loadKbCatalogImpl === "function") {
      try {
        return await loadKbCatalogImpl({ rootDir, workspaceId });
      } catch {
        return null;
      }
    }
    if (cachedDiskCatalog !== undefined) return cachedDiskCatalog;
    try {
      const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
      if (!fs.existsSync(catPath)) {
        cachedDiskCatalog = null;
        return null;
      }
      const raw = fs.readFileSync(catPath, "utf8");
      cachedDiskCatalog = JSON.parse(raw);
      return cachedDiskCatalog;
    } catch {
      cachedDiskCatalog = null;
      return null;
    }
  }

  async function runLocalKbSearch({ query, recencyDays = 0, mode = "balanced", signal = null }) {
    const topK = mode === "deep" ? 8 : mode === "fast" ? 4 : 6;
    if (typeof searchKbHybridImpl === "function") {
      return await searchKbHybridImpl({ query, recencyDays, mode, topK, rootDir, workspaceId, signal });
    }
    const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
    if (!fs.existsSync(catPath)) {
      return { toolResult: { results: [] } };
    }
    return await executeServerKbTool(
      "search_kb_hybrid",
      {
        query,
        topK,
        ...(recencyDays > 0 ? { recencyDays } : {}),
      },
      {
        rootDir: rootDir || process.cwd(),
        abortSignal: signal,
        ...(typeof embedTextsImpl === "function" ? { embedClauses: embedTextsImpl } : {}),
      }
    );
  }

  async function batchEmbedTexts(texts = [], { maxPerBatch = 6, timeoutMs = 1500, signal = null } = {}) {
    if (typeof embedTextsImpl !== "function" || !Array.isArray(texts) || !texts.length || signal?.aborted) {
      return Array.isArray(texts) ? texts.map(() => null) : [];
    }
    const clean = texts.map(t => String(t || "").replace(/\s+/g, " ").trim().slice(0, 1200));
    const uniqueTexts = [];
    const indexByText = new Map();
    clean.forEach(txt => {
      if (!txt || indexByText.has(txt)) return;
      indexByText.set(txt, uniqueTexts.length);
      uniqueTexts.push(txt);
    });
    if (!uniqueTexts.length) return clean.map(() => null);

    const step = Math.max(1, Math.min(6, Number(maxPerBatch) || 6));
    const batches = [];
    for (let i = 0; i < uniqueTexts.length; i += step) {
      batches.push(uniqueTexts.slice(i, i + step));
    }
    const uniqueVecs = new Array(uniqueTexts.length).fill(null);

    let timer = null;
    try {
      const embedPromise = (async () => {
        for (let bIdx = 0; bIdx < batches.length; bIdx += 3) {
          const slice = batches.slice(bIdx, bIdx + 3);
          const settled = await Promise.allSettled(slice.map(batch => embedTextsImpl(batch)));
          settled.forEach((res, offset) => {
            if (res.status !== "fulfilled" || !Array.isArray(res.value)) return;
            const base = (bIdx + offset) * step;
            res.value.forEach((vec, itemIdx) => {
              if (Array.isArray(vec) && vec.length > 0 && base + itemIdx < uniqueVecs.length) {
                uniqueVecs[base + itemIdx] = vec;
              }
            });
          });
        }
      })();
      const timeoutPromise = new Promise(resolve => {
        timer = setTimeout(resolve, Math.max(100, Number(timeoutMs) || 1500));
      });
      await Promise.race([embedPromise, timeoutPromise]);
    } catch {
      // Silently fall back to BM25F-only if embedding service fails
    } finally {
      if (timer) clearTimeout(timer);
    }

    return clean.map(txt => (txt ? uniqueVecs[indexByText.get(txt)] || null : null));
  }

  const resolveKeys = () => {
    const raw = typeof getGeminiApiKeys === "function" ? getGeminiApiKeys() : collectGeminiApiKeys(env);
    return Array.isArray(raw) ? raw.map(k => String(k || "").trim()).filter(Boolean) : [];
  };

  const resolveOrderedEntries = keys => {
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    if (typeof getOrderedKeyEntries === "function") {
      return getOrderedKeyEntries(keys, 0, tracker);
    }
    return buildDefaultOrderedKeyEntries(keys);
  };

  const resolveAiClient = async ({ idx, apiKey, useVertex }) => {
    if (typeof getServerAiClient === "function") {
      return await getServerAiClient({ slotIndex: idx, apiKey, useVertex });
    }
    return buildDefaultAiClient({ apiKey, useVertex });
  };

  async function runGeminiGroundedSearch({ prompt, domains = [], signal = null }) {
    const keys = resolveKeys();
    if (!keys.length) {
      return { ok: false, error: "Gemini API key not configured on server." };
    }
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    let lastError = null;

    for (const entry of entries) {
      if (signal?.aborted) {
        return { ok: false, error: "Web search aborted." };
      }
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai?.interactions?.create) {
            lastError = new Error("Interactions API client unavailable.");
            continue;
          }
          const callPromise = ai.interactions.create({
            model: SEARCH_MODEL,
            input: prompt,
            tools: [{ type: "google_search" }],
            store: false,
          });
          const interaction = signal
            ? await Promise.race([
                callPromise,
                new Promise((_, reject) => {
                  signal.addEventListener("abort", () => reject(new Error("Web search aborted.")), { once: true });
                }),
              ])
            : await callPromise;

          const extracted = extractGeminiInteractionSearchResult(interaction, { domains });
          return {
            ok: true,
            backend: "gemini_grounding",
            answerSummary: extracted.answerSummary,
            hits: extracted.hits,
            searchQueries: extracted.searchQueries,
          };
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          lastError = cleanErr;
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(SEARCH_MODEL, entry.idx);
          }
          if (!useVertex) break;
        }
      }
    }

    return {
      ok: false,
      error: String(lastError?.message || "Gemini Google Search grounding failed."),
    };
  }

  async function runGeminiFilterPass({
    prompt,
    responseSchema = null,
    thinkingLevel = "LOW",
    signal = null,
  }) {
    const keys = resolveKeys();
    if (!keys.length) return null;
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    for (const entry of entries.slice(0, 2)) {
      if (signal?.aborted) return null;
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai) continue;
          if (ai?.models?.generateContent) {
            const resp = await ai.models.generateContent({
              model: FINAL_FILTER_MODEL,
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              config: {
                responseMimeType: "application/json",
                thinkingConfig: { thinkingLevel: thinkingLevel === "HIGH" ? "HIGH" : "LOW" },
                ...(responseSchema ? { responseSchema } : {}),
                ...(signal ? { abortSignal: signal } : {}),
              },
            });
            const parsed = parseJsonObjectFromText(String(resp?.text || ""));
            if (parsed) return parsed;
          }
          if (ai?.interactions?.create) {
            const interaction = await ai.interactions.create({
              model: FINAL_FILTER_MODEL,
              input: prompt,
              store: false,
            });
            const extracted = extractGeminiInteractionSearchResult(interaction);
            const parsed = parseJsonObjectFromText(extracted.answerSummary);
            if (parsed) return parsed;
          }
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(FINAL_FILTER_MODEL, entry.idx);
          }
          if (!useVertex) break;
        }
      }
    }
    return null;
  }

  async function runSerpFallback({ query, recencyDays = 0, domains = [], limit = 8, signal = null }) {
    const tavilyKey = String(env?.TAVILY_API_KEY || "").trim();
    const braveKey = String(env?.BRAVE_SEARCH_API_KEY || "").trim();
    const warnings = [];
    const explicitExcludedHosts = [];
    for (const m of String(query || "").matchAll(/(?:^|\s)-site:([^\s]+)/gi)) {
      const h = String(m[1] || "").toLowerCase().replace(/^www\./, "").trim();
      if (h && !explicitExcludedHosts.includes(h)) explicitExcludedHosts.push(h);
    }
    const applyNegativeSiteFilter = hitList => {
      if (!explicitExcludedHosts.length || !Array.isArray(hitList)) return hitList;
      return hitList.filter(h => {
        const dom = String(h?.domain || extractDomainFromUrl(h?.url || "") || "").toLowerCase().replace(/^www\./, "");
        return !dom || !explicitExcludedHosts.some(ex => dom === ex || dom.endsWith(`.${ex}`));
      });
    };

    if (tavilyKey && typeof fetchImpl === "function") {
      try {
        const body = {
          api_key: tavilyKey,
          query,
          search_depth: "basic",
          include_answer: true,
          max_results: Math.max(1, Math.min(12, Number(limit) || 8)),
          ...(recencyDays > 0 ? { days: recencyDays } : {}),
          ...(domains.length ? { include_domains: domains } : {}),
        };
        const resp = await fetchImpl("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
          signal: signal || AbortSignal.timeout(10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("tavily", json, { domains, limit });
          return {
            ok: true,
            backend: "tavily",
            answerSummary: parsed.answerSummary,
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Tavily fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Tavily fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
    }

    if (braveKey && typeof fetchImpl === "function") {
      try {
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        const domainQuery = domains.length ? ` (${domains.map(d => `site:${d}`).join(" OR ")})` : "";
        url.searchParams.set("q", `${query}${domainQuery}`.slice(0, 400));
        url.searchParams.set("count", String(Math.max(1, Math.min(12, Number(limit) || 8))));
        if (recencyDays > 0) {
          url.searchParams.set(
            "freshness",
            recencyDays <= 1 ? "pd" : recencyDays <= 7 ? "pw" : recencyDays <= 31 ? "pm" : "py"
          );
        }
        const resp = await fetchImpl(url.toString(), {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": braveKey,
          },
          signal: signal || AbortSignal.timeout(10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("brave", json, { domains, limit });
          return {
            ok: true,
            backend: "brave",
            answerSummary: "",
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Brave Search fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Brave Search fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
    }

    if (enablePublicFallback && typeof fetchImpl === "function") {
      const searxngRaw = String(env?.SEARXNG_URL || "").trim();
      if (searxngRaw) {
        try {
          const urlCheck = validatePublicWebUrl(searxngRaw, { allowLoopbackForTest });
          if (!urlCheck.ok) {
            warnings.push(`SearXNG fallback URL blocked by SSRF guard: ${urlCheck.reason}`);
          } else {
            let dnsOk = true;
            if (typeof effectiveResolvePublicHost === "function") {
              const hostName = new URL(urlCheck.url).hostname;
              const dnsCheck = await effectiveResolvePublicHost(hostName, { allowLoopbackForTest });
              if (!dnsCheck?.ok) {
                dnsOk = false;
                warnings.push(`SearXNG fallback host blocked by SSRF DNS guard: ${dnsCheck?.error || hostName}`);
              }
            }
            if (dnsOk) {
              const sxUrl = new URL(urlCheck.url);
              if (!sxUrl.pathname || sxUrl.pathname === "/") {
                sxUrl.pathname = "/search";
              }
              const domainQuery = domains.length ? ` (${domains.map(d => `site:${d}`).join(" OR ")})` : "";
              sxUrl.searchParams.set("q", `${query}${domainQuery}`.slice(0, 400));
              sxUrl.searchParams.set("format", "json");
              sxUrl.searchParams.set("safesearch", "1");
              if (recencyDays > 0) {
                sxUrl.searchParams.set(
                  "time_range",
                  recencyDays <= 1 ? "day" : recencyDays <= 7 ? "week" : recencyDays <= 31 ? "month" : "year"
                );
              }
              const resp = await fetchImpl(sxUrl.toString(), {
                method: "GET",
                headers: { Accept: "application/json" },
                signal: signal || AbortSignal.timeout(5000),
              });
              if (resp.ok) {
                const json = await resp.json();
                const parsed = normalizeSerpSearchHits("searxng", json, { domains, limit });
                const cleanSxHits = applyNegativeSiteFilter(parsed.hits);
                if (cleanSxHits.length > 0) {
                  return {
                    ok: true,
                    backend: "searxng",
                    answerSummary: parsed.answerSummary,
                    hits: cleanSxHits,
                    warnings,
                  };
                }
                warnings.push("SearXNG fallback returned 0 hits");
              } else {
                warnings.push(`SearXNG fallback returned HTTP ${resp.status}`);
              }
            }
          }
        } catch (err) {
          warnings.push(`SearXNG fallback error: ${String(err?.message || err).slice(0, 120)}`);
        }
      }

      const plannedBackends = planPublicFallbackBackends({ query, domains, hasSearxng: false });
      const perSourceLimit = Math.max(2, Math.min(8, Number(limit) || 6));
      const cleanPublicQuery = stripSearchOperatorsForPublicApis(query) || query;
      const runZeroKeyBackend = async provider => {
        try {
          if (provider === "arxiv") {
            const axUrl = new URL("https://export.arxiv.org/api/query");
            axUrl.searchParams.set("search_query", `all:${cleanPublicQuery}`);
            axUrl.searchParams.set("start", "0");
            axUrl.searchParams.set("max_results", String(perSourceLimit));
            const resp = await fetchImpl(axUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/atom+xml, application/xml, text/xml" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`arXiv fallback returned HTTP ${resp.status}`);
              return null;
            }
            const xml = await resp.text();
            const parsed = normalizeSerpSearchHits("arxiv", xml, { domains, limit: perSourceLimit });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "arxiv", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
          if (provider === "wikipedia") {
            const wpUrl = new URL("https://en.wikipedia.org/w/api.php");
            wpUrl.searchParams.set("action", "query");
            wpUrl.searchParams.set("list", "search");
            wpUrl.searchParams.set("srsearch", cleanPublicQuery.slice(0, 300));
            wpUrl.searchParams.set("format", "json");
            wpUrl.searchParams.set("utf8", "1");
            wpUrl.searchParams.set("srlimit", String(perSourceLimit));
            const resp = await fetchImpl(wpUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`Wikipedia fallback returned HTTP ${resp.status}`);
              return null;
            }
            const json = await resp.json();
            const parsed = normalizeSerpSearchHits("wikipedia", json, { domains, limit: perSourceLimit });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "wikipedia", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
          if (provider === "openalex") {
            const oaUrl = new URL("https://api.openalex.org/works");
            oaUrl.searchParams.set("search", cleanPublicQuery.slice(0, 300));
            oaUrl.searchParams.set("per-page", String(perSourceLimit));
            const resp = await fetchImpl(oaUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`OpenAlex fallback returned HTTP ${resp.status}`);
              return null;
            }
            const json = await resp.json();
            const parsed = normalizeSerpSearchHits("openalex", json, { domains, limit: perSourceLimit });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "openalex", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
        } catch (err) {
          warnings.push(`${provider} fallback error: ${String(err?.message || err).slice(0, 120)}`);
        }
        return null;
      };

      const settled = await Promise.allSettled(plannedBackends.map(b => runZeroKeyBackend(b)));
      const subResults = settled
        .filter(r => r.status === "fulfilled" && r.value && Array.isArray(r.value.hits) && r.value.hits.length > 0)
        .map(r => r.value);
      if (subResults.length > 0) {
        const merged = mergeParallelSearchResults(subResults, { domains, limit });
        const cleanFedHits = applyNegativeSiteFilter(merged.hits);
        if (cleanFedHits.length > 0) {
          return {
            ok: true,
            backend: subResults.length > 1 ? "public_federated" : subResults[0].backend,
            answerSummary: merged.answerSummary,
            hits: cleanFedHits,
            warnings,
          };
        }
      }
    }

    return {
      ok: false,
      error: warnings.join("; ") || "No SERP fallback API key configured (TAVILY_API_KEY / BRAVE_SEARCH_API_KEY / SEARXNG_URL).",
      warnings,
    };
  }

  async function runSingleSubQuery({ subQuery, recencyDays, mode, domains, signal }) {
    const prompt = buildGroundedSearchPrompt({
      query: subQuery,
      recencyDays,
      mode,
      domains,
      todayIso: new Date(nowFn()).toISOString().slice(0, 10),
    });
    const geminiRes = await runGeminiGroundedSearch({ prompt, domains, signal });
    if (geminiRes.ok && (geminiRes.hits.length > 0 || geminiRes.answerSummary)) {
      return {
        subQuery,
        ok: true,
        backend: "gemini_grounding",
        answerSummary: geminiRes.answerSummary,
        hits: geminiRes.hits,
        searchQueries: geminiRes.searchQueries,
        warnings: [],
      };
    }

    const warnings = [];
    if (geminiRes.error) {
      warnings.push(`Primary Gemini grounding skipped/failed: ${geminiRes.error}`);
    }

    const serpRes = await runSerpFallback({
      query: subQuery,
      recencyDays,
      domains,
      limit: mode === "deep" ? 12 : mode === "fast" ? 5 : 8,
      signal,
    });
    if (serpRes.ok) {
      return {
        subQuery,
        ok: true,
        backend: serpRes.backend,
        answerSummary: serpRes.answerSummary,
        hits: serpRes.hits,
        searchQueries: [subQuery],
        warnings: [...warnings, ...(serpRes.warnings || [])],
      };
    }

    return {
      subQuery,
      ok: false,
      backend: "none",
      answerSummary: "",
      hits: [],
      searchQueries: [subQuery],
      warnings: [...warnings, ...(serpRes.warnings || [])],
      error: geminiRes.error || serpRes.error || "No live web search backend available.",
    };
  }

  async function buildPrunedPassageResponse({
    fullMarkdown = "",
    url,
    finalUrl = "",
    title = "",
    focusQuery = "",
    maxChars = 4800,
    mode = "http_html",
    viaShadowApi = false,
    shadowRouteId = "",
    learnedShadowRoutes = [],
    staticity,
    prfFeatures = null,
    signal = null,
    skipLateInteraction = false,
    internalFullCapture = false,
  }) {
    const rawMd = String(fullMarkdown || "").trim();
    const rawScan = sanitizeWebEvidenceField(rawMd, {
      maxChars: Math.max(4800, rawMd.length),
      fieldName: "raw_passage",
      preserveNewlines: true,
    });
    const cleanMd = rawScan.cleanText || rawMd;
    const resolvedUrl = finalUrl || url;
    const canonResolvedUrl = canonicalizeWebSearchUrl(resolvedUrl) || resolvedUrl;
    const effectivePrf =
      prfFeatures?.headerLine
        ? prfFeatures
        : cleanMd
          ? extractPromptPrfFeatures(cleanMd, { url: resolvedUrl, canonicalUrl: canonResolvedUrl, title })
          : null;
    let queryVecs = [];
    let clauseWeights;
    const chunkVecsById = new Map();

    if (
      !skipLateInteraction &&
      focusQuery &&
      cleanMd.length > 360 &&
      typeof embedTextsImpl === "function" &&
      !signal?.aborted
    ) {
      const blocks = chunkWebMarkdownBlocks(cleanMd, {
        title,
        url: resolvedUrl,
        maxBlocks: 12,
        targetChunkChars: 560,
      });
      if (blocks.length >= 2) {
        const decomp = decomposeQueryClausesDetailed(focusQuery, { maxClauses: 3 });
        const qClauses = decomp.clauses?.length ? decomp.clauses : [focusQuery];
        clauseWeights = decomp.weights;
        const embedTargets = [...qClauses, ...blocks.slice(0, 6).map(b => b.text)];
        const vecs = await batchEmbedTexts(embedTargets, { maxPerBatch: 6, timeoutMs: 1200, signal });
        const qVecs = vecs.slice(0, qClauses.length);
        if (qVecs.every(v => Array.isArray(v) && v.length > 0)) {
          queryVecs = qVecs;
          blocks.slice(0, 6).forEach((blk, idx) => {
            const vec = vecs[qClauses.length + idx];
            if (Array.isArray(vec) && vec.length > 0) {
              chunkVecsById.set(blk.chunkId, vec);
            }
          });
        }
      }
    }

    const pruned = prunePassageWithHybridEvidence({
      fullMarkdown: cleanMd,
      url: resolvedUrl,
      title,
      focusQuery,
      maxChars,
      queryVecs,
      clauseWeights,
      chunkVecsById,
      nowMs: nowFn(),
    });

    const formatted = formatPassageMcpResult({
      url,
      finalUrl: resolvedUrl,
      title,
      focusQuery,
      maxChars,
      passageText: pruned.prunedText,
      fullLength: rawMd.length,
      mode,
      viaShadowApi,
      shadowRouteId,
      learnedShadowRoutes,
      staticityTier: staticity.tier,
      ttlMs: staticity.ttlMs,
      chunksEvaluated: pruned.chunksEvaluated,
      tokenReductionPct: pruned.tokenReductionPct,
      sentencesKept: pruned.sentencesKept,
      dedupedSpans: pruned.dedupedSpans,
      rawInjectionScan: rawScan,
      usedLateInteraction: pruned.usedLateInteraction,
      prfFeatures: effectivePrf,
      allowLoopbackForTest,
    });
    if (internalFullCapture) {
      return {
        ...formatted,
        _fullMarkdown: rawMd,
        ...(effectivePrf ? { _prfFeatures: effectivePrf } : {}),
      };
    }
    return formatted;
  }

  async function executeReadPassage(
    rawArgs = {},
    { signal = null, bypassCache = false, skipLateInteraction = false, internalFullCapture = false } = {}
  ) {
    const parsed = normalizePassageArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { url, focusQuery, maxChars } = parsed.args;
    if (typeof effectiveResolvePublicHost === "function") {
      try {
        const hostName = new URL(url).hostname;
        const dnsCheck = await effectiveResolvePublicHost(hostName, { allowLoopbackForTest });
        if (!dnsCheck?.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: dnsCheck?.error || `DNS rebinding / non-public host blocked: ${hostName}` }],
          };
        }
      } catch (dnsErr) {
        return {
          isError: true,
          content: [{ type: "text", text: String(dnsErr?.message || dnsErr || "DNS validation failed") }],
        };
      }
    }
    const canonUrl = canonicalizeWebSearchUrl(url) || url;

    if (enableCache && !bypassCache) {
      const cached = passageCache.get(canonUrl);
      if (cached) {
        const cachedStaticity = resolvePassageStaticityPolicy(cached.finalUrl || url, focusQuery, nowFn());
        return await buildPrunedPassageResponse({
          fullMarkdown: cached.fullMarkdown,
          url,
          finalUrl: cached.finalUrl,
          title: cached.title,
          focusQuery,
          maxChars,
          mode: `${cached.mode}_cache`,
          viaShadowApi: cached.viaShadowApi,
          shadowRouteId: cached.shadowRouteId || "",
          learnedShadowRoutes: cached.learnedShadowRoutes || [],
          staticity: cachedStaticity,
          prfFeatures: cached.prfFeatures || null,
          signal,
          skipLateInteraction,
          internalFullCapture,
        });
      }
    }

    // Path 1: Unbrowse Shadow API direct replay (~50ms)
    if (shadowRouteGraph) {
      try {
        const plan = planShadowApiExecution({
          pageUrl: url,
          workspaceId,
          allowShadowReplay: true,
          routeGraph: shadowRouteGraph,
        });
        if (plan?.path === "shadow_cache" && plan.route) {
          const replay = await fetchShadowApiImpl(plan.route, {
            timeoutMs: 8000,
            signal,
            allowLoopbackForTest,
          });
          const formatted = formatShadowJsonToMarkdown({
            pageUrl: url,
            endpointUrl: replay.finalUrl,
            payload: replay.payload,
            maxChars: Math.max(maxChars * 2, 16_000),
          });
          const rawText = String(formatted.textMarkdown || "").trim();
          if (rawText) {
            shadowRouteGraph.recordHit?.(plan.route.routeId, { latencyMs: replay.latencyMs });
            const title = formatted.title || "";
            const shadowRouteId = String(plan.route.routeId || "");
            const shadowStaticity = resolvePassageStaticityPolicy(replay.finalUrl || url, focusQuery, nowFn());
            const shadowPrf = extractPromptPrfFeatures(rawText, {
              url,
              canonicalUrl: canonicalizeWebSearchUrl(replay.finalUrl || url) || canonUrl,
              title,
            });
            if (enableCache) {
              passageCache.set(
                canonUrl,
                {
                  url,
                  finalUrl: replay.finalUrl,
                  title,
                  fullMarkdown: rawText,
                  mode: "shadow_api",
                  viaShadowApi: true,
                  shadowRouteId,
                  learnedShadowRoutes: [],
                  prfFeatures: shadowPrf,
                },
                shadowStaticity.ttlMs
              );
            }
            return await buildPrunedPassageResponse({
              fullMarkdown: rawText,
              url,
              finalUrl: replay.finalUrl,
              title,
              focusQuery,
              maxChars,
              mode: "shadow_api",
              viaShadowApi: true,
              shadowRouteId,
              staticity: shadowStaticity,
              prfFeatures: shadowPrf,
              signal,
              skipLateInteraction,
              internalFullCapture,
            });
          }
          shadowRouteGraph.recordDrift?.(plan.route.routeId);
        }
      } catch {}
    }

    // Path 2: SSRF-guarded HTTP fetch + readable HTML/JSON extraction
    const fetched = await fetchPublicHtmlImpl(url, {
      timeoutMs: 12_000,
      signal,
      allowLoopbackForTest,
    });
    const ct = String(fetched.contentType || "").toLowerCase();
    let title = "";
    let fullMarkdown = "";
    let mode = "http_html";
    let finalUrl = fetched.finalUrl;
    let learnedShadowRoutes = [];

    if (ct.includes("application/json") || ct.includes("+json")) {
      mode = "http_json";
      try {
        const jsonPayload = JSON.parse(fetched.body);
        const formatted = formatShadowJsonToMarkdown({
          pageUrl: url,
          endpointUrl: fetched.finalUrl,
          payload: jsonPayload,
          maxChars: 24_000,
        });
        title = formatted.title || extractDomainFromUrl(fetched.finalUrl);
        fullMarkdown = formatted.textMarkdown || JSON.stringify(jsonPayload, null, 2);
      } catch {
        fullMarkdown = fetched.body;
      }
    } else if (ct.includes("text/plain") || ct.includes("text/markdown")) {
      mode = "http_text";
      fullMarkdown = fetched.body;
      title = extractDomainFromUrl(fetched.finalUrl);
    } else {
      const extracted = extractReadableHtmlDocument(fetched.body, fetched.finalUrl, 24_000);
      title = extracted.title || extractDomainFromUrl(fetched.finalUrl);
      fullMarkdown = extracted.textMarkdown || "";

      // Path 3: Warm Chromium + passive Shadow API route learning on SPA / JS-gated empty shells
      if (
        enableBrowserFallback &&
        isLikelyEmptySpaHtml(fetched.body, fullMarkdown) &&
        detectBrowserCapabilityImpl().browserRunner === "playwright"
      ) {
        try {
          const browserRes = await browseExtractImpl(
            {
              url,
              workspaceId,
              maxChars: 24_000,
              timeoutMs: 12_000,
              signal,
              includeScreenshot: false,
              allowShadowReplay: false,
              allowHttpFallback: false,
            },
            { allowLoopbackForTest, shadowRouteGraph }
          );
          if (browserRes?.ok && String(browserRes.textMarkdown || "").trim().length > fullMarkdown.length) {
            mode = "chromium_spa";
            title = browserRes.title || title;
            fullMarkdown = String(browserRes.textMarkdown || "").trim();
            finalUrl = browserRes.url || finalUrl;
            learnedShadowRoutes = Array.isArray(browserRes.learnedShadowRoutes)
              ? browserRes.learnedShadowRoutes
              : [];
          }
        } catch {}
      }
    }

    const staticity = resolvePassageStaticityPolicy(finalUrl || url, focusQuery, nowFn());
    const pagePrf = fullMarkdown
      ? extractPromptPrfFeatures(fullMarkdown, {
          url,
          canonicalUrl: canonicalizeWebSearchUrl(finalUrl || url) || canonUrl,
          title,
        })
      : null;
    if (enableCache && fullMarkdown) {
      passageCache.set(
        canonUrl,
        {
          url,
          finalUrl,
          title,
          fullMarkdown,
          mode,
          viaShadowApi: false,
          shadowRouteId: "",
          learnedShadowRoutes,
          ...(pagePrf ? { prfFeatures: pagePrf } : {}),
        },
        staticity.ttlMs
      );
    }

    return await buildPrunedPassageResponse({
      fullMarkdown,
      url,
      finalUrl,
      title,
      focusQuery,
      maxChars,
      mode,
      viaShadowApi: false,
      learnedShadowRoutes,
      staticity,
      prfFeatures: pagePrf,
      signal,
      skipLateInteraction,
      internalFullCapture,
    });
  }

  async function executeRealtimeSearch(rawArgs = {}, { signal = null, bypassCache = false } = {}) {
    const parsed = normalizeSearchArgs(rawArgs);
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { query, recencyDays, mode, domains, scope: requestedScope } = parsed.args;
    const temporalPolicy = inferTemporalWebSearchPolicy({ query, recencyDays, nowMs: nowFn() });
    const effectiveRecencyDays = recencyDays > 0 ? recencyDays : temporalPolicy.effectiveRecencyDays;

    // Step 1: KB-Aware P-PRF catalog / entity_bridge expansion & scope routing ("web" | "hybrid" | "local")
    let kbPrfContext = null;
    if (requestedScope !== "web" && (enableKbHybrid || requestedScope === "local" || requestedScope === "hybrid")) {
      const kbCatalog = await resolveKbCatalog();
      if (kbCatalog) {
        kbPrfContext = extractKbCatalogPrfAnchors({ query, catalog: kbCatalog, maxAnchorTerms: 4 });
      }
    }
    const scopeResolution = resolveWebSearchScope({
      requestedScope,
      catalogMatch: kbPrfContext,
      enableKbHybrid,
    });
    const effectiveScope = scopeResolution.scope;

    const searchCacheKey = JSON.stringify({
      q: query.toLowerCase(),
      mode,
      scope: effectiveScope,
      recencyDays: effectiveRecencyDays,
      domains,
    });
    if (enableCache && !bypassCache && !rawArgs?.bypassCache) {
      const cached = searchCache.get(searchCacheKey);
      if (cached) return cached;
    }

    // Scope "local": query local KB only without firing external web requests
    if (effectiveScope === "local") {
      let localHits = [];
      const localWarnings = [];
      try {
        const rawKbRes = await runLocalKbSearch({
          query,
          recencyDays: effectiveRecencyDays,
          mode,
          signal,
        });
        localHits = normalizeKbHybridSearchHits(rawKbRes, { limit: mode === "deep" ? 10 : 8 });
      } catch (err) {
        localWarnings.push(`Local KB hybrid search error: ${String(err?.message || err).slice(0, 140)}`);
      }
      if (!localHits.length && !localWarnings.length) {
        localWarnings.push("No matching local KB entries returned.");
      }
      const localOut = formatRealtimeSearchMcpResult({
        query,
        mode,
        scope: "local",
        scopeReason: scopeResolution.reason,
        recencyDays: effectiveRecencyDays,
        domains,
        backend: "kb_hybrid",
        answerSummary: "",
        hits: [],
        localHits,
        warnings: localWarnings,
        kbPrfContext,
        temporalPolicy,
        allowLoopbackForTest,
      });
      if (enableCache) {
        searchCache.set(searchCacheKey, localOut, temporalPolicy.ttlMs);
      }
      return localOut;
    }

    // Step 3: Reuse cached PromptPRF features (zero extra LLM calls) to anchor follow-up queries
    const prfByUrl = new Map();
    const cachedEntries = enableCache ? passageCache.listValues() : [];
    const promptPrfContext =
      cachedEntries.length > 0
        ? collectPromptPrfFeatureContext(cachedEntries, query, { maxEntries: 3, maxAnchorTerms: 4 })
        : null;
    for (const cEntry of cachedEntries) {
      if (!cEntry?.prfFeatures) continue;
      const cUrls = [cEntry.url, cEntry.finalUrl, canonicalizeWebSearchUrl(cEntry.finalUrl || cEntry.url || "")].filter(Boolean);
      for (const cu of cUrls) prfByUrl.set(cu, cEntry.prfFeatures);
    }

    // Step 1 + Step 2: Disambiguate short/underspecified external queries via P-PRF anchors, then fan out clauses
    const primaryExternalQuery =
      effectiveScope === "hybrid" && kbPrfContext?.isShortOrUnderspecified && kbPrfContext?.expandedQuery
        ? kbPrfContext.expandedQuery
        : query;
    const plan = planParallelWebSearchQueries({ query: primaryExternalQuery, mode, domains });
    const subQueries = plan.subQueries.length ? [...plan.subQueries] : [primaryExternalQuery];
    if (
      effectiveScope === "hybrid" &&
      kbPrfContext?.expandedQuery &&
      !subQueries.some(s => s.toLowerCase() === kbPrfContext.expandedQuery.toLowerCase()) &&
      subQueries.length < 4
    ) {
      subQueries.push(kbPrfContext.expandedQuery);
    }
    if (mode !== "fast" && promptPrfContext?.anchorTerms?.length) {
      const prfQuery = `${query} ${promptPrfContext.anchorTerms.slice(0, 2).join(" ")}`.replace(/\s+/g, " ").trim().slice(0, 600);
      if (prfQuery && !subQueries.some(s => s.toLowerCase() === prfQuery.toLowerCase()) && subQueries.length < 4) {
        subQueries.push(prfQuery);
      }
    }

    const webSearchPromise = Promise.allSettled(
      subQueries.map(subQ =>
        runSingleSubQuery({
          subQuery: subQ,
          recencyDays: effectiveRecencyDays,
          mode,
          domains,
          signal,
        })
      )
    );
    const localSearchPromise =
      effectiveScope === "hybrid"
        ? runLocalKbSearch({ query, recencyDays: effectiveRecencyDays, mode, signal })
        : Promise.resolve(null);

    const [settledSub, localSettled] = await Promise.all([webSearchPromise, Promise.allSettled([localSearchPromise])]);
    const localRes = localSettled[0];
    let localHits = [];
    const localWarnings = [];
    if (effectiveScope === "hybrid") {
      if (localRes?.status === "fulfilled" && localRes.value) {
        localHits = normalizeKbHybridSearchHits(localRes.value, { limit: mode === "deep" ? 10 : 8 });
      } else if (localRes?.status === "rejected") {
        localWarnings.push(`Local KB hybrid search error: ${String(localRes.reason?.message || localRes.reason).slice(0, 140)}`);
      }
    }

    const subResults = settledSub.map((item, idx) =>
      item.status === "fulfilled"
        ? item.value
        : {
            subQuery: subQueries[idx],
            ok: false,
            backend: "none",
            answerSummary: "",
            hits: [],
            error: String(item.reason?.message || item.reason || "Sub-query failed"),
          }
    );

    const mergedRaw = mergeParallelSearchResults(subResults, {
      domains,
      limit: mode === "deep" ? 14 : mode === "fast" ? 6 : 10,
    });
    const safeMerged = filterSafePublicWebHits(mergedRaw.hits, { allowLoopbackForTest });
    const merged = {
      ...mergedRaw,
      hits: safeMerged.hits,
      warnings: [
        ...(mergedRaw.warnings || []),
        ...localWarnings,
        ...(safeMerged.blockedUrls.length
          ? [`Blocked ${safeMerged.blockedUrls.length} non-public/unsafe URL candidate(s) by SSRF guard.`]
          : []),
      ],
    };
    if (!merged.ok) {
      if (localHits.length > 0) {
        const firstErr = subResults.find(r => r.error)?.error || "No live web search backend available.";
        const fallbackOut = formatRealtimeSearchMcpResult({
          query,
          mode,
          scope: effectiveScope,
          scopeReason: scopeResolution.reason,
          recencyDays: effectiveRecencyDays,
          domains,
          backend: "kb_hybrid",
          answerSummary: "",
          hits: [],
          localHits,
          warnings: [...merged.warnings, `Web search unavailable (${firstErr}); served local KB [S#] hits.`],
          subQueries,
          kbPrfContext,
          promptPrfContext,
          temporalPolicy,
          allowLoopbackForTest,
        });
        if (enableCache) {
          searchCache.set(searchCacheKey, fallbackOut, temporalPolicy.ttlMs);
        }
        return fallbackOut;
      }
      const firstErr = subResults.find(r => r.error)?.error || "No live web search backend available.";
      return {
        isError: true,
        content: [{ type: "text", text: `Real-time search failed: ${firstErr}` }],
      };
    }

    // Step 2: Speculative Domain Prefetch of top unique URLs in parallel
    const prefetchedPassagesByUrl = new Map();
    const prefetchedUrls = [];
    if (enableSpeculativePrefetch && plan.prefetchTargetCount > 0 && merged.hits.length > 0 && !signal?.aborted) {
      const targets = [];
      for (const h of merged.hits) {
        const check = validatePublicWebUrl(h.url, { allowLoopbackForTest });
        if (!check.ok) continue;
        targets.push(h);
        if (targets.length >= plan.prefetchTargetCount) break;
      }

      if (targets.length > 0) {
        const prefetchCtrl = new AbortController();
        const timer = setTimeout(() => prefetchCtrl.abort(new Error("Prefetch budget timeout")), 4500);
        const onParentAbort = () => prefetchCtrl.abort(signal?.reason || new Error("Aborted"));
        if (signal) signal.addEventListener("abort", onParentAbort, { once: true });

        try {
          const settledPref = await Promise.allSettled(
            targets.map(t =>
              executeReadPassage(
                { url: t.url, focusQuery: query, maxChars: 12_000 },
                { signal: prefetchCtrl.signal, skipLateInteraction: true, internalFullCapture: true }
              )
            )
          );
          settledPref.forEach((pRes, idx) => {
            if (pRes.status !== "fulfilled" || pRes.value?.isError) return;
            const sc = pRes.value?.structuredContent;
            const rawFull = String(pRes.value?._fullMarkdown || sc?.passageText || "").trim();
            if (!rawFull) return;
            const targetHit = targets[idx];
            const canonTarget = canonicalizeWebSearchUrl(targetHit.url) || targetHit.url;
            const entry = {
              title: sc?.title || targetHit.title,
              passageText: rawFull,
              publishedAt: targetHit.publishedAt || "",
            };
            prefetchedPassagesByUrl.set(targetHit.url, entry);
            prefetchedPassagesByUrl.set(canonTarget, entry);
            const pPrf = pRes.value?._prfFeatures || sc?.prfFeatures || null;
            if (pPrf) {
              prfByUrl.set(targetHit.url, pPrf);
              prfByUrl.set(canonTarget, pPrf);
            }
            prefetchedUrls.push(targetHit.url);
          });
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener("abort", onParentAbort);
        }
      }
    }

    // Step 5: Ephemeral In-Memory Hybrid Reranking & Evidence Pruning (BM25F + optional Chamfer Multi-Vec)
    let queryVecs = [];
    let clauseWeights;
    const docVecsByUrl = new Map();
    const chunkVecsByUrl = new Map();

    if (mode !== "fast" && typeof embedTextsImpl === "function" && merged.hits.length > 0 && !signal?.aborted) {
      const decomp = decomposeQueryClausesDetailed(query, { maxClauses: 3 });
      const qClauses = decomp.clauses?.length ? decomp.clauses : [query];
      clauseWeights = decomp.weights;

      const textTargets = [...qClauses];
      const chunkMappings = [];
      const snippetMappings = [];

      const maxEmbedDocs = mode === "deep" ? 10 : 8;
      for (const h of merged.hits.slice(0, maxEmbedDocs)) {
        const canon = canonicalizeWebSearchUrl(h.url) || h.url;
        const pref = prefetchedPassagesByUrl.get(h.url) || prefetchedPassagesByUrl.get(canon) || null;
        const rawPassage = String(pref?.passageText || "").trim();
        if (rawPassage) {
          const blocks = chunkWebMarkdownBlocks(rawPassage, {
            title: pref?.title || h.title,
            url: h.url,
            maxBlocks: 12,
            targetChunkChars: 560,
          });
          for (const blk of blocks.slice(0, 4)) {
            if (textTargets.length >= 18) break;
            chunkMappings.push({ url: h.url, canon, chunkId: blk.chunkId, idx: textTargets.length });
            textTargets.push(blk.text);
          }
        } else if (textTargets.length < 18) {
          const snipText = `${h.title || ""}\n${h.snippet || ""}`.trim();
          if (snipText) {
            snippetMappings.push({ url: h.url, canon, idx: textTargets.length });
            textTargets.push(snipText);
          }
        }
      }

      if (textTargets.length > qClauses.length) {
        const vecs = await batchEmbedTexts(textTargets, { maxPerBatch: 6, timeoutMs: 1500, signal });
        const qVecs = vecs.slice(0, qClauses.length);
        if (qVecs.every(v => Array.isArray(v) && v.length > 0)) {
          queryVecs = qVecs;
          for (const cm of chunkMappings) {
            const vec = vecs[cm.idx];
            if (!Array.isArray(vec) || !vec.length) continue;
            let m = chunkVecsByUrl.get(cm.url);
            if (!m) {
              m = new Map();
              chunkVecsByUrl.set(cm.url, m);
              chunkVecsByUrl.set(cm.canon, m);
            }
            m.set(cm.chunkId, vec);
          }
          for (const sm of snippetMappings) {
            const vec = vecs[sm.idx];
            if (!Array.isArray(vec) || !vec.length) continue;
            docVecsByUrl.set(sm.url, [vec]);
            docVecsByUrl.set(sm.canon, [vec]);
          }
        }
      }
    }

    const reranked = rerankAndPruneWebHits({
      query,
      hits: merged.hits,
      prefetchedPassagesByUrl,
      temporalPolicy,
      queryVecs,
      clauseWeights,
      docVecsByUrl,
      chunkVecsByUrl,
      maxHits: mode === "deep" ? 12 : mode === "fast" ? 6 : 8,
      nowMs: nowFn(),
    });

    // Step 6: Ambiguity-Gated Noise Filtering & Evidence-Saturation Stopping
    let saturation = assessWebSearchSaturation(reranked.candidates, { query });
    let finalHits = reranked.hits;
    let currentCandidates = reranked.candidates;
    let currentEvidencePruning = reranked.evidencePruning;
    let totalBlockedUrlsCount = safeMerged.blockedUrls.length;
    const allSubQueries = [...subQueries];
    let allSubResults = [...subResults];
    const droppedCanonUrls = new Set();
    const llmVerifiedByCanon = new Map();
    let ambiguityFilterSummary = {
      executed: false,
      dualOrder: false,
      thinkingLevel: saturation.filterDecision.thinkingLevel,
      poolSize: Math.min(6, reranked.candidates.length),
      keptCount: Math.min(6, reranked.candidates.length),
      droppedCount: 0,
      reason: saturation.filterDecision.reason || "skipped",
    };

    if (
      enableAmbiguityFilter &&
      mode !== "fast" &&
      saturation.filterDecision.required &&
      reranked.candidates.length >= 2 &&
      resolveKeys().length > 0 &&
      !signal?.aborted
    ) {
      try {
        const pool = buildWebFilterCandidatePool(reranked.candidates, 6);
        const dualPayloads = buildDualOrderFilterPayloads(query, pool, { intent: "web_search" });
        const thinkingLevel = saturation.filterDecision.thinkingLevel || "LOW";
        const [fwdVerdict, revVerdict] = saturation.filterDecision.dualOrder
          ? await Promise.all([
              runGeminiFilterPass({
                prompt: dualPayloads.forward.prompt,
                responseSchema: dualPayloads.forward.responseSchema,
                thinkingLevel,
                signal,
              }),
              runGeminiFilterPass({
                prompt: dualPayloads.reverse.prompt,
                responseSchema: dualPayloads.reverse.responseSchema,
                thinkingLevel,
                signal,
              }),
            ])
          : [
              await runGeminiFilterPass({
                prompt: dualPayloads.forward.prompt,
                responseSchema: dualPayloads.forward.responseSchema,
                thinkingLevel,
                signal,
              }),
              null,
            ];
        if (fwdVerdict || revVerdict) {
          const applied = applyWebAmbiguityFilterResults({
            rerankedCandidates: reranked.candidates,
            rerankedHits: finalHits,
            parsedVerdict: saturation.filterDecision.dualOrder
              ? { forward: fwdVerdict, reverse: revVerdict }
              : fwdVerdict || revVerdict,
            query,
            maxPool: 6,
          });
          finalHits = applied.hits;
          currentCandidates = applied.candidates;
          for (const du of applied.droppedUrls || []) {
            const canonD = canonicalizeWebSearchUrl(du) || du;
            if (canonD) droppedCanonUrls.add(canonD);
          }
          for (const h of applied.hits || []) {
            const canonH = canonicalizeWebSearchUrl(h.url) || h.url;
            if (canonH && (h.llmVerified || h.debiasedConsensus)) {
              llmVerifiedByCanon.set(canonH, {
                llmVerified: Boolean(h.llmVerified),
                debiasedConsensus: Boolean(h.debiasedConsensus),
              });
            }
          }
          saturation = assessWebSearchSaturation(applied.candidates, {
            query,
            filterApplied: true,
            droppedCount: applied.droppedCount,
          });
          ambiguityFilterSummary = {
            executed: true,
            dualOrder: Boolean(fwdVerdict && revVerdict),
            thinkingLevel,
            poolSize: pool.length,
            keptCount: applied.keptCount,
            droppedCount: applied.droppedCount,
            reason: applied.reason,
          };
        }
      } catch {}
    }

    // Step 2: One-Round Self-Evaluative Residual Search (Seek + WebFilter)
    let residualSearch;
    if (
      enableResidualSearch &&
      mode !== "fast" &&
      saturation.saturationStatus !== "sufficient" &&
      !signal?.aborted
    ) {
      const beforeSaturation = saturation.saturationStatus;
      const triggerReason = saturation.reason;
      const residualPlan = planResidualWebSearchQueries({
        query,
        mode,
        domains,
        hits: finalHits,
        candidates: currentCandidates,
        prefetchedPassagesByUrl,
        saturation,
        executedSubQueries: allSubQueries,
        externalAnchorTerms: promptPrfContext?.anchorTerms || [],
      });

      if (residualPlan.shouldSearch && residualPlan.subQueries.length > 0) {
        const r2Queries = residualPlan.subQueries.slice(0, 2);
        const settledR2 = await Promise.allSettled(
          r2Queries.map(subQ =>
            runSingleSubQuery({
              subQuery: subQ,
              recencyDays: effectiveRecencyDays,
              mode,
              domains,
              signal,
            })
          )
        );
        const r2SubResults = settledR2.map((item, idx) =>
          item.status === "fulfilled"
            ? item.value
            : {
                subQuery: r2Queries[idx],
                ok: false,
                backend: "none",
                answerSummary: "",
                hits: [],
                error: String(item.reason?.message || item.reason || "Residual sub-query failed"),
              }
        );
        for (const rq of r2Queries) {
          if (!allSubQueries.includes(rq)) allSubQueries.push(rq);
        }

        const prevCanonSet = new Set(
          merged.hits.map(h => canonicalizeWebSearchUrl(h.url) || h.url).filter(Boolean)
        );

        allSubResults = [...allSubResults, ...r2SubResults];
        const combinedRaw = mergeParallelSearchResults(allSubResults, {
          domains,
          limit: mode === "deep" ? 16 : 12,
        });
        const safeCombined = filterSafePublicWebHits(combinedRaw.hits, { allowLoopbackForTest });
        totalBlockedUrlsCount = Math.max(totalBlockedUrlsCount, safeCombined.blockedUrls.length);

        const combinedFilteredHits = safeCombined.hits
          .filter(h => {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            return !droppedCanonUrls.has(canon);
          })
          .map(h => {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            const v = llmVerifiedByCanon.get(canon);
            return v ? { ...h, ...v } : h;
          });

        const excludedSet = new Set(
          (residualPlan.excludedDomains || [])
            .map(d => String(d || "").toLowerCase().replace(/^www\./, ""))
            .filter(Boolean)
        );
        let postWebFilterHits = combinedFilteredHits;
        if (excludedSet.size > 0) {
          const withoutExcluded = combinedFilteredHits.filter(h => {
            const dom = String(h?.domain || extractDomainFromUrl(h?.url || "") || "").toLowerCase().replace(/^www\./, "");
            return !dom || !excludedSet.has(dom);
          });
          if (withoutExcluded.length > 0) {
            postWebFilterHits = withoutExcluded;
          }
        }

        const newlyDiscoveredHits = postWebFilterHits.filter(h => {
          const canon = canonicalizeWebSearchUrl(h.url) || h.url;
          return Boolean(canon && !prevCanonSet.has(canon));
        });

        if (
          enableSpeculativePrefetch &&
          plan.prefetchTargetCount > 0 &&
          newlyDiscoveredHits.length > 0 &&
          !signal?.aborted
        ) {
          const r2PrefTargets = [];
          for (const h of newlyDiscoveredHits) {
            const check = validatePublicWebUrl(h.url, { allowLoopbackForTest });
            if (!check.ok) continue;
            r2PrefTargets.push(h);
            if (r2PrefTargets.length >= 2) break;
          }
          if (r2PrefTargets.length > 0) {
            const r2Ctrl = new AbortController();
            const timer = setTimeout(() => r2Ctrl.abort(new Error("Residual prefetch budget timeout")), 3500);
            const onParentAbort = () => r2Ctrl.abort(signal?.reason || new Error("Aborted"));
            if (signal) signal.addEventListener("abort", onParentAbort, { once: true });

            try {
              const settledPref2 = await Promise.allSettled(
                r2PrefTargets.map(t =>
                  executeReadPassage(
                    { url: t.url, focusQuery: query, maxChars: 12_000 },
                    { signal: r2Ctrl.signal, skipLateInteraction: true, internalFullCapture: true }
                  )
                )
              );
              settledPref2.forEach((pRes, idx) => {
                if (pRes.status !== "fulfilled" || pRes.value?.isError) return;
                const sc = pRes.value?.structuredContent;
                const rawFull = String(pRes.value?._fullMarkdown || sc?.passageText || "").trim();
                if (!rawFull) return;
                const targetHit = r2PrefTargets[idx];
                const canonTarget = canonicalizeWebSearchUrl(targetHit.url) || targetHit.url;
                const entry = {
                  title: sc?.title || targetHit.title,
                  passageText: rawFull,
                  publishedAt: targetHit.publishedAt || "",
                };
                prefetchedPassagesByUrl.set(targetHit.url, entry);
                prefetchedPassagesByUrl.set(canonTarget, entry);
                const pPrf = pRes.value?._prfFeatures || sc?.prfFeatures || null;
                if (pPrf) {
                  prfByUrl.set(targetHit.url, pPrf);
                  prfByUrl.set(canonTarget, pPrf);
                }
                if (!prefetchedUrls.includes(targetHit.url)) prefetchedUrls.push(targetHit.url);
              });
            } finally {
              clearTimeout(timer);
              if (signal) signal.removeEventListener("abort", onParentAbort);
            }
          }
        }

        if (typeof embedTextsImpl === "function" && newlyDiscoveredHits.length > 0 && !signal?.aborted) {
          const decomp2 = decomposeQueryClausesDetailed(query, { maxClauses: 3 });
          const qClauses2 = decomp2.clauses?.length ? decomp2.clauses : [query];
          if (!clauseWeights) clauseWeights = decomp2.weights;
          const needQVecs = queryVecs.length === 0;
          const textTargets2 = needQVecs ? [...qClauses2] : [];
          const chunkMappings2 = [];
          const snippetMappings2 = [];

          for (const h of newlyDiscoveredHits.slice(0, 6)) {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            const pref = prefetchedPassagesByUrl.get(h.url) || prefetchedPassagesByUrl.get(canon) || null;
            const rawPassage = String(pref?.passageText || "").trim();
            if (rawPassage && !chunkVecsByUrl.has(canon)) {
              const blocks = chunkWebMarkdownBlocks(rawPassage, {
                title: pref?.title || h.title,
                url: h.url,
                maxBlocks: 12,
                targetChunkChars: 560,
              });
              for (const blk of blocks.slice(0, 4)) {
                if (textTargets2.length >= 16) break;
                chunkMappings2.push({ url: h.url, canon, chunkId: blk.chunkId, idx: textTargets2.length });
                textTargets2.push(blk.text);
              }
            } else if (!docVecsByUrl.has(canon) && textTargets2.length < 16) {
              const snipText = `${h.title || ""}\n${h.snippet || ""}`.trim();
              if (snipText) {
                snippetMappings2.push({ url: h.url, canon, idx: textTargets2.length });
                textTargets2.push(snipText);
              }
            }
          }

          if (textTargets2.length > (needQVecs ? qClauses2.length : 0)) {
            const vecs2 = await batchEmbedTexts(textTargets2, { maxPerBatch: 6, timeoutMs: 1500, signal });
            if (needQVecs) {
              const qv = vecs2.slice(0, qClauses2.length);
              if (qv.every(v => Array.isArray(v) && v.length > 0)) {
                queryVecs = qv;
              }
            }
            if (queryVecs.length > 0) {
              for (const cm of chunkMappings2) {
                const vec = vecs2[cm.idx];
                if (!Array.isArray(vec) || !vec.length) continue;
                let m = chunkVecsByUrl.get(cm.url);
                if (!m) {
                  m = new Map();
                  chunkVecsByUrl.set(cm.url, m);
                  chunkVecsByUrl.set(cm.canon, m);
                }
                m.set(cm.chunkId, vec);
              }
              for (const sm of snippetMappings2) {
                const vec = vecs2[sm.idx];
                if (!Array.isArray(vec) || !vec.length) continue;
                docVecsByUrl.set(sm.url, [vec]);
                docVecsByUrl.set(sm.canon, [vec]);
              }
            }
          }
        }

        if (postWebFilterHits.length > 0) {
          const reranked2 = rerankAndPruneWebHits({
            query,
            hits: postWebFilterHits,
            prefetchedPassagesByUrl,
            temporalPolicy,
            queryVecs,
            clauseWeights,
            docVecsByUrl,
            chunkVecsByUrl,
            maxHits: mode === "deep" ? 12 : 8,
            nowMs: nowFn(),
          });
          finalHits = reranked2.hits;
          currentCandidates = reranked2.candidates;
          currentEvidencePruning = reranked2.evidencePruning;
          saturation = assessWebSearchSaturation(currentCandidates, {
            query,
            filterApplied: ambiguityFilterSummary.executed,
            droppedCount: ambiguityFilterSummary.droppedCount,
          });
          if (combinedRaw.answerSummary && !merged.answerSummary.includes(combinedRaw.answerSummary)) {
            merged.answerSummary = combinedRaw.answerSummary;
          }
          if (merged.backend === "none" && combinedRaw.backend !== "none") {
            merged.backend = combinedRaw.backend;
          }
          for (const w of combinedRaw.warnings || []) {
            if (w && !merged.warnings.includes(w)) merged.warnings.push(w);
          }
        }

        residualSearch = {
          executed: true,
          rounds: 1,
          triggerReason,
          residualQueries: r2Queries,
          missingClauses: residualPlan.missingClauses,
          missingEntities: residualPlan.missingEntities,
          anchorTerms: residualPlan.anchorTerms,
          excludedDomains: residualPlan.excludedDomains,
          siteHints: residualPlan.siteHints,
          newHitsAdded: newlyDiscoveredHits.length,
          beforeSaturation,
          afterSaturation: saturation.saturationStatus,
        };
      }
    }

    // Step 7: Cross-Source Contradiction Detection
    const conflicts = detectWebSourceContradictions(finalHits, prefetchedPassagesByUrl, query);

    const out = formatRealtimeSearchMcpResult({
      query,
      mode,
      scope: effectiveScope,
      scopeReason: scopeResolution.reason,
      recencyDays: effectiveRecencyDays,
      domains,
      backend: merged.backend,
      answerSummary: merged.answerSummary,
      hits: finalHits,
      localHits,
      warnings: merged.warnings,
      subQueries: allSubQueries,
      prefetchedUrls,
      conflicts,
      saturationStatus: saturation.saturationStatus,
      saturationReason: saturation.reason,
      ambiguityFilter: ambiguityFilterSummary,
      residualSearch,
      promptPrfContext,
      kbPrfContext,
      prfByUrl,
      temporalPolicy,
      evidencePruning: currentEvidencePruning,
      allowLoopbackForTest,
      blockedUrlsCount: totalBlockedUrlsCount,
    });

    if (enableCache) {
      searchCache.set(searchCacheKey, out, temporalPolicy.ttlMs);
    }
    return out;
  }

  async function executeVerifyClaims(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizeVerifyArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { claims, referenceUrls, rejectedUrls } = parsed.args;
    const referenceReadErrors = [...rejectedUrls];
    const refPassages = [];
    const refHits = [];
    const seenUrls = new Set();
    const passageMap = new Map();

    if (referenceUrls.length > 0) {
      const refResults = await Promise.allSettled(
        referenceUrls.map(refUrl =>
          executeReadPassage(
            { url: refUrl, focusQuery: claims.join(" "), maxChars: 3600 },
            { signal, internalFullCapture: true }
          )
        )
      );
      refResults.forEach((item, idx) => {
        const refUrl = referenceUrls[idx];
        if (item.status === "rejected") {
          referenceReadErrors.push({ url: refUrl, reason: String(item.reason?.message || item.reason).slice(0, 160) });
          return;
        }
        const res = item.value;
        if (res?.isError) {
          referenceReadErrors.push({ url: refUrl, reason: res.content?.[0]?.text || "Read failed" });
          return;
        }
        const sc = res.structuredContent || {};
        const finalUrl = sc.finalUrl || refUrl;
        const canon = canonicalizeWebSearchUrl(finalUrl) || finalUrl;
        const fullText = String(res?._fullMarkdown || sc.passageText || "");
        seenUrls.add(canon);
        refPassages.push({ ...sc, finalUrl, passageText: fullText });
        passageMap.set(finalUrl, { title: sc.title, passageText: fullText, publishedAt: sc.publishedDate || "" });
        passageMap.set(canon, { title: sc.title, passageText: fullText, publishedAt: sc.publishedDate || "" });
        refHits.push({
          title: sc.title || extractDomainFromUrl(refUrl),
          url: finalUrl,
          canonicalUrl: canon,
          domain: extractDomainFromUrl(finalUrl),
          snippet: String(sc.passageText || "").slice(0, 260),
          quoteSpan: String(sc.quoteSpan || sc.passageText || "").slice(0, 260),
          ...(typeof sc.quoteOffset === "number" ? { quoteOffset: sc.quoteOffset } : {}),
          ...(typeof sc.quoteLength === "number" ? { quoteLength: sc.quoteLength } : {}),
          ...(sc.quoteFingerprint ? { quoteFingerprint: sc.quoteFingerprint } : {}),
          ...(sc.contentFingerprint || sc.fingerprint
            ? { contentFingerprint: String(sc.contentFingerprint || sc.fingerprint) }
            : {}),
          ...(sc.publishedDate ? { publishedAt: sc.publishedDate, publishedDate: sc.publishedDate } : {}),
          prefetched: true,
          provider: "direct_fetch",
        });
      });
    }

    // Check cached full-text chunks from earlier web_search_realtime prefetches / web_read_passage calls
    const cachedMatched = enableCache
      ? selectRelevantCachedPassagesForClaims(claims, passageCache.listValues(), { maxPassages: 4 }).filter(
          e => !seenUrls.has(e.canonicalUrl)
        )
      : [];
    for (const cEntry of cachedMatched) {
      seenUrls.add(cEntry.canonicalUrl);
      const u = cEntry.resolvedUrl;
      if (!filterSafePublicWebHits([{ url: u }], { allowLoopbackForTest }).hits.length) continue;
      const body = sanitizeWebEvidenceField(String(cEntry.fullMarkdown || ""), {
        maxChars: 12_000,
        fieldName: "cached_passage_body",
        preserveNewlines: true,
      }).cleanText;
      const pubDate = String(cEntry.publishedDate || cEntry.publishedAt || "").trim();
      const locatedSpan = locateVerbatimQuoteSpan({
        sourceText: body,
        query: claims.join(" "),
        maxChars: 240,
      });
      refPassages.push({ finalUrl: u, title: cEntry.title, passageText: body, publishedDate: pubDate });
      passageMap.set(u, { title: cEntry.title, passageText: body, publishedAt: pubDate });
      passageMap.set(cEntry.canonicalUrl, { title: cEntry.title, passageText: body, publishedAt: pubDate });
      refHits.push({
        title: cEntry.title || extractDomainFromUrl(u),
        url: u,
        canonicalUrl: cEntry.canonicalUrl,
        domain: extractDomainFromUrl(u),
        snippet: body.slice(0, 260),
        ...(locatedSpan.quoteSpan ? { quoteSpan: locatedSpan.quoteSpan } : {}),
        quoteOffset: locatedSpan.quoteOffset,
        quoteLength: locatedSpan.quoteLength,
        quoteFingerprint: locatedSpan.quoteFingerprint,
        contentFingerprint: locatedSpan.contentFingerprint,
        ...(pubDate ? { publishedAt: pubDate, publishedDate: pubDate } : {}),
        prefetched: true,
        provider: "direct_fetch",
      });
    }
    const usedCachedChunksCount = cachedMatched.length;

    // SemanticCite fast cached-chunk audit path before escalating to slow web grounding
    const baselineHits = assignWebCiteKeys(refHits);
    if (baselineHits.length > 0 && !rawArgs?.forceLiveSearch) {
      const cachedConflicts = detectWebSourceContradictions(baselineHits, passageMap, claims.join(" "));
      let llmAuditVerdicts = null;
      if (resolveKeys().length > 0 && !signal?.aborted) {
        const evidenceEntries = baselineHits.map(h => {
          const canon = canonicalizeWebSearchUrl(h.url) || h.url;
          const p = passageMap.get(h.url) || passageMap.get(canon);
          return {
            citeKey: h.citeKey,
            url: h.url,
            title: h.title,
            publishedDate: h.publishedDate || h.publishedAt || "",
            passageText: String(p?.passageText || h.quoteSpan || h.snippet || ""),
          };
        });
        const auditPrompt = buildWebClaimVerificationPrompt({
          claims,
          evidenceEntries,
          todayIso: new Date(nowFn()).toISOString().slice(0, 10),
        });
        const filterOut = await runGeminiFilterPass({
          prompt: auditPrompt,
          responseSchema: WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA,
          thinkingLevel: "HIGH",
          signal,
        });
        if (Array.isArray(filterOut?.verdicts) && filterOut.verdicts.length) {
          llmAuditVerdicts = filterOut.verdicts;
        }
      }
      const cachedAudit = auditClaimsAgainstEvidence({
        claims,
        hits: baselineHits,
        passageMap,
        conflicts: cachedConflicts,
        llmVerdicts: llmAuditVerdicts || [],
      });
      const allResolved = cachedAudit.verdicts.every(v => v.verdict !== "unverified");
      if (allResolved || referenceUrls.length > 0) {
        return formatVerifyClaimsMcpResult({
          verdicts: cachedAudit.verdicts,
          hits: baselineHits,
          backend: referenceUrls.length > 0 ? "direct_fetch" : "cached_chunks",
          referenceReadErrors,
          conflicts: cachedConflicts,
          summaryStats: cachedAudit.summaryStats,
          usedCachedChunksCount,
          allowLoopbackForTest,
        });
      }
    }

    const verifyPrompt = [
      `Today's date: ${new Date(nowFn()).toISOString().slice(0, 10)}.`,
      "Fact-check each atomic claim below using Google Search and any provided reference excerpts.",
      "Classify each claim using SemanticCite 4-tier verdicts: supported, partially_supported, contradicted, unverified.",
      "Return ONLY valid JSON matching: {\"verdicts\":[{\"claim\":\"...\",\"verdict\":\"supported|partially_supported|contradicted|unverified\",\"confidence\":0.0,\"rationale\":\"...\",\"evidenceQuote\":\"...\",\"sourceIndices\":[1]}]}",
      refPassages.length
        ? `\nReference Excerpts:\n${refPassages.map((p, idx) => `[Ref ${idx + 1}] ${p.finalUrl}\n${String(p.passageText || "").slice(0, 2000)}`).join("\n\n")}`
        : "",
      `\nClaims:\n${claims.map((c, idx) => `${idx + 1}. ${c}`).join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n");

    const geminiRes = await runGeminiGroundedSearch({ prompt: verifyPrompt, signal });
    const safeGeminiHits = geminiRes.ok
      ? filterSafePublicWebHits(geminiRes.hits, { allowLoopbackForTest }).hits
      : [];
    let combinedHits = assignWebCiteKeys([...refHits, ...safeGeminiHits]);
    let backend = geminiRes.ok ? "gemini_grounding" : refHits.length ? "direct_fetch" : "none";

    if (geminiRes.ok) {
      const jsonOut = parseJsonObjectFromText(geminiRes.answerSummary);
      const rawVerdicts = Array.isArray(jsonOut?.verdicts) ? jsonOut.verdicts : [];
      if (!rawVerdicts.length && geminiRes.answerSummary && combinedHits.length > 0) {
        const firstUrl = combinedHits[0].url;
        if (!passageMap.has(firstUrl)) {
          passageMap.set(firstUrl, { title: combinedHits[0].title, passageText: geminiRes.answerSummary });
        }
      }
      const conflicts = detectWebSourceContradictions(combinedHits, passageMap, claims.join(" "));
      const audited = auditClaimsAgainstEvidence({
        claims,
        hits: combinedHits,
        passageMap,
        conflicts,
        llmVerdicts: rawVerdicts,
      });
      return formatVerifyClaimsMcpResult({
        verdicts: audited.verdicts,
        hits: combinedHits,
        backend,
        referenceReadErrors,
        conflicts,
        summaryStats: audited.summaryStats,
        usedCachedChunksCount,
        allowLoopbackForTest,
      });
    }

    const serpRes = await runSerpFallback({ query: claims.join(" OR "), limit: 6, signal });
    if (serpRes.ok) {
      const safeSerpHits = filterSafePublicWebHits(serpRes.hits, { allowLoopbackForTest }).hits;
      combinedHits = assignWebCiteKeys([...refHits, ...safeSerpHits]);
      backend = serpRes.backend;
    }

    if (!combinedHits.length && !refPassages.length) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Unable to verify claims: ${geminiRes.error || serpRes.error || "No live evidence source available."}`,
          },
        ],
      };
    }

    const postSerpConflicts = detectWebSourceContradictions(combinedHits, passageMap, claims.join(" "));
    const audited = auditClaimsAgainstEvidence({
      claims,
      hits: combinedHits,
      passageMap,
      conflicts: postSerpConflicts,
    });
    return formatVerifyClaimsMcpResult({
      verdicts: audited.verdicts,
      hits: combinedHits,
      backend,
      referenceReadErrors,
      conflicts: postSerpConflicts,
      summaryStats: audited.summaryStats,
      usedCachedChunksCount,
      allowLoopbackForTest,
    });
  }

  async function executeWatchDelta(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizeWatchDeltaArgs(rawArgs, { allowLoopbackForTest, nowMs: nowFn() });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { target, isUrl, sinceIso, recencyDays } = parsed.args;
    const warnings = [];

    if (isUrl) {
      const passageRes = await executeReadPassage(
        { url: target, focusQuery: "changelog release update latest 2026", maxChars: 4800 },
        { signal, bypassCache: true }
      );
      if (passageRes.isError) return passageRes;
      const sc = passageRes.structuredContent || {};
      const domain = extractDomainFromUrl(sc.finalUrl || target);
      const urlHit = {
        title: sc.title || domain || target,
        url: sc.finalUrl || target,
        domain,
        snippet: String(sc.passageText || "").slice(0, 260),
        ...(sc.quoteSpan ? { quoteSpan: sc.quoteSpan } : {}),
        ...(typeof sc.quoteOffset === "number" ? { quoteOffset: sc.quoteOffset } : {}),
        ...(typeof sc.quoteLength === "number" ? { quoteLength: sc.quoteLength } : {}),
        ...(sc.quoteFingerprint ? { quoteFingerprint: sc.quoteFingerprint } : {}),
        ...(sc.contentFingerprint || sc.fingerprint
          ? { contentFingerprint: String(sc.contentFingerprint || sc.fingerprint) }
          : {}),
        provider: "direct_fetch",
      };
      let extraHits = [];
      let backend = "direct_fetch";
      let summary = String(sc.passageText || "").slice(0, 3200);

      const searchPrompt = buildGroundedSearchPrompt({
        query: `latest updates releases changes on ${target}${sinceIso ? ` since ${sinceIso}` : ""}`,
        recencyDays,
        mode: "fast",
        domains: domain ? [domain] : [],
        todayIso: new Date(nowFn()).toISOString().slice(0, 10),
      });
      const geminiRes = await runGeminiGroundedSearch({ prompt: searchPrompt, domains: domain ? [domain] : [], signal });
      if (geminiRes.ok && (geminiRes.answerSummary || geminiRes.hits.length)) {
        backend = "gemini_grounding";
        extraHits = geminiRes.hits;
        if (geminiRes.answerSummary) {
          summary = `${geminiRes.answerSummary.slice(0, 1800)}\n\n### Current Page Snapshot\n${summary.slice(0, 1800)}`;
        }
      } else if (geminiRes.error) {
        warnings.push(`Search delta enrichment skipped: ${geminiRes.error}`);
      }

      return formatWatchDeltaMcpResult({
        target,
        sinceIso,
        recencyDays,
        isUrl: true,
        backend,
        summary,
        fingerprint: sc.fingerprint || computeContentFingerprint(sc.passageText || ""),
        hits: [urlHit, ...extraHits],
        warnings,
        allowLoopbackForTest,
      });
    }

    const searchRes = await executeRealtimeSearch(
      { query: target, recencyDays, mode: "balanced", bypassCache: true },
      { signal }
    );
    if (searchRes.isError) return searchRes;
    const sc = searchRes.structuredContent || {};
    return formatWatchDeltaMcpResult({
      target,
      sinceIso,
      recencyDays,
      isUrl: false,
      backend: sc.backend || "gemini_grounding",
      summary: sc.answerSummary || sc.hits?.map(h => `- ${h.title}: ${h.snippet}`).join("\n") || "Fresh sources retrieved.",
      fingerprint: computeContentFingerprint(sc.hits?.map(h => h.url).join("|") || sc.answerSummary || ""),
      hits: sc.hits || [],
      warnings: sc.warnings || [],
      allowLoopbackForTest,
    });
  }

  async function executeTool(toolName, rawArgs = {}, execOpts = {}) {
    const signal = execOpts?.signal || null;
    const bypassCache = Boolean(execOpts?.bypassCache || rawArgs?.bypassCache);
    if (toolName === "web_search_realtime") {
      return await executeRealtimeSearch(rawArgs, { signal, bypassCache });
    }
    if (toolName === "web_read_passage") {
      return await executeReadPassage(rawArgs, { signal, bypassCache });
    }
    if (toolName === "web_verify_claims") {
      return await executeVerifyClaims(rawArgs, { signal });
    }
    if (toolName === "web_watch_delta") {
      return await executeWatchDelta(rawArgs, { signal });
    }
    return { isError: true, content: [{ type: "text", text: `Unknown Real-Time Web Search tool: ${toolName}` }] };
  }

  function readResource(uri) {
    if (uri !== WEB_SEARCH_STATUS_RESOURCE_URI) {
      return { contents: [] };
    }
    const geminiConfigured = resolveKeys().length > 0;
    const tavilyConfigured = Boolean(String(env?.TAVILY_API_KEY || "").trim());
    const braveConfigured = Boolean(String(env?.BRAVE_SEARCH_API_KEY || "").trim());
    const searxngConfigured = Boolean(String(env?.SEARXNG_URL || "").trim());
    const shadowStats = shadowRouteGraph?.getStats?.(workspaceId) || { total: 0 };
    const browserReady = detectBrowserCapabilityImpl().browserRunner === "playwright";
    const statusObj = {
      connectorId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
      connectorName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
      streamableHttpEndpoint: BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
      searchModel: SEARCH_MODEL,
      backends: {
        geminiGrounding: geminiConfigured,
        tavilyFallback: tavilyConfigured,
        braveFallback: braveConfigured,
        searxngFallback: searxngConfigured,
        publicZeroKeyFallback: Boolean(enablePublicFallback),
      },
      pipelineCapabilities: {
        kbAwarePrfExpansion: Boolean(enableKbHybrid),
        hybridLocalWebRrfFusion: Boolean(enableKbHybrid),
        parallelClauseFanOut: true,
        residualSearchRound2: Boolean(enableResidualSearch),
        speculativeDomainPrefetch: enableSpeculativePrefetch,
        shadowApiFirst: true,
        chromiumSpaFallback: enableBrowserFallback && browserReady,
        temporalFreshnessRouting: true,
        asteriaStaticityCache: enableCache,
        promptPrfFeatureCache: enableCache,
        liragEvidenceChains: true,
        hybridBm25fRrfRerank: true,
        ephemeralHybridChunkRerank: true,
        exitProvenceSentencePruning: true,
        ragBoostPrefixOrder: true,
        authGrAuthorityScoring: true,
        lateInteractionChamfer: typeof embedTextsImpl === "function",
        ambiguityDualOrderFilter: enableAmbiguityFilter,
        crossSourceContradictionRadar: true,
        preAttributedEvidenceSpans: true,
        verbatimSpanEntailment: true,
        semanticCiteClaimAudit: true,
        mcpshieldPromptInjectionGuard: true,
        fidesTypedPayloadIsolation: true,
      },
      cacheStats: {
        search: searchCache.getStats(),
        passages: passageCache.getStats(),
      },
      discoveryCache: {
        toolsListTtlMs: WEB_SEARCH_TOOLS_LIST_TTL_MS,
        resourcesListTtlMs: WEB_SEARCH_RESOURCES_LIST_TTL_MS,
      },
      toolDescriptionAudit2602: REALTIME_WEB_SEARCH_TOOLS.every(
        t => auditToolSchemaQuality2602(t, REALTIME_WEB_SEARCH_TOOLS).passed
      ),
      ssrfProtection: "strict_public_ipv4_ipv6_dns_rebinding_guard",
      untrustedExternalQuarantine: true,
      shadowApiRoutesCached: Number(shadowStats.total ?? shadowStats.totalRoutes ?? 0),
      tools: REALTIME_WEB_SEARCH_TOOLS.map(t => t.name),
      checkedAt: new Date(nowFn()).toISOString(),
    };
    return {
      contents: [
        {
          uri: WEB_SEARCH_STATUS_RESOURCE_URI,
          mimeType: "application/json",
          text: JSON.stringify(statusObj, null, 2),
        },
      ],
    };
  }

  return {
    executeTool,
    readResource,
    listTools: () => buildRealtimeWebSearchToolsListResult({ tools: REALTIME_WEB_SEARCH_TOOLS }),
    listResources: () => buildRealtimeWebSearchResourcesListResult({ resources: REALTIME_WEB_SEARCH_RESOURCES }),
    tools: REALTIME_WEB_SEARCH_TOOLS,
    resources: REALTIME_WEB_SEARCH_RESOURCES,
  };
}
