// @ts-nocheck
import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, } from "../../../lib/playground-core.mjs";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, } from "../../../lib/playground-patch.mjs";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../../lib/playground-retire.mjs";
import { DEFAULT_DRIVE_BRIDGE_CONFIG, buildBridgeFilename, buildDriveBridgeSnapshotOps, checkDuplicateDraft, classifyDriveItem, computeNormalizedContentHash, detectDriveConflict, diffMarkdownLines, enqueueDraftEntry, mergeDriveMarkdownThreeWay, normalizeDriveBridgeConfig, parseDriveMarkdownToPlayground, removeQueueEntry, serializePlaygroundRunToMarkdown, updateQueueEntry, } from "../../../lib/playground-drive-bridge.mjs";
import { buildWorkspaceTokenHeader, connectWorkspaceSlot, getWorkspaceSlotStatuses, markLocalSlotExpired, subscribeWorkspaceAuthChanges, } from "../../../lib/firebase-workspace-auth.mjs";
import { MCP_WEB_SINGLE_TOOL_NAME, buildBidirectionalContextBlock, buildMcpWebBridgeSnippet, computeDuetSteeringSummary, createDuetContextLoop, dismissDuetModule, executeMcpWebToolCall, mapDimSteerAxisToDuetKind, recordDuetSignal, registerMcpDuetModule, sanitizeDuetContextLoop, synthesizeDuetModules, } from "../../../lib/playground-mcp-web.mjs";
import { DEFAULT_DIMSTEER_AXES, DIMSTEER_AXIS_SPECS, compileDimSteerPeemPrompt, countActiveAxisSteers, describeAxisState, diffPlaygroundBranches, normalizeDimSteerAxes, } from "../../../lib/playground-dimsteer.mjs";
import { DATA, safeGet, safeSet, selectedExtraUrls, selectedPacks } from "../../core/state.js";
import { copyText, domEl, refreshAllHorizontalScrollFades } from "../../core/helpers.js";
import { getFeatureHooks } from "../../core/feature-hooks.js";
import { edgeAuthHeaders } from "../tutor-storage.js";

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
export const state = {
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
    driveConfig: normalizeDriveBridgeConfig(DEFAULT_DRIVE_BRIDGE_CONFIG),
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
    duetLoop: createDuetContextLoop(),
    mcpWebSyncedAt: "",
    mcpWebSyncing: false,
    mcpWebLastResult: "",
    mcpWebCallLog: [],
    mcpWebTestArgsDraft: JSON.stringify({ action: "read_state" }, null, 2),
    dimSteerAxes: normalizeDimSteerAxes(DEFAULT_DIMSTEER_AXES),
    dimSteerDiffMode: "output",
};
export const retireState = createRetireState();
export const branchControllers = { A: null, B: null };
export function makeEl(tag, className = "", text = "") {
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
  stopBranchStream: (label: unknown, reason: unknown, invalidatePrefix?: boolean) => void;
  revokeAllStreamsForEdit: (reason: unknown, isStaticPrefixEdit: unknown) => void;
  renderBanner: () => void;
  persistDimSteerAxes: () => void;
  renderDynamicPanels: () => void;
  queueBranchForAiKb: (branchId: unknown) => void;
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
