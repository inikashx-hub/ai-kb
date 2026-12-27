/**
 * Step 5: Deterministic Pre-Computed Execution Traces (AnimatedLLM pattern)
 *
 * Pure zero-dependency TypeScript solver suite that runs math/algorithm
 * traces deterministically into compact JSON snapshots:
 *   { step, label, state, diff, annotation, formula, conceptId, sourceChunkId }
 *
 * Bundled inside StudyArtifactSpec.trace for instant, backend-free,
 * client-side scrubbable playback and smooth numeric interpolation.
 */
export type StudyTraceDomain = 'successive_percent' | 'compound_growth' | 'binary_search' | 'gradient_descent' | 'mixture_replacement' | 'circular_seating' | 'floor_constraint' | 'dijkstra_shortest_path';
export declare const STUDY_TRACE_DOMAINS: readonly StudyTraceDomain[];
export type StudyTraceScalar = number | string | boolean | null;
export interface StudyTraceDiffEntry {
    key: string;
    before: StudyTraceScalar;
    after: StudyTraceScalar;
    delta?: number;
}
export interface StudyTraceSnapshot {
    step: number;
    label: string;
    state: Record<string, StudyTraceScalar>;
    diff: StudyTraceDiffEntry[];
    annotation: string;
    formula?: string;
    conceptId?: string;
    sourceChunkId?: string;
    highlightKey?: string;
}
export interface StudyExecutionTrace {
    id: string;
    domain: StudyTraceDomain;
    title: string;
    parameters: Record<string, number>;
    computedAt: string;
    totalSteps: number;
    snapshots: StudyTraceSnapshot[];
}
export interface ComputeStepTraceInput {
    domain?: StudyTraceDomain | string;
    title?: string;
    parameters?: Record<string, number>;
    conceptIds?: string[];
    sourceChunkIds?: string[];
    nowIso?: string;
    /** Optional custom numeric array for binary_search */
    array?: number[];
    /** Optional target value for binary_search or gradient_descent */
    target?: number;
}
export interface InterpolatedTraceFrame {
    position: number;
    fromStep: number;
    toStep: number;
    alpha: number;
    activeSnapshot: StudyTraceSnapshot;
    numericState: Record<string, number>;
    displayState: Record<string, StudyTraceScalar>;
    numericBounds: Record<string, {
        min: number;
        max: number;
    }>;
}
export declare function computeStepTrace(input?: ComputeStepTraceInput): StudyExecutionTrace;
export declare function buildTraceForArtifactSpec(spec: {
    id?: string;
    title?: string;
    subject?: string;
    concepts?: Array<{
        id: string;
        label?: string;
        summary?: string;
        formula?: string;
        provenance?: {
            sourceChunkId?: string;
        };
    }>;
    steps?: Array<{
        id: string;
        order: number;
        title: string;
        detail: string;
        conceptId?: string;
        formula?: string;
        provenance?: {
            sourceChunkId?: string;
        };
    }>;
    parameters?: Array<{
        key: string;
        defaultValue?: number;
        value?: number;
    }>;
    state?: {
        parameters?: Record<string, number>;
    };
}): StudyExecutionTrace;
export declare function interpolateTraceFrame(snapshots: StudyTraceSnapshot[], rawPosition: number): InterpolatedTraceFrame;
export declare function cloneStudyExecutionTrace(trace?: StudyExecutionTrace | null): StudyExecutionTrace | undefined;
export declare function validateStudyExecutionTrace(trace: unknown): {
    ok: boolean;
    errors: string[];
};
//# sourceMappingURL=mcp-study-trace.d.ts.map