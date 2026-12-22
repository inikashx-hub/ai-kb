export type LayoutGraphNodeType = "heading" | "paragraph" | "column_group" | "table" | "table_row" | "chart_region" | "page_break";
export interface LayoutCellProvenance {
    row: number;
    col: number;
    rowSpan?: number;
    colSpan?: number;
    headerPath: string[];
    text: string;
}
export interface ExtractedTable {
    tableId: string;
    headers: string[];
    rows: string[][];
    caption?: string;
    sectionHeading?: string;
    pageStart: number;
    pageEnd: number;
    consolidatedFromPages?: number[];
    rowCount: number;
    colCount: number;
    markdown: string;
    cellProvenance: LayoutCellProvenance[];
}
export interface LayoutGraphNode {
    nodeId: string;
    type: LayoutGraphNodeType;
    pageNumber: number;
    columnIndex?: number;
    readingOrder: number;
    level?: number;
    text: string;
    tableId?: string;
    chartId?: string;
    parentId?: string;
}
export interface LayoutGraphEdge {
    from: string;
    to: string;
    relation: "contains" | "next_in_order" | "describes_table" | "continues_table" | "describes_chart";
}
export interface SymbolicLayoutGraph {
    docTitle: string;
    pageCount: number;
    multiColumnPages: number[];
    nodes: LayoutGraphNode[];
    edges: LayoutGraphEdge[];
}
export interface LayoutGraphSummary {
    pageCount: number;
    nodeCount: number;
    edgeCount: number;
    multiColumnPages: number[];
    tableCount: number;
    consolidatedTableCount: number;
    chartCount: number;
}
export interface ColPaliPagePatch {
    patchId: string;
    pageNumber: number;
    gridCell: string;
    regionKind: "chart" | "table" | "mixed";
    title: string;
    axisLabels: string[];
    seriesSummary: string;
    patchText: string;
    tableIds?: string[];
}
export interface LayoutDocumentExtraction {
    title: string;
    textMarkdown: string;
    headings: Array<{
        level: number;
        text: string;
    }>;
    links: Array<{
        url: string;
        text: string;
    }>;
    interactiveElements: Array<{
        tag: string;
        type: string;
        selector: string;
        label: string;
    }>;
    tables: ExtractedTable[];
    layoutGraph: SymbolicLayoutGraph;
    layoutGraphSummary: LayoutGraphSummary;
    colpaliPatches: ColPaliPagePatch[];
    pageCount: number;
    sourceFormat: "html" | "pdf" | "markdown";
}
interface RawParsedTableCandidate {
    caption: string;
    sectionHeading: string;
    hasExplicitHeader: boolean;
    headers: string[];
    rows: string[][];
    colCount: number;
    pageNumber: number;
    separatedOnlyByPageNoise: boolean;
    continuationHint: boolean;
    cellProvenance: LayoutCellProvenance[];
}
/**
 * LingDT-VL-OCR (arXiv:2603.11044): Cross-page / split table cell consolidation.
 * Merges consecutive table fragments separated by page breaks / footers when column schema matches.
 */
export declare function consolidateCrossPageTables(candidates: RawParsedTableCandidate[]): {
    tables: ExtractedTable[];
    mergedCandidateToTableIdx: number[];
};
/**
 * LAD-RAG + LingDT-VL-OCR + ColPali layout-aware HTML extractor.
 * Preserves atomic tables with headers/rowspan/colspan, multi-column layout separation,
 * cross-page table consolidation, and DI chart descriptors.
 */
export declare function extractLayoutAwareHtmlDocument(rawHtml?: string, baseUrl?: string, maxChars?: number): LayoutDocumentExtraction;
/**
 * Pure-TS LAD-RAG + LingDT-VL-OCR + ColPali PDF circular / DI set extractor.
 * Accepts raw PDF bytes + optional inflateSync callback (for /FlateDecode streams).
 */
export declare function extractLayoutAwarePdfDocument(pdfBytesInput: Uint8Array | ArrayBuffer, { url, title, maxChars, inflateFn, }?: {
    url?: string;
    title?: string;
    maxChars?: number;
    inflateFn?: (compressed: Uint8Array) => Uint8Array | null;
}): LayoutDocumentExtraction;
export {};
//# sourceMappingURL=web-search-layout.d.ts.map