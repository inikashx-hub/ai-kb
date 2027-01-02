// Self-contained Cloudflare Worker adapter for Tavily and Exa web search.

function extractDomain(rawUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (typeof URL.canParse === "function" && !URL.canParse(s)) return "";
  return new URL(s).hostname.toLowerCase().replace(/^www\./, "");
}

function cleanKeyValue(val = "") {
  return String(val || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
}

export function collectSearchKeys(env = {}, overrides = {}) {
  const tavily = cleanKeyValue(overrides?.tavilyApiKey || env?.TAVILY_API_KEY || "");
  const exa = cleanKeyValue(overrides?.exaApiKey || env?.EXA_API_KEY || "");
  return { tavily, exa };
}

function cleanHostList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list.slice(0, 20)) {
    const host = String(item || "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .slice(0, 120);
    if (host && !seen.has(host)) {
      seen.add(host);
      out.push(host);
    }
  }
  return out;
}

function sanitizeProviderWarning(msg = "", keys = []) {
  let out = String(msg || "").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
  for (const k of keys) {
    if (k && k.length >= 6) out = out.split(k).join("[redacted]");
  }
  return out;
}

function buildTimedSignal(externalSignal, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("Search request timed out")), timeoutMs);
  const onAbort = () => ctrl.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      ctrl.abort(externalSignal.reason);
      return { signal: ctrl.signal, cleanup: () => {} };
    }
    externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener?.("abort", onAbort);
    },
  };
}

function normalizeTavilyHits(rawJson = {}, limit = 8) {
  const answerSummary = String(rawJson?.answer || "").trim().slice(0, 2400);
  const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
  const hits = [];
  for (const r of results) {
    const url = String(r?.url || "").trim();
    if (!/^https?:\/\//i.test(url)) continue;
    hits.push({
      title: String(r?.title || extractDomain(url) || url).replace(/\s+/g, " ").trim().slice(0, 180),
      url,
      domain: extractDomain(url),
      snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 420),
      publishedAt: String(r?.published_date || r?.publishedAt || "").trim().slice(0, 40) || undefined,
      provider: "tavily",
      ...(Number.isFinite(Number(r?.score)) ? { score: Number(r.score) } : {}),
    });
    if (hits.length >= limit) break;
  }
  return { answerSummary, hits };
}

function normalizeExaHits(rawJson = {}, limit = 8) {
  const answerSummary = String(rawJson?.answer || rawJson?.summary || "").trim().slice(0, 2400);
  const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
  const hits = [];
  for (const r of results) {
    const url = String(r?.url || "").trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const highlightText = Array.isArray(r?.highlights) && r.highlights.length > 0
      ? r.highlights.slice(0, 3).map((hl) => String(hl || "").trim()).filter(Boolean).join(" ... ")
      : "";
    const snippetSource = highlightText || String(r?.summary || r?.text || r?.snippet || "");
    hits.push({
      title: String(r?.title || extractDomain(url) || url).replace(/\s+/g, " ").trim().slice(0, 180),
      url,
      domain: extractDomain(url),
      snippet: snippetSource.replace(/\s+/g, " ").trim().slice(0, 420),
      publishedAt: String(r?.publishedDate || r?.published_date || "").trim().slice(0, 40) || undefined,
      provider: "exa",
      ...(Number.isFinite(Number(r?.score)) ? { score: Number(r.score) } : {}),
    });
    if (hits.length >= limit) break;
  }
  return { answerSummary, hits };
}

function mergeProviderHits(hitLists, limit = 12) {
  const seen = new Set();
  const merged = [];
  for (const list of hitLists) {
    for (const hit of Array.isArray(list) ? list : []) {
      const key = String(hit?.url || "").replace(/#.*$/, "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(hit);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}

export async function executeEdgeWebSearch(
  env = {},
  args = {},
  {
    fetcher = null,
    signal = null,
    tavilyApiKeyOverride = "",
    exaApiKeyOverride = "",
  } = {}
) {
  const query = String(args?.query || "").replace(/\s+/g, " ").trim().slice(0, 4000);
  if (query.length < 2) {
    return { ok: false, error: "query must be at least 2 characters.", code: "INVALID_QUERY", hits: [] };
  }

  const { tavily: tavilyKey, exa: exaKey } = collectSearchKeys(env, {
    tavilyApiKey: tavilyApiKeyOverride,
    exaApiKey: exaApiKeyOverride,
  });
  if (!tavilyKey && !exaKey) {
    return {
      ok: false,
      error: "Neither TAVILY_API_KEY nor EXA_API_KEY is configured in Cloudflare Secrets or request headers.",
      code: "MISSING_SEARCH_KEYS",
      hits: [],
    };
  }

  const fetchImpl = typeof fetcher === "function"
    ? fetcher
    : typeof env?.__FETCH_SEARCH === "function"
      ? env.__FETCH_SEARCH
      : fetch;

  const mode = args?.mode === "deep" ? "deep" : args?.mode === "fast" ? "fast" : "balanced";
  const limit = Math.max(1, Math.min(20, Number.parseInt(String(args?.limit ?? (mode === "deep" ? 12 : 8)), 10) || 8));
  const recencyDaysRaw = Number.parseInt(String(args?.recencyDays ?? 0), 10);
  const recencyDays = Number.isFinite(recencyDaysRaw) && recencyDaysRaw > 0 ? Math.min(3650, recencyDaysRaw) : 0;
  const domains = cleanHostList(args?.domains);
  const excludeDomains = cleanHostList(args?.excludeDomains);
  const preferredProvider = args?.preferredProvider === "exa" ? "exa" : args?.preferredProvider === "tavily" ? "tavily" : "";
  const combineSerpProviders = typeof args?.combineSerpProviders === "boolean"
    ? args.combineSerpProviders
    : (mode === "deep" && Boolean(tavilyKey && exaKey));
  const timeoutMs = mode === "deep" ? 15_000 : 10_000;
  const warnings = [];
  const secretList = [tavilyKey, exaKey].filter(Boolean);

  const runTavily = async () => {
    if (!tavilyKey) return null;
    const timed = buildTimedSignal(signal, timeoutMs);
    try {
      const body = {
        api_key: tavilyKey,
        query: query.slice(0, 800),
        search_depth: mode === "deep" ? "advanced" : "basic",
        include_answer: true,
        max_results: limit,
        ...(recencyDays > 0 ? { days: recencyDays } : {}),
        ...(domains.length ? { include_domains: domains } : {}),
        ...(excludeDomains.length ? { exclude_domains: excludeDomains } : {}),
      };
      const resp = await fetchImpl("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal: timed.signal,
      });
      if (!resp.ok) {
        warnings.push(`Tavily returned HTTP ${resp.status}`);
        return null;
      }
      const json = await resp.json().catch(() => null);
      if (!json || typeof json !== "object") {
        warnings.push("Tavily returned invalid JSON");
        return null;
      }
      const parsed = normalizeTavilyHits(json, limit);
      return { ok: true, backend: "tavily", ...parsed };
    } catch (err) {
      warnings.push(`Tavily error: ${sanitizeProviderWarning(err?.message || err, secretList)}`);
      return null;
    } finally {
      timed.cleanup();
    }
  };

  const runExa = async () => {
    if (!exaKey) return null;
    const timed = buildTimedSignal(signal, timeoutMs);
    try {
      const startPublishedDate = recencyDays > 0
        ? new Date(Date.now() - recencyDays * 86_400_000).toISOString()
        : "";
      const body = {
        query: query.slice(0, 600),
        type: "auto",
        numResults: limit,
        contents: {
          highlights: { numSentences: 2, highlightsPerUrl: 2 },
        },
        ...(startPublishedDate ? { startPublishedDate } : {}),
        ...(domains.length ? { includeDomains: domains } : {}),
        ...(excludeDomains.length ? { excludeDomains: excludeDomains } : {}),
      };
      const resp = await fetchImpl("https://api.exa.ai/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": exaKey,
        },
        body: JSON.stringify(body),
        signal: timed.signal,
      });
      if (!resp.ok) {
        warnings.push(`Exa returned HTTP ${resp.status}`);
        return null;
      }
      const json = await resp.json().catch(() => null);
      if (!json || typeof json !== "object") {
        warnings.push("Exa returned invalid JSON");
        return null;
      }
      const parsed = normalizeExaHits(json, limit);
      return { ok: true, backend: "exa", ...parsed };
    } catch (err) {
      warnings.push(`Exa error: ${sanitizeProviderWarning(err?.message || err, secretList)}`);
      return null;
    } finally {
      timed.cleanup();
    }
  };

  if (preferredProvider === "exa" && exaKey) {
    const exRes = await runExa();
    if (exRes && exRes.hits.length > 0) return { ...exRes, warnings };
    if (tavilyKey) {
      const tvRes = await runTavily();
      if (tvRes) return { ...tvRes, warnings };
    }
    if (exRes) return { ...exRes, warnings };
  } else if (preferredProvider === "tavily" && tavilyKey) {
    const tvRes = await runTavily();
    if (tvRes && tvRes.hits.length > 0) return { ...tvRes, warnings };
    if (exaKey) {
      const exRes = await runExa();
      if (exRes) return { ...exRes, warnings };
    }
    if (tvRes) return { ...tvRes, warnings };
  } else if (tavilyKey && exaKey && combineSerpProviders) {
    const [tvSettled, exSettled] = await Promise.allSettled([runTavily(), runExa()]);
    const tvRes = tvSettled.status === "fulfilled" ? tvSettled.value : null;
    const exRes = exSettled.status === "fulfilled" ? exSettled.value : null;
    if (tvRes && exRes) {
      return {
        ok: true,
        backend: "tavily_exa",
        answerSummary: tvRes.answerSummary || exRes.answerSummary || "",
        hits: mergeProviderHits([tvRes.hits, exRes.hits], limit),
        warnings,
      };
    }
    if (tvRes) return { ...tvRes, warnings };
    if (exRes) return { ...exRes, warnings };
  } else if (tavilyKey) {
    const tvRes = await runTavily();
    if (tvRes) return { ...tvRes, warnings };
    if (exaKey) {
      const exRes = await runExa();
      if (exRes) return { ...exRes, warnings };
    }
  } else if (exaKey) {
    const exRes = await runExa();
    if (exRes) return { ...exRes, warnings };
  }

  return {
    ok: false,
    error: warnings.join("; ") || "Web search failed across configured providers.",
    code: "SEARCH_PROVIDER_ERROR",
    hits: [],
    warnings,
  };
}

export function formatEdgeWebSearchText(res = {}) {
  if (!res?.ok) {
    return String(res?.error || "Web search failed.");
  }
  const lines = [];
  lines.push(`Backend: ${res.backend || "search"} · Hits: ${Array.isArray(res.hits) ? res.hits.length : 0}`);
  if (res.answerSummary) {
    lines.push(`Summary: ${res.answerSummary}`);
  }
  for (const [idx, hit] of (Array.isArray(res.hits) ? res.hits : []).entries()) {
    const meta = [hit.domain, hit.publishedAt, hit.provider].filter(Boolean).join(" · ");
    lines.push(`[W${idx + 1}] ${hit.title}${meta ? ` (${meta})` : ""}\n${hit.url}\n${hit.snippet || ""}`.trim());
  }
  if (Array.isArray(res.warnings) && res.warnings.length) {
    lines.push(`Warnings: ${res.warnings.join("; ")}`);
  }
  return lines.join("\n\n");
}
