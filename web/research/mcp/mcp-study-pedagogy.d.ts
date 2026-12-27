/**
 * Step 7: Symbol Ledger & Pedagogy-First Authoring Pipeline
 *
 * Implements:
 * - Symbol Ledger (symbol -> meaning -> color token -> units) planned before
 *   generating or rendering SVG/Canvas/HTML representations so labels, units,
 *   and color tokens remain invariant across concept map, chart, and steps.
 * - Symbolic Cognitive Scaffolding State (attemptCount, hintTier, misconceptionTag)
 *   escalating progressively:
 *     1. socratic_question
 *     2. structural_hint
 *     3. faded_worked_example
 *     4. full_reveal
 *   while preventing premature answer-dumping.
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 */
export type StudyColorToken = 'slate' | 'blue' | 'amber' | 'green' | 'teal' | 'rose';
export declare const STUDY_COLOR_TOKENS: readonly StudyColorToken[];
export declare const SYMBOL_COLOR_PALETTE: Record<StudyColorToken, {
    hex: string;
    label: string;
}>;
export type StudySymbolRole = 'baseline' | 'rate' | 'intermediate' | 'output' | 'cross_term' | 'parameter' | 'variable';
export declare const STUDY_SYMBOL_ROLES: readonly StudySymbolRole[];
export interface StudySymbolLedgerEntry {
    id: string;
    symbol: string;
    meaning: string;
    colorToken: StudyColorToken;
    colorHex: string;
    units: string;
    role: StudySymbolRole;
    conceptId?: string;
    seriesId?: string;
}
export interface StudyPedagogyPlan {
    plannedBeforeRender: boolean;
    learningObjective: string;
    prereqOrder: string[];
    antiAnswerLeakGuard: boolean;
    ledgerVersion: number;
    notationRule: string;
}
export interface StudySymbolConsistencyIssue {
    code: 'empty_ledger' | 'duplicate_symbol' | 'invalid_color_token' | 'color_hex_mismatch' | 'missing_units' | 'series_color_drift' | 'unregistered_concept_symbol';
    severity: 'error' | 'warning';
    entityRef: string;
    message: string;
}
export interface StudySymbolConsistencyReport {
    ok: boolean;
    coveragePct: number;
    repairedCount: number;
    issues: StudySymbolConsistencyIssue[];
}
export type StudyScaffoldingStage = 'initial' | 'socratic_question' | 'structural_hint' | 'faded_worked_example' | 'full_reveal';
export declare const STUDY_SCAFFOLDING_LADDER: readonly StudyScaffoldingStage[];
export declare const STUDY_SCAFFOLDING_STAGE_LABELS: Record<StudyScaffoldingStage, string>;
export type StudyMisconceptionTag = 'none' | 'additive_cancellation_fallacy' | 'base_shift_omission' | 'sign_or_direction_inversion' | 'constant_output_assumption' | 'domain_boundary_confusion' | 'premature_guess_without_hint' | 'unverified_derivation';
export declare const STUDY_MISCONCEPTION_LABELS: Record<StudyMisconceptionTag, string>;
export interface StudyScaffoldingState {
    attemptCount: number;
    hintTier: number;
    stage: StudyScaffoldingStage;
    misconceptionTag: StudyMisconceptionTag;
    misconceptionLabel: string;
    activePrompt: string;
    answerWithheld: boolean;
    lastEscalationReason: string;
    updatedAt: string;
}
export interface StudyPedagogyConceptInput {
    id: string;
    label: string;
    summary: string;
    formula?: string;
    role?: string;
    symbol?: string;
    colorToken?: StudyColorToken;
    colorHex?: string;
    units?: string;
}
export interface StudyPedagogyParamInput {
    key: string;
    label: string;
    unit?: string;
    value: number;
}
export interface StudyPedagogyQuestionContext {
    id?: string;
    prompt: string;
    options: Array<{
        id: string;
        label: string;
    }>;
    correctOptionId: string;
    explanation: string;
    hints: string[];
}
export declare function resolveColorHex(token: StudyColorToken | string | undefined): {
    colorToken: StudyColorToken;
    colorHex: string;
};
export declare function sanitizeSymbolLedgerEntry(raw: unknown, idx?: number): StudySymbolLedgerEntry | null;
export declare function buildSymbolLedgerForTopic(input: {
    topic: string;
    parameters?: StudyPedagogyParamInput[];
    concepts?: StudyPedagogyConceptInput[];
}): StudySymbolLedgerEntry[];
export declare function buildPedagogyPlan(input: {
    topic: string;
    learningObjective?: string;
    concepts?: StudyPedagogyConceptInput[];
    symbolLedger: StudySymbolLedgerEntry[];
    ledgerVersion?: number;
}): StudyPedagogyPlan;
export declare function validateSymbolLedger(rawLedger: unknown): {
    ok: boolean;
    errors: string[];
};
export declare function checkSymbolLedgerConsistency(input: {
    symbolLedger?: StudySymbolLedgerEntry[];
    concepts?: StudyPedagogyConceptInput[];
    steps?: Array<{
        id: string;
        title?: string;
        conceptId?: string;
        symbol?: string;
        colorHex?: string;
    }>;
    chartSeries?: Array<{
        id: string;
        label: string;
        color?: string;
        symbol?: string;
        colorHex?: string;
    }>;
}): StudySymbolConsistencyReport;
export declare function detectMisconceptionTag(input: {
    selectedOptionId?: string;
    correctOptionId?: string;
    options?: Array<{
        id: string;
        label: string;
    }>;
    prompt?: string;
    attemptCount?: number;
    hintTier?: number;
}): StudyMisconceptionTag;
export declare function hintTierToStage(hintTier: number): StudyScaffoldingStage;
export declare function stageToHintTier(stage: StudyScaffoldingStage): number;
export declare function scrubAnswerLeak(text: string, question?: StudyPedagogyQuestionContext): string;
export declare function buildScaffoldingPromptForStage(input: {
    stage: StudyScaffoldingStage;
    misconceptionTag: StudyMisconceptionTag;
    question: StudyPedagogyQuestionContext;
    symbolLedger: StudySymbolLedgerEntry[];
    topic: string;
}): {
    activePrompt: string;
    answerWithheld: boolean;
};
export declare function createInitialScaffoldingState(input: {
    topic: string;
    question: StudyPedagogyQuestionContext;
    symbolLedger: StudySymbolLedgerEntry[];
    attemptCount?: number;
    hintTier?: number;
}): StudyScaffoldingState;
export declare function escalateCognitiveScaffolding(prev: StudyScaffoldingState | undefined, action: 'request_hint' | 'wrong_attempt' | 'correct_attempt' | 'set_stage', context: {
    topic: string;
    question: StudyPedagogyQuestionContext;
    symbolLedger: StudySymbolLedgerEntry[];
    selectedOptionId?: string;
    targetStage?: StudyScaffoldingStage;
}): StudyScaffoldingState;
//# sourceMappingURL=mcp-study-pedagogy.d.ts.map