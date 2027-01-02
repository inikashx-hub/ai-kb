// Realtime web search provider adapters (Gemini grounding, dual-order filter, SERP & public fallbacks).

import {
  isKeyAuthOrDisabledError,
  isVertexExpressKey,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from "../server-keys.mjs";
import { validatePublicWebUrl } from "../web/lib/web-runner-core.mjs";
import { FINAL_FILTER_MODEL } from "../web/lib/search-core.mjs";
import {
  BANKING_AUTHORITY_FEEDS,
  buildGroundedSearchPrompt,
  extractDomainFromUrl,
  extractGeminiInteractionSearchResult,
  formatExaDateBounds,
  isHitRelevantToPyqQuery,
  isPyqDailyCaNoisyHit,
  matchHitsToProvidedHeadlines,
  mergeParallelSearchResults,
  normalizeSerpSearchHits,
  planPublicFallbackBackends,
  stripSearchOperatorsForPublicApis,
} from "../web/lib/web-search-mcp-core.mjs";
import { SEARCH_MODEL, parseJsonObjectFromText } from "./web-search-helpers.mjs";

export function createWebSearchProviders({
  getCooldownTracker,
  env,
  fetchImpl,
  allowLoopbackForTest,
  enablePublicFallback,
  nowFn,
  effectiveResolvePublicHost,
  resolveKeys,
  resolveOrderedEntries,
  resolveAiClient,
  groundingState,
}) {
  async function runGeminiGroundedSearch({ prompt, domains = [], signal = null, bypassCooldown = false }) {
    const keys = resolveKeys();
    if (!keys.length) {
      return { ok: false, error: "Gemini API key not configured on server." };
    }
    const hasSerpFallback = Boolean(
      String(env?.TAVILY_API_KEY || "").trim() ||
      String(env?.EXA_API_KEY || "").trim() ||
      String(env?.BRAVE_SEARCH_API_KEY || "").trim()
    );
    const hasFallback = Boolean(hasSerpFallback || enablePublicFallback);
    if (!bypassCooldown && hasFallback && groundingState.quotaCooldownUntilMs > nowFn()) {
      return {
        ok: false,
        error: hasSerpFallback
          ? "Gemini Google Search grounding temporarily cooled down after quota/429; using SERP fallback."
          : "Gemini Google Search grounding temporarily cooled down after quota/timeout; using public fallback.",
      };
    }
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    let lastError = null;
    let sawQuotaOrTimeout = false;

    for (const entry of entries) {
      if (signal?.aborted) {
        return { ok: false, error: "Web search aborted." };
      }
      if (hasFallback && tracker?.isPairCoolingDown?.(SEARCH_MODEL, entry.idx)) {
        continue;
      }
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai?.interactions?.create) {
            lastError = new Error("Interactions API client unavailable.");
            continue;
          }
          const timeoutMs = hasFallback ? 6_000 : 25_000;
          const callController = new AbortController();
          let timeoutId = null;
          const onCallerAbort = () => callController.abort(signal?.reason || new Error("Web search aborted."));
          if (signal) {
            if (signal.aborted) {
              return { ok: false, error: "Web search aborted." };
            }
            signal.addEventListener("abort", onCallerAbort, { once: true });
          }
          const timeoutPromise = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              callController.abort(new Error(`Gemini grounded search timed out after ${timeoutMs}ms.`));
              reject(new Error(`Gemini grounded search timed out after ${timeoutMs}ms.`));
            }, timeoutMs);
          });
          const abortPromise = new Promise((_, reject) => {
            callController.signal.addEventListener(
              "abort",
              () => reject(new Error(signal?.aborted ? "Web search aborted." : `Gemini grounded search timed out after ${timeoutMs}ms.`)),
              { once: true }
            );
          });
          let interaction;
          try {
            const callPromise = ai.interactions.create({
              model: SEARCH_MODEL,
              input: prompt,
              tools: [{ type: "google_search" }],
              store: false,
            });
            interaction = await Promise.race([callPromise, timeoutPromise, abortPromise]);
          } finally {
            if (timeoutId) clearTimeout(timeoutId);
            if (signal) signal.removeEventListener("abort", onCallerAbort);
          }

          groundingState.quotaCooldownUntilMs = 0;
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
          const errMsg = String(cleanErr?.message || cleanErr || "");
          if (
            /\b(?:429|quota|resource_exhausted|rate[_\s-]?limit|timed?\s*out)\b/i.test(errMsg) ||
            Number(cleanErr?.status) === 429
          ) {
            sawQuotaOrTimeout = true;
          }
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(SEARCH_MODEL, entry.idx);
          }
          if (!useVertex) break;
        }
      }
    }

    if (hasFallback && sawQuotaOrTimeout) {
      groundingState.quotaCooldownUntilMs = nowFn() + 180_000;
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
    timeoutMs = 18_000,
    onError = null,
  }) {
    const keys = resolveKeys();
    if (!keys.length) return null;
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    let lastErrorMessage = "";
    const effectiveTimeoutMs = Math.max(1000, Number(timeoutMs) || 18_000);
    for (const entry of entries.slice(0, 2)) {
      if (signal?.aborted) {
        if (typeof onError === "function") onError("Gemini filter pass aborted.");
        return null;
      }
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        const callController = new AbortController();
        let timeoutId = null;
        const onCallerAbort = () => callController.abort(signal?.reason || new Error("Gemini filter pass aborted."));
        if (signal) signal.addEventListener("abort", onCallerAbort, { once: true });
        timeoutId = setTimeout(() => {
          callController.abort(new Error(`Gemini filter pass timed out after ${effectiveTimeoutMs}ms.`));
        }, effectiveTimeoutMs);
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
                abortSignal: callController.signal,
              },
            });
            const parsed = parseJsonObjectFromText(String(resp?.text || ""));
            if (parsed) return parsed;
            lastErrorMessage = "Gemini filter pass returned malformed or empty JSON.";
          }
          if (ai?.interactions?.create && !callController.signal.aborted) {
            const abortPromise = new Promise((_, reject) => {
              callController.signal.addEventListener(
                "abort",
                () => reject(new Error(signal?.aborted ? "Gemini filter pass aborted." : `Gemini filter pass timed out after ${effectiveTimeoutMs}ms.`)),
                { once: true }
              );
            });
            const jsonSchema = normalizeToInteractionJsonSchema(responseSchema);
            const interaction = await Promise.race([
              ai.interactions.create({
                model: FINAL_FILTER_MODEL,
                input: prompt,
                generation_config: {
                  thinking_level: thinkingLevel === "HIGH" ? "high" : "minimal",
                },
                ...(jsonSchema
                  ? {
                      response_format: {
                        type: "text",
                        mime_type: "application/json",
                        schema: jsonSchema,
                      },
                    }
                  : {}),
                store: false,
              }),
              abortPromise,
            ]);
            const extracted = extractGeminiInteractionSearchResult(interaction);
            const parsed = parseJsonObjectFromText(extracted.answerSummary);
            if (parsed) return parsed;
            lastErrorMessage = "Gemini filter pass returned malformed or empty JSON.";
          }
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          lastErrorMessage = String(cleanErr?.message || cleanErr || "Gemini filter pass failed.").slice(0, 240);
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(FINAL_FILTER_MODEL, entry.idx);
          }
          if (!useVertex) break;
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
          if (signal) signal.removeEventListener("abort", onCallerAbort);
        }
      }
    }
    if (lastErrorMessage && typeof onError === "function") {
      onError(lastErrorMessage);
    }
    return null;
  }

  async function runSerpFallback({
    query,
    recencyDays = 0,
    domains = [],
    excludeDomains = [],
    limit = 8,
    mode = "balanced",
    targetDateIso = "",
    exaDateBufferDays = 0,
    combineSerpProviders = false,
    preferredSerpProvider = "",
    tavilyDepth = "",
    tavilyIncludeAnswer = true,
    useNewsTopic = false,
    callMeter = null,
    tavilyApiKeyOverride = "",
    exaApiKeyOverride = "",
    isDailyCurrentAffairs = false,
    hasProvidedHeadlines = false,
    isPyqGrounded = false,
    isBroadDailyDigest = false,
    signal = null,
  }) {
    const tavilyKey = String(tavilyApiKeyOverride || env?.TAVILY_API_KEY || "").trim();
    const exaKey = String(exaApiKeyOverride || env?.EXA_API_KEY || "").trim();
    const braveKey = String(env?.BRAVE_SEARCH_API_KEY || "").trim();
    const warnings = [];
    const explicitExcludedHosts = Array.isArray(excludeDomains)
      ? excludeDomains.map(d => String(d || "").toLowerCase().replace(/^www\./, "").trim()).filter(Boolean)
      : [];
    for (const m of String(query || "").matchAll(/(?:^|\s)-site:([^\s]+)/gi)) {
      const h = String(m[1] || "").toLowerCase().replace(/^www\./, "").trim();
      if (h && !explicitExcludedHosts.includes(h)) explicitExcludedHosts.push(h);
    }
    const normalizedDomains = Array.isArray(domains)
      ? domains.map(d => String(d || "").toLowerCase().replace(/^www\./, "").trim()).filter(Boolean)
      : [];
    const effectiveExcludedHosts = explicitExcludedHosts.filter(
      ex => !normalizedDomains.some(d => d === ex || d.endsWith(`.${ex}`) || ex.endsWith(`.${d}`))
    );
    const applyNegativeSiteFilter = hitList => {
      if (!effectiveExcludedHosts.length || !Array.isArray(hitList)) return hitList;
      return hitList.filter(h => {
        const dom = String(h?.domain || extractDomainFromUrl(h?.url || "") || "").toLowerCase().replace(/^www\./, "");
        return !dom || !effectiveExcludedHosts.some(ex => dom === ex || dom.endsWith(`.${ex}`));
      });
    };

    const effectiveTavilyDepth = tavilyDepth === "basic" || tavilyDepth === "advanced"
      ? tavilyDepth
      : mode === "deep"
        ? "advanced"
        : "basic";

    const runTavilyProvider = async () => {
      if (!tavilyKey || typeof fetchImpl !== "function") return null;
      try {
        const body = {
          api_key: tavilyKey,
          query,
          search_depth: effectiveTavilyDepth,
          include_answer: Boolean(tavilyIncludeAnswer),
          max_results: Math.max(1, Math.min(20, Number(limit) || 8)),
          ...(useNewsTopic && !normalizedDomains.length && !/\bsite:/i.test(String(query || "")) ? { topic: "news" } : {}),
          ...(recencyDays > 0 ? { days: recencyDays } : {}),
          ...(domains.length ? { include_domains: domains } : {}),
          ...(effectiveExcludedHosts.length ? { exclude_domains: effectiveExcludedHosts } : {}),
        };
        if (callMeter) {
          callMeter.tavilyCalls += 1;
          callMeter.tavilyCredits += effectiveTavilyDepth === "advanced" ? 2 : 1;
          callMeter.tavilyDepthCounts[effectiveTavilyDepth === "advanced" ? "advanced" : "basic"] += 1;
        }
        const resp = await fetchImpl("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
          signal: signal || AbortSignal.timeout(mode === "deep" ? 18_000 : 10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("tavily", json, { domains, limit, query });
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
      return null;
    };

    const runExaProvider = async () => {
      if (!exaKey || typeof fetchImpl !== "function") return null;
      try {
        const cleanExaQuery = stripSearchOperatorsForPublicApis(query) || query;
        const exaRecencyDays = recencyDays > 0 ? recencyDays + Math.max(0, Number(exaDateBufferDays) || 0) : 0;
        const exaBounds = formatExaDateBounds({
          recencyDays: exaRecencyDays,
          targetDateIso,
          nowMs: nowFn(),
        });
        const body = {
          query: String(cleanExaQuery).slice(0, 600),
          type: "auto",
          numResults: Math.max(1, Math.min(20, Number(limit) || 8)),
          contents: {
            highlights: { numSentences: 2, highlightsPerUrl: 2 },
          },
          ...(exaBounds.startPublishedDate ? { startPublishedDate: exaBounds.startPublishedDate } : {}),
          ...(exaBounds.endPublishedDate ? { endPublishedDate: exaBounds.endPublishedDate } : {}),
          ...(normalizedDomains.length ? { includeDomains: normalizedDomains } : {}),
          ...(effectiveExcludedHosts.length ? { excludeDomains: effectiveExcludedHosts } : {}),
        };
        if (callMeter) {
          callMeter.exaCalls += 1;
          callMeter.estimatedExaUsd = Number((callMeter.exaCalls * 0.007).toFixed(4));
        }
        const resp = await fetchImpl("https://api.exa.ai/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "x-api-key": exaKey,
          },
          body: JSON.stringify(body),
          signal: signal || AbortSignal.timeout(mode === "deep" ? 18_000 : 10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("exa", json, { domains, limit, query });
          return {
            ok: true,
            backend: "exa",
            answerSummary: parsed.answerSummary,
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Exa fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Exa fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
      return null;
    };

    if (preferredSerpProvider === "exa" && exaKey) {
      const exRes = await runExaProvider();
      if (exRes && exRes.hits.length > 0) return exRes;
      if (tavilyKey) {
        const tvRes = await runTavilyProvider();
        if (tvRes) return tvRes;
      }
      if (exRes) return exRes;
    } else if (preferredSerpProvider === "tavily" && tavilyKey) {
      const tvRes = await runTavilyProvider();
      if (tvRes && tvRes.hits.length > 0) return tvRes;
      if (exaKey) {
        const exRes = await runExaProvider();
        if (exRes) return exRes;
      }
      if (tvRes) return tvRes;
    } else if (tavilyKey && exaKey && combineSerpProviders && typeof fetchImpl === "function") {
      const [tvSettled, exSettled] = await Promise.allSettled([runTavilyProvider(), runExaProvider()]);
      const tvRes = tvSettled.status === "fulfilled" ? tvSettled.value : null;
      const exRes = exSettled.status === "fulfilled" ? exSettled.value : null;
      if (tvRes && exRes) {
        const dualMerged = mergeParallelSearchResults(
          [
            { subQuery: query, ...tvRes },
            { subQuery: query, ...exRes },
          ],
          { domains, limit: Math.max(10, Math.min(28, Number(limit) || 20)) }
        );
        return {
          ok: true,
          backend: "tavily_exa",
          answerSummary: dualMerged.answerSummary || tvRes.answerSummary || exRes.answerSummary || "",
          hits: applyNegativeSiteFilter(dualMerged.hits),
          warnings,
        };
      }
      if (tvRes) return tvRes;
      if (exRes) return exRes;
    } else if (tavilyKey) {
      const tvRes = await runTavilyProvider();
      if (tvRes) return tvRes;
      if (exaKey) {
        const exRes = await runExaProvider();
        if (exRes) return exRes;
      }
    } else if (exaKey) {
      const exRes = await runExaProvider();
      if (exRes) return exRes;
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

      const rawPlannedBackends = planPublicFallbackBackends({ query, domains, hasSearxng: false });
      const isExplicitAcademic = /\b(?:paper|arxiv|study|benchmark|theorem|survey|algorithm|doi|journal|dataset|preprint|citation)\b/i.test(query);
      const pyqMode = Boolean(isPyqGrounded || isDailyCurrentAffairs || hasProvidedHeadlines);
      const hasBankingFeed = rawPlannedBackends.some(b => b === "rbi_rss" || b === "sebi_rss" || b === "pib_rss" || b === "un_news_rss" || b === "wto_news_rss" || b === "budget_releases");
      let plannedBackends =
        (pyqMode || hasBankingFeed) && !isExplicitAcademic
          ? rawPlannedBackends.filter(b => b !== "arxiv" && b !== "openalex" && (!pyqMode || b !== "wikipedia"))
          : rawPlannedBackends;
      if (pyqMode && !isExplicitAcademic && !plannedBackends.includes("bing_news_rss")) {
        plannedBackends = ["bing_news_rss", ...plannedBackends];
      }
      const perSourceLimit = Math.max(2, Math.min(hasProvidedHeadlines ? 10 : 8, Number(limit) || 6));
      const cleanPublicQuery = stripSearchOperatorsForPublicApis(query) || query;
      const runZeroKeyBackend = async provider => {
        try {
          if (
            provider === "rbi_rss" ||
            provider === "sebi_rss" ||
            provider === "pib_rss" ||
            provider === "un_news_rss" ||
            provider === "wto_news_rss" ||
            provider === "sbi_careers" ||
            provider === "ibps_notices" ||
            provider === "budget_releases"
          ) {
            const wantsNotifications = /\b(?:circular|notification|master\s+direction|guideline|directive|regulation)\b/i.test(cleanPublicQuery);
            const wantsHindiPib =
              /[\u0900-\u097F]/.test(cleanPublicQuery) ||
              /\b(?:aaj\s+(?:ka|ki|ke)|kal\s+(?:ka|ki|ke)|samachar|samsamayiki|samanya\s+jagrukta|taza\s+khabar|taaza\s+khabar|hinglish|hindi)\b/i.test(cleanPublicQuery);
            const feedUrl =
              provider === "rbi_rss"
                ? wantsNotifications
                  ? BANKING_AUTHORITY_FEEDS.rbi_notifications
                  : BANKING_AUTHORITY_FEEDS.rbi_press_releases
                : provider === "sebi_rss"
                  ? BANKING_AUTHORITY_FEEDS.sebi_rss
                  : provider === "pib_rss"
                    ? wantsHindiPib
                      ? BANKING_AUTHORITY_FEEDS.pib_hindi_rss
                      : BANKING_AUTHORITY_FEEDS.pib_rss
                    : provider === "un_news_rss"
                      ? BANKING_AUTHORITY_FEEDS.un_news_rss
                      : provider === "wto_news_rss"
                        ? BANKING_AUTHORITY_FEEDS.wto_news_rss
                        : provider === "sbi_careers"
                          ? BANKING_AUTHORITY_FEEDS.sbi_careers
                          : provider === "ibps_notices"
                            ? BANKING_AUTHORITY_FEEDS.ibps_notices
                            : BANKING_AUTHORITY_FEEDS.budget_releases;
            const isHtmlListing =
              provider === "sbi_careers" || provider === "ibps_notices" || provider === "budget_releases";
            const urlCheck = validatePublicWebUrl(feedUrl, { allowLoopbackForTest });
            if (!urlCheck.ok) {
              warnings.push(`${provider} feed URL blocked by SSRF guard: ${urlCheck.reason}`);
              return null;
            }
            const resp = await fetchImpl(urlCheck.url, {
              method: "GET",
              headers: {
                Accept: isHtmlListing
                  ? "text/html, application/xhtml+xml, application/xml, */*"
                  : "application/rss+xml, application/xml, text/xml, */*",
              },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`${provider} fallback returned HTTP ${resp.status}`);
              return null;
            }
            const body = await resp.text();
            const parsed = normalizeSerpSearchHits(provider, body, {
              domains,
              limit: perSourceLimit,
              query: cleanPublicQuery,
            });
            if (!parsed.hits.length) return null;
            const relevantHits = hasProvidedHeadlines
              ? parsed.hits.filter(h => matchHitsToProvidedHeadlines([cleanPublicQuery], [h]).some(m => m.matched))
              : parsed.hits.filter(h => isHitRelevantToPyqQuery(h, cleanPublicQuery));
            const candidateRssHits = relevantHits.length > 0 ? relevantHits : isBroadDailyDigest ? parsed.hits.slice(0, 2) : [];
            const strictDaily = isDailyCurrentAffairs && !hasProvidedHeadlines;
            const filteredHits = pyqMode
              ? candidateRssHits.filter(h =>
                  !isPyqDailyCaNoisyHit(h, {
                    domains,
                    targetIsoDate: strictDaily ? targetDateIso : "",
                    isDailyCurrentAffairs: strictDaily,
                  })
                )
              : candidateRssHits;
            if (!filteredHits.length) return null;
            return { subQuery: query, backend: provider, answerSummary: parsed.answerSummary, hits: filteredHits };
          }
          if (provider === "bing_news_rss") {
            const fetchBing = async (qStr, useRecency) => {
              const bnUrl = new URL("https://www.bing.com/news/search");
              bnUrl.searchParams.set("q", String(qStr || "").slice(0, 240));
              bnUrl.searchParams.set("format", "rss");
              bnUrl.searchParams.set("mkt", "en-IN");
              bnUrl.searchParams.set("setlang", "en");
              bnUrl.searchParams.set("cc", "IN");
              if (useRecency && recencyDays > 0 && recencyDays <= 35 && !hasProvidedHeadlines) {
                bnUrl.searchParams.set("qft", 'interval="9"');
              }
              const urlCheck = validatePublicWebUrl(bnUrl.toString(), { allowLoopbackForTest });
              if (!urlCheck.ok) {
                warnings.push(`bing_news_rss URL blocked by SSRF guard: ${urlCheck.reason}`);
                return [];
              }
              const resp = await fetchImpl(urlCheck.url, {
                method: "GET",
                headers: {
                  Accept: "application/rss+xml, application/xml, text/xml, */*",
                },
                signal: signal || AbortSignal.timeout(4500),
              });
              if (!resp.ok) {
                warnings.push(`bing_news_rss fallback returned HTTP ${resp.status}`);
                return [];
              }
              const xml = await resp.text();
              const parsed = normalizeSerpSearchHits("bing_news_rss", xml, {
                domains,
                limit: perSourceLimit,
                query: String(qStr || ""),
              });
              return parsed.hits || [];
            };
            let rawHits = await fetchBing(cleanPublicQuery, true);
            if (!rawHits.length && !hasProvidedHeadlines) {
              const strippedDate = cleanPublicQuery
                .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b/gi, " ")
                .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b/gi, " ")
                .replace(/\s+/g, " ")
                .trim();
              const relaxedTerms = strippedDate
                .split(/\s+/)
                .filter(w => w.length >= 3 && !/^(?:theme|board|finance|loan|outlay|contract|sector|index|report)$/i.test(w))
                .slice(0, 4)
                .join(" ");
              const fallbackQ = relaxedTerms.length >= 8 ? relaxedTerms : strippedDate;
              if (fallbackQ && fallbackQ !== cleanPublicQuery) {
                rawHits = await fetchBing(fallbackQ, false);
              } else if (recencyDays > 0 && recencyDays <= 35) {
                rawHits = await fetchBing(cleanPublicQuery, false);
              }
            }
            if (!rawHits.length) return null;
            const strictDailyBing = isDailyCurrentAffairs && !hasProvidedHeadlines;
            const filteredHits = applyNegativeSiteFilter(
              pyqMode
                ? rawHits.filter(h =>
                    !isPyqDailyCaNoisyHit(h, {
                      domains,
                      targetIsoDate: strictDailyBing ? targetDateIso : "",
                      isDailyCurrentAffairs: strictDailyBing,
                    })
                  )
                : rawHits
            );
            if (!filteredHits.length) return null;
            return { subQuery: query, backend: "bing_news_rss", answerSummary: "", hits: filteredHits };
          }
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
            const parsed = normalizeSerpSearchHits("arxiv", xml, { domains, limit: perSourceLimit, query: cleanPublicQuery });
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
            const parsed = normalizeSerpSearchHits("wikipedia", json, { domains, limit: perSourceLimit, query: cleanPublicQuery });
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
            const parsed = normalizeSerpSearchHits("openalex", json, { domains, limit: perSourceLimit, query: cleanPublicQuery });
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

  async function runSingleSubQuery({
    subQuery,
    recencyDays,
    mode,
    domains,
    excludeDomains = [],
    targetDateIso = "",
    exaDateBufferDays = 0,
    combineSerpProviders = false,
    preferredSerpProvider = "",
    tavilyDepth = "",
    tavilyIncludeAnswer = true,
    serpLimit = 0,
    skipGemini = false,
    useNewsTopic = false,
    callMeter = null,
    tavilyApiKeyOverride = "",
    exaApiKeyOverride = "",
    isDailyCurrentAffairs = false,
    hasProvidedHeadlines = false,
    isPyqGrounded = false,
    isBroadDailyDigest = false,
    signal,
  }) {
    const warnings = [];
    let geminiRes = { ok: false, error: "" };
    if (!skipGemini) {
      const prompt = buildGroundedSearchPrompt({
        query: subQuery,
        recencyDays,
        mode,
        domains,
        todayIso: new Date(nowFn()).toISOString().slice(0, 10),
      });
      geminiRes = await runGeminiGroundedSearch({ prompt, domains, signal });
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
      if (geminiRes.error) {
        warnings.push(`Primary Gemini grounding skipped/failed: ${geminiRes.error}`);
      }
    }

    const effectiveSerpLimit = serpLimit > 0
      ? Math.max(1, Math.min(20, Number(serpLimit)))
      : mode === "deep"
        ? 20
        : mode === "fast"
          ? 5
          : 8;

    const serpRes = await runSerpFallback({
      query: subQuery,
      recencyDays,
      domains,
      excludeDomains,
      limit: effectiveSerpLimit,
      mode,
      targetDateIso,
      exaDateBufferDays,
      combineSerpProviders,
      preferredSerpProvider,
      tavilyDepth,
      tavilyIncludeAnswer,
      useNewsTopic,
      callMeter,
      tavilyApiKeyOverride,
      exaApiKeyOverride,
      isDailyCurrentAffairs,
      hasProvidedHeadlines,
      isPyqGrounded,
      isBroadDailyDigest,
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


  function normalizeToInteractionJsonSchema(schema) {
    if (!schema || typeof schema !== "object") return null;
    if (Array.isArray(schema)) return schema.map(normalizeToInteractionJsonSchema);
    const out = {};
    for (const [k, v] of Object.entries(schema)) {
      if (k === "type" && typeof v === "string") {
        out[k] = v.toLowerCase();
      } else if (k === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
        const props = {};
        for (const [pk, pv] of Object.entries(v)) {
          props[pk] = normalizeToInteractionJsonSchema(pv);
        }
        out[k] = props;
      } else if (k === "items") {
        out[k] = normalizeToInteractionJsonSchema(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  async function runGeminiUrlContext({ url, focusQuery = "", signal = null, timeoutMs = 15_000 }) {
    const check = validatePublicWebUrl(url, { allowLoopbackForTest: false });
    if (!check.ok) {
      return { ok: false, error: check.error || "URL blocked for Gemini url_context." };
    }
    const keys = resolveKeys();
    if (!keys.length) {
      return { ok: false, error: "Gemini API key not configured on server." };
    }
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    const effectiveTimeoutMs = Math.max(2000, Number(timeoutMs) || 15_000);
    const prompt = focusQuery
      ? `Read ONLY the content of ${check.url}. Extract accurate facts, tables, numbers, and dates relevant to: ${focusQuery}`
      : `Read ONLY the content of ${check.url}. Provide a concise, faithful markdown extraction of the key facts, numbers, dates, and sections.`;
    let lastError = null;
    for (const entry of entries.slice(0, 2)) {
      if (signal?.aborted) return { ok: false, error: "URL context read aborted." };
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        const callController = new AbortController();
        let timeoutId = null;
        const onCallerAbort = () => callController.abort(signal?.reason || new Error("URL context read aborted."));
        if (signal) signal.addEventListener("abort", onCallerAbort, { once: true });
        timeoutId = setTimeout(() => {
          callController.abort(new Error(`Gemini url_context timed out after ${effectiveTimeoutMs}ms.`));
        }, effectiveTimeoutMs);
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai?.interactions?.create) {
            lastError = new Error("Interactions API client unavailable.");
            continue;
          }
          const abortPromise = new Promise((_, reject) => {
            callController.signal.addEventListener(
              "abort",
              () => reject(new Error(signal?.aborted ? "URL context read aborted." : `Gemini url_context timed out after ${effectiveTimeoutMs}ms.`)),
              { once: true }
            );
          });
          const interaction = await Promise.race([
            ai.interactions.create({
              model: FINAL_FILTER_MODEL,
              input: prompt,
              tools: [{ type: "url_context" }],
              generation_config: { thinking_level: "minimal" },
              store: false,
            }),
            abortPromise,
          ]);
          const extracted = extractGeminiInteractionSearchResult(interaction);
          if (extracted.answerSummary) {
            return {
              ok: true,
              mode: "gemini_url_context",
              url: check.url,
              title: extractDomainFromUrl(check.url),
              textMarkdown: extracted.answerSummary,
              hits: extracted.hits,
            };
          }
          lastError = new Error("Gemini url_context returned empty content.");
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          lastError = cleanErr;
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(FINAL_FILTER_MODEL, entry.idx);
          }
          if (!useVertex) break;
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
          if (signal) signal.removeEventListener("abort", onCallerAbort);
        }
      }
    }
    return {
      ok: false,
      error: String(lastError?.message || "Gemini url_context fallback failed."),
    };
  }

  return {
    runGeminiGroundedSearch,
    runGeminiFilterPass,
    runGeminiUrlContext,
    runSerpFallback,
    runSingleSubQuery,
  };
}
