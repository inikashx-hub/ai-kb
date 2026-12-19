/**
 * Structured Make Studio formats (Slides, Live-Formula Sheets, KPI Dashboards)
 * plus block extraction and inline targeted comment management.
 */
export declare function parseSlideDeck(rawContent?: string, fallbackTitle?: string): {
    title: string;
    slides: any;
};
export declare function serializeSlideDeck(deck?: any): string;
export declare function columnIndexToLetters(idx?: number): string;
export declare function columnLettersToIndex(letters?: string): number;
export declare function parseSheetData(rawContent?: string, fallbackTitle?: string): {
    title: string;
    columns: any[];
    rows: any;
};
export declare function serializeSheetData(sheet?: any): string;
export declare function evaluateSheetFormulas(sheetInput?: any): {
    title: any;
    columns: string[];
    rows: any[][];
    evaluatedRows: any[][];
};
export declare function sheetToCsv(sheetInput?: any): string;
export declare function parseDashboardData(rawContent?: string, fallbackTitle?: string): {
    title: string;
    subtitle: string;
    kpis: any;
    charts: any;
    insights: any;
};
export declare function extractDeliverableBlocks(deliverable?: any): any;
export interface DeliverableComment {
    id: string;
    anchorId: string;
    anchorLabel: string;
    text: string;
    author: string;
    resolved: boolean;
    createdAt: string;
}
export declare function normalizeDeliverableComments(raw?: any[]): DeliverableComment[];
export declare function addDeliverableComment(list?: any[], { anchorId, anchorLabel, text, author, nowIso }?: {
    anchorId?: string;
    anchorLabel?: string;
    text?: string;
    author?: string;
    nowIso?: string;
}): {
    ok: boolean;
    error: string;
    comments: DeliverableComment[];
    entry?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    entry: DeliverableComment;
    comments: DeliverableComment[];
};
export declare function toggleResolveDeliverableComment(list?: any[], commentId?: string): DeliverableComment[];
export declare function deleteDeliverableComment(list?: any[], commentId?: string): DeliverableComment[];
export declare function buildCommentGroundedRefinePrompt({ deliverable, comments, instruction, currentGroup, }?: {
    deliverable?: any;
    comments?: any[];
    instruction?: string;
    currentGroup?: any;
}): {
    ok: boolean;
    error: string;
    format?: undefined;
    title?: undefined;
    isFormatConversion?: undefined;
    lineage?: undefined;
    userText?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    format: string;
    title: string;
    isFormatConversion: boolean;
    lineage: {
        artifactKey: string;
        parentGroupId: string;
        version: any;
        title: string;
        type: string;
    };
    userText: string;
};
//# sourceMappingURL=structured-formats.d.ts.map