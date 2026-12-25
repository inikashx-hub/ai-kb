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

function parseTableRows(tableHtml: string): { headers: string[]; rows: string[][]; caption?: string } {
  const captionMatch = tableHtml.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
  const caption = captionMatch ? stripTags(captionMatch[1]) : undefined;
  const rows: string[][] = [];
  let headers: string[] = [];
  const trMatches = tableHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const thCells = tr.match(/<th\b[^>]*>[\s\S]*?<\/th>/gi) || [];
    const tdCells = tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (thCells.length > 0 && headers.length === 0) {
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
  const publishedDate = dateMatch ? dateMatch[1].trim() : undefined;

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

    // Detect chart regions
    let chartIdx = 0;
    for (const cm of pageHtml.matchAll(
      /<(?:figure|div|svg|canvas)\b[^>]*(?:data-chart|class=["'][^"']*chart[^"']*["']|aria-label=["'][^"']*chart[^"']*["'])[^>]*>([\s\S]*?)<\/(?:figure|div|svg|canvas)>/gi
    )) {
      chartIdx++;
      const chartId = `chart-${colpaliPatches.filter(p => p.regionKind === 'chart').length + 1}`;
      const label = stripTags(cm[1]).slice(0, 120) || `Chart ${chartIdx}`;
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

    const bodyText = stripTags(
      pageHtml.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, ' ')
    );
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

export function extractLayoutAwarePdfDocument(
  rawText = '',
  sourceUrl = '',
  maxChars = 16000
): LayoutExtractedDocument {
  const escaped = String(rawText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const pages = escaped.split(/\f+/);
  const html = pages.map(p => `<p>${p.replace(/\n{2,}/g, '</p><p>')}</p>`).join('<div class="page-break"></div>');
  return extractLayoutAwareHtmlDocument(html, sourceUrl, maxChars);
}
