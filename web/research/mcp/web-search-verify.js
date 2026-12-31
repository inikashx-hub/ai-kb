// SemanticCite claim verification, cross-source contradiction detection, span entailment, and [W#] MCP result formatters.
import { validatePublicWebUrl } from "../workspace/web-runner.js";
import { tokenizeQuery } from "../data/search/lexical.js";
import { detectCrossSourceContradictions, sanitizeRankerText } from "../data/search/rerank-cdu.js";
import { assignWebCiteKeys, buildWebConnectorTypedPayload, canonicalizeWebSearchUrl, computeContentFingerprint, extractClaimScalarTokens, extractDomainFromUrl, filterSafePublicWebHits, locateVerbatimQuoteSpan, resolvePassageStaticityPolicy, sanitizeWebEvidenceField, verifyQuoteSpanInSource, } from "./web-search-normalize.js";
import { buildLiragEvidenceTuple, extractPromptPrfFeatures, fuseLocalAndWebHitsRrf, normalizeKbHybridSearchHits, } from "./web-search-planning.js";
import { chunkWebMarkdownBlocks, } from "./web-search-evidence.js";
import { normalizeFactKey, normalizeTemporalDateIso, } from "./web-search-ingest.js";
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
        const newerDateIso = normalizeTemporalDateIso(c1.publishedDate || newerYear, "");
        const olderDateIso = normalizeTemporalDateIso(c2.publishedDate || olderYear, "");
        const hasTemporalOrder = Boolean(newerDateIso && olderDateIso && newerDateIso > olderDateIso);
        const tag1 = c1.citeKey ? `[${c1.citeKey}]` : c1.title || "Source A";
        const tag2 = c2.citeKey ? `[${c2.citeKey}]` : c2.title || "Source B";
        const highlightedNote = newerYear && olderYear && newerYear !== olderYear
            ? `${tag1} (${newerYear}) states ${c1.valueText} while ${tag2} (${olderYear}) states ${c2.valueText} — newer ${newerYear} source (${tag1}) supersedes earlier figure.`
            : hasTemporalOrder
                ? `${tag1} (${newerDateIso}) states ${c1.valueText} while ${tag2} (${olderDateIso}) states ${c2.valueText} — newer ${newerDateIso} source (${tag1}) supersedes earlier figure.`
                : `${tag1} states ${c1.valueText} vs ${tag2} stating ${c2.valueText} — verify latest policy/spec.`;
        let supersessionEdge;
        if (hasTemporalOrder && c1.valueText && c2.valueText && String(c1.valueText).toLowerCase() !== String(c2.valueText).toLowerCase()) {
            const factKey = normalizeFactKey(String(conflict?.topicLabel || "policy_metric"), String(conflict?.unit || "num"));
            const oldFp = computeContentFingerprint(`${factKey}|${c2.valueText}|${olderDateIso}|${c2.url || ""}`).slice(0, 10);
            const newFp = computeContentFingerprint(`${factKey}|${c1.valueText}|${newerDateIso}|${c1.url || ""}`).slice(0, 10);
            const supersedesId = `fact:${factKey.replace(/[^a-z0-9:_-]+/gi, "_").slice(0, 40)}:${olderDateIso}:${oldFp}`;
            const newFactId = `fact:${factKey.replace(/[^a-z0-9:_-]+/gi, "_").slice(0, 40)}:${newerDateIso}:${newFp}`;
            const n1 = typeof c1.normVal === "number" ? c1.normVal : undefined;
            const n2 = typeof c2.normVal === "number" ? c2.normVal : undefined;
            const numericDelta = n1 !== undefined && n2 !== undefined ? Number((n1 - n2).toFixed(4)) : undefined;
            supersessionEdge = {
                edgeId: `edge:${computeContentFingerprint(`${supersedesId}->${newFactId}`).slice(0, 12)}`,
                factKey,
                label: String(conflict?.topicLabel || factKey),
                supersedes_id: supersedesId,
                new_fact_id: newFactId,
                old_value: String(c2.valueText),
                new_value: String(c1.valueText),
                unit: String(conflict?.unit || "num"),
                ...(numericDelta !== undefined ? { numeric_delta: numericDelta } : {}),
                valid_from: newerDateIso,
                valid_to: newerDateIso,
                ingested_at: new Date().toISOString(),
                ...(c2.url ? { older_url: String(c2.url) } : {}),
                ...(c1.url ? { newer_url: String(c1.url) } : {}),
                older_date: olderDateIso,
                newer_date: newerDateIso,
                reason: "contradiction_temporal_supersession",
                isTemporalSupersession: true,
            };
        }
        return {
            ...conflict,
            claims: sortedClaims.map((cl, idx) => ({ ...cl, isNewer: idx === 0 })),
            ...(c1.citeKey ? { newerCiteKey: c1.citeKey } : {}),
            ...(newerYear ? { newerYear } : {}),
            ...(c1.url ? { newerUrl: c1.url } : {}),
            ...(c2.citeKey ? { olderCiteKey: c2.citeKey } : {}),
            ...(olderYear ? { olderYear } : {}),
            ...(c2.url ? { olderUrl: c2.url } : {}),
            ...(supersessionEdge ? { supersessionEdge } : {}),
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
        "Handle cross-lingual Hindi/Hinglish claims semantically (e.g. 'nahi hai' = is not, 'sirf X' = only X); mark supported when the English excerpt matches the exact entity and negated/exclusive number.",
        'Return ONLY valid JSON: {"verdicts":[{"claim":"...","verdict":"supported|partially_supported|contradicted|unverified","confidence":0.0,"rationale":"...","evidenceQuote":"exact short verbatim phrase","sourceIndices":[1]}]}',
        sourcesText ? `\nEvidence Excerpts:\n${sourcesText}` : "\n(No evidence excerpts available.)",
        `\nClaims:\n${claims.map((c, i) => `${i + 1}. ${sanitizeRankerText(c, 420)}`).join("\n")}`,
    ].join("\n");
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
    const HINGLISH_FILLER_RE = /^(?:ke|ka|ki|ko|me|mein|se|par|pe|hai|hain|tha|the|thi|ho|aur|ya|sirf|nahi|nahin|liye|wala|wale|kitna|kya|batao)$/;
    const rawClaimToks = tokenizeQuery(cleanClaim).origTokens;
    const nonFillerToks = rawClaimToks.filter(t => !HINGLISH_FILLER_RE.test(t));
    const claimToks = nonFillerToks.length > 0 ? nonFillerToks : rawClaimToks;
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
    const allClaimQuantMetrics = claimScalars.filter(n => !/^20\d{2}$/.test(n));
    // Ignore explicitly negated numbers (e.g. "₹3 Cr nahi hai, sirf ₹1 Cr hai" / "not ₹3 Cr") when positive metrics exist
    const positiveQuantMetrics = allClaimQuantMetrics.filter(n => {
        const m = n.match(/^([^\d]*)(\d+(?:\.\d+)?)(.*)$/);
        const corePattern = m
            ? `${m[1] ? `(?:${m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})?\\s*` : "\\b"}${m[2].replace(/\./g, "\\.")}${m[3] ? `\\s*${m[3].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b` : "\\b"}`
            : n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const negAfter = new RegExp(`${corePattern}[^.,;]{0,20}\\b(?:nahi|nahin|not|never)\\b`, "i");
        const negBefore = new RegExp(`\\b(?:not|no|never|instead\\s+of)\\b[^.,;]{0,14}${corePattern}`, "i");
        return !negAfter.test(cleanClaim) && !negBefore.test(cleanClaim);
    });
    const claimQuantMetrics = positiveQuantMetrics.length > 0 ? positiveQuantMetrics : allClaimQuantMetrics;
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
    const allScalarsExact = scalarCount > 0 && scalarMatchedCount === scalarCount;
    const entailedThresholdMet = requiredScalarsMet &&
        (spanCoverage >= 0.56 || (allScalarsExact && spanCoverage >= 0.48)) &&
        (predicateToks.length === 0 || predicateCoverage >= (allScalarsExact && spanCoverage >= 0.56 ? 0.38 : 0.48));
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
export function formatRealtimeSearchMcpResult({ query, mode, scope = "web", scopeReason = "", recencyDays = 0, domains = [], backend, answerSummary = "", hits = [], localHits = [], warnings = [], subQueries = [], prefetchedUrls = [], conflicts = [], saturationStatus, saturationReason = "", ambiguityFilter, residualSearch, promptPrfContext, kbPrfContext, prfByUrl, temporalPolicy, evidencePruning, curriculumGate, knowledgeTracing, allowLoopbackForTest = false, blockedUrlsCount = 0, }) {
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
            if (Number(orig.consensusProviders || 0) > 1)
                ch.consensusProviders = Number(orig.consensusProviders);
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
            if (orig.syllabusMeta)
                ch.syllabusMeta = orig.syllabusMeta;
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
    const effectiveGate = curriculumGate || kbPrfContext?.curriculumGate || null;
    if (effectiveGate?.active) {
        const gateParts = [
            effectiveGate.exams?.length ? `exam=${effectiveGate.exams.join(",")}` : "",
            effectiveGate.stages?.length ? `stage=${effectiveGate.stages.join(",")}` : "",
            effectiveGate.syllabusNodes?.length ? `syllabus=${effectiveGate.syllabusNodes.join(",")}` : "",
            typeof effectiveGate.prunedCount === "number" && effectiveGate.prunedCount > 0
                ? `pruned=${effectiveGate.prunedCount}`
                : "",
        ].filter(Boolean);
        if (gateParts.length)
            lines.push(`Curriculum Gate: ${gateParts.join(" | ")}`);
    }
    if (knowledgeTracing?.matched) {
        const ktParts = [
            knowledgeTracing.primaryTopic ? `topic=${knowledgeTracing.primaryTopic}` : "",
            knowledgeTracing.recommendedMode ? `mode=${knowledgeTracing.recommendedMode}` : "",
            knowledgeTracing.hasHighConfMistake ? "high-conf" : "",
            Number(knowledgeTracing.prerequisitePenalty || 0) >= 0.16 && knowledgeTracing.triggeredByPrereqs?.length
                ? `prereq=${knowledgeTracing.triggeredByPrereqs.join(",")}`
                : "",
            Number(knowledgeTracing.boostedHitsCount || 0) > 0
                ? `boosted=${knowledgeTracing.boostedHitsCount}(x${Number(knowledgeTracing.maxBoostFactor || 1).toFixed(2)})`
                : "",
        ].filter(Boolean);
        if (ktParts.length)
            lines.push(`KT Priority (TutorLLM+CPF): ${ktParts.join(" | ")}`);
    }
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
        const modeLabel = ambiguityFilter.dualOrder
            ? "dual-order"
            : ambiguityFilter.selectionMode === "dual_end"
                ? "single-pass DualEnd"
                : "single-pass";
        lines.push(`Ambiguity Filter: ${modeLabel} (${ambiguityFilter.thinkingLevel}) | kept ${ambiguityFilter.keptCount}/${ambiguityFilter.poolSize}, dropped ${ambiguityFilter.droppedCount}`);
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
                    h?.syllabusMeta ? `${h.syllabusMeta.exam}/${h.syllabusMeta.stage}/${h.syllabusMeta.subject}` : "",
                    h?.syllabusMeta?.circularId ? `circ=${h.syllabusMeta.circularId}` : "",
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
                h.syllabusMeta ? `${h.syllabusMeta.exam}/${h.syllabusMeta.stage}/${h.syllabusMeta.subject}` : "",
                h.syllabusMeta?.circularId ? `circ=${h.syllabusMeta.circularId}` : "",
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
            ...(effectiveGate?.active ? { curriculumGate: effectiveGate } : {}),
            ...(knowledgeTracing?.matched ? { knowledgeTracing } : {}),
        },
    };
}
export function formatPassageMcpResult({ url, finalUrl = "", title = "", focusQuery = "", maxChars = 4800, passageText = "", fullLength = 0, mode = "http_html", viaShadowApi = false, shadowRouteId = "", learnedShadowRoutes = [], staticityTier, ttlMs, chunksEvaluated = 0, tokenReductionPct = 0, sentencesKept = 0, dedupedSpans = 0, rawInjectionScan, usedLateInteraction = false, publishedDate = "", prfFeatures, tables = [], layoutGraphSummary, colpaliPatches = [], allowLoopbackForTest = false, }) {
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
    const cleanTables = (Array.isArray(tables) ? tables : []).slice(0, 12).map(t => ({
        tableId: t.tableId,
        headers: t.headers,
        rowCount: t.rowCount,
        colCount: t.colCount,
        pageStart: t.pageStart,
        pageEnd: t.pageEnd,
        ...(t.caption ? { caption: t.caption } : {}),
        ...(t.sectionHeading ? { sectionHeading: t.sectionHeading } : {}),
        ...(Array.isArray(t.consolidatedFromPages) ? { consolidatedFromPages: t.consolidatedFromPages } : {}),
        cellProvenanceCount: Array.isArray(t.cellProvenance) ? t.cellProvenance.length : 0,
    }));
    const cleanPatches = (Array.isArray(colpaliPatches) ? colpaliPatches : []).slice(0, 16);
    const headerLines = [
        `[W1] **${displayTitle}** — ${resolvedUrl}`,
        `Extraction: ${mode}${shadowTag} | Cache: ${resolvedPolicy.tier} (${Math.round(resolvedPolicy.ttlMs / 1000)}s) | Budget: ${safePassageText.length}/${fullLength || safePassageText.length} chars${pruneTag}${focusQuery ? ` | Focus: ${sanitizeRankerText(focusQuery, 160)}` : ""}${injectionGuard.flagged ? ` | Security: ${injectionGuard.risk}_injection_neutralized` : ""}`,
    ];
    if (cleanTables.length || cleanPatches.length || layoutGraphSummary) {
        const tableIdsTag = cleanTables.length
            ? `${cleanTables.length} table${cleanTables.length === 1 ? "" : "s"} (${cleanTables.map(t => t.tableId).join(", ")})`
            : "0 tables";
        const consolidatedCount = cleanTables.filter(t => Array.isArray(t.consolidatedFromPages) && t.consolidatedFromPages.length > 1).length;
        const pagesTag = layoutGraphSummary?.pageCount ? ` | Pages: ${layoutGraphSummary.pageCount}` : "";
        const consTag = consolidatedCount > 0 ? ` | Consolidated: ${consolidatedCount}` : "";
        const patchTag = cleanPatches.length ? ` | ColPali Patches: ${cleanPatches.length}` : "";
        headerLines.push(`Layout (LAD-RAG/LingDT): ${tableIdsTag}${consTag}${pagesTag}${patchTag}`);
    }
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
            ...(cleanTables.length ? { tables: cleanTables } : {}),
            ...(layoutGraphSummary ? { layoutGraphSummary } : {}),
            ...(cleanPatches.length ? { colpaliPatches: cleanPatches } : {}),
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
export function formatVerifyClaimsMcpResult({ verdicts = [], hits = [], backend = "gemini_grounding", referenceReadErrors = [], conflicts = [], summaryStats, usedCachedChunksCount = 0, kbPromotion = null, allowLoopbackForTest = false, }) {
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
    const promoNote = kbPromotion && (Number(kbPromotion.promotedCount || 0) > 0 || kbPromotion.consolidated)
        ? ` | MVCC promoted: ${Number(kbPromotion.promotedCount || 0)}${kbPromotion.withMuveraFdeCount ? ` (FDE:${kbPromotion.withMuveraFdeCount})` : ""}${kbPromotion.consolidated ? ` [consolidated v${kbPromotion.slabVersion || 1}]` : ""}`
        : "";
    const lines = [
        `[Web Claim Verification | backend: ${backend}${cacheNote}${promoNote} | SemanticCite: ${computedStats.supported} Supported, ${computedStats.partiallySupported} Partially Supported, ${computedStats.unsupported} Unsupported, ${computedStats.uncertain} Uncertain${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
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
            ...(kbPromotion ? { kbPromotion } : {}),
        },
    };
}
export function formatWatchDeltaMcpResult({ target, sinceIso = "", recencyDays = 7, isUrl = false, backend = "gemini_grounding", summary = "", fingerprint = "", hits = [], warnings = [], conflicts = [], supersessions = null, cacheInvalidation = null, refreshQueue = [], allowLoopbackForTest = false, }) {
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
    const safeConflicts = Array.isArray(conflicts) ? conflicts : [];
    const safeEdges = Array.isArray(supersessions?.edges) ? supersessions.edges : [];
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
        keyEntities: [
            ...(fingerprint ? [{ kind: "fingerprint", value: fingerprint }] : []),
            ...safeEdges.slice(0, 4).map(e => ({ kind: "supersedes", value: `${e.label}: ${e.old_value} -> ${e.new_value} (${e.valid_from})` })),
        ],
        hits: cleanHits,
        injectionGuard,
        allowLoopbackForTest,
    });
    const lines = [
        `[Web Watch Delta | mode: ${isUrl ? "url_snapshot" : "topic_feed"} | backend: ${backend} | window: ${recencyDays}d${safeEdges.length ? ` | superseded: ${safeEdges.length}` : ""}${injectionGuard.flagged ? ` | security: ${injectionGuard.risk}_injection_neutralized` : ""}]`,
        `Target: ${sanitizeRankerText(target, 320)}${sinceIso ? ` (since ${sinceIso})` : ""}`,
    ];
    if (fingerprint)
        lines.push(`Snapshot Fingerprint: ${fingerprint}`);
    if (safeEdges.length > 0) {
        lines.push("", "## Bi-Temporal Fact Supersessions");
        for (const e of safeEdges.slice(0, 8)) {
            lines.push(`- **${sanitizeRankerText(e.label, 80)}**: ${sanitizeRankerText(e.old_value, 40)} → **${sanitizeRankerText(e.new_value, 40)}** (valid_from: ${e.valid_from}, old valid_to: ${e.valid_to}, supersedes_id: \`${e.supersedes_id}\`)`);
        }
        if (cacheInvalidation && ((cacheInvalidation.searchEntriesInvalidated || 0) > 0 || (cacheInvalidation.passageEntriesInvalidated || 0) > 0)) {
            lines.push(`- Cache invalidated: ${cacheInvalidation.searchEntriesInvalidated || 0} search, ${cacheInvalidation.passageEntriesInvalidated || 0} passage entry(ies).`);
        }
    }
    lines.push("", "## Observed Fresh Content & Changes", safeSummary || "No recent delta detected.");
    if (safeConflicts.length > 0) {
        lines.push("", "## Detected Source Conflicts / Updates");
        for (const c of safeConflicts.slice(0, 4)) {
            if (c.recencyNote)
                lines.push(`- ${sanitizeRankerText(c.recencyNote, 260)}`);
        }
    }
    if (cleanHits.length) {
        lines.push("", "## Fresh Sources");
        for (const h of cleanHits) {
            lines.push(`- [${h.citeKey}] **${h.title}** — ${h.url}${h.publishedAt ? ` (${h.publishedAt})` : ""}`);
        }
    }
    const safeRefreshQueue = Array.isArray(refreshQueue) ? refreshQueue : [];
    if (safeRefreshQueue.length > 0) {
        lines.push("", "## Proactive Refresh Queue (KT/CPF/KARL)");
        for (const q of safeRefreshQueue.slice(0, 6)) {
            const badge = [
                `prio=${Number(q.refreshPriority || 0).toFixed(2)}`,
                `mode=${q.recommendedMode}`,
                `${q.recencyDays}d`,
                q.hasHighConfMistake ? "High-Conf" : "",
            ].filter(Boolean).join(", ");
            lines.push(`- **${sanitizeRankerText(q.topic, 80)}** (${badge}) → ${sanitizeRankerText(q.recommendedQuery, 120)}`);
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
            ...(safeConflicts.length ? { conflicts: safeConflicts } : {}),
            ...(supersessions ? { supersessions } : {}),
            ...(cacheInvalidation ? { cacheInvalidation } : {}),
            ...(safeRefreshQueue.length ? { refreshQueue: safeRefreshQueue } : {}),
            injectionGuard,
            typedPayload,
        },
    };
}
//# sourceMappingURL=web-search-verify.js.map