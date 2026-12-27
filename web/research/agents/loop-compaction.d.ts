import { DEFAULT_MAX_RUN_STEPS } from "./run-state.js";
export declare const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export declare const DEFAULT_REPEAT_THRESHOLD = 3;
export declare const DEFAULT_CYCLE_WINDOW_ROUNDS = 6;
export declare const DEFAULT_ERROR_STAGNATION_THRESHOLD = 3;
export declare const DEFAULT_LOW_GAIN_PATIENCE_ROUNDS = 2;
export declare const DEFAULT_WORKER_SLICE_ROUNDS = 2;
export { DEFAULT_WORKER_ALARM_DELAY_MS } from './run-state.js';
export declare const DEFAULT_OFFLOAD_THRESHOLD_BYTES = 8192;
export declare const DEFAULT_COMPACTION_TURN_THRESHOLD = 28;
export declare const DEFAULT_COMPACTION_BYTE_THRESHOLD = 96000;
export declare const DEFAULT_COMPACTION_RECENT_TURNS = 10;
export declare const DEFAULT_COMPACTION_MODEL = "gemini-3.5-flash-lite";
export declare const COMPACTION_FALLBACK_MODEL = "gemini-4-hydrogen";
export declare const FREE_COMPACTION_MODELS: string[];
export declare const DEFAULT_COMPACTION_TIMEOUT_MS = 50000;
export declare const DEFAULT_MAX_CONTEXT_INPUT_TOKENS = 48000;
export declare const KNOWLEDGE_TRIAGE_TIERS: Readonly<{
    readonly INVARIANT: 'INVARIANT';
    readonly EVIDENCE: 'EVIDENCE';
    readonly EPHEMERAL: 'EPHEMERAL';
}>;
export type KnowledgeTriageTier = (typeof KNOWLEDGE_TRIAGE_TIERS)[keyof typeof KNOWLEDGE_TRIAGE_TIERS];
export interface StructuredFailureRecord {
    kind: 'test_failure' | 'diagnostic' | 'diff' | 'runtime_error' | 'tool_failure';
    toolName: string;
    errorType: string;
    message: string;
    exitCode: number | null;
    files: string[];
    locations: string[];
    diagnosticCodes: string[];
    failingTests: string[];
    stackFrames: string[];
    diffStats?: {
        filesChanged: number;
        additions: number;
        deletions: number;
        hunks: number;
    } | null;
    summaryText: string;
    originalBytes: number;
}
export declare const READ_RUN_ARTIFACT_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            artifactId: {
                type: string;
                description: string;
            };
            offsetChars: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const DECLASSIFY_RUN_ARTIFACT_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            artifactId: {
                type: string;
                description: string;
            };
            summary: {
                type: string;
                description: string;
            };
            targetConfidentiality: {
                type: string;
                description: string;
            };
            reason: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export { DEFAULT_MAX_RUN_STEPS };
/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export declare function stableJsonArgs(value: any, { maxStringLen, maxDepth, maxItems }?: {
    maxDepth?: number | undefined;
    maxItems?: number | undefined;
    maxStringLen?: number | undefined;
}, depth?: number): string;
export declare function buildToolCallSignature(toolName?: string, args?: any): string;
export declare function normalizeRepeatHistory(rawHistory?: any[], windowRounds?: number): string[][];
/**
 * Structural suffix cycle detector (CDCS, arXiv:2511.10650).
 * Catches alternating period-2 (A,B,A,B) and period-3 (A,B,C,A,B,C) call-sequence cycles
 * that single-call repetition counters miss.
 */
export declare function detectCallCycle(cycleHistory?: string[][], currentSigs?: string[]): {
    cycled: boolean;
    period: number;
    roundKey: string;
    toolName: string;
};
/**
 * Lightweight normalized error signature (CDSA-style outcome fingerprinting, arXiv:2511.10650).
 * Returns '' for non-error responses. Strips volatile tokens (timestamps, line/col numbers, hex IDs)
 * so semantically identical repeated failures collapse to the same signature.
 */
export declare function buildOutcomeErrorSignature(toolName?: string, result?: unknown): string;
export declare function evaluateRepeatToolCalls({ history, calls, windowRounds, threshold, enableCycleDetection, }?: {
    history?: unknown[];
    calls?: Array<{
        name?: unknown;
        toolName?: unknown;
        args?: unknown;
    } | null | undefined>;
    windowRounds?: number;
    threshold?: number;
    enableCycleDetection?: boolean;
}): {
    repeated: boolean;
    reason: 'exact_repeat';
    cyclePeriod: number;
    toolName: string;
    signature: string;
    count: number;
    nextHistory: string[][];
    promptMessage: string;
} | {
    repeated: boolean;
    reason: 'cycle_detected';
    cyclePeriod: number;
    toolName: string;
    signature: string;
    count: number;
    nextHistory: string[][];
    promptMessage: string;
} | {
    repeated: boolean;
    reason: '';
    cyclePeriod: number;
    toolName: string;
    signature: string;
    count: number;
    nextHistory: string[][];
    promptMessage: string;
};
export interface RepeatDetectorState {
    history?: string[][];
    cycleHistory?: string[][];
    outcomeErrorHistory?: Array<{
        toolName: string;
        errorSig: string;
    }>;
}
export interface LowGainTrackerState {
    streak?: number;
    seen?: string[];
    seenCount?: number;
    patienceRounds?: number;
}
export interface LoopGuardState {
    repeatState?: RepeatDetectorState | null;
    lowGainState?: LowGainTrackerState | null;
    loopRecoveryAttempted?: boolean;
}
export declare function normalizeLoopGuardState(rawState?: any, { windowRounds, errorStagnationThreshold, patienceRounds, }?: {
    windowRounds?: number;
    errorStagnationThreshold?: number;
    patienceRounds?: number;
}): LoopGuardState | null;
export declare function createRepeatCallDetector({ windowRounds, threshold, errorStagnationThreshold, enableCycleDetection, enableErrorStagnation, initialHistory, initialState, }?: {
    windowRounds?: number;
    threshold?: number;
    errorStagnationThreshold?: number;
    enableCycleDetection?: boolean;
    enableErrorStagnation?: boolean;
    initialHistory?: any[];
    initialState?: RepeatDetectorState | null;
}): {
    checkAndRecord(calls?: Array<{
        name?: unknown;
        toolName?: unknown;
        args?: unknown;
    } | null | undefined>): {
        repeated: boolean;
        reason: 'exact_repeat';
        cyclePeriod: number;
        toolName: string;
        signature: string;
        count: number;
        promptMessage: string;
        nextHistory: string[][];
    } | {
        repeated: boolean;
        reason: 'cycle_detected';
        cyclePeriod: number;
        toolName: string;
        signature: string;
        count: number;
        promptMessage: string;
        nextHistory: string[][];
    } | {
        repeated: boolean;
        reason: '';
        cyclePeriod: number;
        toolName: string;
        signature: string;
        count: number;
        promptMessage: string;
        nextHistory: string[][];
    } | {
        repeated: boolean;
        reason: 'error_stagnation';
        cyclePeriod: number;
        toolName: string;
        signature: string;
        count: number;
        nextHistory: string[][];
        promptMessage: string;
    };
    recordOutcome(calls?: any[], responseParts?: any[]): void;
    getHistory(): string[][];
    exportState(): RepeatDetectorState;
    resetAfterRecovery(): void;
};
/**
 * Deterministic, judge-free evidence fingerprint for a single tool response
 * (arXiv:2609.33315 slot-closure low-gain signal & arXiv:2606.27009 geometric stopping).
 * Normalizes volatile timestamps/whitespace so re-reading identical content collapses
 * to the same fingerprint without embeddings or extra LLM calls.
 */
export declare function computeToolOutcomeEvidenceFingerprint(toolName?: string, result?: unknown): string;
/**
 * Tracks whether consecutive read/exploration rounds produced zero new observable evidence.
 * Resets immediately on any unseen tool output fingerprint or workspace state mutation.
 */
export declare function createLowGainStopTracker({ patienceRounds, initialState, }?: {
    patienceRounds?: number;
    initialState?: LowGainTrackerState | null;
}): {
    recordRound({ calls, responseParts, stateMutated, }?: {
        calls?: any[];
        responseParts?: any[];
        stateMutated?: boolean;
    }): {
        shouldStop: boolean;
        streak: number;
        newEvidenceCount: number;
        reason: string;
    };
    getState(): {
        streak: number;
        seenCount: number;
        patienceRounds: number;
    };
    exportState(): LowGainTrackerState;
};
/**
 * Non-mutating helper that attaches a concise synthesis handoff note to the trailing turn
 * while preserving Gemini role alternation and keeping the system/prefix KV cache untouched.
 */
export declare function withSynthesisStopNote(contents?: any[], note?: string): any[];
export interface SharedRunStepBudget {
    readonly limit: number;
    readonly used: number;
    remaining: () => number;
    canConsume: (steps?: number) => boolean;
    consume: (steps?: number) => {
        allowed: boolean;
        used: number;
        remaining: number;
        limit: number;
    };
    snapshot: () => {
        limit: number;
        used: number;
        remaining: number;
    };
}
/**
 * Monotonic run-level step/cost ceiling shared across parent loops, static retry paths,
 * nested subagents, and parallel candidates (arXiv:2607.01641).
 */
export declare function createSharedRunStepBudget(maxSteps?: number): SharedRunStepBudget;
/**
 * Externally grounded verification-outcome check (arXiv:2611.14960 & arXiv:2607.25152).
 * Inspects actual tool results (never model self-evaluation text) to detect passing/failing checks.
 */
export declare function detectVerificationPass(toolName?: string, args?: unknown, result?: unknown): {
    isVerification: boolean;
    passed: boolean;
    label: string;
};
/**
 * Tracks the last clean passing verification state (HashRope root + label) and emits a single
 * one-shot synthesis nudge so agents avoid post-pass termination lag / over-editing (arXiv:2611.14960).
 */
export declare function createTerminationLagGuard(): {
    recordRound({ round, calls, responseParts, stateMutated, ropeRootHash, }?: {
        round?: number;
        calls?: any[];
        responseParts?: any[];
        stateMutated?: boolean;
        ropeRootHash?: string;
    }): {
        shouldNudge: boolean;
        nudgeMessage: string;
        passedThisRound: boolean;
        stateMutated: boolean;
    };
    getState(): {
        hasPassedVerification: boolean;
        dirtySincePass: boolean;
        lastPassRound: number;
        lastPassLabel: string;
        lastPassRopeRoot: string;
        postPassRounds: number;
        nudgeSentForPass: boolean;
    };
};
/**
 * Out-of-band progress tracker (arXiv:2607.25152).
 * Evaluates round progress strictly from externally grounded runtime deltas
 * (workspace manifestHash changes, diagnostic errorCount deltas, verification transitions,
 * and unseen tool-output fingerprints) rather than model self-assessment text.
 */
export declare function createGroundedProgressTracker(): {
    recordRound({ manifestChanged, writeToolReportedOk, newEvidenceCount, calls, responseParts, }?: {
        manifestChanged?: boolean | null;
        writeToolReportedOk?: boolean;
        newEvidenceCount?: number;
        calls?: any[];
        responseParts?: any[];
    }): {
        realMutation: boolean;
        isNoOpWrite: boolean;
        progressed: boolean;
        regressed: boolean;
        errorImproved: boolean;
        errorRegressed: boolean;
        verifyImproved: boolean;
        verifyRegressed: boolean;
        stagnationStreak: number;
    };
    getState(): {
        progressRounds: number;
        stagnationRounds: number;
        regressionCount: number;
        stagnationStreak: number;
        noOpWritesDetected: number;
        lastErrorCount: number | null;
        lastVerifyPassed: boolean | null;
    };
};
export declare function compactLoopContents(loopContents?: any, maxTurns?: number): any;
export declare function estimateTextTokens(text?: string): number;
export declare function estimateTurnTokens(turn?: any): number;
export declare function unwrapMessagesContainer(loopContents?: any): {
    isWrapped: boolean;
    container: any;
    messages: any[];
    seq: any;
};
export declare function wrapMessagesContainer(messages: any[], { isWrapped, container }: {
    isWrapped: boolean;
    container: any;
}): any;
export declare function estimateLoopContentsBytes(loopContents?: any): number;
/**
 * Offload tool outputs / large turn parts exceeding `thresholdBytes` into externalizable
 * artifact records and replace inline payloads with DTOC schema-aware placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`).
 */
export declare function offloadLargeToolOutputs(loopContents?: any, { thresholdBytes, runId, workspaceId, nextIdFn, contentAddressed, dtocState, round, }?: any): {
    contents: any;
    artifacts: any[];
    placeholderIds: string[];
    dtocState: import("./dtoc-placeholders.js").DtocState;
    offloadedCount: number;
    deduplicatedCount: number;
    savedBytes: number;
};
export declare function shouldCompactLoopHistory(loopContents?: any, { turnThreshold, byteThreshold, }?: {
    byteThreshold?: number | undefined;
    turnThreshold?: number | undefined;
}): {
    shouldCompact: boolean;
    turnCount: number;
    totalBytes: number;
    reason: string;
};
declare function extractTriageInspection(item: any, idx?: number): {
    role: string;
    text: string;
    toolNames: string[];
    primaryTool: string;
    callIds: string[];
    hasFnCall: boolean;
    hasFnResp: boolean;
    failedResponse: boolean;
    parsedExitCode: number | null;
    firstResponseObj: any;
    firstArgsDigest: string;
    comaCls: {
        partition: "untrusted_external";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    } | {
        partition: "trusted_policy";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    } | {
        partition: "trusted_workspace";
        isTrustedPolicy: boolean;
        isUntrustedExternal: boolean;
        nonCompressible: boolean;
        spoofAttemptDetected: boolean;
        reason: string;
    };
    isUntrusted: boolean;
};
type TriageInspection = ReturnType<typeof extractTriageInspection>;
/**
 * Classify a context item or conversation turn into a Knowledge Triage tier:
 *  - INVARIANT: repo rules, user constraints, active edit plan, system/policy anchors (pinned verbatim)
 *  - EVIDENCE: failing test stack traces, compiler/LSP diagnostics, diffs (decomposed to structured records)
 *  - EPHEMERAL: raw glob/grep/read dumps, routine listings & chatter (offloaded to DTOC pointers)
 */
export declare function classifyKnowledgeTriageTier(item: any, idx?: number, precomputedInspection?: TriageInspection | null): {
    tier: KnowledgeTriageTier;
    reason: string;
    isUntrusted: boolean;
    toolName: string;
    isPinnedPolicy: boolean;
};
/**
 * Render a StructuredFailureRecord into a concise deterministic block.
 */
export declare function formatStructuredFailureRecord(record: StructuredFailureRecord, maxChars?: number): string;
/**
 * Deterministically decompose a noisy EVIDENCE payload (test failure stack trace,
 * TypeScript/LSP diagnostic, diff, or failed command output) into a compact StructuredFailureRecord.
 */
export declare function decomposeEvidenceToRecord(item: any, { maxChars, toolNameHint, inspection, }?: {
    maxChars?: number;
    toolNameHint?: string;
    inspection?: TriageInspection | null;
}): StructuredFailureRecord;
export declare function renderEvidenceRecordsSection(records?: StructuredFailureRecord[], maxChars?: number): string;
/**
 * Run Knowledge Triage across turns/entries:
 *  - Unify INVARIANT across paired functionCall <-> functionResponse turns (e.g. code_plan)
 *  - Decompose EVIDENCE turns into StructuredFailureRecord objects
 *  - Offload EPHEMERAL payloads >= `ephemeralOffloadMinBytes` into DTOC pointers via createDtocPointerForPayload
 */
export declare function applyKnowledgeTriageToTurns(turns?: any[], { dtocState, workspaceId, runId, round, turnOffset, ephemeralOffloadMinBytes, maxEvidenceChars, nextIdFn, offloadEphemeral, }?: {
    dtocState?: any;
    ephemeralOffloadMinBytes?: number | undefined;
    maxEvidenceChars?: number | undefined;
    nextIdFn?: any;
    offloadEphemeral?: boolean | undefined;
    round?: number | undefined;
    runId?: string | undefined;
    turnOffset?: number | undefined;
    workspaceId?: string | undefined;
}): {
    classifications: {
        tier: KnowledgeTriageTier;
        reason: string;
        isUntrusted: boolean;
        toolName: string;
        isPinnedPolicy: boolean;
        idx: number;
    }[];
    invariantIndices: number[];
    evidenceIndices: number[];
    ephemeralIndices: number[];
    evidenceRecords: StructuredFailureRecord[];
    offloadedEphemeral: any[];
    dtocState: import("./dtoc-placeholders.js").DtocState;
    dtocArtifacts: any[];
    stats: {
        totalCount: number;
        invariantCount: number;
        evidenceCount: number;
        ephemeralCount: number;
        offloadedEphemeralCount: number;
        decomposedEvidenceCount: number;
    };
};
export declare function buildRollingSummaryPrompt({ previousSummary, middleTurns, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): string;
export declare function buildDeterministicFallbackSummary({ previousSummary, middleTurns, evidenceRecords, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    evidenceRecords?: StructuredFailureRecord[] | null;
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): string;
/**
 * Replace middle turns with a single rolling `<session-summary>` anchor while keeping the
 * opening user prompt, INVARIANT policy/plan turns, and the most recent `keepRecentTurns` turns verbatim.
 */
export declare function applyRollingCompaction({ contents, contentsSeq, previousSummary, summaryText, keepRecentTurns, ropeStore, ropeRootHash, }?: any): {
    contents: any;
    contentsSeq: any;
    transientStats: any;
    compacted: boolean;
    compactionSummary: any;
    foldedTurnCount: number;
    ropeStore: any;
    ropeRootHash: any;
    hashropeStats: {
        prefixHash: string;
        subtreeHash: string;
        parentPrefixHash: string;
        totalTurns: number;
        byteLength: number;
        tokenEst: number;
        height: number;
        uniqueNodes: number;
        uniqueLeaves: number;
        totalLogicalNodes: number;
        sharedNodes: number;
        sharedPrefixTurns: number;
        dedupedBytes: number;
        mode: string;
    };
    comaStats?: undefined;
    triageStats?: undefined;
} | {
    contents: any;
    contentsSeq: any;
    transientStats: any;
    compacted: boolean;
    compactionSummary: string;
    foldedTurnCount: any;
    comaStats: {
        isolated: boolean;
        preservedTrustedPolicyCount: number;
        trustedWorkspaceFoldedCount: number;
        untrustedExternalFoldedCount: number;
        spoofAttemptsNeutralized: number;
    };
    triageStats: {
        invariantCount: number;
        pinnedInvariantCount: number;
        evidenceCount: number;
        decomposedEvidenceCount: number;
        ephemeralCount: number;
        evidenceRecords: StructuredFailureRecord[];
    };
    ropeStore: any;
    ropeRootHash: string;
    hashropeStats: {
        prefixHash: string;
        subtreeHash: string;
        parentPrefixHash: string;
        totalTurns: number;
        byteLength: number;
        tokenEst: number;
        height: number;
        uniqueNodes: number;
        uniqueLeaves: number;
        totalLogicalNodes: number;
        sharedNodes: number;
        sharedPrefixTurns: number;
        dedupedBytes: number;
        mode: string;
    };
};
//# sourceMappingURL=loop-compaction.d.ts.map