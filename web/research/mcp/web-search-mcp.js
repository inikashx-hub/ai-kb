// Pure zero-dependency Real-Time Web Search MCP schema, grounding extractors,
// SERP fallback normalizers, and compact [W#] citation formatters.
import { validatePublicWebUrl } from "../workspace/web-runner.js";
export const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export const REALTIME_WEB_SEARCH_TOOLS = [
    {
        name: "web_search_realtime",
        description: "Search live web sources with grounded [W#] citations, recency filtering, and adaptive fast or deep modes. Example: {\"query\":\"arXiv MCP 2026\",\"recencyDays\":7}. Read-only; query is required, optional filters default to balanced.",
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
        description: "Fetch a public webpage or shadow API endpoint and read focus-isolated passage blocks with [W#] citations. Example: {\"url\":\"https://arxiv.org/abs/2501.00001\",\"focusQuery\":\"benchmark\"}. Read-only; url is required, maxChars defaults to 4800.",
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
        description: "Check atomic factual claims against live web search results and optional reference URLs to get support verdicts. Example: {\"claims\":[\"Release ships Dec 2026\"]}. Read-only; claims is required and caps at 5 items per call.",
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
        description: "Query a tracked URL or topic feed for recent changes and fresh updates since an ISO timestamp. Example: {\"target\":\"https://example.com/releases\",\"sinceIso\":\"2026-12-10T00:00:00Z\"}. Read-only; target is required, sinceIso is optional.",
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
export function extractDomainFromUrl(rawUrl = "") {
    try {
        const parsed = new URL(String(rawUrl || "").trim());
        return parsed.hostname.toLowerCase().replace(/^www\./, "");
    }
    catch {
        return "";
    }
}
export function normalizeDomainList(domains) {
    if (!Array.isArray(domains))
        return [];
    const seen = new Set();
    const out = [];
    for (const raw of domains) {
        let clean = String(raw || "").trim().toLowerCase();
        if (!clean)
            continue;
        if (/^https?:\/\//i.test(clean)) {
            clean = extractDomainFromUrl(clean);
        }
        else {
            clean = clean.replace(/^www\./, "").split("/")[0].split(":")[0].trim();
        }
        if (!clean || !clean.includes(".") || /[^a-z0-9.-]/.test(clean))
            continue;
        if (seen.has(clean))
            continue;
        seen.add(clean);
        out.push(clean);
        if (out.length >= 12)
            break;
    }
    return out;
}
export function normalizeSearchArgs(rawArgs = {}) {
    const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const query = String(src.query || "").trim().slice(0, 600);
    if (!query) {
        return { ok: false, error: "query is required." };
    }
    const rawMode = String(src.mode || "balanced").trim().toLowerCase();
    const mode = rawMode === "fast" || rawMode === "deep" ? rawMode : "balanced";
    let recencyDays = 0;
    if (src.recencyDays !== undefined && src.recencyDays !== null && String(src.recencyDays).trim() !== "") {
        const parsed = Number.parseInt(String(src.recencyDays), 10);
        if (Number.isFinite(parsed) && parsed >= 1) {
            recencyDays = Math.min(3650, parsed);
        }
    }
    const domains = normalizeDomainList(src.domains);
    return {
        ok: true,
        args: { query, recencyDays, mode, domains },
    };
}
export function normalizePassageArgs(rawArgs = {}, { allowLoopbackForTest = false } = {}) {
    const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const urlCheck = validatePublicWebUrl(String(src.url || ""), { allowLoopbackForTest });
    if (!urlCheck.ok || !urlCheck.url) {
        return { ok: false, error: urlCheck.error || "Invalid public URL." };
    }
    const focusQuery = String(src.focusQuery || "").trim().slice(0, 400);
    const rawMax = Number.parseInt(String(src.maxChars ?? 4800), 10);
    const maxChars = Number.isFinite(rawMax) ? Math.max(400, Math.min(24_000, rawMax)) : 4800;
    return {
        ok: true,
        args: { url: urlCheck.url, focusQuery, maxChars },
    };
}
export function normalizeVerifyArgs(rawArgs = {}, { allowLoopbackForTest = false } = {}) {
    const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const rawClaims = Array.isArray(src.claims) ? src.claims : [];
    const claims = rawClaims
        .map((c) => String(c || "").trim().slice(0, 500))
        .filter(Boolean)
        .slice(0, 5);
    if (!claims.length) {
        return { ok: false, error: "claims array with 1 to 5 non-empty statements is required." };
    }
    const rawRefs = Array.isArray(src.referenceUrls) ? src.referenceUrls : [];
    const referenceUrls = [];
    const rejectedUrls = [];
    const seenRefs = new Set();
    for (const r of rawRefs.slice(0, 6)) {
        const check = validatePublicWebUrl(String(r || ""), { allowLoopbackForTest });
        if (check.ok && check.url && !seenRefs.has(check.url)) {
            seenRefs.add(check.url);
            referenceUrls.push(check.url);
            if (referenceUrls.length >= 3)
                break;
        }
        else if (String(r || "").trim()) {
            rejectedUrls.push({ url: String(r || "").trim().slice(0, 200), reason: check.error || "Invalid URL" });
        }
    }
    return {
        ok: true,
        args: { claims, referenceUrls, rejectedUrls },
    };
}
export function computeRecencyDaysSinceIso(sinceIso = "", nowMs = Date.now()) {
    const clean = String(sinceIso || "").trim();
    if (!clean)
        return 7;
    const ts = Date.parse(clean);
    if (!Number.isFinite(ts))
        return 7;
    const diffDays = Math.ceil((nowMs - ts) / 86_400_000);
    if (diffDays <= 0)
        return 1;
    return Math.max(1, Math.min(365, diffDays));
}
export function normalizeWatchDeltaArgs(rawArgs = {}, { allowLoopbackForTest = false, nowMs = Date.now() } = {}) {
    const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const target = String(src.target || "").trim().slice(0, 500);
    if (!target) {
        return { ok: false, error: "target URL or topic query is required." };
    }
    const sinceIso = String(src.sinceIso || "").trim().slice(0, 48);
    const looksLikeUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(target);
    if (looksLikeUrl) {
        const check = validatePublicWebUrl(target, { allowLoopbackForTest });
        if (!check.ok || !check.url) {
            return { ok: false, error: check.error || "Invalid target URL." };
        }
        return {
            ok: true,
            args: {
                target: check.url,
                isUrl: true,
                sinceIso,
                recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
            },
        };
    }
    return {
        ok: true,
        args: {
            target,
            isUrl: false,
            sinceIso,
            recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
        },
    };
}
export function buildGroundedSearchPrompt({ query, recencyDays = 0, mode = "balanced", domains = [], todayIso = new Date().toISOString().slice(0, 10), }) {
    const directives = [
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
    }
    else if (mode === "fast") {
        directives.push("Mode: fast concise synthesis. Return the sharpest facts and key authoritative URLs concisely.");
    }
    else {
        directives.push("Mode: balanced synthesis. Summarize key facts concisely with exact citations.");
    }
    directives.push(`Query: ${query}`);
    return directives.join("\n");
}
function getSnippetAroundRange(fullText = "", startIdx = 0, endIdx = 0) {
    const text = String(fullText || "");
    if (!text)
        return "";
    const safeStart = Math.max(0, Math.min(text.length, Number(startIdx) || 0));
    const safeEnd = Math.max(safeStart, Math.min(text.length, Number(endIdx) || safeStart));
    const left = Math.max(0, safeStart - 90);
    const right = Math.min(text.length, safeEnd + 160);
    return text.slice(left, right).replace(/\s+/g, " ").trim().slice(0, 320);
}
function collectCitationsFromBlock(block, answerText, seenUrlMap) {
    const anns = Array.isArray(block?.annotations) ? block.annotations : [];
    for (const ann of anns) {
        if (!ann || typeof ann !== "object")
            continue;
        if (ann.type !== "url_citation" && !ann.url)
            continue;
        const rawUrl = String(ann.url || "").trim();
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl))
            continue;
        const existing = seenUrlMap.get(rawUrl);
        const snippet = getSnippetAroundRange(block?.text || answerText, ann.start_index, ann.end_index);
        if (!existing) {
            seenUrlMap.set(rawUrl, {
                title: String(ann.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
                url: rawUrl,
                domain: extractDomainFromUrl(rawUrl),
                snippet,
                provider: "gemini_grounding",
            });
        }
        else if (!existing.snippet && snippet) {
            existing.snippet = snippet;
        }
    }
}
export function extractGeminiInteractionSearchResult(interaction = {}, { domains = [] } = {}) {
    const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
    const textChunks = [];
    const seenUrlMap = new Map();
    const searchQueries = [];
    for (const out of outputs) {
        if (!out || typeof out !== "object")
            continue;
        if (out.type === "google_search_call") {
            const qs = Array.isArray(out.arguments?.queries) ? out.arguments.queries : [];
            for (const q of qs) {
                const clean = String(q || "").trim();
                if (clean && !searchQueries.includes(clean))
                    searchQueries.push(clean);
            }
            continue;
        }
        if (out.type === "google_search_result" && Array.isArray(out.result)) {
            for (const item of out.result) {
                const rawUrl = String(item?.url || "").trim();
                if (!rawUrl || !/^https?:\/\//i.test(rawUrl))
                    continue;
                if (!seenUrlMap.has(rawUrl)) {
                    seenUrlMap.set(rawUrl, {
                        title: String(item?.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
                        url: rawUrl,
                        domain: extractDomainFromUrl(rawUrl),
                        snippet: String(item?.snippet || item?.rendered_content || "").replace(/\s+/g, " ").trim().slice(0, 320),
                        provider: "gemini_grounding",
                    });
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
                if (!block || typeof block !== "object")
                    continue;
                if (block.type === "text" && typeof block.text === "string") {
                    textChunks.push(block.text);
                    collectCitationsFromBlock(block, block.text, seenUrlMap);
                }
                else if (block.annotations) {
                    collectCitationsFromBlock(block, textChunks.join("\n"), seenUrlMap);
                }
            }
        }
    }
    const answerSummary = textChunks.join("\n\n").trim();
    let hits = assignWebCiteKeys(Array.from(seenUrlMap.values()));
    if (domains.length > 0) {
        const filtered = filterHitsByDomains(hits, domains);
        if (filtered.length > 0)
            hits = filtered;
    }
    return { answerSummary, hits, searchQueries };
}
export function normalizeSerpSearchHits(provider, rawJson = {}, { domains = [], limit = 10 } = {}) {
    const cleanLimit = Math.max(1, Math.min(20, Number(limit) || 10));
    const rawList = [];
    let answerSummary = "";
    if (provider === "tavily") {
        answerSummary = String(rawJson?.answer || "").trim();
        const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
        for (const r of results) {
            const url = String(r?.url || "").trim();
            if (!url || !/^https?:\/\//i.test(url))
                continue;
            rawList.push({
                title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
                url,
                domain: extractDomainFromUrl(url),
                snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 320),
                publishedAt: String(r?.published_date || r?.publishedAt || "").trim().slice(0, 40) || undefined,
                provider: "tavily",
                score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
            });
        }
    }
    else {
        const results = Array.isArray(rawJson?.web?.results) ? rawJson.web.results : [];
        for (const r of results) {
            const url = String(r?.url || "").trim();
            if (!url || !/^https?:\/\//i.test(url))
                continue;
            rawList.push({
                title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
                url,
                domain: extractDomainFromUrl(url),
                snippet: String(r?.description || (Array.isArray(r?.extra_snippets) ? r.extra_snippets.join(" ") : "") || "")
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 320),
                publishedAt: String(r?.page_age || r?.age || "").trim().slice(0, 40) || undefined,
                provider: "brave",
            });
        }
    }
    let hits = assignWebCiteKeys(rawList.slice(0, cleanLimit));
    if (domains.length > 0) {
        const filtered = filterHitsByDomains(hits, domains);
        if (filtered.length > 0)
            hits = filtered;
    }
    return { answerSummary, hits };
}
export function filterHitsByDomains(hits = [], domains = []) {
    const cleanDomains = normalizeDomainList(domains);
    if (!cleanDomains.length)
        return hits;
    const filtered = (Array.isArray(hits) ? hits : []).filter(h => {
        const host = String(h?.domain || extractDomainFromUrl(h?.url || "")).toLowerCase();
        return cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
    });
    return assignWebCiteKeys(filtered);
}
export function assignWebCiteKeys(rawHits = []) {
    const seenUrls = new Set();
    const out = [];
    for (const item of Array.isArray(rawHits) ? rawHits : []) {
        const url = String(item?.url || "").trim();
        if (!url || seenUrls.has(url))
            continue;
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
            provider: (item?.provider || "gemini_grounding"),
            ...(item?.score !== undefined ? { score: item.score } : {}),
        });
    }
    return out;
}
export function computeContentFingerprint(text = "") {
    const s = String(text || "");
    let hash = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
        hash ^= s.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `fp-${s.length}-${hash.toString(16).padStart(8, "0")}`;
}
export function formatRealtimeSearchMcpResult({ query, mode, recencyDays = 0, domains = [], backend, answerSummary = "", hits = [], warnings = [], }) {
    const cleanHits = assignWebCiteKeys(hits);
    const lines = [
        `[Real-Time Web Search | backend: ${backend} | mode: ${mode}${recencyDays ? ` | recencyDays: ${recencyDays}` : ""}]`,
        `Query: ${query}`,
    ];
    if (domains.length)
        lines.push(`Domains: ${domains.join(", ")}`);
    if (answerSummary) {
        lines.push("", "## Grounded Summary", answerSummary.slice(0, 5000));
    }
    lines.push("", "## Grounded Sources");
    if (!cleanHits.length) {
        lines.push("No matching live web sources returned.");
    }
    else {
        for (const h of cleanHits) {
            lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}${h.publishedAt ? ` (${h.publishedAt})` : ""}${h.snippet ? `\n  ${h.snippet}` : ""}`);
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
        },
    };
}
export function formatPassageMcpResult({ url, finalUrl = "", title = "", focusQuery = "", maxChars = 4800, passageText = "", fullLength = 0, mode = "http_html", viaShadowApi = false, }) {
    const resolvedUrl = finalUrl || url;
    const displayTitle = title || extractDomainFromUrl(resolvedUrl) || resolvedUrl;
    const header = [
        `[W1] **${displayTitle}** — ${resolvedUrl}`,
        `Extraction: ${mode}${viaShadowApi ? " (Shadow API)" : ""} | Budget: ${passageText.length}/${fullLength || passageText.length} chars${focusQuery ? ` | Focus: ${focusQuery}` : ""}`,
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
            fullLength,
            excerptLength: passageText.length,
            fingerprint: computeContentFingerprint(passageText),
            passageText,
        },
    };
}
export function formatVerifyClaimsMcpResult({ verdicts = [], hits = [], backend = "gemini_grounding", referenceReadErrors = [], }) {
    const cleanHits = assignWebCiteKeys(hits);
    const lines = [`[Web Claim Verification | backend: ${backend}]`, "", "## Claim Verdicts"];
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
export function formatWatchDeltaMcpResult({ target, sinceIso = "", recencyDays = 7, isUrl = false, backend = "gemini_grounding", summary = "", fingerprint = "", hits = [], warnings = [], }) {
    const cleanHits = assignWebCiteKeys(hits);
    const lines = [
        `[Web Watch Delta | mode: ${isUrl ? "url_snapshot" : "topic_feed"} | backend: ${backend} | window: ${recencyDays}d]`,
        `Target: ${target}${sinceIso ? ` (since ${sinceIso})` : ""}`,
    ];
    if (fingerprint)
        lines.push(`Snapshot Fingerprint: ${fingerprint}`);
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
//# sourceMappingURL=web-search-mcp.js.map