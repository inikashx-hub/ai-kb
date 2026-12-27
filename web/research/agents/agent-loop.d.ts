/**
 * Shared Agent Tool-Loop State Machine for Express and Cloudflare Worker Durable Objects.
 */
import { createRopeStore } from '../data/hashrope.js';
import { createPersistentThunkPool } from '../data/persistent-thunk.js';
import { COMPACTION_FALLBACK_MODEL, DECLASSIFY_RUN_ARTIFACT_DECLARATION, DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TIMEOUT_MS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_MAX_CONTEXT_INPUT_TOKENS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, DEFAULT_REPEAT_THRESHOLD, DEFAULT_REPEAT_WINDOW_ROUNDS, DEFAULT_WORKER_ALARM_DELAY_MS, DEFAULT_WORKER_SLICE_ROUNDS, DTOC_TOOL_NAME, FREE_COMPACTION_MODELS, KNOWLEDGE_TRIAGE_TIERS, READ_RUN_ARTIFACT_DECLARATION, RESTORE_TOOL_OUTPUT_DECLARATION, type KnowledgeTriageTier, type StructuredFailureRecord, applyKnowledgeTriageToTurns, applyRollingCompaction, buildDeterministicFallbackSummary, buildRollingSummaryPrompt, buildToolCallSignature, captureFoldedToolOutputsAsPlaceholders, classifyKnowledgeTriageTier, compactLoopContents, compressToolOutputsToPlaceholders, createDtocPointerForPayload, createRepeatCallDetector, decomposeEvidenceToRecord, estimateLoopContentsBytes, estimateTextTokens, estimateTurnTokens, evaluateRepeatToolCalls, formatStructuredFailureRecord, isDtocTool, normalizeDtocState, normalizeRepeatHistory, offloadLargeToolOutputs, renderDtocCompactionManifest, renderEvidenceRecordsSection, resolveDtocRestoration, shouldCompactLoopHistory, stableJsonArgs, DEFAULT_CYCLE_WINDOW_ROUNDS, DEFAULT_ERROR_STAGNATION_THRESHOLD, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, buildOutcomeErrorSignature, computeToolOutcomeEvidenceFingerprint, type LoopGuardState, type SharedRunStepBudget, createGroundedProgressTracker, createLowGainStopTracker, createSharedRunStepBudget, createTerminationLagGuard, detectCallCycle, detectVerificationPass, normalizeLoopGuardState, withSynthesisStopNote } from './agent-loop-compaction.js';
export { COMPACTION_FALLBACK_MODEL, DECLASSIFY_RUN_ARTIFACT_DECLARATION, DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TIMEOUT_MS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_MAX_CONTEXT_INPUT_TOKENS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, DEFAULT_REPEAT_THRESHOLD, DEFAULT_REPEAT_WINDOW_ROUNDS, DEFAULT_WORKER_ALARM_DELAY_MS, DEFAULT_WORKER_SLICE_ROUNDS, DTOC_TOOL_NAME, FREE_COMPACTION_MODELS, KNOWLEDGE_TRIAGE_TIERS, READ_RUN_ARTIFACT_DECLARATION, RESTORE_TOOL_OUTPUT_DECLARATION, type KnowledgeTriageTier, type StructuredFailureRecord, applyKnowledgeTriageToTurns, applyRollingCompaction, buildDeterministicFallbackSummary, buildRollingSummaryPrompt, buildToolCallSignature, captureFoldedToolOutputsAsPlaceholders, classifyKnowledgeTriageTier, compactLoopContents, compressToolOutputsToPlaceholders, createDtocPointerForPayload, createRepeatCallDetector, decomposeEvidenceToRecord, estimateLoopContentsBytes, estimateTextTokens, estimateTurnTokens, evaluateRepeatToolCalls, formatStructuredFailureRecord, isDtocTool, normalizeDtocState, normalizeRepeatHistory, offloadLargeToolOutputs, renderDtocCompactionManifest, renderEvidenceRecordsSection, resolveDtocRestoration, DEFAULT_CYCLE_WINDOW_ROUNDS, DEFAULT_ERROR_STAGNATION_THRESHOLD, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, buildOutcomeErrorSignature, computeToolOutcomeEvidenceFingerprint, type LoopGuardState, type SharedRunStepBudget, createGroundedProgressTracker, createLowGainStopTracker, createSharedRunStepBudget, createTerminationLagGuard, detectCallCycle, detectVerificationPass, normalizeLoopGuardState, withSynthesisStopNote, shouldCompactLoopHistory, stableJsonArgs, };
type UnknownRecord = Record<string, unknown>;
export interface LoopTurnPart {
    text?: string;
    inlineData?: {
        mimeType: string;
        data: string;
    };
    functionCall?: unknown;
    functionResponse?: unknown;
    thoughtSignature?: unknown;
    thought?: unknown;
    [key: string]: unknown;
}
export interface LoopTurn {
    role: string;
    parts: LoopTurnPart[];
    [key: string]: unknown;
}
interface AssembleTokenBudgetedOptions {
    maxTokens?: number;
    maxPartChars?: number;
    summaryText?: string;
    ropeStore?: ReturnType<typeof createRopeStore> | null;
    ropeRootHash?: string;
    recapGraph?: unknown;
    runSteps?: unknown[];
    taskQuery?: string;
    useRecapGraph?: boolean;
    contextIndex?: unknown;
    useContextPilot?: boolean;
}
/**
 * Dynamically assemble conversation history by token budget instead of a fixed `.slice(-16)` clip.
 */
export declare function assembleTokenBudgetedMessages(rawMessages?: unknown[], { maxTokens, maxPartChars, summaryText, ropeStore, ropeRootHash, recapGraph, runSteps, taskQuery, useRecapGraph, contextIndex, useContextPilot, }?: AssembleTokenBudgetedOptions): {
    contents: never[];
    droppedMessages: never[];
    ropeStore: import("../data/hashrope.js").RopeStore;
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
    recapGraph: import("./recap-context-graph.js").RecapContextGraph;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    stats: {
        inputMessages: number;
        keptMessages: number;
        droppedMessages: number;
        totalTokensEst: number;
        usedTokensEst: number;
        maxTokens: number;
        utilizationPct: number;
        hasSummaryAnchor: boolean;
        prefixHash: string;
        sharedPrefixTurns: number;
        recapPreservedErrorChains: number;
        contextPilotDeduplicatedBlocks: number;
        contextPilotSavedBytes: number;
        contextPilotPrefixHash: string;
        comaStats?: undefined;
    };
    recapStats?: undefined;
} | {
    contents: LoopTurn[];
    droppedMessages: never[];
    ropeStore: import("../data/hashrope.js").RopeStore;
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
    recapGraph: import("./recap-context-graph.js").RecapContextGraph | null;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    stats: {
        inputMessages: number;
        keptMessages: number;
        droppedMessages: number;
        totalTokensEst: number;
        usedTokensEst: number;
        maxTokens: number;
        utilizationPct: number;
        hasSummaryAnchor: boolean;
        prefixHash: string;
        sharedPrefixTurns: number;
        recapPreservedErrorChains: number;
        contextPilotDeduplicatedBlocks: number;
        contextPilotSavedBytes: number;
        contextPilotPrefixHash: string;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            spoofAttemptsNeutralized: number;
            preservedMidPolicyCount?: undefined;
            untrustedTokensUsed?: undefined;
        };
    };
    recapStats?: undefined;
} | {
    contents: any[];
    droppedMessages: LoopTurn[];
    ropeStore: import("../data/hashrope.js").RopeStore;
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
    recapGraph: import("./recap-context-graph.js").RecapContextGraph;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    recapStats: {
        totalNodes: number;
        keptNodes: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: number;
        usedBytes: number;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
        };
        assembledTurns?: undefined;
    } | {
        totalNodes: number;
        keptNodes: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: number;
        usedBytes: number;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            untrustedBytesBudget: number;
            untrustedBytesUsed: number;
        };
        assembledTurns?: undefined;
    } | {
        totalNodes: number;
        keptNodes: number;
        assembledTurns: number;
        droppedNodes: number;
        preservedErrorChains: number;
        edgeCount: number;
        usedTokensEst: any;
        usedBytes: any;
        llmCalls: number;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            untrustedBytesBudget: number;
            untrustedBytesUsed: number;
        };
    };
    stats: {
        inputMessages: number;
        keptMessages: number;
        droppedMessages: number;
        totalTokensEst: number;
        usedTokensEst: any;
        maxTokens: number;
        utilizationPct: number;
        hasSummaryAnchor: boolean;
        prefixHash: string;
        sharedPrefixTurns: number;
        recapPreservedErrorChains: number;
        contextPilotDeduplicatedBlocks: number;
        contextPilotSavedBytes: number;
        contextPilotPrefixHash: string;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
        } | {
            isolated: boolean;
            trustedPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            untrustedBytesBudget: number;
            untrustedBytesUsed: number;
        };
    };
} | {
    recapGraph?: undefined;
    recapStats?: undefined;
    contents: LoopTurn[];
    droppedMessages: LoopTurn[];
    ropeStore: import("../data/hashrope.js").RopeStore;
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
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    };
    stats: {
        recapPreservedErrorChains?: undefined;
        inputMessages: number;
        keptMessages: number;
        droppedMessages: number;
        totalTokensEst: number;
        usedTokensEst: number;
        maxTokens: number;
        utilizationPct: number;
        hasSummaryAnchor: boolean;
        prefixHash: string;
        sharedPrefixTurns: number;
        contextPilotDeduplicatedBlocks: number;
        contextPilotSavedBytes: number;
        contextPilotPrefixHash: string;
        comaStats: {
            isolated: boolean;
            trustedPolicyCount: number;
            preservedMidPolicyCount: number;
            trustedPolicyTokens: number;
            untrustedExternalCount: number;
            untrustedTokensBudget: number;
            untrustedTokensUsed: number;
            spoofAttemptsNeutralized: number;
        };
    };
};
export interface PrepareCompactedLoopContextOptions {
    contents?: unknown;
    contentsSeq?: {
        snapshot?: () => unknown;
        toArray?: () => unknown[];
    } | null;
    compactionSummary?: string;
    runId?: string;
    workspaceId?: string;
    thresholdBytes?: number;
    turnThreshold?: number;
    byteThreshold?: number;
    keepRecentTurns?: number;
    nextIdFn?: ((...args: unknown[]) => string) | null;
    saveArtifactFn?: ((artifact: unknown) => Promise<unknown> | unknown) | null;
    onQuotaCharge?: ((info: {
        kind?: string;
        contentKey?: string;
        summaryKey?: string;
        creditCost?: number;
        byteWeight?: number;
        quotaSpec?: unknown;
        creditKey?: string;
        model?: string;
        [key: string]: unknown;
    }) => unknown) | null;
    summarizeFn?: ((input: {
        prompt: string;
        models: string[];
        summaryKey?: string;
        creditKey?: string;
        signal?: AbortSignal;
        foldedTurns?: unknown[];
        previousSummary?: string;
    }) => Promise<{
        text?: string;
        summary?: string;
        model?: string;
    } | string | null> | Promise<unknown>) | null;
    ropeStore?: ReturnType<typeof createRopeStore> | null;
    ropeRootHash?: string;
    thunkPool?: ReturnType<typeof createPersistentThunkPool> | null;
    recapGraph?: unknown;
    runSteps?: unknown[];
    taskQuery?: string;
    compactionMode?: string;
    compactionTimeoutMs?: number;
    maxTokens?: number;
    dtocState?: unknown;
    dtocCompactMinBytes?: number;
    round?: number;
    compactionState?: unknown;
    appendOnlyCompactFn?: ((raw: unknown[], opts: UnknownRecord) => Promise<{
        contents?: unknown[];
        compactionState?: Record<string, unknown> | null;
        cacheMetrics?: Record<string, unknown> | null;
        historyResetReason?: string | null;
        compacted?: boolean;
        compactionSummary?: string;
        foldedTurnCount?: number;
    } | null>) | null;
    rawContents?: unknown[] | null;
}
/**
 * Full two-stage pre-round / pre-checkpoint compactor:
 * Stage 1: Replace >8KB tool outputs with reversible DTOC placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`).
 * Stage 2: ReCAP persistent context graph selection + optional bounded rolling LLM summary + DTOC capture of folded turns.
 */
export declare function prepareCompactedLoopContext({ contents, contentsSeq, compactionSummary, runId, workspaceId, thresholdBytes, turnThreshold, byteThreshold, keepRecentTurns, nextIdFn, saveArtifactFn, summarizeFn, ropeStore, ropeRootHash, thunkPool, onQuotaCharge, recapGraph, runSteps, taskQuery, compactionMode, compactionTimeoutMs, maxTokens, dtocState, dtocCompactMinBytes, round, compactionState, appendOnlyCompactFn, rawContents, }?: PrepareCompactedLoopContextOptions): Promise<{
    contents: any;
    contentsSeq: any;
    transientStats: any;
    compactionSummary: string;
    offloadedArtifacts: any[];
    dtocFoldedArtifacts: unknown[];
    dtocState: import("./dtoc-placeholders.js").DtocState;
    dtocCompactedPlaceholdersCount: number;
    dtocManifest: string;
    offloadedCount: number;
    offloadDeduplicatedCount: number;
    savedBytes: number;
    compacted: boolean;
    foldedTurnCount: number;
    compactorModel: string;
    summaryThunkKey: string;
    summaryThunkHit: boolean;
    compactionCreditCharged: number;
    creditsCharged: number;
    thunkStats: {
        offloadHits: number;
        offloadMisses: number;
        offloadCacheSize: number;
        summaryHits: number;
        summaryMisses: number;
        summaryCacheSize: number;
        bytesSaved: number;
        creditsCharged: number;
    };
    ropeStore: import("../data/hashrope.js").RopeStore;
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
    recapGraph: import("./recap-context-graph.js").RecapContextGraph;
    recapStats: UnknownRecord;
    recapUsed: boolean;
    llmCompactionSkipped: boolean;
    llmFallbackToRecap: boolean;
    preservedErrorChainIds: string[];
    comaStats: {};
    triageStats: UnknownRecord | null;
    compactionState: Record<string, unknown> | null;
    cacheMetrics: Record<string, unknown> | null;
    historyResetReason: string | null;
}>;
/**
 * Hydrate loop contents from a checkpoint envelope.
 */
export declare function hydrateCheckpointLoopContents(checkpoint?: UnknownRecord, store?: ReturnType<typeof createRopeStore> | null): {
    messages: any;
    loopContents: any;
    ropeRootHash: any;
    ropeStore: any;
    source: any;
    hashropeStats: any;
    recapGraph: import("./recap-context-graph.js").RecapContextGraph | null;
    focusState: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    } | null;
    dtocState: import("./dtoc-placeholders.js").DtocState | null;
    contextIndex: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    } | null;
    capabilityVars: object;
    ptcState: object;
    ifcState: {
        version: number;
        ambientLabel: import("../security/security-ifc.js").IfcLabel;
        messageLabels: {
            round: number;
            role: string;
            toolName: string;
            callId: string;
            artifactId: string;
            varId: string;
            confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            createdAt: string;
        }[];
        artifactLabels: Record<string, import("../security/security-ifc.js").IfcLabel>;
        endorsements: {
            kind: 'endorsement';
            endorsementId: string;
            targetKind: string;
            toolName: string;
            argDigestSha256: string;
            artifactId: string;
            varId: string;
            sourceDigestSha256: string;
            fromIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            toIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            authorizedBy: string;
            approvalId: string;
            jobId: string;
            runId: string;
            reason: string;
            issuedAt: string;
            expiresAtMs: number;
            brokerSignature: string;
        }[];
        declassifications: {
            kind: 'declassification';
            declassificationId: string;
            sourceArtifactId: string;
            derivedArtifactId: string;
            sourceDigestSha256: string;
            summaryDigestSha256: string;
            fromConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            toConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            preservedIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            toolName: string;
            argDigestSha256: string;
            scope: string;
            authorizedBy: string;
            approvalId: string;
            jobId: string;
            runId: string;
            reason: string;
            redactionsCount: number;
            issuedAt: string;
            expiresAtMs: number;
            brokerSignature: string;
        }[];
    };
    progentPolicy: import("../security/progent-policy.js").ProgentPolicy | null;
    racState: import("../security/rac-core.js").RacLineageState | null;
    selfHealingState: import("./self-healing.js").SelfHealingPersistedState | null;
    compactionState: object | null;
};
/**
 * Build a portable per-round checkpoint object stored on `jobs` & `agent_runs`.
 */
export interface BuildLoopCheckpointOptions {
    jobId?: unknown;
    runId?: unknown;
    kind?: unknown;
    threadId?: unknown;
    targetNodeId?: unknown;
    model?: unknown;
    requestedPrimaryModel?: unknown;
    thinkingLevel?: unknown;
    requestedLevel?: unknown;
    workerOffset?: unknown;
    threadRole?: unknown;
    topicScope?: unknown;
    filterEnabled?: unknown;
    enableTools?: unknown;
    allowedConnectors?: unknown;
    systemInstruction?: unknown;
    loopContents?: unknown;
    compactionSummary?: unknown;
    citedSources?: unknown;
    taintedReasons?: unknown;
    capabilityVars?: unknown;
    ptcState?: unknown;
    ifcState?: unknown;
    progentPolicy?: unknown;
    racState?: unknown;
    toolCalls?: unknown;
    traceSteps?: unknown;
    addedSources?: unknown;
    recentCallSignatures?: unknown;
    loopGuardState?: unknown;
    workspaceId?: unknown;
    sandboxMode?: unknown;
    isAutonomous?: unknown;
    isBackground?: unknown;
    round?: unknown;
    maxRounds?: unknown;
    sliceRounds?: unknown;
    fallbackModels?: unknown;
    partialText?: unknown;
    updatedAt?: unknown;
    ropeStore?: unknown;
    ropeRootHash?: unknown;
    knownRopeHashes?: unknown;
    includeRopeDelta?: unknown;
    hashropeStats?: unknown;
    transientStats?: unknown;
    recapGraph?: unknown;
    focusState?: unknown;
    dtocState?: unknown;
    contextIndex?: unknown;
    checkpointElision?: unknown;
    selfHealingState?: unknown;
    compactionState?: unknown;
    [key: string]: unknown;
}
export declare function buildLoopCheckpoint({ jobId, runId, kind, threadId, targetNodeId, model, requestedPrimaryModel, thinkingLevel, requestedLevel, workerOffset, threadRole, topicScope, filterEnabled, enableTools, allowedConnectors, systemInstruction, loopContents, compactionSummary, citedSources, taintedReasons, capabilityVars, ptcState, ifcState, progentPolicy, racState, toolCalls, traceSteps, addedSources, recentCallSignatures, loopGuardState, workspaceId, sandboxMode, isAutonomous, isBackground, round, maxRounds, sliceRounds, fallbackModels, partialText, updatedAt, ropeStore, ropeRootHash, knownRopeHashes, includeRopeDelta, hashropeStats, transientStats, recapGraph, focusState, dtocState, contextIndex, checkpointElision, selfHealingState, compactionState, }?: BuildLoopCheckpointOptions): {
    version: number;
    jobId: string;
    runId: string;
    kind: string;
    threadId: string;
    targetNodeId: string;
    model: string;
    requestedPrimaryModel: string;
    thinkingLevel: string;
    requestedLevel: string;
    workerOffset: number;
    threadRole: string;
    topicScope: string;
    filterEnabled: boolean;
    enableTools: boolean;
    allowedConnectors: any[];
    systemInstruction: string;
    loopContents: any;
    ropeRootHash?: string | undefined;
    ropeNodesDelta?: any[] | undefined;
    hashropeStats?: {} | undefined;
    recapGraph?: import("./recap-context-graph.js").RecapContextGraph | undefined;
    focusState?: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    } | undefined;
    dtocState?: import("./dtoc-placeholders.js").DtocState | undefined;
    contextIndex?: {
        version: number;
        nextCidSeq: number;
        systemPrefixHash: string;
        toolPrefixHash: string;
        messagePrefixHash: string;
        combinedPrefixHash: string;
        toolOrder: string[];
        sourceOrder: string[];
        blocks: any[];
        stats: {
            totalLookups: number;
            prefixHits: number;
            prefixMisses: number;
            deduplicatedBlocks: number;
            savedBytes: number;
            sharedPrefixTurns: number;
            lastRound: number;
            promptTokensTotal: number;
            cachedTokensTotal: number;
            lastCachedTokens: number;
            lastPromptTokens: number;
            kvCacheHitRatio: number;
        };
    } | undefined;
    transientStats?: {
        [x: string]: unknown;
    } | undefined;
    compactionSummary: string;
    citedSources: unknown[];
    taintedReasons: any[];
    capabilityVars?: {
        [k: string]: {
            [x: string]: unknown;
        };
    } | undefined;
    ptcState?: UnknownRecord | undefined;
    ifcState?: {
        version: number;
        ambientLabel: import("../security/security-ifc.js").IfcLabel;
        messageLabels: {
            round: number;
            role: string;
            toolName: string;
            callId: string;
            artifactId: string;
            varId: string;
            confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            createdAt: string;
        }[];
        artifactLabels: Record<string, import("../security/security-ifc.js").IfcLabel>;
        endorsements: {
            kind: 'endorsement';
            endorsementId: string;
            targetKind: string;
            toolName: string;
            argDigestSha256: string;
            artifactId: string;
            varId: string;
            sourceDigestSha256: string;
            fromIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            toIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            authorizedBy: string;
            approvalId: string;
            jobId: string;
            runId: string;
            reason: string;
            issuedAt: string;
            expiresAtMs: number;
            brokerSignature: string;
        }[];
        declassifications: {
            kind: 'declassification';
            declassificationId: string;
            sourceArtifactId: string;
            derivedArtifactId: string;
            sourceDigestSha256: string;
            summaryDigestSha256: string;
            fromConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            toConfidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
            preservedIntegrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
            toolName: string;
            argDigestSha256: string;
            scope: string;
            authorizedBy: string;
            approvalId: string;
            jobId: string;
            runId: string;
            reason: string;
            redactionsCount: number;
            issuedAt: string;
            expiresAtMs: number;
            brokerSignature: string;
        }[];
    } | undefined;
    progentPolicy?: import("../security/progent-policy.js").ProgentPolicy | undefined;
    racState?: import("../security/rac-core.js").RacLineageState | undefined;
    selfHealingState?: import("./self-healing.js").SelfHealingPersistedState | undefined;
    compactionState?: object | undefined;
    toolCalls: unknown[];
    traceSteps: unknown[];
    addedSources: unknown[];
    recentCallSignatures: string[][];
    loopGuardState?: LoopGuardState | undefined;
    workspaceId: string;
    sandboxMode: string;
    isAutonomous: boolean;
    isBackground: boolean;
    round: number;
    maxRounds: number;
    sliceRounds: number;
    checkpointElision?: object | undefined;
    fallbackModels: any[];
    partialText: string;
    checkpointedAt: {};
};
interface PlanWorkerSliceExecutionOptions {
    round?: number;
    maxRounds?: number;
    roundsExecutedInSlice?: number;
    sliceRounds?: number;
    maxSliceRounds?: number;
    alarmDelayMs?: number;
    nowMs?: number;
}
/**
 * Plan Worker slice execution (defaults to 1-2 rounds per waitUntil slice + 50ms alarm).
 */
export declare function planWorkerSliceExecution({ round, maxRounds, roundsExecutedInSlice, sliceRounds, maxSliceRounds, alarmDelayMs, nowMs, }?: PlanWorkerSliceExecutionOptions): {
    shouldContinue: boolean;
    pauseForSlice: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    roundsInNextSlice?: undefined;
    sliceRounds: number;
    alarmDelayMs: number;
    nextAlarmAtMs: number;
} | {
    shouldContinue: boolean;
    pauseForSlice: boolean;
    reason: string;
    nextRound: number;
    maxSteps: number;
    roundsInNextSlice: number;
    sliceRounds: number;
    alarmDelayMs: number;
    nextAlarmAtMs: number;
};
//# sourceMappingURL=agent-loop.d.ts.map