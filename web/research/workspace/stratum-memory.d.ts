/**
 * Pure runtime-agnostic tiered persistent cross-session repository memory
 * (Stratum + CodeMEM).
 *
 * Tiers:
 *   - L0 Static/Structural: symbol graph summary + git co-change frequency edges.
 *   - L1 Verified Notes: root-cause findings, build/test commands, architectural
 *     gotchas, and flaky-test tags pinned to commit hashes with staleness detection.
 *   - L2 Session Ledger: compact structured summaries of past autonomous runs
 *     (attempted hypotheses, rejected patches, passing regression tests).
 *
 * Provenance safety:
 *   All L1 promotions are gated via `rac-lineage.ts` so tainted or untrusted
 *   web/MCP text and indirect prompt-injection payloads can never enter L1 rules.
 *
 * Zero Node/DOM globals.
 */
import { type RacLineageState, type RacTrustZone } from '../security/rac-lineage.js';
export declare const STRATUM_VERSION = 1;
export declare const STRATUM_NOTE_KINDS: readonly ["root_cause", "build_command", "test_command", "arch_gotcha", "flaky_test"];
export type StratumNoteKind = (typeof STRATUM_NOTE_KINDS)[number];
export interface StratumCoChangeEdge {
    from: string;
    to: string;
    count: number;
    weight: number;
    lastCommitHash: string;
    lastChangedAt: string;
}
export interface StratumHubFile {
    path: string;
    symbolCount: number;
    importedByCount: number;
    importsCount: number;
    exportedSymbols: string[];
    score: number;
}
export interface StratumSymbolSummary {
    files: number;
    symbols: number;
    edges: number;
    topHubFiles: StratumHubFile[];
}
export interface StratumL0Static {
    headCommit: string;
    lastIndexedCommit: string;
    indexedCommits: number;
    symbolSummary: StratumSymbolSummary;
    coChangeEdges: StratumCoChangeEdge[];
    updatedAt: string;
}
export interface StratumProvenance {
    trustZone: RacTrustZone;
    verifiedBy: string;
    source: string;
    racDigest: string;
    tainted: boolean;
    gatedAt: string;
}
export interface StratumL1Note {
    id: string;
    kind: StratumNoteKind;
    title: string;
    content: string;
    files: string[];
    symbols: string[];
    command: string;
    pinnedCommit: string;
    stale: boolean;
    staleReason: string;
    staleDetectedAt: string;
    hitCount: number;
    createdAt: string;
    updatedAt: string;
    provenance: StratumProvenance;
}
export interface StratumL2LedgerEntry {
    id: string;
    sessionId: string;
    branch: string;
    title: string;
    outcome: 'shipped' | 'failed' | 'partial' | 'aborted';
    commitHash: string;
    changedFiles: string[];
    attemptedHypotheses: string[];
    rejectedPatches: string[];
    passingRegressionTests: string[];
    summary: string;
    tainted: boolean;
    createdAt: string;
}
export interface StratumRejectedPromotion {
    id: string;
    title: string;
    kind: string;
    reason: string;
    rule: string;
    trustZone: string;
    signals: string[];
    rejectedAt: string;
}
export interface StratumStoreState {
    version: number;
    repoKey: string;
    workspaceId: string;
    l0: StratumL0Static;
    l1Notes: StratumL1Note[];
    l2Ledger: StratumL2LedgerEntry[];
    rejectedPromotions: StratumRejectedPromotion[];
    updatedAt: string;
}
export interface StratumProvenanceGateInput {
    title?: string;
    content?: string;
    command?: string;
    source?: string;
    verifiedBy?: string;
    tainted?: boolean;
    taintedReasons?: string[];
    racState?: RacLineageState | Record<string, any> | null;
    sessionId?: string;
    workspaceId?: string;
    nowIso?: string;
}
export interface StratumProvenanceGateResult {
    allowed: boolean;
    rule: string;
    reason: string;
    trustZone: RacTrustZone;
    racDigest: string;
    signals: string[];
}
export interface StratumSelectionResult {
    query: string;
    l0HubFiles: StratumHubFile[];
    l0CoChangeEdges: StratumCoChangeEdge[];
    l1Notes: StratumL1Note[];
    staleL1Count: number;
    l2Entries: StratumL2LedgerEntry[];
    promptContext: string;
}
export declare function normalizeStratumNoteKind(raw: unknown): StratumNoteKind;
export declare function createEmptyStratumStore({ repoKey, workspaceId, nowIso, }?: {
    repoKey?: string;
    workspaceId?: string;
    nowIso?: string;
}): StratumStoreState;
export declare function normalizeStratumStore(raw: any, fallback?: {
    repoKey?: string;
    workspaceId?: string;
}): StratumStoreState;
/**
 * Incrementally parse git log output formatted as:
 *   __STRATUM_COMMIT__<hash>|<isoDate>
 *   <file1>
 *   <file2>
 * and merge co-change frequency edges into existingEdges.
 */
export declare function computeGitCoChangeEdges(logOutput?: string, existingEdges?: StratumCoChangeEdge[], { maxFilesPerCommit, maxEdges, stopAtCommit, }?: {
    maxFilesPerCommit?: number;
    maxEdges?: number;
    stopAtCommit?: string;
}): {
    edges: StratumCoChangeEdge[];
    commitsParsed: number;
    newestCommitHash: string;
};
/**
 * Distills a buildCodeGraph() output into a compact serializable L0 summary.
 */
export declare function summarizeSymbolGraphForStratum(graph: any, { maxHubFiles }?: {
    maxHubFiles?: number;
}): StratumSymbolSummary;
/**
 * Mark L1 notes stale when any file they reference has changed relative to their
 * pinned commit hash.
 */
export declare function markStaleL1Notes(notes?: StratumL1Note[], changedFilesSinceCommit?: Record<string, string[]> | Set<string> | string[], currentHeadCommit?: string, nowIso?: string): {
    notes: StratumL1Note[];
    newlyStaleIds: string[];
    staleCount: number;
};
/**
 * RAC-lineage provenance gate protecting Stratum L1 verified rules against
 * tainted/untrusted web/MCP outputs and indirect prompt injection.
 */
export declare function evaluateStratumL1ProvenanceGate(input?: StratumProvenanceGateInput): StratumProvenanceGateResult;
export declare function upsertStratumL1Note(store: StratumStoreState, noteInput: {
    id?: string;
    kind?: string;
    title?: string;
    content?: string;
    files?: string[];
    symbols?: string[];
    command?: string;
    pinnedCommit?: string;
    verifiedBy?: string;
    source?: string;
}, gate: StratumProvenanceGateResult, nowIso?: string): {
    ok: boolean;
    action: 'added' | 'updated' | 'rejected';
    note?: StratumL1Note;
    rejection?: StratumRejectedPromotion;
};
export declare function appendStratumL2LedgerEntry(store: StratumStoreState, entryInput?: Partial<StratumL2LedgerEntry>, nowIso?: string): StratumL2LedgerEntry;
/**
 * Derive verified L1 note candidates + L2 session ledger record from a /ship run.
 */
export declare function buildShipStratumPayload({ sessionId, branch, title, commitHash, changedFiles, editPlan, recentFailures, diagnostics, security, testRun, checklist, findings, hypotheses, rejectedPatches, buildCommands, flakyTests, gotchas, rootCause, }?: {
    sessionId?: string;
    branch?: string;
    title?: string;
    commitHash?: string;
    changedFiles?: string[];
    editPlan?: any;
    recentFailures?: any[];
    diagnostics?: any;
    security?: any;
    testRun?: any;
    checklist?: any;
    findings?: Array<{
        kind?: string;
        title?: string;
        content?: string;
        files?: string[];
        symbols?: string[];
        command?: string;
    }>;
    hypotheses?: string[];
    rejectedPatches?: string[];
    buildCommands?: string[];
    flakyTests?: string[];
    gotchas?: string[];
    rootCause?: string;
}): {
    l1Candidates: {
        kind: StratumNoteKind;
        title: string;
        content: string;
        files: string[];
        symbols: string[];
        command: string;
    }[];
    l2Entry: {
        sessionId: string;
        branch: string;
        title: string;
        outcome: "failed" | "shipped";
        commitHash: string;
        changedFiles: string[];
        attemptedHypotheses: string[];
        rejectedPatches: string[];
        passingRegressionTests: string[];
        summary: string;
    };
};
/**
 * Retrieve budgeted L0/L1/L2 memory relevant to a task query & active files,
 * formatted cleanly for injection at `code_session_start` and chat turns.
 */
export declare function selectRelevantStratumContext(store: StratumStoreState | null | undefined, { query, activeFiles, maxL0Hubs, maxL0Edges, maxL1Notes, maxL2Entries, maxChars, includeStale, }?: {
    query?: string;
    activeFiles?: string[];
    maxL0Hubs?: number;
    maxL0Edges?: number;
    maxL1Notes?: number;
    maxL2Entries?: number;
    maxChars?: number;
    includeStale?: boolean;
}): StratumSelectionResult;
/**
 * Increment hitCount on L1 notes that were auto-injected into a session or turn.
 */
export declare function recordStratumL1Hits(store: StratumStoreState | null | undefined, noteIds?: string[], nowIso?: string): number;
/**
 * Re-verify stale L1 notes whose referenced files were covered by a passing
 * /ship check, strictly gated by RAC provenance verification.
 */
export declare function reverifyStaleStratumL1Notes(store: StratumStoreState | null | undefined, touchedFiles: string[], headCommit: string, gate: StratumProvenanceGateResult, nowIso?: string): {
    reverifiedIds: string[];
    skippedUntrusted: boolean;
};
//# sourceMappingURL=stratum-memory.d.ts.map