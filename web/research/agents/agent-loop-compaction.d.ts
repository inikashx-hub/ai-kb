/**
 * Loop compaction primitives, repeat-call guard, artifact offloading, and rolling summary helpers.
 */
import { DEFAULT_MAX_RUN_STEPS } from './run-state.js';
import { DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DTOC_TOOL_NAME, RESTORE_TOOL_OUTPUT_DECLARATION, captureFoldedToolOutputsAsPlaceholders, compressToolOutputsToPlaceholders, compressToolOutputsToPlaceholdersSync, createDtocPointerForPayload, isDtocTool, normalizeDtocState, renderDtocCompactionManifest, resolveDtocRestoration } from './dtoc-placeholders.js';
export declare const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export declare const DEFAULT_REPEAT_THRESHOLD = 3;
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
export { DEFAULT_MAX_RUN_STEPS, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DTOC_TOOL_NAME, RESTORE_TOOL_OUTPUT_DECLARATION, captureFoldedToolOutputsAsPlaceholders, compressToolOutputsToPlaceholders, compressToolOutputsToPlaceholdersSync, createDtocPointerForPayload, isDtocTool, normalizeDtocState, renderDtocCompactionManifest, resolveDtocRestoration, };
/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export declare function stableJsonArgs(value: any, { maxStringLen, maxDepth }?: {
    maxDepth?: number | undefined;
    maxStringLen?: number | undefined;
}, depth?: number): string;
export declare function buildToolCallSignature(toolName?: string, args?: any): string;
export declare function normalizeRepeatHistory(rawHistory?: any[], windowRounds?: number): string[][];
/**
 * Inspect whether any `(toolName, stableJsonArgs)` in `calls` has repeated
 * consecutively across the sliding window of the last `windowRounds` rounds.
 */
export declare function evaluateRepeatToolCalls({ history, calls, windowRounds, threshold, }?: {
    history?: any[];
    calls?: any[];
    windowRounds?: number;
    threshold?: number;
}): {
    repeated: boolean;
    toolName: string;
    signature: string;
    count: number;
    nextHistory: string[][];
    promptMessage: string;
};
export declare function createRepeatCallDetector({ windowRounds, threshold, initialHistory, }?: {
    windowRounds?: number;
    threshold?: number;
    initialHistory?: any[];
}): {
    checkAndRecord(calls?: any[]): {
        repeated: boolean;
        toolName: string;
        signature: string;
        count: number;
        nextHistory: string[][];
        promptMessage: string;
    };
    getHistory(): string[][];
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
/**
 * Classify a context item or conversation turn into a Knowledge Triage tier:
 *  - INVARIANT: repo rules, user constraints, active edit plan, system/policy anchors (pinned verbatim)
 *  - EVIDENCE: failing test stack traces, compiler/LSP diagnostics, diffs (decomposed to structured records)
 *  - EPHEMERAL: raw glob/grep/read dumps, routine listings & chatter (offloaded to DTOC pointers)
 */
export declare function classifyKnowledgeTriageTier(item: any, idx?: number): {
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
export declare function decomposeEvidenceToRecord(item: any, { maxChars, toolNameHint }?: {
    maxChars?: number;
    toolNameHint?: string;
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
//# sourceMappingURL=agent-loop-compaction.d.ts.map