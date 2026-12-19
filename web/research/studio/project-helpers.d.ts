export declare function makeThreadUid(prefix?: string): string;
export declare function normalizeMemoryEntries(entries?: any[], maxEntries?: number): any[];
export declare function mergeToolSources(existingSources?: any[], newSources?: any[]): {
    allSources: any[];
    addedSources: any[];
};
export declare function formatProjectSourceSignalTags(src?: any): string[];
export declare function formatProjectSourcePromptHeader(src?: any, opts?: any): string;
export declare function parseTagAttrs(attrStr: string): Record<string, string>;
export declare function parseMemoryNotesFromResponse(rawMarkdown: string): {
    cleanText: string;
    notes: string[];
};
export declare function parseWaitRequestFromResponse(rawMarkdown: string): {
    cleanText: string;
    waitRequest: {
        question: string;
        options: string[];
        detail: string;
    };
    pendingWait: boolean;
};
export declare function extractTrackTags(text: string): string[];
export declare function buildToolInstructionsSection(role?: string, opts?: any): string;
//# sourceMappingURL=project-helpers.d.ts.map