import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, type PlaygroundModelId } from "../../../research/studio/playground-core.js";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, type JsonPatchOpKind } from "../../../research/studio/playground-patch.js";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../../research/studio/playground-retire.js";
import { DEFAULT_DRIVE_BRIDGE_CONFIG, buildBridgeFilename, buildDriveBridgeSnapshotOps, checkDuplicateDraft, classifyDriveItem, computeNormalizedContentHash, detectDriveConflict, diffMarkdownLines, enqueueDraftEntry, mergeDriveMarkdownThreeWay, normalizeDriveBridgeConfig, parseDriveMarkdownToPlayground, removeQueueEntry, serializePlaygroundRunToMarkdown, updateQueueEntry, } from "../../../lib/playground-drive-bridge.mjs";
import { buildWorkspaceTokenHeader, connectWorkspaceSlot, getWorkspaceSlotStatuses, markLocalSlotExpired, subscribeWorkspaceAuthChanges, } from "../../../research/workspace/firebase-workspace-auth.js";
import { MCP_WEB_SINGLE_TOOL_NAME, buildBidirectionalContextBlock, buildMcpWebBridgeSnippet, computeDuetSteeringSummary, createDuetContextLoop, dismissDuetModule, executeMcpWebToolCall, mapDimSteerAxisToDuetKind, recordDuetSignal, registerMcpDuetModule, sanitizeDuetContextLoop, synthesizeDuetModules, type DuetContextLoopState, type DuetSignalKind } from "../../../research/studio/playground-mcp-web.js";
import { DEFAULT_DIMSTEER_AXES, DIMSTEER_AXIS_SPECS, compileDimSteerPeemPrompt, countActiveAxisSteers, describeAxisState, diffPlaygroundBranches, normalizeDimSteerAxes, } from "../../../research/studio/playground-dimsteer.js";
import { DATA, safeGet, safeSet, selectedExtraUrls, selectedPacks } from "../../core/state.js";
import { copyText, domEl, refreshAllHorizontalScrollFades } from "../../core/helpers.js";
import { getFeatureHooks } from "../../core/feature-hooks.js";
import { edgeAuthHeaders } from "../tutor-storage.js";

export type PlaygroundBranchId = "A" | "B";
export type PlaygroundBannerKind = "info" | "ok" | "warn" | "error";
export type PlaygroundInspectorTab = "peem" | "state" | "sted" | "cache" | "export" | "drive" | "papers";
export type PlaygroundExportLang = "typescript" | "python" | "curl";
export type PlaygroundDiffMode = "output" | "prompt";
export type PlaygroundDriveFilter = "all" | "triggered" | "drafts";
export type PlaygroundDriveConfirmMode = "create" | "update";
export type PlaygroundDimSteerAxisId = "conciseness" | "citationStrictness" | "trapDepth" | "formality";
export type PlaygroundDimSteerAxes = Record<PlaygroundDimSteerAxisId, number>;
export type PlaygroundPatchActor = "user" | "agent" | "system" | "patch";

export interface PlaygroundEvidenceItem {
    id: string;
    title: string;
    subject: string;
    text: string;
    url?: string;
    sourceVersion: string;
    tokensEst: number;
}

export interface PlaygroundConformalChunk extends PlaygroundEvidenceItem {
    score: number;
    rank: number;
    retained: boolean;
}

export interface PlaygroundConformalResult {
    retained: PlaygroundConformalChunk[];
    dropped: PlaygroundConformalChunk[];
    reductionRatio: number;
}

export interface PlaygroundCacheWeaverResult {
    ordered: PlaygroundEvidenceItem[];
    estimatedPrefixReusePct: number;
    estimatedTtftSavingPct: number;
}

export interface PlaygroundPeemAxisScore {
    axis: string;
    group: string;
    score: number;
    rationale: string;
}

export interface PlaygroundPeemReport {
    mode?: string;
    overallScore: number;
    promptMean: number;
    responseMean: number;
    axes: PlaygroundPeemAxisScore[];
}

export interface PlaygroundBranchState {
    id: PlaygroundBranchId;
    model: string;
    thinkingLevel: string;
    outputText: string;
    thoughts: string;
    latencyMs: number;
    outputTokensEst: number;
    running: boolean;
    lastLivePeem: PlaygroundPeemReport | null;
}

export interface PlaygroundPreset {
    id: string;
    name: string;
    model: string;
    thinkingLevel: string;
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    evidenceIds: string[];
    savedAt: string;
}

export interface PlaygroundCacheEntry {
    key: string;
    query: string;
    evidenceIds: string[];
    sourceVersion: string;
    responseText: string;
    model: PlaygroundModelId;
    thinkingLevel: string;
    createdAt: string;
}

export interface PlaygroundPatchOp {
    op: JsonPatchOpKind;
    path: string;
    value?: unknown;
}

export interface PlaygroundBranchSnapshot {
    model: PlaygroundModelId;
    thinkingLevel: string;
    outputText: string;
}

export interface PlaygroundSnapshot {
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    useCacheWeaver: boolean;
    seedText: string;
    splitEnabled: boolean;
    evidenceIds: string[];
    rubricFocus: string[];
    dimSteerAxes: PlaygroundDimSteerAxes;
    branchA: PlaygroundBranchSnapshot;
    branchB: PlaygroundBranchSnapshot;
}

export interface PlaygroundPatchLogEntry {
    id: string;
    revision: number;
    baseRevision: number;
    actor: PlaygroundPatchActor;
    summary: string;
    ops: PlaygroundPatchOp[];
    reverseOps: PlaygroundPatchOp[];
    timestamp: string;
    undone?: boolean;
}

export interface PlaygroundPatchApplyResult {
    ok: boolean;
    nextSnapshot: PlaygroundSnapshot;
    nextRevision: number;
    appliedOps: PlaygroundPatchOp[];
    reverseOps: PlaygroundPatchOp[];
    conflicts: Array<{ path: string; reason: string; expectedBaseRevision: number; actualRevision: number }>;
    error?: string;
    entry?: PlaygroundPatchLogEntry;
}

export interface PlaygroundDriveConfig {
    workspaceSlot?: string;
    triggerMarker: string;
    triggerMode: "filename" | "folder";
    inboxFolderId: string;
    inboxFolderName: string;
    includeReplayFooter: boolean;
    [key: string]: unknown;
}

export interface PlaygroundDriveSections {
    systemInstruction: string;
    prompt: string;
    output: string;
}

export interface PlaygroundDriveReplayMeta {
    model?: string;
    thinkingLevel?: string;
    structuredOutput?: boolean;
    targetRecall?: number;
    dimSteerAxes?: PlaygroundDimSteerAxes;
    prefixKey?: string;
    sourceRevision?: number;
    branchId?: PlaygroundBranchId;
    versionId?: number;
}

export interface PlaygroundDriveParsedDoc extends PlaygroundDriveSections {
    cleanMarkdown: string;
    contentHash: string;
    replayMeta?: PlaygroundDriveReplayMeta | null;
}

export interface PlaygroundDriveItem {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    webViewLink?: string;
    canEdit: boolean;
    isAppCreated: boolean;
    markerState: "triggered" | "draft" | "external";
    ownership: "app_created" | "external";
    contentHash: string;
}

export interface PlaygroundDriveFolder {
    id: string;
    name: string;
    modifiedTime?: string;
}

export interface PlaygroundDriveQueueEntry {
    queueId: string;
    branchId: PlaygroundBranchId;
    title: string;
    targetFileName: string;
    targetFolderId: string;
    applyMarker: boolean;
    markdownBody: string;
    contentHash: string;
    duplicateOfFileId: string | null;
    duplicateOfName: string | null;
    status: "pending" | "writing" | "written" | "conflict" | "failed";
    sourceRevision: number;
    linkedFileId: string | null;
    linkedCanEdit: boolean;
    createdAt: string;
    errorMessage?: string;
    writtenFileId?: string;
    writtenWebViewLink?: string;
}

export interface PlaygroundDriveLinkedDoc {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    contentHash: string;
    ownership: "app_created" | "external";
    webViewLink?: string;
    branchId: PlaygroundBranchId;
    baseSections: PlaygroundDriveSections;
}

export interface PlaygroundDriveDiffLine {
    kind: "same" | "add" | "del";
    line: string;
}

export interface PlaygroundDriveMergeSection {
    field: keyof PlaygroundDriveSections;
    label: string;
    status: "same" | "local_only" | "remote_only" | "auto_merged" | "conflict";
    local: string;
    remote: string;
    merged: string;
    diffLines: PlaygroundDriveDiffLine[];
}

export interface PlaygroundDriveMergeResult {
    sections: PlaygroundDriveMergeSection[];
    mergedSections: PlaygroundDriveSections;
    conflictFields: Array<keyof PlaygroundDriveSections>;
    hasConflicts: boolean;
    hasAnyChanges: boolean;
    autoMergedCount: number;
}

export interface PlaygroundDriveRemoteMeta {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    webViewLink?: string;
    contentHash: string;
}

export interface PlaygroundDuetSignal {
    kind: DuetSignalKind;
    actor: "human" | "agent";
    detail: string;
    timestamp?: string;
}

export interface PlaygroundDuetModule {
    id: string;
    title: string;
    focus?: string;
    source?: string;
    rationale: string;
    ctaLabel: string;
    actionType: "patch" | "queue_aikb" | "toggle_split" | "set_tab";
    patchOps?: PlaygroundPatchOp[];
    branchId?: PlaygroundBranchId;
    targetTab?: PlaygroundInspectorTab;
}

export type PlaygroundDuetLoop = DuetContextLoopState;

export interface PlaygroundMcpWebCallEntry {
    id: string;
    method: string;
    action: string;
    ok: boolean;
    timestamp: string;
}

export interface PlaygroundMcpWebRequest {
    action: string;
    ops?: PlaygroundPatchOp[];
    summary?: string;
    baseRevision?: number;
    branchId?: PlaygroundBranchId;
    enabled?: boolean;
    tab?: PlaygroundInspectorTab;
    module?: PlaygroundDuetModule;
}

export interface PlaygroundRetireVersion {
    branchId: PlaygroundBranchId;
    versionId: number;
    status: "streaming" | "completed" | "revoked" | "errored";
    prefixKey: string;
    prefixWarm: boolean;
    startedAt: number;
    endedAt?: number;
    firstTokenMs?: number;
    staleDrops: number;
    revokeReason?: string;
    outputChars: number;
}

export interface PlaygroundRetireState {
    nextVersionId: number;
    activeByBranch: Record<PlaygroundBranchId, PlaygroundRetireVersion | null>;
    lastValidPrefixByBranch: Record<PlaygroundBranchId, string>;
    history: PlaygroundRetireVersion[];
    totalRevoked: number;
    totalStaleDrops: number;
    inheritedPrefixHits: number;
}

export interface PlaygroundState {
    initialized: boolean;
    activeTemplateId: string;
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    useCacheWeaver: boolean;
    seedText: string;
    splitEnabled: boolean;
    rubricFocus: string[];
    activeInspectorTab: PlaygroundInspectorTab;
    exportLang: PlaygroundExportLang;
    bannerText: string;
    bannerKind: PlaygroundBannerKind;
    evidence: PlaygroundEvidenceItem[];
    branchA: PlaygroundBranchState;
    branchB: PlaygroundBranchState;
    presets: PlaygroundPreset[];
    recentSequences: string[][];
    lastCacheEntry: PlaygroundCacheEntry | null;
    baselineSnapshot: PlaygroundSnapshot | null;
    lastCommittedSnapshot: PlaygroundSnapshot | null;
    patchRevision: number;
    patchConflictCount: number;
    patchLog: PlaygroundPatchLogEntry[];
    redoStack: PlaygroundPatchLogEntry[];
    agentInstructionDraft: string;
    agentRunning: boolean;
    lastAgentSummary: string;
    rawPatchDraft: string;
    rawPatchBaseRev: string;
    driveConfig: PlaygroundDriveConfig;
    driveItems: PlaygroundDriveItem[];
    driveFolders: PlaygroundDriveFolder[];
    driveQueue: PlaygroundDriveQueueEntry[];
    driveLinkedDoc: PlaygroundDriveLinkedDoc | null;
    driveConflictReason: string;
    driveConflictChecking: boolean;
    driveConflictMerge: PlaygroundDriveMergeResult | null;
    driveConflictRemoteMeta: PlaygroundDriveRemoteMeta | null;
    driveConflictRemoteParsed: PlaygroundDriveParsedDoc | null;
    driveLoading: boolean;
    driveFoldersLoading: boolean;
    driveConnecting: boolean;
    driveError: string;
    driveNeedsReauth: boolean;
    driveSearchQuery: string;
    driveFilter: PlaygroundDriveFilter;
    drivePreviewFileId: string | null;
    drivePreviewText: string;
    driveConfirmQueueId: string | null;
    driveConfirmMode: PlaygroundDriveConfirmMode;
    driveWriting: boolean;
    duetLoop: PlaygroundDuetLoop;
    mcpWebSyncedAt: string;
    mcpWebSyncing: boolean;
    mcpWebLastResult: string;
    mcpWebCallLog: PlaygroundMcpWebCallEntry[];
    mcpWebTestArgsDraft: string;
    dimSteerAxes: PlaygroundDimSteerAxes;
    dimSteerDiffMode: PlaygroundDiffMode;
}

export const PLAYGROUND_PRESETS_KEY = "ai_kb_playground_presets_v1";
export const PLAYGROUND_CACHE_KEY = "ai_kb_playground_grounded_cache_v1";
export const PLAYGROUND_SEQ_KEY = "ai_kb_playground_cacheweaver_seq_v1";
export const PLAYGROUND_PATCH_LOG_KEY = "ai_kb_playground_patch_log_v1";
export const PLAYGROUND_DRIVE_CFG_KEY = "ai_kb_playground_drive_cfg_v1";
export const PLAYGROUND_DRIVE_QUEUE_KEY = "ai_kb_playground_drive_queue_v1";
export const PLAYGROUND_DRIVE_LINKED_KEY = "ai_kb_playground_drive_linked_v1";
export const PLAYGROUND_DIMSTEER_KEY = "ai_kb_playground_dimsteer_v1";
export const PLAYGROUND_DUET_LOOP_KEY = "ai_kb_playground_duet_loop_v1";
export const MAX_PATCH_LOG_ENTRIES = 80;
export const state: PlaygroundState = {
    initialized: false,
    activeTemplateId: "grounded-qa",
    systemInstruction: "",
    prompt: "",
    structuredOutput: false,
    jsonSchemaText: "",
    targetRecall: 0.9,
    useCacheWeaver: true,
    seedText: "",
    splitEnabled: true,
    rubricFocus: ["accuracy", "clarity"],
    activeInspectorTab: "peem",
    exportLang: "typescript",
    bannerText: "",
    bannerKind: "info",
    evidence: [],
    branchA: {
        id: "A",
        model: "gemini-helium",
        thinkingLevel: "medium",
        outputText: "",
        thoughts: "",
        latencyMs: 0,
        outputTokensEst: 0,
        running: false,
        lastLivePeem: null,
    },
    branchB: {
        id: "B",
        model: "gemini-helium",
        thinkingLevel: "high",
        outputText: "",
        thoughts: "",
        latencyMs: 0,
        outputTokensEst: 0,
        running: false,
        lastLivePeem: null,
    },
    presets: [],
    recentSequences: [],
    lastCacheEntry: null,
    baselineSnapshot: null,
    lastCommittedSnapshot: null,
    patchRevision: 0,
    patchConflictCount: 0,
    patchLog: [],
    redoStack: [],
    agentInstructionDraft: "",
    agentRunning: false,
    lastAgentSummary: "",
    rawPatchDraft: JSON.stringify([
        { op: "replace", path: "/targetRecall", value: 0.8 },
        { op: "replace", path: "/branchB/thinkingLevel", value: "low" },
    ], null, 2),
    rawPatchBaseRev: "",
    driveConfig: normalizeDriveBridgeConfig(DEFAULT_DRIVE_BRIDGE_CONFIG) as PlaygroundDriveConfig,
    driveItems: [],
    driveFolders: [],
    driveQueue: [],
    driveLinkedDoc: null,
    driveConflictReason: "",
    driveConflictChecking: false,
    driveConflictMerge: null,
    driveConflictRemoteMeta: null,
    driveConflictRemoteParsed: null,
    driveLoading: false,
    driveFoldersLoading: false,
    driveConnecting: false,
    driveError: "",
    driveNeedsReauth: false,
    driveSearchQuery: "",
    driveFilter: "all",
    drivePreviewFileId: null,
    drivePreviewText: "",
    driveConfirmQueueId: null,
    driveConfirmMode: "create",
    driveWriting: false,
    duetLoop: createDuetContextLoop() as PlaygroundDuetLoop,
    mcpWebSyncedAt: "",
    mcpWebSyncing: false,
    mcpWebLastResult: "",
    mcpWebCallLog: [],
    mcpWebTestArgsDraft: JSON.stringify({ action: "read_state" }, null, 2),
    dimSteerAxes: normalizeDimSteerAxes(DEFAULT_DIMSTEER_AXES) as PlaygroundDimSteerAxes,
    dimSteerDiffMode: "output",
};
export const retireState: PlaygroundRetireState = createRetireState() as PlaygroundRetireState;
export const branchControllers: Record<PlaygroundBranchId, AbortController | null> = { A: null, B: null };
export function makeEl<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text)
        node.textContent = text;
    return node;
}

// Late-bound callback container breaking circular imports across playground submodules.
export const pgBridge: {
    syncControlsToDom: () => void;
    stopBranchStream: (label: PlaygroundBranchId, reason: string, invalidatePrefix?: boolean) => void;
    revokeAllStreamsForEdit: (reason: string, isStaticPrefixEdit: boolean) => void;
    renderBanner: () => void;
    persistDimSteerAxes: () => void;
    renderDynamicPanels: () => void;
    queueBranchForAiKb: (branchId: PlaygroundBranchId) => void;
    runAgentPatch: () => Promise<void>;
    runLivePeemJudge: () => Promise<void>;
} = {
    syncControlsToDom: () => {},
    stopBranchStream: () => {},
    revokeAllStreamsForEdit: () => {},
    renderBanner: () => {},
    persistDimSteerAxes: () => {},
    renderDynamicPanels: () => {},
    queueBranchForAiKb: () => {},
    runAgentPatch: async () => {},
    runLivePeemJudge: async () => {},
};

