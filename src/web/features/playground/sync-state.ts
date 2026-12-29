import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, } from "../../../research/studio/playground-core.js";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, } from "../../../research/studio/playground-patch.js";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../../research/studio/playground-retire.js";
import { buildWorkspaceTokenHeader, connectWorkspaceSlot, getWorkspaceSlotStatuses, markLocalSlotExpired, subscribeWorkspaceAuthChanges, } from "../../../research/workspace/firebase-workspace-auth.js";
import { MCP_WEB_SINGLE_TOOL_NAME, buildBidirectionalContextBlock, buildMcpWebBridgeSnippet, computeDuetSteeringSummary, createDuetContextLoop, dismissDuetModule, executeMcpWebToolCall, mapDimSteerAxisToDuetKind, recordDuetSignal, registerMcpDuetModule, sanitizeDuetContextLoop, synthesizeDuetModules, } from "../../../research/studio/playground-mcp-web.js";
import { DEFAULT_DIMSTEER_AXES, DIMSTEER_AXIS_SPECS, compileDimSteerPeemPrompt, countActiveAxisSteers, describeAxisState, diffPlaygroundBranches, normalizeDimSteerAxes, } from "../../../research/studio/playground-dimsteer.js";
import { DATA, safeGet, safeSet, selectedExtraUrls, selectedPacks } from "../../core/state.js";
import { copyText, domEl, refreshAllHorizontalScrollFades } from "../../core/helpers.js";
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
  type PlaygroundBannerKind,
  type PlaygroundBranchState,
  type PlaygroundCacheWeaverResult,
  type PlaygroundConformalResult,
  type PlaygroundDuetModule,
  type PlaygroundEvidenceItem,
  type PlaygroundMcpWebRequest,
  type PlaygroundPatchActor,
  type PlaygroundPatchApplyResult,
  type PlaygroundPatchLogEntry,
  type PlaygroundPatchOp,
  type PlaygroundSnapshot,
} from "./state.js";

let pendingTextCommitTimer: number | null = null;
let pendingTextCommitSummary = "Edited prompt text";
let mcpWebSyncTimer: number | null = null;
let mcpWebPollTimer: number | null = null;
let mcpWebSyncInFlight = false;
let mcpWebResyncQueued = false;
let mcpWebResyncForce = false;

export function getSourceVersion(): string {
    return String(DATA?.build_id || DATA?.built || "dev-v1");
}
export function buildAvailableEvidenceCatalog(): PlaygroundEvidenceItem[] {
    const catalog: PlaygroundEvidenceItem[] = [];
    const sv = getSourceVersion();
    const audioTracks: Array<Record<string, unknown>> = Array.isArray(DATA?.audio?.tracks)
        ? DATA.audio.tracks
        : [];
    for (const track of audioTracks.slice(0, 4)) {
        const id = String(track.id || "").trim();
        const transcriptText = Array.isArray(track.transcript) ? track.transcript.join(" ") : "";
        if (!id || !transcriptText)
            continue;
        catalog.push({
            id,
            title: String(track.title || track.label || id),
            subject: String(track.label || "Audio Transcript"),
            text: transcriptText.slice(0, 1200),
            url: String(track.raw_url || ""),
            sourceVersion: sv,
            tokensEst: estimateTokens(transcriptText.slice(0, 1200)),
        });
    }
    const scenarios: Array<Record<string, unknown>> = Array.isArray(DATA?.interview_scenarios)
        ? DATA.interview_scenarios
        : [];
    for (const sc of scenarios.slice(0, 4)) {
        const id = String(sc.id || "").trim();
        const text = `${String(sc.prompt || "")} ${String(sc.sample_opener || "")}`.trim();
        if (!id || !text)
            continue;
        catalog.push({
            id,
            title: String(sc.title || id),
            subject: String(sc.category || "Interview"),
            text: text.slice(0, 1000),
            sourceVersion: sv,
            tokensEst: estimateTokens(text),
        });
    }
    const packs: Array<Record<string, unknown>> = Array.isArray(DATA?.packs) ? DATA.packs : [];
    for (const pack of packs.slice(0, 48)) {
        const id = String(pack.name || "").trim();
        if (!id)
            continue;
        const titles = Array.isArray(pack.file_titles) ? pack.file_titles.slice(0, 6).join("; ") : "";
        const text = `${String(pack.title || id)}. Topics covered: ${titles || String(pack.subject_label || "General")}.`;
        catalog.push({
            id,
            title: String(pack.title || id),
            subject: String(pack.subject_label || pack.subject || "Pack"),
            text: text.slice(0, 1000),
            url: Array.isArray(pack.urls) && pack.urls[0] ? String(pack.urls[0]) : undefined,
            sourceVersion: sv,
            tokensEst: estimateTokens(text),
        });
    }
    // Always include concise curated anchor chunks so template grounding works cleanly out of the box.
    if (!catalog.some((c) => c.id === "distilled-all")) {
        catalog.unshift({
            id: "distilled-all",
            title: "SBI PO Core Trap Rules (Distilled)",
            subject: "Distilled",
            text: "Numerical compound modifiers before nouns never take plural forms (three-year window). Linking verbs such as remained require adjective complements (skeptical). In Data Sufficiency radical expressions, always test zero as a valid non-negative edge value before declaring insufficiency.",
            sourceVersion: sv,
            tokensEst: 62,
        });
    }
    else {
        const existing = catalog.find((c) => c.id === "distilled-all");
        if (existing) {
            existing.text = `${existing.text} Numerical compound modifiers before nouns never take plural forms (three-year window). Linking verbs such as remained take adjective complements (skeptical). In Data Sufficiency radical expressions, test zero before ruling statement insufficient.`;
            existing.tokensEst = estimateTokens(existing.text);
        }
    }
    return catalog;
}
export function loadStoredJson<T>(key: string, fallback: T): T {
    const raw = safeGet(key, "");
    if (!raw)
        return fallback;
    try {
        return JSON.parse(raw) as T;
    }
    catch (err) {
        console.warn(`[playground] Failed to parse ${key}:`, err);
        return fallback;
    }
}
export function persistPresets() {
    safeSet(PLAYGROUND_PRESETS_KEY, JSON.stringify(state.presets));
}
export function persistCacheEntry() {
    if (!state.lastCacheEntry)
        return;
    safeSet(PLAYGROUND_CACHE_KEY, JSON.stringify(state.lastCacheEntry));
}
export function persistRecentSequences() {
    safeSet(PLAYGROUND_SEQ_KEY, JSON.stringify(state.recentSequences.slice(-8)));
}
export function persistDuetLoop() {
    safeSet(PLAYGROUND_DUET_LOOP_KEY, JSON.stringify(state.duetLoop));
}
export function captureSnapshot(): PlaygroundSnapshot {
    return cloneSnapshot({
        systemInstruction: state.systemInstruction,
        prompt: state.prompt,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        targetRecall: state.targetRecall,
        useCacheWeaver: state.useCacheWeaver,
        seedText: state.seedText,
        splitEnabled: state.splitEnabled,
        evidenceIds: state.evidence.map((e) => e.id),
        rubricFocus: [...state.rubricFocus],
        dimSteerAxes: normalizeDimSteerAxes(state.dimSteerAxes),
        branchA: {
            model: state.branchA.model,
            thinkingLevel: state.branchA.thinkingLevel,
            outputText: state.branchA.outputText,
        },
        branchB: {
            model: state.branchB.model,
            thinkingLevel: state.branchB.thinkingLevel,
            outputText: state.branchB.outputText,
        },
    });
}
export function buildMcpKnowledgePackCatalog() {
    const attachedIds = new Set(state.evidence.map((e) => e.id));
    return buildAvailableEvidenceCatalog().map((chunk) => ({
        id: chunk.id,
        title: chunk.title,
        subject: chunk.subject,
        tokensEst: chunk.tokensEst,
        attached: attachedIds.has(chunk.id),
    }));
}
export function buildLiveBidirectionalContext() {
    const recentEdits = state.patchLog
        .filter((entry) => !entry.undone)
        .slice(-5)
        .reverse()
        .map((entry) => ({
        revision: entry.revision,
        actor: entry.actor,
        summary: entry.summary,
        paths: entry.ops.map((o) => o.path).slice(0, 6),
    }));
    const recentSignals = state.duetLoop.signals.slice(0, 6).map((sig) => ({
        kind: sig.kind,
        actor: sig.actor,
        detail: sig.detail,
    }));
    return {
        revision: state.patchRevision,
        steering: computeDuetSteeringSummary(state.duetLoop),
        recentEdits,
        recentSignals,
    };
}
export function hydrateFromSnapshot(snap: PlaygroundSnapshot): void {
    const clean = cloneSnapshot(snap) as PlaygroundSnapshot;
    state.systemInstruction = clean.systemInstruction;
    state.prompt = clean.prompt;
    state.structuredOutput = clean.structuredOutput;
    state.jsonSchemaText = clean.jsonSchemaText;
    state.targetRecall = clean.targetRecall;
    state.useCacheWeaver = clean.useCacheWeaver;
    state.seedText = clean.seedText;
    state.splitEnabled = clean.splitEnabled;
    state.rubricFocus = [...clean.rubricFocus];
    state.dimSteerAxes = normalizeDimSteerAxes(clean.dimSteerAxes);
    pgBridge.persistDimSteerAxes();
    const catalog = buildAvailableEvidenceCatalog();
    const nextEvidence: PlaygroundEvidenceItem[] = [];
    for (const id of clean.evidenceIds) {
        const existing = state.evidence.find((e) => e.id === id) ?? catalog.find((c) => c.id === id);
        if (existing) {
            nextEvidence.push(existing);
        }
        else {
            nextEvidence.push({
                id,
                title: id,
                subject: "KB",
                text: `Referenced evidence chunk: ${id}`,
                sourceVersion: getSourceVersion(),
                tokensEst: estimateTokens(id),
            });
        }
    }
    state.evidence = nextEvidence;
    state.branchA.model = clean.branchA.model;
    state.branchA.thinkingLevel = normalizeThinkingLevelForModel(clean.branchA.model, clean.branchA.thinkingLevel);
    if (state.branchA.outputText !== clean.branchA.outputText) {
        state.branchA.outputText = clean.branchA.outputText;
        state.branchA.outputTokensEst = estimateTokens(clean.branchA.outputText);
        state.branchA.lastLivePeem = null;
    }
    state.branchB.model = clean.branchB.model;
    state.branchB.thinkingLevel = normalizeThinkingLevelForModel(clean.branchB.model, clean.branchB.thinkingLevel);
    if (state.branchB.outputText !== clean.branchB.outputText) {
        state.branchB.outputText = clean.branchB.outputText;
        state.branchB.outputTokensEst = estimateTokens(clean.branchB.outputText);
        state.branchB.lastLivePeem = null;
    }
}
export function persistPatchLog() {
    const payload = {
        baseline: state.baselineSnapshot,
        revision: state.patchRevision,
        conflictCount: state.patchConflictCount,
        entries: state.patchLog.slice(-MAX_PATCH_LOG_ENTRIES),
    };
    safeSet(PLAYGROUND_PATCH_LOG_KEY, JSON.stringify(payload));
}
export function clearPendingTextCommit() {
    if (pendingTextCommitTimer !== null) {
        window.clearTimeout(pendingTextCommitTimer);
        pendingTextCommitTimer = null;
    }
}
export function renderRevisionBadge() {
    const badge = domEl("pgRevBadge");
    if (badge)
        badge.textContent = `Rev ${state.patchRevision}`;
    const undoBtn = domEl<HTMLButtonElement>("pgUndoBtn");
    if (undoBtn) {
        undoBtn.disabled = !state.patchLog.some((e) => !e.undone);
    }
    const redoBtn = domEl<HTMLButtonElement>("pgRedoBtn");
    if (redoBtn) {
        redoBtn.disabled = state.redoStack.length === 0;
    }
}
export function commitStateDelta(actor: PlaygroundPatchActor, summary: string): boolean {
    clearPendingTextCommit();
    if (!state.baselineSnapshot || !state.lastCommittedSnapshot) {
        const snap = captureSnapshot();
        state.baselineSnapshot = snap;
        state.lastCommittedSnapshot = snap;
        renderRevisionBadge();
        return false;
    }
    const nextSnap = captureSnapshot();
    const diffOps = createSnapshotDiffOps(state.lastCommittedSnapshot as unknown as Parameters<typeof createSnapshotDiffOps>[0], nextSnap as unknown as Parameters<typeof createSnapshotDiffOps>[1]);
    if (diffOps.length === 0)
        return false;
    const res = applyJsonPatchWithLog({
        snapshot: state.lastCommittedSnapshot,
        currentRevision: state.patchRevision,
        baseRevision: state.patchRevision,
        rawOps: diffOps,
        actor,
        summary,
        history: state.patchLog,
    });
    if (!res.ok || !res.entry)
        return false;
    state.lastCommittedSnapshot = res.nextSnapshot;
    state.patchRevision = res.nextRevision;
    state.patchLog = state.patchLog.filter((e) => !e.undone);
    state.patchLog.push(res.entry);
    if (state.patchLog.length > MAX_PATCH_LOG_ENTRIES) {
        state.patchLog = state.patchLog.slice(-MAX_PATCH_LOG_ENTRIES);
    }
    state.redoStack = [];
    persistPatchLog();
    renderRevisionBadge();
    recordDuetFromSummary(actor === "user" ? "human" : "agent", summary);
    scheduleMcpWebSync(false);
    return true;
}
export function recordDuetEvent(kind: string, actor: "human" | "agent", detail: string): void {
    state.duetLoop = recordDuetSignal(state.duetLoop, {
        kind: kind as Parameters<typeof recordDuetSignal>[1]["kind"],
        actor,
        detail,
    });
    persistDuetLoop();
    scheduleMcpWebSync(false, 450);
}
export function recordDuetFromSummary(actor: "human" | "agent", summary: string): void {
    const s = summary.toLowerCase();
    let kind = "prompt_edit";
    if (s.includes("recall") || s.includes("citation strictness"))
        kind = "recall_tune";
    else if (s.includes("system") || s.includes("evidence") || s.includes("cacheweaver") || s.includes("prefix"))
        kind = "prefix_edit";
    else if (s.includes("model"))
        kind = "model_switch";
    else if (s.includes("thinking"))
        kind = "thinking_change";
    else if (s.includes("structured") || s.includes("schema") || s.includes("json"))
        kind = "schema_toggle";
    else if (s.includes("undo") || s.includes("revert"))
        kind = "patch_undo";
    else if (s.includes("drive"))
        kind = "drive_queue";
    recordDuetEvent(kind, actor, summary);
}
export function applyDuetTaskModule(mod: PlaygroundDuetModule): void {
    if (mod.actionType === "patch" && Array.isArray(mod.patchOps) && mod.patchOps.length > 0) {
        const revokedBefore = retireState.totalRevoked;
        const res = applyExternalPatch(mod.patchOps, "agent", `DuetUI module: ${mod.title}`, state.patchRevision);
        if (!res.ok) {
            setBanner(`DuetUI module could not apply: ${res.error || "validation failed"}`, "warn");
            return;
        }
        recordDuetEvent("agent_accept", "agent", `Applied ${mod.title}`);
        if (retireState.totalRevoked === revokedBefore) {
            setBanner(`Applied DuetUI module "${mod.title}" → Rev ${res.nextRevision}.`, "ok");
        }
        pgBridge.renderDynamicPanels();
        return;
    }
    if (mod.actionType === "queue_aikb") {
        recordDuetEvent("agent_accept", "agent", `Applied ${mod.title}`);
        pgBridge.queueBranchForAiKb(mod.branchId === "B" ? "B" : "A");
        return;
    }
    if (mod.actionType === "toggle_split") {
        state.splitEnabled = !state.splitEnabled;
        commitStateDelta("agent", `DuetUI module: ${mod.title}`);
        recordDuetEvent("agent_accept", "agent", `Applied ${mod.title}`);
        pgBridge.syncControlsToDom();
        pgBridge.renderDynamicPanels();
        return;
    }
    if (mod.actionType === "set_tab" && mod.targetTab) {
        const validTabs = ["peem", "state", "sted", "cache", "export", "drive", "papers"] as const;
        if (!(validTabs as readonly string[]).includes(mod.targetTab)) {
            return;
        }
        state.activeInspectorTab = mod.targetTab;
        recordDuetEvent("agent_accept", "agent", `Opened ${mod.targetTab} tab`);
        pgBridge.renderDynamicPanels();
    }
}
export function applyMcpWebSingleToolRequest(req: PlaygroundMcpWebRequest, sourceLabel = "MCP-Web bridge"): { ok: boolean; detail: string } {
    if (req.action === "read_state") {
        const res = executeMcpWebToolCall(req, {
            revision: state.patchRevision,
            snapshot: captureSnapshot(),
            history: state.patchLog.slice(-30),
            knowledgePacks: buildMcpKnowledgePackCatalog(),
            activeStreams: Number(Boolean(retireState.activeByBranch.A)) + Number(Boolean(retireState.activeByBranch.B)),
            pendingDriveQueue: state.driveQueue.filter((q) => q.status === "pending").length,
            steering: computeDuetSteeringSummary(state.duetLoop),
            recentEdits: buildLiveBidirectionalContext().recentEdits,
        });
        state.mcpWebLastResult = res.content[0]?.text || "";
        return { ok: !res.isError, detail: `read_state (Rev ${state.patchRevision})` };
    }
    if (req.action === "patch_state" && Array.isArray(req.ops)) {
        const res = applyExternalPatch(req.ops, "agent", req.summary || `${sourceLabel} patch_state`, typeof req.baseRevision === "number" ? req.baseRevision : state.patchRevision);
        state.mcpWebLastResult = JSON.stringify({ ok: res.ok, revision: res.nextRevision, error: res.error });
        return {
            ok: res.ok,
            detail: res.ok ? `patch_state → Rev ${res.nextRevision}` : `patch_state rejected: ${res.error || "invalid"}`,
        };
    }
    if (req.action === "queue_for_aikb") {
        pgBridge.queueBranchForAiKb(req.branchId === "B" ? "B" : "A");
        state.mcpWebLastResult = JSON.stringify({ ok: true, queuedBranch: req.branchId || "A" });
        return { ok: true, detail: `queue_for_aikb (${req.branchId || "A"})` };
    }
    if (req.action === "stop_stream") {
        const target = req.branchId === "B" ? "B" : "A";
        pgBridge.stopBranchStream(target, "mcp_web_stop", false);
        state.mcpWebLastResult = JSON.stringify({ ok: true, stoppedBranch: target });
        return { ok: true, detail: `stop_stream (${target})` };
    }
    if (req.action === "toggle_split") {
        flushPendingTextCommit();
        state.splitEnabled = Boolean(req.enabled);
        commitStateDelta("agent", `${sourceLabel}: split → ${state.splitEnabled ? "on" : "off"}`);
        pgBridge.syncControlsToDom();
        state.mcpWebLastResult = JSON.stringify({ ok: true, splitEnabled: state.splitEnabled });
        return { ok: true, detail: `toggle_split (${state.splitEnabled})` };
    }
    if (req.action === "set_tab" && req.tab) {
        const validTabs = ["peem", "state", "sted", "cache", "export", "drive", "papers"] as const;
        if (!(validTabs as readonly string[]).includes(req.tab)) {
            state.mcpWebLastResult = JSON.stringify({ ok: false, error: `Unsupported tab "${req.tab}".` });
            return { ok: false, detail: `set_tab rejected: unsupported tab "${req.tab}"` };
        }
        state.activeInspectorTab = req.tab;
        state.mcpWebLastResult = JSON.stringify({ ok: true, tab: req.tab });
        return { ok: true, detail: `set_tab (${req.tab})` };
    }
    if (req.action === "emit_duet_module" && req.module) {
        state.duetLoop = registerMcpDuetModule(state.duetLoop, req.module as unknown as Parameters<typeof registerMcpDuetModule>[1]);
        persistDuetLoop();
        state.mcpWebLastResult = JSON.stringify({ ok: true, module: req.module.title });
        return { ok: true, detail: `emit_duet_module (${req.module.title})` };
    }
    return { ok: false, detail: `Unhandled action: ${req.action}` };
}
export function scheduleMcpWebSync(force = false, delayMs = 300) {
    if (force)
        mcpWebResyncForce = true;
    if (mcpWebSyncTimer !== null) {
        window.clearTimeout(mcpWebSyncTimer);
    }
    mcpWebSyncTimer = window.setTimeout(() => {
        mcpWebSyncTimer = null;
        const useForce = mcpWebResyncForce;
        mcpWebResyncForce = false;
        void syncAndPollMcpWebBridge({ silent: true, force: useForce });
    }, delayMs);
}
export function startMcpWebPolling() {
    if (mcpWebPollTimer !== null)
        return;
    mcpWebPollTimer = window.setInterval(() => {
        const viewEl = domEl("view-playground");
        if (!state.initialized || document.hidden || !viewEl || viewEl.classList.contains("hidden")) {
            return;
        }
        void syncAndPollMcpWebBridge({ silent: true });
    }, 6000);
}
export async function syncAndPollMcpWebBridge(opts?: { silent?: boolean; force?: boolean }): Promise<void> {
    const silent = Boolean(opts?.silent);
    if (mcpWebSyncInFlight) {
        mcpWebResyncQueued = true;
        if (opts?.force)
            mcpWebResyncForce = true;
        return;
    }
    mcpWebSyncInFlight = true;
    if (!silent) {
        state.mcpWebSyncing = true;
        pgBridge.renderDynamicPanels();
    }
    try {
        const activeStreams = Number(Boolean(retireState.activeByBranch.A)) + Number(Boolean(retireState.activeByBranch.B));
        const pendingDriveQueue = state.driveQueue.filter((q) => q.status === "pending").length;
        const steering = computeDuetSteeringSummary(state.duetLoop);
        const resp = await fetch("/api/playground/mcp-web/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...edgeAuthHeaders() },
            body: JSON.stringify({
                revision: state.patchRevision,
                snapshot: captureSnapshot(),
                patchHistory: state.patchLog.slice(-30),
                knowledgePacks: buildMcpKnowledgePackCatalog(),
                bidirectionalContext: buildLiveBidirectionalContext(),
                activeStreams,
                pendingDriveQueue,
                steering,
                force: Boolean(opts?.force),
            }),
        });
        const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
            if (!silent) {
                setBanner(String(data.error || `MCP-Web sync failed (${resp.status})`), "warn");
            }
            return;
        }
        state.mcpWebSyncedAt = String(data.lastSyncedAt || new Date().toISOString());
        if (Array.isArray(data.recentCalls)) {
            state.mcpWebCallLog = data.recentCalls as PlaygroundMcpWebRequest[] extends never ? never : typeof state.mcpWebCallLog;
        }
        const commands = Array.isArray(data.commands) ? (data.commands as Array<{ request: PlaygroundMcpWebRequest }>) : [];
        const revokedBefore = retireState.totalRevoked;
        let appliedCount = 0;
        for (const cmd of commands) {
            const outcome = applyMcpWebSingleToolRequest(cmd.request, "MCP-Web remote");
            if (outcome.ok)
                appliedCount += 1;
        }
        if (appliedCount > 0) {
            pgBridge.syncControlsToDom();
            pgBridge.renderDynamicPanels();
            scheduleMcpWebSync(false, 120);
            if (retireState.totalRevoked === revokedBefore) {
                setBanner(`Synced MCP-Web bridge and applied ${appliedCount} queued remote command(s).`, "ok");
            }
        }
        else if (!silent) {
            setBanner(`Synced live state (Rev ${state.patchRevision}) with /api/playground/mcp-web.`, "ok");
        }
        else if (state.activeInspectorTab === "state") {
            pgBridge.renderDynamicPanels();
        }
    }
    catch (err) {
        if (!silent) {
            setBanner(err instanceof Error ? err.message : "Unable to reach /api/playground/mcp-web/sync.", "warn");
        }
    }
    finally {
        mcpWebSyncInFlight = false;
        if (!silent) {
            state.mcpWebSyncing = false;
            pgBridge.renderDynamicPanels();
        }
        if (mcpWebResyncQueued) {
            const nextForce = mcpWebResyncForce;
            mcpWebResyncQueued = false;
            mcpWebResyncForce = false;
            scheduleMcpWebSync(nextForce, 180);
        }
    }
}
export function scheduleTextCommit(summary: string): void {
    pendingTextCommitSummary = summary;
    clearPendingTextCommit();
    pendingTextCommitTimer = window.setTimeout(() => {
        pendingTextCommitTimer = null;
        if (commitStateDelta("user", pendingTextCommitSummary)) {
            if (state.activeInspectorTab === "state")
                pgBridge.renderDynamicPanels();
        }
    }, 550);
}
export function flushPendingTextCommit(): void {
    if (pendingTextCommitTimer !== null) {
        commitStateDelta("user", pendingTextCommitSummary);
    }
}
export function revokeStreamsForSnapshotDiff(prev: PlaygroundSnapshot, next: PlaygroundSnapshot, reason: string): boolean {
    const before = retireState.totalRevoked;
    const evidenceChanged = prev.evidenceIds.length !== next.evidenceIds.length ||
        prev.evidenceIds.some((id, idx) => id !== next.evidenceIds[idx]);
    const staticPrefixChanged = prev.systemInstruction !== next.systemInstruction ||
        prev.structuredOutput !== next.structuredOutput ||
        prev.jsonSchemaText !== next.jsonSchemaText ||
        prev.useCacheWeaver !== next.useCacheWeaver ||
        prev.targetRecall !== next.targetRecall ||
        evidenceChanged;
    const volatileChanged = prev.prompt !== next.prompt || prev.seedText !== next.seedText;
    if (staticPrefixChanged || volatileChanged) {
        pgBridge.revokeAllStreamsForEdit(reason, staticPrefixChanged);
        return retireState.totalRevoked > before;
    }
    if (prev.branchA.model !== next.branchA.model || prev.branchA.thinkingLevel !== next.branchA.thinkingLevel) {
        pgBridge.stopBranchStream("A", reason, false);
    }
    if (prev.branchB.model !== next.branchB.model || prev.branchB.thinkingLevel !== next.branchB.thinkingLevel) {
        pgBridge.stopBranchStream("B", reason, false);
    }
    return retireState.totalRevoked > before;
}
export function applyExternalPatch(rawOps: PlaygroundPatchOp[] | unknown, actor: PlaygroundPatchActor, summary: string, baseRevision?: number): PlaygroundPatchApplyResult {
    flushPendingTextCommit();
    const currentSnap = state.lastCommittedSnapshot ?? captureSnapshot();
    const res = applyJsonPatchWithLog({
        snapshot: currentSnap,
        currentRevision: state.patchRevision,
        baseRevision: baseRevision ?? state.patchRevision,
        rawOps,
        actor,
        summary,
        history: state.patchLog,
    });
    if (!res.ok || !res.entry) {
        if (res.conflicts.length > 0) {
            state.patchConflictCount += res.conflicts.length;
            persistPatchLog();
        }
        return res;
    }
    hydrateFromSnapshot(res.nextSnapshot);
    revokeStreamsForSnapshotDiff(currentSnap, res.nextSnapshot, `external_patch_${actor}`);
    state.lastCommittedSnapshot = res.nextSnapshot;
    state.patchRevision = res.nextRevision;
    state.patchLog = state.patchLog.filter((e) => !e.undone);
    state.patchLog.push(res.entry);
    if (state.patchLog.length > MAX_PATCH_LOG_ENTRIES) {
        state.patchLog = state.patchLog.slice(-MAX_PATCH_LOG_ENTRIES);
    }
    state.redoStack = [];
    persistPatchLog();
    pgBridge.syncControlsToDom();
    pgBridge.renderDynamicPanels();
    scheduleMcpWebSync(false);
    return res;
}
export function undoLastPatch() {
    flushPendingTextCommit();
    for (let i = state.patchLog.length - 1; i >= 0; i -= 1) {
        const entry = state.patchLog[i];
        if (entry.undone)
            continue;
        const baseSnap = state.lastCommittedSnapshot ?? captureSnapshot();
        const res = revertPatchEntry(baseSnap, entry);
        if (!res.ok) {
            setBanner(`Undo failed for rev ${entry.revision}: ${res.error || "invalid inverse op"}.`, "error");
            return;
        }
        entry.undone = true;
        state.redoStack.push(entry);
        hydrateFromSnapshot(res.snapshot);
        const revoked = revokeStreamsForSnapshotDiff(baseSnap, res.snapshot, "patch_undone");
        state.lastCommittedSnapshot = res.snapshot;
        state.patchRevision = i > 0 ? state.patchLog.slice(0, i).filter((e) => !e.undone).pop()?.revision ?? 0 : 0;
        persistPatchLog();
        recordDuetEvent("patch_undo", "human", `Undid rev ${entry.revision}: ${entry.summary}`);
        pgBridge.syncControlsToDom();
        pgBridge.renderDynamicPanels();
        scheduleMcpWebSync(true);
        if (!revoked) {
            setBanner(`Undid rev ${entry.revision}: "${entry.summary}".`, "info");
        }
        return;
    }
}
export function redoNextPatch() {
    flushPendingTextCommit();
    const entry = state.redoStack.pop();
    if (!entry)
        return;
    const baseSnap = state.lastCommittedSnapshot ?? captureSnapshot();
    const res = applyJsonPatchWithLog({
        snapshot: baseSnap,
        currentRevision: state.patchRevision,
        baseRevision: state.patchRevision,
        rawOps: entry.ops,
        actor: entry.actor,
        summary: entry.summary,
    });
    if (!res.ok) {
        state.redoStack.push(entry);
        setBanner(`Redo failed for rev ${entry.revision}: ${res.error || "conflict"}.`, "error");
        return;
    }
    entry.undone = false;
    hydrateFromSnapshot(res.nextSnapshot);
    const revoked = revokeStreamsForSnapshotDiff(baseSnap, res.nextSnapshot, "patch_redone");
    state.lastCommittedSnapshot = res.nextSnapshot;
    state.patchRevision = entry.revision;
    persistPatchLog();
    recordDuetEvent("patch_undo", "human", `Redid rev ${entry.revision}: ${entry.summary}`);
    pgBridge.syncControlsToDom();
    pgBridge.renderDynamicPanels();
    scheduleMcpWebSync(true);
    if (!revoked) {
        setBanner(`Redid rev ${entry.revision}: "${entry.summary}".`, "ok");
    }
}
export function replayToRevision(targetRevision: number): void {
    if (!state.baselineSnapshot)
        return;
    flushPendingTextCommit();
    const prevSnap = state.lastCommittedSnapshot ?? captureSnapshot();
    const replay = replayPatchLog(state.baselineSnapshot, state.patchLog, targetRevision);
    if (replay.error) {
        setBanner(replay.error, "error");
        return;
    }
    hydrateFromSnapshot(replay.snapshot);
    const revoked = revokeStreamsForSnapshotDiff(prevSnap, replay.snapshot, "patch_replayed");
    state.lastCommittedSnapshot = replay.snapshot;
    state.patchRevision = replay.revision;
    const undoneEntries: PlaygroundPatchLogEntry[] = [];
    for (const entry of state.patchLog) {
        if (entry.revision > targetRevision) {
            entry.undone = true;
            undoneEntries.push(entry);
        }
        else {
            entry.undone = false;
        }
    }
    state.redoStack = undoneEntries.sort((a, b) => b.revision - a.revision);
    persistPatchLog();
    recordDuetEvent("patch_undo", "human", `Replayed patch log to rev ${replay.revision}`);
    pgBridge.syncControlsToDom();
    pgBridge.renderDynamicPanels();
    scheduleMcpWebSync(true);
    if (!revoked) {
        setBanner(`Replayed ${replay.appliedCount} patch(es) deterministically to rev ${replay.revision}.`, "ok");
    }
}
export function getProcessedEvidence(): {
    conformal: PlaygroundConformalResult;
    cacheWeaver: PlaygroundCacheWeaverResult;
    activeChunks: PlaygroundEvidenceItem[];
} {
    const conformal = filterContextConformal(state.prompt, state.evidence, state.targetRecall) as PlaygroundConformalResult;
    const retainedChunks: PlaygroundEvidenceItem[] = conformal.retained.map((c) => ({
        id: c.id,
        title: c.title,
        subject: c.subject,
        text: c.text,
        url: c.url,
        sourceVersion: c.sourceVersion,
        tokensEst: c.tokensEst,
    }));
    const cacheWeaver = (state.useCacheWeaver
        ? orderEvidenceCacheWeaver(retainedChunks, state.recentSequences)
        : orderEvidenceCacheWeaver(retainedChunks, [])) as PlaygroundCacheWeaverResult;
    return {
        conformal,
        cacheWeaver,
        activeChunks: state.useCacheWeaver ? cacheWeaver.ordered : retainedChunks,
    };
}
export function buildRunConfig(branch: PlaygroundBranchState, activeChunks: PlaygroundEvidenceItem[]) {
    const seedNum = state.seedText.trim() ? Number(state.seedText.trim()) : undefined;
    return {
        id: `branch-${branch.id}`,
        name: `Branch ${branch.id}`,
        model: branch.model,
        thinkingLevel: branch.thinkingLevel,
        systemInstruction: state.systemInstruction,
        prompt: state.prompt,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        targetRecall: state.targetRecall,
        seed: seedNum !== undefined && Number.isFinite(seedNum) ? Math.trunc(seedNum) : undefined,
        evidence: activeChunks,
    };
}
export function setBanner(text: string, kind: PlaygroundBannerKind = "info"): void {
    state.bannerText = text;
    state.bannerKind = kind;
    pgBridge.renderBanner();
}
