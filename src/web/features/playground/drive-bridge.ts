import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, } from "../../../research/studio/playground-core.js";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, } from "../../../research/studio/playground-patch.js";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../../research/studio/playground-retire.js";
import { buildBridgeFilename, buildDriveBridgeSnapshotOps, checkDuplicateDraft, classifyDriveItem, computeNormalizedContentHash, detectDriveConflict, diffMarkdownLines, enqueueDraftEntry, mergeDriveMarkdownThreeWay, normalizeDriveBridgeConfig, parseDriveMarkdownToPlayground, removeQueueEntry, serializePlaygroundRunToMarkdown, updateQueueEntry, } from "../../../research/studio/playground-drive-bridge.js";
import { buildWorkspaceTokenHeader, connectWorkspaceSlot, getWorkspaceSlotStatuses, markLocalSlotExpired, subscribeWorkspaceAuthChanges, } from "../../../research/workspace/firebase-workspace-auth.js";
import { MCP_WEB_SINGLE_TOOL_NAME, buildBidirectionalContextBlock, buildMcpWebBridgeSnippet, computeDuetSteeringSummary, createDuetContextLoop, dismissDuetModule, executeMcpWebToolCall, mapDimSteerAxisToDuetKind, recordDuetSignal, registerMcpDuetModule, sanitizeDuetContextLoop, synthesizeDuetModules, } from "../../../research/studio/playground-mcp-web.js";
import { DEFAULT_DIMSTEER_AXES, DIMSTEER_AXIS_SPECS, compileDimSteerPeemPrompt, countActiveAxisSteers, describeAxisState, diffPlaygroundBranches, normalizeDimSteerAxes, } from "../../../research/studio/playground-dimsteer.js";
import { DATA, safeGet, safeSet, selectedExtraUrls, selectedPacks } from "../../core/state.js";
import { copyText, domEl, refreshAllHorizontalScrollFades, sanitizeSafeUrl } from "../../core/helpers.js";
import { getFeatureHooks } from "../../core/feature-hooks.js";
import { edgeAuthHeaders } from "../tutor-storage.js";
import {
  PLAYGROUND_PRESETS_KEY,
  PLAYGROUND_CACHE_KEY,
  PLAYGROUND_SEQ_KEY,
  PLAYGROUND_PATCH_LOG_KEY,
  PLAYGROUND_DRIVE_CFG_KEY,
  PLAYGROUND_DRIVE_QUEUE_KEY,
  PLAYGROUND_DRIVE_LINKED_KEY,
  PLAYGROUND_DIMSTEER_KEY,
  PLAYGROUND_DUET_LOOP_KEY,
  MAX_PATCH_LOG_ENTRIES,
  state,
  retireState,
  branchControllers,
  makeEl,
  pgBridge,
  type PlaygroundBranchId,
  type PlaygroundDriveConfirmMode,
  type PlaygroundDriveFilter,
  type PlaygroundDriveItem,
  type PlaygroundDriveLinkedDoc,
  type PlaygroundDriveMergeResult,
  type PlaygroundDriveQueueEntry,
  type PlaygroundDriveReplayMeta,
  type PlaygroundDriveSections,
} from "./state.js";

interface WorkspaceSlotStatus {
    slot: string;
    label?: string;
    email?: string;
    connected: boolean;
}
import {
  getSourceVersion,
  buildAvailableEvidenceCatalog,
  loadStoredJson,
  persistPresets,
  persistCacheEntry,
  persistRecentSequences,
  persistDuetLoop,
  captureSnapshot,
  buildMcpKnowledgePackCatalog,
  buildLiveBidirectionalContext,
  hydrateFromSnapshot,
  persistPatchLog,
  clearPendingTextCommit,
  renderRevisionBadge,
  commitStateDelta,
  recordDuetEvent,
  recordDuetFromSummary,
  applyDuetTaskModule,
  applyMcpWebSingleToolRequest,
  scheduleMcpWebSync,
  startMcpWebPolling,
  syncAndPollMcpWebBridge,
  scheduleTextCommit,
  flushPendingTextCommit,
  revokeStreamsForSnapshotDiff,
  applyExternalPatch,
  undoLastPatch,
  redoNextPatch,
  replayToRevision,
  getProcessedEvidence,
  buildRunConfig,
  setBanner,
} from "./sync-state.js";

export function persistDriveConfig() {
    safeSet(PLAYGROUND_DRIVE_CFG_KEY, JSON.stringify(state.driveConfig));
}
export function persistDriveQueue() {
    safeSet(PLAYGROUND_DRIVE_QUEUE_KEY, JSON.stringify(state.driveQueue));
}
export function persistDriveLinked() {
    safeSet(PLAYGROUND_DRIVE_LINKED_KEY, JSON.stringify(state.driveLinkedDoc));
}
export function getDriveSlotStatuses(): WorkspaceSlotStatus[] {
    return (getWorkspaceSlotStatuses() || []) as WorkspaceSlotStatus[];
}
export function getResolvedDriveSlot(): WorkspaceSlotStatus | null {
    const slots = getDriveSlotStatuses();
    if (slots.length === 0)
        return null;
    if (state.driveConfig.workspaceSlot) {
        const picked = slots.find((s) => s.slot === state.driveConfig.workspaceSlot);
        if (picked)
            return picked;
    }
    return slots.find((s) => s.connected) || slots[0];
}
export function buildDriveProxyHeaders(): Record<string, string> {
    return {
        "Content-Type": "application/json",
        ...edgeAuthHeaders(),
        ...buildWorkspaceTokenHeader(),
    };
}
export function formatRelativeDriveTime(iso: string): string {
    if (!iso)
        return "";
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms))
        return iso.slice(0, 10);
    const diffMin = Math.round((Date.now() - ms) / 60000);
    if (diffMin < 1)
        return "just now";
    if (diffMin < 60)
        return `${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 48)
        return `${diffHr}h ago`;
    return iso.slice(0, 10);
}
export function createGoogleIconSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 48 48");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    const paths = [
        {
            fill: "#EA4335",
            d: "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z",
        },
        {
            fill: "#4285F4",
            d: "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z",
        },
        {
            fill: "#FBBC05",
            d: "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z",
        },
        {
            fill: "#34A853",
            d: "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z",
        },
    ];
    for (const p of paths) {
        const el = document.createElementNS(ns, "path");
        el.setAttribute("fill", p.fill);
        el.setAttribute("d", p.d);
        svg.appendChild(el);
    }
    return svg;
}
export async function callDriveProxy(action: string, args: Record<string, unknown>, confirmed = false): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; error: string }> {
    const slot = getResolvedDriveSlot();
    const resp = await fetch("/api/workspace/proxy", {
        method: "POST",
        headers: buildDriveProxyHeaders(),
        body: JSON.stringify({
            action,
            slot: slot?.slot || state.driveConfig.workspaceSlot || "",
            args,
            confirmed,
        }),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
        if (resp.status === 401 && slot?.slot) {
            markLocalSlotExpired(slot.slot, { reason: String(data.error || "Google Drive session expired.") });
            state.driveNeedsReauth = true;
        }
        return {
            ok: false,
            status: resp.status,
            data,
            error: String(data.error || `Drive request failed (${resp.status})`),
        };
    }
    state.driveNeedsReauth = false;
    return { ok: true, status: resp.status, data, error: "" };
}
export async function connectDriveAccount() {
    const targetSlot = getResolvedDriveSlot()?.slot || getDriveSlotStatuses()[0]?.slot || "misc";
    state.driveConnecting = true;
    state.driveError = "";
    pgBridge.renderDynamicPanels();
    try {
        const connected = (await connectWorkspaceSlot(targetSlot));
        if (connected?.slot) {
            state.driveConfig = normalizeDriveBridgeConfig({
                ...state.driveConfig,
                workspaceSlot: String(connected.slot),
            });
            persistDriveConfig();
        }
        state.driveNeedsReauth = false;
        setBanner(`Connected Google Drive${connected?.email ? ` (${connected.email})` : ""}.`, "ok");
        await refreshDriveInbox();
    }
    catch (err) {
        state.driveError = err instanceof Error ? err.message : "Google sign-in was cancelled or blocked.";
        setBanner(state.driveError, "warn");
    }
    finally {
        state.driveConnecting = false;
        pgBridge.renderDynamicPanels();
    }
}
export async function refreshDriveFolders() {
    state.driveFoldersLoading = true;
    pgBridge.renderDynamicPanels();
    try {
        const res = await callDriveProxy("drive_list_folders", {
            q: state.driveConfig.inboxFolderName || "",
            pageSize: 20,
        });
        if (!res.ok) {
            state.driveError = res.error;
            return;
        }
        const rawFolders = Array.isArray(res.data.folders) ? res.data.folders : [];
        state.driveFolders = rawFolders.map((f: unknown) => {
            const obj = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
            return {
                id: String(obj.id || ""),
                name: String(obj.name || "Untitled Folder"),
                modifiedTime: obj.modifiedTime ? String(obj.modifiedTime) : undefined,
            };
        });
    }
    catch (err) {
        state.driveError = err instanceof Error ? err.message : "Unable to list Drive folders.";
    }
    finally {
        state.driveFoldersLoading = false;
        pgBridge.renderDynamicPanels();
    }
}
export async function refreshDriveInbox() {
    const slot = getResolvedDriveSlot();
    if (!slot?.connected) {
        pgBridge.renderDynamicPanels();
        return;
    }
    state.driveLoading = true;
    state.driveError = "";
    pgBridge.renderDynamicPanels();
    try {
        const res = await callDriveProxy("drive_search_files", {
            q: state.driveSearchQuery,
            folderId: state.driveConfig.inboxFolderId || "",
            markdownOnly: true,
            pageSize: 24,
        });
        if (!res.ok) {
            state.driveError = res.error;
            return;
        }
        const rawFiles = Array.isArray(res.data.files) ? res.data.files : [];
        state.driveItems = rawFiles.map((f: unknown) => classifyDriveItem(f, state.driveConfig, state.driveConfig.inboxFolderName) as PlaygroundDriveItem);
        if (state.driveLinkedDoc) {
            const match = state.driveItems.find((item) => item.fileId === state.driveLinkedDoc?.fileId);
            if (match) {
                const conflict = detectDriveConflict({
                    linkedDoc: state.driveLinkedDoc,
                    remoteModifiedTime: match.modifiedTime,
                    remoteContentHash: match.contentHash,
                    remoteHeadRevisionId: match.headRevisionId,
                });
                state.driveConflictReason = conflict.hasConflict ? conflict.reason : "";
            }
        }
    }
    catch (err) {
        state.driveError = err instanceof Error ? err.message : "Failed to load Google Drive inbox.";
    }
    finally {
        state.driveLoading = false;
        pgBridge.renderDynamicPanels();
    }
}
export async function readDriveItemContent(item: PlaygroundDriveItem): Promise<string | null> {
    const res = await callDriveProxy("drive_read_file", {
        fileId: item.fileId,
        mimeType: item.mimeType,
    });
    if (!res.ok) {
        state.driveError = res.error;
        setBanner(res.error, "error");
        pgBridge.renderDynamicPanels();
        return null;
    }
    return String(res.data.content || "");
}
export function getLocalDriveSections(branchId: PlaygroundBranchId): PlaygroundDriveSections {
    return {
        systemInstruction: state.systemInstruction,
        prompt: state.prompt,
        output: branchId === "B" ? state.branchB.outputText : state.branchA.outputText,
    };
}
export function buildFallbackDriveItem(linked: PlaygroundDriveLinkedDoc): PlaygroundDriveItem {
    return {
        fileId: linked.fileId,
        name: linked.name,
        mimeType: linked.mimeType,
        modifiedTime: linked.modifiedTime,
        headRevisionId: linked.headRevisionId,
        webViewLink: linked.webViewLink,
        canEdit: linked.ownership === "app_created",
        isAppCreated: linked.ownership === "app_created",
        markerState: "draft",
        ownership: linked.ownership,
        contentHash: linked.contentHash,
    };
}
export async function fetchLinkedDriveMeta(linked: PlaygroundDriveLinkedDoc): Promise<PlaygroundDriveItem | null> {
    const metaRes = await callDriveProxy("drive_get_file_meta", {
        fileId: linked.fileId,
    });
    if (!metaRes.ok || !metaRes.data.file) {
        return state.driveItems.find((item) => item.fileId === linked.fileId) || null;
    }
    return classifyDriveItem(metaRes.data.file, state.driveConfig, state.driveConfig.inboxFolderName) as PlaygroundDriveItem;
}
export async function reloadLinkedDocFromDrive(linked: PlaygroundDriveLinkedDoc): Promise<void> {
    const freshMeta = (await fetchLinkedDriveMeta(linked)) || buildFallbackDriveItem(linked);
    await loadDriveItemIntoPlayground(freshMeta, linked.branchId || "A");
}
export function applyDriveSectionsPatch(sections: PlaygroundDriveSections, branchId: PlaygroundBranchId, summary: string, extraMeta?: PlaygroundDriveReplayMeta | null): boolean {
    flushPendingTextCommit();
    const baseSnap = captureSnapshot();
    const ops = buildDriveBridgeSnapshotOps({
        branchId,
        parsed: {
            systemInstruction: sections.systemInstruction,
            prompt: sections.prompt,
            output: sections.output,
            replayMeta: extraMeta ?? null,
        },
        allowEmpty: true,
    });
    if (ops.length === 0)
        return false;
    const res = applyJsonPatchWithLog({
        snapshot: baseSnap,
        currentRevision: state.patchRevision,
        baseRevision: state.patchRevision,
        rawOps: ops,
        actor: "system",
        summary,
        history: state.patchLog,
    });
    if (!res.ok || !res.entry)
        return false;
    hydrateFromSnapshot(res.nextSnapshot);
    const revoked = revokeStreamsForSnapshotDiff(baseSnap, res.nextSnapshot, "drive_merge");
    state.lastCommittedSnapshot = res.nextSnapshot;
    state.patchRevision = res.nextRevision;
    state.patchLog = [...state.patchLog.filter((e) => !e.undone), res.entry].slice(-MAX_PATCH_LOG_ENTRIES);
    state.redoStack = [];
    persistPatchLog();
    renderRevisionBadge();
    pgBridge.syncControlsToDom();
    recordDuetEvent("drive_queue", "human", summary);
    return revoked;
}
export async function inspectLinkedDriveDiff(opts: { silent?: boolean } = {}): Promise<PlaygroundDriveMergeResult | null> {
    const linked = state.driveLinkedDoc;
    if (!linked)
        return null;
    state.driveConflictChecking = true;
    if (!opts.silent)
        pgBridge.renderDynamicPanels();
    try {
        const freshItem = (await fetchLinkedDriveMeta(linked)) || buildFallbackDriveItem(linked);
        const remoteText = await readDriveItemContent(freshItem);
        if (remoteText === null)
            return null;
        const parsed = parseDriveMarkdownToPlayground(remoteText, freshItem.name);
        const conflict = detectDriveConflict({
            linkedDoc: linked,
            remoteModifiedTime: freshItem.modifiedTime || linked.modifiedTime,
            remoteContentHash: parsed.contentHash || freshItem.contentHash,
            remoteHeadRevisionId: freshItem.headRevisionId,
        });
        const branchId = linked.branchId || "A";
        const localSections = getLocalDriveSections(branchId);
        const remoteSections = {
            systemInstruction: parsed.systemInstruction,
            prompt: parsed.prompt,
            output: parsed.output,
        };
        const mergeResult = mergeDriveMarkdownThreeWay({
            base: linked.baseSections || null,
            local: localSections,
            remote: remoteSections,
        });
        state.driveConflictReason = conflict.hasConflict ? conflict.reason : "";
        state.driveConflictMerge = mergeResult;
        state.driveConflictRemoteParsed = parsed;
        state.driveConflictRemoteMeta = {
            fileId: freshItem.fileId,
            name: freshItem.name,
            mimeType: freshItem.mimeType,
            modifiedTime: freshItem.modifiedTime,
            headRevisionId: freshItem.headRevisionId,
            webViewLink: freshItem.webViewLink,
            contentHash: parsed.contentHash,
        };
        if (!opts.silent) {
            if (!mergeResult.hasAnyChanges) {
                setBanner(`"${linked.name}" is already in sync with Google Drive.`, "ok");
            }
            else if (mergeResult.hasConflicts) {
                setBanner(`Diff loaded for "${linked.name}": ${mergeResult.conflictFields.length} section conflict(s) need selection.`, "warn");
            }
            else {
                setBanner(`Diff loaded for "${linked.name}": ${mergeResult.autoMergedCount} section update(s) can auto-merge safely.`, "info");
            }
        }
        return mergeResult;
    }
    finally {
        state.driveConflictChecking = false;
        pgBridge.renderDynamicPanels();
    }
}
export function resolveDriveMergeSection(field: keyof PlaygroundDriveSections, choice: "local" | "remote"): void {
    const merge = state.driveConflictMerge;
    const linked = state.driveLinkedDoc;
    if (!merge || !linked)
        return;
    const branchId = linked.branchId || "A";
    const nextSections = merge.sections.map((sec) => {
        if (sec.field !== field)
            return sec;
        const chosen = choice === "local" ? sec.local : sec.remote;
        const status: PlaygroundDriveMergeResult["sections"][number]["status"] =
            choice === "local" ? "local_only" : "remote_only";
        return {
            ...sec,
            status,
            merged: chosen,
            diffLines: diffMarkdownLines(sec.local, sec.remote),
        };
    });
    const mergedSections = {
        systemInstruction: nextSections.find((s) => s.field === "systemInstruction")?.merged || "",
        prompt: nextSections.find((s) => s.field === "prompt")?.merged || "",
        output: nextSections.find((s) => s.field === "output")?.merged || "",
    };
    const conflictFields = nextSections.filter((s) => s.status === "conflict").map((s) => s.field);
    state.driveConflictMerge = {
        ...merge,
        sections: nextSections,
        mergedSections,
        conflictFields,
        hasConflicts: conflictFields.length > 0,
    };
    if (choice === "remote") {
        const chosen = nextSections.find((s) => s.field === field)?.remote || "";
        const curLocal = getLocalDriveSections(branchId);
        applyDriveSectionsPatch({ ...curLocal, [field]: chosen }, branchId, `Pulled Drive section "${field}" from ${linked.name}`);
    }
    pgBridge.renderDynamicPanels();
}
export function applyDriveAutoMerge() {
    const merge = state.driveConflictMerge;
    const linked = state.driveLinkedDoc;
    const remoteMeta = state.driveConflictRemoteMeta;
    const remoteParsed = state.driveConflictRemoteParsed;
    if (!merge || !linked)
        return;
    const branchId = linked.branchId || "A";
    const revoked = applyDriveSectionsPatch(merge.mergedSections, branchId, `3-way merged Drive markdown: ${linked.name}`, !merge.hasConflicts ? remoteParsed?.replayMeta : null);
    if (!merge.hasConflicts && remoteMeta && remoteParsed) {
        state.driveLinkedDoc = {
            ...linked,
            modifiedTime: remoteMeta.modifiedTime || linked.modifiedTime,
            headRevisionId: remoteMeta.headRevisionId || linked.headRevisionId,
            contentHash: remoteParsed.contentHash,
            webViewLink: remoteMeta.webViewLink || linked.webViewLink,
            baseSections: {
                systemInstruction: remoteParsed.systemInstruction,
                prompt: remoteParsed.prompt,
                output: remoteParsed.output,
            },
        };
        state.driveConflictReason = "";
        state.driveConflictMerge = null;
        state.driveConflictRemoteMeta = null;
        state.driveConflictRemoteParsed = null;
        persistDriveLinked();
        if (!revoked) {
            setBanner(`Auto-merged "${linked.name}" cleanly (Rev ${state.patchRevision}). Queue an update if you kept local edits.`, "ok");
        }
    }
    else if (!revoked) {
        setBanner(`Applied partial 3-way merge with conflict markers in "${linked.name}". Pick Local or Drive for conflicted sections.`, "warn");
    }
    pgBridge.renderDynamicPanels();
}
export async function previewDriveItem(item: PlaygroundDriveItem): Promise<void> {
    if (state.drivePreviewFileId === item.fileId) {
        state.drivePreviewFileId = null;
        state.drivePreviewText = "";
        pgBridge.renderDynamicPanels();
        return;
    }
    const text = await readDriveItemContent(item);
    if (text === null)
        return;
    const parsed = parseDriveMarkdownToPlayground(text, item.name);
    state.drivePreviewFileId = item.fileId;
    state.drivePreviewText = parsed.cleanMarkdown;
    pgBridge.renderDynamicPanels();
}
export async function loadDriveItemIntoPlayground(item: PlaygroundDriveItem, branchId: PlaygroundBranchId = "A"): Promise<void> {
    const text = await readDriveItemContent(item);
    if (text === null)
        return;
    const parsed = parseDriveMarkdownToPlayground(text, item.name);
    const ops = buildDriveBridgeSnapshotOps({ branchId, parsed });
    if (parsed.replayMeta?.model) {
        const validModel = (PLAYGROUND_MODELS as Array<{ id: string }>).some((m) => m.id === parsed.replayMeta?.model);
        if (validModel) {
            ops.push({
                op: "replace",
                path: `/branch${branchId}/model`,
                value: parsed.replayMeta.model,
            });
        }
    }
    if (parsed.replayMeta?.thinkingLevel) {
        const modelForBranch = String(parsed.replayMeta.model || (branchId === "A" ? state.branchA.model : state.branchB.model));
        const normThink = normalizeThinkingLevelForModel(modelForBranch, String(parsed.replayMeta.thinkingLevel));
        ops.push({
            op: "replace",
            path: `/branch${branchId}/thinkingLevel`,
            value: normThink,
        });
    }
    let revoked = false;
    if (ops.length > 0) {
        flushPendingTextCommit();
        const baseSnap = captureSnapshot();
        const res = applyJsonPatchWithLog({
            snapshot: baseSnap,
            currentRevision: state.patchRevision,
            baseRevision: state.patchRevision,
            rawOps: ops,
            actor: "system",
            summary: `Imported Drive note: ${item.name}`,
            history: state.patchLog,
        });
        if (res.ok && res.entry) {
            hydrateFromSnapshot(res.nextSnapshot);
            revoked = revokeStreamsForSnapshotDiff(baseSnap, res.nextSnapshot, "drive_import");
            state.lastCommittedSnapshot = res.nextSnapshot;
            state.patchRevision = res.nextRevision;
            state.patchLog = [...state.patchLog.filter((e) => !e.undone), res.entry].slice(-MAX_PATCH_LOG_ENTRIES);
            state.redoStack = [];
            persistPatchLog();
            renderRevisionBadge();
            pgBridge.syncControlsToDom();
            recordDuetEvent("drive_queue", "human", `Imported ${item.name}`);
        }
    }
    state.driveLinkedDoc = {
        fileId: item.fileId,
        name: item.name,
        mimeType: item.mimeType,
        modifiedTime: item.modifiedTime,
        headRevisionId: item.headRevisionId,
        contentHash: parsed.contentHash,
        ownership: item.ownership,
        webViewLink: item.webViewLink,
        branchId,
        baseSections: {
            systemInstruction: parsed.systemInstruction,
            prompt: parsed.prompt,
            output: parsed.output,
        },
    };
    state.driveConflictReason = "";
    state.driveConflictMerge = null;
    state.driveConflictRemoteMeta = null;
    state.driveConflictRemoteParsed = null;
    persistDriveLinked();
    if (!revoked) {
        setBanner(`Loaded "${item.name}" into Branch ${branchId} (Rev ${state.patchRevision}, undoable).`, "ok");
    }
    pgBridge.renderDynamicPanels();
}
export function queueBranchForAiKb(branchId: PlaygroundBranchId): void {
    const branch = branchId === "A" ? state.branchA : state.branchB;
    const activeChunks = getProcessedEvidence().activeChunks;
    const promptText = state.prompt.trim();
    const outputText = branch.outputText.trim();
    if (!promptText && !outputText) {
        setBanner(`Add a prompt or Branch ${branchId} output before queuing for ai-kb.`, "warn");
        return;
    }
    const titleSeed = promptText.split("\n")[0]?.trim() || `Playground Branch ${branchId}`;
    const title = titleSeed.slice(0, 72);
    const createdAt = new Date().toISOString();
    const prefixKey = computeCachePrefixKey({
        model: branch.model,
        systemInstruction: state.systemInstruction,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        evidenceIds: activeChunks.map((c) => c.id),
        evidenceVersions: activeChunks.map((c) => c.sourceVersion || ""),
        evidenceContents: activeChunks.map((c) => c.text),
    });
    const activeVer = retireState.activeByBranch[branchId];
    const markdownBody = serializePlaygroundRunToMarkdown({
        title,
        systemInstruction: state.systemInstruction,
        prompt: promptText,
        output: outputText,
        citations: activeChunks
            .filter((c) => Boolean(c.title))
            .map((c) => ({ title: c.title, url: c.url })),
        createdAt,
        includeReplayFooter: state.driveConfig.includeReplayFooter,
        replayMeta: {
            model: branch.model,
            thinkingLevel: branch.thinkingLevel,
            structuredOutput: state.structuredOutput,
            targetRecall: state.targetRecall,
            dimSteerAxes: { ...state.dimSteerAxes },
            prefixKey,
            sourceRevision: state.patchRevision,
            branchId,
            versionId: activeVer?.versionId,
        },
    });
    const contentHash = computeNormalizedContentHash(markdownBody);
    const dup = checkDuplicateDraft({
        contentHash,
        queueEntries: state.driveQueue,
        driveItems: state.driveItems,
    });
    const applyMarker = true;
    const targetFileName = buildBridgeFilename({
        title,
        createdAt,
        applyMarker,
        config: state.driveConfig,
    });
    const linked = state.driveLinkedDoc;
    const entry: PlaygroundDriveQueueEntry = {
        queueId: `drvq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        branchId,
        title,
        targetFileName,
        targetFolderId: state.driveConfig.inboxFolderId,
        applyMarker,
        markdownBody,
        contentHash,
        duplicateOfFileId: dup.isDuplicate ? dup.matchedId : null,
        duplicateOfName: dup.isDuplicate ? dup.matchedName : null,
        status: "pending",
        sourceRevision: state.patchRevision,
        linkedFileId: linked?.ownership === "app_created" ? linked.fileId : null,
        linkedCanEdit: linked?.ownership === "app_created",
        createdAt,
    };
    state.driveQueue = enqueueDraftEntry(state.driveQueue, entry);
    persistDriveQueue();
    state.activeInspectorTab = "drive";
    pgBridge.renderDynamicPanels();
    if (dup.isDuplicate) {
        setBanner(`Queued Branch ${branchId} draft, but content matches "${dup.matchedName}". Review before confirming write.`, "warn");
    }
    else {
        setBanner(`Queued Branch ${branchId} markdown for ai-kb. Review and confirm in Drive tab to write.`, "info");
    }
}
export function openDriveConfirmModal(queueId: string, mode: PlaygroundDriveConfirmMode): void {
    const entry = state.driveQueue.find((q) => q.queueId === queueId);
    const modal = domEl("pgDriveConfirmModal");
    if (!entry || !modal)
        return;
    state.driveConfirmQueueId = queueId;
    state.driveConfirmMode = mode === "update" && entry.linkedFileId && entry.linkedCanEdit ? "update" : "create";
    const badge = domEl("pgDriveConfirmActionBadge");
    if (badge) {
        badge.className = "pg-ver-pill";
        if (state.driveConfirmMode === "update") {
            badge.textContent = "Update App-Owned Draft";
            badge.classList.add("is-streaming");
        }
        else if (entry.applyMarker) {
            badge.textContent = "Create New Marked File";
            badge.classList.add("is-completed");
        }
        else {
            badge.textContent = "Create Unmarked Draft";
        }
    }
    const details = domEl("pgDriveConfirmDetails");
    if (details) {
        const folderLabel = state.driveConfig.inboxFolderName || state.driveConfig.inboxFolderId || "My Drive (root)";
        const markerLabel = entry.applyMarker
            ? `${state.driveConfig.triggerMarker} (${state.driveConfig.triggerMode} trigger active)`
            : "No marker (saved as draft only)";
        const rows = [
            ["Target File", entry.targetFileName],
            ["Folder", folderLabel],
            ["Apps Script", markerLabel],
            ["Content Hash", entry.contentHash],
            ["Source", `Branch ${entry.branchId} · Rev ${entry.sourceRevision}`],
        ];
        const nodes: HTMLElement[] = [];
        for (const [label, value] of rows) {
            nodes.push(makeEl("strong", "", label));
            nodes.push(makeEl("span", "", value));
        }
        details.replaceChildren(...nodes);
    }
    const dupBanner = domEl("pgDriveConfirmDupBanner");
    if (dupBanner) {
        if (entry.duplicateOfName) {
            dupBanner.textContent = `Duplicate check: normalized content matches "${entry.duplicateOfName}". Writing may trigger a duplicate ai-kb entry.`;
            dupBanner.classList.remove("hidden");
        }
        else {
            dupBanner.textContent = "";
            dupBanner.classList.add("hidden");
        }
    }
    const preview = domEl("pgDriveConfirmPreview");
    if (preview)
        preview.textContent = entry.markdownBody;
    const proceedBtn = domEl<HTMLButtonElement>("pgDriveConfirmProceedBtn");
    if (proceedBtn) {
        proceedBtn.disabled = state.driveWriting;
        proceedBtn.textContent =
            state.driveConfirmMode === "update" ? "Confirm & Update Draft" : "Confirm & Write to Drive";
    }
    modal.classList.remove("hidden");
}
export function closeDriveConfirmModal() {
    state.driveConfirmQueueId = null;
    domEl("pgDriveConfirmModal")?.classList.add("hidden");
}
export async function confirmAndWriteDriveEntry() {
    const queueId = state.driveConfirmQueueId;
    if (!queueId || state.driveWriting)
        return;
    const entry = state.driveQueue.find((q) => q.queueId === queueId);
    if (!entry) {
        closeDriveConfirmModal();
        return;
    }
    state.driveWriting = true;
    state.driveQueue = updateQueueEntry(state.driveQueue, queueId, { status: "writing", errorMessage: "" });
    const proceedBtn = domEl<HTMLButtonElement>("pgDriveConfirmProceedBtn");
    if (proceedBtn) {
        proceedBtn.disabled = true;
        proceedBtn.textContent = "Checking & Writing...";
    }
    try {
        const isUpdate = state.driveConfirmMode === "update" && Boolean(entry.linkedFileId);
        if (isUpdate && entry.linkedFileId && state.driveLinkedDoc && state.driveLinkedDoc.fileId === entry.linkedFileId) {
            const preflight = await fetchLinkedDriveMeta(state.driveLinkedDoc);
            if (preflight) {
                const preConflict = detectDriveConflict({
                    linkedDoc: state.driveLinkedDoc,
                    remoteModifiedTime: preflight.modifiedTime,
                    remoteContentHash: preflight.contentHash,
                    remoteHeadRevisionId: preflight.headRevisionId,
                });
                if (preConflict.hasConflict) {
                    state.driveQueue = updateQueueEntry(state.driveQueue, queueId, {
                        status: "conflict",
                        errorMessage: "Remote Drive file changed since last sync. Review Markdown diff before overwriting.",
                    });
                    state.driveConflictReason = preConflict.reason;
                    persistDriveQueue();
                    closeDriveConfirmModal();
                    state.activeInspectorTab = "drive";
                    setBanner(`Blocked stale overwrite on "${preflight.name}" — remote Drive revision changed. Review diff & merge first.`, "warn");
                    await inspectLinkedDriveDiff({ silent: true });
                    return;
                }
            }
        }
        const appProps = {
            aikbSource: "playground",
            aikbHash: entry.contentHash,
            aikbMarker: entry.applyMarker ? state.driveConfig.triggerMarker : "",
            aikbRev: String(entry.sourceRevision),
        };
        const res = await callDriveProxy(isUpdate ? "drive_update_note" : "drive_save_note", isUpdate
            ? {
                fileId: entry.linkedFileId,
                name: entry.targetFileName,
                content: entry.markdownBody,
                mimeType: "text/markdown",
                appProperties: appProps,
            }
            : {
                name: entry.targetFileName,
                content: entry.markdownBody,
                mimeType: "text/markdown",
                folderId: state.driveConfig.inboxFolderId || "",
                appProperties: appProps,
            }, true);
        if (!res.ok) {
            state.driveQueue = updateQueueEntry(state.driveQueue, queueId, {
                status: "failed",
                errorMessage: res.error,
            });
            persistDriveQueue();
            setBanner(res.error, "error");
            closeDriveConfirmModal();
            pgBridge.renderDynamicPanels();
            return;
        }
        const fileObj = ((res.data.file && typeof res.data.file === "object" ? res.data.file : {}) as Record<string, unknown>);
        const savedId = String(fileObj.id || entry.linkedFileId || "");
        const savedName = String(fileObj.name || entry.targetFileName);
        const savedTime = String(fileObj.modifiedTime || new Date().toISOString());
        const savedHeadRev = fileObj.headRevisionId ? String(fileObj.headRevisionId) : undefined;
        const savedLink = String(fileObj.webViewLink || "");
        const savedParsed = parseDriveMarkdownToPlayground(entry.markdownBody, savedName);
        state.driveQueue = updateQueueEntry(state.driveQueue, queueId, {
            status: "written",
            writtenFileId: savedId,
            writtenWebViewLink: savedLink,
            errorMessage: "",
        });
        state.driveLinkedDoc = {
            fileId: savedId,
            name: savedName,
            mimeType: "text/markdown",
            modifiedTime: savedTime,
            headRevisionId: savedHeadRev,
            contentHash: entry.contentHash,
            ownership: "app_created",
            webViewLink: savedLink || undefined,
            branchId: entry.branchId,
            baseSections: {
                systemInstruction: savedParsed.systemInstruction,
                prompt: savedParsed.prompt,
                output: savedParsed.output,
            },
        };
        state.driveConflictReason = "";
        state.driveConflictMerge = null;
        state.driveConflictRemoteMeta = null;
        state.driveConflictRemoteParsed = null;
        persistDriveQueue();
        persistDriveLinked();
        closeDriveConfirmModal();
        setBanner(entry.applyMarker
            ? `Saved "${savedName}" to Google Drive with "${state.driveConfig.triggerMarker}" marker for Apps Script.`
            : `Saved unmarked draft "${savedName}" to Google Drive.`, "ok");
        await refreshDriveInbox();
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to write markdown to Drive.";
        state.driveQueue = updateQueueEntry(state.driveQueue, queueId, {
            status: "failed",
            errorMessage: msg,
        });
        persistDriveQueue();
        setBanner(msg, "error");
        closeDriveConfirmModal();
    }
    finally {
        state.driveWriting = false;
        pgBridge.renderDynamicPanels();
    }
}
export function renderInspectorDrive(container: HTMLElement): void {
    const stack = makeEl("div", "pg-drive-stack");
    const slots = getDriveSlotStatuses();
    const activeSlot = getResolvedDriveSlot();
    const connected = Boolean(activeSlot?.connected);
    // 1. Header & Connection / Signed-Out Card
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "Shared Google Drive Bridge"));
    const badge = makeEl("span", `pg-drive-badge ${connected ? "is-triggered" : state.driveNeedsReauth ? "is-conflict" : "is-external"}`, connected ? "CONNECTED" : state.driveNeedsReauth ? "REAUTH" : "SIGNED OUT");
    head.appendChild(badge);
    stack.appendChild(head);
    if (!connected || state.driveNeedsReauth) {
        const card = makeEl("div", "pg-drive-connect-card");
        card.appendChild(makeEl("div", "pg-drive-connect-title", "Connect Google Drive to sync with Apps Script"));
        card.appendChild(makeEl("div", "meta", `Reuses your existing Drive permissions to browse AI Studio transcripts and save confirmed markdown drafts carrying your "${state.driveConfig.triggerMarker}" marker.`));
        if (state.driveError) {
            const errNote = makeEl("div", "pg-banner warn", state.driveError);
            card.appendChild(errNote);
        }
        const gsiBtn = makeEl("button", "pg-drive-gsi-btn");
        gsiBtn.type = "button";
        gsiBtn.disabled = state.driveConnecting;
        gsiBtn.appendChild(createGoogleIconSvg());
        gsiBtn.appendChild(document.createTextNode(state.driveConnecting ? "Connecting..." : "Sign in with Google"));
        gsiBtn.addEventListener("click", () => {
            void connectDriveAccount();
        });
        card.appendChild(gsiBtn);
        stack.appendChild(card);
    }
    else {
        const acctRow = makeEl("div", "pg-card-sm");
        const acctHead = makeEl("div", "pg-card-sm-head");
        acctHead.appendChild(makeEl("span", "", activeSlot?.email || activeSlot?.label || "Google Drive"));
        const refreshBtn = makeEl("button", "pg-mini-btn", state.driveLoading ? "Syncing..." : "Refresh Inbox");
        refreshBtn.type = "button";
        refreshBtn.disabled = state.driveLoading;
        refreshBtn.addEventListener("click", () => {
            void refreshDriveInbox();
        });
        acctHead.appendChild(refreshBtn);
        acctRow.appendChild(acctHead);
        if (slots.length > 1) {
            const slotSelect = makeEl("select", "pg-select");
            slotSelect.setAttribute("aria-label", "Workspace Google account slot");
            for (const s of slots) {
                const opt = document.createElement("option");
                opt.value = s.slot;
                opt.textContent = `${s.label}${s.connected ? (s.email ? ` (${s.email})` : " (Connected)") : " (Disconnected)"}`;
                if (s.slot === activeSlot?.slot)
                    opt.selected = true;
                slotSelect.appendChild(opt);
            }
            slotSelect.addEventListener("change", () => {
                state.driveConfig = normalizeDriveBridgeConfig({
                    ...state.driveConfig,
                    workspaceSlot: slotSelect.value,
                });
                persistDriveConfig();
                void refreshDriveInbox();
            });
            acctRow.appendChild(slotSelect);
        }
        stack.appendChild(acctRow);
    }
    // 2. Shared Convention Settings (always visible so user can configure before connecting)
    const convCard = makeEl("div", "pg-card-sm");
    convCard.appendChild(makeEl("div", "pg-section-title", "Shared Apps Script Convention"));
    const markerLabel = makeEl("label", "pg-label");
    markerLabel.appendChild(makeEl("span", "", "Trigger Marker"));
    const markerInput = makeEl("input", "pg-input");
    markerInput.type = "text";
    markerInput.value = state.driveConfig.triggerMarker;
    markerInput.placeholder = "append ai-kb";
    markerInput.addEventListener("change", () => {
        state.driveConfig = normalizeDriveBridgeConfig({
            ...state.driveConfig,
            triggerMarker: markerInput.value,
        });
        persistDriveConfig();
        state.driveItems = state.driveItems.map((item) => classifyDriveItem(item, state.driveConfig, state.driveConfig.inboxFolderName));
        pgBridge.renderDynamicPanels();
    });
    markerLabel.appendChild(markerInput);
    convCard.appendChild(markerLabel);
    const modeRow = makeEl("div", "pg-drive-filter-row");
    for (const mode of ["filename", "folder"] as const) {
        const btn = makeEl("button", `pg-mini-btn${state.driveConfig.triggerMode === mode ? " active" : ""}`, mode === "filename" ? "Filename Marker" : "Folder Marker");
        btn.type = "button";
        btn.addEventListener("click", () => {
            state.driveConfig = normalizeDriveBridgeConfig({
                ...state.driveConfig,
                triggerMode: mode,
            });
            persistDriveConfig();
            state.driveItems = state.driveItems.map((item) => classifyDriveItem(item, state.driveConfig, state.driveConfig.inboxFolderName));
            pgBridge.renderDynamicPanels();
        });
        modeRow.appendChild(btn);
    }
    convCard.appendChild(modeRow);
    const folderLabel = makeEl("label", "pg-label");
    folderLabel.appendChild(makeEl("span", "", "Inbox Folder (Optional)"));
    const folderRow = makeEl("div", "pg-picker-row");
    const folderInput = makeEl("input", "pg-input");
    folderInput.type = "text";
    folderInput.value = state.driveConfig.inboxFolderName;
    folderInput.placeholder = "Folder name or search...";
    folderInput.addEventListener("change", () => {
        state.driveConfig = normalizeDriveBridgeConfig({
            ...state.driveConfig,
            inboxFolderName: folderInput.value,
            inboxFolderId: folderInput.value.trim() ? state.driveConfig.inboxFolderId : "",
        });
        persistDriveConfig();
    });
    folderRow.appendChild(folderInput);
    const findFolderBtn = makeEl("button", "pg-mini-btn", state.driveFoldersLoading ? "..." : "Find");
    findFolderBtn.type = "button";
    findFolderBtn.disabled = !connected || state.driveFoldersLoading;
    findFolderBtn.addEventListener("click", () => {
        void refreshDriveFolders();
    });
    folderRow.appendChild(findFolderBtn);
    folderLabel.appendChild(folderRow);
    convCard.appendChild(folderLabel);
    if (state.driveFolders.length > 0) {
        const folderSelect = makeEl("select", "pg-select");
        folderSelect.setAttribute("aria-label", "Select Drive inbox folder");
        const rootOpt = document.createElement("option");
        rootOpt.value = "";
        rootOpt.textContent = "All Drive files (no folder filter)";
        folderSelect.appendChild(rootOpt);
        for (const fld of state.driveFolders) {
            const opt = document.createElement("option");
            opt.value = fld.id;
            opt.textContent = fld.name;
            if (fld.id === state.driveConfig.inboxFolderId)
                opt.selected = true;
            folderSelect.appendChild(opt);
        }
        folderSelect.addEventListener("change", () => {
            const chosen = state.driveFolders.find((f) => f.id === folderSelect.value);
            state.driveConfig = normalizeDriveBridgeConfig({
                ...state.driveConfig,
                inboxFolderId: chosen?.id || "",
                inboxFolderName: chosen?.name || "",
            });
            persistDriveConfig();
            void refreshDriveInbox();
        });
        convCard.appendChild(folderSelect);
    }
    const footerCheck = makeEl("label", "pg-drive-inline-check");
    const footerBox = document.createElement("input");
    footerBox.type = "checkbox";
    footerBox.checked = state.driveConfig.includeReplayFooter;
    footerBox.addEventListener("change", () => {
        state.driveConfig = normalizeDriveBridgeConfig({
            ...state.driveConfig,
            includeReplayFooter: footerBox.checked,
        });
        persistDriveConfig();
    });
    footerCheck.appendChild(footerBox);
    footerCheck.appendChild(document.createTextNode("Include hidden Playground replay footer"));
    convCard.appendChild(footerCheck);
    stack.appendChild(convCard);
    // 3. Linked Document, Two-Way Diff & Conflict Recovery
    if (state.driveLinkedDoc) {
        const linked = state.driveLinkedDoc;
        const branchId = linked.branchId || "A";
        const localSections = getLocalDriveSections(branchId);
        const baseSections = linked.baseSections;
        const hasLocalEdits = Boolean(baseSections &&
            (baseSections.systemInstruction.trim() !== localSections.systemInstruction.trim() ||
                baseSections.prompt.trim() !== localSections.prompt.trim() ||
                baseSections.output.trim() !== localSections.output.trim()));
        const linkCard = makeEl("div", "pg-card-sm");
        const lh = makeEl("div", "pg-card-sm-head");
        lh.appendChild(makeEl("span", "", `Linked: ${linked.name}`));
        const badgeClass = state.driveConflictReason
            ? "is-conflict"
            : hasLocalEdits
                ? "is-pending"
                : linked.ownership === "app_created"
                    ? "is-triggered"
                    : "is-draft";
        const badgeLabel = state.driveConflictReason
            ? "MODIFIED IN DRIVE"
            : hasLocalEdits
                ? "LOCAL EDITS"
                : linked.ownership === "app_created"
                    ? "IN SYNC"
                    : "EXTERNAL";
        lh.appendChild(makeEl("span", `pg-drive-badge ${badgeClass}`, badgeLabel));
        linkCard.appendChild(lh);
        const metaParts = [
            `Branch ${branchId}`,
            linked.contentHash,
            linked.modifiedTime ? formatRelativeDriveTime(linked.modifiedTime) : "",
        ].filter(Boolean);
        if (metaParts.length > 0) {
            linkCard.appendChild(makeEl("div", "meta tabular", metaParts.join(" · ")));
        }
        const linkActions = makeEl("div", "pg-drive-card-actions");
        const compareBtn = makeEl("button", "pg-mini-btn", state.driveConflictChecking ? "Comparing..." : "Compare / Pull");
        compareBtn.type = "button";
        compareBtn.disabled = !connected || state.driveConflictChecking;
        compareBtn.addEventListener("click", () => {
            void inspectLinkedDriveDiff();
        });
        const queueLinkedBtn = makeEl("button", "pg-mini-btn", linked.ownership === "app_created" ? "Queue Update" : "Queue Copy");
        queueLinkedBtn.type = "button";
        queueLinkedBtn.addEventListener("click", () => {
            queueBranchForAiKb(branchId);
        });
        const unlinkBtn = makeEl("button", "pg-mini-btn", "Unlink");
        unlinkBtn.type = "button";
        unlinkBtn.addEventListener("click", () => {
            state.driveLinkedDoc = null;
            state.driveConflictReason = "";
            state.driveConflictMerge = null;
            state.driveConflictRemoteMeta = null;
            state.driveConflictRemoteParsed = null;
            persistDriveLinked();
            pgBridge.renderDynamicPanels();
        });
        linkActions.append(compareBtn, queueLinkedBtn, unlinkBtn);
        const safeLinkedUrl = sanitizeSafeUrl(linked.webViewLink);
        if (safeLinkedUrl) {
            const openExt = makeEl("a", "pg-drive-link", "Drive ↗");
            openExt.href = safeLinkedUrl;
            openExt.target = "_blank";
            openExt.rel = "noopener noreferrer";
            linkActions.appendChild(openExt);
        }
        linkCard.appendChild(linkActions);
        if (state.driveConflictReason || state.driveConflictMerge) {
            if (state.driveConflictReason) {
                linkCard.appendChild(makeEl("div", "pg-banner warn", `Remote Drive change (${state.driveConflictReason.replace(/_/g, " ")}). Compare sections below before updating.`));
            }
            const merge = state.driveConflictMerge;
            if (merge) {
                const changedSections = merge.sections.filter((s) => s.status !== "same");
                if (changedSections.length === 0) {
                    linkCard.appendChild(makeEl("div", "meta", "Markdown content matches Google Drive cleanly."));
                }
                else {
                    const diffContainer = makeEl("div", "pg-drive-diff-stack");
                    for (const sec of changedSections) {
                        const secBox = makeEl("div", "pg-drive-diff-section");
                        const secHead = makeEl("div", "pg-card-sm-head");
                        secHead.appendChild(makeEl("span", "", sec.label));
                        const statusText = sec.status === "conflict"
                            ? "CONFLICT"
                            : sec.status === "auto_merged"
                                ? "AUTO-MERGE"
                                : sec.status === "remote_only"
                                    ? "DRIVE UPDATE"
                                    : "LOCAL EDIT";
                        const statusCls = sec.status === "conflict"
                            ? "is-conflict"
                            : sec.status === "auto_merged" || sec.status === "remote_only"
                                ? "is-triggered"
                                : "is-pending";
                        secHead.appendChild(makeEl("span", `pg-drive-badge ${statusCls}`, statusText));
                        secBox.appendChild(secHead);
                        const diffLinesBox = makeEl("div", "pg-drive-diff-box");
                        const visibleLines = sec.diffLines.filter((d) => d.type !== "same").slice(0, 14);
                        const linesToRender = visibleLines.length > 0 ? visibleLines : sec.diffLines.slice(0, 8);
                        for (const op of linesToRender) {
                            const prefix = op.type === "add" ? "+ " : op.type === "del" ? "- " : "  ";
                            diffLinesBox.appendChild(makeEl("div", `pg-drive-diff-line is-${op.type}`, `${prefix}${op.line || "(blank)"}`));
                        }
                        if (sec.diffLines.filter((d) => d.type !== "same").length > 14) {
                            diffLinesBox.appendChild(makeEl("div", "pg-drive-diff-line is-same", "... more lines changed"));
                        }
                        secBox.appendChild(diffLinesBox);
                        if (sec.status === "conflict") {
                            const pickRow = makeEl("div", "pg-drive-card-actions");
                            const useLocalBtn = makeEl("button", "pg-mini-btn", "Keep Local");
                            useLocalBtn.type = "button";
                            useLocalBtn.addEventListener("click", () => {
                                resolveDriveMergeSection(sec.field, "local");
                            });
                            const useRemoteBtn = makeEl("button", "pg-mini-btn active", "Take Drive");
                            useRemoteBtn.type = "button";
                            useRemoteBtn.addEventListener("click", () => {
                                resolveDriveMergeSection(sec.field, "remote");
                            });
                            pickRow.append(useLocalBtn, useRemoteBtn);
                            secBox.appendChild(pickRow);
                        }
                        diffContainer.appendChild(secBox);
                    }
                    linkCard.appendChild(diffContainer);
                }
            }
            const actRow = makeEl("div", "pg-drive-card-actions");
            if (merge && merge.hasAnyChanges) {
                const mergeBtn = makeEl("button", "pg-mini-btn active", merge.hasConflicts ? "Insert Conflict Merge" : "Auto-Merge Safe Changes");
                mergeBtn.type = "button";
                mergeBtn.addEventListener("click", () => {
                    applyDriveAutoMerge();
                });
                actRow.appendChild(mergeBtn);
            }
            const reloadBtn = makeEl("button", "pg-mini-btn", "Reload from Drive");
            reloadBtn.type = "button";
            reloadBtn.disabled = !connected;
            reloadBtn.addEventListener("click", () => {
                void reloadLinkedDocFromDrive(linked);
            });
            const copyBtn = makeEl("button", "pg-mini-btn", "Save as New Copy");
            copyBtn.type = "button";
            copyBtn.addEventListener("click", () => {
                queueBranchForAiKb(branchId);
            });
            const keepBtn = makeEl("button", "pg-mini-btn", "Dismiss");
            keepBtn.type = "button";
            keepBtn.addEventListener("click", () => {
                state.driveConflictReason = "";
                state.driveConflictMerge = null;
                pgBridge.renderDynamicPanels();
            });
            actRow.append(reloadBtn, copyBtn, keepBtn);
            linkCard.appendChild(actRow);
        }
        stack.appendChild(linkCard);
    }
    // 4. Pending Append Queue (always accessible, even before signing in!)
    const queueHead = makeEl("div", "pg-section-head");
    const pendingCount = state.driveQueue.filter((q) => q.status === "pending").length;
    queueHead.appendChild(makeEl("span", "pg-section-title", `Append Queue (${pendingCount} pending)`));
    const quickQueueBtn = makeEl("button", "pg-mini-btn", "+ Queue A");
    quickQueueBtn.type = "button";
    quickQueueBtn.addEventListener("click", () => {
        queueBranchForAiKb("A");
    });
    queueHead.appendChild(quickQueueBtn);
    stack.appendChild(queueHead);
    if (state.driveQueue.length === 0) {
        stack.appendChild(makeEl("div", "meta", 'No queued drafts yet. Click "Queue for ai-kb" on Branch A or B to stage clean markdown before confirming Drive write.'));
    }
    else {
        const qList = makeEl("div", "pg-drive-list");
        for (const entry of state.driveQueue) {
            const card = makeEl("div", "pg-card-sm");
            const ch = makeEl("div", "pg-card-sm-head");
            ch.appendChild(makeEl("span", "", `Branch ${entry.branchId} · ${entry.contentHash}`));
            ch.appendChild(makeEl("span", `pg-drive-badge is-${entry.status}`, entry.status.toUpperCase()));
            card.appendChild(ch);
            const fnInput = makeEl("input", "pg-input pg-textarea-mono");
            fnInput.type = "text";
            fnInput.value = entry.targetFileName;
            fnInput.disabled = entry.status === "written" || entry.status === "writing";
            fnInput.setAttribute("aria-label", "Target Drive filename");
            fnInput.addEventListener("change", () => {
                state.driveQueue = updateQueueEntry(state.driveQueue, entry.queueId, {
                    targetFileName: fnInput.value.trim() || entry.targetFileName,
                });
                persistDriveQueue();
            });
            card.appendChild(fnInput);
            const markerCheck = makeEl("label", "pg-drive-inline-check");
            const box = document.createElement("input");
            box.type = "checkbox";
            box.checked = entry.applyMarker;
            box.disabled = entry.status === "written" || entry.status === "writing";
            box.addEventListener("change", () => {
                const nextName = buildBridgeFilename({
                    title: entry.title,
                    createdAt: entry.createdAt,
                    applyMarker: box.checked,
                    config: state.driveConfig,
                });
                state.driveQueue = updateQueueEntry(state.driveQueue, entry.queueId, {
                    applyMarker: box.checked,
                    targetFileName: nextName,
                });
                persistDriveQueue();
                pgBridge.renderDynamicPanels();
            });
            markerCheck.appendChild(box);
            markerCheck.appendChild(document.createTextNode(`Apply "${state.driveConfig.triggerMarker}" trigger marker`));
            card.appendChild(markerCheck);
            if (entry.duplicateOfName) {
                card.appendChild(makeEl("div", "meta", `Matches existing content: "${entry.duplicateOfName}"`));
            }
            if (entry.errorMessage) {
                card.appendChild(makeEl("div", "meta", entry.errorMessage));
            }
            const actions = makeEl("div", "pg-drive-card-actions");
            if (entry.status !== "written") {
                const confirmBtn = makeEl("button", "pg-mini-btn active", "Confirm & Write to Drive");
                confirmBtn.type = "button";
                confirmBtn.disabled = !connected || state.driveWriting;
                confirmBtn.addEventListener("click", () => {
                    openDriveConfirmModal(entry.queueId, "create");
                });
                actions.appendChild(confirmBtn);
                if (entry.linkedFileId && entry.linkedCanEdit) {
                    const updBtn = makeEl("button", "pg-mini-btn", "Update Linked Draft");
                    updBtn.type = "button";
                    updBtn.disabled = !connected || state.driveWriting;
                    updBtn.addEventListener("click", () => {
                        openDriveConfirmModal(entry.queueId, "update");
                    });
                    actions.appendChild(updBtn);
                }
            }
            else if (entry.writtenWebViewLink) {
                const safeWrittenUrl = sanitizeSafeUrl(entry.writtenWebViewLink);
                if (safeWrittenUrl) {
                    const link = makeEl("a", "pg-drive-link", "Open in Google Drive");
                    link.href = safeWrittenUrl;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    actions.appendChild(link);
                }
            }
            const removeBtn = makeEl("button", "pg-mini-btn", "Discard");
            removeBtn.type = "button";
            removeBtn.addEventListener("click", () => {
                state.driveQueue = removeQueueEntry(state.driveQueue, entry.queueId);
                persistDriveQueue();
                pgBridge.renderDynamicPanels();
            });
            actions.appendChild(removeBtn);
            card.appendChild(actions);
            qList.appendChild(card);
        }
        stack.appendChild(qList);
    }
    // 5. Drive Inbox Browser (live Drive items only — never mocked)
    if (connected && !state.driveNeedsReauth) {
        const inboxHead = makeEl("div", "pg-section-head");
        inboxHead.appendChild(makeEl("span", "pg-section-title", "Drive Transcript Inbox"));
        stack.appendChild(inboxHead);
        const searchInput = makeEl("input", "pg-input");
        searchInput.type = "search";
        searchInput.value = state.driveSearchQuery;
        searchInput.placeholder = "Filter Drive files...";
        searchInput.addEventListener("change", () => {
            state.driveSearchQuery = searchInput.value.trim();
            void refreshDriveInbox();
        });
        stack.appendChild(searchInput);
        const filterRow = makeEl("div", "pg-drive-filter-row");
        const filters: Array<{ id: PlaygroundDriveFilter; label: string }> = [
            { id: "all", label: "All" },
            { id: "triggered", label: "Marked" },
            { id: "drafts", label: "App Drafts" },
        ];
        for (const f of filters) {
            const btn = makeEl("button", `pg-mini-btn${state.driveFilter === f.id ? " active" : ""}`, f.label);
            btn.type = "button";
            btn.addEventListener("click", () => {
                state.driveFilter = f.id;
                pgBridge.renderDynamicPanels();
            });
            filterRow.appendChild(btn);
        }
        stack.appendChild(filterRow);
        if (state.driveError) {
            stack.appendChild(makeEl("div", "pg-banner warn", state.driveError));
        }
        if (state.driveLoading) {
            const skel = makeEl("div", "pg-drive-list");
            skel.append(makeEl("div", "pg-drive-skeleton"), makeEl("div", "pg-drive-skeleton"));
            stack.appendChild(skel);
        }
        else {
            const visible = state.driveItems.filter((item) => {
                if (state.driveFilter === "triggered")
                    return item.markerState === "triggered";
                if (state.driveFilter === "drafts")
                    return item.ownership === "app_created";
                return true;
            });
            if (visible.length === 0) {
                stack.appendChild(makeEl("div", "meta", "No matching markdown or Google Doc transcripts found in this inbox."));
            }
            else {
                const list = makeEl("div", "pg-drive-list");
                for (const item of visible) {
                    const card = makeEl("div", "pg-card-sm");
                    const ch = makeEl("div", "pg-card-sm-head");
                    ch.appendChild(makeEl("span", "", item.name));
                    ch.appendChild(makeEl("span", `pg-drive-badge is-${item.markerState}`, item.markerState === "triggered"
                        ? "TRIGGERED"
                        : item.markerState === "draft"
                            ? "DRAFT"
                            : "EXTERNAL"));
                    card.appendChild(ch);
                    card.appendChild(makeEl("div", "meta tabular", `${formatRelativeDriveTime(item.modifiedTime)} · ${item.ownership === "app_created" ? "App-owned" : "Read-only"}`));
                    const actions = makeEl("div", "pg-drive-card-actions");
                    const prevBtn = makeEl("button", "pg-mini-btn", state.drivePreviewFileId === item.fileId ? "Hide" : "Preview");
                    prevBtn.type = "button";
                    prevBtn.addEventListener("click", () => {
                        void previewDriveItem(item);
                    });
                    const loadABtn = makeEl("button", "pg-mini-btn", "Load → A");
                    loadABtn.type = "button";
                    loadABtn.addEventListener("click", () => {
                        void loadDriveItemIntoPlayground(item, "A");
                    });
                    const loadBBtn = makeEl("button", "pg-mini-btn", "Load → B");
                    loadBBtn.type = "button";
                    loadBBtn.addEventListener("click", () => {
                        void loadDriveItemIntoPlayground(item, "B");
                    });
                    actions.append(prevBtn, loadABtn, loadBBtn);
                    const safeItemUrl = sanitizeSafeUrl(item.webViewLink);
                    if (safeItemUrl) {
                        const extLink = makeEl("a", "pg-drive-link", "Drive ↗");
                        extLink.href = safeItemUrl;
                        extLink.target = "_blank";
                        extLink.rel = "noopener noreferrer";
                        actions.appendChild(extLink);
                    }
                    card.appendChild(actions);
                    if (state.drivePreviewFileId === item.fileId && state.drivePreviewText) {
                        card.appendChild(makeEl("pre", "pg-code-pre pg-drive-preview-box", state.drivePreviewText));
                    }
                    list.appendChild(card);
                }
                stack.appendChild(list);
            }
        }
    }
    container.replaceChildren(stack);
}
