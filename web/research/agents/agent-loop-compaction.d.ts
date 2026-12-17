/**
 * Loop compaction primitives, repeat-call guard, artifact offloading, and rolling summary helpers.
 */
import { DEFAULT_MAX_RUN_STEPS } from './run-state.js';
import { DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DTOC_TOOL_NAME, RESTORE_TOOL_OUTPUT_DECLARATION, captureFoldedToolOutputsAsPlaceholders, compressToolOutputsToPlaceholders, compressToolOutputsToPlaceholdersSync, isDtocTool, normalizeDtocState, renderDtocCompactionManifest, resolveDtocRestoration } from './dtoc-placeholders.js';
export declare const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export declare const DEFAULT_REPEAT_THRESHOLD = 3;
export declare const DEFAULT_WORKER_SLICE_ROUNDS = 2;
export declare const DEFAULT_WORKER_ALARM_DELAY_MS = 50;
export declare const DEFAULT_OFFLOAD_THRESHOLD_BYTES = 8192;
export declare const DEFAULT_COMPACTION_TURN_THRESHOLD = 28;
export declare const DEFAULT_COMPACTION_BYTE_THRESHOLD = 96000;
export declare const DEFAULT_COMPACTION_RECENT_TURNS = 10;
export declare const DEFAULT_COMPACTION_MODEL = "gemini-3.5-flash-lite";
export declare const COMPACTION_FALLBACK_MODEL = "gemini-4-hydrogen";
export declare const FREE_COMPACTION_MODELS: string[];
export declare const DEFAULT_COMPACTION_TIMEOUT_MS = 50000;
export declare const DEFAULT_MAX_CONTEXT_INPUT_TOKENS = 48000;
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
export { DEFAULT_MAX_RUN_STEPS, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DTOC_TOOL_NAME, RESTORE_TOOL_OUTPUT_DECLARATION, captureFoldedToolOutputsAsPlaceholders, compressToolOutputsToPlaceholders, compressToolOutputsToPlaceholdersSync, isDtocTool, normalizeDtocState, renderDtocCompactionManifest, resolveDtocRestoration, };
/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export declare function stableJsonArgs(value: any, { maxStringLen, maxDepth }?: {
    maxDepth?: number;
    maxStringLen?: number;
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
    byteThreshold?: number;
    turnThreshold?: number;
}): {
    shouldCompact: boolean;
    turnCount: number;
    totalBytes: number;
    reason: string;
};
export declare function buildRollingSummaryPrompt({ previousSummary, middleTurns, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): string;
export declare function buildDeterministicFallbackSummary({ previousSummary, middleTurns, maxTrustedWorkspaceChars, maxUntrustedChars, }?: {
    previousSummary?: string;
    middleTurns?: any[];
    maxTrustedWorkspaceChars?: number;
    maxUntrustedChars?: number;
}): string;
/**
 * Replace middle turns with a single rolling `<session-summary>` anchor while keeping the
 * opening user prompt and the most recent `keepRecentTurns` turns verbatim.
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