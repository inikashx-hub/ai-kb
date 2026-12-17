import { GoogleGenAI } from "@google/genai";
import {
  collectGeminiApiKeys,
  isKeyAuthOrDisabledError,
  isVertexExpressKey,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from "./server-keys.mjs";
import {
  fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiWithRedirectGuard,
  sharedShadowRouteGraph,
} from "./server-browser.mjs";
import {
  extractReadableHtmlDocument,
} from "./web/lib/web-runner-core.mjs";
import {
  formatShadowJsonToMarkdown,
  planShadowApiExecution,
} from "./web/lib/shadow-api-core.mjs";
import { sliceAnchorBlock } from "./web/lib/search-core.mjs";
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
  BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_SEARCH_STATUS_RESOURCE_URI,
  assignWebCiteKeys,
  buildGroundedSearchPrompt,
  computeContentFingerprint,
  extractDomainFromUrl,
  extractGeminiInteractionSearchResult,
  formatPassageMcpResult,
  formatRealtimeSearchMcpResult,
  formatVerifyClaimsMcpResult,
  formatWatchDeltaMcpResult,
  normalizePassageArgs,
  normalizeSearchArgs,
  normalizeSerpSearchHits,
  normalizeVerifyArgs,
  normalizeWatchDeltaArgs,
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

function buildHeuristicClaimVerdicts(claims = [], hits = [], passageTexts = []) {
  const corpus = [
    ...passageTexts.map(p => String(p?.passageText || "").toLowerCase()),
    ...hits.map(h => `${h.title || ""} ${h.snippet || ""}`.toLowerCase()),
  ].join("\n");

  return claims.map(claim => {
    const tokens = String(claim || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(t => t.length >= 3);
    const matched = tokens.filter(tok => corpus.includes(tok));
    const ratio = tokens.length ? matched.length / tokens.length : 0;
    const verdict =
      ratio >= 0.65 && (hits.length > 0 || passageTexts.length > 0)
        ? "supported"
        : ratio >= 0.35 && (hits.length > 0 || passageTexts.length > 0)
          ? "partially_supported"
          : "unverified";
    return {
      claim,
      verdict,
      confidence: Number(Math.max(0.15, Math.min(0.88, ratio)).toFixed(2)),
      rationale:
        hits.length || passageTexts.length
          ? `Lexical overlap matched ${matched.length}/${Math.max(1, tokens.length)} claim terms across ${hits.length + passageTexts.length} source(s).`
          : "No live web evidence could be retrieved to verify this claim.",
      citeKeys: hits.slice(0, 3).map(h => h.citeKey),
    };
  });
}

export function createRealtimeWebSearchExecutor({
  getGeminiApiKeys = null,
  getOrderedKeyEntries = null,
  getServerAiClient = null,
  getCooldownTracker = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  allowLoopbackForTest = false,
  shadowRouteGraph = sharedShadowRouteGraph,
  workspaceId = "default",
} = {}) {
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

  async function runSerpFallback({ query, recencyDays = 0, domains = [], limit = 8, signal = null }) {
    const tavilyKey = String(env?.TAVILY_API_KEY || "").trim();
    const braveKey = String(env?.BRAVE_SEARCH_API_KEY || "").trim();
    const warnings = [];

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
          return { ok: true, backend: "tavily", answerSummary: parsed.answerSummary, hits: parsed.hits, warnings };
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
          return { ok: true, backend: "brave", answerSummary: "", hits: parsed.hits, warnings };
        }
        warnings.push(`Brave Search fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Brave Search fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
    }

    return {
      ok: false,
      error: warnings.join("; ") || "No SERP fallback API key configured (TAVILY_API_KEY / BRAVE_SEARCH_API_KEY).",
      warnings,
    };
  }

  async function executeRealtimeSearch(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizeSearchArgs(rawArgs);
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { query, recencyDays, mode, domains } = parsed.args;
    const warnings = [];

    const prompt = buildGroundedSearchPrompt({ query, recencyDays, mode, domains });
    const geminiRes = await runGeminiGroundedSearch({ prompt, domains, signal });
    if (geminiRes.ok && (geminiRes.hits.length > 0 || geminiRes.answerSummary)) {
      return formatRealtimeSearchMcpResult({
        query,
        mode,
        recencyDays,
        domains,
        backend: "gemini_grounding",
        answerSummary: geminiRes.answerSummary,
        hits: geminiRes.hits,
        warnings,
      });
    }

    if (geminiRes.error) {
      warnings.push(`Primary Gemini grounding skipped/failed: ${geminiRes.error}`);
    }

    const serpRes = await runSerpFallback({
      query,
      recencyDays,
      domains,
      limit: mode === "deep" ? 12 : mode === "fast" ? 5 : 8,
      signal,
    });
    if (serpRes.ok) {
      return formatRealtimeSearchMcpResult({
        query,
        mode,
        recencyDays,
        domains,
        backend: serpRes.backend,
        answerSummary: serpRes.answerSummary,
        hits: serpRes.hits,
        warnings: [...warnings, ...(serpRes.warnings || [])],
      });
    }

    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Real-time search failed: ${geminiRes.error || serpRes.error || "No live web search backend available."}`,
        },
      ],
    };
  }

  async function executeReadPassage(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizePassageArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { url, focusQuery, maxChars } = parsed.args;

    if (shadowRouteGraph) {
      try {
        const plan = planShadowApiExecution({
          pageUrl: url,
          workspaceId,
          allowShadowReplay: true,
          routeGraph: shadowRouteGraph,
        });
        if (plan?.path === "shadow_cache" && plan.route) {
          const replay = await fetchShadowApiWithRedirectGuard(plan.route, {
            timeoutMs: 8000,
            signal,
            allowLoopbackForTest,
          });
          const formatted = formatShadowJsonToMarkdown({
            pageUrl: url,
            endpointUrl: replay.finalUrl,
            payload: replay.payload,
            maxChars: Math.max(maxChars * 2, 12_000),
          });
          const rawText = String(formatted.textMarkdown || "").trim();
          if (rawText) {
            shadowRouteGraph.recordHit?.(plan.route.routeId, { latencyMs: replay.latencyMs });
            const passage = focusQuery
              ? sliceAnchorBlock(rawText, focusQuery, maxChars)
              : rawText.slice(0, maxChars).trim();
            return formatPassageMcpResult({
              url,
              finalUrl: replay.finalUrl,
              title: formatted.title || "",
              focusQuery,
              maxChars,
              passageText: passage,
              fullLength: rawText.length,
              mode: "shadow_api",
              viaShadowApi: true,
            });
          }
          shadowRouteGraph.recordDrift?.(plan.route.routeId);
        }
      } catch {}
    }

    const fetched = await fetchPublicHtmlWithRedirectGuard(url, {
      timeoutMs: 12_000,
      signal,
      allowLoopbackForTest,
    });
    const ct = String(fetched.contentType || "").toLowerCase();
    let title = "";
    let fullMarkdown = "";
    let mode = "http_html";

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
    }

    const passageText = focusQuery
      ? sliceAnchorBlock(fullMarkdown, focusQuery, maxChars)
      : fullMarkdown.slice(0, maxChars).trim();

    return formatPassageMcpResult({
      url,
      finalUrl: fetched.finalUrl,
      title,
      focusQuery,
      maxChars,
      passageText,
      fullLength: fullMarkdown.length,
      mode,
      viaShadowApi: false,
    });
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

    for (const refUrl of referenceUrls) {
      try {
        const res = await executeReadPassage(
          { url: refUrl, focusQuery: claims.join(" "), maxChars: 3600 },
          { signal }
        );
        if (res?.isError) {
          referenceReadErrors.push({ url: refUrl, reason: res.content?.[0]?.text || "Read failed" });
          continue;
        }
        const sc = res.structuredContent || {};
        refPassages.push(sc);
        refHits.push({
          title: sc.title || extractDomainFromUrl(refUrl),
          url: sc.finalUrl || refUrl,
          domain: extractDomainFromUrl(sc.finalUrl || refUrl),
          snippet: String(sc.passageText || "").slice(0, 260),
          provider: "direct_fetch",
        });
      } catch (err) {
        referenceReadErrors.push({ url: refUrl, reason: String(err?.message || err).slice(0, 160) });
      }
    }

    const verifyPrompt = [
      `Today's date: ${new Date().toISOString().slice(0, 10)}.`,
      "Fact-check each atomic claim below using Google Search and any provided reference excerpts.",
      "Return ONLY valid JSON matching: {\"verdicts\":[{\"claim\":\"...\",\"verdict\":\"supported|partially_supported|contradicted|unverified\",\"confidence\":0.0,\"rationale\":\"...\",\"sourceIndices\":[1]}]}",
      refPassages.length
        ? `\nReference Excerpts:\n${refPassages.map((p, idx) => `[Ref ${idx + 1}] ${p.finalUrl}\n${String(p.passageText || "").slice(0, 2000)}`).join("\n\n")}`
        : "",
      `\nClaims:\n${claims.map((c, idx) => `${idx + 1}. ${c}`).join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n");

    const geminiRes = await runGeminiGroundedSearch({ prompt: verifyPrompt, signal });
    let combinedHits = assignWebCiteKeys([...refHits, ...(geminiRes.ok ? geminiRes.hits : [])]);
    let backend = geminiRes.ok ? "gemini_grounding" : refHits.length ? "direct_fetch" : "none";

    if (geminiRes.ok) {
      const jsonOut = parseJsonObjectFromText(geminiRes.answerSummary);
      const rawVerdicts = Array.isArray(jsonOut?.verdicts) ? jsonOut.verdicts : [];
      if (rawVerdicts.length) {
        const mappedVerdicts = claims.map((c, idx) => {
          const v = rawVerdicts[idx] || {};
          const rawStatus = String(v.verdict || "unverified").toLowerCase().trim();
          const status = ["supported", "partially_supported", "contradicted", "unverified"].includes(rawStatus)
            ? rawStatus
            : "unverified";
          const conf = Number.isFinite(Number(v.confidence)) ? Math.max(0, Math.min(1, Number(v.confidence))) : 0.6;
          return {
            claim: c,
            verdict: status,
            confidence: Number(conf.toFixed(2)),
            rationale: String(v.rationale || geminiRes.answerSummary.slice(0, 240) || "Checked against live search.").slice(0, 400),
            citeKeys: combinedHits.slice(0, 3).map(h => h.citeKey),
          };
        });
        return formatVerifyClaimsMcpResult({
          verdicts: mappedVerdicts,
          hits: combinedHits,
          backend,
          referenceReadErrors,
        });
      }
      const heuristicFromSummary = buildHeuristicClaimVerdicts(claims, combinedHits, [
        ...refPassages,
        { passageText: geminiRes.answerSummary },
      ]);
      return formatVerifyClaimsMcpResult({
        verdicts: heuristicFromSummary,
        hits: combinedHits,
        backend,
        referenceReadErrors,
      });
    }

    const serpRes = await runSerpFallback({ query: claims.join(" OR "), limit: 6, signal });
    if (serpRes.ok) {
      combinedHits = assignWebCiteKeys([...refHits, ...serpRes.hits]);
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

    const verdicts = buildHeuristicClaimVerdicts(claims, combinedHits, refPassages);
    return formatVerifyClaimsMcpResult({
      verdicts,
      hits: combinedHits,
      backend,
      referenceReadErrors,
    });
  }

  async function executeWatchDelta(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizeWatchDeltaArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { target, isUrl, sinceIso, recencyDays } = parsed.args;
    const warnings = [];

    if (isUrl) {
      const passageRes = await executeReadPassage(
        { url: target, focusQuery: "changelog release update latest 2026", maxChars: 4800 },
        { signal }
      );
      if (passageRes.isError) return passageRes;
      const sc = passageRes.structuredContent || {};
      const domain = extractDomainFromUrl(sc.finalUrl || target);
      const urlHit = {
        title: sc.title || domain || target,
        url: sc.finalUrl || target,
        domain,
        snippet: String(sc.passageText || "").slice(0, 260),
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
      });
    }

    const searchRes = await executeRealtimeSearch(
      { query: target, recencyDays, mode: "balanced" },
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
    });
  }

  async function executeTool(toolName, rawArgs = {}, execOpts = {}) {
    const signal = execOpts?.signal || null;
    if (toolName === "web_search_realtime") {
      return await executeRealtimeSearch(rawArgs, { signal });
    }
    if (toolName === "web_read_passage") {
      return await executeReadPassage(rawArgs, { signal });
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
    const shadowStats = shadowRouteGraph?.getStats?.(workspaceId) || { totalRoutes: 0 };
    const statusObj = {
      connectorId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
      connectorName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
      streamableHttpEndpoint: BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
      searchModel: SEARCH_MODEL,
      backends: {
        geminiGrounding: geminiConfigured,
        tavilyFallback: tavilyConfigured,
        braveFallback: braveConfigured,
      },
      ssrfProtection: "strict_public_ipv4_ipv6_dns_rebinding_guard",
      untrustedExternalQuarantine: true,
      shadowApiRoutesCached: Number(shadowStats.totalRoutes || 0),
      tools: REALTIME_WEB_SEARCH_TOOLS.map(t => t.name),
      checkedAt: new Date().toISOString(),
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
    tools: REALTIME_WEB_SEARCH_TOOLS,
    resources: REALTIME_WEB_SEARCH_RESOURCES,
  };
}
