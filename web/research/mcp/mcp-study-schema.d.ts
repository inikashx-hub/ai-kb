/**
 * Step 2: Canonical StudyArtifactSpec Schema & RFC 6902 JSON-Patch Engine
 *
 * Separates structured task-driven study data from reusable interactive view
 * templates so both learners and MCP tools evolve an artifact incrementally
 * via validated, atomic JSON Patch operations instead of regenerating HTML.
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */
export interface StudyConcept {
    id: string;
    label: string;
    summary: string;
    formula?: string;
    role?: 'foundation' | 'mechanism' | 'edge_case' | 'transfer';
}
/** Backward-compatible alias for Step 1 callers */
export type StudyArtifactNode = StudyConcept;
export interface StudyEdge {
    id: string;
    sourceId: string;
    targetId: string;
    label: string;
    relation?: 'leads_to' | 'depends_on' | 'contrasts' | 'applies_to';
}
export interface StudyStep {
    id: string;
    order: number;
    title: string;
    detail: string;
    conceptId?: string;
    formula?: string;
}
export interface StudySourceRef {
    id: string;
    sourceChunkId: string;
    title: string;
    excerpt: string;
    location?: string;
}
export interface StudyArtifactParameter {
    key: string;
    label: string;
    min: number;
    max: number;
    step: number;
    value: number;
    unit?: string;
}
export interface StudyArtifactQuestion {
    id: string;
    prompt: string;
    options: Array<{
        id: string;
        label: string;
    }>;
    correctOptionId: string;
    explanation: string;
    hints: string[];
}
export interface StudyArtifactState {
    selectedNodeId: string;
    selectedStepId?: string;
    activeQuestionIndex?: number;
    parameters: Record<string, number>;
    hintTier: number;
    lastAnswerOptionId: string;
    lastAnswerCorrect: boolean | null;
    lastFeedback: string;
    attempts: number;
    correctCount: number;
    streak: number;
    lastEventType: string;
    updatedAt: string;
}
export type StudyJsonPatchOpKind = 'add' | 'replace' | 'remove' | 'test';
export interface StudyJsonPatchOp {
    op: StudyJsonPatchOpKind;
    path: string;
    value?: unknown;
}
export interface StudyPatchHistoryEntry {
    version: number;
    prevVersion: number;
    opsCount: number;
    paths: string[];
    reason: string;
    ts: string;
}
export interface StudyArtifactSpec {
    id: string;
    uri: string;
    title: string;
    subject: string;
    topic: string;
    description: string;
    mimeType: string;
    version: number;
    concepts: StudyConcept[];
    /** Synced mirror of concepts for Step 1 compatibility */
    nodes: StudyConcept[];
    edges: StudyEdge[];
    steps: StudyStep[];
    questions: StudyArtifactQuestion[];
    /** Synced mirror of questions[0] for Step 1 compatibility */
    question: StudyArtifactQuestion;
    parameters: StudyArtifactParameter[];
    sourceRefs: StudySourceRef[];
    state: StudyArtifactState;
    patchHistory: StudyPatchHistoryEntry[];
    createdAt: string;
    _meta: {
        ui: {
            resourceUri: string;
            mimeType: string;
            visibility: Array<'model' | 'app'>;
        };
    };
}
export interface StudySpecValidationResult {
    ok: boolean;
    errors: string[];
}
export interface StudyPatchApplyResult {
    ok: boolean;
    error?: string;
    validationErrors?: string[];
    artifact?: StudyArtifactSpec;
    prevVersion?: number;
    version?: number;
    changedPaths?: string[];
    appliedOps?: StudyJsonPatchOp[];
    historyEntry?: StudyPatchHistoryEntry;
}
export declare const ALLOWED_PATCH_OPS: readonly StudyJsonPatchOpKind[];
export declare const ALLOWED_PATCH_ROOTS: readonly string[];
export declare function cloneStudyArtifactSpec(spec: StudyArtifactSpec): StudyArtifactSpec;
export declare function parseJsonPointer(pointer: string): {
    ok: true;
    segments: string[];
} | {
    ok: false;
    error: string;
};
export declare function validateStudyArtifactSpec(spec: unknown): StudySpecValidationResult;
export declare function applyStudyArtifactJsonPatch(spec: StudyArtifactSpec, rawOps: unknown, opts?: {
    baseVersion?: number;
    reason?: string;
}): StudyPatchApplyResult;
export declare function buildStudyPatchPresets(spec: StudyArtifactSpec): Array<{
    id: string;
    label: string;
    reason: string;
    ops: StudyJsonPatchOp[];
}>;
//# sourceMappingURL=mcp-study-schema.d.ts.map