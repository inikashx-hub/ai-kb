/**
 * Step 8: Closed-Loop Visual Verification & Self-Correction (RaV)
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 * Implements the Writer -> Renderer -> Reviewer -> Reviser contract:
 * - AABB bounding-box overlap & overflow/clip diagnostics evaluator
 * - 5-point checklist-guided critic (layout_clarity, symbol_ledger_match,
 *   interactive_state_changed, pedagogical_flow, zero_console_errors)
 * - Optional multimodal VLM critic prompt builder & response parser
 * - Targeted code-patch reviser (max 2 revisions before serving ui://)
 */
export declare const STUDY_RAV_MAX_REVISIONS = 2;
export type StudyRavPhase = 'writer' | 'renderer' | 'reviewer' | 'reviser';
export declare const STUDY_RAV_PHASES: readonly StudyRavPhase[];
export type StudyRavChecklistId = 'layout_clarity' | 'symbol_ledger_match' | 'interactive_state_changed' | 'pedagogical_flow' | 'zero_console_errors';
export declare const STUDY_RAV_CHECKLIST_LABELS: Record<StudyRavChecklistId, string>;
export type StudyRavStageName = 'initial' | 'during' | 'after';
export interface StudyRavRectDiagnostic {
    id: string;
    kind: 'svg_node' | 'svg_label' | 'chart_bar' | 'ledger_item' | 'tab' | 'card' | 'control';
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface StudyRavOverlapPair {
    a: string;
    b: string;
    aLabel: string;
    bLabel: string;
    overlapWidth: number;
    overlapHeight: number;
}
export interface StudyRavClippedElement {
    selector: string;
    text: string;
    scrollWidth: number;
    clientWidth: number;
}
export interface StudyRavDomDiagnostics {
    viewportWidth: number;
    viewportHeight: number;
    scrollWidth: number;
    overflowPx: number;
    clippedElements: StudyRavClippedElement[];
    overlappingPairs: StudyRavOverlapPair[];
    consoleErrors: string[];
    interactiveCount: number;
    renderedLedgerCount: number;
    svgNodeCount: number;
    svgLabelCount: number;
}
export interface StudyRavStageCapture {
    stage: StudyRavStageName;
    label: string;
    activeView: string;
    summaryText: string;
    stateChanged: boolean;
    domDiagnostics: StudyRavDomDiagnostics;
    screenshotDataUrl?: string;
    capturedAt: string;
}
export type StudyRavDefectCode = 'overflow_detected' | 'overlap_detected' | 'clipped_text' | 'svg_crowding' | 'symbol_ledger_drift' | 'dead_interaction' | 'pedagogical_gap' | 'console_error' | 'vlm_flagged_issue';
export interface StudyRavDefect {
    code: StudyRavDefectCode;
    severity: 'high' | 'medium' | 'low';
    stage: StudyRavStageName | 'all';
    message: string;
    repairHint: string;
}
export interface StudyRavChecklistItem {
    id: StudyRavChecklistId;
    label: string;
    passed: boolean;
    score: number;
    details: string;
}
export interface StudyRavVisualOverrides {
    svgHeight: number;
    chartHeight: number;
    nodeGapScale: number;
    paddingScale: number;
    compactLabels: boolean;
    wrapTextCss: boolean;
    enforceLedgerSync: boolean;
}
export declare const DEFAULT_STUDY_RAV_VISUAL_OVERRIDES: StudyRavVisualOverrides;
export interface StudyRavVlmFinding {
    checklistId: StudyRavChecklistId;
    severity: 'high' | 'medium' | 'low';
    issue: string;
    fixSuggestion: string;
}
export interface StudyRavVlmReview {
    used: boolean;
    model: string;
    verdict: 'pass' | 'revise';
    visualScore: number;
    summary: string;
    findings: StudyRavVlmFinding[];
}
export interface StudyRavCriticResult {
    ok: boolean;
    passed: boolean;
    overallScore: number;
    source: 'deterministic' | 'vlm_hybrid';
    summary: string;
    checklist: StudyRavChecklistItem[];
    defects: StudyRavDefect[];
    vlmReview?: StudyRavVlmReview | null;
}
export interface StudyRavRevisionRecord {
    attempt: number;
    patchId: string;
    rationale: string;
    targetDefects: StudyRavDefectCode[];
    appliedOverrides: Partial<StudyRavVisualOverrides>;
    repairedLedgerCount: number;
    ts: string;
}
export interface StudyRavDomSummary {
    maxOverflowPx: number;
    overlapCount: number;
    clippedCount: number;
    consoleErrorCount: number;
    interactiveStagesChanged: number;
}
export interface StudyRavSummary {
    verified: boolean;
    passed: boolean;
    runner: 'headless_chromium' | 'structural_probe';
    vlmUsed: boolean;
    revisionCount: number;
    maxRevisions: number;
    overallScore: number;
    specVersion?: number;
    domSummary: StudyRavDomSummary;
    checklist: StudyRavChecklistItem[];
    revisions: StudyRavRevisionRecord[];
    verifiedAt: string;
}
export interface StudyRavReport extends StudyRavSummary {
    ok: boolean;
    artifactId: string;
    resourceUri: string;
    specVersion: number;
    phases: StudyRavPhase[];
    vlmSummary: string;
    captures: StudyRavStageCapture[];
    critic: StudyRavCriticResult;
    durationMs: number;
}
export declare function sanitizeStudyRavVisualOverrides(raw: unknown, base?: StudyRavVisualOverrides): StudyRavVisualOverrides;
export declare function cloneStudyRavVisualOverrides(overrides?: StudyRavVisualOverrides): StudyRavVisualOverrides;
/**
 * Pure geometric AABB overlap detector for rendered DOM/SVG bounding boxes.
 * Ignores parent/child containment if caller filters same-group boxes or compares
 * sibling labels/nodes by `kind`. Tolerance=1px avoids false-positives from subpixel rounding.
 */
export declare function detectDomBoundingBoxOverlaps(rects: readonly StudyRavRectDiagnostic[], tolerancePx?: number): StudyRavOverlapPair[];
export interface EvaluateStudyRavInput {
    artifactTitle: string;
    conceptCount: number;
    hasTrace: boolean;
    hasQuestion: boolean;
    hasPedagogyPlan: boolean;
    visualOverrides?: StudyRavVisualOverrides;
    symbolConsistency: {
        ok: boolean;
        coveragePct: number;
        issues: Array<{
            code: string;
            severity: string;
            message: string;
        }>;
    };
    captures: StudyRavStageCapture[];
    vlmReview?: StudyRavVlmReview | null;
}
export declare function evaluateStudyRavChecklist(input: EvaluateStudyRavInput): StudyRavCriticResult;
export declare function planStudyRavRevisionPatch(input: {
    attempt: number;
    currentOverrides?: StudyRavVisualOverrides;
    defects: StudyRavDefect[];
    conceptCount?: number;
}): {
    shouldRevise: boolean;
    nextOverrides: StudyRavVisualOverrides;
    appliedDelta: Partial<StudyRavVisualOverrides>;
    repairLedger: boolean;
    rationale: string;
    targetDefects: StudyRavDefectCode[];
};
export declare function buildRavVlmCriticPrompt(artifactSummary: {
    uri: string;
    title: string;
    topic: string;
    conceptCount: number;
    ledgerSymbols: string[];
}, captures: StudyRavStageCapture[]): string;
export declare function parseRavVlmCriticResponse(rawText: string, modelName?: string): StudyRavVlmReview;
export declare function summarizeStudyRavReport(report: StudyRavReport): StudyRavSummary;
//# sourceMappingURL=mcp-study-rav.d.ts.map