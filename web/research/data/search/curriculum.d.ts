export type CurriculumStage = "prelims" | "mains" | "descriptive" | "interview";
export declare const CURRICULUM_STAGES: readonly CurriculumStage[];
export declare const STAGE_BIT_BY_NAME: Record<CurriculumStage, number>;
export declare const EXAM_BIT_BY_NAME: Record<string, number>;
export interface SyllabusNodeDef {
    id: string;
    bitIndex: number;
    mask: number;
    subject: string;
    stages: CurriculumStage[];
    label: string;
}
export declare const SYLLABUS_NODES: SyllabusNodeDef[];
export declare const SYLLABUS_NODE_BY_ID: Record<string, SyllabusNodeDef>;
export declare const SYLLABUS_BIT_BY_ID: Record<string, number>;
export declare function normalizeCurriculumExam(raw: unknown): string;
export declare function normalizeCurriculumStage(raw: unknown): CurriculumStage | "";
export declare function normalizeCurriculumSyllabusNode(raw: unknown): string;
export declare function computeExamMask(exams: Iterable<string>): number;
export declare function computeStageMask(stages: Iterable<string>): number;
export declare function computeSyllabusMask(nodes: Iterable<string>): number;
export declare function decodeExamMask(mask: number): string[];
export declare function decodeStageMask(mask: number): CurriculumStage[];
export declare function decodeSyllabusMask(mask: number): string[];
export declare function inferSyllabusNodesFromText({ topicKey, subject, title, snippet, category, authorityKind, stage, allowSubjectFallback, }?: {
    topicKey?: string;
    subject?: string;
    title?: string;
    snippet?: string;
    category?: string;
    authorityKind?: string;
    stage?: string;
    allowSubjectFallback?: boolean;
}): string[];
export interface ItemCurriculumProfile {
    exams: string[];
    examMask: number;
    stages: CurriculumStage[];
    stageMask: number;
    syllabusNodes: string[];
    syllabusMask: number;
    hasExplicitExam: boolean;
    hasExplicitStage: boolean;
    hasExplicitSyllabus: boolean;
    hasAnyCurriculumTag: boolean;
}
export type CurriculumRecord = Record<string, unknown>;
export declare function resolveItemCurriculumProfile(rawTarget: unknown): ItemCurriculumProfile;
export interface NormalizedCurriculumPredicates {
    examTargets: string[] | null;
    examSet: Set<string> | null;
    examMask: number;
    stageTargets: CurriculumStage[] | null;
    stageSet: Set<CurriculumStage> | null;
    stageMask: number;
    syllabusNodes: string[] | null;
    syllabusSet: Set<string> | null;
    syllabusMask: number;
    curriculumStrict: boolean;
    hasCurriculumPredicates: boolean;
    activeCurriculumFilters: string[];
}
export declare function normalizeCurriculumPredicates(params?: unknown): NormalizedCurriculumPredicates;
export declare function matchesCurriculumPredicates(target: unknown, predicates: Partial<NormalizedCurriculumPredicates> | null | undefined, opts?: {
    isShardMeta?: boolean;
    strict?: boolean;
}): boolean;
//# sourceMappingURL=curriculum.d.ts.map