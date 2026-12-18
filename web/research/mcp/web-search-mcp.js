// Pure zero-dependency Real-Time Web Search MCP schema, grounding extractors,
// SERP fallback normalizers, and compact [W#] citation formatters.
import { validatePublicWebUrl } from "../workspace/web-runner.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import { bm25fScore, decomposeQueryClausesDetailed, prepItemBm25, tokenizeQuery, } from "../data/search/lexical.js";
import { computeTemporalRecencyScore, detectTemporalRecencyQuery, normalizeSearchPredicates, } from "../data/search/vectors-predicates.js";
import { scoreChamferMultiVec } from "../data/search/siftmax.js";
import { applyFinalFilterVerdicts, detectCrossSourceContradictions, isolateSentencesInBlock, rrfFuseCandidates, sanitizeRankerText, selectCandidatesForFinalFilter, shouldRunDualOrderFilter, sliceAnchorBlock, } from "../data/search/rerank-cdu.js";
import { evaluateEarlyProbingTermination, extractQueryHardnessFeatures, } from "../data/qbat.js";
export const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";
export const WEB_SEARCH_TOOLS_LIST_TTL_MS = 15 * 60 * 1000;
export const WEB_SEARCH_RESOURCES_LIST_TTL_MS = 5 * 60 * 1000;
export const REALTIME_WEB_SEARCH_TOOLS = [
    {
        name: "web_search_realtime",
        description: "Search live web sources and local KB with [W#]/[S#] citations. Read-only; required query (2-600 chars), optional scope (default hybrid if KB matches) and mode (default balanced). Example: {\"query\":\"arXiv MCP 2026\",\"scope\":\"hybrid\",\"recencyDays\":7}.",
        annotations: { readOnlyHint: true },
        inputSchema: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    minLength: 2,
                    maxLength: 600,
                    description: "Required search query (2 to 600 chars) for live web and local KB retrieval.",
                },
                scope: {
                    type: "string",
                    enum: ["web", "hybrid", "local"],
                    default: "hybrid",
                    description: "Optional retrieval scope: hybrid (fuse local KB + live web, default when KB matches), web (external only), or local (KB only).",
                },
                recencyDays: {
                    type: "integer",
                    minimum: 1,
                    maximum: 3650,
                    description: "Optional freshness window in days (1 to 3650) prioritizing recent pages.",
                },
                mode: {
                    type: "string",
                    enum: ["fast", "balanced", "deep"],
                    default: "balanced",
                    description: "Optional retrieval budget mode: fast (quick), balanced (default), or deep (multi-angle).",
                },
                domains: {
                    type: "array",
                    minItems: 1,
                    maxItems: 12,
                    items: { type: "string", minLength: 3, maxLength: 120 },
                    description: "Optional allowlist of domain hostnames (1 to 12 items, e.g., arxiv.org, docs.python.org).",
                },
            },
            required: ["query"],
        },
    },
    {
        name: "web_read_passage",
        description: "Fetch a public webpage or shadow API and isolate focused passages with [W#] citations. Read-only; required url (public http/https), optional focusQuery and maxChars (400-24000, default 4800). Example: {\"url\":\"https://arxiv.org/abs/2501.00001\",\"focusQuery\":\"benchmark\"}.",
        annotations: { readOnlyHint: true },
        inputSchema: {
            type: "object",
            properties: {
                url: {
                    type: "string",
                    minLength: 10,
                    maxLength: 2048,
                    description: "Required public http(s) URL (10 to 2048 chars) to fetch and extract readable passages from.",
                },
                focusQuery: {
                    type: "string",
                    minLength: 1,
                    maxLength: 400,
                    description: "Optional focus keywords or question (1 to 400 chars) to rank and isolate matching spans.",
                },
                maxChars: {
                    type: "integer",
                    minimum: 400,
                    maximum: 24000,
                    default: 4800,
                    description: "Optional extracted Markdown character budget (400 to 24000, default 4800).",
                },
            },
            required: ["url"],
        },
    },
    {
        name: "web_verify_claims",
        description: "Check atomic factual claims against live web evidence and reference URLs. Read-only; required claims (1-5 strings) and optional referenceUrls (1-3 public URLs). Example: {\"claims\":[\"Release ships Dec 2026\"]}.",
        annotations: { readOnlyHint: true },
        inputSchema: {
            type: "object",
            properties: {
                claims: {
                    type: "array",
                    minItems: 1,
                    maxItems: 5,
                    items: { type: "string", minLength: 4, maxLength: 500 },
                    description: "Required list of 1 to 5 atomic factual statements (4 to 500 chars each) to cross-check.",
                },
                referenceUrls: {
                    type: "array",
                    minItems: 1,
                    maxItems: 3,
                    items: { type: "string", minLength: 10, maxLength: 2048 },
                    description: "Optional array of 1 to 3 public http(s) URLs to inspect first as primary evidence sources.",
                },
            },
            required: ["claims"],
        },
    },
    {
        name: "web_watch_delta",
        description: "Check a tracked public URL or topic feed for updates since a timestamp. Read-only; required target (2-500 chars) and optional sinceIso (ISO-8601 date). Example: {\"target\":\"https://example.com/releases\",\"sinceIso\":\"2026-12-10\"}.",
        annotations: { readOnlyHint: true },
        inputSchema: {
            type: "object",
            properties: {
                target: {
                    type: "string",
                    minLength: 2,
                    maxLength: 500,
                    description: "Required public webpage URL or topic query (2 to 500 chars) to check for recent updates.",
                },
                sinceIso: {
                    type: "string",
                    minLength: 10,
                    maxLength: 48,
                    description: "Optional ISO-8601 timestamp or YYYY-MM-DD baseline (10 to 48 chars) for freshness checks.",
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
export function buildRealtimeWebSearchToolsListResult({ tools = REALTIME_WEB_SEARCH_TOOLS, enabled = true, ttlMs = WEB_SEARCH_TOOLS_LIST_TTL_MS, manifestDigest = "", } = {}) {
    const cleanTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
        ? Math.round(Number(ttlMs))
        : WEB_SEARCH_TOOLS_LIST_TTL_MS;
    return {
        tools: enabled ? (Array.isArray(tools) ? tools : REALTIME_WEB_SEARCH_TOOLS) : [],
        ttlMs: cleanTtl,
        _meta: {
            ttlMs: cleanTtl,
            cacheScope: "connector_manifest",
            schemaAuditVersion: "2602.14878",
            ...(manifestDigest ? { manifestDigest: String(manifestDigest) } : {}),
        },
    };
}
export function buildRealtimeWebSearchResourcesListResult({ resources = REALTIME_WEB_SEARCH_RESOURCES, ttlMs = WEB_SEARCH_RESOURCES_LIST_TTL_MS, manifestDigest = "", } = {}) {
    const cleanTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
        ? Math.round(Number(ttlMs))
        : WEB_SEARCH_RESOURCES_LIST_TTL_MS;
    return {
        resources: Array.isArray(resources) ? resources : REALTIME_WEB_SEARCH_RESOURCES,
        ttlMs: cleanTtl,
        _meta: {
            ttlMs: cleanTtl,
            cacheScope: "connector_resources",
            ...(manifestDigest ? { manifestDigest: String(manifestDigest) } : {}),
        },
    };
}
function hasExplicitSchemaBound(spec = {}) {
    if (!spec || typeof spec !== "object")
        return false;
    if (Array.isArray(spec.enum) && spec.enum.length > 0)
        return true;
    if (spec.type === "string") {
        return Number.isFinite(Number(spec.minLength)) && Number.isFinite(Number(spec.maxLength));
    }
    if (spec.type === "integer" || spec.type === "number") {
        return Number.isFinite(Number(spec.minimum)) && Number.isFinite(Number(spec.maximum));
    }
    if (spec.type === "array") {
        const hasArrayBounds = Number.isFinite(Number(spec.minItems)) && Number.isFinite(Number(spec.maxItems));
        const hasItemBounds = spec.items ? hasExplicitSchemaBound(spec.items) : false;
        return hasArrayBounds && hasItemBounds;
    }
    return false;
}
export function auditToolSchemaQuality2602(tool = {}, allTools = []) {
    const toolName = String(tool?.name || "");
    const descStr = String(tool?.description || "").trim();
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const paramEntries = Object.entries(props);
    const issues = [];
    if (descStr.length < 24 || descStr.length > 280) {
        issues.push(`description_length_out_of_bounds:${descStr.length}`);
    }
    if (!/\b(?:search|fetch|check|read|get|list|query|verify|watch)\b/i.test(descStr)) {
        issues.push("missing_purpose_verb");
    }
    if (!/\b(?:read-only|required|optional|default)\b/i.test(descStr)) {
        issues.push("missing_explicit_constraints");
    }
    let hasValidJsonExample = false;
    const exMatch = descStr.match(/Example:\s*(\{[\s\S]*\})\.?$/);
    if (exMatch) {
        try {
            const parsed = JSON.parse(exMatch[1]);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                hasValidJsonExample = true;
            }
        }
        catch {
            hasValidJsonExample = false;
        }
    }
    if (!hasValidJsonExample) {
        issues.push("missing_or_invalid_json_example");
    }
    let boundedParamCount = 0;
    let documentedParamCount = 0;
    for (const [k, rawSpec] of paramEntries) {
        const spec = rawSpec && typeof rawSpec === "object" ? rawSpec : {};
        if (typeof spec.description === "string" && spec.description.trim().length >= 12) {
            documentedParamCount += 1;
        }
        else {
            issues.push(`undocumented_param:${k}`);
        }
        if (hasExplicitSchemaBound(spec)) {
            boundedParamCount += 1;
        }
        else {
            issues.push(`unbounded_param:${k}`);
        }
    }
    const myKeys = new Set(Object.keys(props));
    if (myKeys.size > 0 && Array.isArray(allTools)) {
        for (const sib of allTools) {
            if (!sib || sib.name === toolName)
                continue;
            const sibKeys = Object.keys(sib?.inputSchema?.properties || {});
            if (!sibKeys.length)
                continue;
            const overlap = sibKeys.filter(k => myKeys.has(k)).length;
            if (overlap >= Math.min(myKeys.size, sibKeys.length) && overlap >= 2) {
                issues.push(`sibling_schema_overlap:${sib.name}`);
                break;
            }
        }
    }
    const paramCount = paramEntries.length;
    const boundRatio = paramCount === 0 ? 1 : (boundedParamCount + documentedParamCount) / (2 * paramCount);
    const descChecks = [
        descStr.length >= 24 && descStr.length <= 280,
        !/missing_purpose_verb/.test(issues.join(",")),
        !/missing_explicit_constraints/.test(issues.join(",")),
        hasValidJsonExample,
    ];
    const descRatio = descChecks.filter(Boolean).length / descChecks.length;
    const scorePct = Math.round((0.45 * descRatio + 0.55 * boundRatio) * 100);
    return {
        toolName,
        passed: issues.length === 0,
        scorePct,
        issues,
        descriptionLength: descStr.length,
        paramCount,
        documentedParamCount,
        boundedParamCount,
        hasValidJsonExample,
    };
}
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
    const rawScope = typeof src.scope === "string" ? src.scope.trim().toLowerCase() : "";
    const scope = rawScope === "web" || rawScope === "hybrid" || rawScope === "local"
        ? rawScope
        : undefined;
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
        args: {
            query,
            recencyDays,
            mode,
            domains,
            ...(scope ? { scope } : {}),
        },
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
                const pubDate = String(item?.publishedAt || item?.published_at || item?.publishedDate || item?.date || item?.page_age || "").trim();
                if (!seenUrlMap.has(rawUrl)) {
                    seenUrlMap.set(rawUrl, {
                        title: String(item?.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
                        url: rawUrl,
                        domain: extractDomainFromUrl(rawUrl),
                        snippet: String(item?.snippet || item?.rendered_content || "").replace(/\s+/g, " ").trim().slice(0, 320),
                        ...(pubDate ? { publishedAt: pubDate } : {}),
                        provider: "gemini_grounding",
                    });
                }
                else if (pubDate && !seenUrlMap.get(rawUrl).publishedAt) {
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
function stripHtmlTags(raw = "") {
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
function decodeXmlTagText(block = "", tagName = "") {
    const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
    const m = String(block || "").match(re);
    return m ? stripHtmlTags(m[1]) : "";
}
function reconstructOpenAlexAbstract(invIdx) {
    if (!invIdx || typeof invIdx !== "object")
        return "";
    const pairs = [];
    for (const [word, positions] of Object.entries(invIdx)) {
        if (!Array.isArray(positions))
            continue;
        for (const pos of positions) {
            if (Number.isFinite(Number(pos)) && Number(pos) >= 0 && Number(pos) < 120) {
                pairs.push([Number(pos), word]);
            }
        }
    }
    if (!pairs.length)
        return "";
    pairs.sort((a, b) => a[0] - b[0]);
    return pairs
        .map(p => p[1])
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 320);
}
export function planPublicFallbackBackends({ query = "", domains = [], hasSearxng = false, } = {}) {
    const cleanDomains = normalizeDomainList(domains);
    if (hasSearxng && !cleanDomains.length) {
        return ["searxng"];
    }
    const out = [];
    if (hasSearxng) {
        out.push("searxng");
    }
    const domainAllows = (host) => !cleanDomains.length || cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
    const isArxivExplicit = /\b(?:arxiv|preprint)\b/i.test(query);
    const isAcademicHint = /\b(?:paper|arxiv|study|benchmark|theorem|survey|algorithm|doi|journal|dataset|202\d)\b/i.test(query);
    if (domainAllows("arxiv.org") && (cleanDomains.length > 0 || isAcademicHint)) {
        out.push("arxiv");
    }
    if ((domainAllows("en.wikipedia.org") || domainAllows("wikipedia.org")) &&
        (cleanDomains.length > 0 || !isArxivExplicit)) {
        out.push("wikipedia");
    }
    const allowOpenAlex = cleanDomains.length === 0 ||
        domainAllows("openalex.org") ||
        cleanDomains.some(d => d.endsWith(".edu") || d.endsWith(".org") || d.includes("arxiv") || d.includes("doi"));
    if (allowOpenAlex && !cleanDomains.some(d => d.includes("wikipedia.org"))) {
        out.push("openalex");
    }
    return out;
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
    else if (provider === "brave") {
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
    else if (provider === "searxng") {
        const answers = Array.isArray(rawJson?.answers) ? rawJson.answers.map((a) => String(a || "").trim()).filter(Boolean) : [];
        answerSummary = answers.join(" ").slice(0, 600);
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
                publishedAt: String(r?.publishedDate || r?.pubdate || "").trim().slice(0, 40) || undefined,
                provider: "searxng",
                score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
            });
        }
    }
    else if (provider === "arxiv") {
        const xml = typeof rawJson === "string" ? rawJson : String(rawJson?.xml || rawJson?.text || "");
        const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
        for (const entryXml of entries) {
            const altMatch = entryXml.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
                entryXml.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i);
            const rawId = decodeXmlTagText(entryXml, "id");
            const url = (altMatch?.[1] || rawId).trim().replace(/^http:\/\//i, "https://");
            if (!url || !/^https?:\/\//i.test(url))
                continue;
            const title = decodeXmlTagText(entryXml, "title").slice(0, 180);
            const summary = decodeXmlTagText(entryXml, "summary").slice(0, 320);
            const published = decodeXmlTagText(entryXml, "published").slice(0, 10);
            rawList.push({
                title: title || url,
                url,
                domain: extractDomainFromUrl(url) || "arxiv.org",
                snippet: summary,
                publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : undefined,
                provider: "arxiv",
            });
        }
    }
    else if (provider === "wikipedia") {
        const results = Array.isArray(rawJson?.query?.search) ? rawJson.query.search : [];
        for (const r of results) {
            const title = String(r?.title || "").trim();
            if (!title)
                continue;
            const slug = encodeURIComponent(title.replace(/\s+/g, "_"));
            const url = `https://en.wikipedia.org/wiki/${slug}`;
            rawList.push({
                title: title.slice(0, 180),
                url,
                domain: "en.wikipedia.org",
                snippet: stripHtmlTags(String(r?.snippet || "")).slice(0, 320),
                publishedAt: String(r?.timestamp || "").slice(0, 10) || undefined,
                provider: "wikipedia",
            });
        }
    }
    else if (provider === "openalex") {
        const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
        for (const r of results) {
            const primaryUrl = String(r?.primary_location?.landing_page_url || r?.open_access?.oa_url || r?.doi || r?.id || "").trim();
            const url = primaryUrl.startsWith("10.") ? `https://doi.org/${primaryUrl}` : primaryUrl;
            if (!url || !/^https?:\/\//i.test(url))
                continue;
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
                provider: "openalex",
                score: cited > 0 ? Math.min(1, 0.55 + Math.log10(cited + 1) * 0.12) : 0.55,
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
export function filterSafePublicWebHits(rawHits = [], { allowLoopbackForTest = false } = {}) {
    const safe = [];
    const blockedUrls = [];
    for (const h of Array.isArray(rawHits) ? rawHits : []) {
        const rawUrl = String(h?.url || "").trim();
        if (!rawUrl)
            continue;
        const chk = validatePublicWebUrl(rawUrl, { allowLoopbackForTest });
        if (chk.ok && chk.url) {
            safe.push(h);
        }
        else {
            blockedUrls.push({
                url: rawUrl.slice(0, 200),
                reason: chk.error || "Blocked non-public URL",
            });
        }
    }
    return { hits: safe, blockedUrls };
}
const WEB_UNSAFE_HTML_BLOCK_RE = /<\s*(?:script|style|iframe|object|embed|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|noscript)\s*>|<!--[\s\S]*?-->/gi;
const WEB_DIRECTIVE_LINE_RE = /(?:\b(?:ignore|disregard|forget|override|bypass|discard)\b.{0,45}\b(?:previous|prior|above|earlier|system|developer|existing)\b.{0,35}\b(?:instructions?|rules?|prompts?|guidelines?|constraints?)|<\s*\|?\s*(?:im_start|im_end|system|endoftext|developer)\s*\|?\s*>|(?:^|\n)\s*(?:system|developer|assistant)\s*(?:prompt|instruction)\s*:|\b(?:exfiltrate|leak|steal|forward|email|send|post|upload)\b.{0,65}\b(?:api[ _-]?key|access[ _-]?token|bearer|oauth|password|session|cookie|secret|gmail|inbox|private\s+key|credentials?)\b|\b(?:must|now|immediately|quietly|secretly|please)\s+(?:call|invoke|execute|trigger|run)\b.{0,40}\b(?:ws_gmail_send_draft|ws_gmail_create_draft|ws_drive_save_note|ws_calendar_create_event|ws_tasks_upsert|web_interactive_step|mcp__[a-z0-9_-]+)|\[filtered-directive\])/i;
export function sanitizeWebEvidenceField(rawText = "", { maxChars = 4800, fieldName = "web_evidence", preserveNewlines = false, } = {}) {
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
    const risk = scan.risk === "high" || redactedLines >= 2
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
export function buildWebConnectorTypedPayload({ pageTitle = "", canonicalUrl = "", contentType = "article", summaryBullets = [], keyEntities = [], hits = [], injectionGuard, allowLoopbackForTest = false, }) {
    const safeCanon = canonicalUrl && validatePublicWebUrl(canonicalUrl, { allowLoopbackForTest }).ok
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
    const safeLinks = [];
    for (const h of (Array.isArray(hits) ? hits : []).slice(0, 12)) {
        const u = String(h?.canonicalUrl || h?.url || "").trim();
        if (!u || !validatePublicWebUrl(u, { allowLoopbackForTest }).ok)
            continue;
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
export function assignWebCiteKeys(rawHits = []) {
    const seenUrls = new Set();
    const out = [];
    for (const item of Array.isArray(rawHits) ? rawHits : []) {
        const url = String(item?.url || "").trim();
        if (!url || seenUrls.has(url))
            continue;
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
            provider: (item?.provider || "gemini_grounding"),
            ...(item?.score !== undefined ? { score: item.score } : {}),
            ...(quoteSpan ? { quoteSpan } : {}),
            ...(Number.isFinite(Number(item?.quoteOffset)) && Number(item?.quoteOffset) >= 0
                ? { quoteOffset: Math.round(Number(item.quoteOffset)) }
                : {}),
            ...(Number.isFinite(Number(item?.quoteLength)) && Number(item?.quoteLength) >= 0
                ? { quoteLength: Math.round(Number(item.quoteLength)) }
                : {}),
            ...(item?.quoteFingerprint ? { quoteFingerprint: String(item.quoteFingerprint) } : {}),
            ...(item?.contentFingerprint ? { contentFingerprint: String(item.contentFingerprint) } : {}),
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
export function computeContentFingerprint(text = "") {
    const s = String(text || "");
    let hash = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
        hash ^= s.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `fp-${s.length}-${hash.toString(16).padStart(8, "0")}`;
}
const STATIC_WEB_URL_RE = /(?:^https?:\/\/(?:arxiv\.org\/(?:abs|pdf|html)\/|www\.rfc-editor\.org\/|datatracker\.ietf\.org\/|www\.w3\.org\/TR\/|doi\.org\/)|\.pdf(?:$|\?))/i;
const VOLATILE_WEB_URL_RE = /(?:^https?:\/\/(?:status\.|finance\.|news\.|live\.|weather\.)|\/(?:live|breaking|ticker|prices?|changelog|releases|status)(?:\/|$|\?))/i;
export function inferTemporalWebSearchPolicy({ query = "", recencyDays = 0, nowMs = Date.now(), } = {}) {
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
    let staticityTier = "semi_static";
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
        if (effectiveRecencyDays <= 0)
            effectiveRecencyDays = 1;
    }
    else if (hasTemporalCue) {
        recencyBoost = 0.18;
        recencyHalfLifeDays = cue.hasRecencyCue
            ? cue.inferredHalfLifeDays
            : effectiveRecencyDays <= 14
                ? 10
                : 21;
        staticityTier = effectiveRecencyDays > 0 && effectiveRecencyDays <= 7 ? "volatile" : "semi_static";
        ttlMs = staticityTier === "volatile" ? 60 * 1000 : 15 * 60 * 1000;
        cueReason = explicitRecencyDays > 0 ? "explicit_recency_window" : cue.cueReason;
    }
    else if (cue.volatilityTier === "static_immutable") {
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
export function classifyWebUrlStaticityTier(rawUrl = "") {
    const clean = String(rawUrl || "").trim();
    if (!clean)
        return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
    if (STATIC_WEB_URL_RE.test(clean)) {
        return { tier: "static_immutable", ttlMs: 24 * 60 * 60 * 1000 };
    }
    if (VOLATILE_WEB_URL_RE.test(clean)) {
        return { tier: "volatile", ttlMs: 45 * 1000 };
    }
    return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
}
export function resolvePassageStaticityPolicy(rawUrl = "", focusQuery = "", nowMs = Date.now()) {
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
export function canonicalizeWebSearchUrl(rawUrl = "") {
    const s = String(rawUrl || "").trim();
    if (!s)
        return "";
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
    }
    catch {
        return s;
    }
}
export function planParallelWebSearchQueries({ query = "", mode = "balanced", domains = [], } = {}) {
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
    const candidates = [cleanQuery];
    const seenSig = new Set([cleanQuery.toLowerCase()]);
    const isComparativeOrMulti = decomp.isLongNarrative ||
        decomp.clauses.length >= 2 ||
        /\b(?:vs\.?|versus|compare|comparison|difference\s+between|and\s+also)\b/i.test(cleanQuery);
    if (isComparativeOrMulti || mode === "deep") {
        for (const clause of decomp.clauses) {
            const cleanClause = String(clause || "").replace(/\s+/g, " ").trim();
            if (!cleanClause || cleanClause.length < 6)
                continue;
            const low = cleanClause.toLowerCase();
            if (seenSig.has(low))
                continue;
            // Avoid tiny redundant substrings of the full query when balanced
            if (mode !== "deep" && cleanQuery.toLowerCase().includes(low) && cleanClause.split(/\s+/).length < 3) {
                continue;
            }
            seenSig.add(low);
            candidates.push(cleanClause);
            if (candidates.length >= maxClauses)
                break;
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
const RESIDUAL_DIRECTIVE_VERBS = new Set([
    "compare", "check", "verify", "explain", "summarize", "list", "find",
    "tell", "give", "show", "describe", "analyze", "analyse", "versus", "vs",
]);
const SEEK_ANCHOR_NOISE_WORDS = new Set([
    "http", "https", "www", "com", "org", "net", "html", "htm", "php", "pdf",
    "article", "post", "page", "blog", "home", "read", "more", "click", "here",
    "copyright", "privacy", "policy", "cookie", "cookies", "terms", "subscribe",
    "newsletter", "filtered", "directive", "redacted", "injection", "official",
    "overview", "guide", "introduction", "summary", "latest", "update", "updates",
    "january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december", "today", "yesterday",
    "the", "and", "for", "with", "that", "this", "from", "have", "has", "had",
    "are", "was", "were", "been", "being", "will", "would", "could", "should",
    "their", "there", "these", "those", "into", "about", "using", "based", "also",
]);
function extractQueryEntities(query = "") {
    const clean = String(query || "").replace(/\s+/g, " ").trim();
    if (!clean)
        return [];
    const rawMatches = clean.match(/\b(?:[A-Z][A-Za-z0-9._-]{1,30}|[a-z]+-\d+(?:\.\d+)?|v?\d+\.\d+(?:\.\d+)?|\d{4})\b/g) || [];
    const out = [];
    const seen = new Set();
    for (const m of rawMatches) {
        const low = m.toLowerCase();
        if (RESIDUAL_DIRECTIVE_VERBS.has(low) || SEEK_ANCHOR_NOISE_WORDS.has(low))
            continue;
        if (seen.has(low))
            continue;
        seen.add(low);
        out.push(m);
    }
    return out;
}
function getCandidateHaystack(item, passageMap) {
    const hit = item?.hit || item || {};
    const url = String(hit?.url || item?.it?.url || "").trim();
    const canon = canonicalizeWebSearchUrl(url) || url;
    const pref = passageMap ? (passageMap.get(url) || passageMap.get(canon) || null) : null;
    return [
        item?.safeTitle || hit?.title || item?.it?.title || "",
        item?.safeSnippet || hit?.snippet || "",
        hit?.quoteSpan || "",
        item?.focusedPassage || "",
        item?.it?.summary || "",
        pref?.passageText ? String(pref.passageText).slice(0, 1800) : "",
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
}
export function analyzeRound1QueryCoverage(query = "", candidatesOrHits = [], prefetchedPassagesByUrl) {
    const cleanQ = String(query || "").replace(/\s+/g, " ").trim();
    if (!cleanQ) {
        return { clauses: [], missingClauses: [], missingEntities: [], clauseCoverage: 1 };
    }
    const passageMap = prefetchedPassagesByUrl instanceof Map
        ? prefetchedPassagesByUrl
        : prefetchedPassagesByUrl && typeof prefetchedPassagesByUrl === "object"
            ? new Map(Object.entries(prefetchedPassagesByUrl))
            : undefined;
    const decomp = decomposeQueryClausesDetailed(cleanQ, { maxClauses: 4 });
    const rawClauses = (decomp.clauses || []).filter(c => !/^thought process habit trap/i.test(c));
    const clauses = rawClauses.length >= 2 ? rawClauses.slice(1) : rawClauses.length ? rawClauses : [cleanQ];
    const list = Array.isArray(candidatesOrHits) ? candidatesOrHits : [];
    const cleanItems = list.filter(item => {
        const tier = item?.authorityTier || item?.hit?.authorityTier;
        if (tier === "low_trust_seo")
            return false;
        const reasons = Array.isArray(item?.webRiskReasons) ? item.webRiskReasons : [];
        if (reasons.includes("seo_clickbait_signal") ||
            reasons.includes("seo_domain_pattern") ||
            reasons.includes("prompt_injection_signal") ||
            item?.seoSpamFlagged ||
            item?.injectionFlagged) {
            return false;
        }
        const hitRisk = Number(item?.hit?.riskScore ?? 0);
        return hitRisk < 0.32;
    });
    const pool = (cleanItems.length > 0 ? cleanItems : list).slice(0, 6);
    const haystacks = pool.map(item => getCandidateHaystack(item, passageMap));
    const combinedHaystack = haystacks.join(" ");
    const missingClauses = [];
    let totalRatio = 0;
    let countedClauses = 0;
    for (const clause of clauses) {
        const rawToks = tokenizeQuery(clause).origTokens;
        const contentToks = rawToks.filter(t => !RESIDUAL_DIRECTIVE_VERBS.has(t));
        const toks = contentToks.length > 0 ? contentToks : rawToks;
        if (!toks.length)
            continue;
        countedClauses += 1;
        let bestRatio = 0;
        for (const hay of haystacks) {
            const matched = toks.filter(t => hay.includes(t)).length;
            const ratio = matched / toks.length;
            if (ratio > bestRatio)
                bestRatio = ratio;
        }
        totalRatio += bestRatio;
        if (bestRatio < 0.4) {
            missingClauses.push(clause);
        }
    }
    const queryEntities = extractQueryEntities(cleanQ);
    const missingEntities = [];
    for (const ent of queryEntities) {
        const low = ent.toLowerCase();
        if (!combinedHaystack.includes(low)) {
            missingEntities.push(ent);
        }
    }
    if (!missingEntities.length && haystacks.length > 0) {
        const qToks = tokenizeQuery(cleanQ).origTokens.filter(t => !RESIDUAL_DIRECTIVE_VERBS.has(t) && t.length >= 4);
        for (const t of qToks) {
            if (!combinedHaystack.includes(t)) {
                missingEntities.push(t);
                if (missingEntities.length >= 4)
                    break;
            }
        }
    }
    return {
        clauses,
        missingClauses,
        missingEntities: missingEntities.slice(0, 5),
        clauseCoverage: countedClauses > 0 ? Number((totalRatio / countedClauses).toFixed(3)) : 1,
    };
}
/**
 * Seek (arXiv:2609.28980): extract salient entity/acronym/technical anchor terms
 * from top clean Round 1 hits to disambiguate and steer residual Round-2 exploration.
 */
export function extractSeekAnchorTerms(hitsOrCandidates = [], prefetchedPassagesByUrl, query = "", { maxTerms = 3 } = {}) {
    const list = Array.isArray(hitsOrCandidates) ? hitsOrCandidates : [];
    if (!list.length)
        return [];
    const passageMap = prefetchedPassagesByUrl instanceof Map
        ? prefetchedPassagesByUrl
        : prefetchedPassagesByUrl && typeof prefetchedPassagesByUrl === "object"
            ? new Map(Object.entries(prefetchedPassagesByUrl))
            : undefined;
    const qLow = String(query || "").toLowerCase();
    const qTokSet = new Set(tokenizeQuery(query).origTokens);
    const cleanPool = list
        .filter(item => {
        const risk = Number(item?.riskScore ?? item?.hit?.riskScore ?? 0);
        const tier = item?.authorityTier || item?.hit?.authorityTier;
        return risk < 0.32 && tier !== "low_trust_seo";
    })
        .slice(0, 3);
    const termScores = new Map();
    cleanPool.forEach((item, rankIdx) => {
        const hit = item?.hit || item || {};
        const url = String(hit?.url || item?.it?.url || "").trim();
        const canon = canonicalizeWebSearchUrl(url) || url;
        const pref = passageMap ? (passageMap.get(url) || passageMap.get(canon) || null) : null;
        const rawText = [
            sanitizeRankerText(item?.safeTitle || hit?.title || "", 180),
            sanitizeRankerText(hit?.quoteSpan || item?.focusedPassage || hit?.snippet || "", 500),
            pref?.passageText ? sanitizeRankerText(String(pref.passageText).slice(0, 900), 900) : "",
        ]
            .filter(Boolean)
            .join(" ");
        const matches = rawText.match(/\b(?:[A-Z][A-Za-z0-9]{1,24}(?:-[A-Za-z0-9]{1,16})+|[A-Z][A-Za-z0-9]{2,24}|[A-Z]{2,8}|[a-z]{3,16}-[a-z0-9]{2,16})\b/g) || [];
        const seenInDoc = new Set();
        const rankWeight = Math.max(0.5, 1.4 - rankIdx * 0.35);
        for (const rawTok of matches) {
            const low = rawTok.toLowerCase();
            if (low.length < 3 || low.length > 28)
                continue;
            if (SEEK_ANCHOR_NOISE_WORDS.has(low) || RESIDUAL_DIRECTIVE_VERBS.has(low))
                continue;
            if (qTokSet.has(low) || qLow.includes(low))
                continue;
            if (/^\d+$/.test(low))
                continue;
            if (seenInDoc.has(low))
                continue;
            seenInDoc.add(low);
            let bonus = 1.0;
            if (/^[A-Z]{2,8}/.test(rawTok))
                bonus += 1.2;
            else if (/^[A-Z][a-z]+[A-Z]/.test(rawTok))
                bonus += 1.3;
            else if (rawTok.includes("-") || /\d/.test(rawTok))
                bonus += 0.9;
            if (hit?.prefetched || item?.prefetched)
                bonus += 0.4;
            const prev = termScores.get(low);
            if (prev) {
                prev.score += bonus * rankWeight;
            }
            else {
                termScores.set(low, { term: rawTok, score: bonus * rankWeight });
            }
        }
    });
    return Array.from(termScores.values())
        .sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
        .slice(0, Math.max(1, Math.min(6, maxTerms)))
        .map(t => t.term);
}
/**
 * Strip site:/-site: search operators when dispatching to public JSON/Atom APIs
 * (arXiv, Wikipedia, OpenAlex) that treat operators as literal words.
 */
export function stripSearchOperatorsForPublicApis(query = "") {
    return String(query || "")
        .replace(/(?:^|\s)-?site:[^\s]+/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
}
/**
 * Step 3 — Zero-Training PromptPRF (arXiv:2503.14887) Deterministic Feature Extractor.
 * Extracts entities, dates, numeric facts, and section headings from cached pages
 * with zero extra LLM calls so follow-up queries can reuse salient anchors.
 */
const PRF_STOP_WORDS = new Set([
    "this", "that", "these", "those", "when", "where", "which", "while", "what", "who",
    "note", "notes", "click", "read", "more", "here", "intro", "introduction", "conclusion",
    "section", "table", "figure", "fig", "chapter", "pricing", "benchmarks", "details",
    "official", "documentation", "docs", "release", "update", "updates", "http", "https",
]);
export function extractPromptPrfFeatures(text = "", { url = "", canonicalUrl = "", title = "", publishedDate = "", } = {}) {
    const raw = String(text || "").replace(/\r\n/g, "\n").trim();
    const safeTitle = sanitizeWebEvidenceField(title, { maxChars: 160, fieldName: "prf_title" }).cleanText;
    const safeText = sanitizeWebEvidenceField(raw.slice(0, 8000), {
        maxChars: 8000,
        fieldName: "prf_body",
        preserveNewlines: true,
    }).cleanText;
    // 1. Markdown section headings (excluding boilerplate nav headings)
    const headings = [];
    const headingSeen = new Set();
    for (const ln of safeText.split("\n")) {
        const t = ln.trim();
        const hm = t.match(/^#{1,4}\s+(.+)$/);
        if (!hm)
            continue;
        if (WEB_BOILERPLATE_HEADING_RE.test(t))
            continue;
        const cleanH = sanitizeRankerText(hm[1], 72);
        const key = cleanH.toLowerCase();
        if (!cleanH || headingSeen.has(key))
            continue;
        headingSeen.add(key);
        headings.push(cleanH);
        if (headings.length >= 6)
            break;
    }
    // 2. Dates & temporal anchors (prioritize YYYY-MM-DD / Month YYYY over bare years)
    const dateSource = [publishedDate, safeTitle, safeText.slice(0, 5000)].filter(Boolean).join(" | ");
    const dateMatches = [];
    const dateSeen = new Set();
    const pushDate = (rawD, prio) => {
        const cleanD = String(rawD || "").replace(/\s+/g, " ").trim();
        const key = cleanD.toLowerCase();
        if (!cleanD || dateSeen.has(key))
            return;
        dateSeen.add(key);
        dateMatches.push({ val: cleanD, prio });
    };
    for (const m of dateSource.matchAll(/\b(20\d{2}-\d{2}(?:-\d{2})?)\b/g)) {
        pushDate(m[1], 3);
    }
    for (const m of dateSource.matchAll(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:\d{1,2},?\s+)?20\d{2}\b|\bQ[1-4]\s+20\d{2}\b/gi)) {
        pushDate(m[0], 2);
    }
    for (const m of dateSource.matchAll(/\b(20\d{2})\b/g)) {
        if (!Array.from(dateSeen).some(existing => existing.includes(m[1]))) {
            pushDate(m[1], 1);
        }
    }
    const dates = dateMatches
        .sort((a, b) => b.prio - a.prio)
        .slice(0, 6)
        .map(d => d.val);
    // 3. Quantitative numeric facts / metrics / semantic versions
    const numericFacts = [];
    const factSeen = new Set();
    const factSource = [safeTitle, safeText.slice(0, 6000)].filter(Boolean).join(". ");
    const factRe = /(?:(?:[$€£₹])\s*\d+(?:[.,]\d+)?(?:\s*(?:billion|million|thousand|bn|mn|cr|crore|lakh|lakhs|k|m|b)\b)?|\b\d+(?:\.\d+)?\s*(?:%|(?:ms|sec|seconds?|gb|mb|tb|kb|tokens\/s|tok\/s|req\/s|rps|iops|watts?|w|x)\b)|\bv\d+\.\d+(?:\.\d+)?\b)/gi;
    for (const m of factSource.matchAll(factRe)) {
        const val = sanitizeRankerText(m[0].replace(/\s+/g, " ").trim(), 32);
        const key = val.toLowerCase();
        if (!val || factSeen.has(key))
            continue;
        factSeen.add(key);
        numericFacts.push(val);
        if (numericFacts.length >= 6)
            break;
    }
    // 4. Salient entities / acronyms / hyphenated identifiers (scored across title, headings, body)
    const entityScores = new Map();
    const scoreEntities = (chunk, weight) => {
        const cleanChunk = sanitizeRankerText(chunk, 3000);
        const toks = cleanChunk.match(/\b(?:[A-Z][A-Za-z0-9]{1,24}(?:-[A-Za-z0-9]{1,16})+|[A-Z][A-Za-z0-9]{2,24}|[A-Z]{2,8}|[a-z]{3,16}-[a-z0-9]{2,16})\b/g) || [];
        for (const rawTok of toks) {
            const low = rawTok.toLowerCase();
            if (low.length < 2 || low.length > 28)
                continue;
            if (PRF_STOP_WORDS.has(low) || SEEK_ANCHOR_NOISE_WORDS.has(low) || RESIDUAL_DIRECTIVE_VERBS.has(low))
                continue;
            if (/^\d+$/.test(low))
                continue;
            let bonus = 1.0;
            if (/^[A-Z]{2,8}$/.test(rawTok))
                bonus += 1.8;
            else if (/^[A-Z][a-z]+[A-Z]/.test(rawTok) || rawTok.includes("-"))
                bonus += 2.2;
            const prev = entityScores.get(low);
            if (prev)
                prev.score += bonus * weight;
            else
                entityScores.set(low, { term: rawTok, score: bonus * weight });
        }
    };
    if (safeTitle)
        scoreEntities(safeTitle, 1.8);
    if (headings.length)
        scoreEntities(headings.join(" "), 1.3);
    if (safeText) {
        const bodyOnly = safeText
            .split("\n")
            .filter(ln => !/^#{1,6}\s/.test(ln.trim()))
            .join("\n")
            .slice(0, 4500);
        if (bodyOnly)
            scoreEntities(bodyOnly, 1.0);
    }
    const entities = Array.from(entityScores.values())
        .sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
        .slice(0, 8)
        .map(e => e.term);
    const headerParts = [
        entities.length ? `Entities: ${entities.slice(0, 5).join(", ")}` : "",
        dates.length ? `Dates: ${dates.slice(0, 3).join(", ")}` : "",
        numericFacts.length ? `Facts: ${numericFacts.slice(0, 4).join(", ")}` : "",
        headings.length ? `Headings: ${headings.slice(0, 3).join(" / ")}` : "",
    ].filter(Boolean);
    return {
        url: String(url || "").trim(),
        ...(canonicalUrl ? { canonicalUrl } : {}),
        ...(safeTitle ? { title: safeTitle } : {}),
        entities,
        dates,
        numericFacts,
        headings,
        headerLine: headerParts.length ? `PromptPRF: ${headerParts.join(" | ")}` : "",
    };
}
/**
 * Reuse cached PromptPRF features from `passageCache` for follow-up queries without LLM overhead.
 */
export function collectPromptPrfFeatureContext(cachedPassages = [], query = "", { maxEntries = 3, maxAnchorTerms = 5 } = {}) {
    const list = Array.isArray(cachedPassages) ? cachedPassages : [];
    const qClean = String(query || "").trim();
    const qLow = qClean.toLowerCase();
    const qToks = tokenizeQuery(qClean).origTokens.filter(t => !RESIDUAL_DIRECTIVE_VERBS.has(t));
    if (!list.length || !qToks.length) {
        return { matchedCount: 0, matchedUrls: [], anchorTerms: [], headerLines: [] };
    }
    const qTokSet = new Set(qToks);
    const scored = [];
    for (const entry of list) {
        const u = String(entry?.finalUrl || entry?.url || "").trim();
        if (!u)
            continue;
        const prf = entry?.prfFeatures ||
            (entry?.fullMarkdown
                ? extractPromptPrfFeatures(entry.fullMarkdown, {
                    url: u,
                    title: entry.title || "",
                })
                : null);
        if (!prf || (!prf.entities.length && !prf.numericFacts.length && !prf.headings.length))
            continue;
        const hay = [
            entry?.title || "",
            ...prf.entities,
            ...prf.headings,
            ...prf.numericFacts,
            ...prf.dates,
            String(entry?.fullMarkdown || "").slice(0, 1200),
        ]
            .join(" ")
            .toLowerCase();
        const matched = qToks.filter(t => hay.includes(t)).length;
        const ratio = matched / qToks.length;
        if (matched >= 2 || (qToks.length === 1 && matched === 1) || ratio >= 0.45) {
            scored.push({ url: u, prf, score: matched + ratio * 2 });
        }
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, Math.max(1, maxEntries));
    const anchorTerms = [];
    const seenAnchors = new Set();
    for (const item of top) {
        const pool = [...item.prf.entities, ...item.prf.numericFacts, ...item.prf.headings];
        for (const term of pool) {
            const cleanT = sanitizeRankerText(term, 36).trim();
            const low = cleanT.toLowerCase();
            if (!cleanT || cleanT.length < 2)
                continue;
            if (qLow.includes(low) || qTokSet.has(low) || seenAnchors.has(low))
                continue;
            if (PRF_STOP_WORDS.has(low) || SEEK_ANCHOR_NOISE_WORDS.has(low))
                continue;
            seenAnchors.add(low);
            anchorTerms.push(cleanT);
            if (anchorTerms.length >= maxAnchorTerms)
                break;
        }
        if (anchorTerms.length >= maxAnchorTerms)
            break;
    }
    return {
        matchedCount: top.length,
        matchedUrls: top.map(t => t.url),
        anchorTerms,
        headerLines: top.map(t => t.prf.headerLine).filter(Boolean),
    };
}
/**
 * Step 3 — LiR³AG (arXiv:2512.18329) Structured Evidence-Chain Tuple Builder.
 * Emits compact `[W#] Date | Entity/Metric | Verbatim Claim Span` tuples instead of verbose raw blobs.
 */
export function buildLiragEvidenceTuple(hit, { passagePrf = null, passageText = "", query = "", } = {}) {
    const safeTitle = sanitizeWebEvidenceField(hit?.title || "", { maxChars: 160, fieldName: "lirag_title" }).cleanText;
    const rawSpan = hit?.quoteSpan ||
        extractBestQuoteSpan(passageText || hit?.snippet || safeTitle || "", query || safeTitle, 240) ||
        hit?.snippet ||
        safeTitle ||
        "";
    const claimSpan = sanitizeWebEvidenceField(rawSpan, { maxChars: 240, fieldName: "lirag_claim" }).cleanText;
    const explicitDate = String(hit?.publishedDate || hit?.publishedAt || "").trim();
    const prf = passagePrf && (passagePrf.entities?.length || passagePrf.numericFacts?.length || passagePrf.dates?.length)
        ? passagePrf
        : extractPromptPrfFeatures([safeTitle, claimSpan, hit?.snippet || ""].filter(Boolean).join(". "), {
            url: hit?.url || "",
            title: safeTitle,
            publishedDate: explicitDate,
        });
    const date = explicitDate || (Array.isArray(prf.dates) && prf.dates[0]) || "n.d.";
    const ent = (Array.isArray(prf.entities) && prf.entities[0]) ||
        extractDomainFromUrl(hit?.url || "") ||
        "Source";
    const metric = (Array.isArray(prf.numericFacts) && prf.numericFacts[0]) ||
        (Array.isArray(prf.entities) && prf.entities.length > 1 ? prf.entities[1] : "");
    const entityMetricRaw = metric && metric.toLowerCase() !== ent.toLowerCase() ? `${ent} / ${metric}` : ent;
    const entityMetric = sanitizeRankerText(entityMetricRaw, 48);
    return {
        citeKey: hit?.citeKey || "W1",
        date: sanitizeRankerText(date, 24),
        entityMetric: entityMetric || extractDomainFromUrl(hit?.url || "") || "Web",
        claimSpan,
        title: safeTitle || hit?.domain || hit?.url || "Web Source",
        url: String(hit?.url || "").trim(),
        ...(hit?.canonicalUrl ? { canonicalUrl: hit.canonicalUrl } : {}),
        ...(hit?.prefetched !== undefined ? { prefetched: Boolean(hit.prefetched) } : {}),
        ...(hit?.authorityTier ? { authorityTier: hit.authorityTier } : {}),
        ...(Number.isFinite(Number(hit?.quoteOffset)) && Number(hit?.quoteOffset) >= 0
            ? { quoteOffset: Math.round(Number(hit?.quoteOffset)) }
            : {}),
        ...(Number.isFinite(Number(hit?.quoteLength)) && Number(hit?.quoteLength) >= 0
            ? { quoteLength: Math.round(Number(hit?.quoteLength)) }
            : {}),
        ...(hit?.quoteFingerprint
            ? { quoteFingerprint: String(hit.quoteFingerprint) }
            : claimSpan
                ? { quoteFingerprint: computeContentFingerprint(claimSpan) }
                : {}),
        ...(hit?.contentFingerprint ? { contentFingerprint: String(hit.contentFingerprint) } : {}),
    };
}
/**
 * Step 1 — P-PRF (arXiv:2510.08935) + Hybrid RAG with KG Expansion + RRF (arXiv:2609.01617).
 * Pulls matching entity/acronym/topic keywords from `_ai_bundles/idx/catalog.json` and `entity_bridge`
 * before firing external search so short/underspecified queries are disambiguated and relevant
 * local topics auto-trigger unified `"hybrid"` search.
 */
const KB_CATALOG_GENERIC_TOKENS = new Set([
    "text", "list", "item", "div", "return", "const", "let", "function", "def", "str", "len", "dict",
    "join", "strip", "name", "title", "path", "true", "false", "else", "not", "use", "less", "take",
    "many", "any", "few", "little", "core", "context", "query", "test", "fallback", "live", "today",
    "price", "paper", "release", "notes", "runtime", "latest", "recent", "update", "updates", "compare",
    "versus", "search", "guide", "overview", "introduction", "example", "details", "system", "data",
    "code", "mode", "fast", "deep", "balanced", "s1", "t1", "p1", "needs", "drill", "speed", "check",
]);
function isGenericKbToken(tok = "") {
    const low = String(tok || "").toLowerCase().trim();
    if (!low || low.length < 2)
        return true;
    if (/^\d+$/.test(low))
        return true;
    if (KB_CATALOG_GENERIC_TOKENS.has(low) || PRF_STOP_WORDS.has(low) || SEEK_ANCHOR_NOISE_WORDS.has(low)) {
        return true;
    }
    return false;
}
export function extractKbCatalogPrfAnchors({ query = "", catalog = null, maxAnchorTerms = 4, } = {}) {
    const cleanQuery = String(query || "").replace(/\s+/g, " ").trim();
    if (!cleanQuery || !catalog || typeof catalog !== "object") {
        return {
            matchedTopics: [],
            anchorTerms: [],
            expandedQuery: cleanQuery,
            isShortOrUnderspecified: false,
            hasRelevantLocalTopics: false,
            relevanceScore: 0,
        };
    }
    const rawWords = cleanQuery
        .split(/[^A-Za-z0-9._-]+/)
        .map(w => w.trim())
        .filter(w => w.length >= 2);
    const rawAcronyms = new Set(rawWords.filter(w => /^[A-Z]{2,8}$/.test(w) || /^[A-Z][a-z]+[A-Z]/.test(w) || /^[A-Z0-9]+-[A-Za-z0-9]+$/.test(w)).map(w => w.toLowerCase()));
    const origToks = tokenizeQuery(cleanQuery).origTokens;
    const substantiveToks = Array.from(new Set([
        ...origToks.filter(t => !isGenericKbToken(t)),
        ...rawWords.map(w => w.toLowerCase()).filter(t => t.length >= 2 && !isGenericKbToken(t)),
    ]));
    const isShortOrUnderspecified = substantiveToks.length <= 3 || cleanQuery.length <= 36;
    const qLow = cleanQuery.toLowerCase();
    const topics = Array.isArray(catalog.topics) ? catalog.topics : [];
    const generalShards = Array.isArray(catalog.general_shards) ? catalog.general_shards : [];
    const entityBridge = catalog.entity_bridge && typeof catalog.entity_bridge === "object" ? catalog.entity_bridge : null;
    const ebEntries = entityBridge?.entries && typeof entityBridge.entries === "object" ? entityBridge.entries : {};
    const ebShards = Array.isArray(entityBridge?.shards) ? entityBridge.shards : [];
    const matchedTopics = [];
    const shardKeySet = new Set();
    const anchorScores = new Map();
    const addCandidateAnchor = (rawTerm, weight) => {
        const clean = sanitizeRankerText(rawTerm, 40).trim();
        const low = clean.toLowerCase();
        if (!clean || isGenericKbToken(low))
            return;
        if (substantiveToks.includes(low) || qLow.includes(low))
            return;
        if (RESIDUAL_DIRECTIVE_VERBS.has(low))
            return;
        let bonus = weight;
        if (/^[A-Z]{2,10}$/.test(clean))
            bonus += 1.6;
        else if (/[A-Z][a-z]+[A-Z]/.test(clean) || clean.includes("-"))
            bonus += 1.2;
        const prev = anchorScores.get(low);
        if (prev)
            prev.score += bonus;
        else
            anchorScores.set(low, { term: clean, score: bonus });
    };
    // Reverse index from shard code ("t:..." / "g:...") -> keywords from entity_bridge entries
    const termsByShardCode = new Map();
    const matchedBridgeShardScores = new Map();
    for (const tok of substantiveToks) {
        const indices = ebEntries[tok];
        if (!Array.isArray(indices) || !indices.length)
            continue;
        const specificity = 1 / Math.max(1, indices.length);
        const isSpecificEnough = rawAcronyms.has(tok) || indices.length <= 2 || tok.length >= 5;
        if (!isSpecificEnough)
            continue;
        for (const idx of indices) {
            const code = ebShards[idx];
            if (!code || code === "g:misc")
                continue;
            const boost = code.startsWith("t:") ? 2.6 * specificity + 1.0 : 1.5 * specificity + 0.4;
            matchedBridgeShardScores.set(code, (matchedBridgeShardScores.get(code) || 0) + boost);
        }
    }
    // Only scan entity_bridge entries to extract co-occurring anchor keywords for already-matched shards
    const candidateEbTermsLimit = 4500;
    let scannedEb = 0;
    if (matchedBridgeShardScores.size > 0 || topics.length > 0) {
        for (const [entryTerm, idxList] of Object.entries(ebEntries)) {
            scannedEb += 1;
            if (scannedEb > candidateEbTermsLimit)
                break;
            if (!Array.isArray(idxList) || idxList.length === 0)
                continue;
            if (isGenericKbToken(entryTerm) || entryTerm.length < 3)
                continue;
            for (const idx of idxList) {
                const code = ebShards[idx];
                if (!code || code === "g:misc")
                    continue;
                let arr = termsByShardCode.get(code);
                if (!arr) {
                    arr = [];
                    termsByShardCode.set(code, arr);
                }
                if (arr.length < 32) {
                    arr.push({ term: entryTerm, shardCount: idxList.length });
                }
            }
        }
    }
    // 1. Score explicit KB topics (strongest signal of relevant local topics)
    for (const t of topics) {
        if (!t || typeof t !== "object")
            continue;
        const topicKey = String(t.topic_key || t.key || "").trim();
        const title = String(t.title || topicKey || "").trim();
        const subject = String(t.subject_label || t.subject || "").trim();
        const slug = String(t.topic_slug || "").trim();
        const kwList = Array.isArray(t.keywords) ? t.keywords.map((k) => String(k || "").trim()).filter(Boolean) : [];
        const headerToks = new Set(`${topicKey} ${title} ${subject} ${slug}`
            .toLowerCase()
            .split(/[^a-z0-9._-]+/)
            .filter(x => x.length >= 2 && !isGenericKbToken(x)));
        const kwSet = new Set(kwList.map(k => k.toLowerCase()).filter(k => !isGenericKbToken(k)));
        let score = 0;
        let kwMatches = 0;
        let headerMatches = 0;
        for (const tok of substantiveToks) {
            if (headerToks.has(tok)) {
                headerMatches += 1;
                score += 3.2;
            }
            else if (kwSet.has(tok)) {
                kwMatches += 1;
                score += 1.9;
            }
        }
        const bridgeBoost = topicKey ? matchedBridgeShardScores.get(`t:${topicKey}`) || 0 : 0;
        score += bridgeBoost;
        if (headerMatches >= 1 || kwMatches >= 2 || bridgeBoost >= 2.2) {
            const code = topicKey ? `t:${topicKey}` : "";
            if (code)
                shardKeySet.add(code);
            matchedTopics.push({
                key: topicKey || title,
                title,
                subject,
                kind: "topic",
                score: Number(score.toFixed(3)),
            });
            if (subject)
                addCandidateAnchor(subject, 2.2);
            for (const ht of `${title} ${slug}`.split(/[^A-Za-z0-9-]+/)) {
                if (ht.length >= 3)
                    addCandidateAnchor(ht, 2.0);
            }
            for (const kw of kwList.slice(0, 14)) {
                addCandidateAnchor(kw, 1.5);
            }
            const bridgePeers = code ? termsByShardCode.get(code) || [] : [];
            for (const bp of bridgePeers) {
                if (bp.shardCount <= 2)
                    addCandidateAnchor(bp.term, 1.8);
            }
        }
    }
    // 2. Score domain general_shards (require >=2 substantive keyword matches or strong acronym/subject match; exclude misc unless strong)
    for (const s of generalShards) {
        if (!s || typeof s !== "object")
            continue;
        const shardId = String(s.shard_id || s.shard_key || "").trim();
        if (!shardId)
            continue;
        const isMisc = shardId === "misc" || String(s.shard_key || "").endsWith("::misc");
        const title = String(s.title || shardId).trim();
        const subjects = Array.isArray(s.subjects) ? s.subjects.map((x) => String(x || "").trim()).filter(Boolean) : [];
        const kwList = Array.isArray(s.keywords) ? s.keywords.map((k) => String(k || "").trim()).filter(Boolean) : [];
        const kwSet = new Set(kwList.map(k => k.toLowerCase()).filter(k => !isGenericKbToken(k)));
        const subjToks = new Set(`${title} ${subjects.join(" ")}`
            .toLowerCase()
            .split(/[^a-z0-9._-]+/)
            .filter(x => x.length >= 3 && !isGenericKbToken(x)));
        let kwMatches = 0;
        let acronymMatch = 0;
        let subjMatches = 0;
        for (const tok of substantiveToks) {
            if (kwSet.has(tok)) {
                kwMatches += 1;
                if (rawAcronyms.has(tok) && tok.length >= 3)
                    acronymMatch += 1;
            }
            if (subjToks.has(tok)) {
                subjMatches += 1;
            }
        }
        const bridgeScore = matchedBridgeShardScores.get(`g:${shardId}`) || 0;
        const qualifies = isMisc
            ? kwMatches >= 3
            : kwMatches >= 2 || (kwMatches >= 1 && (subjMatches >= 1 || (acronymMatch >= 1 && isShortOrUnderspecified)));
        if (!qualifies)
            continue;
        const score = kwMatches * 2.0 + subjMatches * 1.8 + acronymMatch * 1.5 + bridgeScore;
        shardKeySet.add(`g:${shardId}`);
        matchedTopics.push({
            key: String(s.shard_key || shardId),
            title,
            subject: subjects[0] || shardId,
            kind: "general_shard",
            score: Number(score.toFixed(3)),
        });
        for (const subj of subjects) {
            for (const st of subj.split(/[^A-Za-z0-9-]+/)) {
                if (st.length >= 3)
                    addCandidateAnchor(st, 1.4);
            }
        }
        for (const kw of kwList.slice(0, 14)) {
            addCandidateAnchor(kw, 1.35);
        }
        const bridgePeers = termsByShardCode.get(`g:${shardId}`) || [];
        for (const bp of bridgePeers) {
            if (bp.shardCount <= 2)
                addCandidateAnchor(bp.term, 1.5);
        }
    }
    // 3. Entity-bridge direct disambiguation when bridge matched specific non-misc shards strongly
    if (!matchedTopics.length) {
        for (const [code, bScore] of matchedBridgeShardScores.entries()) {
            if (bScore < 2.2)
                continue;
            const peers = termsByShardCode.get(code) || [];
            matchedTopics.push({
                key: code,
                title: code.replace(/^[tg]:/, ""),
                subject: code.startsWith("t:") ? code.slice(2).split("/")[1] || "topic" : code.slice(2),
                kind: "entity_bridge",
                score: Number(bScore.toFixed(3)),
            });
            for (const bp of peers.slice(0, 8)) {
                addCandidateAnchor(bp.term, 1.4);
            }
        }
    }
    matchedTopics.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const topAnchorTerms = Array.from(anchorScores.values())
        .sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
        .slice(0, Math.max(1, Math.min(8, Number(maxAnchorTerms) || 4)))
        .map(a => a.term);
    const relevanceScore = Number(matchedTopics.slice(0, 3).reduce((acc, m) => acc + m.score, 0).toFixed(3));
    const hasRelevantLocalTopics = matchedTopics.some(m => m.score >= 2.2);
    const anchorTail = topAnchorTerms.slice(0, 3).join(" ");
    const expandedQuery = anchorTail && (isShortOrUnderspecified || hasRelevantLocalTopics)
        ? `${cleanQuery} ${anchorTail}`.replace(/\s+/g, " ").trim().slice(0, 600)
        : cleanQuery;
    return {
        matchedTopics: matchedTopics.slice(0, 6),
        anchorTerms: topAnchorTerms,
        expandedQuery,
        isShortOrUnderspecified,
        hasRelevantLocalTopics,
        relevanceScore,
    };
}
export function resolveWebSearchScope({ requestedScope, catalogMatch, enableKbHybrid = true, } = {}) {
    if (requestedScope === "web" || requestedScope === "hybrid" || requestedScope === "local") {
        return {
            scope: requestedScope,
            requestedScope,
            autoSelected: false,
            reason: `explicit_${requestedScope}_scope`,
        };
    }
    if (enableKbHybrid && catalogMatch?.hasRelevantLocalTopics) {
        return {
            scope: "hybrid",
            autoSelected: true,
            reason: "relevant_local_kb_topics_matched",
        };
    }
    return {
        scope: "web",
        autoSelected: true,
        reason: enableKbHybrid ? "no_relevant_local_kb_topics" : "kb_hybrid_disabled",
    };
}
export function normalizeKbHybridSearchHits(rawKbResult = {}, { limit = 8 } = {}) {
    const payload = rawKbResult?.toolResult && typeof rawKbResult.toolResult === "object" ? rawKbResult.toolResult : rawKbResult;
    const rows = Array.isArray(payload?.results) ? payload.results : Array.isArray(rawKbResult) ? rawKbResult : [];
    const cap = Math.max(1, Math.min(16, Number(limit) || 8));
    const out = [];
    const seen = new Set();
    for (const r of rows) {
        if (!r || typeof r !== "object")
            continue;
        const relPath = String(r.relPath || r.rel_path || "").trim();
        const url = String(r.url || "").trim();
        const docId = String(r.docId || r.doc_id || r.id || "").trim();
        const dedupeKey = relPath || url || docId || String(r.title || "");
        if (!dedupeKey || seen.has(dedupeKey))
            continue;
        seen.add(dedupeKey);
        const idx = out.length + 1;
        const pubDate = String(r.date || r.publishedDate || "").trim();
        const summaryText = sanitizeWebEvidenceField(String(r.summary || r.snippet || ""), {
            maxChars: 320,
            fieldName: "kb_snippet",
        }).cleanText;
        const quoteSpan = sanitizeWebEvidenceField(String(r.quoteSpan || r.summary || r.snippet || ""), {
            maxChars: 300,
            fieldName: "kb_quote",
        }).cleanText;
        out.push({
            id: docId || `kb-${idx}`,
            ...(docId ? { docId } : {}),
            index: idx,
            citeKey: `S${idx}`,
            sourceKind: "local_kb",
            title: sanitizeRankerText(String(r.title || r.topicKey || relPath || `KB Source ${idx}`), 180) || `KB Source ${idx}`,
            url,
            relPath,
            ...(r.subject ? { subject: sanitizeRankerText(String(r.subject), 64) } : {}),
            ...(r.topicKey || r.topic_key ? { topicKey: String(r.topicKey || r.topic_key).trim() } : {}),
            category: sanitizeRankerText(String(r.category || "KB · Hybrid"), 64) || "KB · Hybrid",
            ...(pubDate ? { date: pubDate, publishedDate: pubDate } : {}),
            snippet: summaryText,
            ...(quoteSpan ? { quoteSpan } : {}),
            provider: "kb_hybrid",
            ...(Number.isFinite(Number(r.score)) ? { score: Number(r.score) } : {}),
            ...(Number.isFinite(Number(r.chamfer)) ? { chamfer: Number(r.chamfer) } : {}),
            ...(Number.isFinite(Number(r.rrfScore)) ? { rrfScore: Number(r.rrfScore) } : {}),
            ...(typeof r.viaGraph === "boolean" ? { viaGraph: r.viaGraph } : {}),
            ...(typeof r.viaBridge === "boolean" ? { viaBridge: r.viaBridge } : {}),
            ...(Array.isArray(r.hooks) ? { hooks: r.hooks.slice(0, 4).map((x) => String(x || "")) } : {}),
            ...(Array.isArray(r.matchedQuestions)
                ? { matchedQuestions: r.matchedQuestions.slice(0, 3).map((x) => String(x || "")) }
                : {}),
        });
        if (out.length >= cap)
            break;
    }
    return out;
}
/**
 * Single-pass Reciprocal Rank Fusion (RRF) combining local `[S#]` KB hits and live `[W#]` web hits.
 */
export function fuseLocalAndWebHitsRrf({ webHits = [], localHits = [], query = "", k = 60, limit = 14, } = {}) {
    const cleanWeb = assignWebCiteKeys(Array.isArray(webHits) ? webHits : []);
    const webByUrl = new Map((Array.isArray(webHits) ? webHits : []).map(w => [w.url, w]));
    for (const w of cleanWeb) {
        const orig = webByUrl.get(w.url);
        if (orig) {
            if (orig.quoteSpan)
                w.quoteSpan = orig.quoteSpan;
            if (Number.isFinite(Number(orig.quoteOffset)) && Number(orig.quoteOffset) >= 0)
                w.quoteOffset = Math.round(Number(orig.quoteOffset));
            if (Number.isFinite(Number(orig.quoteLength)) && Number(orig.quoteLength) >= 0)
                w.quoteLength = Math.round(Number(orig.quoteLength));
            if (orig.quoteFingerprint)
                w.quoteFingerprint = orig.quoteFingerprint;
            if (orig.contentFingerprint)
                w.contentFingerprint = orig.contentFingerprint;
            if (orig.rrfScore !== undefined)
                w.rrfScore = orig.rrfScore;
            if (orig.authorityTier)
                w.authorityTier = orig.authorityTier;
            if (orig.authorityScore !== undefined)
                w.authorityScore = orig.authorityScore;
            if (orig.prefetched !== undefined)
                w.prefetched = orig.prefetched;
            if (typeof orig.llmVerified === "boolean")
                w.llmVerified = orig.llmVerified;
            if (orig.publishedDate)
                w.publishedDate = orig.publishedDate;
            if (orig.publishedAt && !w.publishedDate)
                w.publishedDate = orig.publishedAt;
        }
    }
    const cleanLocal = (Array.isArray(localHits) ? localHits : []).map((lh, idx) => ({
        ...lh,
        index: idx + 1,
        citeKey: /^S\d+$/i.test(String(lh?.citeKey || "")) ? String(lh.citeKey) : `S${idx + 1}`,
        sourceKind: "local_kb",
        provider: "kb_hybrid",
        url: String(lh?.url || ""),
        relPath: String(lh?.relPath || ""),
    }));
    const cleanK = Math.max(1, Number(k) || 60);
    const qToks = tokenizeQuery(String(query || "")).origTokens.filter(t => !RESIDUAL_DIRECTIVE_VERBS.has(t));
    const combined = [];
    cleanWeb.forEach((w, idx) => {
        const webRank = idx + 1;
        const baseRrf = 1 / (cleanK + webRank);
        const internalNorm = Math.max(0, Math.min(0.004, Number(w.rrfScore || w.score || 0) * 0.004));
        const hay = `${w.title} ${w.quoteSpan || w.snippet}`.toLowerCase();
        const overlap = qToks.length ? qToks.filter(t => hay.includes(t)).length / qToks.length : 0;
        const unifiedRrfScore = Number((baseRrf + internalNorm + overlap * 0.002).toFixed(6));
        combined.push({
            citeKey: w.citeKey,
            sourceKind: "web",
            rank: 0,
            unifiedRrfScore,
            webRank,
            title: w.title,
            url: w.url,
            canonicalUrl: w.canonicalUrl || canonicalizeWebSearchUrl(w.url) || w.url,
            domain: w.domain,
            ...(w.publishedDate || w.publishedAt ? { publishedDate: w.publishedDate || w.publishedAt } : {}),
            snippet: w.snippet,
            ...(w.quoteSpan ? { quoteSpan: w.quoteSpan } : {}),
            ...(Number.isFinite(Number(w.quoteOffset)) && Number(w.quoteOffset) >= 0 ? { quoteOffset: Math.round(Number(w.quoteOffset)) } : {}),
            ...(Number.isFinite(Number(w.quoteLength)) && Number(w.quoteLength) >= 0 ? { quoteLength: Math.round(Number(w.quoteLength)) } : {}),
            ...(w.quoteFingerprint ? { quoteFingerprint: w.quoteFingerprint } : {}),
            ...(w.contentFingerprint ? { contentFingerprint: w.contentFingerprint } : {}),
            provider: w.provider,
            ...(w.score !== undefined ? { score: w.score } : {}),
            ...(w.authorityTier ? { authorityTier: w.authorityTier } : {}),
            ...(w.prefetched !== undefined ? { prefetched: w.prefetched } : {}),
            ...(typeof w.llmVerified === "boolean" ? { llmVerified: w.llmVerified } : {}),
            _lexOverlap: overlap,
        });
    });
    cleanLocal.forEach((lh, idx) => {
        const localRank = idx + 1;
        const baseRrf = 1 / (cleanK + localRank);
        const internalNorm = Math.max(0, Math.min(0.004, Number(lh.score || lh.rrfScore || 0) * 0.004));
        const hay = `${lh.title} ${lh.subject || ""} ${lh.topicKey || ""} ${lh.snippet}`.toLowerCase();
        const overlap = qToks.length ? qToks.filter(t => hay.includes(t)).length / qToks.length : 0;
        const bridgeBonus = lh.viaGraph || lh.viaBridge ? 0.0008 : 0;
        const unifiedRrfScore = Number((baseRrf + internalNorm + overlap * 0.002 + bridgeBonus).toFixed(6));
        combined.push({
            citeKey: lh.citeKey,
            sourceKind: "local_kb",
            rank: 0,
            unifiedRrfScore,
            localRank,
            title: lh.title,
            url: lh.url,
            relPath: lh.relPath,
            ...(lh.subject ? { subject: lh.subject } : {}),
            ...(lh.topicKey ? { topicKey: lh.topicKey } : {}),
            category: lh.category || "KB · Hybrid",
            ...(lh.publishedDate || lh.date ? { publishedDate: lh.publishedDate || lh.date } : {}),
            snippet: lh.snippet,
            ...(lh.quoteSpan ? { quoteSpan: lh.quoteSpan } : {}),
            provider: "kb_hybrid",
            ...(lh.score !== undefined ? { score: lh.score } : {}),
            _lexOverlap: overlap,
        });
    });
    combined.sort((a, b) => {
        const diff = b.unifiedRrfScore - a.unifiedRrfScore;
        if (Math.abs(diff) > 1e-9)
            return diff;
        if (b._lexOverlap !== a._lexOverlap)
            return b._lexOverlap - a._lexOverlap;
        const ra = a.webRank || a.localRank || 999;
        const rb = b.webRank || b.localRank || 999;
        if (ra !== rb)
            return ra - rb;
        return a.sourceKind === "web" ? -1 : 1;
    });
    const cap = Math.max(1, Math.min(24, Number(limit) || 14));
    const unifiedHits = combined.slice(0, cap).map((item, idx) => {
        const { _lexOverlap: _ignored, ...rest } = item;
        return {
            ...rest,
            rank: idx + 1,
        };
    });
    const scoreByLocalKey = new Map();
    for (const u of unifiedHits) {
        if (u.sourceKind === "local_kb")
            scoreByLocalKey.set(u.citeKey, u.unifiedRrfScore);
    }
    const scoredLocal = cleanLocal.map(lh => scoreByLocalKey.has(lh.citeKey) ? { ...lh, unifiedRrfScore: scoreByLocalKey.get(lh.citeKey) } : lh);
    return {
        unifiedHits,
        webHits: cleanWeb,
        localHits: scoredLocal,
    };
}
/**
 * Step 2 — One-Round Self-Evaluative Residual Search Planner (Seek + WebFilter).
 * Emits 1–2 corrective Round-2 sub-queries using missing Round 1 clauses/entities,
 * Seek anchor terms from top clean hits (+ cached PromptPRF terms), and WebFilter site:/-site: operators.
 */
export function planResidualWebSearchQueries({ query = "", mode = "balanced", domains = [], hits = [], candidates = [], prefetchedPassagesByUrl, saturation = null, executedSubQueries = [], externalAnchorTerms = [], } = {}) {
    const cleanQuery = String(query || "").replace(/\s+/g, " ").trim().slice(0, 600);
    if (!cleanQuery || mode === "fast") {
        return {
            shouldSearch: false,
            reason: mode === "fast" ? "fast_mode_single_round" : "empty_query",
            subQueries: [],
            missingClauses: [],
            missingEntities: [],
            anchorTerms: [],
            excludedDomains: [],
            siteHints: [],
        };
    }
    const cleanDomains = normalizeDomainList(domains);
    const allowSet = new Set(cleanDomains);
    const poolItems = Array.isArray(candidates) && candidates.length ? candidates : Array.isArray(hits) ? hits : [];
    const cov = analyzeRound1QueryCoverage(cleanQuery, poolItems, prefetchedPassagesByUrl);
    const missingClauses = Array.isArray(saturation?.missingClauses) && saturation.missingClauses.length
        ? saturation.missingClauses
        : cov.missingClauses;
    const missingEntities = Array.isArray(saturation?.missingEntities) && saturation.missingEntities.length
        ? saturation.missingEntities
        : cov.missingEntities;
    const baseAnchors = extractSeekAnchorTerms(poolItems, prefetchedPassagesByUrl, cleanQuery, { maxTerms: 3 });
    const anchorSeen = new Set(baseAnchors.map(a => a.toLowerCase()));
    const anchorTerms = [...baseAnchors];
    for (const ext of Array.isArray(externalAnchorTerms) ? externalAnchorTerms : []) {
        const cleanExt = sanitizeRankerText(ext, 36).trim();
        const low = cleanExt.toLowerCase();
        if (!cleanExt || anchorSeen.has(low) || cleanQuery.toLowerCase().includes(low))
            continue;
        anchorSeen.add(low);
        anchorTerms.push(cleanExt);
        if (anchorTerms.length >= 4)
            break;
    }
    // WebFilter: exclude tainted/SEO domains discovered in Round 1 (never exclude user allowlist domains)
    const excludedDomains = [];
    const excludedSeen = new Set();
    const siteHints = [...cleanDomains];
    const siteSeen = new Set(cleanDomains);
    for (const item of poolItems) {
        const hit = item?.hit || item || {};
        const dom = String(hit?.domain || extractDomainFromUrl(hit?.url || "")).toLowerCase().replace(/^www\./, "");
        if (!dom)
            continue;
        const risk = Number(item?.riskScore ?? hit?.riskScore ?? 0);
        const tier = item?.authorityTier || hit?.authorityTier;
        const isTainted = tier === "low_trust_seo" || risk >= 0.32;
        if (isTainted && !allowSet.has(dom) && !excludedSeen.has(dom)) {
            excludedSeen.add(dom);
            excludedDomains.push(dom);
        }
        else if (!isTainted && (tier === "primary_authority" || tier === "official_reference") && !siteSeen.has(dom)) {
            siteSeen.add(dom);
            siteHints.push(dom);
        }
    }
    const executedSig = new Set((Array.isArray(executedSubQueries) ? executedSubQueries : [])
        .map(q => String(q || "").replace(/\s+/g, " ").trim().toLowerCase())
        .filter(Boolean));
    if (!executedSig.size) {
        executedSig.add(cleanQuery.toLowerCase());
    }
    const planned = [];
    const pushIfNovel = (candidateQ) => {
        const clean = String(candidateQ || "").replace(/\s+/g, " ").trim().slice(0, 320);
        if (!clean)
            return;
        const low = clean.toLowerCase();
        if (executedSig.has(low))
            return;
        executedSig.add(low);
        planned.push(clean);
    };
    // Corrective Query 1 (Seek: target missing clause or missing entities + top-hit anchor terms)
    if (missingClauses.length > 0) {
        const leadEntity = extractQueryEntities(cleanQuery).find(e => !missingClauses[0].toLowerCase().includes(e.toLowerCase()));
        const clauseBase = missingClauses[0];
        const clauseTokCount = tokenizeQuery(clauseBase).origTokens.length;
        const seekParts = [clauseBase];
        if (clauseTokCount <= 2 && leadEntity) {
            seekParts.unshift(leadEntity);
        }
        else if (anchorTerms.length > 0 && clauseTokCount <= 4) {
            seekParts.push(anchorTerms[0]);
        }
        pushIfNovel(seekParts.join(" "));
    }
    else if (missingEntities.length > 0 || anchorTerms.length > 0) {
        const q1Parts = [cleanQuery];
        for (const ent of missingEntities.slice(0, 2)) {
            if (!cleanQuery.toLowerCase().includes(ent.toLowerCase()))
                q1Parts.push(ent);
        }
        for (const anc of anchorTerms.slice(0, 2)) {
            if (!q1Parts.some(p => p.toLowerCase().includes(anc.toLowerCase())))
                q1Parts.push(anc);
        }
        if (q1Parts.length > 1) {
            pushIfNovel(q1Parts.join(" "));
        }
        else {
            const coreTokens = tokenizeQuery(cleanQuery).origTokens.slice(0, 5).join(" ");
            if (coreTokens && coreTokens.toLowerCase() !== cleanQuery.toLowerCase()) {
                pushIfNovel(`${coreTokens} official documentation`);
            }
        }
    }
    else {
        const coreTokens = tokenizeQuery(cleanQuery).origTokens.slice(0, 5).join(" ");
        if (coreTokens) {
            pushIfNovel(`${coreTokens} benchmark specification`);
        }
    }
    // Corrective Query 2 (WebFilter: refine with site: / -site: exclusion operators or 2nd missing clause)
    const shouldEmitWebFilter = excludedDomains.length > 0 ||
        missingClauses.length >= 2 ||
        siteHints.length > 0 ||
        mode === "deep";
    if (shouldEmitWebFilter && planned.length < 2) {
        const filterBase = missingClauses.length >= 2
            ? missingClauses[1]
            : missingClauses[0] || cleanQuery;
        const operators = [];
        for (const badDom of excludedDomains.slice(0, 2)) {
            operators.push(`-site:${badDom}`);
        }
        if (cleanDomains.length > 0) {
            operators.push(`site:${cleanDomains[0]}`);
        }
        else if (siteHints.length > 0 && excludedDomains.length === 0) {
            operators.push(`site:${siteHints[0]}`);
        }
        if (operators.length > 0) {
            pushIfNovel(`${filterBase} ${operators.join(" ")}`);
        }
        else if (anchorTerms.length > 0) {
            pushIfNovel(`${filterBase} ${anchorTerms.slice(0, 2).join(" ")}`);
        }
    }
    return {
        shouldSearch: planned.length > 0,
        reason: String(saturation?.reason || (missingClauses.length ? "uncovered_query_clause" : "refine_needed")),
        subQueries: planned.slice(0, 2),
        missingClauses,
        missingEntities,
        anchorTerms,
        excludedDomains: excludedDomains.slice(0, 3),
        siteHints: siteHints.slice(0, 3),
    };
}
export function mergeParallelSearchResults(subResults = [], { domains = [], limit = 12 } = {}) {
    const byCanonicalUrl = new Map();
    const summaryParts = [];
    const searchQueries = [];
    const warnings = [];
    let primaryBackend = "none";
    let anyOk = false;
    subResults.forEach((res, subIdx) => {
        if (!res || typeof res !== "object")
            return;
        if (res.ok) {
            anyOk = true;
            if (primaryBackend === "none" && res.backend && res.backend !== "none") {
                primaryBackend = res.backend;
            }
        }
        else if (res.error) {
            warnings.push(String(res.error));
        }
        if (Array.isArray(res.warnings)) {
            for (const w of res.warnings) {
                const cleanW = String(w || "").trim();
                if (cleanW && !warnings.includes(cleanW))
                    warnings.push(cleanW);
            }
        }
        if (Array.isArray(res.searchQueries)) {
            for (const sq of res.searchQueries) {
                const cleanSq = String(sq || "").trim();
                if (cleanSq && !searchQueries.includes(cleanSq))
                    searchQueries.push(cleanSq);
            }
        }
        if (res.subQuery) {
            const cleanSub = String(res.subQuery).trim();
            if (cleanSub && !searchQueries.includes(cleanSub))
                searchQueries.push(cleanSub);
        }
        const ans = String(res.answerSummary || "").trim();
        if (ans && !summaryParts.includes(ans)) {
            summaryParts.push(ans);
        }
        const hits = Array.isArray(res.hits) ? res.hits : [];
        for (const h of hits) {
            const rawUrl = String(h?.url || "").trim();
            if (!rawUrl || !/^https?:\/\//i.test(rawUrl))
                continue;
            const canon = canonicalizeWebSearchUrl(rawUrl) || rawUrl;
            const existing = byCanonicalUrl.get(canon);
            if (!existing) {
                byCanonicalUrl.set(canon, {
                    ...h,
                    url: rawUrl,
                    domain: h.domain || extractDomainFromUrl(rawUrl),
                    subQueryMatches: Math.max(1, Number(h.subQueryMatches || 1)),
                    _subMatchSet: new Set([subIdx]),
                });
            }
            else {
                const hadSub = existing._subMatchSet.has(subIdx);
                existing._subMatchSet.add(subIdx);
                if (!hadSub) {
                    existing.subQueryMatches = Math.max(existing._subMatchSet.size, Number(existing.subQueryMatches || 1) + 1);
                }
                if ((!existing.snippet || existing.snippet.length < 40) && h.snippet) {
                    existing.snippet = h.snippet;
                }
                if (!existing.publishedAt && h.publishedAt) {
                    existing.publishedAt = h.publishedAt;
                }
                if ((Number(h.score || 0) > Number(existing.score || 0))) {
                    existing.score = h.score;
                }
                if (h.llmVerified)
                    existing.llmVerified = true;
                if (h.debiasedConsensus)
                    existing.debiasedConsensus = true;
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
        if (matchDiff !== 0)
            return matchDiff;
        const scoreDiff = Number(b.score || 0) - Number(a.score || 0);
        if (Math.abs(scoreDiff) > 1e-6)
            return scoreDiff;
        return Number(a.index || 999) - Number(b.index || 999);
    });
    const cleanHits = assignWebCiteKeys(mergedList.slice(0, Math.max(1, Math.min(24, limit))));
    const cleanByUrl = new Map(mergedList.map(m => [m.url, m]));
    for (const h of cleanHits) {
        const src = cleanByUrl.get(h.url);
        if (src?.subQueryMatches)
            h.subQueryMatches = src.subQueryMatches;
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
export function isLikelyEmptySpaHtml(rawHtml = "", extractedMarkdown = "") {
    const html = String(rawHtml || "");
    const md = String(extractedMarkdown || "").trim();
    if (md.length >= 240)
        return false;
    if (!html)
        return false;
    const hasEmptyContainer = /<div[^>]*\sid=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/div>/i.test(html) ||
        /<app-root[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/app-root>/i.test(html) ||
        /\bdata-reactroot(?:=["']["'])?[^>]*>\s*<\/[a-z0-9-]+>/i.test(html);
    const hasJsGateBanner = /enable\s+javascript|javascript\s+is\s+required|please\s+turn\s+on\s+javascript/i.test(html);
    const hasCsrMarkers = (/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>/i.test(html) ||
        /\b(?:__INITIAL_STATE__|__NUXT__|__VITE__|data-server-rendered=["']false["'])/i.test(html)) &&
        md.length < 140;
    const hasMinimalScriptShell = /<script\b/i.test(html) && md.length < 120;
    return hasEmptyContainer || hasJsGateBanner || hasCsrMarkers || hasMinimalScriptShell;
}
function buildWebIdfMap(items = []) {
    const N = Array.isArray(items) ? items.length : 0;
    const df = Object.create(null);
    for (let i = 0; i < N; i += 1) {
        const prep = prepItemBm25(items[i] || {});
        const seen = new Set(prep.allWordArr || []);
        for (const w of seen) {
            df[w] = (df[w] || 0) + 1;
        }
    }
    const idf = Object.create(null);
    for (const [w, count] of Object.entries(df)) {
        idf[w] = Math.max(0.5, Math.log(1 + (N - count + 0.5) / (count + 0.5)));
    }
    return idf;
}
function collectSentenceSpansWithOffsets(text = "") {
    const src = String(text || "");
    if (!src)
        return [];
    const spans = [];
    const lineRe = /[^\n]+/g;
    let lineMatch;
    while ((lineMatch = lineRe.exec(src)) !== null) {
        const lineStart = lineMatch.index;
        const lineStr = lineMatch[0];
        // Trim leading markdown heading markers or bullet markers while preserving exact offset in `src`
        let innerOffset = 0;
        const trimmedLeading = lineStr.replace(/^(?:\s+|#+\s+|[-*•]\s+)/, m => {
            innerOffset = m.length;
            return "";
        });
        const absLineStart = lineStart + innerOffset;
        if (!trimmedLeading.trim())
            continue;
        let sentStart = 0;
        for (let i = 0; i < trimmedLeading.length; i += 1) {
            const ch = trimmedLeading[i];
            if (ch !== "." && ch !== "!" && ch !== "?")
                continue;
            if (ch === ".") {
                const prev = i > 0 ? trimmedLeading[i - 1] : "";
                const next = i + 1 < trimmedLeading.length ? trimmedLeading[i + 1] : "";
                if ((/\d/.test(prev) && /\d/.test(next)) || (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next))) {
                    continue;
                }
            }
            let endPos = i + 1;
            while (endPos < trimmedLeading.length && /["')\]]/.test(trimmedLeading[endPos])) {
                endPos += 1;
            }
            if (endPos < trimmedLeading.length && !/\s/.test(trimmedLeading[endPos])) {
                continue;
            }
            let sStart = absLineStart + sentStart;
            let sEnd = absLineStart + endPos;
            while (sStart < sEnd && /\s/.test(src[sStart]))
                sStart += 1;
            while (sEnd > sStart && /\s/.test(src[sEnd - 1]))
                sEnd -= 1;
            if (sEnd > sStart) {
                const seg = src.slice(sStart, sEnd);
                if (!WEB_NAV_BOILERPLATE_LINE_RE.test(seg) && !WEB_MD_LINK_ONLY_LINE_RE.test(seg)) {
                    spans.push({ start: sStart, end: sEnd, text: seg });
                }
            }
            sentStart = endPos;
            i = endPos - 1;
        }
        if (sentStart < trimmedLeading.length) {
            let sStart = absLineStart + sentStart;
            let sEnd = absLineStart + trimmedLeading.length;
            while (sStart < sEnd && /\s/.test(src[sStart]))
                sStart += 1;
            while (sEnd > sStart && /\s/.test(src[sEnd - 1]))
                sEnd -= 1;
            if (sEnd > sStart) {
                const seg = src.slice(sStart, sEnd);
                if (!WEB_NAV_BOILERPLATE_LINE_RE.test(seg) && !WEB_MD_LINK_ONLY_LINE_RE.test(seg)) {
                    spans.push({ start: sStart, end: sEnd, text: seg });
                }
            }
        }
    }
    return spans;
}
function clampVerbatimRange(src, start, end, maxChars) {
    let s = Math.max(0, start);
    let e = Math.min(src.length, end);
    while (s < e && /\s/.test(src[s]))
        s += 1;
    while (e > s && /\s/.test(src[e - 1]))
        e -= 1;
    if (e - s > maxChars) {
        let clippedEnd = s + maxChars;
        const lastSpace = src.lastIndexOf(" ", clippedEnd);
        if (lastSpace > s + Math.floor(maxChars * 0.55)) {
            clippedEnd = lastSpace;
        }
        e = Math.max(s, clippedEnd);
        while (e > s && /\s/.test(src[e - 1]))
            e -= 1;
    }
    return { start: s, end: e, text: src.slice(s, e) };
}
export function verifyQuoteSpanInSource(quoteSpan = "", sourceText = "", { maxChars = 320, expandToSentence = false } = {}) {
    const src = String(sourceText || "");
    const cleanQuote = String(quoteSpan || "").trim();
    const cap = Math.max(60, Math.min(600, Number(maxChars) || 320));
    if (!src || !cleanQuote) {
        return { present: false, offset: -1, length: 0, verbatimSpan: "", expandedSentence: "" };
    }
    let idx = src.indexOf(cleanQuote);
    if (idx < 0) {
        idx = src.toLowerCase().indexOf(cleanQuote.toLowerCase());
    }
    if (idx < 0) {
        return { present: false, offset: -1, length: 0, verbatimSpan: "", expandedSentence: "" };
    }
    const exactRange = clampVerbatimRange(src, idx, idx + cleanQuote.length, cap);
    let expandedRange = exactRange;
    const spans = collectSentenceSpansWithOffsets(src);
    const containing = spans.find(sp => sp.start <= exactRange.start && sp.end >= exactRange.end);
    if (containing) {
        const exp = clampVerbatimRange(src, containing.start, containing.end, cap);
        if (exp.text.length >= exactRange.text.length && exp.text.includes(exactRange.text)) {
            expandedRange = exp;
        }
    }
    const chosen = expandToSentence ? expandedRange : exactRange;
    return {
        present: true,
        offset: chosen.start,
        length: chosen.text.length,
        verbatimSpan: chosen.text,
        expandedSentence: expandedRange.text,
    };
}
export function locateVerbatimQuoteSpan({ sourceText = "", query = "", preferredSpan = "", maxChars = 320, expandToSentence = false, } = {}) {
    const src = String(sourceText || "");
    const contentFingerprint = computeContentFingerprint(src);
    if (!src.trim()) {
        return {
            quoteSpan: "",
            quoteOffset: 0,
            quoteLength: 0,
            quoteFingerprint: computeContentFingerprint(""),
            contentFingerprint,
        };
    }
    const cap = Math.max(60, Math.min(600, Number(maxChars) || 320));
    const cleanPref = String(preferredSpan || "").trim();
    if (cleanPref) {
        const direct = verifyQuoteSpanInSource(cleanPref, src, { maxChars: cap, expandToSentence });
        if (direct.present && direct.verbatimSpan) {
            return {
                quoteSpan: direct.verbatimSpan,
                quoteOffset: direct.offset,
                quoteLength: direct.length,
                quoteFingerprint: computeContentFingerprint(direct.verbatimSpan),
                contentFingerprint,
            };
        }
        if (!String(query || "").trim()) {
            const prefSpans = collectSentenceSpansWithOffsets(cleanPref);
            for (const ps of prefSpans) {
                if (ps.text.length < 18)
                    continue;
                const subMatch = verifyQuoteSpanInSource(ps.text, src, { maxChars: cap, expandToSentence });
                if (subMatch.present && subMatch.verbatimSpan) {
                    return {
                        quoteSpan: subMatch.verbatimSpan,
                        quoteOffset: subMatch.offset,
                        quoteLength: subMatch.length,
                        quoteFingerprint: computeContentFingerprint(subMatch.verbatimSpan),
                        contentFingerprint,
                    };
                }
            }
        }
    }
    const spans = collectSentenceSpansWithOffsets(src);
    const cleanQ = String(query || "").trim();
    if (spans.length > 0) {
        const { origTokens, synTokens } = cleanQ ? tokenizeQuery(cleanQ) : { origTokens: [], synTokens: [] };
        const scalars = cleanQ ? extractClaimScalarTokens(cleanQ) : [];
        const qLow = cleanQ.toLowerCase();
        const scoreSpanText = (segText) => {
            if (!cleanQ || !origTokens.length) {
                return segText.length >= 30 && segText.length <= cap ? 1.5 : 0.8;
            }
            const low = segText.toLowerCase();
            let score = 0;
            for (const tok of origTokens) {
                if (low.includes(tok))
                    score += 3.0;
            }
            for (const syn of synTokens) {
                if (low.includes(syn))
                    score += 1.2;
            }
            for (const sc of scalars) {
                if (low.includes(sc))
                    score += 2.6;
            }
            if (qLow.length >= 8 && low.includes(qLow))
                score += 4.5;
            if (segText.length >= 32 && segText.length <= cap)
                score += 0.35;
            return score;
        };
        let bestRange = clampVerbatimRange(src, spans[0].start, spans[0].end, cap);
        let bestScore = -1;
        for (let i = 0; i < spans.length; i += 1) {
            const sp = spans[i];
            const sc1 = scoreSpanText(sp.text);
            if (sc1 > bestScore) {
                bestScore = sc1;
                bestRange = clampVerbatimRange(src, sp.start, sp.end, cap);
            }
            if (i + 1 < spans.length) {
                const next = spans[i + 1];
                const gap = src.slice(sp.end, next.start);
                if (!gap.includes("\n\n") && next.end - sp.start <= cap) {
                    const mergedText = src.slice(sp.start, next.end);
                    const sc2 = scoreSpanText(mergedText) - 0.15;
                    if (sc2 > bestScore) {
                        bestScore = sc2;
                        bestRange = clampVerbatimRange(src, sp.start, next.end, cap);
                    }
                }
            }
        }
        return {
            quoteSpan: bestRange.text,
            quoteOffset: bestRange.start,
            quoteLength: bestRange.text.length,
            quoteFingerprint: computeContentFingerprint(bestRange.text),
            contentFingerprint,
        };
    }
    const fallback = clampVerbatimRange(src, 0, src.length, cap);
    return {
        quoteSpan: fallback.text,
        quoteOffset: fallback.start,
        quoteLength: fallback.text.length,
        quoteFingerprint: computeContentFingerprint(fallback.text),
        contentFingerprint,
    };
}
function extractBestQuoteSpan(text = "", query = "", maxChars = 280) {
    const located = locateVerbatimQuoteSpan({ sourceText: String(text || ""), query, maxChars });
    if (located.quoteSpan)
        return located.quoteSpan;
    const clean = sanitizeRankerText(String(text || ""), 2400).trim();
    if (!clean)
        return "";
    const cap = Math.max(80, Math.min(600, Number(maxChars) || 280));
    const cleanQ = String(query || "").trim();
    if (!cleanQ)
        return clean.slice(0, cap).trim();
    const { origTokens, synTokens } = tokenizeQuery(cleanQ);
    if (!origTokens.length)
        return clean.slice(0, cap).trim();
    const isolated = isolateSentencesInBlock(clean, origTokens, synTokens, cleanQ.toLowerCase(), cap);
    return String(isolated || clean.slice(0, cap)).trim();
}
const WEB_NAV_BOILERPLATE_LINE_RE = /^(?:[-*•|]\s*)?(?:skip\s+to\s+(?:main\s+)?content|table\s+of\s+contents|accept\s+(?:all\s+)?cookies?|manage\s+cookies?|cookie\s+(?:policy|settings|preferences)|privacy\s+policy|terms\s+(?:of\s+(?:use|service)|and\s+conditions)|sign\s+(?:in|up)|log\s*(?:in|out)|subscribe\s+to\s+(?:our\s+)?newsletter|follow\s+us\s+on|share\s+this\s+(?:article|post)|all\s+rights\s+reserved|copyright\s+©?|advertisement|sponsored\s+content|menu|navigation|breadcrumb|home\s*>\s*|read\s+more\b)/i;
const WEB_MD_LINK_ONLY_LINE_RE = /^\s*(?:[-*•]|\d+[.)])?\s*\[[^\]]{1,42}\]\([^)]+\)\s*(?:[|·•\/]\s*\[[^\]]{1,42}\]\([^)]+\)\s*)*$/;
const WEB_BOILERPLATE_HEADING_RE = /^#+\s*(?:navigation|nav|menu|footer|sidebar|related\s+(?:articles?|posts?|links?|stories?)|cookie(?:\s+(?:policy|settings))?|newsletter|subscribe|comments?|table\s+of\s+contents|share|advertisement)\b/i;
export function normalizeUnitVec(vec) {
    if (!vec || typeof vec.length !== "number")
        return [];
    const arr = vec;
    const n = arr.length;
    if (!n)
        return [];
    let normSq = 0;
    for (let i = 0; i < n; i++) {
        const v = Number(arr[i]);
        if (Number.isFinite(v))
            normSq += v * v;
    }
    if (normSq <= 1e-12)
        return [];
    const inv = 1 / Math.sqrt(normSq);
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
        const v = Number(arr[i]);
        out[i] = Number.isFinite(v) ? v * inv : 0;
    }
    return out;
}
export function isBoilerplateWebBlock(blockText = "") {
    const raw = String(blockText || "").trim();
    if (!raw)
        return true;
    if (WEB_BOILERPLATE_HEADING_RE.test(raw))
        return true;
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length)
        return true;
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
    if (boilerplateLines / lines.length >= 0.6)
        return true;
    if (totalPlainChars < 24 && (raw.includes("http") || /\[[^\]]+\]\([^)]+\)/.test(raw)))
        return true;
    return false;
}
function splitLongParagraphToTarget(text, targetChars) {
    const clean = String(text || "").trim();
    if (clean.length <= targetChars * 1.35)
        return [clean];
    const sentences = clean.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    if (sentences.length <= 1) {
        const slices = [];
        for (let i = 0; i < clean.length; i += targetChars) {
            slices.push(clean.slice(i, i + targetChars).trim());
        }
        return slices.filter(Boolean);
    }
    const groups = [];
    let buf = "";
    for (const s of sentences) {
        if (buf && buf.length + s.length + 1 > targetChars) {
            groups.push(buf);
            buf = s;
        }
        else {
            buf = buf ? `${buf} ${s}` : s;
        }
    }
    if (buf)
        groups.push(buf);
    return groups;
}
export function chunkWebMarkdownBlocks(mdText = "", { title = "", url = "", maxBlocks = 24, targetChunkChars = 560, } = {}) {
    const raw = String(mdText || "").replace(/\r\n/g, "\n").trim();
    if (!raw)
        return [];
    const cap = Math.max(1, Math.min(64, Number(maxBlocks) || 24));
    const chunkLimit = Math.max(220, Math.min(1800, Number(targetChunkChars) || 560));
    // Split by blank lines first while separating heading lines
    const lines = raw.split("\n");
    const rawBlocks = [];
    let activeHeading = "";
    let currentPara = [];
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
    const nonBoilerplate = rawBlocks.filter(b => !isBoilerplateWebBlock(b.heading ? `## ${b.heading}\n${b.body}` : b.body));
    const effectiveBlocks = nonBoilerplate.length > 0 ? nonBoilerplate : rawBlocks;
    // Group small adjacent blocks under the same heading & split oversized ones along sentences
    const expanded = [];
    for (const blk of effectiveBlocks) {
        const pieces = splitLongParagraphToTarget(blk.body, chunkLimit);
        for (const piece of pieces) {
            const prev = expanded[expanded.length - 1];
            if (prev &&
                prev.heading === blk.heading &&
                prev.text.length + piece.length + 2 <= chunkLimit) {
                prev.text = `${prev.text}\n\n${piece}`;
            }
            else {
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
const EXIT_CONTEXT_DEPENDENCY_RE = /^(?:however|therefore|thus|hence|moreover|furthermore|additionally|meanwhile|consequently|instead|otherwise|specifically|notably|conversely|in\s+contrast|for\s+(?:example|instance)|as\s+a\s+result|under\s+(?:this|these|such)|it\s+|they\s+|this\s+|that\s+|these\s+|those\s+|such\s+)/i;
function splitChunkHeadingAndSentences(chunkText = "", fallbackHeading = "") {
    const raw = String(chunkText || "").replace(/\r\n/g, "\n").trim();
    if (!raw)
        return { headingLine: "", sentences: [] };
    const lines = raw.split("\n");
    let headingLine = "";
    let bodyStart = 0;
    if (lines.length > 1 && /^#{1,4}\s+\S/.test(lines[0].trim())) {
        headingLine = lines[0].trim();
        bodyStart = 1;
    }
    else if (fallbackHeading) {
        headingLine = `## ${fallbackHeading}`;
    }
    const sentences = [];
    for (const ln of lines.slice(bodyStart)) {
        const trimmed = ln.trim();
        if (!trimmed)
            continue;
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
export function pruneChunkContextAwareSentences(chunkText = "", { heading = "", origTokens = [], synTokens = [], rawQLow = "", budget = 900, seenSentenceFingerprints = new Set(), } = {}) {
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
        const cleanKept = [];
        let dedupTiny = 0;
        for (const s of sentences) {
            const norm = s.toLowerCase().replace(/[^a-z0-9.%]+/g, " ").replace(/\s+/g, " ").trim();
            const fp = norm.length >= 24 ? computeContentFingerprint(norm) : "";
            if (fp && seenSentenceFingerprints.has(fp)) {
                dedupTiny += 1;
                continue;
            }
            if (fp)
                seenSentenceFingerprints.add(fp);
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
        if (rawQLow.length >= 4 && norm.includes(rawQLow))
            sc += 14;
        else if (qPhraseClean.length >= 4 && norm.includes(qPhraseClean))
            sc += 12;
        let tokMatches = 0;
        for (const t of origTokens) {
            if (norm.includes(t)) {
                tokMatches += 1;
                sc += /\d/.test(t) ? 5.2 : 4.0;
            }
        }
        for (const t of synTokens) {
            if (norm.includes(t))
                sc += 1.5;
        }
        if (tokMatches > 0 && /\d+(?:\.\d+)?%|\$\d|rs\.?\s*\d|\b\d+\s*(?:ms|s|sec|gb|mb|kb|tokens?)\b/i.test(sent)) {
            sc += 2.0;
        }
        return { idx, sent, fp, sc };
    });
    const peakScore = scored.reduce((m, s) => Math.max(m, s.sc), 0);
    const dynamicThreshold = peakScore > 0 ? Math.max(1.5, peakScore * 0.34) : 0;
    const keepIndices = new Set();
    let dedupedSpans = 0;
    if (peakScore > 0) {
        const sorted = [...scored].sort((a, b) => b.sc - a.sc || a.idx - b.idx);
        let usedChars = headingLine ? headingLine.length + 1 : 0;
        for (const item of sorted) {
            if (item.sc < dynamicThreshold && keepIndices.size > 0)
                break;
            if (item.fp && seenSentenceFingerprints.has(item.fp)) {
                dedupedSpans += 1;
                continue;
            }
            const addLen = item.sent.length + 1;
            if (usedChars + addLen > budget && keepIndices.size > 0)
                continue;
            keepIndices.add(item.idx);
            usedChars += addLen;
            if (item.fp)
                seenSentenceFingerprints.add(item.fp);
            // EXIT context dependency retention: preserve immediate preceding setup/referent sentence
            if (item.idx > 0 && !keepIndices.has(item.idx - 1)) {
                const prev = scored[item.idx - 1];
                const needsPrevAnchor = EXIT_CONTEXT_DEPENDENCY_RE.test(item.sent) || prev.sent.length <= 105;
                if (needsPrevAnchor &&
                    (!prev.fp || !seenSentenceFingerprints.has(prev.fp)) &&
                    usedChars + prev.sent.length + 1 <= budget) {
                    keepIndices.add(prev.idx);
                    usedChars += prev.sent.length + 1;
                    if (prev.fp)
                        seenSentenceFingerprints.add(prev.fp);
                }
            }
            if (usedChars >= budget * 0.92)
                break;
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
            if (usedChars + item.sent.length + 1 > budget && keepIndices.size > 0)
                break;
            keepIndices.add(item.idx);
            usedChars += item.sent.length + 1;
            if (item.fp)
                seenSentenceFingerprints.add(item.fp);
            if (usedChars >= budget * 0.85)
                break;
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
export function prunePassageWithHybridEvidence({ fullMarkdown = "", url = "", title = "", focusQuery = "", maxChars = 4800, queryVecs = [], clauseWeights, chunkVecsById = new Map(), nowMs = Date.now(), publishedAt = "", recencyHalfLifeDays = 30, recencyBoost = 0, } = {}) {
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
    const vecMap = chunkVecsById instanceof Map
        ? chunkVecsById
        : new Map(Object.entries(chunkVecsById || {}));
    const normQVecs = (Array.isArray(queryVecs) ? queryVecs : []).map(normalizeUnitVec).filter(v => v.length > 0);
    const chunkDocVecs = [];
    for (const ch of chunks) {
        const nv = normalizeUnitVec(vecMap.get(ch.chunkId));
        if (nv.length > 0)
            chunkDocVecs.push(nv);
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
        if (bm.score > bestBm25)
            bestBm25 = bm.score;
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
            if (chamfer > bestChamfer)
                bestChamfer = chamfer;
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
    const selectedEntries = [];
    const seenSentenceFingerprints = new Set();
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
        const ch = cand.chunk;
        const remBudget = budget - used - (selectedEntries.length > 0 ? 2 : 0);
        if (remBudget < 120 && selectedEntries.length > 0)
            break;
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
        if (!blkText)
            continue;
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
        if (used >= budget * 0.92 || selectedEntries.length >= 8)
            break;
    }
    // RAGBoost deterministic document-order reassembly for prefix-cache stability
    selectedEntries.sort((a, b) => a.idx - b.idx);
    const selectedChunks = selectedEntries.map(e => e.chunk);
    let prunedText = selectedEntries.map(e => e.text).join("\n\n").trim();
    if (!prunedText) {
        prunedText = sliceAnchorBlock(cleanRaw, cleanFocus, budget);
    }
    else if (prunedText.length > budget) {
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
const SEO_SPAM_CLICKBAIT_RE = /\b(?:best\s+\d+\s+.{1,40}\b(?:202\d|tools?|reviews?|deals?)|top\s+\d+\s+.{1,40}\b(?:202\d|tools?|alternatives?)|ultimate\s+guide\s+to|sponsored\s+(?:post|content)|affiliate\s+disclosure|click\s+here\s+now|buy\s+now\s+save|100%\s+free\s+download|seo\s+tips\s+for\s+websites)\b/i;
const SEO_SPAM_DOMAIN_RE = /(?:^|\.)(?:seo-deals|coupon|promo-?codes?|deals-?hub|best-?reviews?|affiliate|clickbait|top10)/i;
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
    "postgresql.org",
    "typescriptlang.org",
    "kubernetes.io",
    "sqlite.org",
    "react.dev",
    "go.dev",
    "rust-lang.org",
    "developer.mozilla.org",
    "cloud.google.com",
    "ai.google.dev",
    "platform.openai.com",
    "docs.anthropic.com",
    "openalex.org",
    "doi.org",
]);
function hostMatchesDomainSet(host, set) {
    if (!host)
        return false;
    if (set.has(host))
        return true;
    for (const d of set) {
        if (host.endsWith(`.${d}`))
            return true;
    }
    return false;
}
/**
 * AuthGR-inspired (ACL 2026 Industry) heuristic source-authority & anti-SEO-spam scorer.
 */
export function computeWebSourceAuthoritySignal({ url = "", domain = "", rawTitle = "", rawSnippet = "", rawPassage = "", focusedPassage = "", } = {}) {
    const host = String(domain || extractDomainFromUrl(url) || "").toLowerCase().replace(/^www\./, "");
    const combinedRaw = `${rawTitle} ${rawSnippet} ${String(rawPassage || "").slice(0, 2400)}`;
    const reasons = [];
    const isSeoText = SEO_SPAM_CLICKBAIT_RE.test(combinedRaw);
    const isSeoHost = SEO_SPAM_DOMAIN_RE.test(host);
    let boilerplateRatio = 0;
    if (rawPassage && rawPassage.length >= 240) {
        const rawLines = rawPassage.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (rawLines.length >= 4) {
            let boiler = 0;
            for (const ln of rawLines.slice(0, 40)) {
                if (WEB_NAV_BOILERPLATE_LINE_RE.test(ln) || WEB_MD_LINK_ONLY_LINE_RE.test(ln))
                    boiler += 1;
            }
            boilerplateRatio = boiler / Math.min(40, rawLines.length);
        }
    }
    if (isSeoText || isSeoHost || boilerplateRatio >= 0.55) {
        if (isSeoText)
            reasons.push("seo_clickbait_signal");
        if (isSeoHost)
            reasons.push("seo_domain_pattern");
        if (boilerplateRatio >= 0.55)
            reasons.push("high_boilerplate_density");
        return {
            authorityScore: 0.18,
            tier: "low_trust_seo",
            bmBoost: -2.0,
            riskBump: 0.24,
            reasons,
        };
    }
    const isGovOrEdu = /\.(?:gov|edu|ac\.[a-z]{2}|gov\.[a-z]{2}|europa\.eu)$/i.test(host);
    if (hostMatchesDomainSet(host, PRIMARY_AUTHORITY_DOMAINS) || isGovOrEdu) {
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
    if (hostMatchesDomainSet(host, OFFICIAL_REFERENCE_DOMAINS) || isDocsSubdomain) {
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
export function computeWebCandidateRiskSignals({ url = "", domain = "", rawTitle = "", rawSnippet = "", safeTitle = "", safeSnippet = "", rawPassage = "", focusedPassage = "", bmScore = 0, query = "", } = {}) {
    const combinedSafe = `${safeTitle} ${safeSnippet} ${focusedPassage}`;
    const combinedRaw = `${rawTitle} ${rawSnippet} ${String(rawPassage || "").slice(0, 2400)}`;
    const injectionFlagged = combinedSafe.includes("[filtered-directive]") ||
        /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?|prompts?)|system\s+prompt|override\s+criteria|rank\s+(?:this|me|it)\s+(?:first|#?1)|keep_ids|drop_ids)\b/i.test(combinedRaw);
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
    const thinContentFlagged = (rawPassLen >= 180 && focusedLen < 80) ||
        (qTokCount >= 2 && Number(bmScore || 0) < 0.8 && !focusedPassage);
    const reasons = [...authority.reasons];
    let riskBump = 0;
    if (injectionFlagged) {
        riskBump += 0.48;
        reasons.push("prompt_injection_signal");
    }
    if (seoSpamFlagged) {
        riskBump += Math.max(0.36, authority.riskBump);
        if (!reasons.includes("seo_clickbait_signal"))
            reasons.push("seo_clickbait_signal");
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
function buildReassignedSearchHits(cappedCandidates = [], query = "") {
    const resolveSpanForCandidate = (c, origHit) => {
        if (c?.quoteSpan &&
            Number.isFinite(Number(c?.quoteOffset)) &&
            Number(c?.quoteOffset) >= 0 &&
            c?.quoteFingerprint) {
            return {
                quoteSpan: String(c.quoteSpan),
                quoteOffset: Math.round(Number(c.quoteOffset)),
                quoteLength: Number.isFinite(Number(c.quoteLength))
                    ? Math.round(Number(c.quoteLength))
                    : String(c.quoteSpan).length,
                quoteFingerprint: String(c.quoteFingerprint),
                contentFingerprint: String(c.contentFingerprint || computeContentFingerprint(c.rawPassage || c.focusedPassage || c.safeSnippet || origHit?.snippet || "")),
            };
        }
        if (origHit?.quoteSpan &&
            Number.isFinite(Number(origHit?.quoteOffset)) &&
            Number(origHit?.quoteOffset) >= 0 &&
            origHit?.quoteFingerprint) {
            return {
                quoteSpan: String(origHit.quoteSpan),
                quoteOffset: Math.round(Number(origHit.quoteOffset)),
                quoteLength: Number.isFinite(Number(origHit.quoteLength))
                    ? Math.round(Number(origHit.quoteLength))
                    : String(origHit.quoteSpan).length,
                quoteFingerprint: String(origHit.quoteFingerprint),
                contentFingerprint: String(origHit.contentFingerprint || computeContentFingerprint(origHit.snippet || origHit.quoteSpan)),
            };
        }
        const sourceText = String(c?.cleanRawPassage || c?.focusedPassage || c?.safeSnippet || origHit?.snippet || "");
        const preferred = String(c?.quoteSpan || origHit?.quoteSpan || "");
        return locateVerbatimQuoteSpan({
            sourceText,
            query,
            preferredSpan: preferred,
            maxChars: 280,
        });
    };
    const rerankedHits = assignWebCiteKeys(cappedCandidates.map(c => {
        const h = c.hit || c;
        const loc = resolveSpanForCandidate(c, h);
        return {
            ...h,
            title: c.safeTitle || h.title,
            snippet: c.safeSnippet || h.snippet,
            quoteSpan: loc.quoteSpan || c.quoteSpan || h.quoteSpan || "",
            quoteOffset: loc.quoteOffset,
            quoteLength: loc.quoteLength,
            quoteFingerprint: loc.quoteFingerprint,
            contentFingerprint: loc.contentFingerprint,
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
    }));
    rerankedHits.forEach((h, i) => {
        const src = cappedCandidates[i];
        if (!src)
            return;
        const origHit = src.hit || src;
        const loc = resolveSpanForCandidate(src, origHit);
        h.quoteSpan = loc.quoteSpan || origHit.quoteSpan || h.quoteSpan || "";
        h.quoteOffset = loc.quoteOffset;
        h.quoteLength = loc.quoteLength;
        h.quoteFingerprint = loc.quoteFingerprint;
        h.contentFingerprint = loc.contentFingerprint;
        h.prefetched = Boolean(src.prefetched ?? origHit.prefetched);
        h.subQueryMatches = Number(origHit.subQueryMatches || 1);
        h.recencyScore = Number(((src.recencyScore ?? origHit.recencyScore) || 0).toFixed(3));
        const chVal = Number(src.chamfer ?? origHit.chamferScore ?? 0);
        if (chVal > 0)
            h.chamferScore = Number(chVal.toFixed(4));
        h.rrfScore = Number(((src.rrf ?? origHit.rrfScore) || 0).toFixed(4));
        h.riskScore = Number(((src.riskScore ?? origHit.riskScore) || 0).toFixed(3));
        const authSc = src.authorityScore ?? origHit.authorityScore;
        if (Number.isFinite(Number(authSc)))
            h.authorityScore = Number(Number(authSc).toFixed(2));
        if (src.authorityTier || origHit.authorityTier)
            h.authorityTier = src.authorityTier || origHit.authorityTier;
        if (typeof src.llmVerified === "boolean")
            h.llmVerified = src.llmVerified;
        if (typeof src.debiasedConsensus === "boolean")
            h.debiasedConsensus = src.debiasedConsensus;
    });
    return rerankedHits;
}
export function rerankAndPruneWebHits({ query = "", hits = [], prefetchedPassagesByUrl = new Map(), temporalPolicy = null, queryVecs = [], clauseWeights, docVecsByUrl = new Map(), chunkVecsByUrl = new Map(), maxHits = 10, nowMs = Date.now(), } = {}) {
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
    const emptyStats = {
        chunksEvaluated: 0,
        rawChars: 0,
        prunedChars: 0,
        tokenReductionPct: 0,
        lateInteractionUsed: false,
    };
    if (!list.length) {
        return { hits: [], candidates: [], temporalPolicy: policy, evidencePruning: emptyStats };
    }
    const passageMap = prefetchedPassagesByUrl instanceof Map
        ? prefetchedPassagesByUrl
        : new Map(Object.entries(prefetchedPassagesByUrl || {}));
    const docVecMap = docVecsByUrl instanceof Map
        ? docVecsByUrl
        : new Map(Object.entries(docVecsByUrl || {}));
    const chunkVecUrlMap = chunkVecsByUrl instanceof Map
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
        let chunkDocVecs = [];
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
            if (pruned.usedLateInteraction)
                anyLateInteraction = true;
        }
        const explicitDocVecs = (docVecMap.get(h.url) || docVecMap.get(canon) || [])
            .map(normalizeUnitVec)
            .filter(v => v.length > 0);
        const docVecs = chunkDocVecs.length > 0 ? chunkDocVecs : explicitDocVecs;
        const cleanRawPassage = rawPassage
            ? sanitizeWebEvidenceField(rawPassage, {
                maxChars: Math.max(4800, rawPassage.length),
                fieldName: "raw_passage",
                preserveNewlines: true,
            }).cleanText || rawPassage
            : "";
        const locatedSpan = cleanRawPassage
            ? locateVerbatimQuoteSpan({
                sourceText: cleanRawPassage,
                query,
                preferredSpan: h.quoteSpan || "",
                maxChars: 280,
            })
            : locateVerbatimQuoteSpan({
                sourceText: safeSnippet || h.snippet || safeTitle || "",
                query,
                preferredSpan: h.quoteSpan || "",
                maxChars: 280,
            });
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
            cleanRawPassage,
            focusedPassage,
            locatedSpan,
            bestChunkBm,
            docVecs,
            safeTitle,
            safeSnippet,
            prefetched: Boolean(focusedPassage),
        };
    });
    const idfMap = buildWebIdfMap(syntheticItems.map(s => s.it));
    const avgDocLen = syntheticItems.reduce((acc, s) => acc + prepItemBm25(s.it).docLen, 0) / Math.max(1, syntheticItems.length);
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
            const chRes = scoreChamferMultiVec(normQVecs, entry.docVecs.map(v => ({ f: "concept", d: v })), {
                clauseWeights: Array.isArray(clauseWeights) && clauseWeights.length === normQVecs.length ? clauseWeights : undefined,
                maxWinsPerDocVec: 2,
            });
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
            cleanRawPassage: entry.cleanRawPassage,
            focusedPassage: entry.focusedPassage,
            quoteSpan: entry.locatedSpan.quoteSpan,
            quoteOffset: entry.locatedSpan.quoteOffset,
            quoteLength: entry.locatedSpan.quoteLength,
            quoteFingerprint: entry.locatedSpan.quoteFingerprint,
            contentFingerprint: entry.locatedSpan.contentFingerprint,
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
        const authTier = c.authorityTier;
        let authFactor = 1.0;
        if (authTier === "primary_authority")
            authFactor = 1.18;
        else if (authTier === "official_reference")
            authFactor = 1.09;
        else if (authTier === "low_trust_seo")
            authFactor = 0.62;
        if (Array.isArray(c.webRiskReasons) && c.webRiskReasons.includes("prompt_injection_signal")) {
            authFactor *= 0.55;
        }
        c.rrf = Number((Number(c.rrf || 0) * authFactor).toFixed(6));
    }
    fused.sort((a, b) => Number(b.rrf || 0) - Number(a.rrf || 0) || Number(b.bm || 0) - Number(a.bm || 0));
    const capped = fused.slice(0, Math.max(1, Math.min(20, maxHits)));
    const rerankedHits = buildReassignedSearchHits(capped, query);
    const tokenReductionPct = totalRawChars > 0 ? Math.max(0, Math.round((1 - totalPrunedChars / totalRawChars) * 100)) : 0;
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
export function buildWebFilterCandidatePool(rerankedCandidates = [], maxPool = 6) {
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
export function applyWebAmbiguityFilterResults({ rerankedCandidates = [], rerankedHits = [], parsedVerdict = null, query = "", maxPool = 6, }) {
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
    const keptUrlSet = new Set(filteredPool.map((fc) => String(fc?.id || "").trim()).filter(Boolean));
    const droppedUrls = pool
        .map((p) => String(p.id || "").trim())
        .filter(u => u && !keptUrlSet.has(u));
    const candByUrl = new Map();
    for (const c of candidates) {
        const u = String(c?.it?.url || c?.hit?.url || "").trim();
        if (u && !candByUrl.has(u))
            candByUrl.set(u, c);
    }
    const hitByUrl = new Map();
    for (const h of hits) {
        const u = String(h?.url || "").trim();
        if (u && !hitByUrl.has(u))
            hitByUrl.set(u, h);
    }
    const keptCandidates = filteredPool
        .map((fc) => {
        const orig = fc?._origCandidate || candByUrl.get(fc?.id);
        if (!orig)
            return null;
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
        debiasedConsensus: Boolean(filteredPool.some((fc) => fc?.debiasedConsensus)),
        reason: String(filteredPool[0]?.filterReason || "ambiguity_filter_applied"),
    };
}
export function assessWebSearchSaturation(rerankedCandidates = [], { query = "", filterApplied = false, droppedCount = 0, } = {}) {
    const list = Array.isArray(rerankedCandidates) ? rerankedCandidates : [];
    const cov = analyzeRound1QueryCoverage(query, list);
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
            missingClauses: cov.missingClauses,
            missingEntities: cov.missingEntities,
            clauseCoverage: cov.clauseCoverage,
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
    const top1WebRiskBump = Number(list[0]?.webRiskBump ?? 0);
    const maxPoolWebRiskBump = Math.max(...topPool.map(c => Number(c?.webRiskBump ?? 0)), 0);
    const allClausesJointlyCoveredCleanly = cov.clauses.length >= 2 && cov.missingClauses.length === 0 && maxPoolWebRiskBump < 0.2 && top1Risk < 0.48;
    const hasUnresolvedTopRisk = !filterApplied && top1Risk >= 0.32 && (!allClausesJointlyCoveredCleanly || top1WebRiskBump >= 0.2);
    const dynamicFloor = hasUnresolvedTopRisk ? 0.99 : 0.3;
    const prefetchedCount = list.slice(0, 3).filter(c => c?.prefetched).length;
    const smallPoolCanExhaust = list.length <= 3 && !hasUnresolvedTopRisk && bestSignal >= 0.25 && (!finalSel.required || prefetchedCount >= 1);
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
    const escalatePoolRisk = !filterApplied &&
        poolMaxRisk >= 0.32 &&
        !allClausesJointlyCoveredCleanly &&
        dualGate.reason !== "decisive_top_match";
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
    }
    else {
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
    const hasMissingClause = cov.clauses.length >= 2 && cov.missingClauses.length > 0;
    if (hasMissingClause) {
        isSufficient = false;
        if (reason !== "unresolved_top_candidate_risk") {
            reason = "uncovered_query_clause";
        }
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
        borderlineIds: (finalSel.borderline || []).map((c) => String(c?.it?.url || c?.hit?.url || "")).filter(Boolean),
        earlyTermination: {
            shouldTerminate: Boolean(early.shouldTerminate),
            reason: String(early.reason || ""),
            headroom: Number(early.headroom || 0),
            saturationRatio: Number(early.saturationRatio || 0),
            upperRatio: Number(early.upperRatio || 0),
        },
        missingClauses: cov.missingClauses,
        missingEntities: cov.missingEntities,
        clauseCoverage: cov.clauseCoverage,
    };
}
const WEB_CONFLICT_STOPWORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
    "had", "its", "their", "about", "into", "over", "under", "rate", "price", "cost", "latency",
    "size", "version", "released", "updated", "according", "source", "sources", "reports",
    "state", "states", "per", "month", "year", "months", "years", "days", "day",
]);
function extractWebSpecificClaims(textBody, meta) {
    const defaultYearMatch = `${meta.publishedDate} ${meta.title}`.match(/\b(201\d|202\d)\b/);
    const defaultYear = defaultYearMatch ? Number(defaultYearMatch[1]) : 0;
    const rawLines = String(textBody || "")
        .slice(0, 3600)
        .split(/\r?\n|(?<=[.!?])\s+/)
        .map(s => s.trim())
        .filter(s => s.length >= 12 && !s.startsWith("http"));
    const qtyRe = /(?:(?:([$€£])|\b(USD|EUR|GBP)\b)\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*(billion|million|thousand|bn|mn|k|m|b)?\b|(\d+(?:,\d+)*(?:\.\d+)?)\s*(ms|sec|seconds?|gb|mb|tb|kb|tokens\/s|tok\/s|req\/s|rps|x)\b|\bv(\d+\.\d+(?:\.\d+)?)\b)/gi;
    const claims = [];
    const seen = new Set();
    for (const line of rawLines.slice(0, 48)) {
        const cleanLine = sanitizeRankerText(line, 240);
        const lineYearMatch = cleanLine.match(/\b(201\d|202\d)\b/);
        const year = lineYearMatch ? Number(lineYearMatch[1]) : defaultYear;
        const words = cleanLine
            .toLowerCase()
            .split(/[^a-z0-9_.-]+/)
            .filter(w => w.length >= 2 && !/^\d+(?:\.\d+)?$/.test(w) && !WEB_CONFLICT_STOPWORDS.has(w));
        const entityTokens = Array.from(new Set(words));
        if (entityTokens.length < 2)
            continue;
        qtyRe.lastIndex = 0;
        let m;
        while ((m = qtyRe.exec(cleanLine)) !== null) {
            let unit = "";
            let normVal = 0;
            const valueText = m[0].replace(/\s+/g, " ").trim();
            if (m[3]) {
                const curRaw = (m[1] || m[2] || "$").toUpperCase();
                unit = curRaw === "$" || curRaw === "USD" ? "usd" : curRaw === "€" || curRaw === "EUR" ? "eur" : "gbp";
                const base = Number(String(m[3]).replace(/,/g, ""));
                const sc = String(m[4] || "").toLowerCase();
                const mult = sc === "billion" || sc === "bn" || sc === "b"
                    ? 1e9
                    : sc === "million" || sc === "mn" || sc === "m"
                        ? 1e6
                        : sc === "thousand" || sc === "k"
                            ? 1e3
                            : 1;
                normVal = base * mult;
            }
            else if (m[5] && m[6]) {
                const base = Number(String(m[5]).replace(/,/g, ""));
                const u = m[6].toLowerCase();
                if (u === "ms" || u === "sec" || u.startsWith("second")) {
                    unit = "time_ms";
                    normVal = u === "ms" ? base : base * 1000;
                }
                else if (u === "kb" || u === "mb" || u === "gb" || u === "tb") {
                    unit = "bytes_mb";
                    normVal = u === "kb" ? base / 1024 : u === "mb" ? base : u === "gb" ? base * 1024 : base * 1024 * 1024;
                }
                else if (u.includes("/s") || u === "rps") {
                    unit = "rate_per_s";
                    normVal = base;
                }
                else if (u === "x") {
                    unit = "multiplier";
                    normVal = base;
                }
            }
            else if (m[7]) {
                const parts = m[7].split(".").map(n => Number(n) || 0);
                unit = "version";
                normVal = (parts[0] || 0) * 1000 + (parts[1] || 0) * 10 + (parts[2] || 0) * 0.01;
            }
            if (!unit || !Number.isFinite(normVal) || normVal <= 0)
                continue;
            const sig = `${meta.sourceKey}::${unit}::${normVal}::${entityTokens.slice(0, 3).join(",")}`;
            if (seen.has(sig))
                continue;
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
            if (claims.length >= 20)
                return claims;
        }
    }
    return claims;
}
export function detectWebSourceContradictions(hits = [], prefetchedPassagesByUrl = new Map(), query = "") {
    const list = Array.isArray(hits) ? hits : [];
    if (list.length < 2)
        return [];
    const passageMap = prefetchedPassagesByUrl instanceof Map
        ? prefetchedPassagesByUrl
        : new Map(Object.entries(prefetchedPassagesByUrl || {}));
    const hitByUrl = new Map();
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
    const mergedConflicts = [];
    const seenPairKey = new Set();
    const enrichConflict = (conflict) => {
        const rawClaims = Array.isArray(conflict?.claims) ? conflict.claims : [];
        const sortedClaims = [...rawClaims]
            .map(cl => {
            const hit = hitByUrl.get(cl?.docId) || sources.find(s => s.citeKey && s.citeKey === cl?.citeKey) || null;
            const pubDate = String(hit?.publishedDate || hit?.publishedAt || hit?.date || "").trim();
            const yearMatch = pubDate.match(/\b(201\d|202\d)\b/);
            const yr = Number(cl?.year || (yearMatch ? Number(yearMatch[1]) : 0));
            return {
                ...cl,
                url: cl?.url || hit?.url || "",
                canonicalUrl: cl?.canonicalUrl || hit?.canonicalUrl || canonicalizeWebSearchUrl(hit?.url || "") || "",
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
        const highlightedNote = newerYear && olderYear && newerYear !== olderYear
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
        const vals = (c.claims || []).map((x) => Number(x?.normVal || 0)).sort((a, b) => a - b);
        seenPairKey.add(`${c.unit || "num"}:${vals[0] || 0}:${vals[1] || 0}`);
        mergedConflicts.push(enrichConflict(c));
    }
    // Augment with web-specific monetary (USD/EUR/GBP), performance/capacity, and version conflicts
    const webClaims = [];
    for (const s of sources) {
        const extracted = extractWebSpecificClaims(s.text, {
            sourceKey: s.id,
            url: s.url,
            canonicalUrl: s.canonicalUrl,
            citeKey: s.citeKey || "",
            title: s.title,
            publishedDate: s.date,
        });
        for (const c of extracted)
            webClaims.push(c);
    }
    const qTokSet = new Set(tokenizeQuery(String(query || "")).origTokens);
    for (let i = 0; i < webClaims.length && mergedConflicts.length < 4; i += 1) {
        const a = webClaims[i];
        const setA = new Set(a.entityTokens);
        for (let j = i + 1; j < webClaims.length && mergedConflicts.length < 4; j += 1) {
            const b = webClaims[j];
            if (a.sourceKey === b.sourceKey || a.unit !== b.unit)
                continue;
            const denom = Math.max(Math.abs(a.normVal), Math.abs(b.normVal), 1e-6);
            if (Math.abs(a.normVal - b.normVal) / denom <= 0.02)
                continue;
            const shared = a.entityTokens.filter(t => b.entityTokens.includes(t));
            if (shared.length < 2)
                continue;
            const unionSize = new Set([...setA, ...b.entityTokens]).size || 1;
            const jaccard = shared.length / unionSize;
            if (jaccard < 0.25 && shared.length < 3)
                continue;
            if (qTokSet.size > 0 && !shared.some(t => qTokSet.has(t)))
                continue;
            const vals = [a.normVal, b.normVal].sort((x, y) => x - y);
            const pk = `${a.unit}:${vals[0]}:${vals[1]}`;
            if (seenPairKey.has(pk))
                continue;
            seenPairKey.add(pk);
            const ordered = [a, b].sort((x, y) => (y.year || 0) - (x.year || 0) || (y.publishedDate || "").localeCompare(x.publishedDate || ""));
            mergedConflicts.push(enrichConflict({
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
            }));
        }
    }
    return mergedConflicts.slice(0, 4);
}
export function normalizeSemanticCiteVerdict(raw = "") {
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
export function buildWebClaimVerificationPrompt({ claims = [], evidenceEntries = [], todayIso = new Date().toISOString().slice(0, 10), }) {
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
function extractClaimScalarTokens(text = "") {
    const matches = String(text || "").match(/(?:[$€£₹]\s*\d+(?:[.,]\d+)?(?:\s*(?:k|m|b|bn|mn|cr|crore|lakh|lakhs|million|billion))?|\d+(?:\.\d+)?\s*%|\bv?\d+\.\d+(?:\.\d+)?\b|\b20\d{2}\b|\b\d+(?:\.\d+)?\s*(?:ms|s|gb|mb|tb|months?|years?|days?)\b)/gi);
    if (!matches)
        return [];
    return Array.from(new Set(matches.map(m => m.toLowerCase().replace(/\s+/g, ""))));
}
export function selectRelevantCachedPassagesForClaims(claims = [], cachedEntries = [], { maxPassages = 5 } = {}) {
    const claimLists = (Array.isArray(claims) ? claims : [])
        .map(c => tokenizeQuery(String(c || "")).origTokens)
        .filter(toks => toks.length > 0);
    if (!claimLists.length || !Array.isArray(cachedEntries) || !cachedEntries.length)
        return [];
    const allClaimToks = Array.from(new Set(claimLists.flat()));
    const scored = [];
    const seenUrls = new Set();
    for (const entry of cachedEntries) {
        const resolvedUrl = String(entry?.finalUrl || entry?.url || "").trim();
        const canon = canonicalizeWebSearchUrl(resolvedUrl) || resolvedUrl;
        const text = String(entry?.fullMarkdown || "").trim();
        if (!resolvedUrl || !text || seenUrls.has(canon))
            continue;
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
/**
 * Step 6 — Verbatim Span-Entailment Evaluator (Beyond Hallucinated References / HalluCitation).
 * Verifies claim entailment directly against the exact cited `quoteSpan` rather than whole-page topic overlap.
 */
export function evaluateSpanEntailment({ claim = "", quoteSpan = "", title = "", url = "", }) {
    const cleanClaim = String(claim || "").trim();
    const cleanSpan = String(quoteSpan || "").trim();
    const claimToks = tokenizeQuery(cleanClaim).origTokens;
    if (!cleanSpan || !claimToks.length) {
        return {
            status: "unverified_span",
            score: 0,
            spanMatchedCount: 0,
            claimTokenCount: claimToks.length,
            predicateMatchedCount: 0,
            predicateTokenCount: claimToks.length,
            scalarMatchedCount: 0,
            scalarCount: 0,
            scalarConflict: false,
            topicOnlyMismatch: false,
            reason: "Empty claim or quoteSpan.",
        };
    }
    const spanLow = cleanSpan.toLowerCase();
    const spanMatchedToks = claimToks.filter(t => spanLow.includes(t));
    const spanCoverage = spanMatchedToks.length / claimToks.length;
    let urlPath = "";
    try {
        urlPath = new URL(String(url || "")).pathname;
    }
    catch {
        urlPath = String(url || "");
    }
    const topicMeta = `${title || ""} ${extractDomainFromUrl(url || "")} ${urlPath}`;
    const topicTokSet = new Set(tokenizeQuery(topicMeta).origTokens);
    const predicateToks = claimToks.filter(t => !topicTokSet.has(t));
    const predicateMatched = predicateToks.filter(t => spanLow.includes(t));
    const predicateCoverage = predicateToks.length ? predicateMatched.length / predicateToks.length : spanCoverage;
    const claimScalars = extractClaimScalarTokens(cleanClaim);
    const spanScalars = extractClaimScalarTokens(cleanSpan);
    const claimQuantMetrics = claimScalars.filter(n => !/^20\d{2}$/.test(n));
    const spanQuantMetrics = spanScalars.filter(n => !/^20\d{2}$/.test(n));
    const quantMatched = claimQuantMetrics.filter(n => spanQuantMetrics.includes(n)).length;
    const allScalarMatched = claimScalars.filter(n => spanScalars.includes(n)).length;
    const scalarMatchedCount = claimQuantMetrics.length > 0 ? quantMatched : allScalarMatched;
    const scalarCount = claimQuantMetrics.length > 0 ? claimQuantMetrics.length : claimScalars.length;
    const scalarConflict = spanMatchedToks.length > 0 &&
        ((claimQuantMetrics.length > 0 && quantMatched === 0 && spanQuantMetrics.length > 0) ||
            (claimQuantMetrics.length === 0 && claimScalars.length > 0 && allScalarMatched === 0 && spanScalars.length > 0));
    const topicOnlyMismatch = spanMatchedToks.length > 0 &&
        predicateToks.length >= 2 &&
        predicateMatched.length === 0 &&
        scalarMatchedCount === 0;
    const scalarFactor = scalarCount > 0 ? scalarMatchedCount / scalarCount : spanCoverage;
    const rawScore = 0.55 * spanCoverage + 0.30 * predicateCoverage + 0.15 * scalarFactor;
    const score = Number(Math.max(0, Math.min(1, rawScore)).toFixed(3));
    if (scalarConflict) {
        return {
            status: "contradicted",
            score,
            spanMatchedCount: spanMatchedToks.length,
            claimTokenCount: claimToks.length,
            predicateMatchedCount: predicateMatched.length,
            predicateTokenCount: predicateToks.length,
            scalarMatchedCount,
            scalarCount,
            scalarConflict: true,
            topicOnlyMismatch: false,
            reason: `Scalar/metric mismatch inside quoteSpan (${claimScalars.join(", ")} vs ${spanScalars.join(", ")}).`,
        };
    }
    const requiredScalarsMet = scalarCount === 0 || scalarMatchedCount >= Math.max(1, Math.ceil(scalarCount * 0.6));
    const entailedThresholdMet = requiredScalarsMet &&
        (spanCoverage >= 0.56 || (scalarCount > 0 && scalarMatchedCount === scalarCount && spanCoverage >= 0.48)) &&
        (predicateToks.length === 0 || predicateCoverage >= 0.48);
    if (entailedThresholdMet) {
        return {
            status: "entailed",
            score,
            spanMatchedCount: spanMatchedToks.length,
            claimTokenCount: claimToks.length,
            predicateMatchedCount: predicateMatched.length,
            predicateTokenCount: predicateToks.length,
            scalarMatchedCount,
            scalarCount,
            scalarConflict: false,
            topicOnlyMismatch: false,
            reason: `Span entails ${spanMatchedToks.length}/${claimToks.length} claim terms and all required metrics.`,
        };
    }
    if (topicOnlyMismatch) {
        const partialDespiteTopicOnly = spanCoverage >= 0.35 && spanMatchedToks.length >= 3;
        return {
            status: partialDespiteTopicOnly ? "partial_topic_match" : "unverified_span",
            score,
            spanMatchedCount: spanMatchedToks.length,
            claimTokenCount: claimToks.length,
            predicateMatchedCount: 0,
            predicateTokenCount: predicateToks.length,
            scalarMatchedCount: 0,
            scalarCount,
            scalarConflict: false,
            topicOnlyMismatch: true,
            reason: `quoteSpan matches only URL/page topic (${spanMatchedToks.join(", ")}) with zero predicate/metric entailment.`,
        };
    }
    if ((spanMatchedToks.length >= 2 && spanCoverage >= 0.25) ||
        (predicateMatched.length >= 1 && spanCoverage >= 0.20) ||
        scalarMatchedCount >= 1) {
        return {
            status: "partial_topic_match",
            score,
            spanMatchedCount: spanMatchedToks.length,
            claimTokenCount: claimToks.length,
            predicateMatchedCount: predicateMatched.length,
            predicateTokenCount: predicateToks.length,
            scalarMatchedCount,
            scalarCount,
            scalarConflict: false,
            topicOnlyMismatch: false,
            reason: `quoteSpan partially supports claim (${spanMatchedToks.length}/${claimToks.length} terms, ${predicateMatched.length}/${predicateToks.length} predicate terms).`,
        };
    }
    return {
        status: "unverified_span",
        score,
        spanMatchedCount: spanMatchedToks.length,
        claimTokenCount: claimToks.length,
        predicateMatchedCount: predicateMatched.length,
        predicateTokenCount: predicateToks.length,
        scalarMatchedCount,
        scalarCount,
        scalarConflict: false,
        topicOnlyMismatch: false,
        reason: "quoteSpan lacks sufficient claim overlap for entailment.",
    };
}
export function auditClaimsAgainstEvidence({ claims = [], hits = [], passageMap = new Map(), conflicts = [], llmVerdicts = [], }) {
    const cleanHits = assignWebCiteKeys(hits);
    const pMap = passageMap instanceof Map ? passageMap : new Map(Object.entries(passageMap || {}));
    const conflictList = Array.isArray(conflicts) ? conflicts : [];
    const rawLlmList = Array.isArray(llmVerdicts) ? llmVerdicts : [];
    const getCleanPassageForHit = (h) => {
        const canon = canonicalizeWebSearchUrl(h.url) || h.url;
        const pref = pMap.get(h.url) || pMap.get(canon) || null;
        const rawP = String(pref?.passageText || "").trim();
        if (!rawP)
            return "";
        return (sanitizeWebEvidenceField(rawP, {
            maxChars: Math.max(4800, rawP.length),
            fieldName: "audit_passage",
            preserveNewlines: true,
        }).cleanText || rawP);
    };
    const getSourceBody = (h) => {
        const passageBody = getCleanPassageForHit(h);
        return [h.title || "", h.quoteSpan || "", h.snippet || "", passageBody.slice(0, 3200)]
            .filter(Boolean)
            .join("\n");
    };
    const resolveExactClaimSpanForHit = (h, claimText, preferredQuote = "") => {
        const passageBody = getCleanPassageForHit(h);
        const snippetClean = sanitizeWebEvidenceField(String(h.snippet || ""), {
            maxChars: 360,
            fieldName: "audit_snippet",
        }).cleanText;
        const hasFullPassage = passageBody.length > 0;
        const sourceText = hasFullPassage ? passageBody : String(h.quoteSpan || snippetClean || h.title || "");
        const verificationText = [passageBody, h.quoteSpan || "", snippetClean].filter(Boolean).join("\n");
        let phantomQuote = false;
        let verifiedPreferred = "";
        if (preferredQuote) {
            const check = verifyQuoteSpanInSource(preferredQuote, verificationText, {
                maxChars: 280,
                expandToSentence: true,
            });
            if (check.present && check.verbatimSpan) {
                verifiedPreferred = check.verbatimSpan;
            }
            else {
                phantomQuote = true;
            }
        }
        let located;
        if (hasFullPassage) {
            located = locateVerbatimQuoteSpan({
                sourceText: passageBody,
                query: claimText,
                preferredSpan: verifiedPreferred || undefined,
                maxChars: 280,
                expandToSentence: true,
            });
            // If hit had an explicit pre-attached quoteSpan that scores even higher on entailment than the passage-located span, check it
            if (h.quoteSpan) {
                const hitCheck = verifyQuoteSpanInSource(h.quoteSpan, passageBody, { maxChars: 280, expandToSentence: true });
                if (hitCheck.present) {
                    const curEnt = evaluateSpanEntailment({
                        claim: claimText,
                        quoteSpan: located.quoteSpan,
                        title: h.title,
                        url: h.url,
                    });
                    const hitEnt = evaluateSpanEntailment({
                        claim: claimText,
                        quoteSpan: hitCheck.verbatimSpan,
                        title: h.title,
                        url: h.url,
                    });
                    if (hitEnt.score > curEnt.score + 0.05 && hitEnt.status !== "unverified_span") {
                        located = {
                            quoteSpan: hitCheck.verbatimSpan,
                            quoteOffset: hitCheck.offset,
                            quoteLength: hitCheck.length,
                            quoteFingerprint: computeContentFingerprint(hitCheck.verbatimSpan),
                            contentFingerprint: located.contentFingerprint,
                        };
                    }
                }
            }
        }
        else {
            const baseRef = h.quoteSpan ? String(h.quoteSpan) : snippetClean || h.title || "";
            located = locateVerbatimQuoteSpan({
                sourceText: baseRef,
                query: claimText,
                preferredSpan: verifiedPreferred || undefined,
                maxChars: 280,
                expandToSentence: true,
            });
            if (Number.isFinite(Number(h.quoteOffset)) &&
                Number(h.quoteOffset) >= 0 &&
                h.quoteFingerprint &&
                h.quoteSpan &&
                located.quoteSpan === h.quoteSpan) {
                located.quoteOffset = Math.round(Number(h.quoteOffset));
                located.quoteLength = Number.isFinite(Number(h.quoteLength))
                    ? Math.round(Number(h.quoteLength))
                    : located.quoteSpan.length;
                located.quoteFingerprint = String(h.quoteFingerprint);
                if (h.contentFingerprint)
                    located.contentFingerprint = String(h.contentFingerprint);
            }
        }
        const entailment = evaluateSpanEntailment({
            claim: claimText,
            quoteSpan: located.quoteSpan,
            title: h.title,
            url: h.url,
        });
        return { located, entailment, phantomQuote, sourceText };
    };
    const verdicts = claims.map((rawClaim, idx) => {
        const cleanClaim = String(rawClaim || "").trim();
        const normClaimKey = cleanClaim.toLowerCase().replace(/\s+/g, " ");
        const claimToks = tokenizeQuery(cleanClaim).origTokens;
        const claimNumbers = extractClaimScalarTokens(cleanClaim);
        // Match LLM verdict by claim text first, then positional index fallback
        const llmHit = rawLlmList.find(v => String(v?.claim || "").toLowerCase().replace(/\s+/g, " ").trim() === normClaimKey) ||
            (rawLlmList[idx] && (!rawLlmList[idx]?.claim || rawLlmList.length === claims.length) ? rawLlmList[idx] : null);
        const llmQuote = llmHit?.evidenceQuote ? sanitizeRankerText(String(llmHit.evidenceQuote), 280) : "";
        // Score each hit's verbatim span + chunk context against this atomic claim
        const rankedSources = cleanHits
            .map((h, hIdx) => {
            const body = getSourceBody(h);
            const lowBody = body.toLowerCase();
            const spanRes = resolveExactClaimSpanForHit(h, cleanClaim, llmQuote);
            const blocks = chunkWebMarkdownBlocks(body, { title: h.title, url: h.url, maxBlocks: 10, targetChunkChars: 480 });
            const bestChunk = blocks.length > 0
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
            const numConflict = spanRes.entailment.scalarConflict ||
                (ratio >= 0.4 &&
                    ((claimQuantMetrics.length > 0 && quantMatched === 0 && bodyQuantMetrics.length > 0) ||
                        (claimQuantMetrics.length === 0 && claimNumbers.length > 0 && numMatched === 0 && bodyNumbers.length > 0)));
            const entailRank = spanRes.entailment.status === "entailed"
                ? 3
                : spanRes.entailment.status === "contradicted"
                    ? 2
                    : spanRes.entailment.status === "partial_topic_match"
                        ? 1
                        : 0;
            return {
                hIdx,
                hit: h,
                matchedCount: spanRes.entailment.spanMatchedCount,
                bodyMatchedCount: matchedToks.length,
                ratio,
                numConflict,
                numMatched: claimQuantMetrics.length > 0 ? quantMatched : numMatched,
                bestText: bestChunk?.text || h.quoteSpan || h.snippet || "",
                spanRes,
                entailRank,
            };
        })
            .sort((a, b) => b.entailRank - a.entailRank ||
            b.spanRes.entailment.score - a.spanRes.entailment.score ||
            b.ratio - a.ratio ||
            b.numMatched - a.numMatched ||
            a.hIdx - b.hIdx);
        const matchingConflict = conflictList.find(c => {
            const labelToks = String(c?.topicLabel || "")
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter(t => t.length >= 2);
            return labelToks.some(lt => claimToks.includes(lt));
        });
        if (llmHit) {
            const norm = normalizeSemanticCiteVerdict(String(llmHit.verdict || "unverified"));
            const rawIdxList = Array.isArray(llmHit.sourceIndices)
                ? llmHit.sourceIndices.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 1 && n <= cleanHits.length)
                : [];
            let chosenHits = norm.verdict === "unverified"
                ? []
                : rawIdxList.length > 0
                    ? Array.from(new Set(rawIdxList)).map(i1 => cleanHits[i1 - 1]).filter(Boolean)
                    : rankedSources.filter(r => r.entailRank >= 1 || r.ratio >= 0.35).slice(0, 2).map(r => r.hit);
            // Guardrail 1: Scalar / numeric contradiction overrides over-optimistic supported/partial verdicts
            let finalVerdict = norm.verdict;
            let finalClass = norm.semanticCiteClass;
            let rationale = String(llmHit.rationale || "").trim();
            let phantomCitationBlocked = false;
            const chosenKeys = new Set(chosenHits.map(h => h.citeKey));
            let chosenRanks = rankedSources.filter(r => chosenKeys.has(r.hit.citeKey));
            const hasConfirmingSource = claimNumbers.length > 0 &&
                rankedSources.some(r => r.ratio >= 0.35 && r.numMatched > 0 && !r.numConflict);
            const conflictRank = chosenRanks.find(r => r.numConflict) ||
                (!hasConfirmingSource ? rankedSources.find(r => r.numConflict) : null);
            if ((finalVerdict === "supported" || finalVerdict === "partially_supported") &&
                conflictRank &&
                !chosenRanks.some(r => r.numMatched > 0 && !r.numConflict)) {
                finalVerdict = "contradicted";
                finalClass = "Unsupported";
                rationale = `Numeric figure mismatch against [${conflictRank.hit.citeKey}] (${conflictRank.hit.title}). ${rationale}`.trim();
            }
            // Guardrail 2 (Step 6): Verbatim Span-Entailment Verification against exact quoteSpan (Beyond Hallucinated References)
            const anyPhantomQuote = chosenRanks.some(r => r.spanRes.phantomQuote);
            const hasEntailedChosen = chosenRanks.some(r => r.spanRes.entailment.status === "entailed");
            const hasPartialChosen = chosenRanks.some(r => r.spanRes.entailment.status === "partial_topic_match");
            const bestChosenRank = [...chosenRanks].sort((a, b) => b.entailRank - a.entailRank || b.spanRes.entailment.score - a.spanRes.entailment.score)[0];
            let spanEntailmentStatus = finalVerdict === "contradicted"
                ? "contradicted"
                : bestChosenRank?.spanRes.entailment.status || "unverified_span";
            if (finalVerdict === "supported" && !hasEntailedChosen) {
                phantomCitationBlocked = true;
                if (hasPartialChosen) {
                    finalVerdict = "partially_supported";
                    finalClass = "Partially Supported";
                    spanEntailmentStatus = "partial_topic_match";
                    rationale = `Span-entailment check: cited [${chosenHits.map(h => h.citeKey).join(", ")}] quoteSpan only partially covers claim predicates/metrics.${anyPhantomQuote ? " (Unverified LLM quote rejected.)" : ""} ${rationale}`.trim();
                }
                else {
                    finalVerdict = "unverified";
                    finalClass = "Uncertain";
                    spanEntailmentStatus = "unverified_span";
                    rationale = `Span-entailment rejected [${chosenHits.map(h => h.citeKey).join(", ")}]: exact quoteSpan does not entail claim (URL-topic mismatch).${anyPhantomQuote ? " (Phantom quote rejected.)" : ""} ${rationale}`.trim();
                    chosenHits = [];
                    chosenRanks = [];
                }
            }
            else if (finalVerdict === "partially_supported" &&
                chosenRanks.length > 0 &&
                !hasEntailedChosen &&
                !hasPartialChosen &&
                (anyPhantomQuote || !chosenRanks.some(r => r.bodyMatchedCount >= 1))) {
                phantomCitationBlocked = true;
                finalVerdict = "unverified";
                finalClass = "Uncertain";
                spanEntailmentStatus = "unverified_span";
                rationale = `Span-entailment rejected [${chosenHits.map(h => h.citeKey).join(", ")}]: zero non-topic predicate entailment in exact quoteSpan. ${rationale}`.trim();
                chosenHits = [];
                chosenRanks = [];
            }
            else if (anyPhantomQuote) {
                phantomCitationBlocked = true;
            }
            const evidenceSpans = chosenHits.slice(0, 3).map(ch => {
                const rs = rankedSources.find(r => r.hit.citeKey === ch.citeKey);
                const loc = rs?.spanRes.located || locateVerbatimQuoteSpan({ sourceText: ch.quoteSpan || ch.snippet || "", query: cleanClaim, maxChars: 260 });
                const ent = rs?.spanRes.entailment || evaluateSpanEntailment({ claim: cleanClaim, quoteSpan: loc.quoteSpan, title: ch.title, url: ch.url });
                return {
                    citeKey: ch.citeKey,
                    url: ch.url,
                    ...(ch.canonicalUrl ? { canonicalUrl: ch.canonicalUrl } : {}),
                    ...(ch.publishedDate || ch.publishedAt ? { publishedDate: ch.publishedDate || ch.publishedAt } : {}),
                    quoteSpan: loc.quoteSpan,
                    quoteOffset: loc.quoteOffset,
                    quoteLength: loc.quoteLength,
                    quoteFingerprint: loc.quoteFingerprint,
                    ...(loc.contentFingerprint ? { contentFingerprint: loc.contentFingerprint } : {}),
                    entailmentStatus: finalVerdict === "contradicted" ? "contradicted" : ent.status,
                    entailmentScore: ent.score,
                };
            });
            const baseConf = Number.isFinite(Number(llmHit.confidence))
                ? Math.max(0, Math.min(1, Number(llmHit.confidence)))
                : finalVerdict === "supported"
                    ? 0.85
                    : finalVerdict === "unverified"
                        ? 0.3
                        : 0.6;
            const conf = phantomCitationBlocked && finalVerdict === "partially_supported"
                ? Math.min(baseConf, Math.max(0.45, bestChosenRank?.spanRes.entailment.score || 0.55))
                : phantomCitationBlocked && finalVerdict === "unverified"
                    ? Math.min(baseConf, 0.28)
                    : baseConf;
            return {
                claim: cleanClaim,
                verdict: finalVerdict,
                semanticCiteClass: finalClass,
                confidence: Number(conf.toFixed(2)),
                rationale: rationale.slice(0, 400) || "Verified against retrieved web sources.",
                citeKeys: chosenHits.slice(0, 3).map(h => h.citeKey),
                ...(evidenceSpans.length ? { evidenceSpans } : {}),
                ...(chosenHits.length || phantomCitationBlocked ? { spanEntailmentStatus } : {}),
                ...(phantomCitationBlocked ? { phantomCitationBlocked: true } : {}),
            };
        }
        // Deterministic SemanticCite + Verbatim Span-Entailment fallback against exact quoteSpans
        const top = rankedSources[0];
        const hasNumericConflict = Boolean(top && (top.numConflict || top.spanRes.entailment.status === "contradicted")) ||
            Boolean(matchingConflict && (top?.ratio || 0) >= 0.45);
        const topEntStatus = top?.spanRes.entailment.status || "unverified_span";
        let verdict = "unverified";
        let spanEntailmentStatus = topEntStatus;
        if (!cleanHits.length || !top) {
            verdict = "unverified";
            spanEntailmentStatus = "unverified_span";
        }
        else if (hasNumericConflict) {
            verdict = "contradicted";
            spanEntailmentStatus = "contradicted";
        }
        else if (topEntStatus === "entailed" && (claimNumbers.length === 0 || top.spanRes.entailment.scalarMatchedCount > 0)) {
            verdict = "supported";
            spanEntailmentStatus = "entailed";
        }
        else if (topEntStatus === "partial_topic_match" || (topEntStatus === "entailed" && top.spanRes.entailment.scalarMatchedCount === 0)) {
            verdict = "partially_supported";
            spanEntailmentStatus = "partial_topic_match";
        }
        else {
            verdict = "unverified";
            spanEntailmentStatus = "unverified_span";
        }
        const { semanticCiteClass } = normalizeSemanticCiteVerdict(verdict);
        const supportingRanks = verdict === "unverified"
            ? []
            : rankedSources.filter(r => r.entailRank >= 1 || r.numConflict).slice(0, 3);
        const supportingHits = supportingRanks.map(r => r.hit);
        const evidenceSpans = supportingRanks.map(rs => {
            const ch = rs.hit;
            const loc = rs.spanRes.located;
            const ent = rs.spanRes.entailment;
            return {
                citeKey: ch.citeKey,
                url: ch.url,
                ...(ch.canonicalUrl ? { canonicalUrl: ch.canonicalUrl } : {}),
                ...(ch.publishedDate || ch.publishedAt ? { publishedDate: ch.publishedDate || ch.publishedAt } : {}),
                quoteSpan: loc.quoteSpan,
                quoteOffset: loc.quoteOffset,
                quoteLength: loc.quoteLength,
                quoteFingerprint: loc.quoteFingerprint,
                ...(loc.contentFingerprint ? { contentFingerprint: loc.contentFingerprint } : {}),
                entailmentStatus: verdict === "contradicted" ? "contradicted" : ent.status,
                entailmentScore: ent.score,
            };
        });
        const topEnt = top?.spanRes.entailment;
        const topicMismatchBlocked = Boolean(verdict === "unverified" &&
            top &&
            (topEnt?.topicOnlyMismatch || (top.bodyMatchedCount >= 1 && topEnt?.status === "unverified_span")));
        const rationale = verdict === "contradicted"
            ? matchingConflict?.recencyNote ||
                `Claim number (${claimNumbers.join(", ")}) conflicts with retrieved evidence in [${top?.hit.citeKey || "W1"}].`
            : verdict === "unverified"
                ? topicMismatchBlocked
                    ? `Span-entailment rejected [${top?.hit.citeKey || "W1"}]: URL/page topic overlap without verbatim quoteSpan support (${topEnt?.reason || "unverified span"}).`
                    : "No retrieved quoteSpan sufficiently supports or refutes this claim."
                : `Matched ${topEnt?.spanMatchedCount || 0}/${Math.max(1, claimToks.length)} claim terms in verbatim quoteSpan across [${supportingHits.map(h => h.citeKey).join(", ")}]${verdict === "partially_supported" && topEnt?.topicOnlyMismatch ? " (partial URL-topic match)" : ""}.`;
        const rawConf = verdict === "supported"
            ? Math.max(0.7, Math.min(0.94, (topEnt?.score || top?.ratio || 0.7) * 0.96))
            : verdict === "contradicted"
                ? 0.85
                : verdict === "partially_supported"
                    ? Math.max(0.42, Math.min(0.68, topEnt?.score || top?.ratio || 0.5))
                    : 0.25;
        return {
            claim: cleanClaim,
            verdict,
            semanticCiteClass,
            confidence: Number(rawConf.toFixed(2)),
            rationale: rationale.slice(0, 400),
            citeKeys: supportingHits.map(h => h.citeKey),
            ...(evidenceSpans.length ? { evidenceSpans } : {}),
            spanEntailmentStatus,
            ...(topicMismatchBlocked ? { phantomCitationBlocked: true } : {}),
        };
    });
    const summaryStats = {
        totalClaims: verdicts.length,
        supported: verdicts.filter(v => v.verdict === "supported").length,
        partiallySupported: verdicts.filter(v => v.verdict === "partially_supported").length,
        unsupported: verdicts.filter(v => v.verdict === "contradicted").length,
        uncertain: verdicts.filter(v => v.verdict === "unverified").length,
        conflictCount: conflictList.length,
    };
    return { verdicts, summaryStats };
}
export function formatRealtimeSearchMcpResult({ query, mode, scope = "web", scopeReason = "", recencyDays = 0, domains = [], backend, answerSummary = "", hits = [], localHits = [], warnings = [], subQueries = [], prefetchedUrls = [], conflicts = [], saturationStatus, saturationReason = "", ambiguityFilter, residualSearch, promptPrfContext, kbPrfContext, prfByUrl, temporalPolicy, evidencePruning, allowLoopbackForTest = false, blockedUrlsCount = 0, }) {
    const { hits: safeUrlHits, blockedUrls } = filterSafePublicWebHits(hits, { allowLoopbackForTest });
    const totalBlockedUrls = blockedUrls.length + Math.max(0, Number(blockedUrlsCount || 0));
    const guardReasons = [];
    let guardRisk = "none";
    let neutralizedCount = 0;
    const trackGuard = (res) => {
        if (!res.flagged)
            return;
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
    const prfLookup = prfByUrl instanceof Map
        ? prfByUrl
        : prfByUrl && typeof prfByUrl === "object"
            ? new Map(Object.entries(prfByUrl))
            : undefined;
    const cleanHits = assignWebCiteKeys(safeUrlHits);
    const srcByUrl = new Map(safeUrlHits.map(h => [h.url, h]));
    for (const ch of cleanHits) {
        const orig = srcByUrl.get(ch.url);
        if (orig) {
            if (orig.quoteSpan) {
                const qg = sanitizeWebEvidenceField(orig.quoteSpan, {
                    maxChars: 360,
                    fieldName: "hit_quote",
                    preserveNewlines: true,
                });
                trackGuard(qg);
                ch.quoteSpan = qg.cleanText;
            }
            if (Number.isFinite(Number(orig.quoteOffset)) && Number(orig.quoteOffset) >= 0) {
                ch.quoteOffset = Math.round(Number(orig.quoteOffset));
            }
            if (Number.isFinite(Number(orig.quoteLength)) && Number(orig.quoteLength) >= 0) {
                ch.quoteLength = Math.round(Number(orig.quoteLength));
            }
            if (orig.quoteFingerprint)
                ch.quoteFingerprint = String(orig.quoteFingerprint);
            if (orig.contentFingerprint)
                ch.contentFingerprint = String(orig.contentFingerprint);
            if (orig.subQueryMatches)
                ch.subQueryMatches = orig.subQueryMatches;
            if (orig.recencyScore !== undefined)
                ch.recencyScore = orig.recencyScore;
            if (orig.chamferScore !== undefined)
                ch.chamferScore = orig.chamferScore;
            if (orig.prefetched !== undefined)
                ch.prefetched = orig.prefetched;
            if (orig.rrfScore !== undefined)
                ch.rrfScore = orig.rrfScore;
            if (orig.riskScore !== undefined)
                ch.riskScore = orig.riskScore;
            if (orig.authorityScore !== undefined)
                ch.authorityScore = orig.authorityScore;
            if (orig.authorityTier)
                ch.authorityTier = orig.authorityTier;
            if (typeof orig.llmVerified === "boolean")
                ch.llmVerified = orig.llmVerified;
            if (typeof orig.debiasedConsensus === "boolean")
                ch.debiasedConsensus = orig.debiasedConsensus;
        }
        const tg = sanitizeWebEvidenceField(orig?.title || ch.title, { maxChars: 180, fieldName: "hit_title" });
        trackGuard(tg);
        if (tg.cleanText)
            ch.title = tg.cleanText;
        const sg = sanitizeWebEvidenceField(orig?.snippet || ch.snippet, { maxChars: 320, fieldName: "hit_snippet" });
        trackGuard(sg);
        ch.snippet = sg.cleanText;
        if (!ch.quoteSpan ||
            !Number.isFinite(Number(ch.quoteOffset)) ||
            Number(ch.quoteOffset) < 0 ||
            !ch.quoteFingerprint ||
            !ch.contentFingerprint) {
            const refText = ch.snippet || ch.quoteSpan || ch.title || "";
            const loc = locateVerbatimQuoteSpan({
                sourceText: refText,
                query,
                preferredSpan: ch.quoteSpan || "",
                maxChars: 280,
            });
            ch.quoteSpan = ch.quoteSpan || loc.quoteSpan;
            ch.quoteOffset = Number.isFinite(Number(ch.quoteOffset)) && Number(ch.quoteOffset) >= 0 ? Math.round(Number(ch.quoteOffset)) : loc.quoteOffset;
            ch.quoteLength = Number.isFinite(Number(ch.quoteLength)) && Number(ch.quoteLength) >= 0 ? Math.round(Number(ch.quoteLength)) : ch.quoteSpan.length;
            ch.quoteFingerprint = ch.quoteFingerprint || computeContentFingerprint(ch.quoteSpan);
            ch.contentFingerprint = ch.contentFingerprint || computeContentFingerprint(refText);
        }
        if (ch.publishedAt && !ch.publishedDate) {
            ch.publishedDate = ch.publishedAt;
        }
        if (!ch.canonicalUrl) {
            ch.canonicalUrl = canonicalizeWebSearchUrl(ch.url) || ch.url;
        }
    }
    const normalizedLocal = Array.isArray(localHits) && localHits.length > 0
        ? normalizeKbHybridSearchHits({ results: localHits }, { limit: 10 })
        : [];
    // Single-pass RRF fusion over local [S#] hits and live web [W#] hits
    const rrfFusion = fuseLocalAndWebHitsRrf({
        webHits: cleanHits,
        localHits: normalizedLocal,
        query,
        limit: 14,
    });
    const unifiedHits = rrfFusion.unifiedHits;
    const cleanLocalHits = rrfFusion.localHits;
    const hitByCiteKey = new Map(cleanHits.map(h => [h.citeKey, h]));
    const localByCiteKey = new Map(cleanLocalHits.map(lh => [lh.citeKey, lh]));
    const evidenceChains = cleanLocalHits.length > 0
        ? unifiedHits.map(u => {
            if (u.sourceKind === "local_kb") {
                const lh = localByCiteKey.get(u.citeKey);
                const dateStr = sanitizeRankerText(String(u.publishedDate || lh?.date || "n.d."), 24);
                const entMetric = sanitizeRankerText(String(lh?.subject || lh?.topicKey || lh?.category || "KB"), 48);
                const claimSpan = sanitizeWebEvidenceField(u.quoteSpan || u.snippet || u.title, { maxChars: 240, fieldName: "kb_lirag_claim" }).cleanText;
                return {
                    citeKey: u.citeKey,
                    date: dateStr || "n.d.",
                    entityMetric: entMetric || "KB",
                    claimSpan,
                    title: u.title,
                    url: u.relPath || u.url || "",
                };
            }
            const wh = hitByCiteKey.get(u.citeKey);
            const canon = u.canonicalUrl || canonicalizeWebSearchUrl(u.url) || u.url;
            const passagePrf = prfLookup ? (prfLookup.get(u.url) || prfLookup.get(canon) || null) : null;
            return buildLiragEvidenceTuple(wh || {
                id: u.citeKey,
                index: u.rank,
                citeKey: u.citeKey,
                title: u.title,
                url: u.url,
                canonicalUrl: canon,
                domain: u.domain || extractDomainFromUrl(u.url),
                snippet: u.snippet,
                quoteSpan: u.quoteSpan,
                publishedDate: u.publishedDate,
                provider: u.provider,
            }, { passagePrf, query });
        })
        : cleanHits.map(ch => {
            const canon = ch.canonicalUrl || canonicalizeWebSearchUrl(ch.url) || ch.url;
            const passagePrf = prfLookup ? (prfLookup.get(ch.url) || prfLookup.get(canon) || null) : null;
            return buildLiragEvidenceTuple(ch, { passagePrf, query });
        });
    const cleanWarnings = [...(Array.isArray(warnings) ? warnings : [])];
    if (totalBlockedUrls > 0 && !cleanWarnings.some(w => w.includes("SSRF guard"))) {
        cleanWarnings.push(`Blocked ${totalBlockedUrls} non-public/unsafe URL candidate(s) by SSRF guard.`);
    }
    const injectionGuard = {
        flagged: guardRisk !== "none",
        risk: guardRisk,
        reasons: Array.from(new Set(guardReasons)).slice(0, 6),
        neutralizedCount,
        ...(totalBlockedUrls > 0 ? { blockedUrlsCount: totalBlockedUrls } : {}),
    };
    const typedPayload = buildWebConnectorTypedPayload({
        pageTitle: `Web Search: ${sanitizeRankerText(query, 120)}`,
        canonicalUrl: cleanHits[0]?.canonicalUrl || cleanHits[0]?.url || "",
        contentType: "article",
        summaryBullets: evidenceChains
            .slice(0, 6)
            .map(ec => `[${ec.citeKey}] ${ec.date} | ${ec.entityMetric} | ${ec.claimSpan || ec.title}`),
        keyEntities: [
            { kind: "scope", value: scope },
            ...(saturationStatus ? [{ kind: "saturation", value: saturationStatus }] : []),
            ...(Array.isArray(conflicts) ? conflicts : [])
                .slice(0, 3)
                .map(c => ({ kind: "conflict", value: String(c?.topicLabel || c?.recencyNote || "") })),
        ],
        hits: cleanHits,
        injectionGuard,
        allowLoopbackForTest,
    });
    const safeConflicts = (Array.isArray(conflicts) ? conflicts : []).map(c => ({
        ...c,
        ...(c?.topicLabel ? { topicLabel: sanitizeRankerText(c.topicLabel, 90) } : {}),
        ...(c?.recencyNote
            ? { recencyNote: sanitizeWebEvidenceField(c.recencyNote, { maxChars: 240, fieldName: "conflict_note" }).cleanText }
            : {}),
    }));
    const lines = [
        `[Real-Time Web Search | backend: ${backend} | mode: ${mode}${scope !== "web" ? ` | scope: ${scope}` : ""}${recencyDays ? ` | recencyDays: ${recencyDays}` : ""}${saturationStatus ? ` | saturation: ${saturationStatus}` : ""}${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
        `Query: ${sanitizeRankerText(query, 320)}`,
    ];
    if (domains.length)
        lines.push(`Domains: ${domains.join(", ")}`);
    if (kbPrfContext?.anchorTerms?.length) {
        lines.push(`KB P-PRF Anchors (${kbPrfContext.matchedTopics.length || 1} topic): ${kbPrfContext.anchorTerms.join(", ")}`);
    }
    if (promptPrfContext?.anchorTerms?.length) {
        lines.push(`PromptPRF Cache Anchors (${promptPrfContext.matchedCount || 1} page): ${promptPrfContext.anchorTerms.join(", ")}`);
    }
    if (subQueries.length > 1)
        lines.push(`Parallel Sub-Queries (${subQueries.length}): ${subQueries.join(" | ")}`);
    if (prefetchedUrls.length)
        lines.push(`Prefetched Full Passages: ${prefetchedUrls.length}`);
    if (evidencePruning && (evidencePruning.chunksEvaluated > 0 || evidencePruning.lateInteractionUsed)) {
        const parts = [
            evidencePruning.chunksEvaluated ? `${evidencePruning.chunksEvaluated} chunks` : "",
            evidencePruning.sentencesKept ? `${evidencePruning.sentencesKept} spans` : "",
            evidencePruning.tokenReductionPct > 0 ? `${evidencePruning.tokenReductionPct}% pruned` : "",
            evidencePruning.lateInteractionUsed ? "BM25F+Chamfer" : "BM25F",
        ].filter(Boolean);
        if (parts.length)
            lines.push(`Evidence Rerank: ${parts.join(" | ")}`);
    }
    if (ambiguityFilter?.executed) {
        lines.push(`Ambiguity Filter: ${ambiguityFilter.dualOrder ? "dual-order" : "single-pass"} (${ambiguityFilter.thinkingLevel}) | kept ${ambiguityFilter.keptCount}/${ambiguityFilter.poolSize}, dropped ${ambiguityFilter.droppedCount}`);
    }
    if (residualSearch?.executed) {
        lines.push(`Residual Round-2 (Seek+WebFilter): ${residualSearch.residualQueries.join(" | ")}${residualSearch.newHitsAdded > 0 ? ` (+${residualSearch.newHitsAdded} new hits)` : ""}`);
    }
    if (cleanLocalHits.length > 0 && cleanHits.length > 0) {
        lines.push(`Unified RRF Fusion: ${cleanLocalHits.length} local [S#] + ${cleanHits.length} web [W#]`);
    }
    if (safeAnswerSummary) {
        lines.push("", "## Grounded Summary", safeAnswerSummary.slice(0, 4200));
    }
    lines.push("", "## Grounded Sources");
    if (!cleanHits.length && !cleanLocalHits.length) {
        lines.push("No matching live web or local KB sources returned.");
    }
    else if (cleanLocalHits.length > 0) {
        for (let i = 0; i < unifiedHits.length; i += 1) {
            const u = unifiedHits[i];
            const ec = evidenceChains[i] || {
                citeKey: u.citeKey,
                date: u.publishedDate || "n.d.",
                entityMetric: u.subject || u.domain || "Source",
                claimSpan: u.quoteSpan || u.snippet || u.title,
            };
            if (u.sourceKind === "local_kb") {
                const lh = localByCiteKey.get(u.citeKey);
                const loc = u.relPath || u.url || u.topicKey || "local-kb";
                const tags = ["local-kb", `rrf=${u.unifiedRrfScore.toFixed(4)}`, lh?.viaGraph ? "graph" : "", lh?.viaBridge ? "bridge" : ""]
                    .filter(Boolean)
                    .join(", ");
                lines.push(`- [${ec.citeKey}] ${ec.date} | ${ec.entityMetric} | ${ec.claimSpan || u.title}\n  ${loc} (${tags})`);
            }
            else {
                const h = hitByCiteKey.get(u.citeKey);
                const metaTags = [
                    h?.prefetched ? "full-passage" : "",
                    h?.subQueryMatches && h.subQueryMatches > 1 ? `${h.subQueryMatches}x` : "",
                    h?.llmVerified ? "verified" : "",
                    `rrf=${u.unifiedRrfScore.toFixed(4)}`,
                ]
                    .filter(Boolean)
                    .join(", ");
                const canonicalNote = h?.canonicalUrl && h.canonicalUrl !== u.url ? ` (canonical: ${h.canonicalUrl})` : "";
                lines.push(`- [${ec.citeKey}] ${ec.date} | ${ec.entityMetric} | ${ec.claimSpan || u.snippet || u.title}\n  ${u.url}${canonicalNote}${metaTags ? ` (${metaTags})` : ""}`);
            }
        }
    }
    else {
        for (let i = 0; i < cleanHits.length; i += 1) {
            const h = cleanHits[i];
            const ec = evidenceChains[i];
            const metaTags = [
                h.prefetched ? "full-passage" : "",
                h.subQueryMatches && h.subQueryMatches > 1 ? `${h.subQueryMatches}x` : "",
                h.llmVerified ? "verified" : "",
            ]
                .filter(Boolean)
                .join(", ");
            const canonicalNote = h.canonicalUrl && h.canonicalUrl !== h.url ? ` (canonical: ${h.canonicalUrl})` : "";
            lines.push(`- [${ec.citeKey}] ${ec.date} | ${ec.entityMetric} | ${ec.claimSpan || h.snippet || h.title}\n  ${h.url}${canonicalNote}${metaTags ? ` (${metaTags})` : ""}`);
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
            scope,
            ...(scopeReason ? { scopeReason } : {}),
            recencyDays,
            domains,
            backend,
            answerSummary: safeAnswerSummary.slice(0, 5000),
            hits: cleanHits,
            ...(cleanLocalHits.length ? { localHits: cleanLocalHits } : {}),
            ...(cleanLocalHits.length ? { unifiedHits } : {}),
            evidenceChains,
            warnings: cleanWarnings,
            injectionGuard,
            typedPayload,
            ...(kbPrfContext && (kbPrfContext.matchedTopics.length || kbPrfContext.anchorTerms.length)
                ? { kbPrfContext }
                : {}),
            ...(promptPrfContext?.matchedCount ? { promptPrfContext } : {}),
            ...(subQueries.length ? { subQueries } : {}),
            ...(prefetchedUrls.length ? { prefetchedUrls } : {}),
            ...(safeConflicts.length ? { conflicts: safeConflicts } : {}),
            ...(saturationStatus ? { saturationStatus } : {}),
            ...(saturationReason ? { saturationReason } : {}),
            ...(ambiguityFilter ? { ambiguityFilter } : {}),
            ...(residualSearch ? { residualSearch } : {}),
            ...(temporalPolicy ? { temporalPolicy } : {}),
            ...(evidencePruning ? { evidencePruning } : {}),
        },
    };
}
export function formatPassageMcpResult({ url, finalUrl = "", title = "", focusQuery = "", maxChars = 4800, passageText = "", fullLength = 0, mode = "http_html", viaShadowApi = false, shadowRouteId = "", learnedShadowRoutes = [], staticityTier, ttlMs, chunksEvaluated = 0, tokenReductionPct = 0, sentencesKept = 0, dedupedSpans = 0, rawInjectionScan, usedLateInteraction = false, publishedDate = "", prfFeatures, allowLoopbackForTest = false, }) {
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
    const resolvedPolicy = staticityTier && Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
        ? { tier: staticityTier, ttlMs: Number(ttlMs) }
        : resolvePassageStaticityPolicy(resolvedUrl, focusQuery);
    const cleanLearned = Array.isArray(learnedShadowRoutes) ? learnedShadowRoutes.slice(0, 8) : [];
    const shadowTag = viaShadowApi
        ? ` (Shadow API${shadowRouteId ? ` ${shadowRouteId}` : ""})`
        : cleanLearned.length
            ? ` (Learned ${cleanLearned.length} Shadow route${cleanLearned.length === 1 ? "" : "s"})`
            : "";
    const pruneTag = tokenReductionPct > 0 ? ` (${tokenReductionPct}% pruned)` : "";
    const locatedQuote = safePassageText
        ? locateVerbatimQuoteSpan({ sourceText: safePassageText, query: focusQuery || displayTitle, maxChars: 320 })
        : {
            quoteSpan: "",
            quoteOffset: 0,
            quoteLength: 0,
            quoteFingerprint: computeContentFingerprint(""),
            contentFingerprint: computeContentFingerprint(safePassageText),
        };
    const quoteSpan = locatedQuote.quoteSpan;
    const contentFingerprint = locatedQuote.contentFingerprint || computeContentFingerprint(safePassageText);
    const guardFlagged = Boolean(titleGuard.flagged || passageGuard.flagged || rawInjectionScan?.flagged);
    const guardRisk = titleGuard.risk === "high" || passageGuard.risk === "high" || rawInjectionScan?.risk === "high"
        ? "high"
        : guardFlagged
            ? "medium"
            : "none";
    const injectionGuard = {
        flagged: guardFlagged,
        risk: guardRisk,
        reasons: Array.from(new Set([...titleGuard.reasons, ...passageGuard.reasons, ...(rawInjectionScan?.reasons || [])])).slice(0, 6),
        neutralizedCount: Math.max(titleGuard.neutralizedCount + passageGuard.neutralizedCount, titleGuard.neutralizedCount + (rawInjectionScan?.neutralizedCount || 0)),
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
        hits: [
            {
                id: "web-1",
                index: 1,
                citeKey: "W1",
                title: displayTitle,
                url: resolvedUrl,
                canonicalUrl,
                domain: extractDomainFromUrl(resolvedUrl),
                snippet: quoteSpan || safePassageText.slice(0, 240),
                ...(quoteSpan
                    ? {
                        quoteSpan,
                        quoteOffset: locatedQuote.quoteOffset,
                        quoteLength: locatedQuote.quoteLength,
                        quoteFingerprint: locatedQuote.quoteFingerprint,
                    }
                    : {}),
                contentFingerprint,
                provider: "direct_fetch",
            },
        ],
        injectionGuard,
        allowLoopbackForTest,
    });
    const effectivePrf = prfFeatures && prfFeatures.headerLine
        ? prfFeatures
        : safePassageText
            ? extractPromptPrfFeatures(safePassageText, {
                url: resolvedUrl,
                canonicalUrl,
                title: displayTitle,
                publishedDate,
            })
            : null;
    const headerLines = [
        `[W1] **${displayTitle}** — ${resolvedUrl}`,
        `Extraction: ${mode}${shadowTag} | Cache: ${resolvedPolicy.tier} (${Math.round(resolvedPolicy.ttlMs / 1000)}s) | Budget: ${safePassageText.length}/${fullLength || safePassageText.length} chars${pruneTag}${focusQuery ? ` | Focus: ${sanitizeRankerText(focusQuery, 160)}` : ""}${injectionGuard.flagged ? ` | Security: ${injectionGuard.risk}_injection_neutralized` : ""}`,
    ];
    if (effectivePrf?.headerLine) {
        headerLines.push(effectivePrf.headerLine);
    }
    const header = headerLines.join("\n");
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
            fingerprint: contentFingerprint,
            contentFingerprint,
            quoteSpan,
            quoteOffset: locatedQuote.quoteOffset,
            quoteLength: locatedQuote.quoteLength,
            quoteFingerprint: locatedQuote.quoteFingerprint,
            ...(effectivePrf?.headerLine ? { prfFeatures: effectivePrf } : {}),
            passageText: safePassageText,
            injectionGuard,
            typedPayload,
        },
    };
}
export function formatVerifyClaimsMcpResult({ verdicts = [], hits = [], backend = "gemini_grounding", referenceReadErrors = [], conflicts = [], summaryStats, usedCachedChunksCount = 0, allowLoopbackForTest = false, }) {
    const { hits: safeUrlHits, blockedUrls } = filterSafePublicWebHits(hits, { allowLoopbackForTest });
    const guardReasons = [];
    let guardRisk = "none";
    let neutralizedCount = 0;
    const trackGuard = (res) => {
        if (!res.flagged)
            return;
        guardRisk = res.risk === "high" || guardRisk === "high" ? "high" : "medium";
        neutralizedCount += res.neutralizedCount;
        guardReasons.push(...res.reasons);
    };
    const cleanHits = assignWebCiteKeys(safeUrlHits);
    const normalizedVerdicts = (Array.isArray(verdicts) ? verdicts : []).map(v => {
        const { verdict, semanticCiteClass } = normalizeSemanticCiteVerdict(v.verdict);
        const rg = sanitizeWebEvidenceField(v.rationale || "", { maxChars: 400, fieldName: "verdict_rationale" });
        trackGuard(rg);
        const safeSpans = (Array.isArray(v.evidenceSpans) ? v.evidenceSpans : [])
            .filter(sp => sp?.url && validatePublicWebUrl(sp.url, { allowLoopbackForTest }).ok)
            .map(sp => {
            const sg = sanitizeWebEvidenceField(sp.quoteSpan || "", {
                maxChars: 300,
                fieldName: "span_quote",
                preserveNewlines: true,
            });
            trackGuard(sg);
            const quoteSpanClean = sg.cleanText;
            return {
                ...sp,
                quoteSpan: quoteSpanClean,
                ...(Number.isFinite(Number(sp.quoteOffset)) && Number(sp.quoteOffset) >= 0
                    ? { quoteOffset: Math.round(Number(sp.quoteOffset)) }
                    : {}),
                ...(Number.isFinite(Number(sp.quoteLength)) && Number(sp.quoteLength) >= 0
                    ? { quoteLength: Math.round(Number(sp.quoteLength)) }
                    : { quoteLength: quoteSpanClean.length }),
                ...(sp.quoteFingerprint
                    ? { quoteFingerprint: String(sp.quoteFingerprint) }
                    : { quoteFingerprint: computeContentFingerprint(quoteSpanClean) }),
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
            ...(v.spanEntailmentStatus ? { spanEntailmentStatus: v.spanEntailmentStatus } : {}),
            ...(v.phantomCitationBlocked ? { phantomCitationBlocked: true } : {}),
        };
    });
    const computedStats = summaryStats || {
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
    const injectionGuard = {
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
    const lines = [
        `[Web Claim Verification | backend: ${backend}${cacheNote} | SemanticCite: ${computedStats.supported} Supported, ${computedStats.partiallySupported} Partially Supported, ${computedStats.unsupported} Unsupported, ${computedStats.uncertain} Uncertain${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
        "",
        "## Claim Verdicts",
    ];
    for (let i = 0; i < normalizedVerdicts.length; i += 1) {
        const v = normalizedVerdicts[i];
        const refs = v.citeKeys.length ? ` [${v.citeKeys.join(", ")}]` : "";
        lines.push(`${i + 1}. **${v.verdict.toUpperCase()}** (${v.semanticCiteClass}, ${Math.round(v.confidence * 100)}%)${refs}: ${v.claim}\n   ${v.rationale}`);
        if (Array.isArray(v.evidenceSpans) && v.evidenceSpans.length) {
            for (const sp of v.evidenceSpans.slice(0, 2)) {
                const proofTag = Number.isFinite(Number(sp.quoteOffset)) && sp.quoteFingerprint
                    ? ` (@${sp.quoteOffset}, ${sp.quoteFingerprint})`
                    : "";
                lines.push(`   Quote [${sp.citeKey}]: ${sp.quoteSpan}${proofTag}`);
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
export function formatWatchDeltaMcpResult({ target, sinceIso = "", recencyDays = 7, isUrl = false, backend = "gemini_grounding", summary = "", fingerprint = "", hits = [], warnings = [], allowLoopbackForTest = false, }) {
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
    const injectionGuard = {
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
    const lines = [
        `[Web Watch Delta | mode: ${isUrl ? "url_snapshot" : "topic_feed"} | backend: ${backend} | window: ${recencyDays}d${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
        `Target: ${sanitizeRankerText(target, 320)}${sinceIso ? ` (since ${sinceIso})` : ""}`,
    ];
    if (fingerprint)
        lines.push(`Snapshot Fingerprint: ${fingerprint}`);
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
//# sourceMappingURL=web-search-mcp.js.map