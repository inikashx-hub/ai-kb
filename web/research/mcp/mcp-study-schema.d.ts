/**
 * Step 2: Canonical StudyArtifactSpec Schema & RFC 6902 JSON-Patch Engine
 *
 * Separates structured task-driven study data from reusable interactive view
 * templates so both learners and MCP tools evolve an artifact incrementally
 * via validated, atomic JSON Patch operations instead of regenerating HTML.
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */
import { type StudyExecutionTrace } from './mcp-study-trace.js';
import { type StudyMalleableControls } from './mcp-study-malleable.js';
import { type StudyColorToken, type StudyMisconceptionTag, type StudyPedagogyPlan, type StudyScaffoldingState, type StudySymbolLedgerEntry } from './mcp-study-pedagogy.js';
import { type StudyRavSummary, type StudyRavVisualOverrides } from './mcp-study-rav.js';
import { type StudyContrastSpec, type StudyJitCallout } from './mcp-study-memory.js';
export type StudyProvenanceEntityType = 'concept' | 'series' | 'step' | 'question' | 'parameter';
export type StudyViewId = 'explainer' | 'map' | 'timeline' | 'slides' | 'quiz';
export declare const STUDY_VIEW_IDS: readonly StudyViewId[];
export interface StudyExplainerSegment {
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
export interface StudySummarySlide {
    id: string;
    index: number;
    title: string;
    bullets: string[];
    keyFormula?: string;
    conceptId: string;
    sourceChunkId: string;
    narrationScript: string;
}
export interface StudyArtifactProvenance {
    entityType: StudyProvenanceEntityType;
    entityId: string;
    sourceChunkId: string;
    sourceTitle?: string;
    sourceExcerpt?: string;
    sourceLocation?: string;
    formula?: string;
    derivation?: string;
    dataSlice: Record<string, unknown>;
    assumptions: string[];
    vizSpec?: Record<string, unknown>;
}
export interface StudyProvenanceMcpContext {
    resourceUri: string;
    artifactId: string;
    specVersion: number;
    anchored: true;
    entityType: StudyProvenanceEntityType;
    entityId: string;
    sourceChunkId: string;
    sourceTitle?: string;
    sourceExcerpt?: string;
    sourceLocation?: string;
    formula?: string;
    derivation?: string;
    dataSlice: Record<string, unknown>;
    assumptions: string[];
    vizSpec?: Record<string, unknown>;
    groundingPrompt: string;
}
export interface StudyChartSeries {
    id: string;
    label: string;
    role?: 'baseline' | 'intermediate' | 'output' | 'comparison';
    formula: string;
    color: string;
    symbol?: string;
    colorToken?: StudyColorToken;
    units?: string;
    provenance: StudyArtifactProvenance;
}
export interface StudyConcept {
    id: string;
    label: string;
    summary: string;
    formula?: string;
    role?: 'foundation' | 'mechanism' | 'edge_case' | 'transfer';
    symbol?: string;
    colorToken?: StudyColorToken;
    colorHex?: string;
    units?: string;
    provenance?: StudyArtifactProvenance;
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
    symbol?: string;
    colorToken?: StudyColorToken;
    colorHex?: string;
    units?: string;
    provenance?: StudyArtifactProvenance;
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
    provenance?: StudyArtifactProvenance;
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
    conceptId?: string;
    provenance?: StudyArtifactProvenance;
}
export interface StudyArtifactState {
    selectedNodeId: string;
    selectedStepId?: string;
    selectedSeriesId?: string;
    activeView?: StudyViewId;
    activeSlideIndex?: number;
    activeQuestionIndex?: number;
    activeTraceStep?: number;
    parameters: Record<string, number>;
    hintTier: number;
    attemptCount?: number;
    misconceptionTag?: StudyMisconceptionTag;
    scaffolding?: StudyScaffoldingState;
    lastAnswerOptionId: string;
    lastAnswerCorrect: boolean | null;
    lastFeedback: string;
    lastGlows?: string[];
    lastGrows?: string[];
    attempts: number;
    correctCount: number;
    streak: number;
    lastEventType: string;
    activeProvenance?: StudyArtifactProvenance | null;
    ravSummary?: StudyRavSummary | null;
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
    chartSeries: StudyChartSeries[];
    sourceRefs: StudySourceRef[];
    explainerSegments?: StudyExplainerSegment[];
    slides?: StudySummarySlide[];
    trace?: StudyExecutionTrace;
    malleableControls?: StudyMalleableControls;
    symbolLedger?: StudySymbolLedgerEntry[];
    pedagogyPlan?: StudyPedagogyPlan;
    visualOverrides?: StudyRavVisualOverrides;
    ravSummary?: StudyRavSummary | null;
    contrastSpec?: StudyContrastSpec | null;
    jitCallouts?: StudyJitCallout[];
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
export declare function cloneProvenance(prov?: StudyArtifactProvenance | null): StudyArtifactProvenance | undefined;
export declare function sanitizeStudyProvenance(raw: unknown, fallback?: Partial<StudyArtifactProvenance>): StudyArtifactProvenance | undefined;
export declare function cloneStudyArtifactSpec(spec: StudyArtifactSpec): StudyArtifactSpec;
export declare function parseJsonPointer(pointer: string): {
    ok: true;
    segments: string[];
} | {
    ok: false;
    error: string;
};
export declare function validateStudyArtifactSpec(spec: unknown): StudySpecValidationResult;
/** Canonical parameter keys for `computeLiveDataSlice` modes. */
export interface LiveDataSliceParameters {
    markupPct?: number;
    discountPct?: number;
    principal?: number;
    ratePct?: number;
    periods?: number;
    lr?: number;
    x0?: number;
    target?: number;
    iterations?: number;
    length?: number;
    [key: string]: number | undefined;
}
export declare function computeLiveDataSlice(parameters: LiveDataSliceParameters, seriesId?: string): {
    mode: 'successive_pct' | 'compound_growth' | 'binary_search' | 'gradient_descent' | 'linear_scale';
    values: {
        base: number;
        intermediate: number;
        final: number;
        delta: number;
    };
    slice: Record<string, unknown>;
};
export declare function buildDefaultChartSeries(spec: {
    id: string;
    topic: string;
    parameters: Record<string, number>;
    sourceRefs: StudySourceRef[];
}): StudyChartSeries[];
export declare function hydrateStudyArtifactProvenance(spec: StudyArtifactSpec): StudyArtifactSpec;
export declare function resolveSynchronizedSelection(spec: StudyArtifactSpec, input: {
    conceptId?: string;
    stepId?: string;
    slideIndex?: number;
    questionId?: string;
}): {
    selectedNodeId: string;
    selectedStepId: string;
    activeSlideIndex: number;
    activeQuestionIndex: number;
    sourceChunkId: string;
};
export declare function resolveStudyElementProvenance(spec: StudyArtifactSpec, entityType: StudyProvenanceEntityType, entityId: string, liveParams?: Record<string, number>): StudyArtifactProvenance | null;
export declare function formatProvenanceMcpContext(provenance: StudyArtifactProvenance, spec: Pick<StudyArtifactSpec, 'id' | 'uri' | 'version' | 'topic'>): StudyProvenanceMcpContext;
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