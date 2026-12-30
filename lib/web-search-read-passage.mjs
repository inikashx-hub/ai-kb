// Passage fetching, layout-aware HTML/PDF extraction, Shadow API replay, and hybrid passage pruning.

import path from "path";
import { formatShadowJsonToMarkdown, planShadowApiExecution } from "../web/lib/shadow-api-core.mjs";
import { decomposeQueryClausesDetailed } from "../web/lib/search-core.mjs";
import {
  canonicalizeWebSearchUrl,
  chunkWebMarkdownBlocks,
  computeContentFingerprint,
  extractDomainFromUrl,
  extractLayoutAwareHtmlDocument,
  extractLayoutAwarePdfDocument,
  extractPromptPrfFeatures,
  formatPassageMcpResult,
  isLikelyEmptySpaHtml,
  normalizePassageArgs,
  prunePassageWithHybridEvidence,
  resolvePassageStaticityPolicy,
  sanitizeWebEvidenceField,
} from "../web/lib/web-search-mcp-core.mjs";
import { safePdfInflate } from "./web-search-helpers.mjs";

export function createWebSearchPassageReader({
  embedTextsImpl,
  fetchPublicHtmlImpl,
  fetchShadowApiImpl,
  browseExtractImpl,
  detectBrowserCapabilityImpl,
  allowLoopbackForTest,
  shadowRouteGraph,
  workspaceId,
  enableCache,
  enableBrowserFallback,
  runGeminiUrlContextImpl = null,
  enableUrlContextFallback = true,
  nowFn,
  effectiveResolvePublicHost,
  passageCache,
  batchEmbedTexts,
}) {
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
    publishedDate = "",
    prfFeatures = null,
    tables = [],
    layoutGraphSummary = undefined,
    colpaliPatches = [],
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
          ? extractPromptPrfFeatures(cleanMd, {
              url: resolvedUrl,
              canonicalUrl: canonResolvedUrl,
              title,
              ...(publishedDate ? { publishedDate } : {}),
            })
          : null;
    let queryVecs = [];
    let clauseWeights;
    const chunkVecsById = new Map();
    const patchVecsById = new Map();
    const patchSlice = Array.isArray(colpaliPatches) ? colpaliPatches.slice(0, 4) : [];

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
      if (blocks.length >= 2 || patchSlice.length > 0) {
        const decomp = decomposeQueryClausesDetailed(focusQuery, { maxClauses: 3 });
        const qClauses = decomp.clauses?.length ? decomp.clauses : [focusQuery];
        clauseWeights = decomp.weights;
        const blockSlice = blocks.slice(0, 6);
        const embedTargets = [
          ...qClauses,
          ...blockSlice.map(b => b.text),
          ...patchSlice.map(p => p.patchText),
        ];
        const vecs = await batchEmbedTexts(embedTargets, { maxPerBatch: 6, timeoutMs: 1200, signal });
        const qVecs = vecs.slice(0, qClauses.length);
        if (qVecs.every(v => Array.isArray(v) && v.length > 0)) {
          queryVecs = qVecs;
          blockSlice.forEach((blk, idx) => {
            const vec = vecs[qClauses.length + idx];
            if (Array.isArray(vec) && vec.length > 0) {
              chunkVecsById.set(blk.chunkId, vec);
            }
          });
          patchSlice.forEach((patch, idx) => {
            const vec = vecs[qClauses.length + blockSlice.length + idx];
            if (Array.isArray(vec) && vec.length > 0) {
              patchVecsById.set(patch.patchId, vec);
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
      colpaliPatches,
      patchVecsById,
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
      ...(publishedDate ? { publishedDate } : {}),
      prfFeatures: effectivePrf,
      tables,
      layoutGraphSummary,
      colpaliPatches,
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
    {
      signal = null,
      bypassCache = false,
      skipCacheWrite = false,
      skipLateInteraction = false,
      internalFullCapture = false,
    } = {}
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
          publishedDate: cached.publishedDate || cached.publishedAt || "",
          prfFeatures: cached.prfFeatures || null,
          tables: cached.tables || [],
          layoutGraphSummary: cached.layoutGraphSummary,
          colpaliPatches: cached.colpaliPatches || [],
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
            const shadowFingerprint = computeContentFingerprint(rawText);
            const shadowCacheEntry = {
              url,
              finalUrl: replay.finalUrl,
              title,
              fullMarkdown: rawText,
              passageText: rawText,
              fingerprint: shadowFingerprint,
              contentFingerprint: shadowFingerprint,
              cachedAtMs: nowFn(),
              mode: "shadow_api",
              viaShadowApi: true,
              shadowRouteId,
              learnedShadowRoutes: [],
              prfFeatures: shadowPrf,
            };
            if (enableCache && !skipCacheWrite) {
              passageCache.set(canonUrl, shadowCacheEntry, shadowStaticity.ttlMs);
            }
            const shadowOut = await buildPrunedPassageResponse({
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
            if (internalFullCapture && skipCacheWrite) {
              return {
                ...shadowOut,
                _cachePayload: { key: canonUrl, value: shadowCacheEntry, ttlMs: shadowStaticity.ttlMs },
              };
            }
            return shadowOut;
          }
          shadowRouteGraph.recordDrift?.(plan.route.routeId);
        }
      } catch {}
    }

    // Path 2: SSRF-guarded HTTP fetch + readable HTML/JSON extraction
    let fetched = null;
    let fetchError = null;
    try {
      fetched = await fetchPublicHtmlImpl(url, {
        timeoutMs: 12_000,
        signal,
        allowLoopbackForTest,
      });
    } catch (err) {
      fetchError = err;
    }
    let title = "";
    let fullMarkdown = "";
    let publishedDate = "";
    let mode = "http_html";
    let finalUrl = fetched?.finalUrl || url;
    let learnedShadowRoutes = [];
    let extractedTables = [];
    let layoutGraphSummary = undefined;
    let colpaliPatches = [];

    if (fetchError && !fetched) {
      const canTryUrlCtx =
        enableUrlContextFallback &&
        typeof runGeminiUrlContextImpl === "function" &&
        !signal?.aborted &&
        !allowLoopbackForTest;
      if (canTryUrlCtx) {
        const uRes = await runGeminiUrlContextImpl({ url, focusQuery, signal });
        if (uRes?.ok && String(uRes.textMarkdown || "").trim()) {
          mode = "gemini_url_context";
          title = uRes.title || extractDomainFromUrl(url);
          fullMarkdown = String(uRes.textMarkdown).trim();
          finalUrl = uRes.url || url;
        }
      }
      if (!fullMarkdown) {
        throw fetchError;
      }
    }
    const ct = String(fetched?.contentType || "").toLowerCase();

    const isPdfResponse =
      Boolean(fetched) &&
      (Boolean(fetched.isPdf) ||
        ct.includes("application/pdf") ||
        /\.pdf(?:$|\?)/i.test(fetched.finalUrl || url) ||
        (typeof fetched.body === "string" && fetched.body.startsWith("%PDF-")));

    if (!fetched && mode === "gemini_url_context") {
      // Already populated via Path 4 Gemini url_context fallback.
    } else if (isPdfResponse) {
      mode = "http_pdf";
      const pdfBytes =
        fetched.bodyBuffer instanceof Uint8Array
          ? fetched.bodyBuffer
          : Buffer.from(String(fetched.body || ""), "latin1");
      const pdfLayout = extractLayoutAwarePdfDocument(pdfBytes, {
        url: fetched.finalUrl || url,
        maxChars: 24_000,
        inflateFn: safePdfInflate,
      });
      title = pdfLayout.title || extractDomainFromUrl(fetched.finalUrl);
      fullMarkdown = pdfLayout.textMarkdown || "";
      extractedTables = pdfLayout.tables || [];
      layoutGraphSummary = pdfLayout.layoutGraphSummary;
      colpaliPatches = pdfLayout.colpaliPatches || [];
    } else if (ct.includes("application/json") || ct.includes("+json")) {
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
      const extracted = extractLayoutAwareHtmlDocument(fetched.body, fetched.finalUrl, 24_000);
      title = extracted.title || extractDomainFromUrl(fetched.finalUrl);
      fullMarkdown = extracted.textMarkdown || "";
      publishedDate = extracted.publishedDate || "";
      extractedTables = extracted.tables || [];
      layoutGraphSummary = extracted.layoutGraphSummary;
      colpaliPatches = extracted.colpaliPatches || [];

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
            if (browserRes.publishedDate) publishedDate = String(browserRes.publishedDate);
            learnedShadowRoutes = Array.isArray(browserRes.learnedShadowRoutes)
              ? browserRes.learnedShadowRoutes
              : [];
            if (Array.isArray(browserRes.tables)) extractedTables = browserRes.tables;
            if (browserRes.layoutGraphSummary) layoutGraphSummary = browserRes.layoutGraphSummary;
            if (Array.isArray(browserRes.colpaliPatches)) colpaliPatches = browserRes.colpaliPatches;
          }
        } catch (err) {
          learnedShadowRoutes = learnedShadowRoutes || [];
          void err;
        }
      }

      // Path 4: Gemini native url_context fallback for JS-gated/empty pages when Chromium did not extract content
      if (
        enableUrlContextFallback &&
        typeof runGeminiUrlContextImpl === "function" &&
        !signal?.aborted &&
        !allowLoopbackForTest &&
        mode === "http_html" &&
        isLikelyEmptySpaHtml(fetched.body, fullMarkdown)
      ) {
        const uRes = await runGeminiUrlContextImpl({ url, focusQuery, signal });
        if (uRes?.ok && String(uRes.textMarkdown || "").trim().length > fullMarkdown.length) {
          mode = "gemini_url_context";
          title = uRes.title || title;
          fullMarkdown = String(uRes.textMarkdown).trim();
          finalUrl = uRes.url || finalUrl;
        }
      }
    }

    const staticity = resolvePassageStaticityPolicy(finalUrl || url, focusQuery, nowFn());
    const pagePrf = fullMarkdown
      ? extractPromptPrfFeatures(fullMarkdown, {
          url,
          canonicalUrl: canonicalizeWebSearchUrl(finalUrl || url) || canonUrl,
          title,
          ...(publishedDate ? { publishedDate } : {}),
        })
      : null;
    const pageFingerprint = fullMarkdown ? computeContentFingerprint(fullMarkdown) : "";
    const pageCacheEntry = fullMarkdown
      ? {
          url,
          finalUrl,
          title,
          fullMarkdown,
          passageText: fullMarkdown,
          fingerprint: pageFingerprint,
          contentFingerprint: pageFingerprint,
          ...(publishedDate ? { publishedAt: publishedDate, publishedDate } : {}),
          cachedAtMs: nowFn(),
          mode,
          viaShadowApi: false,
          shadowRouteId: "",
          learnedShadowRoutes,
          ...(extractedTables.length ? { tables: extractedTables } : {}),
          ...(layoutGraphSummary ? { layoutGraphSummary } : {}),
          ...(colpaliPatches.length ? { colpaliPatches } : {}),
          ...(pagePrf ? { prfFeatures: pagePrf } : {}),
        }
      : null;
    if (enableCache && !skipCacheWrite && pageCacheEntry) {
      passageCache.set(canonUrl, pageCacheEntry, staticity.ttlMs);
    }

    const pageOut = await buildPrunedPassageResponse({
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
      publishedDate,
      prfFeatures: pagePrf,
      tables: extractedTables,
      layoutGraphSummary,
      colpaliPatches,
      signal,
      skipLateInteraction,
      internalFullCapture,
    });
    if (internalFullCapture && skipCacheWrite && pageCacheEntry) {
      return {
        ...pageOut,
        _cachePayload: { key: canonUrl, value: pageCacheEntry, ttlMs: staticity.ttlMs },
      };
    }
    return pageOut;
  }


  return {
    buildPrunedPassageResponse,
    executeReadPassage,
  };
}
