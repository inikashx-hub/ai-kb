// Layout-aware HTML & PDF extraction with table consolidation, cell provenance, layout graph, and ColPali-style page patches.

export interface TableCellProvenance {
  row: number;
  col: number;
  page: number;
  text: string;
  headerPath: string[];
}

export interface ExtractedTable {
  tableId: string;
  caption?: string;
  sectionHeading?: string;
  pageStart?: number;
  pageEnd?: number;
  headers: string[];
  rows: string[][];
  rowCount: number;
  colCount: number;
  consolidatedFromPages: number[];
  cellProvenance: TableCellProvenance[];
}

export interface LayoutGraphNode {
  id: string;
  type: 'page' | 'heading' | 'paragraph' | 'table' | 'chart_region';
  page: number;
  label?: string;
  tableId?: string;
  chartId?: string;
}

export interface LayoutGraphEdge {
  from: string;
  to: string;
  relation: 'contains' | 'describes_table' | 'continues_table' | 'describes_chart';
}

export interface LayoutGraph {
  nodes: LayoutGraphNode[];
  edges: LayoutGraphEdge[];
}

export interface LayoutGraphSummary {
  pageCount: number;
  tableCount: number;
  chartCount: number;
  nodeCount: number;
  edgeCount: number;
}

export interface ColPaliPagePatch {
  patchId: string;
  page: number;
  gridCell?: string;
  regionKind: 'table' | 'chart' | 'prose' | 'header';
  title: string;
  excerpt: string;
  tableIds?: string[];
  chartId?: string;
}

export interface LayoutExtractedDocument {
  title: string;
  textMarkdown: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  interactiveElements: Array<{ tag: string; label: string; name?: string; href?: string }>;
  tables: ExtractedTable[];
  layoutGraph: LayoutGraph;
  layoutGraphSummary: LayoutGraphSummary;
  colpaliPatches: ColPaliPagePatch[];
  pageCount: number;
  publishedDate?: string;
}

function decodeEntities(raw: string): string {
  return String(raw || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '));
}

function normalizeDateOnly(raw: string): string {
  const s = String(raw || '').trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return iso ? iso[1] : s;
}

function parseTableRows(tableHtml: string): { headers: string[]; rows: string[][]; caption?: string } {
  const captionMatch = tableHtml.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
  const caption = captionMatch ? stripTags(captionMatch[1]) : undefined;

  const theadMatch = tableHtml.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i);
  const tbodyMatch = tableHtml.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
  const headerTrs = theadMatch
    ? theadMatch[1].match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []
    : [];
  const bodySource = tbodyMatch
    ? tbodyMatch[1]
    : theadMatch
      ? tableHtml.replace(/<thead\b[^>]*>[\s\S]*?<\/thead>/i, '')
      : tableHtml;
  const bodyTrs = bodySource.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];

  const parseCellAttrs = (openTag: string): { colspan: number; rowspan: number } => {
    const cs = openTag.match(/colspan\s*=\s*["']?(\d+)/i);
    const rs = openTag.match(/rowspan\s*=\s*["']?(\d+)/i);
    return {
      colspan: cs ? Math.max(1, Number(cs[1]) || 1) : 1,
      rowspan: rs ? Math.max(1, Number(rs[1]) || 1) : 1,
    };
  };

  // Expand colspan/rowspan matrix for header rows
  const expandRows = (trList: string[]): string[][] => {
    const grid: string[][] = [];
    for (let r = 0; r < trList.length; r++) {
      if (!grid[r]) grid[r] = [];
      let c = 0;
      for (const cm of trList[r].matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
        while (grid[r][c] !== undefined) c++;
        const { colspan, rowspan } = parseCellAttrs(cm[2] || '');
        const text = stripTags(cm[3] || '');
        for (let dr = 0; dr < rowspan; dr++) {
          if (!grid[r + dr]) grid[r + dr] = [];
          for (let dc = 0; dc < colspan; dc++) {
            grid[r + dr][c + dc] = text;
          }
        }
        c += colspan;
      }
    }
    return grid;
  };

  let headers: string[] = [];
  const rows: string[][] = [];

  if (headerTrs.length > 0) {
    const hGrid = expandRows(headerTrs);
    const colCount = Math.max(...hGrid.map(row => row.length), 0);
    for (let c = 0; c < colCount; c++) {
      const parts: string[] = [];
      for (let r = 0; r < hGrid.length; r++) {
        const val = String(hGrid[r]?.[c] || '').trim();
        if (val && parts[parts.length - 1] !== val) parts.push(val);
      }
      headers.push(parts.join(' / '));
    }
  }

  for (const tr of bodyTrs) {
    const thCells = tr.match(/<th\b[^>]*>[\s\S]*?<\/th>/gi) || [];
    const tdCells = tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (thCells.length > 0 && headers.length === 0 && tdCells.length === 0) {
      headers = thCells.map(c => stripTags(c));
    } else if (tdCells.length > 0) {
      const cells = tdCells.map(c => stripTags(c));
      if (cells.some(Boolean)) rows.push(cells);
    } else if (thCells.length > 0) {
      rows.push(thCells.map(c => stripTags(c)));
    }
  }

  return { headers, rows, caption };
}

function htmlPageToStructuredMarkdown(pageHtml: string): string {
  const withoutTables = pageHtml.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '\n');
  let out = withoutTables;
  out = out.replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, inner) => {
    const text = stripTags(inner);
    return text ? `\n\n${'#'.repeat(Number(lvl))} ${text}\n\n` : '\n';
  });
  out = out.replace(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/gi, (_m, inner) => {
    const text = stripTags(inner);
    return text ? `\n${text}\n` : '\n';
  });
  out = out.replace(/<img\b[^>]*alt=["']([^"']+)["'][^>]*\/?>/gi, (_m, alt) => {
    const text = decodeEntities(alt);
    return text ? `\n${text}\n` : '\n';
  });
  out = out.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => {
    const text = stripTags(inner);
    return text ? `\n- ${text}` : '\n';
  });
  out = out.replace(/<\/?(?:p|div|section|article|main|header|footer|aside|blockquote|tr|br|hr)\b[^>]*\/?>/gi, '\n');
  out = out.replace(/<[^>]+>/g, ' ');
  return out
    .split(/\r?\n/)
    .map(ln => decodeEntities(ln))
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isLayoutWrapperTable(tableHtml: string): boolean {
  const nestedCount = (tableHtml.match(/<table\b/gi) || []).length;
  if (nestedCount > 1) return true;
  if (/role=["']presentation["']|class=["'][^"']*layout[^"']*["']/i.test(tableHtml)) return true;
  return false;
}

export function extractLayoutAwareHtmlDocument(
  rawHtml = '',
  baseUrl = '',
  maxChars = 16000
): LayoutExtractedDocument {
  const cleanHtml = String(rawHtml || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--(?!\s*page[-_]break\s*-->)[\s\S]*?-->/gi, ' ');

  const titleMatch = cleanHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : baseUrl || 'Document';
  const dateMatch =
    cleanHtml.match(/<meta\b[^>]*(?:published|date)[^>]*content=["']([^"']+)["']/i) ||
    cleanHtml.match(/<time\b[^>]*datetime=["']([^"']+)["']/i);
  const publishedDate = dateMatch ? normalizeDateOnly(dateMatch[1]) : undefined;

  const pageSplits = cleanHtml.split(
    /(?:<div\b[^>]*class=["'][^"']*page-break[^"']*["'][^>]*>[\s\S]*?<\/div>|<hr\b[^>]*class=["'][^"']*page-break[^"']*["'][^>]*\/?>|<!--\s*page[-_]break\s*-->)/i
  );
  const pageCount = Math.max(1, pageSplits.length);

  const headings: string[] = [];
  const links: Array<{ text: string; href: string }> = [];
  const interactiveElements: Array<{ tag: string; label: string; name?: string; href?: string }> = [];
  const tables: ExtractedTable[] = [];
  const nodes: LayoutGraphNode[] = [];
  const edges: LayoutGraphEdge[] = [];
  const colpaliPatches: ColPaliPagePatch[] = [];
  const mdParts: string[] = [];

  for (let pIdx = 0; pIdx < pageSplits.length; pIdx++) {
    const pageNum = pIdx + 1;
    const pageHtml = pageSplits[pIdx];
    const pageNodeId = `page-${pageNum}`;
    nodes.push({ id: pageNodeId, type: 'page', page: pageNum, label: `Page ${pageNum}` });

    for (const hm of pageHtml.matchAll(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
      const text = stripTags(hm[2]);
      if (text) headings.push(text);
    }

    for (const lm of pageHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = decodeEntities(lm[1]);
      const text = stripTags(lm[2]);
      if (href && text) {
        links.push({ text, href });
        interactiveElements.push({ tag: 'a', label: text, href });
      }
    }

    // Detect explicit chart containers AND <figure> elements with chart/graph img alt or figcaption
    let chartIdx = 0;
    const seenChartLabels = new Set<string>();
    const addChartRegion = (rawLabel: string) => {
      const label = decodeEntities(rawLabel).slice(0, 140) || `Chart ${chartIdx + 1}`;
      const key = label.toLowerCase();
      if (seenChartLabels.has(key)) return;
      seenChartLabels.add(key);
      chartIdx++;
      const chartId = `chart-${colpaliPatches.filter(p => p.regionKind === 'chart').length + 1}`;
      const nodeId = `node-${chartId}`;
      nodes.push({ id: nodeId, type: 'chart_region', page: pageNum, label, chartId });
      edges.push({ from: pageNodeId, to: nodeId, relation: 'contains' });
      edges.push({ from: `para-p${pageNum}`, to: nodeId, relation: 'describes_chart' });
      colpaliPatches.push({
        patchId: `patch-${chartId}`,
        page: pageNum,
        gridCell: `p${pageNum}-c${chartIdx}`,
        regionKind: 'chart',
        title: label,
        excerpt: label,
        chartId,
      });
      mdParts.push(`### [DI Chart ${chartId}] ${label}`);
    };

    for (const cm of pageHtml.matchAll(
      /<(?:figure|div|svg|canvas)\b[^>]*(?:data-chart|class=["'][^"']*chart[^"']*["']|aria-label=["'][^"']*chart[^"']*["'])[^>]*>([\s\S]*?)<\/(?:figure|div|svg|canvas)>/gi
    )) {
      const altMatch = cm[1].match(/<img\b[^>]*alt=["']([^"']+)["']/i);
      addChartRegion(stripTags(cm[1]) || (altMatch ? altMatch[1] : ''));
    }

    for (const fm of pageHtml.matchAll(/<figure\b([^>]*)>([\s\S]*?)<\/figure>/gi)) {
      const figAttrs = fm[1] || '';
      if (/(?:data-chart|class=["'][^"']*chart[^"']*["']|aria-label=["'][^"']*chart[^"']*["'])/i.test(figAttrs)) {
        continue;
      }
      const figInner = fm[2] || '';
      const altMatch = figInner.match(/<img\b[^>]*alt=["']([^"']+)["']/i);
      const capMatch = figInner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
      const combined = [capMatch ? stripTags(capMatch[1]) : '', altMatch ? altMatch[1] : ''].filter(Boolean).join(' — ');
      if (/\b(?:chart|graph|bar\s+graph|pie\s+chart|line\s+graph|histogram|di\s+chart|plot|diagram)\b/i.test(combined)) {
        addChartRegion(combined);
      }
    }

    // Extract atomic data tables (skip layout wrappers)
    const tableMatches = pageHtml.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) || [];
    for (const tHtml of tableMatches) {
      if (isLayoutWrapperTable(tHtml)) continue;
      const parsed = parseTableRows(tHtml);
      if (parsed.headers.length === 0 && parsed.rows.length === 0) continue;
      const prevTable = tables[tables.length - 1];
      const sameHeaders =
        prevTable &&
        parsed.headers.length === prevTable.headers.length &&
        parsed.headers.every((h, idx) => h.toLowerCase() === prevTable.headers[idx].toLowerCase());
      const continuesPrev =
        prevTable &&
        pageNum > prevTable.consolidatedFromPages[prevTable.consolidatedFromPages.length - 1] &&
        (sameHeaders || (parsed.headers.length === 0 && parsed.rows.length > 0 && parsed.rows[0].length === prevTable.colCount));

      if (continuesPrev && prevTable) {
        if (!prevTable.consolidatedFromPages.includes(pageNum)) {
          prevTable.consolidatedFromPages.push(pageNum);
        }
        for (const row of parsed.rows) {
          const rowIdx = prevTable.rows.length;
          prevTable.rows.push(row);
          row.forEach((cellText, colIdx) => {
            const colHeader = prevTable.headers[colIdx] || `Col ${colIdx + 1}`;
            const rowLabel = row[0] || `Row ${rowIdx + 1}`;
            prevTable.cellProvenance.push({
              row: rowIdx,
              col: colIdx,
              page: pageNum,
              text: cellText,
              headerPath: [colHeader, rowLabel],
            });
          });
        }
        prevTable.rowCount = prevTable.rows.length;
        prevTable.pageEnd = pageNum;
        edges.push({ from: `page-${pageNum}`, to: `node-${prevTable.tableId}`, relation: 'continues_table' });
      } else {
        const headers = parsed.headers.length > 0 ? parsed.headers : (parsed.rows[0] || []).map((_, i) => `Column ${i + 1}`);
        const rows = parsed.headers.length > 0 ? parsed.rows : parsed.rows.slice(1);
        const tableId = `tbl-${tables.length + 1}`;
        const cellProvenance: TableCellProvenance[] = [];
        rows.forEach((row, rowIdx) => {
          row.forEach((cellText, colIdx) => {
            const colHeader = headers[colIdx] || `Col ${colIdx + 1}`;
            const rowLabel = row[0] || `Row ${rowIdx + 1}`;
            cellProvenance.push({
              row: rowIdx,
              col: colIdx,
              page: pageNum,
              text: cellText,
              headerPath: [colHeader, rowLabel],
            });
          });
        });
        const tbl: ExtractedTable = {
          tableId,
          caption: parsed.caption,
          sectionHeading: headings[headings.length - 1],
          pageStart: pageNum,
          pageEnd: pageNum,
          headers,
          rows,
          rowCount: rows.length,
          colCount: headers.length,
          consolidatedFromPages: [pageNum],
          cellProvenance,
        };
        tables.push(tbl);
        const tNodeId = `node-${tableId}`;
        nodes.push({ id: tNodeId, type: 'table', page: pageNum, label: parsed.caption || tableId, tableId });
        edges.push({ from: pageNodeId, to: tNodeId, relation: 'contains' });
        edges.push({ from: `para-p${pageNum}`, to: tNodeId, relation: 'describes_table' });
        colpaliPatches.push({
          patchId: `patch-${tableId}`,
          page: pageNum,
          gridCell: `p${pageNum}-t${tables.length}`,
          regionKind: 'table',
          title: parsed.caption || `Table ${tableId}`,
          excerpt: [headers.join(' | '), ...rows.slice(0, 3).map(r => r.join(' | '))].join('\n'),
          tableIds: [tableId],
        });
      }
    }

    const bodyText = htmlPageToStructuredMarkdown(pageHtml);
    if (bodyText) {
      nodes.push({ id: `para-p${pageNum}`, type: 'paragraph', page: pageNum, label: bodyText.slice(0, 80) });
      mdParts.push(bodyText);
    }
  }

  for (const tbl of tables) {
    const headerLine = `| ${tbl.headers.join(' | ')} |`;
    const sepLine = `| ${tbl.headers.map(() => '---').join(' | ')} |`;
    const rowLines = tbl.rows.map(r => `| ${r.join(' | ')} |`);
    mdParts.push(
      `**[Table ${tbl.tableId}${tbl.caption ? `: ${tbl.caption}` : ''} | pages: ${tbl.consolidatedFromPages.join(',')}]**\n${headerLine}\n${sepLine}\n${rowLines.join('\n')}`
    );
  }

  const textMarkdown = mdParts.join('\n\n').slice(0, Math.max(256, maxChars));
  const layoutGraph: LayoutGraph = { nodes, edges };
  const layoutGraphSummary: LayoutGraphSummary = {
    pageCount,
    tableCount: tables.length,
    chartCount: colpaliPatches.filter(p => p.regionKind === 'chart').length,
    nodeCount: nodes.length,
    edgeCount: edges.length,
  };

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
    pageCount,
    publishedDate,
  };
}

function unescapePdfLiteral(raw: string): string {
  return String(raw || '')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPdfStreamRows(streamText: string): Array<Array<{ x: number; text: string }>> {
  const byY = new Map<number, Array<{ x: number; text: string }>>();
  // Positioned text ops: a b c d x y Tm (text) Tj
  const tmRe = /[-+\d.]+\s+[-+\d.]+\s+[-+\d.]+\s+[-+\d.]+\s+([-+\d.]+)\s+([-+\d.]+)\s+Tm\s*\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  let matchedPositioned = false;
  while ((m = tmRe.exec(streamText)) !== null) {
    matchedPositioned = true;
    const x = Math.round(Number(m[1]) || 0);
    const y = Math.round((Number(m[2]) || 0) / 4) * 4;
    const text = unescapePdfLiteral(m[3]);
    if (!text) continue;
    if (!byY.has(y)) byY.set(y, []);
    byY.get(y)!.push({ x, text });
  }
  if (!matchedPositioned) {
    // Fallback: unpositioned (text) Tj lines
    let pseudoY = 10000;
    const plainRe = /\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g;
    while ((m = plainRe.exec(streamText)) !== null) {
      const text = unescapePdfLiteral(m[1]);
      if (!text) continue;
      byY.set(pseudoY, [{ x: 0, text }]);
      pseudoY -= 12;
    }
  }
  return Array.from(byY.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([, cells]) => cells.sort((a, b) => a.x - b.x));
}

const MAX_INFLATED_PDF_STREAM_BYTES = 8 * 1024 * 1024;

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length))));
  }
  return chunks.join('');
}

function extractFlateStreamsFromPdfBytes(
  pdfBytes: Uint8Array,
  inflateFn?: (buf: Uint8Array) => Uint8Array | null
): string[] {
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.length === 0) return [];
  const latin = bytesToLatin1(pdfBytes);
  const streams: string[] = [];
  const objRe = /<<[\s\S]*?>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(latin)) !== null) {
    const dict = m[0];
    const startIdx = m.index + m[0].length;
    const endIdx = latin.indexOf('endstream', startIdx);
    if (endIdx < 0) continue;
    let sliceEnd = endIdx;
    while (sliceEnd > startIdx && (pdfBytes[sliceEnd - 1] === 0x0a || pdfBytes[sliceEnd - 1] === 0x0d)) {
      sliceEnd--;
    }
    const rawSlice = pdfBytes.subarray(startIdx, sliceEnd);
    const isFlate = /\/FlateDecode\b/i.test(dict);
    if (isFlate && typeof inflateFn === 'function') {
      try {
        const inflated = inflateFn(rawSlice);
        if (inflated && inflated.length > 0 && inflated.length <= MAX_INFLATED_PDF_STREAM_BYTES) {
          streams.push(bytesToLatin1(inflated));
          continue;
        }
      } catch {
        // Skip corrupt compressed stream
      }
    }
    if (!isFlate) {
      streams.push(latin.slice(startIdx, sliceEnd));
    }
  }
  return streams;
}

function escapeHtmlBasic(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function extractLayoutAwarePdfDocument(
  rawInput: string | Uint8Array = '',
  sourceUrlOrOpts:
    | string
    | { url?: string; maxChars?: number; inflateFn?: (buf: Uint8Array) => Uint8Array | null } = '',
  maxCharsArg = 16000
): LayoutExtractedDocument {
  const isOptsObj = sourceUrlOrOpts && typeof sourceUrlOrOpts === 'object';
  const sourceUrl = isOptsObj ? String(sourceUrlOrOpts.url || '') : String(sourceUrlOrOpts || '');
  const rawMaxChars = isOptsObj ? Number(sourceUrlOrOpts.maxChars) : Number(maxCharsArg);
  const maxChars = Number.isFinite(rawMaxChars) && rawMaxChars > 0 ? Math.max(240, Math.floor(rawMaxChars)) : 16000;
  const inflateFn = isOptsObj ? sourceUrlOrOpts.inflateFn : undefined;

  if (typeof rawInput === 'string') {
    const escaped = escapeHtmlBasic(rawInput);
    const pages = escaped.split(/\f+/);
    const html = pages.map(p => `<p>${p.replace(/\n{2,}/g, '</p><p>')}</p>`).join('<div class="page-break"></div>');
    return extractLayoutAwareHtmlDocument(html, sourceUrl, maxChars);
  }

  const streams = extractFlateStreamsFromPdfBytes(rawInput, inflateFn);
  if (streams.length === 0) {
    return extractLayoutAwareHtmlDocument('<p></p>', sourceUrl, maxChars);
  }

  let docTitle = '';
  const pageHtmlParts: string[] = [];

  for (const streamText of streams) {
    const rows = extractPdfStreamRows(streamText);
    const htmlBits: string[] = [];
    let activeTableRows: string[][] = [];
    const flushTable = () => {
      if (activeTableRows.length === 0) return;
      const head = activeTableRows[0];
      const body = activeTableRows.slice(1);
      const thead = `<thead><tr>${head.map(c => `<th>${escapeHtmlBasic(c)}</th>`).join('')}</tr></thead>`;
      const tbody = body.length
        ? `<tbody>${body.map(r => `<tr>${r.map(c => `<td>${escapeHtmlBasic(c)}</td>`).join('')}</tr>`).join('')}</tbody>`
        : '';
      htmlBits.push(`<table>${thead}${tbody}</table>`);
      activeTableRows = [];
    };

    for (const cells of rows) {
      if (cells.length >= 2) {
        activeTableRows.push(cells.map(c => c.text));
      } else {
        flushTable();
        const line = cells[0]?.text || '';
        if (!line) continue;
        if (!docTitle && line.length >= 4 && line.length <= 120) {
          docTitle = line;
          htmlBits.push(`<h1>${escapeHtmlBasic(line)}</h1>`);
        } else if (/\b(?:chart|bar\s+graph|pie\s+chart|line\s+graph|di\s+chart|di\s+bar)\b/i.test(line)) {
          htmlBits.push(`<figure data-chart="true"><figcaption>${escapeHtmlBasic(line)}</figcaption></figure>`);
        } else {
          htmlBits.push(`<p>${escapeHtmlBasic(line)}</p>`);
        }
      }
    }
    flushTable();
    pageHtmlParts.push(htmlBits.join('\n'));
  }

  const fullHtml = `<!doctype html><html><head><title>${escapeHtmlBasic(docTitle || sourceUrl || 'PDF Document')}</title></head><body>${pageHtmlParts.join('<div class="page-break"></div>')}</body></html>`;
  return extractLayoutAwareHtmlDocument(fullHtml, sourceUrl, maxChars);
}
