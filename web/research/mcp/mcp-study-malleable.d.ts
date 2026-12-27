/**
 * Step 6: "Malleable Prompting" Control Widgets (Words to Widgets pattern)
 *
 * Pure zero-dependency TypeScript module mapping direct GUI controls inside
 * every ui://study/<id> artifact to structured generation parameters:
 *   - depth: 'intuition' | 'balanced' | 'rigorous'
 *   - abstraction: 'analogy' | 'balanced' | 'formal'
 *   - scaffoldLevel: 'worked_example' | 'hint_only' | 'cold_recall'
 *   - analogyDomain: 'everyday' | 'finance' | 'cooking' | 'sports' | 'music' | 'software'
 *
 * Produces idempotent, provenance-preserving in-place spec updates so users
 * adjust study artifacts without re-prompting or regenerating HTML.
 */
export type StudyDepthLevel = 'intuition' | 'balanced' | 'rigorous';
export type StudyAbstractionLevel = 'analogy' | 'balanced' | 'formal';
export type StudyScaffoldLevel = 'worked_example' | 'hint_only' | 'cold_recall';
export type StudyAnalogyDomain = 'everyday' | 'finance' | 'cooking' | 'sports' | 'music' | 'software';
export declare const STUDY_DEPTH_LEVELS: readonly StudyDepthLevel[];
export declare const STUDY_ABSTRACTION_LEVELS: readonly StudyAbstractionLevel[];
export declare const STUDY_SCAFFOLD_LEVELS: readonly StudyScaffoldLevel[];
export declare const STUDY_ANALOGY_DOMAINS: readonly StudyAnalogyDomain[];
export interface StudyMalleableControls {
    depth: StudyDepthLevel;
    abstraction: StudyAbstractionLevel;
    scaffoldLevel: StudyScaffoldLevel;
    analogyDomain: StudyAnalogyDomain;
}
export declare const DEFAULT_STUDY_MALLEABLE_CONTROLS: StudyMalleableControls;
export declare const STUDY_DEPTH_LABELS: Record<StudyDepthLevel, string>;
export declare const STUDY_ABSTRACTION_LABELS: Record<StudyAbstractionLevel, string>;
export declare const STUDY_SCAFFOLD_LABELS: Record<StudyScaffoldLevel, string>;
export declare const STUDY_ANALOGY_DOMAIN_LABELS: Record<StudyAnalogyDomain, string>;
export interface StudyMalleableDiffEntry {
    key: keyof StudyMalleableControls;
    before: string;
    after: string;
}
export interface StudyMalleableConceptLike {
    id: string;
    label: string;
    summary: string;
    formula?: string;
}
export interface StudyMalleableSegmentLike {
    id: string;
    conceptId: string;
    heading: string;
    body: string;
    analogy: string;
    sourceChunkId: string;
    microCheckPrompt?: string;
    microCheckOptions?: Array<{
        id: string;
        label: string;
    }>;
    microCheckAnswerId?: string;
}
export interface StudyMalleableStepLike {
    id: string;
    order: number;
    title: string;
    detail: string;
    conceptId?: string;
    formula?: string;
}
export interface StudyMalleableSlideLike {
    id: string;
    index: number;
    title: string;
    bullets: string[];
    keyFormula?: string;
    conceptId: string;
    sourceChunkId: string;
    narrationScript: string;
}
export interface StudyMalleablePatchOp {
    op: 'replace' | 'add';
    path: string;
    value: unknown;
}
export declare function cloneMalleableControls(controls?: Partial<StudyMalleableControls> | null): StudyMalleableControls;
export declare function sanitizeMalleableControls(raw: unknown, fallback?: Partial<StudyMalleableControls>): StudyMalleableControls;
export declare function validateMalleableControls(raw: unknown): {
    ok: boolean;
    errors: string[];
};
export declare function isMalleableControlsEqual(a: StudyMalleableControls, b: StudyMalleableControls): boolean;
export declare function diffMalleableControls(prev: StudyMalleableControls, next: StudyMalleableControls): StudyMalleableDiffEntry[];
export declare function formatMalleableSummary(controls: StudyMalleableControls): string;
export declare function buildMalleableAnalogy(domain: StudyAnalogyDomain, topic: string, conceptLabel: string, index: number): string;
export declare function adaptExplainerBody(rawBody: string, controls: StudyMalleableControls, formula?: string): string;
export declare function adaptStepDetail(rawDetail: string, controls: StudyMalleableControls, formula?: string): string;
export declare function adaptSlideNarration(rawNarration: string, controls: StudyMalleableControls, conceptLabel: string): string;
export declare function buildMalleablePatchOps(input: {
    topic: string;
    concepts: StudyMalleableConceptLike[];
    explainerSegments?: StudyMalleableSegmentLike[];
    steps?: StudyMalleableStepLike[];
    slides?: StudyMalleableSlideLike[];
    controls: StudyMalleableControls;
}): StudyMalleablePatchOp[];
//# sourceMappingURL=mcp-study-malleable.d.ts.map