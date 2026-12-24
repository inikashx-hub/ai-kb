// Pure BM25F lexical, query decomposition, and tokenization utilities.
export const FINAL_FILTER_MODEL = "gemini-3.5-flash-lite";
export const FINAL_FILTER_LEVEL = "HIGH";
export const SYNONYMS = {
    rbi: ["reserve", "bank", "monetary", "mpc"],
    di: ["data", "interpretation", "chart", "table", "graph"],
    si: ["simple", "interest"],
    ci: ["compound", "interest"],
    tsd: ["time", "speed", "distance", "train", "boat"],
    nbfc: ["non", "banking", "co-lending", "finance"],
    rc: ["reading", "comprehension", "passage"],
    ga: ["general", "awareness", "banking", "current"],
    ge: ["group", "exercise", "discussion"],
    pct: ["percentage", "percent"],
    percent: ["percentage", "pct"],
    "p&l": ["profit", "loss", "discount", "markup"],
    pnl: ["profit", "loss", "discount", "markup"],
    slr: ["statutory", "liquidity", "ratio"],
    crr: ["cash", "reserve", "ratio"],
    msf: ["marginal", "standing", "facility"],
    sdf: ["standing", "deposit", "facility"],
    mpc: ["monetary", "policy", "committee"],
    psl: ["priority", "sector", "lending"],
    crar: ["capital", "adequacy", "risk"],
    lrs: ["liberalised", "remittance", "scheme"],
    cbdc: ["digital", "rupee", "wholesale", "retail"],
};
export const SEARCH_STOPWORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "have", "has", "had",
    "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
    "is", "are", "was", "were", "am", "be", "been", "being", "do", "does", "did",
    "a", "an", "of", "in", "on", "at", "to", "by", "as", "or", "into", "about",
    "there", "these", "those", "their", "then", "than", "some", "such", "also",
    "only", "more", "most", "very", "just", "like", "they", "them", "here", "each",
    "among", "none", "both", "neither", "either", "following", "answer", "question",
    "questions", "option", "options", "correct", "incorrect", "statement", "statements",
]);
export const BM25_BODY_K1 = 1.2;
// Smoothly caps saturated body weight at 1.5 * (1.2 + 1) = 3.30, strictly below qWords (3.8) and titleWords (4.2).
export const BM25_BODY_BASE_WEIGHT = 1.5;
export function normalizeCommaNumsJs(str) {
    return String(str || "").replace(/\b\d{1,3}(?:,\d{2})*,\d{3}\b/g, m => m.replace(/,/g, ""));
}
export function splitLexWords(str) {
    const rawParts = normalizeCommaNumsJs(str).toLowerCase().split(/[^a-z0-9_.\-%]+/).filter(Boolean);
    const out = [];
    for (const tok of rawParts) {
        out.push(tok);
        if (tok.includes("_") || /[a-z]-[a-z]/.test(tok)) {
            const subParts = tok.split(/[_\-]+/).filter(Boolean);
            if (subParts.length > 1) {
                for (const sub of subParts) {
                    if (sub && sub !== tok)
                        out.push(sub);
                }
            }
        }
    }
    return out;
}
export function simpleStem(w) {
    if (w.length <= 4)
        return w;
    if (w.endsWith("ies") && w.length >= 6)
        return w.slice(0, -3) + "y";
    if (w.endsWith("ing") && w.length >= 7)
        return w.slice(0, -3);
    if (w.endsWith("ed") && w.length >= 6)
        return w.slice(0, -2);
    if (w.endsWith("es") && w.length >= 6)
        return w.slice(0, -2);
    if (w.endsWith("s") && !w.endsWith("ss") && w.length >= 5)
        return w.slice(0, -1);
    return w;
}
export function tokenizeQuery(q) {
    const low = String(q || "").toLowerCase();
    const rawOrig = splitLexWords(low);
    const filtered = rawOrig.filter(w => !SEARCH_STOPWORDS.has(w) && (w.length >= 2 || /\d/.test(w)));
    const orig = filtered.length ? filtered : rawOrig;
    const origSet = new Set(orig);
    const synSet = new Set();
    if (/\bp\s*&\s*l\b/.test(low)) {
        SYNONYMS["p&l"].forEach(s => { if (!origSet.has(s))
            synSet.add(s); });
    }
    orig.forEach(t => {
        if (SYNONYMS[t]) {
            SYNONYMS[t].forEach(s => { if (!origSet.has(s))
                synSet.add(s); });
        }
    });
    return {
        origTokens: Array.from(origSet),
        synTokens: Array.from(synSet),
        allTokens: Array.from(new Set([...origSet, ...synSet])),
    };
}
export function editDistLE(a, b, maxD) {
    if (Math.abs(a.length - b.length) > maxD)
        return false;
    const dp = Array(b.length + 1).fill(0).map((_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let prev = i - 1;
        dp[0] = i;
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = dp[j];
            dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
            prev = tmp;
            if (dp[j] < rowMin)
                rowMin = dp[j];
        }
        if (rowMin > maxD)
            return false;
    }
    return dp[b.length] <= maxD;
}
export function scoreItemQuestions(item, qTokObj, rawQ, idfMap) {
    const qs = item.questions || [];
    if (!qs.length || !qTokObj.origTokens.length)
        return [];
    const { origTokens, synTokens } = qTokObj;
    const phraseTokens = origTokens.filter(t => !t.includes("_"));
    const cleanPhrase = (phraseTokens.length ? phraseTokens : origTokens).join(" ");
    const out = [];
    for (let idx = 0; idx < qs.length; idx++) {
        const qText = qs[idx];
        const qLow = normalizeCommaNumsJs(qText).toLowerCase();
        const qWords = splitLexWords(qLow);
        const qWordSet = new Set(qWords);
        let sc = 0;
        let matched = 0;
        const rawClean = String(rawQ || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
        if ((rawQ.length >= 4 && qLow.includes(rawQ)) || (rawClean.length >= 4 && qLow.includes(rawClean)))
            sc += 25;
        else if (origTokens.length >= 2 && cleanPhrase.length >= 4 && qLow.includes(cleanPhrase))
            sc += 18;
        for (const t of origTokens) {
            const idf = idfMap[t] || 1.2;
            const tRoot = simpleStem(t);
            if (qWordSet.has(t)) {
                sc += 4.2 * idf;
                matched += 1;
            }
            else if (t.length >= 4 &&
                qWords.some(w => t.length === 4
                    ? w.startsWith(t) && w.length <= 8
                    : w.startsWith(t) || (tRoot.length >= 4 && w.startsWith(tRoot)) || (t.length >= 6 && w.includes(t)))) {
                sc += 2.3 * idf;
                matched += 0.75;
            }
            else if (t.length >= 5 &&
                qWords.some(w => Math.abs(w.length - t.length) <= (t.length >= 7 ? 2 : 1) && editDistLE(t, w, t.length >= 7 ? 2 : 1))) {
                sc += 1.2 * idf;
                matched += 0.5;
            }
        }
        for (const t of synTokens) {
            if (qWordSet.has(t))
                sc += 1.1 * (idfMap[t] || 1.1);
        }
        if (sc > 0 && matched > 0) {
            if (origTokens.length > 1)
                sc *= 0.55 + matched / origTokens.length;
            out.push({ q: qText, sc, matched, idx });
        }
    }
    out.sort((a, b) => b.sc - a.sc || b.matched - a.matched || a.idx - b.idx);
    return out.slice(0, 10);
}
export function sortedHasPrefixMatch(sortedWords, t, tRoot = "") {
    const n = sortedWords?.length || 0;
    if (!n || !t || t.length < 4)
        return false;
    const lowerBound = (prefix) => {
        let lo = 0;
        let hi = n;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (sortedWords[mid] < prefix)
                lo = mid + 1;
            else
                hi = mid;
        }
        return lo;
    };
    const isFour = t.length === 4;
    let pos = lowerBound(t);
    while (pos < n) {
        const w = sortedWords[pos];
        if (!w.startsWith(t))
            break;
        if (!isFour || w.length <= 8)
            return true;
        pos++;
    }
    if (!isFour && tRoot && tRoot.length >= 4 && tRoot !== t) {
        const rPos = lowerBound(tRoot);
        if (rPos < n && sortedWords[rPos].startsWith(tRoot))
            return true;
    }
    if (t.length >= 6) {
        for (let i = 0; i < n; i++) {
            if (sortedWords[i].includes(t))
                return true;
        }
    }
    return false;
}
function extractBigramSeq(str) {
    const rawParts = normalizeCommaNumsJs(str)
        .toLowerCase()
        .split(/[^a-z0-9_.\-%]+/)
        .filter(Boolean);
    const out = [];
    for (const tok of rawParts) {
        const subParts = (tok.includes("_") || /[a-z]-[a-z]/.test(tok))
            ? tok.split(/[_\-]+/).filter(Boolean)
            : [tok];
        for (const part of subParts) {
            if (!part)
                continue;
            if (SEARCH_STOPWORDS.has(part))
                continue;
            if (part.length >= 2 || /\d/.test(part))
                out.push(part);
        }
    }
    return out;
}
function buildAdjacentBigrams(segments) {
    const bigrams = new Set();
    for (const seg of segments) {
        const seq = extractBigramSeq(seg);
        for (let i = 0; i < seq.length - 1; i++) {
            bigrams.add(`${seq[i]} ${seq[i + 1]}`);
        }
    }
    return bigrams;
}
export function parseBodyTf(rawBodyTf) {
    const tfMap = new Map();
    if (!rawBodyTf)
        return { plainText: "", tfMap };
    const rawStr = String(rawBodyTf).trim();
    if (!rawStr)
        return { plainText: "", tfMap };
    const entries = rawStr.split(/[\s,;]+/).filter(Boolean);
    const plainTokens = [];
    for (const entry of entries) {
        const m = entry.match(/^(.+?)\*(\d+)$/);
        if (entry.includes("*") && !m)
            continue;
        const rawTerm = m ? m[1] : entry;
        const rawCount = m ? Number(m[2]) : 1;
        const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
        if (!count)
            continue;
        const normTerm = normalizeCommaNumsJs(rawTerm).toLowerCase().trim();
        if (!normTerm)
            continue;
        const primaryParts = normTerm.split(/[^a-z0-9_.\-%]+/).filter(Boolean);
        for (const tok of primaryParts) {
            plainTokens.push(tok);
            tfMap.set(tok, (tfMap.get(tok) || 0) + count);
            if (tok.includes("_") || /[a-z]-[a-z]/.test(tok)) {
                const subParts = tok.split(/[_\-]+/).filter(Boolean);
                if (subParts.length > 1) {
                    for (const sub of subParts) {
                        if (sub && sub !== tok) {
                            const prev = tfMap.get(sub) || 0;
                            if (count > prev)
                                tfMap.set(sub, count);
                        }
                    }
                }
            }
        }
    }
    return { plainText: plainTokens.join(" "), tfMap };
}
export function buildDocumentBreadcrumb(it) {
    if (!it || typeof it !== "object")
        return "";
    const rec = it;
    const rawTitle = String(rec.title || "").trim();
    const partMatch = rawTitle.match(/\[Part\s+\d+\/\d+(?:\s*·\s*([^\]]+))?\]\s*$/i);
    const bracketSection = partMatch?.[1]?.trim() || "";
    const cleanTitle = rawTitle.replace(/\s*\[Part\s+\d+\/\d+[^\]]*\]\s*$/i, "").trim();
    const docTitle = String(rec.doc_title || rec.base_title || rec.parent_title || cleanTitle || "").trim();
    const sectionHeading = String(rec.section_title ||
        rec.chapter_title ||
        (Array.isArray(rec.sections) && rec.sections[0] ? rec.sections[0] : "") ||
        bracketSection ||
        "").trim();
    const parts = [];
    if (docTitle)
        parts.push(docTitle);
    if (sectionHeading) {
        const lowTitle = docTitle.toLowerCase();
        const lowSec = sectionHeading.toLowerCase();
        if (!lowTitle || (lowSec !== lowTitle && !lowTitle.includes(lowSec))) {
            parts.push(sectionHeading);
        }
    }
    return parts.join(" · ");
}
export function prepItemBm25(it) {
    if (it._bm)
        return it._bm;
    const breadcrumb = buildDocumentBreadcrumb(it);
    const titleStr = normalizeCommaNumsJs(`${it.title || ""} ${(it.subtypes || []).join(" ")} ${(it.archetypes || []).join(" ")} ${(it.hooks || []).join(" ")}`).toLowerCase();
    const qList = Array.isArray(it.questions) ? it.questions : [];
    const qStr = normalizeCommaNumsJs(qList.join(" | ")).toLowerCase();
    const metaStr = normalizeCommaNumsJs(`${(it.shifts || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.keywords || []).join(" ")} ${(it.sections || []).join(" ")} ${it.outcome || ""}`).toLowerCase();
    const parsedBodyTf = parseBodyTf(it.body_tf);
    const bodyStr = normalizeCommaNumsJs(`${breadcrumb ? `${breadcrumb} ` : ""}${(it.numbers || []).join(" ")} ${it.body_vocab || ""} ${parsedBodyTf.plainText} ${it.summary || ""}`).toLowerCase();
    const titleWords = new Set(splitLexWords(titleStr));
    const qWords = new Set(splitLexWords(qStr));
    const metaWords = new Set(splitLexWords(metaStr));
    const bodyWords = new Set(splitLexWords(bodyStr));
    const titleBigramSegments = [
        String(it.title || ""),
        ...(Array.isArray(it.subtypes) ? it.subtypes.map((s) => String(s || "")) : []),
        ...(Array.isArray(it.archetypes) ? it.archetypes.map((s) => String(s || "")) : []),
        ...(Array.isArray(it.hooks) ? it.hooks.map((s) => String(s || "")) : []),
    ];
    const titleBigrams = buildAdjacentBigrams(titleBigramSegments);
    const qBigrams = buildAdjacentBigrams(qList.map((q) => String(q || "")));
    const allWordArr = Array.from(new Set([...titleWords, ...qWords, ...metaWords, ...bodyWords])).filter(w => w.length >= 3).sort();
    const docLen = Math.max(20, bodyWords.size + metaWords.size);
    it._bm = {
        breadcrumb,
        titleStr,
        qStr,
        titleWords,
        qWords,
        metaWords,
        bodyWords,
        bodyTfMap: parsedBodyTf.tfMap,
        titleBigrams,
        qBigrams,
        allWordArr,
        docLen,
    };
    return it._bm;
}
export function extractLexicalSubClauses(rawQ) {
    const clean = String(rawQ || "").trim();
    if (!clean)
        return [];
    const rawParts = clean
        .split(/[,;+]|(?:\s+(?:where|and|vs|with|but|or)\s+)/i)
        .map(s => s.trim())
        .filter(s => s.length >= 3);
    if (rawParts.length < 2)
        return [];
    const out = [];
    const seenSig = new Set();
    for (const part of rawParts.slice(0, 5)) {
        const tokObj = tokenizeQuery(part);
        if (!tokObj.origTokens.length)
            continue;
        const sig = [...tokObj.origTokens].sort().join("|");
        if (seenSig.has(sig))
            continue;
        seenSig.add(sig);
        out.push(tokObj);
    }
    return out.length >= 2 ? out : [];
}
export function bm25fScore(item, qTokObj, rawQ, idfMap, avgDocLen = 280, precomputedSubClauses) {
    const { origTokens, synTokens } = qTokObj;
    if (!origTokens.length) {
        return {
            score: item.kind === "topic_rollup" ? 12 : item.is_kb_pattern ? 11 : item.kind === "core" ? 10 : 1,
            hits: [],
            matchedQs: [],
            lexClauseRisk: 0,
            lexMinCov: 1,
        };
    }
    const bm = prepItemBm25(item);
    const lenNorm = 0.72 + 0.28 * (bm.docLen / Math.max(40, avgDocLen));
    const matchedQs = scoreItemQuestions(item, qTokObj, rawQ, idfMap);
    let sc = 0;
    let origMatched = 0;
    const hits = [];
    const titlePhraseMatched = rawQ.length >= 4 && bm.titleStr.includes(rawQ);
    const qPhraseMatched = rawQ.length >= 4 && bm.qStr.includes(rawQ);
    if (titlePhraseMatched) {
        sc += 24;
        hits.push("Title/Hook Phrase");
    }
    if (qPhraseMatched) {
        sc += 18;
        hits.push("Exact Question Phrase");
    }
    if (matchedQs.length) {
        sc += Math.min(18, matchedQs[0].sc * 0.45);
        hits.push(`Q: "${matchedQs[0].q.slice(0, 46)}..."`);
    }
    // Adjacent-bigram proximity bonus when full exact phrase didn't already match
    const rawBigramSeq = rawQ ? extractBigramSeq(rawQ) : [];
    const queryBigramSeq = rawBigramSeq.length >= 2 ? rawBigramSeq : origTokens;
    if (queryBigramSeq.length >= 2 && (!titlePhraseMatched || !qPhraseMatched)) {
        let titleBigramHits = 0;
        let qBigramHits = 0;
        const seenQueryBigrams = new Set();
        for (let i = 0; i < queryBigramSeq.length - 1; i++) {
            const bg = `${queryBigramSeq[i]} ${queryBigramSeq[i + 1]}`;
            if (seenQueryBigrams.has(bg))
                continue;
            seenQueryBigrams.add(bg);
            if (!titlePhraseMatched && bm.titleBigrams.has(bg))
                titleBigramHits++;
            if (!qPhraseMatched && bm.qBigrams.has(bg))
                qBigramHits++;
        }
        if (titleBigramHits > 0) {
            sc += Math.min(4.4, titleBigramHits * 2.2) / lenNorm;
            hits.push("Title Bigram");
        }
        if (qBigramHits > 0) {
            sc += Math.min(3.2, qBigramHits * 1.6) / lenNorm;
            hits.push("Q Bigram");
        }
    }
    const scoreGroup = (toks, mult, isOrig) => {
        toks.forEach(t => {
            const idf = idfMap[t] || 1.2;
            const tRoot = simpleStem(t);
            let maxW = 0;
            let fieldCount = 0;
            let bestFromBody = false;
            if (bm.titleWords.has(t)) {
                maxW = Math.max(maxW, 4.2);
                fieldCount++;
            }
            if (bm.qWords.has(t)) {
                maxW = Math.max(maxW, 3.8);
                fieldCount++;
            }
            if (bm.metaWords.has(t)) {
                maxW = Math.max(maxW, 2.8);
                fieldCount++;
            }
            if (bm.bodyWords.has(t)) {
                const tf = Math.max(1, bm.bodyTfMap.get(t) || 1);
                const bodyW = BM25_BODY_BASE_WEIGHT * ((tf * (BM25_BODY_K1 + 1)) / (tf + BM25_BODY_K1 * lenNorm));
                if (bodyW > maxW) {
                    maxW = bodyW;
                    bestFromBody = true;
                }
                fieldCount++;
                if (isOrig && !hits.length)
                    hits.push(tf > 1 ? `Body: ${t} (x${tf})` : `Body: ${t}`);
            }
            if (fieldCount > 0) {
                const crossFieldBonus = Math.min(1.5, (fieldCount - 1) * 0.45);
                const sat = bestFromBody
                    ? maxW + crossFieldBonus / lenNorm
                    : (maxW + crossFieldBonus) / lenNorm;
                sc += sat * idf * mult;
                if (isOrig)
                    origMatched++;
            }
            else if (t.length >= 4) {
                const prefixMatch = sortedHasPrefixMatch(bm.allWordArr, t, tRoot);
                if (prefixMatch) {
                    sc += (1.6 / lenNorm) * idf * mult;
                    if (isOrig)
                        origMatched += 0.7;
                }
                else if (t.length >= 5) {
                    const maxD = t.length >= 7 ? 2 : 1;
                    if (bm.allWordArr.some(w => Math.abs(w.length - t.length) <= maxD && editDistLE(t, w, maxD))) {
                        sc += (1.0 / lenNorm) * idf * mult;
                        if (isOrig)
                            origMatched += 0.5;
                    }
                }
            }
        });
    };
    scoreGroup(origTokens, 1.0, true);
    scoreGroup(synTokens, 0.45, false);
    if (sc > 0 && origTokens.length > 1) {
        const cov = origMatched / origTokens.length;
        sc *= 0.6 + 0.8 * cov;
    }
    let lexClauseRisk = 0;
    let lexMinCov = 1;
    if (sc > 0) {
        const subClauses = precomputedSubClauses ?? extractLexicalSubClauses(rawQ);
        if (subClauses.length >= 2) {
            const covs = subClauses.map(sub => {
                let m = 0;
                for (const t of sub.origTokens) {
                    const tRoot = simpleStem(t);
                    if (bm.titleWords.has(t) || bm.qWords.has(t) || bm.metaWords.has(t) || bm.bodyWords.has(t)) {
                        m += 1;
                    }
                    else if (t.length >= 4 && sortedHasPrefixMatch(bm.allWordArr, t, tRoot)) {
                        m += 0.7;
                    }
                }
                if (m === 0 && sub.synTokens.length) {
                    const synHits = sub.synTokens.filter(st => bm.titleWords.has(st) || bm.qWords.has(st) || bm.metaWords.has(st) || bm.bodyWords.has(st)).length;
                    m += Math.min(0.45, synHits * 0.25);
                }
                return Math.min(1, m / sub.origTokens.length);
            });
            const meanCov = covs.reduce((a, b) => a + b, 0) / covs.length;
            lexMinCov = Math.min(...covs);
            const downSq = covs.reduce((acc, c) => {
                const d = Math.max(0, meanCov - c);
                return acc + d * d;
            }, 0);
            lexClauseRisk = Math.sqrt(downSq / covs.length);
            const riskMult = Math.max(0.78, Math.min(1.08, 1.0 - 0.18 * lexClauseRisk + 0.08 * lexMinCov));
            sc *= riskMult;
        }
    }
    if (sc > 0 && item.kind === "topic_rollup")
        sc += 2.2;
    if (sc > 0 && item.is_kb_pattern)
        sc += 1.5;
    return { score: sc, hits, matchedQs, lexClauseRisk, lexMinCov };
}
const LONG_QUERY_FILLER_WORDS_RE = /^(?:i|am|was|were|have|has|had|been|being|do|does|did|can|could|would|should|may|might|will|shall|please|pls|help|me|my|we|our|you|your|they|their|them|this|that|these|those|here|there|very|really|actually|basically|simply|just|always|keep|getting|trying|solve|solving|understand|explain|tell|about|regarding|question|questions|problem|problems|mock|exam|test|suppose|consider|given|below|above|someone|somehow|something|anything|confused|confusion|stick|stuck|feel)$/;
const RM3_BOILERPLATE_RE = /^(?:parts?|based|distilled|bundles?|compendium|implemented|overview|chapters?|index|document|section|page|summary|inikashx|units?|notes?)$/;
function isEligibleRm3Term(term, excludedSet) {
    if (!term || term.length < 3 || term.length > 28)
        return false;
    if (term.includes(".") || term.includes("/") || term.includes("\\"))
        return false;
    if (excludedSet.has(term) ||
        excludedSet.has(simpleStem(term)) ||
        SEARCH_STOPWORDS.has(term) ||
        LONG_QUERY_FILLER_WORDS_RE.test(term) ||
        RM3_BOILERPLATE_RE.test(term))
        return false;
    if (!/[a-z]/.test(term))
        return false;
    if (/^[0-9a-f]{12,}$/i.test(term))
        return false;
    if (term.includes("://") || term.includes("http"))
        return false;
    return true;
}
/**
 * Classical RM3 / Rocchio Pseudo-Relevance Lexical Expansion (Lavrenko & Croft; arXiv:2511.19349):
 * Extracts consensus expansion terms from top Pass-1 feedback documents weighted by softmax
 * relevance P(D|Q), multi-field BM25F salience, and corpus IDF, then blends via (1 - lambda)
 * without LLM calls or index changes.
 */
export function extractRm3ExpansionTerms(candidates = [], qTokObj, opts = {}) {
    const lambda = Math.max(0.1, Math.min(0.95, Number(opts.lambda ?? 0.65)));
    const origTokens = qTokObj?.origTokens || [];
    const synTokens = qTokObj?.synTokens || [];
    if (!origTokens.length || !Array.isArray(candidates) || !candidates.length) {
        return { terms: [], lambda, fbDocCount: 0 };
    }
    const fbDocs = Math.max(2, Math.min(10, Math.floor(Number(opts.fbDocs ?? 5))));
    const maxTerms = Math.max(1, Math.min(12, Math.floor(Number(opts.maxTerms ?? 6))));
    const temp = Math.max(0.1, Math.min(5.0, Number(opts.temp ?? 1.0)));
    const reqMinFbDocs = opts.minFeedbackDocs !== undefined
        ? Math.max(1, Math.floor(Number(opts.minFeedbackDocs)))
        : 2;
    const scoredPool = [];
    for (const c of candidates) {
        if (!c?.it)
            continue;
        let s = 0;
        if (c.score !== undefined && Number.isFinite(Number(c.score))) {
            s = Number(c.score);
        }
        else {
            const bmVal = Number(c.bm || 0);
            const chVal = Number(c.chamfer || 0);
            if (bmVal > 0)
                s += Math.log1p(bmVal);
            if (chVal > 0)
                s += 3.0 * chVal;
        }
        if (s > 0)
            scoredPool.push({ it: c.it, score: s });
    }
    if (scoredPool.length < reqMinFbDocs) {
        return { terms: [], lambda, fbDocCount: scoredPool.length };
    }
    scoredPool.sort((a, b) => b.score - a.score);
    const selected = scoredPool.slice(0, fbDocs);
    const maxScore = selected[0].score || 1.0;
    const docWeights = new Float64Array(selected.length);
    let wSum = 0;
    for (let i = 0; i < selected.length; i++) {
        const z = (selected[i].score - maxScore) / (maxScore * temp);
        const w = Math.exp(Math.max(-20, Math.min(0, z)));
        docWeights[i] = w;
        wSum += w;
    }
    if (wSum > 0) {
        for (let i = 0; i < selected.length; i++)
            docWeights[i] /= wSum;
    }
    const excludedSet = new Set([...origTokens, ...synTokens]);
    for (const t of origTokens)
        excludedSet.add(simpleStem(t));
    const termAcc = new Map();
    const totalDocs = Math.max(selected.length + 1, Number(opts.totalDocs || 0));
    for (let i = 0; i < selected.length; i++) {
        const bm = prepItemBm25(selected[i].it);
        const pDoc = docWeights[i];
        if (pDoc <= 0)
            continue;
        const docTermWeights = new Map();
        const addFieldTerms = (words, weight, useBodyTf = false) => {
            for (const rawTerm of words) {
                if (!isEligibleRm3Term(rawTerm, excludedSet))
                    continue;
                let termW = weight;
                if (useBodyTf) {
                    const tf = Math.max(1, bm.bodyTfMap.get(rawTerm) || 1);
                    termW = weight * (1 + Math.log1p(tf));
                }
                docTermWeights.set(rawTerm, (docTermWeights.get(rawTerm) || 0) + termW);
            }
        };
        addFieldTerms(bm.titleWords, 2.2);
        addFieldTerms(bm.metaWords, 1.6);
        addFieldTerms(bm.qWords, 1.4);
        addFieldTerms(bm.bodyWords, 0.75, true);
        const lenScale = Math.pow(Math.max(20, bm.docLen), 0.7);
        for (const [term, localW] of docTermWeights.entries()) {
            const prev = termAcc.get(term);
            const contrib = pDoc * (localW / lenScale);
            if (prev) {
                prev.score += contrib;
                prev.dfFb += 1;
            }
            else {
                termAcc.set(term, { score: contrib, dfFb: 1 });
            }
        }
    }
    const effMinTermDf = selected.length >= 2 ? Math.min(selected.length, reqMinFbDocs) : 1;
    const ranked = [];
    for (const [term, stat] of termAcc.entries()) {
        if (stat.dfFb < effMinTermDf)
            continue;
        const explicitIdf = Number(opts.idfMap?.[term] || 0);
        let idf = explicitIdf;
        if (!(idf > 0)) {
            const gDf = Number(opts.globalDf?.[term] || 0);
            const effDf = Math.max(gDf, stat.dfFb);
            idf = Math.log((totalDocs + 1) / (effDf + 0.5)) + 0.5;
        }
        const rawScore = stat.score * Math.max(0.5, idf);
        if (rawScore > 0) {
            ranked.push({ term, rawScore, dfFb: stat.dfFb, idf });
        }
    }
    if (!ranked.length) {
        return { terms: [], lambda, fbDocCount: selected.length };
    }
    ranked.sort((a, b) => b.rawScore - a.rawScore || a.term.localeCompare(b.term));
    const picked = ranked.slice(0, maxTerms);
    const pickedSum = picked.reduce((acc, r) => acc + r.rawScore, 0) || 1.0;
    const expMass = 1 - lambda;
    return {
        terms: picked.map(r => {
            const rm1Weight = Number((r.rawScore / pickedSum).toFixed(6));
            return {
                term: r.term,
                rm1Weight,
                weight: Number((expMass * rm1Weight).toFixed(6)),
                dfFb: r.dfFb,
                idf: Number(r.idf.toFixed(4)),
            };
        }),
        lambda,
        fbDocCount: selected.length,
    };
}
/**
 * Scores a candidate document strictly on exact RM3 expansion vocabulary terms.
 * Uses bounded expansion gain so consensus pseudo-relevance boosts recall without
 * overpowering exact query matches.
 */
export function scoreRm3ExpansionOnItem(item, rm3, opts = {}) {
    const terms = rm3?.terms;
    if (!item || !terms?.length) {
        return { boost: 0, matchedTerms: 0, hits: [] };
    }
    const bm = prepItemBm25(item);
    const lenNorm = 0.72 + 0.28 * (bm.docLen / Math.max(40, opts.avgDocLen ?? 280));
    const gain = Math.max(0.1, Number(opts.expansionGain ?? 2.2));
    const maxBoost = Math.max(0.5, Number(opts.maxBoost ?? 8.5));
    let rawScore = 0;
    let matchedTerms = 0;
    const hits = [];
    for (const rt of terms) {
        const t = rt.term;
        let maxW = 0;
        let fieldCount = 0;
        let bestFromBody = false;
        if (bm.titleWords.has(t)) {
            maxW = Math.max(maxW, 4.2);
            fieldCount++;
        }
        if (bm.qWords.has(t)) {
            maxW = Math.max(maxW, 3.8);
            fieldCount++;
        }
        if (bm.metaWords.has(t)) {
            maxW = Math.max(maxW, 2.8);
            fieldCount++;
        }
        if (bm.bodyWords.has(t)) {
            const tf = Math.max(1, bm.bodyTfMap.get(t) || 1);
            const bodyW = BM25_BODY_BASE_WEIGHT * ((tf * (BM25_BODY_K1 + 1)) / (tf + BM25_BODY_K1 * lenNorm));
            if (bodyW > maxW) {
                maxW = bodyW;
                bestFromBody = true;
            }
            fieldCount++;
        }
        if (fieldCount > 0) {
            const crossFieldBonus = Math.min(1.2, (fieldCount - 1) * 0.35);
            const sat = bestFromBody
                ? maxW + crossFieldBonus / lenNorm
                : (maxW + crossFieldBonus) / lenNorm;
            rawScore += sat * (rt.idf || 1.2) * rt.weight;
            matchedTerms++;
            hits.push(t);
        }
    }
    if (matchedTerms === 0 || rawScore <= 0) {
        return { boost: 0, matchedTerms: 0, hits: [] };
    }
    const boost = Math.min(maxBoost, rawScore * gain);
    return { boost: Number(boost.toFixed(6)), matchedTerms, hits };
}
function stripConversationalPreamble(text) {
    const s = String(text || "").trim();
    if (!s)
        return "";
    const words = s.split(/\s+/);
    if (words.length < 10 && s.length < 52)
        return s;
    const stripped = s.replace(/^(?:(?:hi|hello|hey|please|pls|can you|could you|would you|help me|explain to me|tell me|i was|i am|when i|while solving|while practicing|in this mock|during mocks?)\b[^.!?\n:]*?(?:\b(?:how|why|when|where|what|which|that|about|whether)\b|:|,)\s+)/i, "").trim();
    if (!stripped || stripped.split(/\s+/).length < 4 || stripped.length < 16) {
        return s;
    }
    return stripped;
}
function distillClauseText(rawClause, maxWords = 20) {
    const clean = String(rawClause || "").replace(/\s+/g, " ").trim();
    if (!clean)
        return "";
    const words = clean.split(" ");
    if (words.length <= maxWords)
        return clean;
    const kept = [];
    for (const w of words) {
        const low = w.toLowerCase().replace(/^[^a-z0-9₹%]+|[^a-z0-9₹%]+$/gi, "");
        const hasDigitOrSymbol = /[\d₹%<>=\/:]/.test(w);
        if (hasDigitOrSymbol ||
            (low && !LONG_QUERY_FILLER_WORDS_RE.test(low) && (low.length >= 3 || /^(?:vs|or|no|if|rbi|sbi|po|ga|di|si|ci)$/i.test(low)))) {
            kept.push(w);
        }
        if (kept.length >= maxWords)
            break;
    }
    return kept.length >= 4 ? kept.join(" ") : words.slice(0, maxWords).join(" ");
}
function computeClauseSalienceWeight(clauseText, { isRoot = false, isTrapLens = false } = {}) {
    if (isTrapLens)
        return 0.95;
    const clean = String(clauseText || "").trim();
    const words = clean.split(/\s+/).filter(Boolean);
    let w = isRoot ? 1.24 : 1.0;
    if (words.length <= 10)
        w += 0.12;
    else if (words.length > 20)
        w -= 0.22;
    if (/[\d₹%<>=\/:]/.test(clean))
        w += 0.14;
    if (/(?:\btrap\b|\bmistake\b|\bfail|\bwrong\b|\bwithout\b|\bexcept\b|\binstead\b|\bonly\b|\bnever\b|\bunless\b|x=100|\bassum)/i.test(clean)) {
        w += 0.14;
    }
    return Math.max(0.55, Math.min(1.45, Number(w.toFixed(4))));
}
function clauseTokenSet(text) {
    return new Set(String(text || "")
        .toLowerCase()
        .split(/[^a-z0-9%₹:\/.+-]+/)
        .filter(t => t.length >= 2 && !LONG_QUERY_FILLER_WORDS_RE.test(t)));
}
const CLAUSE_NEGATION_LEAD_RE = /^(?:not|never|without|except(?:\s+(?:for|when))?|excluding|exclude|excludes|omit(?:ting)?|skip(?:ping)?|avoid(?:ing)?|instead\s+of|rather\s+than|other\s+than|apart\s+from|don'?t(?:\s+use|\s+include)?|do\s+not(?:\s+use|\s+include)?|minus)\b/i;
export function detectClausePolarity(clauseText, { isRoot = false, isTrapLens = false } = {}) {
    if (isRoot || isTrapLens)
        return 1;
    const clean = String(clauseText || "").trim();
    if (!clean)
        return 1;
    if (/^not\s+only\b/i.test(clean))
        return 1;
    return CLAUSE_NEGATION_LEAD_RE.test(clean) ? -1 : 1;
}
/**
 * Long-query-resilient Multi-Vector Query Decomposition (ConstBERT/ColBERT-v2 2026 fix):
 * Prevents MaxSim dilution and tail-constraint truncation on multi-sentence / narrative prompts
 * via preamble stripping, sentence + discourse segmentation, content distillation, clause weighting,
 * and Signed MaxSim negation polarity tagging (arXiv:2607.05803).
 */
export function decomposeQueryClausesDetailed(qText, { maxClauses = 6 } = {}) {
    const raw = String(qText || "").replace(/\s+/g, " ").trim();
    if (!raw) {
        return {
            clauses: [],
            weights: [],
            signs: [],
            hasNegation: false,
            isLongNarrative: false,
            rawClauseCount: 0,
            droppedPreamble: false,
            hasTrapSignal: false,
        };
    }
    const rawWords = raw.split(/\s+/).filter(Boolean);
    const cleaned = stripConversationalPreamble(raw);
    const droppedPreamble = cleaned !== raw;
    // Protect decimal numbers (29.9), abbreviations (Rs., Sec.), and split sentences & numbered clauses
    const rawSentences = cleaned
        .replace(/\b(Rs|Dr|Mr|Ms|No|Sec|Art|Ch|Vs)\./gi, "$1_DOT_")
        .split(/(?<!\d)[.?!\n]+(?=\s+|$)|(?:^|\s)(?:\(\d+\)|\d+\)|\([a-d]\))\s+/i)
        .map(s => s.replace(/_DOT_/g, ".").trim())
        .filter(s => s.length >= 4 && /[a-z0-9]/i.test(s));
    const isLongNarrative = rawWords.length >= 16 || rawSentences.length >= 2;
    const effMax = Math.max(1, Math.min(8, Number(maxClauses) || (isLongNarrative ? 6 : 5)));
    const subParts = [];
    for (const sent of rawSentences.length ? rawSentences : [cleaned]) {
        const pieces = sent
            .split(/[,;+]|(?:\s+(?:where|whereas|however|even though|although|provided that|assuming|and|vs\.?|with|but)\s+)|(?:\s+(?=(?:instead\s+of|rather\s+than|other\s+than|apart\s+from|except(?:\s+(?:when|for))?|excluding|exclude[sd]?|omitting|omit|skipping|skip|avoiding|avoid|without|never|don'?t|do\s+not|minus|(?<!\bdo\s)not(?!\s+only\b))\b))/i)
            .map(s => s.trim())
            .filter(s => s.length >= 4 && /[a-z0-9]/i.test(s));
        if (pieces.length > 1) {
            for (const p of pieces)
                subParts.push(p);
        }
        else if (sent.length >= 4) {
            subParts.push(sent);
        }
    }
    const hasTrapSignal = /(?:\btrap\b|\bmistake\b|\bfail|\bwrong\b|\bslow\b|\bhabit\b|x=100|\bassum|\bpitfall)/i.test(raw);
    const rootText = isLongNarrative ? distillClauseText(cleaned, 22) : raw;
    const entries = [];
    const tokenSets = [];
    const tryAdd = (text, opts = {}) => {
        const t = String(text || "").replace(/\s+/g, " ").trim();
        if (!t || t.length < 4)
            return false;
        const normLow = t.toLowerCase();
        const sign = detectClausePolarity(t, opts);
        const tSet = clauseTokenSet(t);
        for (let i = 0; i < entries.length; i++) {
            if (entries[i].text.toLowerCase() === normLow)
                return false;
            if (entries[i].sign !== sign)
                continue;
            const other = tokenSets[i];
            if (!opts.isTrapLens && tSet.size >= 2 && other.size >= 2) {
                let inter = 0;
                for (const tok of tSet)
                    if (other.has(tok))
                        inter++;
                const union = tSet.size + other.size - inter;
                if (union > 0 && inter / union >= 0.85)
                    return false;
            }
        }
        entries.push({
            text: t,
            weight: computeClauseSalienceWeight(t, opts),
            sign,
        });
        tokenSets.push(tSet);
        return true;
    };
    tryAdd(rootText, { isRoot: true });
    // Prioritize high-salience sub-clauses on long narratives instead of naive truncation at subParts[0..2]
    const orderedParts = isLongNarrative
        ? subParts
            .map((p, idx) => ({
            raw: p,
            distilled: distillClauseText(p, 18),
            idx,
            sal: computeClauseSalienceWeight(p),
        }))
            .sort((a, b) => b.sal - a.sal || a.idx - b.idx)
            .map(x => x.distilled)
        : subParts.slice(0, 3);
    const reserveTrapSlot = hasTrapSignal ? 1 : 0;
    for (const part of orderedParts) {
        if (entries.length >= Math.max(1, effMax - reserveTrapSlot))
            break;
        tryAdd(part, { isRoot: false });
    }
    if (hasTrapSignal && entries.length < effMax) {
        tryAdd(`thought process habit trap mistake correction: ${isLongNarrative ? rootText : raw}`, { isTrapLens: true });
    }
    // If trap slot stayed empty (e.g. had fewer clauses), backfill remaining ordered parts
    for (const part of orderedParts) {
        if (entries.length >= effMax)
            break;
        tryAdd(part, { isRoot: false });
    }
    const sliced = entries.slice(0, effMax);
    const rawW = sliced.map(e => e.weight);
    const meanW = rawW.reduce((a, b) => a + b, 0) / Math.max(1, rawW.length);
    const normWeights = rawW.map(w => Number((w / (meanW || 1)).toFixed(4)));
    const signs = sliced.map(e => e.sign);
    return {
        clauses: sliced.map(e => e.text),
        weights: normWeights,
        signs,
        hasNegation: signs.some(s => s < 0),
        isLongNarrative,
        rawClauseCount: subParts.length,
        droppedPreamble,
        hasTrapSignal,
    };
}
export function decomposeQueryClauses(qText, maxClauses) {
    return decomposeQueryClausesDetailed(qText, maxClauses !== undefined ? { maxClauses } : {}).clauses;
}
//# sourceMappingURL=lexical.js.map