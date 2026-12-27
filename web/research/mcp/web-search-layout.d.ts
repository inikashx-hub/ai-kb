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
    links: Array<{
        text: string;
        href: string;
    }>;
    interactiveElements: Array<{
        tag: string;
        label: string;
        name?: string;
        href?: string;
    }>;
    tables: ExtractedTable[];
    layoutGraph: LayoutGraph;
    layoutGraphSummary: LayoutGraphSummary;
    colpaliPatches: ColPaliPagePatch[];
    pageCount: number;
    publishedDate?: string;
}
export declare function extractLayoutAwareHtmlDocument(rawHtml?: string, baseUrl?: string, maxChars?: number): LayoutExtractedDocument;
export declare function extractLayoutAwarePdfDocument(rawInput?: string | Uint8Array, sourceUrlOrOpts?: string | {
    url?: string;
    maxChars?: number;
    inflateFn?: (buf: Uint8Array) => Uint8Array | null;
}, maxCharsArg?: number): LayoutExtractedDocument;
//# sourceMappingURL=web-search-layout.d.ts.map