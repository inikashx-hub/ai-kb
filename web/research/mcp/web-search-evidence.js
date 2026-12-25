// Markdown chunking, boilerplate & hybrid evidence pruning, authority/risk signals, late-interaction reranking, ambiguity filtering, and saturation.
import { bm25fScore, extractLexicalSubClauses, prepItemBm25, tokenizeQuery } from "../data/search/lexical.js";
import { matchesCurriculumPredicates } from "../data/search/curriculum.js";
import { computeTemporalRecencyScore, normalizeSearchPredicates } from "../data/search/vectors-predicates.js";
import { scoreChamferMultiVec } from "../data/search/siftmax.js";
import { applyFinalFilterVerdicts, isolateSentencesInBlock, rrfFuseCandidates, sanitizeRankerText, selectAdaptiveCutoff, selectCandidatesForFinalFilter, shouldRunDualOrderFilter, sliceAnchorBlock, } from "../data/search/rerank-cdu.js";
import { evaluateEarlyProbingTermination } from "../data/qbat.js";
import { evaluateQueryKnowledgeTracing, scoreHitKnowledgeTracingBoost, } from "../data/search/knowledge-tracing.js";
import { WEB_BOILERPLATE_HEADING_RE, WEB_MD_LINK_ONLY_LINE_RE, WEB_NAV_BOILERPLATE_LINE_RE, assignWebCiteKeys, buildWebIdfMap, canonicalizeWebSearchUrl, computeContentFingerprint, extractBankingSyllabusMetadata, extractDomainFromUrl, inferTemporalWebSearchPolicy, locateVerbatimQuoteSpan, sanitizeWebEvidenceField, } from "./web-search-normalize.js";
import { analyzeRound1QueryCoverage } from "./web-search-planning.js";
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
const MD_TABLE_SEP_RE = /^\|(?:\s*:?-{2,}:?\s*\|)+\s*$/;
const TABLE_META_COMMENT_RE = /^<!--\s*table_id:([^\s|>]+)(?:\s*\|\s*headers:([^|>]+))?(?:\s*\|\s*pages?:([^\s>]+))?\s*-->$/i;
const TABLE_META_MD_RE = /^\*\*\[Table\s+([^\s|\]:]+)(?::\s*([^|\]]+))?(?:\s*\|\s*headers:\s*([^|\]]+))?(?:\s*\|\s*pages?:\s*([^\]]+))?\]\*\*$/i;
const CHART_HEADING_RE = /^###?\s+\[DI Chart\s+([^\]]+)\]/i;
function isTableMetaMarkerLine(line = "") {
    const trimmed = String(line || "").trim();
    return TABLE_META_COMMENT_RE.test(trimmed) || TABLE_META_MD_RE.test(trimmed);
}
function isPipeTableBlockText(block = "") {
    const lines = String(block || "")
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
    for (let i = 0; i + 1 < lines.length; i += 1) {
        if (lines[i].startsWith("|") && MD_TABLE_SEP_RE.test(lines[i + 1])) {
            return true;
        }
    }
    return false;
}
function parseTableBlockMetadata(body = "") {
    const lines = String(body || "")
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
    let markerLine = "";
    let captionLine = "";
    let tableId;
    let tableHeaders;
    let pageRange;
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i += 1) {
        const ln = lines[i];
        const mdMatch = ln.match(TABLE_META_MD_RE);
        if (mdMatch) {
            markerLine = ln;
            tableId = mdMatch[1].trim();
            if (mdMatch[3]) {
                tableHeaders = mdMatch[3]
                    .split(";")
                    .map(h => h.trim())
                    .filter(Boolean);
            }
            if (mdMatch[4])
                pageRange = mdMatch[4].trim();
            continue;
        }
        const cm = ln.match(TABLE_META_COMMENT_RE);
        if (cm) {
            markerLine = ln;
            tableId = cm[1].trim();
            if (cm[2]) {
                tableHeaders = cm[2]
                    .split(";")
                    .map(h => h.trim())
                    .filter(Boolean);
            }
            if (cm[3])
                pageRange = cm[3].trim();
            continue;
        }
        if (!captionLine && /^\*\*Table\s*(?:\([^)]+\))?:/.test(ln)) {
            captionLine = ln;
            continue;
        }
        if (ln.startsWith("|") && i + 1 < lines.length && MD_TABLE_SEP_RE.test(lines[i + 1])) {
            headerIdx = i;
            break;
        }
    }
    if (headerIdx < 0) {
        return {
            isTable: false,
            markerLine: "",
            captionLine: "",
            headerLine: "",
            sepLine: "",
            dataLines: [],
        };
    }
    const headerLine = lines[headerIdx];
    const sepLine = lines[headerIdx + 1];
    const parsedHeaders = headerLine
        .replace(/^\||\|$/g, "")
        .split("|")
        .map(c => c.trim())
        .filter(Boolean);
    if (!tableHeaders?.length && parsedHeaders.length) {
        tableHeaders = parsedHeaders;
    }
    const dataLines = lines.slice(headerIdx + 2).filter(l => l.startsWith("|"));
    return {
        isTable: true,
        tableId,
        tableHeaders,
        pageRange,
        markerLine,
        captionLine,
        headerLine,
        sepLine,
        dataLines,
    };
}
function splitMarkdownTableRowsToTarget(meta, maxTableChars) {
    const prefixParts = [meta.markerLine, meta.captionLine, meta.headerLine, meta.sepLine].filter(Boolean);
    const prefix = prefixParts.join("\n");
    if (!meta.dataLines.length)
        return [prefix];
    const fullLength = prefix.length + 1 + meta.dataLines.join("\n").length;
    if (fullLength <= maxTableChars) {
        return [`${prefix}\n${meta.dataLines.join("\n")}`];
    }
    const slices = [];
    let rowBuf = [];
    let curLen = prefix.length;
    for (const rowLine of meta.dataLines) {
        if (rowBuf.length > 0 && curLen + rowLine.length + 1 > maxTableChars) {
            slices.push(`${prefix}\n${rowBuf.join("\n")}`);
            rowBuf = [rowLine];
            curLen = prefix.length + rowLine.length + 1;
        }
        else {
            rowBuf.push(rowLine);
            curLen += rowLine.length + 1;
        }
    }
    if (rowBuf.length > 0) {
        slices.push(`${prefix}\n${rowBuf.join("\n")}`);
    }
    return slices;
}
export function isBoilerplateWebBlock(blockText = "") {
    const raw = String(blockText || "").trim();
    if (!raw)
        return true;
    if (isTableMetaMarkerLine(raw.split(/\r?\n/)[0]?.trim() || "") || isPipeTableBlockText(raw)) {
        return false;
    }
    if (CHART_HEADING_RE.test(raw))
        return false;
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
    const atomicTableLimit = Math.max(480, Math.round(chunkLimit * 2.15));
    // Split into headings, atomic pipe-table blocks, chart blocks, and paragraphs
    const lines = raw.split("\n");
    const rawBlocks = [];
    let activeHeading = "";
    let currentPara = [];
    let currentTable = [];
    const flushPara = () => {
        const body = currentPara.join("\n").trim();
        currentPara = [];
        if (body) {
            const chartMatch = body.match(CHART_HEADING_RE);
            rawBlocks.push({
                heading: activeHeading,
                body,
                ...(chartMatch ? { isChartRegion: true, chartId: chartMatch[1].trim() } : {}),
            });
        }
    };
    const flushTable = () => {
        const body = currentTable.join("\n").trim();
        currentTable = [];
        if (body) {
            rawBlocks.push({ heading: activeHeading, body, isTable: true });
        }
    };
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();
        if (/^#{1,4}\s+\S/.test(trimmed)) {
            flushTable();
            flushPara();
            const chartMatch = trimmed.match(CHART_HEADING_RE);
            if (chartMatch) {
                currentPara.push(trimmed);
            }
            else {
                activeHeading = trimmed.replace(/^#+\s*/, "").trim();
            }
            continue;
        }
        if (isTableMetaMarkerLine(trimmed)) {
            flushTable();
            flushPara();
            currentTable.push(trimmed);
            continue;
        }
        if (currentTable.length > 0) {
            if (trimmed.startsWith("|") ||
                /^\*\*Table\s*(?:\([^)]+\))?:/.test(trimmed)) {
                currentTable.push(trimmed);
                continue;
            }
            if (!trimmed) {
                flushTable();
                continue;
            }
            flushTable();
        }
        if (trimmed.startsWith("|") && i + 1 < lines.length && MD_TABLE_SEP_RE.test(lines[i + 1].trim())) {
            flushPara();
            currentTable.push(trimmed);
            continue;
        }
        if (!trimmed) {
            flushPara();
            continue;
        }
        currentPara.push(line);
    }
    flushTable();
    flushPara();
    if (!rawBlocks.length && activeHeading) {
        rawBlocks.push({ heading: activeHeading, body: activeHeading });
    }
    // Filter nav/cookie/footer boilerplate blocks; keep atomic tables & charts intact
    const nonBoilerplate = rawBlocks.filter(b => b.isTable || b.isChartRegion || !isBoilerplateWebBlock(b.heading ? `## ${b.heading}\n${b.body}` : b.body));
    const effectiveBlocks = nonBoilerplate.length > 0 ? nonBoilerplate : rawBlocks;
    const expanded = [];
    let autoTableSeq = 0;
    for (const blk of effectiveBlocks) {
        if (blk.isTable || isPipeTableBlockText(blk.body)) {
            const tableMeta = parseTableBlockMetadata(blk.body);
            if (tableMeta.isTable) {
                autoTableSeq += 1;
                const resolvedTableId = tableMeta.tableId || `tbl-auto-${autoTableSeq}`;
                const slices = splitMarkdownTableRowsToTarget(tableMeta, atomicTableLimit);
                for (const sl of slices) {
                    expanded.push({
                        heading: blk.heading,
                        text: sl,
                        isTable: true,
                        tableId: resolvedTableId,
                        tableHeaders: tableMeta.tableHeaders,
                        ...(tableMeta.pageRange ? { pageRange: tableMeta.pageRange } : {}),
                    });
                }
                continue;
            }
        }
        const pieces = splitLongParagraphToTarget(blk.body, chunkLimit);
        for (const piece of pieces) {
            const prev = expanded[expanded.length - 1];
            if (prev &&
                !prev.isTable &&
                !blk.isChartRegion &&
                !prev.isChartRegion &&
                prev.heading === blk.heading &&
                prev.text.length + piece.length + 2 <= chunkLimit) {
                prev.text = `${prev.text}\n\n${piece}`;
            }
            else {
                expanded.push({
                    heading: blk.heading,
                    text: piece,
                    ...(blk.isChartRegion ? { isChartRegion: true, chartId: blk.chartId } : {}),
                });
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
            ...(item.isTable ? { isTable: true } : {}),
            ...(item.tableId ? { tableId: item.tableId } : {}),
            ...(item.tableHeaders?.length ? { tableHeaders: item.tableHeaders } : {}),
            ...(item.pageRange ? { pageRange: item.pageRange } : {}),
            ...(item.isChartRegion ? { isChartRegion: true } : {}),
            ...(item.chartId ? { chartId: item.chartId } : {}),
        };
    });
}
const EXIT_CONTEXT_DEPENDENCY_RE = /^(?:however|therefore|thus|hence|moreover|furthermore|additionally|meanwhile|consequently|instead|otherwise|specifically|notably|conversely|in\s+contrast|for\s+(?:example|instance)|as\s+a\s+result|under\s+(?:this|these|such)|it\s+|they\s+|this\s+|that\s+|these\s+|those\s+|such\s+)/i;
const NUMERIC_RATE_PCT_RE = /\d+(?:\.\d+)?\s*%/g;
const NUMERIC_RATE_BPS_RE = /\b\d+(?:\.\d+)?\s*(?:bps|basis\s+points?)\b/gi;
const NUMERIC_RATE_CURRENCY_RE = /(?:rs\.?|inr|₹|\$)\s*\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s*(?:crore|crores|cr\.?|lakh|lakhs|bn|billion|million|trillion)\b/gi;
const NUMERIC_RATE_UNIT_RE = /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|gb|mb|kb|tokens?)\b/gi;
const POLICY_RATE_ACRONYM_RE = /\b(?:crr|slr|sdf|msf|repo(?:\s+rate)?|reverse\s+repo|bank\s+rate|mclr|eblr|ndtl|psl|anbc|crar|cet1|gnpa|nnpa|gdp|cpi|wpi|mpc|laf|fiscal\s+deficit|cash\s+reserve\s+ratio|statutory\s+liquidity\s+ratio|standing\s+deposit\s+facility|marginal\s+standing\s+facility)\b/gi;
function countRegexMatches(re, text) {
    const m = text.match(re);
    return m ? m.length : 0;
}
function computeNumericRateDensitySignal(text) {
    const s = String(text || "");
    if (!s) {
        return {
            numericCount: 0,
            policyHitCount: 0,
            hasNumericRate: false,
            hasPolicyRatePair: false,
            bonus: 0,
        };
    }
    const pctCount = countRegexMatches(NUMERIC_RATE_PCT_RE, s);
    const bpsCount = countRegexMatches(NUMERIC_RATE_BPS_RE, s);
    const currencyCount = countRegexMatches(NUMERIC_RATE_CURRENCY_RE, s);
    const unitCount = countRegexMatches(NUMERIC_RATE_UNIT_RE, s);
    const policyHitCount = countRegexMatches(POLICY_RATE_ACRONYM_RE, s);
    const numericCount = pctCount + bpsCount + currencyCount + unitCount;
    const hasNumericRate = numericCount > 0;
    const hasPolicyRatePair = policyHitCount > 0 && hasNumericRate;
    const rateDensityBonus = numericCount >= 2 ? 0.5 : 0;
    const rawBonus = numericCount * 1.15 +
        (hasPolicyRatePair ? 1.85 : 0) +
        rateDensityBonus;
    return {
        numericCount,
        policyHitCount,
        hasNumericRate,
        hasPolicyRatePair,
        bonus: Number(Math.min(5.0, rawBonus).toFixed(2)),
    };
}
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
    const rawChunk = String(chunkText || "").replace(/\r\n/g, "\n").trim();
    const tableMeta = parseTableBlockMetadata(rawChunk);
    if (tableMeta.isTable) {
        const lines = rawChunk.split("\n");
        const firstHeading = lines.length > 1 && /^#{1,4}\s+\S/.test(lines[0].trim())
            ? lines[0].trim()
            : heading
                ? `## ${heading}`
                : "";
        const tablePrefixParts = [
            firstHeading,
            tableMeta.markerLine,
            tableMeta.captionLine,
            tableMeta.headerLine,
            tableMeta.sepLine,
        ].filter(Boolean);
        const tablePrefix = tablePrefixParts.join("\n");
        if (rawChunk.length <= budget || !tableMeta.dataLines.length) {
            return {
                prunedBlock: rawChunk.slice(0, Math.max(budget, tablePrefix.length + 120)).trim(),
                sentencesEvaluated: tableMeta.dataLines.length,
                sentencesKept: tableMeta.dataLines.length,
                dedupedSpans: 0,
            };
        }
        const qPhraseClean = String(rawQLow || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
        const queryPolicyCue = countRegexMatches(POLICY_RATE_ACRONYM_RE, `${rawQLow} ${origTokens.join(" ")}`) > 0;
        const rawScoredRows = tableMeta.dataLines.map((rowLn, idx) => {
            const norm = rowLn.toLowerCase().replace(/[^a-z0-9.%]+/g, " ").replace(/\s+/g, " ").trim();
            let baseSc = 0;
            if (rawQLow.length >= 4 && norm.includes(rawQLow))
                baseSc += 14;
            else if (qPhraseClean.length >= 4 && norm.includes(qPhraseClean))
                baseSc += 12;
            let tokMatches = 0;
            for (const t of origTokens) {
                if (norm.includes(t)) {
                    tokMatches += 1;
                    baseSc += /\d/.test(t) ? 5.2 : 4.0;
                }
            }
            for (const t of synTokens) {
                if (norm.includes(t))
                    baseSc += 1.5;
            }
            const density = computeNumericRateDensitySignal(rowLn);
            return { idx, rowLn, baseSc, tokMatches, density };
        });
        const tableHasPolicyMatch = queryPolicyCue ||
            rawScoredRows.some(r => r.baseSc > 0 && (r.density.hasPolicyRatePair || r.density.policyHitCount > 0));
        const scoredRows = rawScoredRows.map(r => {
            let sc = r.baseSc;
            if (r.tokMatches > 0 && r.density.bonus > 0) {
                sc += r.density.bonus;
            }
            else if (tableHasPolicyMatch && r.density.hasPolicyRatePair) {
                sc += Math.min(4.2, r.density.bonus);
            }
            return { idx: r.idx, rowLn: r.rowLn, sc, density: r.density };
        });
        const keepRowIdx = new Set();
        let usedChars = tablePrefix.length;
        const sortedRows = [...scoredRows].sort((a, b) => b.sc - a.sc || a.idx - b.idx);
        for (const item of sortedRows) {
            const nextLen = usedChars + item.rowLn.length + 1;
            if (nextLen > budget && keepRowIdx.size >= 2)
                continue;
            if (nextLen > budget && keepRowIdx.size > 0)
                continue;
            keepRowIdx.add(item.idx);
            usedChars = nextLen;
        }
        const keptRows = scoredRows
            .filter(r => keepRowIdx.has(r.idx))
            .sort((a, b) => a.idx - b.idx)
            .map(r => r.rowLn);
        const assembledTable = `${tablePrefix}\n${keptRows.join("\n")}`;
        return {
            prunedBlock: assembledTable.slice(0, Math.max(budget, tablePrefix.length + 120)).trim(),
            sentencesEvaluated: scoredRows.length,
            sentencesKept: keptRows.length,
            dedupedSpans: 0,
        };
    }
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
    const queryPolicyCue = countRegexMatches(POLICY_RATE_ACRONYM_RE, `${rawQLow} ${origTokens.join(" ")}`) > 0;
    const rawScored = sentences.map((sent, idx) => {
        const norm = sent.toLowerCase().replace(/[^a-z0-9.%]+/g, " ").replace(/\s+/g, " ").trim();
        const fp = norm.length >= 24 ? computeContentFingerprint(norm) : "";
        let baseSc = 0;
        if (rawQLow.length >= 4 && norm.includes(rawQLow))
            baseSc += 14;
        else if (qPhraseClean.length >= 4 && norm.includes(qPhraseClean))
            baseSc += 12;
        let tokMatches = 0;
        for (const t of origTokens) {
            if (norm.includes(t)) {
                tokMatches += 1;
                baseSc += /\d/.test(t) ? 5.2 : 4.0;
            }
        }
        for (const t of synTokens) {
            if (norm.includes(t))
                baseSc += 1.5;
        }
        const density = computeNumericRateDensitySignal(sent);
        return { idx, sent, fp, baseSc, tokMatches, density };
    });
    const chunkHasPolicyMatch = queryPolicyCue ||
        rawScored.some(s => s.baseSc > 0 && (s.density.hasPolicyRatePair || s.density.policyHitCount > 0));
    const scored = rawScored.map(s => {
        let sc = s.baseSc;
        if (s.tokMatches > 0 && s.density.bonus > 0) {
            sc += s.density.bonus;
        }
        else if (chunkHasPolicyMatch && s.density.hasPolicyRatePair) {
            sc += Math.min(4.2, s.density.bonus);
        }
        return { ...s, sc };
    });
    const peakScore = scored.reduce((m, s) => Math.max(m, s.sc), 0);
    const dynamicThreshold = peakScore > 0 ? Math.max(1.5, peakScore * 0.34) : 0;
    const keepIndices = new Set();
    let dedupedSpans = 0;
    if (peakScore > 0) {
        const sorted = [...scored].sort((a, b) => b.sc - a.sc || a.idx - b.idx);
        let usedChars = headingLine ? headingLine.length + 1 : 0;
        for (const item of sorted) {
            const keepAsPolicyFigure = chunkHasPolicyMatch && item.density.hasPolicyRatePair && item.sc >= 2.5;
            if (item.sc < dynamicThreshold && !keepAsPolicyFigure && keepIndices.size > 0)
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
            // or adjacent policy-figure sentence (e.g., CRR/SLR right next to Repo/SDF/MSF).
            if (item.idx > 0 && !keepIndices.has(item.idx - 1)) {
                const prev = scored[item.idx - 1];
                const prevIsPolicyFigure = chunkHasPolicyMatch &&
                    (item.density.hasPolicyRatePair || item.density.policyHitCount > 0) &&
                    prev.density.hasPolicyRatePair;
                const needsPrevAnchor = EXIT_CONTEXT_DEPENDENCY_RE.test(item.sent) || prev.sent.length <= 105 || prevIsPolicyFigure;
                if (needsPrevAnchor &&
                    (!prev.fp || !seenSentenceFingerprints.has(prev.fp)) &&
                    usedChars + prev.sent.length + 1 <= budget) {
                    keepIndices.add(prev.idx);
                    usedChars += prev.sent.length + 1;
                    if (prev.fp)
                        seenSentenceFingerprints.add(prev.fp);
                }
            }
            if (item.idx + 1 < scored.length && !keepIndices.has(item.idx + 1)) {
                const next = scored[item.idx + 1];
                const nextIsPolicyFigure = chunkHasPolicyMatch &&
                    (item.density.hasPolicyRatePair || item.density.policyHitCount > 0) &&
                    next.density.hasPolicyRatePair;
                if (nextIsPolicyFigure &&
                    (!next.fp || !seenSentenceFingerprints.has(next.fp)) &&
                    usedChars + next.sent.length + 1 <= budget) {
                    keepIndices.add(next.idx);
                    usedChars += next.sent.length + 1;
                    if (next.fp)
                        seenSentenceFingerprints.add(next.fp);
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
export function prunePassageWithHybridEvidence({ fullMarkdown = "", url = "", title = "", focusQuery = "", maxChars = 4800, queryVecs = [], clauseWeights, chunkVecsById = new Map(), colpaliPatches = [], patchVecsById = new Map(), nowMs = Date.now(), publishedAt = "", recencyHalfLifeDays = 30, recencyBoost = 0, } = {}) {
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
    const patchVecMap = patchVecsById instanceof Map
        ? patchVecsById
        : new Map(Object.entries(patchVecsById || {}));
    const normQVecs = (Array.isArray(queryVecs) ? queryVecs : []).map(normalizeUnitVec).filter(v => v.length > 0);
    const chunkDocVecs = [];
    for (const ch of chunks) {
        const nv = normalizeUnitVec(vecMap.get(ch.chunkId));
        if (nv.length > 0)
            chunkDocVecs.push(nv);
    }
    for (const patch of Array.isArray(colpaliPatches) ? colpaliPatches : []) {
        const pv = normalizeUnitVec(patchVecMap.get(patch.patchId));
        if (pv.length > 0)
            chunkDocVecs.push(pv);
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
            hooks: [
                ...(ch.heading ? [sanitizeRankerText(ch.heading, 120)] : []),
                ...(Array.isArray(ch.tableHeaders) ? ch.tableHeaders.map(h => sanitizeRankerText(h, 80)).filter(Boolean) : []),
            ],
        },
    }));
    const idfMap = buildWebIdfMap(synthItems.map(s => s.it));
    const avgLen = synthItems.reduce((acc, s) => acc + prepItemBm25(s.it).docLen, 0) / Math.max(1, synthItems.length);
    let usedLateInteraction = false;
    let bestBm25 = 0;
    let bestChamfer = 0;
    const chunkSubClauses = extractLexicalSubClauses(rawQLow);
    const chunkCands = synthItems.map(s => {
        const bm = bm25fScore(s.it, qTok, rawQLow, idfMap, avgLen, chunkSubClauses);
        if (bm.score > bestBm25)
            bestBm25 = bm.score;
        const rawVec = vecMap.get(s.chunk.chunkId);
        const normChunkVec = rawVec ? normalizeUnitVec(rawVec) : [];
        const docVecEntries = [];
        if (normChunkVec.length > 0) {
            docVecEntries.push({ f: "concept", d: normChunkVec });
        }
        if (Array.isArray(colpaliPatches) && colpaliPatches.length > 0) {
            for (const patch of colpaliPatches) {
                const matchesTable = Boolean(s.chunk.tableId && patch.tableIds?.includes(s.chunk.tableId));
                const matchesChart = Boolean(s.chunk.chartId && patch.patchId.endsWith(s.chunk.chartId));
                if (!matchesTable && !matchesChart)
                    continue;
                const pVec = normalizeUnitVec(patchVecMap.get(patch.patchId));
                if (pVec.length > 0) {
                    docVecEntries.push({ f: `patch:${patch.gridCell}`, d: pVec });
                }
            }
        }
        let chamfer = 0;
        let clauseRisk = 0;
        if (normQVecs.length > 0 && docVecEntries.length > 0) {
            usedLateInteraction = true;
            const chRes = scoreChamferMultiVec(normQVecs, docVecEntries, {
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
        const ch = cand.chunk;
        const chDensity = computeNumericRateDensitySignal(ch.text);
        if (selectedEntries.length > 0 && used >= 120) {
            const lexRatio = chunks.length <= 4 ? 0.08 : 0.22;
            const lowLex = bestBm25 > 0 ? Number(cand.bm || 0) < bestBm25 * lexRatio : Number(cand.bm || 0) <= 0;
            const lowVec = !usedLateInteraction || Number(cand.chamfer || 0) < Math.max(0.25, bestChamfer * 0.55);
            const isAdjacentPolicyRateChunk = chDensity.hasPolicyRatePair &&
                selectedEntries.some(e => e.isPolicyNumeric && Math.abs(e.idx - ch.idx) === 1);
            if (lowLex && lowVec && !isAdjacentPolicyRateChunk) {
                continue;
            }
        }
        const remBudget = budget - used - (selectedEntries.length > 0 ? 2 : 0);
        if (remBudget < 120 && selectedEntries.length > 0)
            break;
        const densePolicyCeiling = chDensity.hasPolicyRatePair && chDensity.numericCount >= 3
            ? Math.max(maxSingle, Math.min(900, Math.floor(budget * 0.80)))
            : maxSingle;
        const blockCap = Math.max(140, Math.min(densePolicyCeiling, remBudget));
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
                selectedEntries.push({
                    idx: ch.idx,
                    chunk: ch,
                    text: tight,
                    isPolicyNumeric: computeNumericRateDensitySignal(tight).hasPolicyRatePair,
                });
                used += tight.length + 2;
            }
            break;
        }
        const clipped = blkText.length > budget ? blkText.slice(0, budget).trim() : blkText;
        selectedEntries.push({
            idx: ch.idx,
            chunk: ch,
            text: clipped,
            isPolicyNumeric: chDensity.hasPolicyRatePair,
        });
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
const BANKING_COACHING_SEO_RE = /\b(?:free\s+pdf\s+download|download\s+(?:free\s+)?memory[- ]based\s+pdf|best\s+coaching\s+(?:for|in)\s+(?:sbi|ibps|banking)|guaranteed\s+selection|crack\s+(?:sbi|ibps)\s+(?:po|clerk)\s+in\s+\d+\s+days|mock\s+test\s+coupon|use\s+code\s+[a-z0-9]{4,14}\s+for\s+\d+%\s+off|enroll\s+now\s+batch)\b/i;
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
    "sbi.co.in",
    "ibps.in",
    "pib.gov.in",
    "indiabudget.gov.in",
    "finmin.gov.in",
    "dea.gov.in",
    "dfs.gov.in",
    "nabard.org",
    "sidbi.in",
    "npci.org.in",
    "pubmed.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov",
    "nist.gov",
    "docs.python.org",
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
    const host = String(extractDomainFromUrl(url) || domain || "").toLowerCase().replace(/^www\./, "");
    const combinedRaw = `${rawTitle} ${rawSnippet} ${String(rawPassage || "").slice(0, 2400)}`;
    const reasons = [];
    const isSeoText = SEO_SPAM_CLICKBAIT_RE.test(combinedRaw) || BANKING_COACHING_SEO_RE.test(combinedRaw);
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
        if (BANKING_COACHING_SEO_RE.test(combinedRaw))
            reasons.push("coaching_seo_signal");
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
            ...(c.syllabusMeta || h.syllabusMeta ? { syllabusMeta: c.syllabusMeta || h.syllabusMeta } : {}),
            ...(Number(c.ktBoost || h.ktBoost || 0) > 1.01 ? { ktBoost: Number(c.ktBoost || h.ktBoost) } : {}),
            ...(c.ktTopic || h.ktTopic ? { ktTopic: String(c.ktTopic || h.ktTopic) } : {}),
            ...(c.ktHighConf || h.ktHighConf ? { ktHighConf: true } : {}),
            ...(c.ktPrereqTriggered || h.ktPrereqTriggered ? { ktPrereqTriggered: true } : {}),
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
        if (src.syllabusMeta || origHit.syllabusMeta)
            h.syllabusMeta = src.syllabusMeta || origHit.syllabusMeta;
        const ktBoostVal = Number(src.ktBoost ?? origHit.ktBoost ?? 0);
        if (ktBoostVal > 1.01)
            h.ktBoost = Number(ktBoostVal.toFixed(3));
        if (src.ktTopic || origHit.ktTopic)
            h.ktTopic = String(src.ktTopic || origHit.ktTopic);
        if (src.ktHighConf || origHit.ktHighConf)
            h.ktHighConf = true;
        if (src.ktPrereqTriggered || origHit.ktPrereqTriggered)
            h.ktPrereqTriggered = true;
    });
    return rerankedHits;
}
export function rerankAndPruneWebHits({ query = "", hits = [], prefetchedPassagesByUrl = new Map(), temporalPolicy = null, queryVecs = [], clauseWeights, docVecsByUrl = new Map(), chunkVecsByUrl = new Map(), exam, exams, stage, stages, stageMask, syllabusNode, syllabusNodes, syllabusMask, curriculumStrict = false, knowledgeTracing = null, maxHits = 10, nowMs = Date.now(), } = {}) {
    const rawList = Array.isArray(hits) ? hits : [];
    const policy = temporalPolicy || inferTemporalWebSearchPolicy({ query, nowMs });
    const searchPredicates = normalizeSearchPredicates({
        query,
        intent: "search",
        ...(policy.explicitRecencyDays > 0 ? { recencyDays: policy.explicitRecencyDays } : {}),
        referenceDate: nowMs,
        recencyBoost: policy.recencyBoost,
        recencyHalfLifeDays: policy.recencyHalfLifeDays,
        exam,
        exams,
        stage,
        stages,
        stageMask,
        syllabusNode,
        syllabusNodes,
        syllabusMask,
        curriculumStrict,
    });
    let curriculumPrunedCount = 0;
    const list = searchPredicates.hasCurriculumPredicates
        ? rawList.filter(h => {
            const inferredMeta = h?.syllabusMeta ||
                extractBankingSyllabusMetadata({
                    title: String(h?.title || ""),
                    snippet: String(h?.snippet || ""),
                    url: String(h?.url || ""),
                    domain: String(h?.domain || ""),
                    publishedAt: String(h?.publishedAt || h?.publishedDate || ""),
                    provider: h?.provider,
                });
            const target = inferredMeta ? { ...h, syllabusMeta: inferredMeta } : h;
            const ok = matchesCurriculumPredicates(target, searchPredicates);
            if (!ok)
                curriculumPrunedCount += 1;
            return ok;
        })
        : rawList;
    const emptyStats = {
        chunksEvaluated: 0,
        rawChars: 0,
        prunedChars: 0,
        tokenReductionPct: 0,
        lateInteractionUsed: false,
    };
    if (!list.length) {
        return {
            hits: [],
            candidates: [],
            temporalPolicy: policy,
            evidencePruning: emptyStats,
            ...(curriculumPrunedCount > 0 ? { curriculumPrunedCount } : {}),
        };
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
    const candSubClauses = extractLexicalSubClauses(rawQLow);
    const candidates = syntheticItems.map((entry, idx) => {
        const bmRes = bm25fScore(entry.it, qTok, rawQLow, idfMap, avgDocLen, candSubClauses);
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
    const ktProfile = knowledgeTracing
        ? ("matchedTopics" in knowledgeTracing
            ? knowledgeTracing
            : evaluateQueryKnowledgeTracing(knowledgeTracing, query))
        : null;
    const ktBoostSource = knowledgeTracing || ktProfile;
    let ktBoostedHitsCount = 0;
    let ktMaxBoostFactor = 1.0;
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
        const injectionFlagged = Array.isArray(c.webRiskReasons) && c.webRiskReasons.includes("prompt_injection_signal");
        const seoSpamFlagged = Array.isArray(c.webRiskReasons) &&
            (c.webRiskReasons.includes("seo_clickbait_signal") || c.webRiskReasons.includes("seo_domain_pattern"));
        if (injectionFlagged) {
            authFactor *= 0.55;
        }
        let ktFactor = 1.0;
        if (ktBoostSource) {
            const ktText = `${c.safeTitle || c.it?.title || ""} ${c.safeSnippet || ""} ${c.focusedPassage || ""}`;
            const ktRes = scoreHitKnowledgeTracingBoost(ktText, ktBoostSource, {
                authorityTier: authTier,
                injectionFlagged,
                seoSpamFlagged,
            });
            if (ktRes.factor > 1.001) {
                ktFactor = ktRes.factor;
                c.ktBoost = ktRes.factor;
                c.ktTopic = ktRes.matchedTopic;
                if (ktRes.highConfBoost)
                    c.ktHighConf = true;
                if (ktRes.prereqTriggered)
                    c.ktPrereqTriggered = true;
                ktBoostedHitsCount += 1;
                if (ktRes.factor > ktMaxBoostFactor)
                    ktMaxBoostFactor = ktRes.factor;
            }
        }
        let temporalFactor = 1.0;
        const isTemporalQuery = policy.effectiveRecencyDays > 0 || /\b(?:202[4-9]|latest|current|recent|today|updated?)\b/i.test(query);
        if (isTemporalQuery) {
            const pubMs = c.hit?.publishedAt ? Date.parse(String(c.hit.publishedAt)) : NaN;
            if (Number.isFinite(pubMs)) {
                const ageDays = Math.max(0, (nowMs - pubMs) / 86_400_000);
                if (ageDays <= 180)
                    temporalFactor = 1.06;
                else if (ageDays <= 365)
                    temporalFactor = 1.02;
                else if (ageDays >= 730)
                    temporalFactor = 0.90;
                else if (ageDays >= 450)
                    temporalFactor = 0.96;
            }
        }
        c.rrf = Number((Number(c.rrf || 0) * authFactor * ktFactor * temporalFactor).toFixed(6));
    }
    fused.sort((a, b) => Number(b.rrf || 0) - Number(a.rrf || 0) || Number(b.bm || 0) - Number(a.bm || 0));
    const effectiveMaxHits = ktProfile?.matched && ktProfile.extraMaxHits > 0
        ? Math.max(maxHits, Math.min(20, maxHits + ktProfile.extraMaxHits))
        : maxHits;
    const capped = fused.slice(0, Math.max(1, Math.min(20, effectiveMaxHits)));
    const rerankedHits = buildReassignedSearchHits(capped, query);
    const tokenReductionPct = totalRawChars > 0 ? Math.max(0, Math.round((1 - totalPrunedChars / totalRawChars) * 100)) : 0;
    const ktSummary = ktProfile && (ktProfile.matched || ktBoostedHitsCount > 0)
        ? {
            matched: ktProfile.matched,
            primaryTopic: ktProfile.primaryTopic?.topic || "",
            recommendedMode: ktProfile.recommendedMode,
            boostedHitsCount: ktBoostedHitsCount,
            maxBoostFactor: Number(ktMaxBoostFactor.toFixed(3)),
            hasHighConfMistake: ktProfile.hasHighConfMistake,
            prerequisitePenalty: ktProfile.prerequisitePenalty,
            triggeredByPrereqs: ktProfile.triggeredByPrereqs,
            reason: ktProfile.reason,
        }
        : undefined;
    return {
        hits: rerankedHits,
        candidates: fused,
        temporalPolicy: policy,
        ...(curriculumPrunedCount > 0 ? { curriculumPrunedCount } : {}),
        ...(ktSummary ? { knowledgeTracing: ktSummary } : {}),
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
export function buildWebFilterCandidatePool(rerankedCandidates = [], maxPool = 6, opts = {}) {
    const cap = Math.max(1, maxPool);
    const sliced = (Array.isArray(rerankedCandidates) ? rerankedCandidates : []).slice(0, cap);
    let effectiveCap = sliced.length;
    const hasHighRiskInPool = sliced.some(c => Number(c?.webRiskBump || 0) >= 0.25);
    if (opts.adaptiveK !== false && sliced.length > 2 && !hasHighRiskInPool) {
        const scores = sliced
            .map(c => Number(c?.rrf ?? c?.score ?? c?.bm ?? 0))
            .sort((a, b) => b - a);
        effectiveCap = selectAdaptiveCutoff(scores, {
            minK: opts.minPool ?? 2,
            maxK: sliced.length,
            ...(opts.minRelativeDrop !== undefined ? { minRelativeDrop: opts.minRelativeDrop } : {}),
            ...(opts.noiseFloorRatio !== undefined ? { noiseFloorRatio: opts.noiseFloorRatio } : {}),
            ...(opts.minElbowDistance !== undefined ? { minElbowDistance: opts.minElbowDistance } : {}),
        }).k;
    }
    return sliced.slice(0, effectiveCap).map(c => {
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
            ...(c?.ccScore != null && Number.isFinite(Number(c.ccScore)) ? { ccScore: Number(c.ccScore) } : {}),
            riskScore: Number(c?.riskScore || 0),
            _origCandidate: c,
        };
    });
}
export function applyWebAmbiguityFilterResults({ rerankedCandidates = [], rerankedHits = [], parsedVerdict = null, query = "", maxPool = 6, maxHits, adaptiveK = true, minPool, }) {
    const candidates = Array.isArray(rerankedCandidates) ? rerankedCandidates : [];
    const hits = Array.isArray(rerankedHits) ? rerankedHits : [];
    if (!candidates.length || !parsedVerdict || typeof parsedVerdict !== "object") {
        const unchangedPoolSize = Math.min(candidates.length, Math.max(1, maxPool));
        return {
            hits,
            candidates,
            poolSize: unchangedPoolSize,
            keptCount: unchangedPoolSize,
            droppedCount: 0,
            droppedUrls: [],
            debiasedConsensus: false,
            reason: "no_verdict_applied",
        };
    }
    const pool = buildWebFilterCandidatePool(candidates, maxPool, {
        adaptiveK: Boolean(adaptiveK),
        ...(minPool !== undefined ? { minPool } : {}),
    });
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
    const effectiveCap = typeof maxHits === "number" && maxHits > 0
        ? Math.max(1, maxHits)
        : hits.length > 0
            ? hits.length
            : orderedHitModels.length;
    const nextHits = buildReassignedSearchHits(orderedHitModels.slice(0, effectiveCap), query);
    return {
        hits: nextHits,
        candidates: postCandidates,
        poolSize: pool.length,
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
            filterDecision: { required: false, dualOrder: false, thinkingLevel: "LOW", selectionMode: "listwise", reason: "empty_pool" },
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
    // Escalate to dual-order filter if any top-6 candidate carries high SEO/injection risk and margin isn't decisive,
    // or whenever explicit injection/spam risk (webRiskBump >= 0.3) is present in the candidate pool.
    const escalatePoolRisk = !filterApplied &&
        poolMaxRisk >= 0.32 &&
        !allClausesJointlyCoveredCleanly &&
        (dualGate.reason !== "decisive_top_match" || maxPoolWebRiskBump >= 0.3);
    const filterRequired = Boolean((finalSel.required && dualGate.runFilter) || escalatePoolRisk);
    const filterDualOrder = Boolean(dualGate.dualOrder || escalatePoolRisk);
    const filterThinkingLevel = filterDualOrder ? "HIGH" : String(dualGate.thinkingLevel || "LOW");
    const filterSelectionMode = filterDualOrder
        ? "listwise"
        : (dualGate.selectionMode || (topPool.length <= 6 ? "dual_end" : "listwise"));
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
            selectionMode: filterSelectionMode,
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
//# sourceMappingURL=web-search-evidence.js.map