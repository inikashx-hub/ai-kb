export type CurriculumExam = 'sbi-po' | 'ibps-po' | 'rbi-grade-b' | 'nabard' | 'sebi' | 'ssc-cgl' | 'upsc' | string;
export type CurriculumStage = 'prelims' | 'mains' | 'interview' | 'descriptive' | 'phase1' | 'phase2';
export interface CurriculumPredicates {
    examTargets: string[];
    stageTargets: CurriculumStage[];
    syllabusNodes: string[];
    examMask: number;
    stageMask: number;
    syllabusMask: number;
    curriculumStrict: boolean;
    hasCurriculumPredicates: boolean;
    activeCurriculumFilters: string[];
}
export interface ItemCurriculumProfile {
    exams: string[];
    stages: CurriculumStage[];
    syllabusNodes: string[];
    examMask: number;
    stageMask: number;
    syllabusMask: number;
}
export declare function normalizeCurriculumExam(raw: unknown): string;
export declare function normalizeCurriculumStage(raw: unknown): CurriculumStage | '';
export declare function normalizeCurriculumSyllabusNode(raw: unknown): string;
export declare function computeExamMask(exams: ReadonlyArray<string>): number;
export declare function computeStageMask(stages: ReadonlyArray<CurriculumStage | string>): number;
export declare function computeSyllabusMask(nodes: ReadonlyArray<string>): number;
export declare function inferSyllabusNodesFromText(input: unknown): string[];
export declare function normalizeCurriculumPredicates(rawInput?: unknown): CurriculumPredicates;
export declare function resolveItemCurriculumProfile(item: unknown): ItemCurriculumProfile;
export declare function matchesCurriculumPredicates(target: unknown, predicates: Partial<CurriculumPredicates> | null | undefined, opts?: {
    isShardMeta?: boolean;
}): boolean;
//# sourceMappingURL=curriculum.d.ts.map