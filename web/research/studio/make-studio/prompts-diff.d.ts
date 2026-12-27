/**
 * Make Studio prompt builders, deliverable versioning, line diffing, CSV/HTML print export,
 * and streaming deliverable extraction.
 */
export interface MakeRefinePreset {
    id: string;
    label: string;
    targetFormat: string;
    instruction: string;
}
export declare const MAKE_REFINE_PRESETS: MakeRefinePreset[];
export declare function normalizeMakeAttachment(filename?: string, rawText?: string, maxChars?: number): {
    name: string;
    sizeChars: number;
    truncated: boolean;
    text: string;
};
export declare function buildMakeCreationPrompt({ prompt, format, title, topicScope, attachments, }?: {
    prompt?: string;
    format?: string;
    title?: string;
    topicScope?: string;
    attachments?: any[];
}): {
    ok: boolean;
    error: string;
    format?: undefined;
    title?: undefined;
    attachmentCount?: undefined;
    userText?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    format: string;
    title: string;
    attachmentCount: number;
    userText: string;
};
export declare function prepareNextDeliverableVersion({ currentItem, currentGroup, nextContent, nextTitle, nextType, sourceLabel, createdAt, newId, }?: {
    currentItem?: any;
    currentGroup?: any;
    nextContent?: string;
    nextTitle?: string;
    nextType?: string;
    sourceLabel?: string;
    createdAt?: string;
    newId?: string;
}): {
    ok: boolean;
    error: string;
    entry?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    entry: {
        id: string;
        title: string;
        type: string;
        content: string;
        version: any;
        artifactKey?: string | undefined;
        parentGroupId?: string | undefined;
        sourceLabel: string;
        createdAt: string;
        origin: string;
    };
};
export declare function buildMakeRefinementPrompt({ deliverable, instruction, targetFormat, currentGroup, }?: {
    deliverable?: any;
    instruction?: string;
    targetFormat?: string;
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
export interface DiffLineEntry {
    kind: 'ctx' | 'add' | 'del';
    oldLine: number | null;
    newLine: number | null;
    text: string;
}
export declare function computeDeliverableLineDiff(oldText?: string, newText?: string): {
    addedCount: number;
    removedCount: number;
    unchangedCount: number;
    isTruncatedFallback: boolean;
    lines: DiffLineEntry[];
};
export declare function splitMarkdownTableRow(line?: string): string[] | null;
export declare function csvEscapeCell(val?: any): string;
export declare const MD_TABLE_SEP_RE: RegExp;
export declare function extractMarkdownTableToCsv(markdown?: string): string;
export declare function buildPrintableDeliverableHtml(deliverable?: any, renderedHtml?: string): string;
export declare function extractStreamingDeliverablePreview(rawStreamText?: string, fallbackTitle?: string, fallbackFormat?: string): {
    isArtifactOpen: boolean;
    isClosed: boolean;
    title: string;
    type: string;
    content: string;
    preambleText: string;
    charCount: number;
    lineCount: number;
};
//# sourceMappingURL=prompts-diff.d.ts.map