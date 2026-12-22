// LAD-RAG symbolic layout graph, LingDT-VL-OCR cross-page table cell consolidation,
// HTML & PDF circular table/multi-column extraction, and ColPali-style page-patch indexing.
// Zero Node/DOM globals — safe across Node.js, Workers, and browsers.
const CHART_KEYWORDS_RE = /\b(?:chart|graph|bar\s*graph|line\s*graph|pie\s*chart|histogram|scatter|plot|data\s+interpretation|\bdi\b|figure|fig\.?\s*\d+|distribution|trend|growth\s+rate|percentage\s+share|y-axis|x-axis)\b/i;
const PAGE_NOISE_LINE_RE = /^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\/\s*\d+|reserve\s+bank\s+of\s+india\s*\|\s*press\s+release|confidential|---\s*page\s*\d+\s*---)$/i;
function decodeHtmlEntities(str = "") {
    return String(str || "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 32))
        .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(Number.parseInt(h, 16) || 32));
}
function stripTagsCompact(html = "") {
    return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
}
function parseTagAttrs(attrRaw = "") {
    const attrs = {};
    const re = /([a-zA-Z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(attrRaw)) !== null) {
        const key = String(m[1] || "").toLowerCase();
        const val = m[2] ?? m[3] ?? m[4] ?? "";
        attrs[key] = decodeHtmlEntities(val);
    }
    return attrs;
}
function escapeMdPipeCell(raw = "") {
    return String(raw || "")
        .replace(/\|/g, "\\|")
        .replace(/\r?\n+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function normalizeHeaderSignature(headers) {
    return headers
        .map(h => String(h || "")
        .toLowerCase()
        .replace(/\(contd\.?\)|continued/gi, "")
        .replace(/[^a-z0-9%]+/g, " ")
        .trim())
        .join("|");
}
function hasContinuationTextMarker(text = "") {
    return /\b(?:contd\.?|continued(?:\s+from\s+previous\s+page)?|table\s+continued)\b/i.test(text);
}
function buildProvenanceForGrid(headers, rows, spansByKey = {}) {
    const out = [];
    for (let r = 0; r < rows.length; r += 1) {
        const row = rows[r];
        for (let c = 0; c < headers.length; c += 1) {
            const text = String(row[c] ?? "").trim();
            const spanInfo = spansByKey[`${r}:${c}`];
            const colHeader = String(headers[c] || `Col ${c + 1}`).trim();
            const rowLead = c > 0 && row[0] ? String(row[0]).trim() : "";
            const headerPath = rowLead ? [colHeader, rowLead] : [colHeader];
            out.push({
                row: r,
                col: c,
                ...(spanInfo && spanInfo.rowSpan > 1 ? { rowSpan: spanInfo.rowSpan } : {}),
                ...(spanInfo && spanInfo.colSpan > 1 ? { colSpan: spanInfo.colSpan } : {}),
                headerPath,
                text,
            });
        }
    }
    return out;
}
function sanitizeTableMarkerToken(raw = "") {
    return String(raw || "")
        .replace(/\r?\n+/g, " ")
        .replace(/\|/g, "/")
        .replace(/\[/g, "(")
        .replace(/\]/g, ")")
        .replace(/\s+/g, " ")
        .trim();
}
function formatTableToAtomicMarkdown(tbl) {
    const colCount = Math.max(1, tbl.headers.length, ...tbl.rows.map(r => r.length));
    const safeHeaders = Array.from({ length: colCount }, (_, i) => {
        const h = escapeMdPipeCell(tbl.headers[i] || "");
        return h || `Col ${i + 1}`;
    });
    const safeTableId = sanitizeTableMarkerToken(tbl.tableId).replace(/[:\s]+/g, "-") || "tbl";
    const headerToken = Array.from({ length: colCount }, (_, i) => {
        const rawH = sanitizeTableMarkerToken(tbl.headers[i] || "").replace(/;/g, ",");
        return rawH || `Col ${i + 1}`;
    }).join("; ");
    const pageTag = tbl.consolidatedFromPages && tbl.consolidatedFromPages.length > 1
        ? `pages: ${tbl.consolidatedFromPages[0]}-${tbl.consolidatedFromPages[tbl.consolidatedFromPages.length - 1]}`
        : `page: ${tbl.pageStart}`;
    const cleanCaption = tbl.caption ? sanitizeTableMarkerToken(tbl.caption) : "";
    const capPart = cleanCaption ? `: ${cleanCaption}` : "";
    const marker = `**[Table ${safeTableId}${capPart} | headers: ${headerToken} | ${pageTag}]**`;
    const lines = [marker];
    lines.push(`| ${safeHeaders.join(" | ")} |`);
    lines.push(`| ${safeHeaders.map(() => "---").join(" | ")} |`);
    for (const row of tbl.rows) {
        const cells = Array.from({ length: colCount }, (_, i) => escapeMdPipeCell(row[i] ?? ""));
        if (cells.every(c => !c))
            continue;
        lines.push(`| ${cells.join(" | ")} |`);
    }
    return lines.join("\n");
}
function buildFinalExtractedTable(tableId, cand, extraPages = []) {
    const pagesSet = [];
    for (const p of [cand.pageNumber, ...extraPages]) {
        if (!pagesSet.includes(p))
            pagesSet.push(p);
    }
    pagesSet.sort((a, b) => a - b);
    const pageStart = pagesSet[0] || 1;
    const pageEnd = pagesSet[pagesSet.length - 1] || pageStart;
    const consolidatedFromPages = pagesSet.length > 1 ? pagesSet : undefined;
    const cleanHeaders = cand.headers.map((h, i) => (h.trim() ? h.trim() : `Col ${i + 1}`));
    const cellProvenance = cand.cellProvenance.length > 0
        ? cand.cellProvenance
        : buildProvenanceForGrid(cleanHeaders, cand.rows);
    const markdown = formatTableToAtomicMarkdown({
        tableId,
        headers: cleanHeaders,
        rows: cand.rows,
        caption: cand.caption || undefined,
        consolidatedFromPages,
        pageStart,
        pageEnd,
    });
    return {
        tableId,
        headers: cleanHeaders,
        rows: cand.rows,
        ...(cand.caption ? { caption: cand.caption } : {}),
        ...(cand.sectionHeading ? { sectionHeading: cand.sectionHeading } : {}),
        pageStart,
        pageEnd,
        ...(consolidatedFromPages ? { consolidatedFromPages } : {}),
        rowCount: cand.rows.length,
        colCount: cleanHeaders.length,
        markdown,
        cellProvenance,
    };
}
/**
 * LingDT-VL-OCR (arXiv:2603.11044): Cross-page / split table cell consolidation.
 * Merges consecutive table fragments separated by page breaks / footers when column schema matches.
 */
export function consolidateCrossPageTables(candidates) {
    const merged = [];
    for (let idx = 0; idx < candidates.length; idx += 1) {
        const cur = candidates[idx];
        const prevBucket = merged[merged.length - 1];
        if (prevBucket) {
            const prev = prevBucket.base;
            const sameColCount = prev.colCount > 0 && prev.colCount === cur.colCount;
            const crossesPageOrNoise = cur.pageNumber > prevBucket.pages[prevBucket.pages.length - 1] ||
                cur.separatedOnlyByPageNoise ||
                cur.continuationHint;
            if (sameColCount && crossesPageOrNoise) {
                const prevSig = normalizeHeaderSignature(prev.headers);
                const curSig = normalizeHeaderSignature(cur.headers);
                const headersMatch = prevSig.length > 0 && prevSig === curSig;
                const prevSecNorm = normalizeHeaderSignature(prev.sectionHeading ? [prev.sectionHeading] : []);
                const curSecNorm = normalizeHeaderSignature(cur.sectionHeading ? [cur.sectionHeading] : []);
                const sameOrUnsetSection = !prevSecNorm || !curSecNorm || prevSecNorm === curSecNorm;
                const headlessContinuation = !cur.hasExplicitHeader &&
                    (cur.separatedOnlyByPageNoise ||
                        cur.continuationHint ||
                        (cur.pageNumber > prevBucket.pages[prevBucket.pages.length - 1] && sameOrUnsetSection));
                if (headersMatch || headlessContinuation) {
                    const rowsToAppend = [];
                    if (!headersMatch && cur.headers.some(h => h.trim().length > 0)) {
                        rowsToAppend.push(cur.headers);
                    }
                    rowsToAppend.push(...cur.rows);
                    const rowOffset = prev.rows.length;
                    prev.rows = [...prev.rows, ...rowsToAppend];
                    const extraProv = buildProvenanceForGrid(prev.headers, rowsToAppend).map(p => ({
                        ...p,
                        row: p.row + rowOffset,
                    }));
                    prev.cellProvenance = [...prev.cellProvenance, ...extraProv];
                    if (!prevBucket.pages.includes(cur.pageNumber)) {
                        prevBucket.pages.push(cur.pageNumber);
                    }
                    prevBucket.sourceIndices.push(idx);
                    continue;
                }
            }
        }
        merged.push({
            base: {
                ...cur,
                headers: [...cur.headers],
                rows: cur.rows.map(r => [...r]),
                cellProvenance: [...cur.cellProvenance],
            },
            pages: [cur.pageNumber],
            sourceIndices: [idx],
        });
    }
    const tables = [];
    const mergedCandidateToTableIdx = new Array(candidates.length).fill(-1);
    for (let tIdx = 0; tIdx < merged.length; tIdx += 1) {
        const bucket = merged[tIdx];
        const tableId = `tbl-${tIdx + 1}`;
        const finalTbl = buildFinalExtractedTable(tableId, bucket.base, bucket.pages);
        tables.push(finalTbl);
        for (const srcIdx of bucket.sourceIndices) {
            mergedCandidateToTableIdx[srcIdx] = tIdx;
        }
    }
    return { tables, mergedCandidateToTableIdx };
}
function findMatchingClosingTagEnd(html, openEndIdx, tagName) {
    const lower = html.toLowerCase();
    const openRe = new RegExp(`<${tagName}\\b`, "g");
    const closeRe = new RegExp(`<\\/${tagName}\\s*>`, "g");
    let depth = 1;
    let pos = openEndIdx;
    while (depth > 0 && pos < html.length) {
        openRe.lastIndex = pos;
        closeRe.lastIndex = pos;
        const nextClose = closeRe.exec(lower);
        if (!nextClose)
            return -1;
        const nextOpen = openRe.exec(lower);
        if (nextOpen && nextOpen.index < nextClose.index) {
            depth += 1;
            pos = nextOpen.index + tagName.length + 1;
        }
        else {
            depth -= 1;
            pos = nextClose.index + nextClose[0].length;
            if (depth === 0)
                return pos;
        }
    }
    return -1;
}
function parseSingleHtmlDataTable(tableHtml, pageNumber, sectionHeading, separatedOnlyByPageNoise) {
    const openTagMatch = tableHtml.match(/^<table\b([^>]*)>/i);
    const tableAttrs = parseTagAttrs(openTagMatch?.[1] || "");
    if (/presentation|none/i.test(tableAttrs.role || "") ||
        /\b(?:layout-wrapper|page-layout|sidebar-layout)\b/i.test(tableAttrs.class || "")) {
        return null;
    }
    const inner = tableHtml.replace(/^<table\b[^>]*>/i, "").replace(/<\/table>\s*$/i, "");
    // Nested tables are layout containers unless trivial; treat nested <table> as layout
    if (/<table\b/i.test(inner)) {
        return null;
    }
    const captionMatch = inner.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
    const caption = captionMatch ? stripTagsCompact(captionMatch[1]).slice(0, 180) : "";
    const trMatches = Array.from(inner.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi));
    if (!trMatches.length)
        return null;
    const grid = [];
    const rowHasTh = [];
    const spansByKey = {};
    for (let rIdx = 0; rIdx < trMatches.length; rIdx += 1) {
        const trInner = trMatches[rIdx][2] || "";
        const cellMatches = Array.from(trInner.matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi));
        if (!cellMatches.length)
            continue;
        while (grid.length <= rIdx) {
            grid.push([]);
            rowHasTh.push(false);
        }
        const rowArr = grid[rIdx];
        let cCursor = 0;
        let foundTh = false;
        for (const cm of cellMatches) {
            const cellTag = cm[1].toLowerCase();
            if (cellTag === "th")
                foundTh = true;
            const attrs = parseTagAttrs(cm[2] || "");
            const rowSpan = Math.max(1, Math.min(24, Number.parseInt(attrs.rowspan || "1", 10) || 1));
            const colSpan = Math.max(1, Math.min(24, Number.parseInt(attrs.colspan || "1", 10) || 1));
            const cellText = stripTagsCompact(cm[3] || "");
            while (rowArr[cCursor] !== undefined) {
                cCursor += 1;
            }
            if (rowSpan > 1 || colSpan > 1) {
                spansByKey[`${rIdx}:${cCursor}`] = { rowSpan, colSpan };
            }
            for (let dr = 0; dr < rowSpan; dr += 1) {
                const targetRowIdx = rIdx + dr;
                while (grid.length <= targetRowIdx) {
                    grid.push([]);
                    rowHasTh.push(false);
                }
                for (let dc = 0; dc < colSpan; dc += 1) {
                    const targetColIdx = cCursor + dc;
                    grid[targetRowIdx][targetColIdx] = cellText;
                }
            }
            cCursor += colSpan;
        }
        rowHasTh[rIdx] = foundTh;
    }
    const nonEmptyEntries = [];
    for (let i = 0; i < grid.length; i += 1) {
        const row = grid[i];
        if (Array.isArray(row) && row.some(c => String(c || "").trim().length > 0)) {
            nonEmptyEntries.push({ rawIdx: i, row });
        }
    }
    const nonEmptyGrid = nonEmptyEntries.map(e => e.row);
    if (!nonEmptyGrid.length)
        return null;
    const colCount = Math.max(...nonEmptyGrid.map(r => r.length));
    if (colCount === 1 && nonEmptyGrid.length === 1)
        return null;
    // Heuristic: 1-row table with no <th> and very long multi-sentence cells (> 140 chars) is a CSS/layout table
    const hasExplicitHeader = /<thead\b/i.test(inner) || rowHasTh.some(Boolean);
    if (!hasExplicitHeader &&
        nonEmptyGrid.length === 1 &&
        nonEmptyGrid[0].some(c => String(c || "").length > 140)) {
        return null;
    }
    if (!hasExplicitHeader &&
        nonEmptyGrid.length <= 2 &&
        nonEmptyGrid.every(r => r.some(c => String(c || "").length > 260))) {
        return null;
    }
    // Merge multi-row <thead> headers (e.g. grouped sub-headers) into composite headers when appropriate
    let headerRowCount = 0;
    for (let i = 0; i < rowHasTh.length; i += 1) {
        if (rowHasTh[i])
            headerRowCount += 1;
        else
            break;
    }
    if (headerRowCount === 0 && /<thead\b/i.test(inner)) {
        const theadMatch = inner.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i);
        if (theadMatch) {
            headerRowCount = Math.max(1, (theadMatch[1].match(/<tr\b/gi) || []).length);
        }
    }
    if (headerRowCount === 0) {
        headerRowCount = 1;
    }
    const clampedHeaderCount = Math.min(headerRowCount, nonEmptyGrid.length);
    const rawHeaderRows = nonEmptyGrid.slice(0, clampedHeaderCount);
    const headers = Array.from({ length: colCount }, (_, c) => {
        const parts = [];
        for (const hr of rawHeaderRows) {
            const val = String(hr[c] ?? "").trim();
            if (val && !parts.includes(val))
                parts.push(val);
        }
        return parts.join(" / ") || `Col ${c + 1}`;
    });
    const dataEntries = nonEmptyEntries.slice(clampedHeaderCount);
    const dataRows = dataEntries.map(e => Array.from({ length: colCount }, (_, c) => String(e.row[c] ?? "").trim()));
    // Remap raw <tr> row indices in spansByKey onto 0-based dataRows indices
    const rawToDataRowIdx = new Map();
    for (let di = 0; di < dataEntries.length; di += 1) {
        rawToDataRowIdx.set(dataEntries[di].rawIdx, di);
    }
    const remappedSpans = {};
    for (const [key, span] of Object.entries(spansByKey)) {
        const [rawRowStr, colStr] = key.split(":");
        const dataRowIdx = rawToDataRowIdx.get(Number(rawRowStr));
        if (dataRowIdx !== undefined) {
            remappedSpans[`${dataRowIdx}:${colStr}`] = span;
        }
    }
    const continuationHint = hasContinuationTextMarker(caption) ||
        hasContinuationTextMarker(headers.join(" "));
    return {
        caption,
        sectionHeading,
        hasExplicitHeader,
        headers,
        rows: dataRows,
        colCount,
        pageNumber,
        separatedOnlyByPageNoise,
        continuationHint,
        cellProvenance: buildProvenanceForGrid(headers, dataRows, remappedSpans),
    };
}
function extractChartRegionsFromHtmlChunk(htmlChunk, pageNumber, sectionHeading, existingChartCount) {
    const charts = [];
    let seq = existingChartCount;
    // 1. SVG charts with <text>/<tspan>/<title>
    for (const sm of htmlChunk.matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi)) {
        const attrs = parseTagAttrs(sm[1] || "");
        const body = sm[2] || "";
        const ariaTitle = attrs["aria-label"] || attrs.title || "";
        const svgTitleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const svgTitle = svgTitleMatch ? stripTagsCompact(svgTitleMatch[1]) : "";
        const textLabels = Array.from(body.matchAll(/<(?:text|tspan)\b[^>]*>([\s\S]*?)<\/(?:text|tspan)>/gi))
            .map(m => stripTagsCompact(m[1]))
            .filter(Boolean)
            .slice(0, 28);
        const hasBarsOrLines = /<(?:rect|path|polyline|polygon|circle)\b/i.test(body);
        const combined = `${ariaTitle} ${svgTitle} ${textLabels.join(" ")}`.trim();
        if (!textLabels.length && !ariaTitle && !svgTitle)
            continue;
        if (!hasBarsOrLines && !CHART_KEYWORDS_RE.test(combined))
            continue;
        seq += 1;
        const axisLabels = Array.from(new Set(textLabels)).slice(0, 14);
        const title = (svgTitle || ariaTitle || sectionHeading || `DI Chart ${seq}`).slice(0, 160);
        const rowIdx = Math.floor((seq - 1) / 2) % 2;
        const colIdx = (seq - 1) % 2;
        charts.push({
            chartId: `chart-${seq}`,
            pageNumber,
            gridCell: `r${rowIdx}c${colIdx}`,
            title,
            axisLabels,
            seriesSummary: axisLabels.join(" | ").slice(0, 280),
            sectionHeading,
        });
    }
    // 2. <figure> / <img> / <canvas> DI chart & graph descriptions
    for (const fm of htmlChunk.matchAll(/<figure\b([^>]*)>([\s\S]*?)<\/figure>/gi)) {
        const inner = fm[2] || "";
        if (/<svg\b/i.test(inner))
            continue; // already handled above
        const capMatch = inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
        const caption = capMatch ? stripTagsCompact(capMatch[1]) : "";
        const imgMatch = inner.match(/<img\b([^>]*)>/i);
        const imgAttrs = imgMatch ? parseTagAttrs(imgMatch[1]) : {};
        const canvasMatch = inner.match(/<canvas\b([^>]*)>/i);
        const canvasAttrs = canvasMatch ? parseTagAttrs(canvasMatch[1]) : {};
        const labelText = [
            caption,
            imgAttrs.alt || "",
            imgAttrs.title || "",
            canvasAttrs["aria-label"] || "",
            canvasAttrs["data-chart-title"] || "",
        ]
            .filter(Boolean)
            .join(" — ")
            .trim();
        if (!labelText)
            continue;
        if (!CHART_KEYWORDS_RE.test(labelText) && !canvasMatch)
            continue;
        seq += 1;
        const axisMatches = labelText.match(/\b(?:20\d{2}|FY\d{2}|Q[1-4]|\d+(?:\.\d+)?%|[A-Z][a-z]+)\b/g) || [];
        const rowIdx = Math.floor((seq - 1) / 2) % 2;
        const colIdx = (seq - 1) % 2;
        charts.push({
            chartId: `chart-${seq}`,
            pageNumber,
            gridCell: `r${rowIdx}c${colIdx}`,
            title: (caption || imgAttrs.alt || canvasAttrs["aria-label"] || sectionHeading || `Figure ${seq}`).slice(0, 160),
            axisLabels: Array.from(new Set(axisMatches)).slice(0, 12),
            seriesSummary: labelText.slice(0, 280),
            sectionHeading,
        });
    }
    for (const im of htmlChunk.matchAll(/<img\b([^>]*)\/?>/gi)) {
        const attrs = parseTagAttrs(im[1] || "");
        const alt = String(attrs.alt || attrs.title || "").trim();
        if (!alt || !CHART_KEYWORDS_RE.test(alt))
            continue;
        if (charts.some(c => c.seriesSummary.includes(alt)))
            continue;
        seq += 1;
        const rowIdx = Math.floor((seq - 1) / 2) % 2;
        const colIdx = (seq - 1) % 2;
        charts.push({
            chartId: `chart-${seq}`,
            pageNumber,
            gridCell: `r${rowIdx}c${colIdx}`,
            title: alt.slice(0, 160),
            axisLabels: (alt.match(/\b(?:\d+(?:\.\d+)?%|FY\d{2}|20\d{2}|[A-Z][a-z]{2,})\b/g) || []).slice(0, 10),
            seriesSummary: alt.slice(0, 280),
            sectionHeading,
        });
    }
    return charts;
}
function htmlFragmentToCleanLines(fragmentHtml, pageNumber, columnIndex) {
    const withoutSvg = fragmentHtml.replace(/<svg\b[\s\S]*?<\/svg>/gi, " ");
    const normalized = withoutSvg
        .replace(/<!--\s*page[_\s-]*break\s*-->|<hr[^>]*class=["'][^"']*page-break[^"']*["'][^>]*\/?>/gi, "\n__PAGE_BREAK__\n")
        .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, t) => `\n__H1__${stripTagsCompact(t)}\n`)
        .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, t) => `\n__H2__${stripTagsCompact(t)}\n`)
        .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, t) => `\n__H3__${stripTagsCompact(t)}\n`)
        .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_m, t) => `\n__H4__${stripTagsCompact(t)}\n`)
        .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, t) => `\n- ${stripTagsCompact(t)}\n`)
        .replace(/<(?:p|div|section|article|br|hr|tr|figcaption)[^>]*>/gi, "\n")
        .replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, (_m, t) => ` | ${stripTagsCompact(t)}`)
        .replace(/<[^>]+>/g, " ");
    const rawLines = decodeHtmlEntities(normalized)
        .split("\n")
        .map(ln => ln.replace(/\s+/g, " ").trim())
        .filter(Boolean);
    const segments = [];
    let curPage = pageNumber;
    for (const ln of rawLines) {
        if (ln === "__PAGE_BREAK__") {
            curPage += 1;
            segments.push({ kind: "page_break", text: `Page ${curPage}`, pageNumber: curPage });
            continue;
        }
        const hMatch = ln.match(/^__H([1-4])__(.+)$/);
        if (hMatch) {
            const level = Number(hMatch[1]);
            const text = hMatch[2].trim();
            if (text) {
                segments.push({ kind: "heading", level, text, pageNumber: curPage, columnIndex });
            }
            continue;
        }
        const cleaned = ln.replace(/^\|+\s*/, "").trim();
        if (!cleaned || PAGE_NOISE_LINE_RE.test(cleaned))
            continue;
        segments.push({ kind: "paragraph", text: cleaned, pageNumber: curPage, columnIndex });
    }
    return segments;
}
function buildSymbolicLayoutGraph(docTitle, segments, tables, charts, pageCount) {
    const nodes = [];
    const edges = [];
    const multiColumnPageList = [];
    const headingStack = [];
    const pageBreakNodeIdByPage = new Map();
    const pendingTableContinuations = [];
    let prevOrderNodeId = "";
    for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i];
        if (seg.columnIndex && seg.columnIndex > 0 && !multiColumnPageList.includes(seg.pageNumber)) {
            multiColumnPageList.push(seg.pageNumber);
        }
        const nodeId = `n-${i + 1}`;
        if (seg.kind === "heading") {
            const lvl = seg.level || 2;
            while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= lvl) {
                headingStack.pop();
            }
            const parentId = headingStack.length > 0 ? headingStack[headingStack.length - 1].nodeId : undefined;
            nodes.push({
                nodeId,
                type: "heading",
                pageNumber: seg.pageNumber,
                ...(seg.columnIndex ? { columnIndex: seg.columnIndex } : {}),
                readingOrder: i,
                level: lvl,
                text: seg.text.slice(0, 180),
                ...(parentId ? { parentId } : {}),
            });
            if (parentId) {
                edges.push({ from: parentId, to: nodeId, relation: "contains" });
            }
            headingStack.push({ level: lvl, nodeId });
        }
        else if (seg.kind === "table" && seg.tableIndex !== undefined) {
            const tbl = tables[seg.tableIndex];
            const parentId = headingStack.length > 0 ? headingStack[headingStack.length - 1].nodeId : undefined;
            nodes.push({
                nodeId,
                type: "table",
                pageNumber: tbl ? tbl.pageStart : seg.pageNumber,
                readingOrder: i,
                text: tbl ? `${tbl.tableId}: ${tbl.headers.join(" | ")}` : seg.text.slice(0, 180),
                ...(tbl ? { tableId: tbl.tableId } : {}),
                ...(parentId ? { parentId } : {}),
            });
            if (parentId) {
                edges.push({ from: parentId, to: nodeId, relation: "describes_table" });
            }
            if (tbl?.consolidatedFromPages && tbl.consolidatedFromPages.length > 1) {
                pendingTableContinuations.push({
                    tableNodeId: nodeId,
                    pages: tbl.consolidatedFromPages.filter(p => p > tbl.pageStart),
                });
            }
        }
        else if (seg.kind === "chart" && seg.chartIndex !== undefined) {
            const ch = charts[seg.chartIndex];
            const parentId = headingStack.length > 0 ? headingStack[headingStack.length - 1].nodeId : undefined;
            nodes.push({
                nodeId,
                type: "chart_region",
                pageNumber: ch ? ch.pageNumber : seg.pageNumber,
                readingOrder: i,
                text: ch ? `${ch.chartId}: ${ch.title}` : seg.text.slice(0, 180),
                ...(ch ? { chartId: ch.chartId } : {}),
                ...(parentId ? { parentId } : {}),
            });
            if (parentId) {
                edges.push({ from: parentId, to: nodeId, relation: "describes_chart" });
            }
        }
        else if (seg.kind === "page_break") {
            pageBreakNodeIdByPage.set(seg.pageNumber, nodeId);
            nodes.push({
                nodeId,
                type: "page_break",
                pageNumber: seg.pageNumber,
                readingOrder: i,
                text: seg.text,
            });
        }
        else {
            const parentId = headingStack.length > 0 ? headingStack[headingStack.length - 1].nodeId : undefined;
            nodes.push({
                nodeId,
                type: seg.columnIndex ? "column_group" : "paragraph",
                pageNumber: seg.pageNumber,
                ...(seg.columnIndex ? { columnIndex: seg.columnIndex } : {}),
                readingOrder: i,
                text: seg.text.slice(0, 200),
                ...(parentId ? { parentId } : {}),
            });
            if (parentId) {
                edges.push({ from: parentId, to: nodeId, relation: "contains" });
            }
        }
        if (prevOrderNodeId) {
            edges.push({ from: prevOrderNodeId, to: nodeId, relation: "next_in_order" });
        }
        prevOrderNodeId = nodeId;
    }
    for (const cont of pendingTableContinuations) {
        for (const pg of cont.pages) {
            const targetBreakNodeId = pageBreakNodeIdByPage.get(pg);
            if (targetBreakNodeId && targetBreakNodeId !== cont.tableNodeId) {
                edges.push({ from: cont.tableNodeId, to: targetBreakNodeId, relation: "continues_table" });
            }
        }
    }
    multiColumnPageList.sort((a, b) => a - b);
    return {
        docTitle,
        pageCount,
        multiColumnPages: multiColumnPageList,
        nodes,
        edges,
    };
}
function buildColPaliPagePatches(tables, charts) {
    const patches = [];
    for (const ch of charts) {
        const patchText = [
            `Page ${ch.pageNumber} ${ch.gridCell} DI Chart: ${ch.title}`,
            ch.sectionHeading ? `Section: ${ch.sectionHeading}` : "",
            ch.axisLabels.length ? `Axes/Labels: ${ch.axisLabels.join(", ")}` : "",
            ch.seriesSummary ? `Series: ${ch.seriesSummary}` : "",
        ]
            .filter(Boolean)
            .join(" | ");
        patches.push({
            patchId: `p${ch.pageNumber}-${ch.chartId}`,
            pageNumber: ch.pageNumber,
            gridCell: ch.gridCell,
            regionKind: "chart",
            title: ch.title,
            axisLabels: ch.axisLabels,
            seriesSummary: ch.seriesSummary,
            patchText: patchText.slice(0, 480),
        });
    }
    for (let i = 0; i < tables.length; i += 1) {
        const tbl = tables[i];
        const rowPreview = tbl.rows
            .slice(0, 3)
            .map(r => r.join(" / "))
            .join("; ");
        const gridCell = charts.length > 0 ? `r1c${i % 2}` : `r${Math.floor(i / 2) % 2}c${i % 2}`;
        const patchText = [
            `Page ${tbl.pageStart}${tbl.pageEnd > tbl.pageStart ? `-${tbl.pageEnd}` : ""} ${gridCell} Table ${tbl.tableId}: ${tbl.caption || tbl.sectionHeading || tbl.headers.join(", ")}`,
            `Columns: ${tbl.headers.join(" | ")}`,
            rowPreview ? `Sample Rows: ${rowPreview}` : "",
        ]
            .filter(Boolean)
            .join(" | ");
        patches.push({
            patchId: `p${tbl.pageStart}-${tbl.tableId}`,
            pageNumber: tbl.pageStart,
            gridCell,
            regionKind: "table",
            title: tbl.caption || tbl.sectionHeading || `Table ${tbl.tableId}`,
            axisLabels: tbl.headers.slice(0, 10),
            seriesSummary: rowPreview.slice(0, 260),
            patchText: patchText.slice(0, 480),
            tableIds: [tbl.tableId],
        });
    }
    return patches.slice(0, 24);
}
function summarizeLayoutGraph(layoutGraph, tables, charts) {
    const consolidatedTableCount = tables.filter(t => Array.isArray(t.consolidatedFromPages) && t.consolidatedFromPages.length > 1).length;
    return {
        pageCount: layoutGraph.pageCount,
        nodeCount: layoutGraph.nodes.length,
        edgeCount: layoutGraph.edges.length,
        multiColumnPages: layoutGraph.multiColumnPages,
        tableCount: tables.length,
        consolidatedTableCount,
        chartCount: charts.length,
    };
}
/**
 * LAD-RAG + LingDT-VL-OCR + ColPali layout-aware HTML extractor.
 * Preserves atomic tables with headers/rowspan/colspan, multi-column layout separation,
 * cross-page table consolidation, and DI chart descriptors.
 */
function extractHtmlPublishedDate(html) {
    const headSlice = html.slice(0, 48_000);
    const normalizeIso = (raw) => {
        const s = String(raw || "").trim();
        if (!s)
            return "";
        const isoPrefix = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s]|$)/);
        if (isoPrefix)
            return isoPrefix[1];
        const parsed = Date.parse(s);
        if (Number.isFinite(parsed)) {
            return new Date(parsed).toISOString().slice(0, 10);
        }
        return "";
    };
    const metaTags = headSlice.matchAll(/<meta\s+([^>]*?)>/gi);
    const dateKeys = new Set([
        "article:published_time",
        "og:updated_time",
        "article:modified_time",
        "datepublished",
        "publishdate",
        "pubdate",
        "dc.date",
        "dc.date.issued",
        "date",
    ]);
    for (const m of metaTags) {
        const attrs = parseTagAttrs(m[1] || "");
        const key = String(attrs.property || attrs.name || attrs.itemprop || "").trim().toLowerCase();
        if (dateKeys.has(key) && attrs.content) {
            const norm = normalizeIso(attrs.content);
            if (norm)
                return norm;
        }
    }
    const ldMatch = headSlice.match(/"date(?:Published|Modified)"\s*:\s*"([^"]{8,40})"/i);
    if (ldMatch?.[1]) {
        const norm = normalizeIso(ldMatch[1]);
        if (norm)
            return norm;
    }
    const timeMatch = headSlice.match(/<time\b[^>]*datetime\s*=\s*["']([^"']{8,40})["']/i);
    if (timeMatch?.[1]) {
        const norm = normalizeIso(timeMatch[1]);
        if (norm)
            return norm;
    }
    return "";
}
export function extractLayoutAwareHtmlDocument(rawHtml = "", baseUrl = "", maxChars = 12000) {
    const html = String(rawHtml || "");
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripTagsCompact(titleMatch[1]).slice(0, 220) : "";
    const publishedDate = extractHtmlPublishedDate(html);
    // Strip scripts, styles, noscript, template — preserve <svg> temporarily for DI chart inspection
    const bodyHtml = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<template[\s\S]*?<\/template>/gi, " ");
    const mainMatch = bodyHtml.match(/<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i);
    const focusHtml = mainMatch ? mainMatch[1] : bodyHtml;
    const headings = [];
    for (const hm of focusHtml.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
        const t = stripTagsCompact(hm[2]);
        if (t)
            headings.push({ level: Number(hm[1]), text: t.slice(0, 180) });
        if (headings.length >= 25)
            break;
    }
    const links = [];
    const seenLinkUrls = {};
    for (const lm of focusHtml.matchAll(/<a\s+([^>]*?)>([\s\S]*?)<\/a>/gi)) {
        const attrs = parseTagAttrs(lm[1]);
        const href = String(attrs.href || "").trim();
        if (!href || href.startsWith("#") || /^javascript:/i.test(href))
            continue;
        let absUrl = href;
        try {
            absUrl = baseUrl ? new URL(href, baseUrl).toString() : href;
        }
        catch {
            absUrl = href;
        }
        const label = stripTagsCompact(lm[2]) || absUrl;
        if (seenLinkUrls[absUrl])
            continue;
        seenLinkUrls[absUrl] = true;
        links.push({ url: absUrl.slice(0, 320), text: label.slice(0, 140) });
        if (links.length >= 24)
            break;
    }
    const interactiveElements = [];
    for (const elMatch of bodyHtml.matchAll(/<(button|input|select|textarea)\b([^>]*?)(?:>([\s\S]*?)<\/\1>|\/?>)/gi)) {
        const tag = elMatch[1].toLowerCase();
        const attrs = parseTagAttrs(elMatch[2] || "");
        const innerText = elMatch[3] ? stripTagsCompact(elMatch[3]) : "";
        const selector = attrs.id
            ? `#${attrs.id}`
            : attrs.name
                ? `${tag}[name="${attrs.name}"]`
                : attrs["aria-label"]
                    ? `${tag}[aria-label="${attrs["aria-label"]}"]`
                    : tag;
        interactiveElements.push({
            tag,
            type: attrs.type || (tag === "button" ? "button" : tag),
            selector: selector.slice(0, 120),
            label: (innerText || attrs["aria-label"] || attrs.placeholder || attrs.value || attrs.name || tag).slice(0, 100),
        });
        if (interactiveElements.length >= 24)
            break;
    }
    // Locate top-level <table> blocks sequentially while respecting nested tables
    const rawTableCandidates = [];
    const rawCharts = [];
    const rawSegments = [];
    let cursor = 0;
    let currentPage = 1;
    let currentSection = title || "";
    const lowerFocus = focusHtml.toLowerCase();
    const tableStartRe = /<table\b/gi;
    let lastTableEndCursor = -1;
    while (cursor < focusHtml.length) {
        tableStartRe.lastIndex = cursor;
        const tblStart = tableStartRe.exec(lowerFocus);
        const nextStart = tblStart ? tblStart.index : focusHtml.length;
        const beforeHtml = focusHtml.slice(cursor, nextStart);
        // Extract charts in this HTML segment
        const chunkCharts = extractChartRegionsFromHtmlChunk(beforeHtml, currentPage, currentSection, rawCharts.length);
        // Detect page break markers & lines in beforeHtml
        const textSegs = htmlFragmentToCleanLines(beforeHtml, currentPage);
        let nonNoiseTextBetweenTables = 0;
        for (const ts of textSegs) {
            if (ts.kind === "page_break") {
                currentPage = ts.pageNumber;
                rawSegments.push({
                    kind: "page_break",
                    text: ts.text,
                    pageNumber: currentPage,
                });
                continue;
            }
            if (ts.kind === "heading") {
                currentSection = ts.text;
                nonNoiseTextBetweenTables += ts.text.length;
            }
            else {
                const isContNotice = hasContinuationTextMarker(ts.text) || PAGE_NOISE_LINE_RE.test(ts.text);
                if (!isContNotice) {
                    nonNoiseTextBetweenTables += ts.text.length;
                }
            }
            rawSegments.push(ts);
        }
        for (const ch of chunkCharts) {
            const chIdx = rawCharts.length;
            rawCharts.push(ch);
            rawSegments.push({
                kind: "chart",
                text: `### [DI Chart ${ch.chartId}] ${ch.title}\n${ch.seriesSummary}`,
                pageNumber: currentPage,
                chartIndex: chIdx,
            });
        }
        if (!tblStart)
            break;
        const openEnd = focusHtml.indexOf(">", tblStart.index);
        if (openEnd < 0)
            break;
        const tblEnd = findMatchingClosingTagEnd(focusHtml, openEnd + 1, "table");
        if (tblEnd < 0)
            break;
        const tableHtml = focusHtml.slice(tblStart.index, tblEnd);
        const separatedOnlyByPageNoise = lastTableEndCursor >= 0 && nonNoiseTextBetweenTables <= 48;
        const parsedCandidate = parseSingleHtmlDataTable(tableHtml, currentPage, currentSection, separatedOnlyByPageNoise);
        if (parsedCandidate) {
            const candIdx = rawTableCandidates.length;
            rawTableCandidates.push(parsedCandidate);
            rawSegments.push({
                kind: "table",
                text: "",
                pageNumber: currentPage,
                rawCandIdx: candIdx,
            });
        }
        else {
            // Layout table (multi-column or nested wrapper): unwrap cells in column reading order
            const innerOnly = tableHtml
                .replace(/^<table\b[^>]*>/i, "")
                .replace(/<\/table>\s*$/i, "");
            const cellMatches = Array.from(innerOnly.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi));
            if (cellMatches.length >= 2) {
                for (let colIdx = 0; colIdx < cellMatches.length; colIdx += 1) {
                    const colCharts = extractChartRegionsFromHtmlChunk(cellMatches[colIdx][1], currentPage, currentSection, rawCharts.length);
                    const colLines = htmlFragmentToCleanLines(cellMatches[colIdx][1], currentPage, colIdx + 1);
                    for (const cl of colLines) {
                        if (cl.kind === "heading")
                            currentSection = cl.text;
                        rawSegments.push(cl);
                    }
                    for (const cc of colCharts) {
                        const cIdx = rawCharts.length;
                        rawCharts.push(cc);
                        rawSegments.push({
                            kind: "chart",
                            text: `### [DI Chart ${cc.chartId}] ${cc.title}\n${cc.seriesSummary}`,
                            pageNumber: currentPage,
                            columnIndex: colIdx + 1,
                            chartIndex: cIdx,
                        });
                    }
                }
            }
            else {
                const fallbackLines = htmlFragmentToCleanLines(innerOnly, currentPage);
                for (const fl of fallbackLines)
                    rawSegments.push(fl);
            }
        }
        lastTableEndCursor = tblEnd;
        cursor = tblEnd;
    }
    // LingDT-VL-OCR consolidation
    const { tables, mergedCandidateToTableIdx } = consolidateCrossPageTables(rawTableCandidates);
    const emittedTables = {};
    const finalSegments = [];
    const mdChunks = [];
    for (const seg of rawSegments) {
        if (seg.kind === "table" && seg.rawCandIdx !== undefined) {
            const mergedIdx = mergedCandidateToTableIdx[seg.rawCandIdx];
            if (mergedIdx < 0 || emittedTables[mergedIdx]) {
                // Continuation fragments were merged into the primary table block
                continue;
            }
            emittedTables[mergedIdx] = true;
            const tbl = tables[mergedIdx];
            finalSegments.push({
                kind: "table",
                text: tbl.markdown,
                pageNumber: tbl.pageStart,
                tableIndex: mergedIdx,
            });
            mdChunks.push(`\n${tbl.markdown}\n`);
        }
        else if (seg.kind === "heading") {
            const prefix = "#".repeat(Math.max(1, Math.min(4, seg.level || 2)));
            finalSegments.push(seg);
            mdChunks.push(`\n${prefix} ${seg.text}`);
        }
        else if (seg.kind === "chart") {
            finalSegments.push(seg);
            mdChunks.push(`\n${seg.text}\n`);
        }
        else if (seg.kind === "page_break") {
            finalSegments.push(seg);
        }
        else {
            finalSegments.push(seg);
            mdChunks.push(seg.text);
        }
    }
    const budget = Math.max(400, Number(maxChars) || 12000);
    const textMarkdown = mdChunks.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, budget);
    const totalPages = Math.max(1, currentPage, ...tables.map(t => t.pageEnd));
    const layoutGraph = buildSymbolicLayoutGraph(title || baseUrl || "HTML Document", finalSegments, tables, rawCharts, totalPages);
    const colpaliPatches = buildColPaliPagePatches(tables, rawCharts);
    const layoutGraphSummary = summarizeLayoutGraph(layoutGraph, tables, rawCharts);
    return {
        title,
        textMarkdown,
        headings,
        links,
        interactiveElements,
        tables,
        layoutGraph,
        layoutGraphSummary,
        colpaliPatches,
        pageCount: totalPages,
        sourceFormat: "html",
        ...(publishedDate ? { publishedDate } : {}),
    };
}
function unescapePdfLiteral(raw = "") {
    let out = "";
    for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        if (ch !== "\\") {
            out += ch;
            continue;
        }
        const next = raw[i + 1];
        if (next === undefined)
            break;
        i += 1;
        if (next === "n")
            out += "\n";
        else if (next === "r")
            out += "\r";
        else if (next === "t")
            out += "\t";
        else if (next === "b")
            out += "\b";
        else if (next === "f")
            out += "\f";
        else if (next === "(" || next === ")" || next === "\\")
            out += next;
        else if (next === "\r" || next === "\n") {
            if (next === "\r" && raw[i + 1] === "\n")
                i += 1;
        }
        else if (/[0-7]/.test(next)) {
            let oct = next;
            if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) {
                oct += raw[i + 1];
                i += 1;
            }
            if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) {
                oct += raw[i + 1];
                i += 1;
            }
            out += String.fromCharCode(Number.parseInt(oct, 8) || 32);
        }
        else {
            out += next;
        }
    }
    return out;
}
function decodePdfHexString(hexRaw = "") {
    const hex = String(hexRaw || "").replace(/[^0-9a-f]/gi, "");
    if (!hex)
        return "";
    const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
    const bytes = [];
    for (let i = 0; i < padded.length; i += 2) {
        bytes.push(Number.parseInt(padded.slice(i, i + 2), 16) || 0);
    }
    // UTF-16BE BOM FE FF
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        let u = "";
        for (let i = 2; i + 1 < bytes.length; i += 2) {
            u += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
        }
        return u;
    }
    return bytes
        .map(b => (b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13 ? String.fromCharCode(b) : " ")
        .join("");
}
const DEFAULT_MAX_PDF_STREAM_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_PDF_TOTAL_BYTES = 8 * 1024 * 1024;
const PDF_IMAGE_DO_RE = /\/(?:Im|Img|Image|Fig|Chart|XObj?)\w*\s+Do\b/i;
function extractPdfContentStreams(pdfBytes, inflateFn, { maxStreamDecompressedBytes = DEFAULT_MAX_PDF_STREAM_BYTES, maxTotalDecompressedBytes = DEFAULT_MAX_PDF_TOTAL_BYTES, } = {}) {
    // Decode PDF bytes cleanly as Latin-1 so stream byte offsets match character indices 1:1
    let raw = "";
    const chunkSize = 16384;
    for (let i = 0; i < pdfBytes.length; i += chunkSize) {
        const sub = pdfBytes.subarray(i, Math.min(pdfBytes.length, i + chunkSize));
        let piece = "";
        for (let j = 0; j < sub.length; j += 1) {
            piece += String.fromCharCode(sub[j]);
        }
        raw += piece;
    }
    const out = [];
    const streamRe = /(<<[\s\S]{0,1200}?>>)\s*stream[ \t]*\r?\n/gi;
    let totalDecompressed = 0;
    let match;
    while ((match = streamRe.exec(raw)) !== null) {
        const dict = match[1] || "";
        const streamStart = match.index + match[0].length;
        const endIdx = raw.indexOf("endstream", streamStart);
        if (endIdx < 0)
            break;
        let streamEnd = endIdx;
        while (streamEnd > streamStart &&
            (raw[streamEnd - 1] === "\n" || raw[streamEnd - 1] === "\r")) {
            streamEnd -= 1;
        }
        const isImageObj = /\/Subtype\s*\/Image\b/i.test(dict);
        if (isImageObj) {
            const wMatch = dict.match(/\/Width\s+(\d+)/i);
            const hMatch = dict.match(/\/Height\s+(\d+)/i);
            const imageWidth = wMatch ? Number.parseInt(wMatch[1], 10) : undefined;
            const imageHeight = hMatch ? Number.parseInt(hMatch[1], 10) : undefined;
            out.push({
                content: "",
                hasImageXObj: true,
                isStandaloneImage: true,
                ...(imageWidth ? { imageWidth } : {}),
                ...(imageHeight ? { imageHeight } : {}),
            });
            streamRe.lastIndex = endIdx + 9;
            continue;
        }
        const isFlate = /\/FlateDecode\b/i.test(dict);
        let streamText = "";
        if (isFlate && typeof inflateFn === "function") {
            if (totalDecompressed >= maxTotalDecompressedBytes) {
                streamRe.lastIndex = endIdx + 9;
                continue;
            }
            const sliceBytes = pdfBytes.subarray(streamStart, streamEnd);
            if (sliceBytes.length <= maxStreamDecompressedBytes) {
                const decompressed = inflateFn(sliceBytes);
                if (decompressed &&
                    decompressed.length > 0 &&
                    decompressed.length <= maxStreamDecompressedBytes &&
                    totalDecompressed + decompressed.length <= maxTotalDecompressedBytes) {
                    totalDecompressed += decompressed.length;
                    let decStr = "";
                    for (let k = 0; k < decompressed.length; k += 1) {
                        decStr += String.fromCharCode(decompressed[k]);
                    }
                    streamText = decStr;
                }
            }
        }
        else if (!isFlate) {
            streamText = raw.slice(streamStart, streamEnd);
        }
        if (streamText && (/\bBT\b/.test(streamText) || /\bDo\b/.test(streamText))) {
            out.push({ content: streamText, hasImageXObj: PDF_IMAGE_DO_RE.test(streamText) });
        }
        streamRe.lastIndex = endIdx + 9;
    }
    return out;
}
function parsePdfStreamTextRuns(streamContent = "") {
    const runs = [];
    const btBlocks = streamContent.match(/\bBT\b[\s\S]*?\bET\b/g) || [streamContent];
    for (const blk of btBlocks) {
        let x = 0;
        let y = 720;
        let leading = 14;
        let i = 0;
        const nums = [];
        const readLiteral = () => {
            let depth = 1;
            i += 1; // skip '('
            let acc = "";
            while (i < blk.length && depth > 0) {
                const c = blk[i];
                if (c === "\\") {
                    acc += c + (blk[i + 1] ?? "");
                    i += 2;
                    continue;
                }
                if (c === "(") {
                    depth += 1;
                    acc += c;
                }
                else if (c === ")") {
                    depth -= 1;
                    if (depth > 0)
                        acc += c;
                }
                else {
                    acc += c;
                }
                i += 1;
            }
            return unescapePdfLiteral(acc);
        };
        const readHex = () => {
            i += 1;
            const start = i;
            while (i < blk.length && blk[i] !== ">")
                i += 1;
            const hex = blk.slice(start, i);
            if (blk[i] === ">")
                i += 1;
            return decodePdfHexString(hex);
        };
        const pendingStrings = [];
        while (i < blk.length) {
            const c = blk[i];
            if (/\s/.test(c)) {
                i += 1;
                continue;
            }
            if (c === "(") {
                pendingStrings.push(readLiteral());
                continue;
            }
            if (c === "/") {
                i += 1;
                while (i < blk.length && !/[\s(\[<>\/\]\)]/.test(blk[i]))
                    i += 1;
                continue;
            }
            if (c === "<" && blk[i + 1] !== "<") {
                pendingStrings.push(readHex());
                continue;
            }
            if (c === "<" || c === ">" || c === "]" || c === ")") {
                i += 1;
                continue;
            }
            if (c === "[") {
                i += 1;
                let arrText = "";
                while (i < blk.length && blk[i] !== "]") {
                    if (blk[i] === "(") {
                        arrText += readLiteral();
                    }
                    else if (blk[i] === "<" && blk[i + 1] !== "<") {
                        arrText += readHex();
                    }
                    else if (/[-+\d.]/.test(blk[i])) {
                        const numStart = i;
                        while (i < blk.length && /[-+\d.]/.test(blk[i]))
                            i += 1;
                        const kern = Number(blk.slice(numStart, i));
                        if (Number.isFinite(kern) && kern < -180 && arrText && !arrText.endsWith(" ")) {
                            arrText += " ";
                        }
                    }
                    else {
                        i += 1;
                    }
                }
                if (blk[i] === "]")
                    i += 1;
                pendingStrings.push(arrText);
                continue;
            }
            if (/[-+\d.]/.test(c)) {
                const start = i;
                while (i < blk.length && /[-+\d.]/.test(blk[i]))
                    i += 1;
                const val = Number(blk.slice(start, i));
                if (Number.isFinite(val))
                    nums.push(val);
                continue;
            }
            // Identifier/operator
            const opStart = i;
            while (i < blk.length && !/[\s(\[<>\/\]\)]/.test(blk[i]))
                i += 1;
            const op = blk.slice(opStart, i);
            if (i === opStart) {
                i += 1;
                continue;
            }
            if (op === "Tm" && nums.length >= 6) {
                x = nums[nums.length - 2];
                y = nums[nums.length - 1];
                nums.length = 0;
            }
            else if ((op === "Td" || op === "TD") && nums.length >= 2) {
                const tx = nums[nums.length - 2];
                const ty = nums[nums.length - 1];
                x += tx;
                y += ty;
                if (op === "TD" && ty !== 0)
                    leading = Math.abs(ty);
                nums.length = 0;
            }
            else if (op === "TL" && nums.length >= 1) {
                leading = Math.abs(nums[nums.length - 1]) || 14;
                nums.length = 0;
            }
            else if (op === "T*") {
                y -= leading;
            }
            else if (op === "Tj" || op === "TJ" || op === "'" || op === '"') {
                if (op === "'" || op === '"')
                    y -= leading;
                const txt = pendingStrings.join("").replace(/\s+/g, " ").trim();
                pendingStrings.length = 0;
                nums.length = 0;
                if (txt) {
                    runs.push({ x, y, text: txt });
                }
            }
            else if (op === "Tf") {
                nums.length = 0;
            }
        }
    }
    return runs;
}
function clusterPdfRunsIntoPageLayout(runs, pageNumber, sectionHeading, hasImageXObj, existingChartCount) {
    const segments = [];
    const tables = [];
    const charts = [];
    if (!runs.length)
        return { segments, tables, charts, isMultiColumn: false };
    // Group into rows sorted top-to-bottom (descending Y in PDF coords)
    const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
    const yRows = [];
    for (const r of sorted) {
        const last = yRows[yRows.length - 1];
        if (last && Math.abs(last.y - r.y) <= 4) {
            last.cells.push(r);
        }
        else {
            yRows.push({ y: r.y, cells: [r] });
        }
    }
    for (const yr of yRows) {
        yr.cells.sort((a, b) => a.x - b.x);
    }
    // Detect 2-column prose vs data tables
    let twoColProseRows = 0;
    let tableCandidateRows = 0;
    for (const yr of yRows) {
        if (yr.cells.length >= 3)
            tableCandidateRows += 1;
        else if (yr.cells.length === 2 && yr.cells[1].x - yr.cells[0].x >= 160 && yr.cells.every(c => c.text.length >= 24)) {
            twoColProseRows += 1;
        }
    }
    const isMultiColumn = twoColProseRows >= 3 && twoColProseRows > tableCandidateRows;
    if (isMultiColumn) {
        const leftRuns = sorted.filter(r => r.x < 290);
        const rightRuns = sorted.filter(r => r.x >= 290);
        for (const [colIdx, colRuns] of [leftRuns, rightRuns].entries()) {
            const colLines = [...colRuns].sort((a, b) => b.y - a.y || a.x - b.x);
            let activeY = null;
            let lineBuf = [];
            const flushColLine = () => {
                const joined = lineBuf.join(" ").trim();
                lineBuf = [];
                if (!joined || PAGE_NOISE_LINE_RE.test(joined))
                    return;
                segments.push({
                    kind: "paragraph",
                    text: joined,
                    pageNumber,
                    columnIndex: colIdx + 1,
                });
            };
            for (const r of colLines) {
                if (activeY !== null && Math.abs(activeY - r.y) > 4) {
                    flushColLine();
                }
                activeY = r.y;
                lineBuf.push(r.text);
            }
            flushColLine();
        }
        return { segments, tables, charts, isMultiColumn };
    }
    // Reconstruct contiguous tabular blocks (adjacent rows with >=2 well-separated X cells)
    let activeTableRows = [];
    let prevSection = sectionHeading;
    let lastTableEndedIdx = -1;
    let noiseFreeTextSinceLastTable = 0;
    const flushTableBlock = (endedAtRowIdx) => {
        if (activeTableRows.length < 2) {
            for (const row of activeTableRows) {
                const txt = row.map(c => c.text).join(" ").trim();
                if (txt && !PAGE_NOISE_LINE_RE.test(txt)) {
                    segments.push({ kind: "paragraph", text: txt, pageNumber });
                }
            }
            activeTableRows = [];
            return;
        }
        // Align columns via X-coordinate clustering
        const colCenters = [];
        for (const row of activeTableRows) {
            for (const cell of row) {
                const matchIdx = colCenters.findIndex(cx => Math.abs(cx - cell.x) <= 28);
                if (matchIdx < 0)
                    colCenters.push(cell.x);
            }
        }
        colCenters.sort((a, b) => a - b);
        const colCount = Math.max(2, colCenters.length);
        const gridRows = activeTableRows.map(row => {
            const cells = new Array(colCount).fill("");
            for (const item of row) {
                let bestIdx = 0;
                let bestDist = Infinity;
                for (let ci = 0; ci < colCenters.length; ci += 1) {
                    const d = Math.abs(colCenters[ci] - item.x);
                    if (d < bestDist) {
                        bestDist = d;
                        bestIdx = ci;
                    }
                }
                cells[bestIdx] = cells[bestIdx] ? `${cells[bestIdx]} ${item.text}` : item.text;
            }
            return cells;
        });
        const firstRow = gridRows[0];
        const dataRows = gridRows.slice(1);
        const firstRowHasNums = firstRow.filter(c => /^\d+(?:\.\d+)?%?$/.test(c.trim())).length >= 2;
        const sepByNoise = noiseFreeTextSinceLastTable <= 40;
        const cand = {
            caption: "",
            sectionHeading: prevSection,
            hasExplicitHeader: !firstRowHasNums,
            headers: firstRow,
            rows: dataRows,
            colCount,
            pageNumber,
            separatedOnlyByPageNoise: pageNumber > 1 && sepByNoise,
            continuationHint: hasContinuationTextMarker(firstRow.join(" ")),
            cellProvenance: buildProvenanceForGrid(firstRow, dataRows),
        };
        const candIdx = tables.length;
        tables.push(cand);
        segments.push({
            kind: "table",
            text: "",
            pageNumber,
            tableIndex: candIdx,
        });
        activeTableRows = [];
        lastTableEndedIdx = endedAtRowIdx;
        noiseFreeTextSinceLastTable = 0;
    };
    let chartCounter = existingChartCount;
    for (let rIdx = 0; rIdx < yRows.length; rIdx += 1) {
        const rowCells = yRows[rIdx].cells;
        const fullLine = rowCells.map(c => c.text).join(" ").trim();
        if (!fullLine || PAGE_NOISE_LINE_RE.test(fullLine)) {
            continue;
        }
        const isTabularRow = rowCells.length >= 2 &&
            rowCells.some((c, i) => i > 0 && c.x - rowCells[i - 1].x >= 35) &&
            rowCells.every(c => c.text.length <= 85);
        if (isTabularRow) {
            activeTableRows.push(rowCells);
            continue;
        }
        if (activeTableRows.length > 0) {
            flushTableBlock(rIdx - 1);
        }
        if (CHART_KEYWORDS_RE.test(fullLine)) {
            chartCounter += 1;
            const ch = {
                chartId: `chart-${chartCounter}`,
                pageNumber,
                gridCell: `r${Math.floor((chartCounter - 1) / 2) % 2}c${(chartCounter - 1) % 2}`,
                title: fullLine.slice(0, 160),
                axisLabels: (fullLine.match(/\b(?:\d+(?:\.\d+)?%|FY\d{2}|20\d{2}|[A-Z][a-z]{2,})\b/g) || []).slice(0, 10),
                seriesSummary: fullLine.slice(0, 280),
                sectionHeading: prevSection,
            };
            const chIdx = charts.length;
            charts.push(ch);
            segments.push({
                kind: "chart",
                text: `### [DI Chart ${ch.chartId}] ${ch.title}`,
                pageNumber,
                chartIndex: chIdx,
            });
            continue;
        }
        const looksHeading = fullLine.length <= 96 &&
            !/[.;]$/.test(fullLine) &&
            (/^(?:\d+(?:\.\d+)?\s+)?[A-Z][A-Za-z0-9\s,&()\/:-]{3,}$/.test(fullLine) ||
                /^RBI\/\d{4}/.test(fullLine));
        if (looksHeading) {
            prevSection = fullLine;
            segments.push({ kind: "heading", level: 2, text: fullLine, pageNumber });
        }
        else {
            if (!hasContinuationTextMarker(fullLine)) {
                noiseFreeTextSinceLastTable += fullLine.length;
            }
            segments.push({ kind: "paragraph", text: fullLine, pageNumber });
        }
    }
    if (activeTableRows.length > 0) {
        flushTableBlock(yRows.length - 1);
    }
    if (hasImageXObj && !charts.length) {
        chartCounter += 1;
        const ch = {
            chartId: `chart-${chartCounter}`,
            pageNumber,
            gridCell: `r0c0`,
            title: prevSection ? `Embedded Figure / Chart (${prevSection})` : `Page ${pageNumber} Visual Figure`,
            axisLabels: [],
            seriesSummary: `PDF Page ${pageNumber} embedded raster/vector chart region`,
            sectionHeading: prevSection,
        };
        const chIdx = charts.length;
        charts.push(ch);
        segments.push({
            kind: "chart",
            text: `### [DI Chart ${ch.chartId}] ${ch.title}`,
            pageNumber,
            chartIndex: chIdx,
        });
    }
    return { segments, tables, charts, isMultiColumn };
}
/**
 * Pure-TS LAD-RAG + LingDT-VL-OCR + ColPali PDF circular / DI set extractor.
 * Accepts raw PDF bytes + optional inflateSync callback (for /FlateDecode streams).
 */
export function extractLayoutAwarePdfDocument(pdfBytesInput, { url = "", title = "", maxChars = 16000, inflateFn, } = {}) {
    const pdfBytes = pdfBytesInput instanceof Uint8Array
        ? pdfBytesInput
        : new Uint8Array(pdfBytesInput || new ArrayBuffer(0));
    const contentStreams = extractPdfContentStreams(pdfBytes, inflateFn);
    const allRawTables = [];
    const allCharts = [];
    const allRawSegments = [];
    const headings = [];
    let activePage = 0;
    let activeSection = title || "";
    const standaloneImages = [];
    for (const st of contentStreams) {
        if (!st.content && st.isStandaloneImage) {
            standaloneImages.push({
                pageNumber: Math.max(1, activePage || 1),
                width: st.imageWidth,
                height: st.imageHeight,
            });
            continue;
        }
        if (!st.content && st.hasImageXObj) {
            continue;
        }
        const runs = parsePdfStreamTextRuns(st.content);
        if (!runs.length && !st.hasImageXObj)
            continue;
        activePage += 1;
        if (activePage > 1) {
            allRawSegments.push({
                kind: "page_break",
                text: `Page ${activePage}`,
                pageNumber: activePage,
            });
        }
        const clustered = clusterPdfRunsIntoPageLayout(runs, activePage, activeSection, st.hasImageXObj, allCharts.length);
        const chartOffset = allCharts.length;
        allCharts.push(...clustered.charts);
        const tableOffset = allRawTables.length;
        allRawTables.push(...clustered.tables);
        for (const seg of clustered.segments) {
            if (seg.kind === "heading") {
                activeSection = seg.text;
                headings.push({ level: seg.level || 2, text: seg.text.slice(0, 180) });
                allRawSegments.push(seg);
            }
            else if (seg.kind === "table" && seg.tableIndex !== undefined) {
                allRawSegments.push({
                    ...seg,
                    rawCandIdx: tableOffset + seg.tableIndex,
                });
            }
            else if (seg.kind === "chart" && seg.chartIndex !== undefined) {
                allRawSegments.push({
                    ...seg,
                    chartIndex: chartOffset + seg.chartIndex,
                });
            }
            else {
                allRawSegments.push(seg);
            }
        }
    }
    // Surface standalone /Subtype /Image XObjects as ColPali figure descriptors (or enrich generic /Do placeholders with dimensions)
    for (const img of standaloneImages) {
        const dimText = img.width && img.height ? `${img.width}x${img.height}px` : "";
        const dimLabel = dimText ? ` (${dimText})` : "";
        const existingForPage = allCharts.filter(c => c.pageNumber === img.pageNumber);
        if (existingForPage.length > 0) {
            if (dimText) {
                const target = existingForPage.find(c => c.seriesSummary.includes("embedded raster/vector chart region")) ||
                    existingForPage.find(c => !/\d+x\d+px/.test(c.seriesSummary));
                if (target) {
                    target.title = `${target.title}${dimLabel}`.slice(0, 160);
                    if (!target.axisLabels.includes(dimText)) {
                        target.axisLabels = [...target.axisLabels, dimText];
                    }
                    target.seriesSummary = `${target.seriesSummary}${dimLabel}`.slice(0, 280);
                }
            }
            continue;
        }
        const seq = allCharts.length + 1;
        const ch = {
            chartId: `chart-${seq}`,
            pageNumber: img.pageNumber,
            gridCell: `r${Math.floor((seq - 1) / 2) % 2}c${(seq - 1) % 2}`,
            title: `Embedded Figure / Image XObject${dimLabel}`,
            axisLabels: dimText ? [dimText] : [],
            seriesSummary: `PDF Page ${img.pageNumber} embedded image XObject${dimLabel}`,
            sectionHeading: activeSection,
        };
        const chIdx = allCharts.length;
        allCharts.push(ch);
        allRawSegments.push({
            kind: "chart",
            text: `### [DI Chart ${ch.chartId}] ${ch.title}`,
            pageNumber: img.pageNumber,
            chartIndex: chIdx,
        });
    }
    const { tables, mergedCandidateToTableIdx } = consolidateCrossPageTables(allRawTables);
    const emittedTables = {};
    const finalSegments = [];
    const mdChunks = [];
    for (const seg of allRawSegments) {
        if (seg.kind === "table" && seg.rawCandIdx !== undefined) {
            const mergedIdx = mergedCandidateToTableIdx[seg.rawCandIdx];
            if (mergedIdx < 0 || emittedTables[mergedIdx])
                continue;
            emittedTables[mergedIdx] = true;
            const tbl = tables[mergedIdx];
            finalSegments.push({
                kind: "table",
                text: tbl.markdown,
                pageNumber: tbl.pageStart,
                tableIndex: mergedIdx,
            });
            mdChunks.push(`\n${tbl.markdown}\n`);
        }
        else if (seg.kind === "heading") {
            finalSegments.push(seg);
            mdChunks.push(`\n## ${seg.text}`);
        }
        else if (seg.kind === "chart") {
            finalSegments.push(seg);
            mdChunks.push(`\n${seg.text}\n`);
        }
        else if (seg.kind === "page_break") {
            finalSegments.push(seg);
        }
        else {
            finalSegments.push(seg);
            mdChunks.push(seg.text);
        }
    }
    const docTitle = title || headings[0]?.text || url.split("/").pop() || "PDF Document";
    const pageCount = Math.max(1, activePage, ...tables.map(t => t.pageEnd));
    const textMarkdown = mdChunks
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, Math.max(400, Number(maxChars) || 16000));
    const layoutGraph = buildSymbolicLayoutGraph(docTitle, finalSegments, tables, allCharts, pageCount);
    const colpaliPatches = buildColPaliPagePatches(tables, allCharts);
    const layoutGraphSummary = summarizeLayoutGraph(layoutGraph, tables, allCharts);
    return {
        title: docTitle,
        textMarkdown,
        headings: headings.slice(0, 25),
        links: [],
        interactiveElements: [],
        tables,
        layoutGraph,
        layoutGraphSummary,
        colpaliPatches,
        pageCount,
        sourceFormat: "pdf",
    };
}
//# sourceMappingURL=web-search-layout.js.map