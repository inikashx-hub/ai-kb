/**
 * Make Studio deliverable normalization, catalog aggregation, category
 * classification, search filtering, and format starter definitions.
 */
export interface MakeDeliverableCategory {
    id: string;
    label: string;
}
export interface MakeFormatStarter {
    id: string;
    label: string;
    format: string;
    defaultTitle: string;
    hint: string;
    promptTemplate: string;
}
export interface NormalizedDeliverableItem {
    id: string;
    artifactKey: string;
    parentGroupId: string;
    title: string;
    type: string;
    version: number;
    content: string;
    summary: string;
    quizData: any;
    sourceLabel: string;
    threadId: string;
    routineId: string;
    createdAt: string;
    origin: string;
    isCustom: boolean;
    isRoutineOutput: boolean;
    status: string;
    category: string;
}
export interface DeliverableVersionGroup {
    key: string;
    versions: NormalizedDeliverableItem[];
    latest: NormalizedDeliverableItem;
}
export declare const MAKE_DELIVERABLE_CATEGORIES: MakeDeliverableCategory[];
export declare const MAKE_FORMAT_STARTERS: MakeFormatStarter[];
export declare function normalizeDeliverableType(rawType?: string): string;
export declare function classifyDeliverableCategory(item?: any): string;
export declare function normalizeDeliverableItem(raw?: any, { origin, isCustom, isRoutineOutput }?: {
    origin?: string;
    isCustom?: boolean;
    isRoutineOutput?: boolean;
}): NormalizedDeliverableItem;
export declare function buildMakeDeliverablesCatalog({ customArtifacts, seedArtifacts, outboxItems, }?: {
    customArtifacts?: any[];
    seedArtifacts?: any[];
    outboxItems?: any[];
}): {
    items: NormalizedDeliverableItem[];
    groups: DeliverableVersionGroup[];
    byId: Map<string, NormalizedDeliverableItem>;
};
export declare function summarizeMakeDeliverableCounts(groupsOrItems?: any[]): {
    all: number;
    html: number;
    docs: number;
    quiz: number;
    code: number;
    routine: number;
};
export declare function filterMakeDeliverables(groupsOrItems?: any[], { category, query }?: {
    category?: string;
    query?: string;
}): any[];
//# sourceMappingURL=catalog.d.ts.map