// Parallel search planning, PromptPRF, LiR3AG tuples, KB catalog PRF expansion, RRF hybrid fusion, and residual search.
import { decomposeQueryClausesDetailed, tokenizeQuery } from "../data/search/lexical.js";
import { normalizeDbsf, sanitizeRankerText } from "../data/search/rerank-cdu.js";
import { matchesCurriculumPredicates, normalizeCurriculumPredicates, resolveItemCurriculumProfile, } from "../data/search/curriculum.js";
import { extractQueryHardnessFeatures } from "../data/qbat.js";
import { WEB_BOILERPLATE_HEADING_RE, assignWebCiteKeys, canonicalizeWebSearchUrl, computeContentFingerprint, extractBestQuoteSpan, extractDomainFromUrl, filterHitsByDomains, normalizeDomainList, sanitizeWebEvidenceField, } from "./web-search-normalize.js";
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
        for (let idx = 0; idx < decomp.clauses.length; idx++) {
            if (decomp.signs?.[idx] === -1)
                continue;
            const cleanClause = String(decomp.clauses[idx] || "").replace(/\s+/g, " ").trim();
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
        if (candidates.length === 1 && isComparativeOrMulti) {
            const splitParts = cleanQuery
                .split(/\b(?:vs\.?|versus|and\s+compare|compare)\b/i)
                .map(p => p.replace(/\s+/g, " ").trim())
                .filter(p => p.length >= 6);
            for (const part of splitParts) {
                const low = part.toLowerCase();
                if (seenSig.has(low))
                    continue;
                seenSig.add(low);
                candidates.push(part);
                if (candidates.length >= maxClauses)
                    break;
            }
        }
    }
    return {
        subQueries: candidates.slice(0, maxClauses),
        isMultiFacet: candidates.length > 1 || isComparativeOrMulti,
        hardnessScore: Number(hardness?.ambiguityRatio || 0),
        clauses: decomp.clauses.filter((_, idx) => decomp.signs?.[idx] !== -1),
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
    const rawClauses = (decomp.clauses || []).filter((c, idx) => decomp.signs?.[idx] !== -1 && !/^thought process habit trap/i.test(c));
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
        .replace(/(?:^|\s)-?site:[^\s]*/gi, " ")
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
export function extractKbCatalogPrfAnchors({ query = "", catalog = null, maxAnchorTerms = 4, exam, exams, examMask, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict = false, } = {}) {
    const cleanQuery = String(query || "").replace(/\s+/g, " ").trim();
    const curriculumPreds = normalizeCurriculumPredicates({
        exam,
        exams,
        examMask,
        stage,
        stages,
        stageMask,
        syllabusNode,
        syllabusNodes,
        syllabusMask,
        curriculumStrict,
    });
    const baseGate = curriculumPreds.hasCurriculumPredicates
        ? {
            active: true,
            ...(curriculumPreds.examTargets?.length ? { exams: curriculumPreds.examTargets, examMask: curriculumPreds.examMask } : {}),
            ...(curriculumPreds.stageTargets?.length
                ? { stages: curriculumPreds.stageTargets, stageMask: curriculumPreds.stageMask }
                : {}),
            ...(curriculumPreds.syllabusNodes?.length
                ? { syllabusNodes: curriculumPreds.syllabusNodes, syllabusMask: curriculumPreds.syllabusMask }
                : {}),
            ...(curriculumPreds.curriculumStrict ? { curriculumStrict: true } : {}),
            prunedCount: 0,
            admissibleCount: 0,
        }
        : undefined;
    if (!cleanQuery || !catalog || typeof catalog !== "object") {
        return {
            matchedTopics: [],
            anchorTerms: [],
            expandedQuery: cleanQuery,
            isShortOrUnderspecified: false,
            hasRelevantLocalTopics: false,
            relevanceScore: 0,
            ...(baseGate ? { curriculumGate: baseGate } : {}),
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
    const rawTopics = Array.isArray(catalog.topics) ? catalog.topics : [];
    const rawGeneralShards = Array.isArray(catalog.general_shards) ? catalog.general_shards : [];
    // Pre-Retrieval Curriculum-Gated Admissibility (CHSR-RRF / CERB): filter catalog shards BEFORE PRF & bridge expansion
    let curriculumPrunedCount = 0;
    const blockedBridgeCodes = new Set();
    const topics = [];
    for (const t of rawTopics) {
        if (!t || typeof t !== "object")
            continue;
        const tKey = String(t.topic_key || t.key || "").trim();
        if (curriculumPreds.hasCurriculumPredicates && !matchesCurriculumPredicates(t, curriculumPreds, { isShardMeta: true })) {
            curriculumPrunedCount += 1;
            if (tKey)
                blockedBridgeCodes.add(`t:${tKey}`);
            continue;
        }
        topics.push(t);
    }
    const generalShards = [];
    for (const s of rawGeneralShards) {
        if (!s || typeof s !== "object")
            continue;
        const sId = String(s.shard_id || String(s.shard_key || "").replace(/^__general__::/, "")).trim();
        if (curriculumPreds.hasCurriculumPredicates && !matchesCurriculumPredicates(s, curriculumPreds, { isShardMeta: true })) {
            curriculumPrunedCount += 1;
            if (sId)
                blockedBridgeCodes.add(`g:${sId}`);
            continue;
        }
        generalShards.push(s);
    }
    const entityBridge = catalog.entity_bridge && typeof catalog.entity_bridge === "object" ? catalog.entity_bridge : null;
    const ebEntries = entityBridge?.entries && typeof entityBridge.entries === "object" ? entityBridge.entries : {};
    const ebShards = Array.isArray(entityBridge?.shards) ? entityBridge.shards : [];
    const isBridgeCodeAdmissible = (code) => {
        if (!curriculumPreds.hasCurriculumPredicates)
            return true;
        if (blockedBridgeCodes.has(code))
            return false;
        if (code.startsWith("t:")) {
            const tKey = code.slice(2);
            return matchesCurriculumPredicates({ topic_key: tKey, key: tKey }, curriculumPreds, { isShardMeta: true });
        }
        if (code.startsWith("g:")) {
            const sId = code.slice(2);
            return matchesCurriculumPredicates({ shard_id: sId, shard_key: sId }, curriculumPreds, { isShardMeta: true });
        }
        return true;
    };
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
            if (!code || code === "g:misc" || !isBridgeCodeAdmissible(code))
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
                if (!code || code === "g:misc" || !isBridgeCodeAdmissible(code))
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
            const prof = resolveItemCurriculumProfile(t);
            matchedTopics.push({
                key: topicKey || title,
                title,
                subject,
                kind: "topic",
                score: Number(score.toFixed(3)),
                ...(prof.exams.length ? { exams: prof.exams, examMask: prof.examMask } : prof.examMask > 0 ? { examMask: prof.examMask } : {}),
                ...(prof.stages.length ? { stages: prof.stages, stageMask: prof.stageMask } : prof.stageMask > 0 ? { stageMask: prof.stageMask } : {}),
                ...(prof.syllabusNodes.length ? { syllabusNodes: prof.syllabusNodes, syllabusMask: prof.syllabusMask } : prof.syllabusMask > 0 ? { syllabusMask: prof.syllabusMask } : {}),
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
        const prof = resolveItemCurriculumProfile(s);
        matchedTopics.push({
            key: String(s.shard_key || shardId),
            title,
            subject: subjects[0] || shardId,
            kind: "general_shard",
            score: Number(score.toFixed(3)),
            ...(prof.exams.length ? { exams: prof.exams, examMask: prof.examMask } : prof.examMask > 0 ? { examMask: prof.examMask } : {}),
            ...(prof.stages.length ? { stages: prof.stages, stageMask: prof.stageMask } : prof.stageMask > 0 ? { stageMask: prof.stageMask } : {}),
            ...(prof.syllabusNodes.length ? { syllabusNodes: prof.syllabusNodes, syllabusMask: prof.syllabusMask } : prof.syllabusMask > 0 ? { syllabusMask: prof.syllabusMask } : {}),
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
    const curriculumGate = baseGate
        ? {
            ...baseGate,
            prunedCount: curriculumPrunedCount,
            admissibleCount: topics.length + generalShards.length,
        }
        : undefined;
    return {
        matchedTopics: matchedTopics.slice(0, 6),
        anchorTerms: topAnchorTerms,
        expandedQuery,
        isShortOrUnderspecified,
        hasRelevantLocalTopics,
        relevanceScore,
        ...(curriculumGate ? { curriculumGate } : {}),
    };
}
export function resolveWebSearchScope({ requestedScope, catalogMatch, enableKbHybrid = true, exam, exams, examMask, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict = false, } = {}) {
    const curriculumPreds = normalizeCurriculumPredicates({
        exam,
        exams,
        examMask,
        stage,
        stages,
        stageMask,
        syllabusNode,
        syllabusNodes,
        syllabusMask,
        curriculumStrict,
    });
    let curriculumGate = catalogMatch?.curriculumGate;
    if (!curriculumGate && curriculumPreds.hasCurriculumPredicates) {
        curriculumGate = {
            active: true,
            ...(curriculumPreds.examTargets?.length ? { exams: curriculumPreds.examTargets, examMask: curriculumPreds.examMask } : {}),
            ...(curriculumPreds.stageTargets?.length
                ? { stages: curriculumPreds.stageTargets, stageMask: curriculumPreds.stageMask }
                : {}),
            ...(curriculumPreds.syllabusNodes?.length
                ? { syllabusNodes: curriculumPreds.syllabusNodes, syllabusMask: curriculumPreds.syllabusMask }
                : {}),
            ...(curriculumPreds.curriculumStrict ? { curriculumStrict: true } : {}),
        };
    }
    let hasRelevantLocal = Boolean(catalogMatch?.hasRelevantLocalTopics);
    let gatedOutByScopeFilter = false;
    if (hasRelevantLocal && curriculumPreds.hasCurriculumPredicates && Array.isArray(catalogMatch?.matchedTopics)) {
        const admissibleTopics = catalogMatch.matchedTopics.filter(m => matchesCurriculumPredicates({
            topic_key: m.key,
            key: m.key,
            title: m.title,
            subject: m.subject,
            ...(m.exams ? { exams: m.exams } : {}),
            ...(m.examMask ? { exam_mask: m.examMask } : {}),
            ...(m.stages ? { stages: m.stages } : {}),
            ...(m.stageMask ? { stage_mask: m.stageMask } : {}),
            ...(m.syllabusNodes ? { syllabus_nodes: m.syllabusNodes } : {}),
            ...(m.syllabusMask ? { syllabus_mask: m.syllabusMask } : {}),
        }, curriculumPreds, { isShardMeta: true }));
        const blockedHere = catalogMatch.matchedTopics.length - admissibleTopics.length;
        if (blockedHere > 0 && curriculumGate) {
            curriculumGate = {
                ...curriculumGate,
                prunedCount: (curriculumGate.prunedCount || 0) + blockedHere,
                admissibleCount: admissibleTopics.length,
            };
        }
        if (!admissibleTopics.some(m => m.score >= 2.2)) {
            hasRelevantLocal = false;
            gatedOutByScopeFilter = true;
        }
    }
    if (requestedScope === "web" || requestedScope === "hybrid" || requestedScope === "local") {
        return {
            scope: requestedScope,
            requestedScope,
            autoSelected: false,
            reason: `explicit_${requestedScope}_scope`,
            ...(curriculumGate ? { curriculumGate } : {}),
        };
    }
    if (enableKbHybrid && hasRelevantLocal) {
        return {
            scope: "hybrid",
            autoSelected: true,
            reason: "relevant_local_kb_topics_matched",
            ...(curriculumGate ? { curriculumGate } : {}),
        };
    }
    const noLocalReason = gatedOutByScopeFilter || (curriculumGate?.active && (curriculumGate.prunedCount || 0) > 0)
        ? "curriculum_gated_no_admissible_local_topics"
        : "no_relevant_local_kb_topics";
    return {
        scope: "web",
        autoSelected: true,
        reason: enableKbHybrid ? noLocalReason : "kb_hybrid_disabled",
        ...(curriculumGate ? { curriculumGate } : {}),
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
    const rawWebList = Array.isArray(webHits) ? webHits : [];
    const cleanWeb = assignWebCiteKeys(rawWebList);
    const webByUrl = new Map();
    for (const w of rawWebList) {
        const canon = canonicalizeWebSearchUrl(String(w?.canonicalUrl || w?.url || "")) || String(w?.url || "");
        if (canon && !webByUrl.has(canon))
            webByUrl.set(canon, w);
        if (w?.url && !webByUrl.has(w.url))
            webByUrl.set(w.url, w);
    }
    for (const w of cleanWeb) {
        const orig = webByUrl.get(w.canonicalUrl || "") || webByUrl.get(w.url);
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
            if (orig.syllabusMeta)
                w.syllabusMeta = orig.syllabusMeta;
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
    const invRankScale = 1 / (cleanK + 1);
    const qToks = tokenizeQuery(String(query || "")).origTokens.filter(t => !RESIDUAL_DIRECTIVE_VERBS.has(t));
    const combined = [];
    const rawWebScores = cleanWeb.map(w => Math.max(0, Number(w.rrfScore ?? w.score ?? 0)));
    const hasWebScores = rawWebScores.some(s => s > 0);
    const normWebScores = hasWebScores
        ? normalizeDbsf(rawWebScores)
        : cleanWeb.map((_, idx) => (cleanK + 1) / (cleanK + idx + 1));
    cleanWeb.forEach((w, idx) => {
        const webRank = idx + 1;
        const baseDbsf = (normWebScores[idx] ?? 0) * invRankScale;
        const hay = `${w.title} ${w.quoteSpan || w.snippet}`.toLowerCase();
        const overlap = qToks.length ? qToks.filter(t => hay.includes(t)).length / qToks.length : 0;
        const unifiedRrfScore = Number((baseDbsf + overlap * 0.002).toFixed(6));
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
            ...(w.syllabusMeta ? { syllabusMeta: w.syllabusMeta } : {}),
            _lexOverlap: overlap,
        });
    });
    const rawLocalScores = cleanLocal.map(lh => Math.max(0, Number(lh.score ?? lh.rrfScore ?? 0)));
    const hasLocalScores = rawLocalScores.some(s => s > 0);
    const normLocalScores = hasLocalScores
        ? normalizeDbsf(rawLocalScores)
        : cleanLocal.map((_, idx) => (cleanK + 1) / (cleanK + idx + 1));
    cleanLocal.forEach((lh, idx) => {
        const localRank = idx + 1;
        const baseDbsf = (normLocalScores[idx] ?? 0) * invRankScale;
        const hay = `${lh.title} ${lh.subject || ""} ${lh.topicKey || ""} ${lh.snippet}`.toLowerCase();
        const overlap = qToks.length ? qToks.filter(t => hay.includes(t)).length / qToks.length : 0;
        const bridgeBonus = lh.viaGraph || lh.viaBridge ? 0.0008 : 0;
        const unifiedRrfScore = Number((baseDbsf + overlap * 0.002 + bridgeBonus).toFixed(6));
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
        if (a.sourceKind === b.sourceKind)
            return 0;
        // Transitive alternating interleave when tied at identical score, overlap, and channel rank.
        const preferWeb = ra % 2 === 1;
        if (a.sourceKind === "web")
            return preferWeb ? -1 : 1;
        return preferWeb ? 1 : -1;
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
    const normalizeProviderFamily = (p) => {
        const low = String(p || "web").toLowerCase().trim();
        if (/^(?:rbi_rss|sebi_rss|pib_rss|un_news_rss|wto_news_rss|budget_releases)$/.test(low)) {
            return "official_rss";
        }
        return low || "web";
    };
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
            const fam = normalizeProviderFamily(h.provider || res.backend);
            const existing = byCanonicalUrl.get(canon);
            if (!existing) {
                const pSet = new Set([fam]);
                byCanonicalUrl.set(canon, {
                    ...h,
                    url: rawUrl,
                    domain: h.domain || extractDomainFromUrl(rawUrl),
                    subQueryMatches: Math.max(1, Number(h.subQueryMatches || 1)),
                    consensusProviders: Math.max(pSet.size, Number(h.consensusProviders || 1)),
                    _subMatchSet: new Set([subIdx]),
                    _providerSet: pSet,
                });
            }
            else {
                const hadSub = existing._subMatchSet.has(subIdx);
                existing._subMatchSet.add(subIdx);
                existing._providerSet.add(fam);
                if (!hadSub) {
                    existing.subQueryMatches = Math.max(existing._subMatchSet.size, Number(existing.subQueryMatches || 1) + 1);
                }
                existing.consensusProviders = Math.max(existing._providerSet.size, Number(existing.consensusProviders || 1));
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
    let mergedList = Array.from(byCanonicalUrl.values()).map(({ _subMatchSet, _providerSet, ...rest }) => rest);
    if (domains.length > 0) {
        const filtered = filterHitsByDomains(mergedList, domains);
        if (filtered.length > 0) {
            const byUrlMeta = new Map(mergedList.map(m => [m.url, m]));
            mergedList = filtered.map(f => ({
                ...f,
                subQueryMatches: byUrlMeta.get(f.url)?.subQueryMatches || f.subQueryMatches || 1,
                consensusProviders: byUrlMeta.get(f.url)?.consensusProviders || f.consensusProviders || 1,
            }));
        }
    }
    mergedList.sort((a, b) => {
        const famDiff = Number(b.consensusProviders || 1) - Number(a.consensusProviders || 1);
        if (famDiff !== 0)
            return famDiff;
        const matchDiff = Number(b.subQueryMatches || 1) - Number(a.subQueryMatches || 1);
        if (matchDiff !== 0)
            return matchDiff;
        const scoreDiff = Number(b.score || 0) - Number(a.score || 0);
        if (Math.abs(scoreDiff) > 1e-6)
            return scoreDiff;
        return Number(a.index || 999) - Number(b.index || 999);
    });
    const cleanHits = assignWebCiteKeys(mergedList.slice(0, Math.max(1, Math.min(120, limit))));
    const cleanByUrl = new Map(mergedList.map(m => [m.url, m]));
    for (const h of cleanHits) {
        const src = cleanByUrl.get(h.url);
        if (src?.subQueryMatches)
            h.subQueryMatches = src.subQueryMatches;
        if (src?.consensusProviders && src.consensusProviders > 1)
            h.consensusProviders = src.consensusProviders;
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
//# sourceMappingURL=web-search-planning.js.map