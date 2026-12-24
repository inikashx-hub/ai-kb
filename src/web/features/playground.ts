// @ts-nocheck
// Restored from compiled artifact: web/dist/features/playground.js
import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, } from "../../lib/playground-core.mjs";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, } from "../../lib/playground-patch.mjs";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../lib/playground-retire.mjs";
import { DEFAULT_DRIVE_BRIDGE_CONFIG, buildBridgeFilename, buildDriveBridgeSnapshotOps, checkDuplicateDraft, classifyDriveItem, computeNormalizedContentHash, detectDriveConflict, diffMarkdownLines, enqueueDraftEntry, mergeDriveMarkdownThreeWay, normalizeDriveBridgeConfig, parseDriveMarkdownToPlayground, removeQueueEntry, serializePlaygroundRunToMarkdown, updateQueueEntry, } from "../../lib/playground-drive-bridge.mjs";
import { buildWorkspaceTokenHeader, connectWorkspaceSlot, getWorkspaceSlotStatuses, markLocalSlotExpired, subscribeWorkspaceAuthChanges, } from "../../lib/firebase-workspace-auth.mjs";
import { MCP_WEB_SINGLE_TOOL_NAME, buildBidirectionalContextBlock, buildMcpWebBridgeSnippet, computeDuetSteeringSummary, createDuetContextLoop, dismissDuetModule, executeMcpWebToolCall, mapDimSteerAxisToDuetKind, recordDuetSignal, registerMcpDuetModule, sanitizeDuetContextLoop, synthesizeDuetModules, } from "../../lib/playground-mcp-web.mjs";
import { DEFAULT_DIMSTEER_AXES, DIMSTEER_AXIS_SPECS, compileDimSteerPeemPrompt, countActiveAxisSteers, describeAxisState, diffPlaygroundBranches, normalizeDimSteerAxes, } from "../../lib/playground-dimsteer.mjs";
import { DATA, safeGet, safeSet, selectedExtraUrls, selectedPacks } from "../core/state.js";
import { copyText, domEl, refreshAllHorizontalScrollFades } from "../core/helpers.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { edgeAuthHeaders } from "./tutor-storage.js";
const PLAYGROUND_PRESETS_KEY = "ai_kb_playground_presets_v1";
const PLAYGROUND_CACHE_KEY = "ai_kb_playground_grounded_cache_v1";
const PLAYGROUND_SEQ_KEY = "ai_kb_playground_cacheweaver_seq_v1";
const PLAYGROUND_PATCH_LOG_KEY = "ai_kb_playground_patch_log_v1";
const PLAYGROUND_DRIVE_CFG_KEY = "ai_kb_playground_drive_cfg_v1";
const PLAYGROUND_DRIVE_QUEUE_KEY = "ai_kb_playground_drive_queue_v1";
const PLAYGROUND_DRIVE_LINKED_KEY = "ai_kb_playground_drive_linked_v1";
const PLAYGROUND_DIMSTEER_KEY = "ai_kb_playground_dimsteer_v1";
const PLAYGROUND_DUET_LOOP_KEY = "ai_kb_playground_duet_loop_v1";
const MAX_PATCH_LOG_ENTRIES = 80;
const state = {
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
let pendingTextCommitTimer = null;
let pendingTextCommitSummary = "Edited prompt text";
let mcpWebSyncTimer = null;
let mcpWebPollTimer = null;
let mcpWebSyncInFlight = false;
let mcpWebResyncQueued = false;
let mcpWebResyncForce = false;
const retireState = createRetireState();
const branchControllers = { A: null, B: null };
function makeEl(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text)
        node.textContent = text;
    return node;
}
function getSourceVersion() {
    return String(DATA?.build_id || DATA?.built || "dev-v1");
}
function buildAvailableEvidenceCatalog() {
    const catalog = [];
    const sv = getSourceVersion();
    const audioTracks = Array.isArray(DATA?.audio?.tracks)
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
    const scenarios = Array.isArray(DATA?.interview_scenarios)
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
    const packs = Array.isArray(DATA?.packs) ? DATA.packs : [];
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
function loadStoredJson(key, fallback) {
    const raw = safeGet(key, "");
    if (!raw)
        return fallback;
    try {
        return JSON.parse(raw);
    }
    catch (err) {
        console.warn(`[playground] Failed to parse ${key}:`, err);
        return fallback;
    }
}
function persistPresets() {
    safeSet(PLAYGROUND_PRESETS_KEY, JSON.stringify(state.presets));
}
function persistCacheEntry() {
    if (!state.lastCacheEntry)
        return;
    safeSet(PLAYGROUND_CACHE_KEY, JSON.stringify(state.lastCacheEntry));
}
function persistRecentSequences() {
    safeSet(PLAYGROUND_SEQ_KEY, JSON.stringify(state.recentSequences.slice(-8)));
}
function persistDuetLoop() {
    safeSet(PLAYGROUND_DUET_LOOP_KEY, JSON.stringify(state.duetLoop));
}
function captureSnapshot() {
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
function buildMcpKnowledgePackCatalog() {
    const attachedIds = new Set(state.evidence.map((e) => e.id));
    return buildAvailableEvidenceCatalog().map((chunk) => ({
        id: chunk.id,
        title: chunk.title,
        subject: chunk.subject,
        tokensEst: chunk.tokensEst,
        attached: attachedIds.has(chunk.id),
    }));
}
function buildLiveBidirectionalContext() {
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
function hydrateFromSnapshot(snap) {
    const clean = cloneSnapshot(snap);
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
    persistDimSteerAxes();
    const catalog = buildAvailableEvidenceCatalog();
    const nextEvidence = [];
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
function persistPatchLog() {
    const payload = {
        baseline: state.baselineSnapshot,
        revision: state.patchRevision,
        conflictCount: state.patchConflictCount,
        entries: state.patchLog.slice(-MAX_PATCH_LOG_ENTRIES),
    };
    safeSet(PLAYGROUND_PATCH_LOG_KEY, JSON.stringify(payload));
}
function clearPendingTextCommit() {
    if (pendingTextCommitTimer !== null) {
        window.clearTimeout(pendingTextCommitTimer);
        pendingTextCommitTimer = null;
    }
}
function renderRevisionBadge() {
    const badge = domEl("pgRevBadge");
    if (badge)
        badge.textContent = `Rev ${state.patchRevision}`;
    const undoBtn = domEl("pgUndoBtn");
    if (undoBtn) {
        undoBtn.disabled = !state.patchLog.some((e) => !e.undone);
    }
    const redoBtn = domEl("pgRedoBtn");
    if (redoBtn) {
        redoBtn.disabled = state.redoStack.length === 0;
    }
}
function commitStateDelta(actor, summary) {
    clearPendingTextCommit();
    if (!state.baselineSnapshot || !state.lastCommittedSnapshot) {
        const snap = captureSnapshot();
        state.baselineSnapshot = snap;
        state.lastCommittedSnapshot = snap;
        renderRevisionBadge();
        return false;
    }
    const nextSnap = captureSnapshot();
    const diffOps = createSnapshotDiffOps(state.lastCommittedSnapshot, nextSnap);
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
function recordDuetEvent(kind, actor, detail) {
    state.duetLoop = recordDuetSignal(state.duetLoop, {
        kind,
        actor,
        detail,
    });
    persistDuetLoop();
    scheduleMcpWebSync(false, 450);
}
function recordDuetFromSummary(actor, summary) {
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
function applyDuetTaskModule(mod) {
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
        renderDynamicPanels();
        return;
    }
    if (mod.actionType === "queue_aikb") {
        recordDuetEvent("agent_accept", "agent", `Applied ${mod.title}`);
        queueBranchForAiKb(mod.branchId === "B" ? "B" : "A");
        return;
    }
    if (mod.actionType === "toggle_split") {
        state.splitEnabled = !state.splitEnabled;
        commitStateDelta("agent", `DuetUI module: ${mod.title}`);
        recordDuetEvent("agent_accept", "agent", `Applied ${mod.title}`);
        syncControlsToDom();
        renderDynamicPanels();
        return;
    }
    if (mod.actionType === "set_tab" && mod.targetTab) {
        state.activeInspectorTab = mod.targetTab;
        recordDuetEvent("agent_accept", "agent", `Opened ${mod.targetTab} tab`);
        renderDynamicPanels();
    }
}
function applyMcpWebSingleToolRequest(req, sourceLabel = "MCP-Web bridge") {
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
        queueBranchForAiKb(req.branchId === "B" ? "B" : "A");
        state.mcpWebLastResult = JSON.stringify({ ok: true, queuedBranch: req.branchId || "A" });
        return { ok: true, detail: `queue_for_aikb (${req.branchId || "A"})` };
    }
    if (req.action === "stop_stream") {
        const target = req.branchId === "B" ? "B" : "A";
        stopBranchStream(target, "mcp_web_stop", false);
        state.mcpWebLastResult = JSON.stringify({ ok: true, stoppedBranch: target });
        return { ok: true, detail: `stop_stream (${target})` };
    }
    if (req.action === "toggle_split") {
        flushPendingTextCommit();
        state.splitEnabled = Boolean(req.enabled);
        commitStateDelta("agent", `${sourceLabel}: split → ${state.splitEnabled ? "on" : "off"}`);
        syncControlsToDom();
        state.mcpWebLastResult = JSON.stringify({ ok: true, splitEnabled: state.splitEnabled });
        return { ok: true, detail: `toggle_split (${state.splitEnabled})` };
    }
    if (req.action === "set_tab" && req.tab) {
        state.activeInspectorTab = req.tab;
        state.mcpWebLastResult = JSON.stringify({ ok: true, tab: req.tab });
        return { ok: true, detail: `set_tab (${req.tab})` };
    }
    if (req.action === "emit_duet_module" && req.module) {
        state.duetLoop = registerMcpDuetModule(state.duetLoop, req.module);
        persistDuetLoop();
        state.mcpWebLastResult = JSON.stringify({ ok: true, module: req.module.title });
        return { ok: true, detail: `emit_duet_module (${req.module.title})` };
    }
    return { ok: false, detail: `Unhandled action: ${req.action}` };
}
function scheduleMcpWebSync(force = false, delayMs = 300) {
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
function startMcpWebPolling() {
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
async function syncAndPollMcpWebBridge(opts) {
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
        renderDynamicPanels();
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
        const data = (await resp.json().catch(() => ({})));
        if (!resp.ok) {
            if (!silent) {
                setBanner(data.error || `MCP-Web sync failed (${resp.status})`, "warn");
            }
            return;
        }
        state.mcpWebSyncedAt = String(data.lastSyncedAt || new Date().toISOString());
        if (Array.isArray(data.recentCalls)) {
            state.mcpWebCallLog = data.recentCalls;
        }
        const commands = Array.isArray(data.commands) ? data.commands : [];
        const revokedBefore = retireState.totalRevoked;
        let appliedCount = 0;
        for (const cmd of commands) {
            const outcome = applyMcpWebSingleToolRequest(cmd.request, "MCP-Web remote");
            if (outcome.ok)
                appliedCount += 1;
        }
        if (appliedCount > 0) {
            syncControlsToDom();
            renderDynamicPanels();
            scheduleMcpWebSync(false, 120);
            if (retireState.totalRevoked === revokedBefore) {
                setBanner(`Synced MCP-Web bridge and applied ${appliedCount} queued remote command(s).`, "ok");
            }
        }
        else if (!silent) {
            setBanner(`Synced live state (Rev ${state.patchRevision}) with /api/playground/mcp-web.`, "ok");
        }
        else if (state.activeInspectorTab === "state") {
            renderDynamicPanels();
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
            renderDynamicPanels();
        }
        if (mcpWebResyncQueued) {
            const nextForce = mcpWebResyncForce;
            mcpWebResyncQueued = false;
            mcpWebResyncForce = false;
            scheduleMcpWebSync(nextForce, 180);
        }
    }
}
function scheduleTextCommit(summary) {
    pendingTextCommitSummary = summary;
    clearPendingTextCommit();
    pendingTextCommitTimer = window.setTimeout(() => {
        pendingTextCommitTimer = null;
        if (commitStateDelta("user", pendingTextCommitSummary)) {
            if (state.activeInspectorTab === "state")
                renderDynamicPanels();
        }
    }, 550);
}
function flushPendingTextCommit() {
    if (pendingTextCommitTimer !== null) {
        commitStateDelta("user", pendingTextCommitSummary);
    }
}
function revokeStreamsForSnapshotDiff(prev, next, reason) {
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
        revokeAllStreamsForEdit(reason, staticPrefixChanged);
        return retireState.totalRevoked > before;
    }
    if (prev.branchA.model !== next.branchA.model || prev.branchA.thinkingLevel !== next.branchA.thinkingLevel) {
        stopBranchStream("A", reason, false);
    }
    if (prev.branchB.model !== next.branchB.model || prev.branchB.thinkingLevel !== next.branchB.thinkingLevel) {
        stopBranchStream("B", reason, false);
    }
    return retireState.totalRevoked > before;
}
function applyExternalPatch(rawOps, actor, summary, baseRevision) {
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
    syncControlsToDom();
    renderDynamicPanels();
    scheduleMcpWebSync(false);
    return res;
}
function undoLastPatch() {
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
        syncControlsToDom();
        renderDynamicPanels();
        scheduleMcpWebSync(true);
        if (!revoked) {
            setBanner(`Undid rev ${entry.revision}: "${entry.summary}".`, "info");
        }
        return;
    }
}
function redoNextPatch() {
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
    syncControlsToDom();
    renderDynamicPanels();
    scheduleMcpWebSync(true);
    if (!revoked) {
        setBanner(`Redid rev ${entry.revision}: "${entry.summary}".`, "ok");
    }
}
function replayToRevision(targetRevision) {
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
    const undoneEntries = [];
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
    syncControlsToDom();
    renderDynamicPanels();
    scheduleMcpWebSync(true);
    if (!revoked) {
        setBanner(`Replayed ${replay.appliedCount} patch(es) deterministically to rev ${replay.revision}.`, "ok");
    }
}
function getProcessedEvidence() {
    const conformal = filterContextConformal(state.prompt, state.evidence, state.targetRecall);
    const retainedChunks = conformal.retained.map((c) => ({
        id: c.id,
        title: c.title,
        subject: c.subject,
        text: c.text,
        url: c.url,
        sourceVersion: c.sourceVersion,
        tokensEst: c.tokensEst,
    }));
    const cacheWeaver = state.useCacheWeaver
        ? orderEvidenceCacheWeaver(retainedChunks, state.recentSequences)
        : orderEvidenceCacheWeaver(retainedChunks, []);
    return {
        conformal,
        cacheWeaver,
        activeChunks: state.useCacheWeaver ? cacheWeaver.ordered : retainedChunks,
    };
}
function buildRunConfig(branch, activeChunks) {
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
function setBanner(text, kind = "info") {
    state.bannerText = text;
    state.bannerKind = kind;
    renderBanner();
}
function applyTemplate(templateId) {
    flushPendingTextCommit();
    const prevSnap = captureSnapshot();
    const templates = PLAYGROUND_TEMPLATES;
    const tpl = templates.find((t) => t.id === templateId) ?? templates[0];
    state.activeTemplateId = tpl.id;
    state.systemInstruction = tpl.systemInstruction;
    state.prompt = tpl.prompt;
    state.structuredOutput = tpl.structuredOutput;
    state.jsonSchemaText = tpl.jsonSchemaText;
    state.branchA.model = tpl.model;
    state.branchA.thinkingLevel = normalizeThinkingLevelForModel(tpl.model, tpl.thinkingLevel);
    state.branchA.outputText = tpl.sampleOutput;
    state.branchA.outputTokensEst = estimateTokens(tpl.sampleOutput);
    state.branchA.thoughts = "";
    state.branchA.lastLivePeem = null;
    state.branchB.model = tpl.model;
    state.branchB.thinkingLevel = normalizeThinkingLevelForModel(tpl.model, tpl.branchBThinkingLevel);
    state.branchB.outputText = tpl.branchBSampleOutput;
    state.branchB.outputTokensEst = estimateTokens(tpl.branchBSampleOutput);
    state.branchB.thoughts = "";
    state.branchB.lastLivePeem = null;
    state.lastCacheEntry = {
        key: `tpl-${tpl.id}`,
        query: tpl.prompt,
        evidenceIds: state.evidence.map((e) => e.id),
        sourceVersion: getSourceVersion(),
        responseText: tpl.sampleOutput,
        model: tpl.model,
        thinkingLevel: state.branchA.thinkingLevel,
        createdAt: new Date().toISOString(),
    };
    let revoked = false;
    if (state.baselineSnapshot) {
        revoked = revokeStreamsForSnapshotDiff(prevSnap, captureSnapshot(), "template_loaded");
    }
    if (!revoked) {
        setBanner(`Loaded template "${tpl.title}". Edit controls freely or run live Gemini Interactions API calls.`, "info");
    }
    syncControlsToDom();
    if (state.baselineSnapshot)
        commitStateDelta("user", `Loaded template "${tpl.title}"`);
    renderDynamicPanels();
}
function syncControlsToDom() {
    const tplSelect = domEl("pgTemplateSelect");
    if (tplSelect)
        tplSelect.value = state.activeTemplateId;
    const sysEl = domEl("pgSystemInput");
    if (sysEl && document.activeElement !== sysEl)
        sysEl.value = state.systemInstruction;
    const promptEl = domEl("pgPromptInput");
    if (promptEl && document.activeElement !== promptEl)
        promptEl.value = state.prompt;
    const structCheck = domEl("pgStructuredToggle");
    if (structCheck)
        structCheck.checked = state.structuredOutput;
    const schemaWrap = domEl("pgSchemaWrap");
    if (schemaWrap)
        schemaWrap.classList.toggle("hidden", !state.structuredOutput);
    const schemaEl = domEl("pgSchemaInput");
    if (schemaEl && document.activeElement !== schemaEl)
        schemaEl.value = state.jsonSchemaText;
    const recallSlider = domEl("pgRecallSlider");
    if (recallSlider)
        recallSlider.value = String(Math.round(state.targetRecall * 100));
    const recallVal = domEl("pgRecallValue");
    if (recallVal)
        recallVal.textContent = `${Math.round(state.targetRecall * 100)}%`;
    const cwCheck = domEl("pgCacheWeaverToggle");
    if (cwCheck)
        cwCheck.checked = state.useCacheWeaver;
    const seedEl = domEl("pgSeedInput");
    if (seedEl && document.activeElement !== seedEl)
        seedEl.value = state.seedText;
    const branchesWrap = domEl("pgBranchesWrap");
    if (branchesWrap)
        branchesWrap.classList.toggle("single-branch", !state.splitEnabled);
    const branchBCard = domEl("pgBranchBCard");
    if (branchBCard)
        branchBCard.classList.toggle("hidden", !state.splitEnabled);
    const forkBtn = domEl("pgForkBtn");
    if (forkBtn)
        forkBtn.textContent = state.splitEnabled ? "Hide Branch B" : "Fork Branch B";
    for (const spec of DIMSTEER_AXIS_SPECS) {
        const val = state.dimSteerAxes[spec.id];
        const slider = domEl(`pgAxisSlider_${spec.id}`);
        if (slider && document.activeElement !== slider)
            slider.value = String(val);
        const valSpan = domEl(`pgAxisVal_${spec.id}`);
        if (valSpan)
            valSpan.textContent = `${val} · ${describeAxisState(spec.id, val)}`;
    }
    syncBranchControls("A", state.branchA);
    syncBranchControls("B", state.branchB);
}
function syncBranchControls(label, branch) {
    const modelSel = domEl(`pgModel${label}`);
    if (modelSel)
        modelSel.value = branch.model;
    const thinkSel = domEl(`pgThink${label}`);
    if (thinkSel) {
        const spec = getModelSpec(branch.model);
        const opts = spec.supportedThinkingLevels.map((lvl) => {
            const opt = makeEl("option", "", lvl.toUpperCase());
            opt.value = lvl;
            return opt;
        });
        thinkSel.replaceChildren(...opts);
        branch.thinkingLevel = normalizeThinkingLevelForModel(branch.model, branch.thinkingLevel);
        thinkSel.value = branch.thinkingLevel;
    }
    const outEl = domEl(`pgOutput${label}`);
    if (outEl && document.activeElement !== outEl)
        outEl.value = branch.outputText;
    const runBtn = domEl(`pgRun${label}Btn`);
    if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = branch.running ? `Supersede ${label}` : `Run Branch ${label}`;
    }
    const stopBtn = domEl(`pgStop${label}`);
    if (stopBtn) {
        stopBtn.classList.toggle("hidden", !branch.running);
    }
    const verEl = domEl(`pgVer${label}`);
    if (verEl) {
        const activeVer = retireState.activeByBranch[label];
        if (!activeVer) {
            verEl.classList.add("hidden");
            verEl.textContent = "";
        }
        else {
            verEl.classList.remove("hidden", "is-streaming", "is-completed", "is-revoked", "is-errored");
            verEl.classList.add(`is-${activeVer.status}`);
            const warmTag = activeVer.prefixWarm ? " · warm" : "";
            verEl.textContent = `v${activeVer.versionId} · ${activeVer.status}${warmTag}`;
            verEl.title = `prefixKey=${activeVer.prefixKey}${activeVer.revokeReason ? ` (${activeVer.revokeReason})` : ""}`;
        }
    }
    const thoughtsEl = domEl(`pgThoughts${label}`);
    if (thoughtsEl) {
        thoughtsEl.classList.toggle("hidden", !branch.thoughts);
        thoughtsEl.textContent = branch.thoughts ? `Thought summary: ${branch.thoughts}` : "";
    }
}
function getCurrentPrefixKey(chunks) {
    const activeChunks = chunks ?? getProcessedEvidence().activeChunks;
    return computeCachePrefixKey({
        systemInstruction: state.systemInstruction,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        evidenceIds: activeChunks.map((c) => c.id),
    });
}
function stopBranchStream(label, reason, invalidatePrefix = false) {
    const ctrl = branchControllers[label];
    if (ctrl) {
        branchControllers[label] = null;
        ctrl.abort();
    }
    const branch = label === "A" ? state.branchA : state.branchB;
    const revoked = revokeBranchVersion(retireState, label, reason, {
        invalidatePrefix,
    });
    if (branch.running || revoked) {
        branch.running = false;
        syncBranchControls(label, branch);
        if (revoked) {
            recordDuetEvent("stream_revoke", reason.startsWith("mcp_web") ? "agent" : "human", `Stopped ${label} v${revoked.versionId} (${reason})`);
            setBanner(`Revoked Branch ${label} v${revoked.versionId} (${reason}). ${invalidatePrefix ? "Static prefix invalidated." : "Static CacheWeaver prefix kept warm."}`, "warn");
        }
    }
}
function revokeAllStreamsForEdit(reason, isStaticPrefixEdit) {
    const nextPrefixKey = getCurrentPrefixKey();
    const revoked = revokeStreamsOnRevision(retireState, reason, isStaticPrefixEdit ? nextPrefixKey : undefined);
    if (revoked.length === 0)
        return;
    for (const r of revoked) {
        const ctrl = branchControllers[r.branchId];
        if (ctrl) {
            branchControllers[r.branchId] = null;
            ctrl.abort();
        }
        const branch = r.branchId === "A" ? state.branchA : state.branchB;
        branch.running = false;
        syncBranchControls(r.branchId, branch);
    }
    const labels = revoked.map((r) => `${r.branchId} v${r.versionId}`).join(", ");
    recordDuetEvent("stream_revoke", "human", `Revoked ${labels} (${reason})`);
    setBanner(`RETIRE revoked stale stream(s) ${labels} (${reason}). ${isStaticPrefixEdit ? "Static prefix invalidated." : "Static CacheWeaver prefix stays warm."}`, "warn");
}
function renderBanner() {
    const el = domEl("pgStatusBanner");
    if (!el)
        return;
    if (!state.bannerText) {
        el.classList.add("hidden");
        el.textContent = "";
        return;
    }
    el.classList.remove("hidden", "pg-banner-error", "pg-banner-ok", "pg-banner-warn");
    if (state.bannerKind === "error")
        el.classList.add("pg-banner-error");
    if (state.bannerKind === "ok")
        el.classList.add("pg-banner-ok");
    if (state.bannerKind === "warn")
        el.classList.add("pg-banner-warn");
    el.textContent = state.bannerText;
}
function renderEvidenceList(conformal, cacheWeaver) {
    const listEl = domEl("pgEvidenceList");
    const metaEl = domEl("pgContextSummaryMeta");
    if (metaEl) {
        const pctSaved = Math.round(conformal.reductionRatio * 100);
        metaEl.textContent = `${conformal.retained.length}/${state.evidence.length} kept (${pctSaved}% pruned) · ${cacheWeaver.estimatedPrefixReusePct}% prefix reuse`;
    }
    if (!listEl)
        return;
    const allScored = [...conformal.retained, ...conformal.dropped];
    if (allScored.length === 0) {
        listEl.replaceChildren(makeEl("div", "meta", "No KB chunks attached yet. Pick a pack or scenario below."));
        return;
    }
    const orderIndex = new Map();
    cacheWeaver.ordered.forEach((c, idx) => orderIndex.set(c.id, idx + 1));
    const nodes = allScored.map((chunk) => {
        const card = makeEl("div", `pg-evidence-item${chunk.retained ? "" : " is-dropped"}`);
        const top = makeEl("div", "pg-evidence-top");
        top.appendChild(makeEl("div", "pg-evidence-name", chunk.title));
        const rmBtn = makeEl("button", "pg-mini-btn pg-mini-btn-danger", "Remove");
        rmBtn.type = "button";
        rmBtn.setAttribute("aria-label", `Remove evidence ${chunk.title}`);
        rmBtn.addEventListener("click", () => {
            flushPendingTextCommit();
            state.evidence = state.evidence.filter((e) => e.id !== chunk.id);
            revokeAllStreamsForEdit("evidence_removed", true);
            commitStateDelta("user", `Removed evidence "${chunk.id}"`);
            renderDynamicPanels();
        });
        top.appendChild(rmBtn);
        const posLabel = chunk.retained ? `#${orderIndex.get(chunk.id) ?? chunk.rank} prefix` : "pruned";
        const meta = makeEl("div", "pg-evidence-meta", `[${chunk.id}] · ${posLabel} · score ${chunk.score.toFixed(2)} · ~${chunk.tokensEst ?? 0} tok`);
        card.appendChild(top);
        card.appendChild(meta);
        return card;
    });
    listEl.replaceChildren(...nodes);
}
function renderPresetsList() {
    const listEl = domEl("pgPresetsList");
    if (!listEl)
        return;
    if (state.presets.length === 0) {
        listEl.replaceChildren(makeEl("div", "meta", "No saved presets yet. Save your prompt setup to reload anytime."));
        return;
    }
    const rows = state.presets.map((preset) => {
        const row = makeEl("div", "pg-preset-row");
        const loadBtn = makeEl("button", "pg-preset-load", preset.name);
        loadBtn.type = "button";
        loadBtn.title = `${preset.model} · ${preset.thinkingLevel}`;
        loadBtn.addEventListener("click", () => {
            flushPendingTextCommit();
            const prevSnap = captureSnapshot();
            state.systemInstruction = preset.systemInstruction;
            state.prompt = preset.prompt;
            state.structuredOutput = preset.structuredOutput;
            state.jsonSchemaText = preset.jsonSchemaText;
            state.targetRecall = preset.targetRecall;
            state.branchA.model = preset.model;
            state.branchA.thinkingLevel = normalizeThinkingLevelForModel(preset.model, preset.thinkingLevel);
            const catalog = buildAvailableEvidenceCatalog();
            const matched = catalog.filter((c) => preset.evidenceIds.includes(c.id));
            if (matched.length > 0)
                state.evidence = matched;
            const revoked = revokeStreamsForSnapshotDiff(prevSnap, captureSnapshot(), "preset_loaded");
            if (!revoked) {
                setBanner(`Loaded saved preset "${preset.name}".`, "ok");
            }
            syncControlsToDom();
            commitStateDelta("user", `Loaded preset "${preset.name}"`);
            renderDynamicPanels();
        });
        const delBtn = makeEl("button", "pg-mini-btn pg-mini-btn-danger", "Delete");
        delBtn.type = "button";
        delBtn.setAttribute("aria-label", `Delete preset ${preset.name}`);
        delBtn.addEventListener("click", () => {
            state.presets = state.presets.filter((p) => p.id !== preset.id);
            persistPresets();
            renderPresetsList();
        });
        row.appendChild(loadBtn);
        row.appendChild(delBtn);
        return row;
    });
    listEl.replaceChildren(...rows);
}
function renderBranchMetrics(label, branch, activeChunks) {
    const el = domEl(`pgMetrics${label}`);
    if (!el)
        return;
    const peem = branch.lastLivePeem ?? evaluatePeemHeuristic(state.prompt, branch.outputText, activeChunks, state.systemInstruction);
    const cite = auditCiteGuardSentences(branch.outputText, activeChunks);
    const tok = branch.outputTokensEst || estimateTokens(branch.outputText);
    const lat = branch.latencyMs > 0 ? `${branch.latencyMs}ms` : "local";
    el.textContent = `PEEM ${peem.overallScore}/5 · CiteGuard ${cite.groundedPct}% · ~${tok} tok · ${lat}`;
}
function persistDimSteerAxes() {
    safeSet(PLAYGROUND_DIMSTEER_KEY, JSON.stringify(state.dimSteerAxes));
}
function renderDiffSegmentsInto(streamEl, segments) {
    const nodes = [];
    for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i];
        if (i > 0)
            nodes.push(document.createTextNode(" "));
        if (seg.kind === "del") {
            nodes.push(makeEl("del", "pg-diff-del", seg.text));
        }
        else if (seg.kind === "add") {
            nodes.push(makeEl("ins", "pg-diff-ins", seg.text));
        }
        else {
            nodes.push(makeEl("span", "", seg.text));
        }
    }
    streamEl.replaceChildren(...nodes);
}
function formatSignedNumber(n) {
    return n > 0 ? `+${n}` : String(n);
}
function renderDimSteerPanel(activeChunks) {
    const grid = domEl("pgAxisSlidersGrid");
    const summaryEl = domEl("pgDimSteerDiffSummary");
    const streamEl = domEl("pgDimSteerDiffStream");
    const metaEl = domEl("pgDimSteerMeta");
    if (!grid || !summaryEl || !streamEl)
        return;
    const branchDiff = diffPlaygroundBranches({
        branchAText: state.branchA.outputText,
        branchBText: state.branchB.outputText,
        chunks: activeChunks,
        prompt: state.prompt,
        systemInstruction: state.systemInstruction,
        axes: state.dimSteerAxes,
    });
    const specs = DIMSTEER_AXIS_SPECS;
    if (grid.dataset.mounted !== "1") {
        grid.dataset.mounted = "1";
        const cells = specs.map((spec) => {
            const cell = makeEl("div", "pg-axis-cell");
            const head = makeEl("div", "pg-axis-cell-head");
            const lbl = makeEl("label", "pg-axis-cell-label", spec.label);
            const sliderId = `pgAxisSlider_${spec.id}`;
            lbl.htmlFor = sliderId;
            const valSpan = makeEl("span", "pg-axis-cell-val tabular", "");
            valSpan.id = `pgAxisVal_${spec.id}`;
            head.append(lbl, valSpan);
            const input = makeEl("input", "pg-slider");
            input.id = sliderId;
            input.type = "range";
            input.min = "0";
            input.max = "100";
            input.step = "5";
            input.value = String(state.dimSteerAxes[spec.id]);
            input.title = spec.description;
            input.addEventListener("input", () => {
                const nextVal = Number(input.value);
                state.dimSteerAxes = {
                    ...state.dimSteerAxes,
                    [spec.id]: nextVal,
                };
                persistDimSteerAxes();
                const { activeChunks: currentChunks } = getProcessedEvidence();
                renderDimSteerPanel(currentChunks);
            });
            input.addEventListener("change", () => {
                const nextVal = Number(input.value);
                state.dimSteerAxes = {
                    ...state.dimSteerAxes,
                    [spec.id]: nextVal,
                };
                persistDimSteerAxes();
                const committed = commitStateDelta("user", `${spec.label} -> ${nextVal}`);
                if (!committed) {
                    const kind = mapDimSteerAxisToDuetKind(spec.id);
                    recordDuetEvent(kind, "human", `${spec.label} -> ${nextVal}`);
                }
                renderDynamicPanels();
            });
            const poles = makeEl("div", "pg-axis-poles");
            poles.appendChild(makeEl("span", "", spec.leftPole));
            const measuredSpan = makeEl("span", "pg-axis-diff-readout tabular", "");
            measuredSpan.id = `pgAxisMeasured_${spec.id}`;
            poles.appendChild(measuredSpan);
            poles.appendChild(makeEl("span", "", spec.rightPole));
            cell.append(head, input, poles);
            return cell;
        });
        grid.replaceChildren(...cells);
    }
    for (const spec of specs) {
        const val = state.dimSteerAxes[spec.id];
        const slider = domEl(`pgAxisSlider_${spec.id}`);
        if (slider && document.activeElement !== slider) {
            slider.value = String(val);
        }
        const valSpan = domEl(`pgAxisVal_${spec.id}`);
        if (valSpan) {
            valSpan.textContent = `${val} · ${describeAxisState(spec.id, val)}`;
        }
        const metric = branchDiff.axisDiffs.find((d) => d.id === spec.id);
        const measuredSpan = domEl(`pgAxisMeasured_${spec.id}`);
        if (measuredSpan && metric) {
            measuredSpan.textContent = `A:${metric.aScore} · B:${metric.bScore}`;
        }
    }
    const activeCount = countActiveAxisSteers(state.dimSteerAxes);
    if (metaEl) {
        metaEl.textContent =
            activeCount > 0 ? `${activeCount} active steer${activeCount > 1 ? "s" : ""} · 4 axes` : "Balanced · 4 axes";
    }
    const outBtn = domEl("pgDiffModeOutputBtn");
    const promptBtn = domEl("pgDiffModePromptBtn");
    if (outBtn)
        outBtn.classList.toggle("active", state.dimSteerDiffMode === "output");
    if (promptBtn)
        promptBtn.classList.toggle("active", state.dimSteerDiffMode === "prompt");
    if (state.dimSteerDiffMode === "prompt") {
        const compiled = compileDimSteerPeemPrompt({
            prompt: state.prompt,
            systemInstruction: state.systemInstruction,
            responseText: state.branchA.outputText,
            evidence: activeChunks,
            axes: state.dimSteerAxes,
        });
        summaryEl.textContent = `Prompt Preview · ${compiled.activeDirectives.length} constraint(s) · Targets: ${compiled.targetedPeemAxes.join(", ") || "PEEM balanced"}`;
        if (!compiled.changed) {
            streamEl.replaceChildren(makeEl("span", "meta", "Compiled PEEM + DimSteer calibration already matches the active prompt."));
        }
        else {
            renderDiffSegmentsInto(streamEl, compiled.promptDiff);
        }
        return;
    }
    const topAxis = [...branchDiff.axisDiffs].sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
    const topAxisNote = topAxis ? ` · ${topAxis.label} ${formatSignedNumber(topAxis.delta)}` : "";
    summaryEl.textContent = `A→B: ${formatSignedNumber(branchDiff.deltaWords)} words · ${formatSignedNumber(branchDiff.deltaGroundedPct)}% CiteGuard · ${formatSignedNumber(branchDiff.deltaPeem)} PEEM${topAxisNote}`;
    if (!state.branchA.outputText.trim() && !state.branchB.outputText.trim()) {
        streamEl.replaceChildren(makeEl("span", "meta", "Run Branch A and Branch B to view live lexical and axis diffs."));
    }
    else if (branchDiff.identical) {
        streamEl.replaceChildren(makeEl("span", "meta", "Branch A and Branch B outputs are identical — adjust a branch model/thinking level or compile prompt to compare."));
    }
    else {
        renderDiffSegmentsInto(streamEl, branchDiff.segments);
    }
}
function compileAxisSlidersToPrompt() {
    const { activeChunks } = getProcessedEvidence();
    const compiled = compileDimSteerPeemPrompt({
        prompt: state.prompt,
        systemInstruction: state.systemInstruction,
        responseText: state.branchA.outputText,
        evidence: activeChunks,
        axes: state.dimSteerAxes,
    });
    if (!compiled.changed) {
        setBanner("Prompt already contains the exact calibrated PEEM + DimSteer directives.", "info");
        renderDynamicPanels();
        return;
    }
    state.prompt = compiled.compiledPrompt;
    const revokedBefore = retireState.totalRevoked;
    revokeAllStreamsForEdit("dimsteer_prompt_compiled", false);
    syncControlsToDom();
    commitStateDelta("user", `Compiled DimSteer PEEM prompt (${compiled.activeDirectives.length} rule(s))`);
    renderDynamicPanels();
    if (retireState.totalRevoked === revokedBefore) {
        setBanner(`Compiled PEEM prompt with ${compiled.activeDirectives.length} DimSteer rule(s) targeting ${compiled.targetedPeemAxes.join(", ") || "clarity & grounding"}.`, "ok");
    }
}
function statusClassForScore(val, okMin, warnMin) {
    if (val >= okMin)
        return "is-ok";
    if (val >= warnMin)
        return "is-warn";
    return "is-danger";
}
function renderInspectorPeem(container, activeChunks) {
    const peemA = state.branchA.lastLivePeem ?? evaluatePeemHeuristic(state.prompt, state.branchA.outputText, activeChunks, state.systemInstruction);
    const citeA = auditCiteGuardSentences(state.branchA.outputText, activeChunks);
    const kpiRow = makeEl("div", "pg-score-summary");
    const kpis = [
        { label: "PEEM Overall", val: `${peemA.overallScore}/5` },
        { label: "Prompt Mean", val: `${peemA.promptMean}/5` },
        { label: "Resp Mean", val: `${peemA.responseMean}/5` },
    ];
    for (const k of kpis) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val", k.val));
        kpiRow.appendChild(box);
    }
    const headRow = makeEl("div", "pg-section-head");
    headRow.appendChild(makeEl("span", "pg-section-title", `PEEM 9-Axis (${peemA.mode === "gemini_judge" ? "Live Judge" : "Instant Preview"})`));
    const judgeBtn = makeEl("button", "pg-mini-btn", "Run Live Judge");
    judgeBtn.type = "button";
    judgeBtn.id = "pgRunLiveJudgeBtn";
    judgeBtn.addEventListener("click", () => {
        void runLivePeemJudge();
    });
    headRow.appendChild(judgeBtn);
    const axisList = makeEl("div", "pg-axis-list");
    for (const axis of peemA.axes) {
        const row = makeEl("div", "pg-axis-row");
        const top = makeEl("div", "pg-axis-top");
        top.appendChild(makeEl("span", "pg-axis-name", `${axis.axis} · ${axis.group}`));
        top.appendChild(makeEl("span", "pg-axis-score", `${axis.score}/5`));
        const track = makeEl("div", "pg-bar-track");
        const fill = makeEl("div", `pg-bar-fill ${statusClassForScore(axis.score, 4, 3)}`);
        fill.style.width = `${Math.max(8, Math.min(100, (axis.score / 5) * 100))}%`;
        track.appendChild(fill);
        row.appendChild(top);
        row.appendChild(track);
        row.appendChild(makeEl("div", "pg-axis-note", axis.rationale));
        axisList.appendChild(row);
    }
    const citeSection = makeEl("div", "pg-section");
    const citeHead = makeEl("div", "pg-section-head");
    citeHead.appendChild(makeEl("span", "pg-section-title", "CiteGuard-RAG Audit"));
    const actionClass = citeA.action === "accept" ? "pg-status-ok" : citeA.action === "regenerate" ? "pg-status-warn" : "pg-status-danger";
    citeHead.appendChild(makeEl("span", `pg-status-word ${actionClass}`, `${citeA.action} · ${citeA.groundedPct}%`));
    citeSection.appendChild(citeHead);
    citeSection.appendChild(makeEl("div", "meta", citeA.recommendation));
    const auditList = makeEl("div", "pg-audit-list");
    for (const s of citeA.sentences.slice(0, 6)) {
        const cls = s.status === "grounded" ? "is-ok" : s.status === "weak" ? "is-warn" : "is-danger";
        const card = makeEl("div", `pg-card-sm ${cls}`);
        const ch = makeEl("div", "pg-card-sm-head");
        ch.appendChild(makeEl("span", "", `S${s.index} · ${s.bestChunkId || "no match"}`));
        ch.appendChild(makeEl("span", "meta", `${Math.round(s.overlapScore * 100)}%`));
        card.appendChild(ch);
        card.appendChild(makeEl("div", "", s.text.slice(0, 150)));
        auditList.appendChild(card);
    }
    citeSection.appendChild(auditList);
    // Overthinking Flip-Event Tracker (arXiv:2604.10739)
    const points = [];
    if (state.branchA.outputText.trim()) {
        points.push({
            runId: "A",
            label: "Branch A",
            thinkingLevel: state.branchA.thinkingLevel,
            responseText: state.branchA.outputText,
            outputTokensEst: estimateTokens(state.branchA.outputText),
            peemScore: peemA.overallScore,
            groundedPct: citeA.groundedPct,
            latencyMs: state.branchA.latencyMs,
        });
    }
    if (state.splitEnabled && state.branchB.outputText.trim()) {
        const peemB = state.branchB.lastLivePeem ?? evaluatePeemHeuristic(state.prompt, state.branchB.outputText, activeChunks, state.systemInstruction);
        const citeB = auditCiteGuardSentences(state.branchB.outputText, activeChunks);
        points.push({
            runId: "B",
            label: "Branch B",
            thinkingLevel: state.branchB.thinkingLevel,
            responseText: state.branchB.outputText,
            outputTokensEst: estimateTokens(state.branchB.outputText),
            peemScore: peemB.overallScore,
            groundedPct: citeB.groundedPct,
            latencyMs: state.branchB.latencyMs,
        });
    }
    const traj = analyzeThinkingTrajectory(points);
    const flipSection = makeEl("div", "pg-section");
    const flipHead = makeEl("div", "pg-section-head");
    flipHead.appendChild(makeEl("span", "pg-section-title", "Overthinking & Flip Tracker"));
    flipHead.appendChild(makeEl("span", `pg-status-word ${traj.overthinkingDetected ? "pg-status-warn" : "pg-status-ok"}`, `BEST: ${traj.recommendedLevel}`));
    flipSection.appendChild(flipHead);
    flipSection.appendChild(makeEl("div", "meta", traj.summary));
    for (const flip of traj.flips) {
        const cls = flip.kind === "positive" ? "is-ok" : flip.kind === "negative" ? "is-danger" : "is-warn";
        const fc = makeEl("div", `pg-card-sm ${cls}`);
        fc.appendChild(makeEl("div", "", flip.note));
        flipSection.appendChild(fc);
    }
    container.replaceChildren(headRow, kpiRow, axisList, citeSection, flipSection);
}
function renderInspectorSted(container) {
    const sted = computeStedSimilarity(state.branchA.outputText, state.branchB.outputText);
    const schemaA = validateJsonAgainstSimpleSchema(state.branchA.outputText, state.jsonSchemaText);
    const schemaB = validateJsonAgainstSimpleSchema(state.branchB.outputText, state.jsonSchemaText);
    const kpiRow = makeEl("div", "pg-score-summary");
    const items = [
        { label: "STED Score", val: `${sted.consistencyPct}%` },
        { label: "Branch A JSON", val: schemaA.validJson && schemaA.schemaValid ? "VALID" : schemaA.validJson ? "SCHEMA" : "TEXT" },
        { label: "Branch B JSON", val: schemaB.validJson && schemaB.schemaValid ? "VALID" : schemaB.validJson ? "SCHEMA" : "TEXT" },
    ];
    for (const k of items) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val", k.val));
        kpiRow.appendChild(box);
    }
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "STED Structured Consistency (arXiv:2512.23712)"));
    const summary = makeEl("div", "meta", sted.summary);
    const diffList = makeEl("div", "pg-diff-list");
    if (schemaA.issues.length > 0 && state.structuredOutput) {
        for (const iss of schemaA.issues.slice(0, 5)) {
            const card = makeEl("div", "pg-card-sm is-danger");
            card.appendChild(makeEl("div", "pg-card-sm-head", `A Schema · ${iss.path}`));
            card.appendChild(makeEl("div", "", iss.message));
            diffList.appendChild(card);
        }
    }
    for (const d of sted.diffs.slice(0, 14)) {
        const cls = d.kind === "match" || d.kind === "type_equivalent" ? "is-ok" : d.kind === "value_drift" ? "is-warn" : "is-danger";
        const card = makeEl("div", `pg-card-sm ${cls}`);
        const ch = makeEl("div", "pg-card-sm-head");
        ch.appendChild(makeEl("span", "", d.path));
        ch.appendChild(makeEl("span", "meta", `${d.kind} · ${Math.round(d.similarity * 100)}%`));
        card.appendChild(ch);
        if (d.leftValue !== undefined || d.rightValue !== undefined) {
            card.appendChild(makeEl("div", "meta", `A: ${d.leftValue ?? "—"} | B: ${d.rightValue ?? "—"}`));
        }
        diffList.appendChild(card);
    }
    if (diffList.childNodes.length === 0) {
        diffList.appendChild(makeEl("div", "meta", "Tip: Select the 'Trap-Drill JSON Extractor' template to test live key-order-invariant STED diffs."));
    }
    container.replaceChildren(head, kpiRow, summary, diffList);
}
function renderInspectorCache(container, cacheWeaver, activeChunks) {
    const layout = buildCacheSafeBlockLayout({
        systemInstruction: state.systemInstruction,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        evidence: activeChunks,
        prompt: state.prompt,
    });
    const kpiRow = makeEl("div", "pg-score-summary");
    const kpis = [
        { label: "Cacheable", val: `${layout.cacheablePct}%` },
        { label: "TTFT Saving", val: `~${cacheWeaver.estimatedTtftSavingPct}%` },
        { label: "Break Risk", val: layout.breakRisk.toUpperCase() },
    ];
    for (const k of kpis) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val", k.val));
        kpiRow.appendChild(box);
    }
    const barWrap = makeEl("div", "pg-layout-bar");
    const totalTok = Math.max(1, layout.staticPrefixTokens + layout.volatileSuffixTokens);
    for (const blk of layout.blocks) {
        const seg = makeEl("div", blk.volatility === "static"
            ? "pg-layout-seg-static"
            : blk.volatility === "semi_static"
                ? "pg-layout-seg-semi"
                : "pg-layout-seg-volatile");
        seg.style.width = `${Math.max(5, Math.round((blk.tokensEst / totalTok) * 100))}%`;
        seg.title = `${blk.role}: ~${blk.tokensEst} tok (${blk.volatility})`;
        barWrap.appendChild(seg);
    }
    const blockList = makeEl("div", "pg-gate-list");
    for (const blk of layout.blocks) {
        const card = makeEl("div", `pg-card-sm ${blk.cacheable ? "is-ok" : "is-warn"}`);
        const ch = makeEl("div", "pg-card-sm-head");
        ch.appendChild(makeEl("span", "", `${blk.order}. ${blk.role}`));
        ch.appendChild(makeEl("span", "meta", `${blk.volatility} · ~${blk.tokensEst} tok`));
        card.appendChild(ch);
        card.appendChild(makeEl("div", "meta", blk.preview));
        blockList.appendChild(card);
    }
    for (const warn of layout.warnings) {
        const wc = makeEl("div", "pg-card-sm is-danger");
        wc.appendChild(makeEl("div", "", warn));
        blockList.appendChild(wc);
    }
    const verdict = evaluateGroundedCacheGates(state.lastCacheEntry, state.prompt, activeChunks, getSourceVersion());
    const gcSection = makeEl("div", "pg-section");
    const gcHead = makeEl("div", "pg-section-head");
    gcHead.appendChild(makeEl("span", "pg-section-title", "GroundedCache 4-Gate Router"));
    gcHead.appendChild(makeEl("span", `pg-status-word ${verdict.safeToReuse ? "pg-status-ok" : "pg-status-warn"}`, `${verdict.passedCount}/4 PASS`));
    gcSection.appendChild(gcHead);
    gcSection.appendChild(makeEl("div", "meta", verdict.reason));
    const gateList = makeEl("div", "pg-gate-list");
    for (const g of verdict.gates) {
        const card = makeEl("div", `pg-card-sm ${g.passed ? "is-ok" : "is-danger"}`);
        const ch = makeEl("div", "pg-card-sm-head");
        ch.appendChild(makeEl("span", "", g.label));
        ch.appendChild(makeEl("span", "meta", `${g.score} / ${g.threshold}`));
        card.appendChild(ch);
        card.appendChild(makeEl("div", "meta", g.detail));
        gateList.appendChild(card);
    }
    gcSection.appendChild(gateList);
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "CacheWeaver Prefix & Block Order"));
    // RETIRE Versioned Execution Telemetry (arXiv:2610.01160)
    const retireTel = summarizeRetireTelemetry(retireState);
    const retireSection = makeEl("div", "pg-section");
    const retireHead = makeEl("div", "pg-section-head");
    retireHead.appendChild(makeEl("span", "pg-section-title", "RETIRE Versioned Streams"));
    retireHead.appendChild(makeEl("span", "meta tabular", `prefix ${getCurrentPrefixKey(activeChunks)}`));
    retireSection.appendChild(retireHead);
    const retireGrid = makeEl("div", "pg-kpi-grid-4");
    const rKpis = [
        { label: "Active", val: String(retireTel.activeStreams) },
        { label: "Revoked", val: String(retireTel.totalRevoked) },
        { label: "Stale Drops", val: String(retireTel.totalStaleDrops) },
        { label: "Warm Hits", val: String(retireTel.inheritedPrefixHits) },
    ];
    for (const k of rKpis) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val", k.val));
        retireGrid.appendChild(box);
    }
    retireSection.appendChild(retireGrid);
    const retireList = makeEl("div", "pg-retire-list");
    if (retireState.history.length === 0) {
        retireList.appendChild(makeEl("div", "meta", "Run Branch A or B to issue monotonic execution versions (v1, v2...) with abort-safe write authority."));
    }
    else {
        for (const v of retireState.history.slice(0, 8)) {
            const cls = v.status === "completed" ? "is-ok" : v.status === "revoked" ? "is-warn" : v.status === "errored" ? "is-danger" : "";
            const card = makeEl("div", `pg-card-sm ${cls}`);
            const ch = makeEl("div", "pg-card-sm-head");
            ch.appendChild(makeEl("span", "", `v${v.versionId} · Branch ${v.branchId} · ${v.status.toUpperCase()}`));
            ch.appendChild(makeEl("span", "meta", v.prefixWarm ? "WARM" : "COLD"));
            card.appendChild(ch);
            const metaBits = [
                v.prefixKey,
                v.firstTokenMs !== undefined ? `TTFT ${v.firstTokenMs}ms` : "",
                v.staleDrops > 0 ? `${v.staleDrops} stale dropped` : "",
                v.revokeReason ? v.revokeReason : "",
            ]
                .filter(Boolean)
                .join(" · ");
            card.appendChild(makeEl("div", "meta", metaBits));
            retireList.appendChild(card);
        }
    }
    retireSection.appendChild(retireList);
    container.replaceChildren(head, kpiRow, barWrap, blockList, gcSection, retireSection);
}
function renderInspectorExport(container, activeChunks) {
    const cfg = buildRunConfig(state.branchA, activeChunks);
    const code = exportInteractionsSdkCode(cfg, state.exportLang);
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "Interactions API SDK Export"));
    const langGroup = makeEl("div", "pg-btn-group");
    const langs = ["typescript", "python", "curl"];
    for (const lang of langs) {
        const btn = makeEl("button", `pg-mini-btn${state.exportLang === lang ? " active" : ""}`, lang.toUpperCase());
        btn.type = "button";
        btn.addEventListener("click", () => {
            state.exportLang = lang;
            renderDynamicPanels();
        });
        langGroup.appendChild(btn);
    }
    const copyBtn = makeEl("button", "primary-btn", "Copy Code");
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => {
        void copyText(code, copyBtn);
    });
    const meta = makeEl("div", "meta", "Uses @google/genai ai.interactions.create() with store: false, thinking_level, and cache-safe static prefix ordering.");
    const pre = makeEl("pre", "pg-code-pre", code);
    container.replaceChildren(head, langGroup, meta, copyBtn, pre);
}
function renderInspectorPapers(container) {
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "8 Verified arXiv Papers Integrated"));
    const list = makeEl("div", "pg-paper-list");
    for (const paper of PLAYGROUND_ARXIV_PAPERS) {
        const card = makeEl("div", "pg-card-sm");
        const ch = makeEl("div", "pg-card-sm-head");
        ch.appendChild(makeEl("span", "", paper.shortTitle));
        const link = makeEl("a", "pg-paper-link", paper.id);
        link.href = paper.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        ch.appendChild(link);
        card.appendChild(ch);
        card.appendChild(makeEl("div", "", paper.moduleRole));
        card.appendChild(makeEl("div", "meta", paper.keyInsight));
        list.appendChild(card);
    }
    container.replaceChildren(head, list);
}
function renderInspectorState(container) {
    const activeCount = state.patchLog.filter((e) => !e.undone).length;
    const kpiRow = makeEl("div", "pg-score-summary");
    const kpis = [
        { label: "Revision", val: `Rev ${state.patchRevision}` },
        { label: "Patches", val: String(activeCount) },
        { label: "Conflicts", val: String(state.patchConflictCount) },
    ];
    for (const k of kpis) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val", k.val));
        kpiRow.appendChild(box);
    }
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "Two-Way State & Patch Log"));
    const replayBtn = makeEl("button", "pg-mini-btn", "Replay All");
    replayBtn.type = "button";
    replayBtn.addEventListener("click", () => {
        const latest = state.patchLog.reduce((max, e) => Math.max(max, e.revision), 0);
        replayToRevision(latest);
    });
    head.appendChild(replayBtn);
    const note = makeEl("div", "meta", "AG-UI STATE_SNAPSHOT + RFC 6902 STATE_DELTA (Nightjar arXiv:2512.14805 · CA-MCP arXiv:2601.11595 · Edit Language arXiv:2608.26359). Both UI controls and Gemini tool calls write identical reversible diffs.");
    // Two-way Gemini Agent Patch box
    const agentSection = makeEl("div", "pg-section");
    const agentHead = makeEl("div", "pg-section-head");
    agentHead.appendChild(makeEl("span", "pg-section-title", "Agent Read/Write Patch"));
    agentSection.appendChild(agentHead);
    const agentWrap = makeEl("div", "pg-agent-row");
    const agentInput = makeEl("textarea", "pg-textarea");
    agentInput.id = "pgAgentPatchInput";
    agentInput.rows = 2;
    agentInput.placeholder = "e.g. Switch Branch B to gemini-3.5-flash-lite with low thinking and set recall to 75%...";
    agentInput.value = state.agentInstructionDraft;
    agentInput.addEventListener("input", () => {
        state.agentInstructionDraft = agentInput.value;
    });
    const agentBtn = makeEl("button", "primary-btn", state.agentRunning ? "Running Agent Tool Call..." : "Ask Gemini to Patch State");
    agentBtn.id = "pgRunAgentPatchBtn";
    agentBtn.type = "button";
    agentBtn.disabled = state.agentRunning;
    agentBtn.addEventListener("click", () => {
        void runAgentPatch();
    });
    agentWrap.appendChild(agentInput);
    agentWrap.appendChild(agentBtn);
    if (state.lastAgentSummary) {
        agentWrap.appendChild(makeEl("div", "meta", state.lastAgentSummary));
    }
    agentSection.appendChild(agentWrap);
    // Interactive RFC 6902 JSON Patch Applier (works 100% locally too)
    const rawSection = makeEl("div", "pg-section");
    const rawHead = makeEl("div", "pg-section-head");
    rawHead.appendChild(makeEl("span", "pg-section-title", "Apply RFC 6902 Patch"));
    const baseWrap = makeEl("div", "pg-inline-row");
    const baseLabel = makeEl("label", "meta", "baseRev:");
    baseLabel.htmlFor = "pgRawPatchBaseRev";
    const baseInput = makeEl("input", "pg-input pg-base-rev-input");
    baseInput.id = "pgRawPatchBaseRev";
    baseInput.type = "number";
    baseInput.min = "0";
    baseInput.placeholder = String(state.patchRevision);
    baseInput.value = state.rawPatchBaseRev;
    baseInput.addEventListener("input", () => {
        state.rawPatchBaseRev = baseInput.value;
    });
    baseWrap.appendChild(baseLabel);
    baseWrap.appendChild(baseInput);
    rawHead.appendChild(baseWrap);
    rawSection.appendChild(rawHead);
    const patchInput = makeEl("textarea", "pg-textarea pg-textarea-mono pg-patch-textarea");
    patchInput.id = "pgRawPatchInput";
    patchInput.value = state.rawPatchDraft;
    patchInput.addEventListener("input", () => {
        state.rawPatchDraft = patchInput.value;
    });
    const patchBtns = makeEl("div", "pg-btn-group");
    const applyRawBtn = makeEl("button", "batch-btn", "Apply Patch");
    applyRawBtn.id = "pgApplyRawPatchBtn";
    applyRawBtn.type = "button";
    applyRawBtn.addEventListener("click", () => {
        let parsed;
        try {
            parsed = JSON.parse(state.rawPatchDraft);
        }
        catch (err) {
            setBanner(`Invalid RFC 6902 JSON: ${err instanceof Error ? err.message : String(err)}`, "error");
            return;
        }
        const baseRevNum = state.rawPatchBaseRev.trim() ? Number.parseInt(state.rawPatchBaseRev.trim(), 10) : state.patchRevision;
        const revokedBefore = retireState.totalRevoked;
        const res = applyExternalPatch(parsed, "patch", "Manual RFC 6902 STATE_DELTA patch", Number.isFinite(baseRevNum) ? baseRevNum : state.patchRevision);
        if (res.ok) {
            state.rawPatchBaseRev = "";
            if (retireState.totalRevoked === revokedBefore) {
                setBanner(`Applied ${res.appliedOps.length} op(s) → Rev ${res.nextRevision}.`, "ok");
            }
        }
        else {
            setBanner(`Patch rejected: ${res.error || "validation failed"}.`, "error");
            renderDynamicPanels();
        }
    });
    const sampleBtn = makeEl("button", "pg-mini-btn", "Load Sample Ops");
    sampleBtn.type = "button";
    sampleBtn.addEventListener("click", () => {
        state.rawPatchDraft = JSON.stringify([
            { op: "test", path: "/useCacheWeaver", value: state.useCacheWeaver },
            { op: "replace", path: "/targetRecall", value: 0.78 },
            { op: "replace", path: "/structuredOutput", value: true },
            { op: "replace", path: "/branchB/thinkingLevel", value: "low" },
        ], null, 2);
        state.rawPatchBaseRev = String(state.patchRevision);
        renderDynamicPanels();
    });
    patchBtns.appendChild(applyRawBtn);
    patchBtns.appendChild(sampleBtn);
    rawSection.appendChild(patchInput);
    rawSection.appendChild(patchBtns);
    // Replayable Edit Log
    const logSection = makeEl("div", "pg-section");
    const logHead = makeEl("div", "pg-section-head");
    logHead.appendChild(makeEl("span", "pg-section-title", "Replayable Edit Log"));
    const clearLogBtn = makeEl("button", "pg-mini-btn pg-mini-btn-danger", "Reset Log");
    clearLogBtn.type = "button";
    clearLogBtn.addEventListener("click", () => {
        flushPendingTextCommit();
        const snap = captureSnapshot();
        state.baselineSnapshot = snap;
        state.lastCommittedSnapshot = snap;
        state.patchLog = [];
        state.redoStack = [];
        state.patchRevision = 0;
        state.patchConflictCount = 0;
        persistPatchLog();
        renderRevisionBadge();
        renderDynamicPanels();
        setBanner("Reset patch log baseline to current state (Rev 0).", "info");
    });
    logHead.appendChild(clearLogBtn);
    logSection.appendChild(logHead);
    const logList = makeEl("div", "pg-patch-log");
    if (state.patchLog.length === 0) {
        logList.appendChild(makeEl("div", "meta", "Edit any control, apply a patch, or ask Gemini to mutate state to record RFC 6902 diffs."));
    }
    else {
        const revEntries = [...state.patchLog].reverse();
        for (const entry of revEntries.slice(0, 30)) {
            const card = makeEl("div", `pg-patch-entry actor-${entry.actor}${entry.undone ? " is-undone" : ""}${entry.revision === state.patchRevision && !entry.undone ? " is-current" : ""}`);
            const top = makeEl("div", "pg-patch-meta");
            const left = makeEl("span", "pg-actor-tag", `Rev ${entry.revision} · ${entry.actor}${entry.undone ? " (undone)" : ""}`);
            const jumpBtn = makeEl("button", "pg-mini-btn", "Replay here");
            jumpBtn.type = "button";
            jumpBtn.addEventListener("click", () => {
                replayToRevision(entry.revision);
            });
            top.appendChild(left);
            top.appendChild(jumpBtn);
            card.appendChild(top);
            card.appendChild(makeEl("div", "", entry.summary));
            const chips = makeEl("div", "pg-patch-ops");
            for (const op of entry.ops.slice(0, 4)) {
                chips.appendChild(makeEl("span", "pg-op-chip", `${op.op} ${op.path}`));
            }
            if (entry.ops.length > 4) {
                chips.appendChild(makeEl("span", "pg-op-chip", `+${entry.ops.length - 4} more`));
            }
            if (entry.ops.length === 0) {
                chips.appendChild(makeEl("span", "pg-op-chip", summarizePatchOps(entry.ops)));
            }
            card.appendChild(chips);
            logList.appendChild(card);
        }
    }
    logSection.appendChild(logList);
    // Current STATE_SNAPSHOT Preview
    const snapSection = makeEl("div", "pg-section");
    const snapHead = makeEl("div", "pg-section-head");
    snapHead.appendChild(makeEl("span", "pg-section-title", "STATE_SNAPSHOT JSON"));
    const snapCopyBtn = makeEl("button", "pg-mini-btn", "Copy JSON");
    snapCopyBtn.type = "button";
    const snapJson = JSON.stringify({
        revision: state.patchRevision,
        snapshot: captureSnapshot(),
    }, null, 2);
    snapCopyBtn.addEventListener("click", () => {
        void copyText(snapJson, snapCopyBtn);
    });
    snapHead.appendChild(snapCopyBtn);
    snapSection.appendChild(snapHead);
    snapSection.appendChild(makeEl("pre", "pg-code-pre", snapJson));
    // DuetUI Bidirectional Context Loop (arXiv:2509.13444)
    const duetSection = makeEl("div", "pg-section");
    const duetHead = makeEl("div", "pg-section-head");
    duetHead.appendChild(makeEl("span", "pg-section-title", "DuetUI Context Loop"));
    const steering = computeDuetSteeringSummary(state.duetLoop);
    duetHead.appendChild(makeEl("span", "pg-drive-badge is-pending", steering.focusLabel));
    duetSection.appendChild(duetHead);
    duetSection.appendChild(makeEl("div", "meta", "Tracks latest direct UI edits & steering signals and injects them automatically into the next Gemini turn."));
    const duetKpis = makeEl("div", "pg-score-summary");
    for (const k of [
        { label: "Human", val: String(steering.humanSignals) },
        { label: "Agent", val: String(steering.agentSignals) },
        { label: "Accepted", val: String(steering.acceptedCount) },
    ]) {
        const box = makeEl("div", "pg-kpi");
        box.appendChild(makeEl("span", "pg-kpi-label", k.label));
        box.appendChild(makeEl("span", "pg-kpi-val tabular", k.val));
        duetKpis.appendChild(box);
    }
    duetSection.appendChild(duetKpis);
    const duetMods = synthesizeDuetModules({
        snapshot: captureSnapshot(),
        activeStreams: Number(Boolean(retireState.activeByBranch.A)) + Number(Boolean(retireState.activeByBranch.B)),
        pendingDriveQueue: state.driveQueue.filter((q) => q.status === "pending").length,
        loop: state.duetLoop,
    });
    if (duetMods.length === 0) {
        duetSection.appendChild(makeEl("div", "meta", "No pending micro-modules. Edit Playground controls to generate contextual suggestions."));
    }
    else {
        const modList = makeEl("div", "pg-drive-list");
        for (const mod of duetMods) {
            const card = makeEl("div", "pg-card-sm");
            const ch = makeEl("div", "pg-card-sm-head");
            ch.appendChild(makeEl("span", "", mod.title));
            ch.appendChild(makeEl("span", `pg-drive-badge ${mod.source === "mcp_agent" ? "is-triggered" : "is-draft"}`, mod.source === "mcp_agent" ? "MCP" : "DUET"));
            card.appendChild(ch);
            card.appendChild(makeEl("div", "meta", mod.rationale));
            const actRow = makeEl("div", "pg-drive-card-actions");
            const applyBtn = makeEl("button", "pg-mini-btn active", mod.ctaLabel);
            applyBtn.type = "button";
            applyBtn.addEventListener("click", () => {
                applyDuetTaskModule(mod);
            });
            const dismissBtn = makeEl("button", "pg-mini-btn", "Dismiss");
            dismissBtn.type = "button";
            dismissBtn.addEventListener("click", () => {
                state.duetLoop = dismissDuetModule(state.duetLoop, mod.id);
                persistDuetLoop();
                scheduleMcpWebSync(false);
                renderDynamicPanels();
            });
            actRow.append(applyBtn, dismissBtn);
            card.appendChild(actRow);
            modList.appendChild(card);
        }
        duetSection.appendChild(modList);
    }
    if (state.duetLoop.signals.length > 0) {
        const sigWrap = makeEl("div", "pg-drive-filter-row");
        for (const sig of state.duetLoop.signals.slice(0, 4)) {
            sigWrap.appendChild(makeEl("span", "pg-op-chip", `${sig.actor === "human" ? "H" : "A"}: ${sig.kind.replace(/_/g, " ")}`));
        }
        duetSection.appendChild(sigWrap);
    }
    const nextTurnBlock = buildBidirectionalContextBlock(buildLiveBidirectionalContext());
    if (nextTurnBlock) {
        const ctxDetails = makeEl("details", "pg-card-sm");
        ctxDetails.appendChild(makeEl("summary", "meta", "Next-Turn Bidirectional Context Payload (auto-injected)"));
        ctxDetails.appendChild(makeEl("pre", "pg-code-pre pg-drive-preview-box", nextTurnBlock));
        duetSection.appendChild(ctxDetails);
    }
    // MCP-Web Single-Tool Bridge (arXiv:2612.19621)
    const mcpSection = makeEl("div", "pg-section");
    const mcpHead = makeEl("div", "pg-section-head");
    mcpHead.appendChild(makeEl("span", "pg-section-title", "MCP-Web Single-Tool Bridge"));
    mcpHead.appendChild(makeEl("span", `pg-drive-badge ${state.mcpWebSyncedAt ? "is-triggered" : "is-draft"}`, state.mcpWebSyncedAt ? "LIVE SYNC" : "LOCAL"));
    mcpSection.appendChild(mcpHead);
    mcpSection.appendChild(makeEl("div", "meta", `Exposes live Playground state, Knowledge Packs, and actions as 1 unified tool (${MCP_WEB_SINGLE_TOOL_NAME}) at /api/playground/mcp-web.`));
    const mcpBtns = makeEl("div", "pg-drive-card-actions");
    const syncBtn = makeEl("button", "pg-mini-btn active", state.mcpWebSyncing ? "Syncing..." : "Sync & Poll Bridge");
    syncBtn.id = "pgMcpWebSyncBtn";
    syncBtn.type = "button";
    syncBtn.disabled = state.mcpWebSyncing;
    syncBtn.addEventListener("click", () => {
        void syncAndPollMcpWebBridge({ force: true });
    });
    const copyCfgBtn = makeEl("button", "pg-mini-btn", "Copy MCP Config");
    copyCfgBtn.type = "button";
    copyCfgBtn.addEventListener("click", () => {
        const endpoint = `${window.location.origin}/api/playground/mcp-web`;
        const snippet = buildMcpWebBridgeSnippet(endpoint);
        void copyText(snippet, copyCfgBtn);
    });
    mcpBtns.append(syncBtn, copyCfgBtn);
    mcpSection.appendChild(mcpBtns);
    const testArgs = makeEl("textarea", "pg-textarea pg-textarea-mono");
    testArgs.id = "pgMcpWebTestArgs";
    testArgs.rows = 6;
    testArgs.value = state.mcpWebTestArgsDraft;
    testArgs.addEventListener("input", () => {
        state.mcpWebTestArgsDraft = testArgs.value;
    });
    mcpSection.appendChild(testArgs);
    const runToolRow = makeEl("div", "pg-drive-card-actions");
    const runToolBtn = makeEl("button", "pg-mini-btn", "Run tools/call Locally");
    runToolBtn.id = "pgMcpWebRunLocalBtn";
    runToolBtn.type = "button";
    runToolBtn.addEventListener("click", () => {
        let parsed;
        try {
            parsed = JSON.parse(state.mcpWebTestArgsDraft);
        }
        catch (err) {
            setBanner(`Invalid MCP-Web JSON: ${err instanceof Error ? err.message : String(err)}`, "error");
            return;
        }
        const execRes = executeMcpWebToolCall(parsed, {
            revision: state.patchRevision,
            snapshot: captureSnapshot(),
            history: state.patchLog.slice(-30),
            knowledgePacks: buildMcpKnowledgePackCatalog(),
            activeStreams: Number(Boolean(retireState.activeByBranch.A)) + Number(Boolean(retireState.activeByBranch.B)),
            pendingDriveQueue: state.driveQueue.filter((q) => q.status === "pending").length,
            steering: computeDuetSteeringSummary(state.duetLoop),
            recentEdits: buildLiveBidirectionalContext().recentEdits,
        });
        if (execRes.isError || !execRes.normalizedRequest) {
            state.mcpWebLastResult = execRes.content[0]?.text || "";
            setBanner("MCP-Web tool call rejected. Check JSON schema below.", "error");
            renderDynamicPanels();
            return;
        }
        const outcome = applyMcpWebSingleToolRequest(execRes.normalizedRequest, "MCP-Web local");
        state.mcpWebCallLog = [
            {
                id: `local_${Date.now().toString(36)}`,
                method: "tools/call",
                action: execRes.normalizedRequest.action,
                ok: outcome.ok,
                timestamp: new Date().toISOString(),
            },
            ...state.mcpWebCallLog,
        ].slice(0, 8);
        setBanner(`MCP-Web ${outcome.detail}`, outcome.ok ? "ok" : "warn");
        renderDynamicPanels();
    });
    const runServerBtn = makeEl("button", "pg-mini-btn active", "Send Server JSON-RPC");
    runServerBtn.id = "pgMcpWebRunServerBtn";
    runServerBtn.type = "button";
    runServerBtn.addEventListener("click", () => {
        void (async () => {
            let parsed;
            try {
                parsed = JSON.parse(state.mcpWebTestArgsDraft);
            }
            catch (err) {
                setBanner(`Invalid MCP-Web JSON: ${err instanceof Error ? err.message : String(err)}`, "error");
                return;
            }
            await syncAndPollMcpWebBridge({ silent: true, force: true });
            try {
                const resp = await fetch("/api/playground/mcp-web", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...edgeAuthHeaders() },
                    body: JSON.stringify({
                        jsonrpc: "2.0",
                        id: `ui_${Date.now().toString(36)}`,
                        method: "tools/call",
                        params: {
                            name: MCP_WEB_SINGLE_TOOL_NAME,
                            arguments: parsed,
                        },
                    }),
                });
                const rpc = (await resp.json().catch(() => ({})));
                if (!resp.ok || rpc.error || rpc.result?.isError) {
                    state.mcpWebLastResult = rpc.result?.content?.[0]?.text || JSON.stringify(rpc, null, 2);
                    setBanner(rpc.error?.message || "Server JSON-RPC tool call rejected.", "error");
                    renderDynamicPanels();
                    return;
                }
                state.mcpWebLastResult = rpc.result?.content?.[0]?.text || JSON.stringify(rpc.result, null, 2);
                await syncAndPollMcpWebBridge({ silent: true, force: false });
                setBanner("Server JSON-RPC tools/call succeeded and synced.", "ok");
                renderDynamicPanels();
            }
            catch (err) {
                setBanner(err instanceof Error ? err.message : "Failed calling /api/playground/mcp-web.", "error");
            }
        })();
    });
    const sampleModBtn = makeEl("button", "pg-mini-btn", "Sample DuetUI Module");
    sampleModBtn.type = "button";
    sampleModBtn.addEventListener("click", () => {
        state.mcpWebTestArgsDraft = JSON.stringify({
            action: "emit_duet_module",
            module: {
                title: "Open Drive Append Queue",
                focus: "export_aikb",
                rationale: "Proposed by MCP-Web single-tool bridge to review marked drafts.",
                ctaLabel: "Open Drive",
                actionType: "set_tab",
                targetTab: "drive",
            },
        }, null, 2);
        renderDynamicPanels();
    });
    runToolRow.append(runToolBtn, runServerBtn, sampleModBtn);
    mcpSection.appendChild(runToolRow);
    if (state.mcpWebLastResult) {
        mcpSection.appendChild(makeEl("pre", "pg-code-pre pg-drive-preview-box", state.mcpWebLastResult));
    }
    if (state.mcpWebCallLog.length > 0) {
        const logMini = makeEl("div", "pg-drive-list");
        for (const c of state.mcpWebCallLog.slice(0, 4)) {
            const row = makeEl("div", "pg-card-sm-head");
            row.appendChild(makeEl("span", "meta tabular", `${c.method} · ${c.action}`));
            row.appendChild(makeEl("span", `pg-drive-badge ${c.ok ? "is-triggered" : "is-failed"}`, c.ok ? "OK" : "ERR"));
            logMini.appendChild(row);
        }
        mcpSection.appendChild(logMini);
    }
    container.replaceChildren(head, kpiRow, note, duetSection, mcpSection, agentSection, rawSection, logSection, snapSection);
}
function renderDynamicPanels() {
    const { conformal, cacheWeaver, activeChunks } = getProcessedEvidence();
    renderRevisionBadge();
    renderEvidenceList(conformal, cacheWeaver);
    renderBranchMetrics("A", state.branchA, activeChunks);
    renderBranchMetrics("B", state.branchB, activeChunks);
    renderDimSteerPanel(activeChunks);
    renderPresetsList();
    const tabs = document.querySelectorAll(".pg-tab-btn[data-pg-tab]");
    tabs.forEach((btn) => {
        const isActive = btn.dataset.pgTab === state.activeInspectorTab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
    });
    const body = domEl("pgInspectorBody");
    if (!body)
        return;
    if (state.activeInspectorTab === "peem")
        renderInspectorPeem(body, activeChunks);
    else if (state.activeInspectorTab === "state")
        renderInspectorState(body);
    else if (state.activeInspectorTab === "sted")
        renderInspectorSted(body);
    else if (state.activeInspectorTab === "cache")
        renderInspectorCache(body, cacheWeaver, activeChunks);
    else if (state.activeInspectorTab === "export")
        renderInspectorExport(body, activeChunks);
    else if (state.activeInspectorTab === "drive")
        renderInspectorDrive(body);
    else
        renderInspectorPapers(body);
    refreshAllHorizontalScrollFades(domEl("view-playground"));
}
function persistDriveConfig() {
    safeSet(PLAYGROUND_DRIVE_CFG_KEY, JSON.stringify(state.driveConfig));
}
function persistDriveQueue() {
    safeSet(PLAYGROUND_DRIVE_QUEUE_KEY, JSON.stringify(state.driveQueue));
}
function persistDriveLinked() {
    safeSet(PLAYGROUND_DRIVE_LINKED_KEY, JSON.stringify(state.driveLinkedDoc));
}
function getDriveSlotStatuses() {
    return getWorkspaceSlotStatuses() || [];
}
function getResolvedDriveSlot() {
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
function buildDriveProxyHeaders() {
    return {
        "Content-Type": "application/json",
        ...edgeAuthHeaders(),
        ...buildWorkspaceTokenHeader(),
    };
}
function formatRelativeDriveTime(iso) {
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
function createGoogleIconSvg() {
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
async function callDriveProxy(action, args, confirmed = false) {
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
    const data = (await resp.json().catch(() => ({})));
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
async function connectDriveAccount() {
    const targetSlot = getResolvedDriveSlot()?.slot || getDriveSlotStatuses()[0]?.slot || "misc";
    state.driveConnecting = true;
    state.driveError = "";
    renderDynamicPanels();
    try {
        const connected = (await connectWorkspaceSlot(targetSlot));
        if (connected?.slot) {
            state.driveConfig = normalizeDriveBridgeConfig({
                ...state.driveConfig,
                workspaceSlot: connected.slot,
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
        renderDynamicPanels();
    }
}
async function refreshDriveFolders() {
    state.driveFoldersLoading = true;
    renderDynamicPanels();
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
        state.driveFolders = rawFolders.map((f) => {
            const obj = f;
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
        renderDynamicPanels();
    }
}
async function refreshDriveInbox() {
    const slot = getResolvedDriveSlot();
    if (!slot?.connected) {
        renderDynamicPanels();
        return;
    }
    state.driveLoading = true;
    state.driveError = "";
    renderDynamicPanels();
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
        state.driveItems = rawFiles.map((f) => classifyDriveItem(f, state.driveConfig, state.driveConfig.inboxFolderName));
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
        renderDynamicPanels();
    }
}
async function readDriveItemContent(item) {
    const res = await callDriveProxy("drive_read_file", {
        fileId: item.fileId,
        mimeType: item.mimeType,
    });
    if (!res.ok) {
        state.driveError = res.error;
        setBanner(res.error, "error");
        renderDynamicPanels();
        return null;
    }
    return String(res.data.content || "");
}
function getLocalDriveSections(branchId) {
    return {
        systemInstruction: state.systemInstruction,
        prompt: state.prompt,
        output: branchId === "B" ? state.branchB.outputText : state.branchA.outputText,
    };
}
function buildFallbackDriveItem(linked) {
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
async function fetchLinkedDriveMeta(linked) {
    const metaRes = await callDriveProxy("drive_get_file_meta", {
        fileId: linked.fileId,
    });
    if (!metaRes.ok || !metaRes.data.file) {
        return state.driveItems.find((item) => item.fileId === linked.fileId) || null;
    }
    return classifyDriveItem(metaRes.data.file, state.driveConfig, state.driveConfig.inboxFolderName);
}
async function reloadLinkedDocFromDrive(linked) {
    const freshMeta = (await fetchLinkedDriveMeta(linked)) || buildFallbackDriveItem(linked);
    await loadDriveItemIntoPlayground(freshMeta, linked.branchId || "A");
}
function applyDriveSectionsPatch(sections, branchId, summary, extraMeta) {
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
    syncControlsToDom();
    recordDuetEvent("drive_queue", "human", summary);
    return revoked;
}
async function inspectLinkedDriveDiff(opts = {}) {
    const linked = state.driveLinkedDoc;
    if (!linked)
        return null;
    state.driveConflictChecking = true;
    if (!opts.silent)
        renderDynamicPanels();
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
        renderDynamicPanels();
    }
}
function resolveDriveMergeSection(field, choice) {
    const merge = state.driveConflictMerge;
    const linked = state.driveLinkedDoc;
    if (!merge || !linked)
        return;
    const branchId = linked.branchId || "A";
    const nextSections = merge.sections.map((sec) => {
        if (sec.field !== field)
            return sec;
        const chosen = choice === "local" ? sec.local : sec.remote;
        return {
            ...sec,
            status: choice === "local" ? "local_only" : "remote_only",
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
    renderDynamicPanels();
}
function applyDriveAutoMerge() {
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
    renderDynamicPanels();
}
async function previewDriveItem(item) {
    if (state.drivePreviewFileId === item.fileId) {
        state.drivePreviewFileId = null;
        state.drivePreviewText = "";
        renderDynamicPanels();
        return;
    }
    const text = await readDriveItemContent(item);
    if (text === null)
        return;
    const parsed = parseDriveMarkdownToPlayground(text, item.name);
    state.drivePreviewFileId = item.fileId;
    state.drivePreviewText = parsed.cleanMarkdown;
    renderDynamicPanels();
}
async function loadDriveItemIntoPlayground(item, branchId = "A") {
    const text = await readDriveItemContent(item);
    if (text === null)
        return;
    const parsed = parseDriveMarkdownToPlayground(text, item.name);
    const ops = buildDriveBridgeSnapshotOps({ branchId, parsed });
    if (parsed.replayMeta?.model) {
        const validModel = PLAYGROUND_MODELS.some((m) => m.id === parsed.replayMeta?.model);
        if (validModel) {
            ops.push({
                op: "replace",
                path: `/branch${branchId}/model`,
                value: parsed.replayMeta.model,
            });
        }
    }
    if (parsed.replayMeta?.thinkingLevel) {
        const modelForBranch = (parsed.replayMeta.model || (branchId === "A" ? state.branchA.model : state.branchB.model));
        const normThink = normalizeThinkingLevelForModel(modelForBranch, parsed.replayMeta.thinkingLevel);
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
            syncControlsToDom();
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
    renderDynamicPanels();
}
function queueBranchForAiKb(branchId) {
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
        systemInstruction: state.systemInstruction,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        evidenceIds: activeChunks.map((c) => c.id),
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
    const entry = {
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
    renderDynamicPanels();
    if (dup.isDuplicate) {
        setBanner(`Queued Branch ${branchId} draft, but content matches "${dup.matchedName}". Review before confirming write.`, "warn");
    }
    else {
        setBanner(`Queued Branch ${branchId} markdown for ai-kb. Review and confirm in Drive tab to write.`, "info");
    }
}
function openDriveConfirmModal(queueId, mode) {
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
        const nodes = [];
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
    const proceedBtn = domEl("pgDriveConfirmProceedBtn");
    if (proceedBtn) {
        proceedBtn.disabled = state.driveWriting;
        proceedBtn.textContent =
            state.driveConfirmMode === "update" ? "Confirm & Update Draft" : "Confirm & Write to Drive";
    }
    modal.classList.remove("hidden");
}
function closeDriveConfirmModal() {
    state.driveConfirmQueueId = null;
    domEl("pgDriveConfirmModal")?.classList.add("hidden");
}
async function confirmAndWriteDriveEntry() {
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
    const proceedBtn = domEl("pgDriveConfirmProceedBtn");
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
            renderDynamicPanels();
            return;
        }
        const fileObj = (res.data.file || {});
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
        renderDynamicPanels();
    }
}
function renderInspectorDrive(container) {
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
        renderDynamicPanels();
    });
    markerLabel.appendChild(markerInput);
    convCard.appendChild(markerLabel);
    const modeRow = makeEl("div", "pg-drive-filter-row");
    for (const mode of ["filename", "folder"]) {
        const btn = makeEl("button", `pg-mini-btn${state.driveConfig.triggerMode === mode ? " active" : ""}`, mode === "filename" ? "Filename Marker" : "Folder Marker");
        btn.type = "button";
        btn.addEventListener("click", () => {
            state.driveConfig = normalizeDriveBridgeConfig({
                ...state.driveConfig,
                triggerMode: mode,
            });
            persistDriveConfig();
            state.driveItems = state.driveItems.map((item) => classifyDriveItem(item, state.driveConfig, state.driveConfig.inboxFolderName));
            renderDynamicPanels();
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
            renderDynamicPanels();
        });
        linkActions.append(compareBtn, queueLinkedBtn, unlinkBtn);
        if (linked.webViewLink) {
            const openExt = makeEl("a", "pg-drive-link", "Drive ↗");
            openExt.href = linked.webViewLink;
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
                        const visibleLines = sec.diffLines.filter((d) => d.kind !== "same").slice(0, 14);
                        const linesToRender = visibleLines.length > 0 ? visibleLines : sec.diffLines.slice(0, 8);
                        for (const op of linesToRender) {
                            const prefix = op.kind === "add" ? "+ " : op.kind === "del" ? "- " : "  ";
                            diffLinesBox.appendChild(makeEl("div", `pg-drive-diff-line is-${op.kind}`, `${prefix}${op.line || "(blank)"}`));
                        }
                        if (sec.diffLines.filter((d) => d.kind !== "same").length > 14) {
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
                renderDynamicPanels();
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
                renderDynamicPanels();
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
                const link = makeEl("a", "pg-drive-link", "Open in Google Drive");
                link.href = entry.writtenWebViewLink;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                actions.appendChild(link);
            }
            const removeBtn = makeEl("button", "pg-mini-btn", "Discard");
            removeBtn.type = "button";
            removeBtn.addEventListener("click", () => {
                state.driveQueue = removeQueueEntry(state.driveQueue, entry.queueId);
                persistDriveQueue();
                renderDynamicPanels();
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
        const filters = [
            { id: "all", label: "All" },
            { id: "triggered", label: "Marked" },
            { id: "drafts", label: "App Drafts" },
        ];
        for (const f of filters) {
            const btn = makeEl("button", `pg-mini-btn${state.driveFilter === f.id ? " active" : ""}`, f.label);
            btn.type = "button";
            btn.addEventListener("click", () => {
                state.driveFilter = f.id;
                renderDynamicPanels();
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
                    if (item.webViewLink) {
                        const extLink = makeEl("a", "pg-drive-link", "Drive ↗");
                        extLink.href = item.webViewLink;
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
async function runAgentPatch() {
    const instruction = state.agentInstructionDraft.trim();
    if (!instruction) {
        setBanner("Enter a state-editing instruction for Gemini (e.g. switch Branch B model or tighten recall).", "warn");
        return;
    }
    flushPendingTextCommit();
    state.agentRunning = true;
    renderDynamicPanels();
    setBanner("Asking Gemini Interactions API to read STATE_SNAPSHOT & emit RFC 6902 STATE_DELTA...", "info");
    try {
        const catalog = buildAvailableEvidenceCatalog().map((c) => ({ id: c.id, title: c.title }));
        const resp = await fetch("/api/playground/agent-patch", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...edgeAuthHeaders() },
            body: JSON.stringify({
                instruction,
                snapshot: captureSnapshot(),
                revision: state.patchRevision,
                evidenceCatalog: catalog,
                history: state.patchLog.slice(-20),
                model: state.branchA.model,
                bidirectionalContext: buildLiveBidirectionalContext(),
            }),
        });
        const data = (await resp.json().catch(() => ({})));
        if (!resp.ok) {
            setBanner(data.error || `Agent patch failed (${resp.status})`, "error");
            return;
        }
        const ops = Array.isArray(data.ops) ? data.ops : [];
        if (ops.length === 0) {
            state.lastAgentSummary = data.assistantMessage || "Model inspected state and made no changes.";
            setBanner(state.lastAgentSummary, "info");
            return;
        }
        const revokedBefore = retireState.totalRevoked;
        const applied = applyExternalPatch(ops, "agent", data.rationale || instruction, typeof data.baseRevision === "number" ? data.baseRevision : state.patchRevision);
        if (applied.ok) {
            state.lastAgentSummary = `${data.assistantMessage || "Patched state."} (${ops.length} op(s) → Rev ${applied.nextRevision})`;
            state.agentInstructionDraft = "";
            if (retireState.totalRevoked === revokedBefore) {
                setBanner(`Gemini patched ${ops.length} op(s) → Rev ${applied.nextRevision}. Use Undo anytime.`, "ok");
            }
        }
        else {
            setBanner(`Agent patch conflict/rejected: ${applied.error || "failed validation"}.`, "error");
        }
    }
    catch (err) {
        setBanner(`Network error calling /api/playground/agent-patch: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    finally {
        state.agentRunning = false;
        renderDynamicPanels();
    }
}
async function consumeSseStream(resp, onEvent) {
    if (!resp.body) {
        throw new Error("Streaming response body is unavailable.");
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const processBlock = (block) => {
        const lines = block.split("\n");
        let eventName = "message";
        const dataLines = [];
        for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (line.startsWith("event:"))
                eventName = line.slice(6).trim();
            else if (line.startsWith("data:"))
                dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0)
            return;
        try {
            const parsed = JSON.parse(dataLines.join("\n"));
            onEvent(eventName, parsed);
        }
        catch (err) {
            console.warn("[playground] Skipping malformed SSE event frame:", err);
        }
    };
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        buffer += decoder.decode(value, { stream: true });
        let sep = buffer.indexOf("\n\n");
        while (sep >= 0) {
            const block = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            if (block.trim())
                processBlock(block);
            sep = buffer.indexOf("\n\n");
        }
    }
    if (buffer.trim())
        processBlock(buffer);
}
async function runBranch(label) {
    const branch = label === "A" ? state.branchA : state.branchB;
    if (!state.prompt.trim()) {
        setBanner("Enter a prompt before running the playground.", "warn");
        return;
    }
    // Abort any prior in-flight request on this branch before issuing a new monotonic versionId.
    const prevCtrl = branchControllers[label];
    if (prevCtrl) {
        branchControllers[label] = null;
        prevCtrl.abort();
    }
    const { activeChunks } = getProcessedEvidence();
    const prefixKey = getCurrentPrefixKey(activeChunks);
    const issued = issueExecutionVersion(retireState, label, prefixKey);
    const versionId = issued.version.versionId;
    const controller = new AbortController();
    branchControllers[label] = controller;
    const cfg = buildRunConfig(branch, activeChunks);
    branch.running = true;
    branch.outputText = "";
    branch.thoughts = "";
    branch.latencyMs = 0;
    branch.outputTokensEst = 0;
    branch.lastLivePeem = null;
    syncBranchControls(label, branch);
    recordDuetEvent("branch_run", "human", `Started Branch ${label} v${versionId} (${branch.model})`);
    renderDynamicPanels();
    scheduleMcpWebSync(false, 80);
    const warmLabel = issued.version.prefixWarm ? "warm CacheWeaver prefix" : "cold prefix";
    const supersedeNote = issued.revokedPrior ? ` (superseded v${issued.revokedPrior.versionId})` : "";
    setBanner(`Streaming Branch ${label} v${versionId}${supersedeNote} · ${warmLabel} (${branch.model})...`, "info");
    try {
        const resp = await fetch("/api/playground/run-stream", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...edgeAuthHeaders(),
            },
            body: JSON.stringify({
                ...cfg,
                branchId: label,
                versionId,
                prefixKey,
                bidirectionalContext: buildLiveBidirectionalContext(),
            }),
            signal: controller.signal,
        });
        if (!resp.ok) {
            const errData = (await resp.json().catch(() => ({})));
            const msg = String(errData.error || `Request failed (${resp.status})`);
            if (failExecutionVersion(retireState, label, versionId, msg)) {
                setBanner(msg, "error");
            }
            return;
        }
        const contentType = resp.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream")) {
            const msg = "Server did not return an SSE event stream.";
            if (failExecutionVersion(retireState, label, versionId, msg)) {
                setBanner(msg, "error");
            }
            return;
        }
        await consumeSseStream(resp, (eventName, data) => {
            const evVersion = typeof data.versionId === "number" ? data.versionId : versionId;
            if (eventName === "delta") {
                const chunk = String(data.text || "");
                const auth = authorizeChunkWrite(retireState, label, evVersion, chunk.length);
                if (!auth.allowed)
                    return;
                branch.outputText += chunk;
                branch.outputTokensEst = estimateTokens(branch.outputText);
                const outEl = domEl(`pgOutput${label}`);
                if (outEl && document.activeElement !== outEl)
                    outEl.value = branch.outputText;
                renderBranchMetrics(label, branch, activeChunks);
                if (auth.isFirstToken)
                    syncBranchControls(label, branch);
            }
            else if (eventName === "thought") {
                const auth = authorizeChunkWrite(retireState, label, evVersion, 0);
                if (!auth.allowed)
                    return;
                branch.thoughts = `${branch.thoughts}${String(data.text || "")}`.slice(0, 4000);
                syncBranchControls(label, branch);
            }
            else if (eventName === "complete") {
                const completedOk = completeExecutionVersion(retireState, label, evVersion);
                if (!completedOk)
                    return;
                if (typeof data.text === "string")
                    branch.outputText = data.text;
                if (typeof data.thoughts === "string")
                    branch.thoughts = data.thoughts;
                branch.latencyMs = Number(data.latencyMs || 0);
                branch.outputTokensEst = Number(data.outputTokensEst || estimateTokens(branch.outputText));
                branch.lastLivePeem = null;
                state.recentSequences.push(activeChunks.map((c) => c.id));
                persistRecentSequences();
                state.lastCacheEntry = {
                    key: `live-v${evVersion}-${Date.now()}`,
                    query: state.prompt,
                    evidenceIds: activeChunks.map((c) => c.id),
                    sourceVersion: getSourceVersion(),
                    responseText: branch.outputText,
                    model: branch.model,
                    thinkingLevel: branch.thinkingLevel,
                    createdAt: new Date().toISOString(),
                };
                persistCacheEntry();
                setBanner(`Branch ${label} v${evVersion} completed in ${branch.latencyMs}ms (TTFT ${Number(data.firstTokenMs || branch.latencyMs)}ms · ${warmLabel}).`, "ok");
                commitStateDelta("agent", `Branch ${label} v${evVersion} output (${branch.model})`);
            }
            else if (eventName === "revoked") {
                const reason = String(data.reason || "revoked_on_server");
                const cur = retireState.activeByBranch[label];
                if (cur && cur.versionId === evVersion && cur.status === "streaming") {
                    revokeBranchVersion(retireState, label, reason, { invalidatePrefix: false });
                    branch.running = false;
                    setBanner(`Branch ${label} v${evVersion} revoked on server (${reason}).`, "warn");
                }
            }
            else if (eventName === "error") {
                const msg = String(data.error || "Streaming error.");
                if (failExecutionVersion(retireState, label, evVersion, msg)) {
                    setBanner(msg, "error");
                }
            }
        });
    }
    catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        if (!isAbort) {
            const msg = `Network error calling /api/playground/run-stream: ${err instanceof Error ? err.message : String(err)}`;
            if (failExecutionVersion(retireState, label, versionId, msg)) {
                setBanner(msg, "error");
            }
        }
    }
    finally {
        if (branchControllers[label] === controller) {
            branchControllers[label] = null;
        }
        if (retireState.activeByBranch[label]?.versionId === versionId) {
            branch.running = false;
        }
        syncBranchControls(label, branch);
        renderDynamicPanels();
        scheduleMcpWebSync(false, 120);
    }
}
async function runLivePeemJudge() {
    if (!state.prompt.trim() || !state.branchA.outputText.trim()) {
        setBanner("Provide both a prompt and Branch A output before running the live PEEM judge.", "warn");
        return;
    }
    const { activeChunks } = getProcessedEvidence();
    setBanner("Running live PEEM 9-axis structured-JSON judge via gemini-3.5-flash-lite...", "info");
    try {
        const resp = await fetch("/api/playground/evaluate", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...edgeAuthHeaders() },
            body: JSON.stringify({
                prompt: state.prompt,
                responseText: state.branchA.outputText,
                systemInstruction: state.systemInstruction,
                evidence: activeChunks,
            }),
        });
        const data = (await resp.json().catch(() => ({})));
        if (!resp.ok) {
            setBanner(data.error || `Live PEEM judge failed (${resp.status})`, "error");
            return;
        }
        if (data.report) {
            state.branchA.lastLivePeem = data.report;
            setBanner(`Live PEEM judge scored ${data.report.overallScore}/5 overall.`, "ok");
            renderDynamicPanels();
        }
    }
    catch (err) {
        setBanner(`Network error calling /api/playground/evaluate: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
}
async function runPeemRewrite() {
    if (!state.prompt.trim()) {
        setBanner("Enter a prompt first to run PEEM zero-shot rewrite.", "warn");
        return;
    }
    const { activeChunks } = getProcessedEvidence();
    setBanner("Rewriting prompt from weakest PEEM rubric axes...", "info");
    try {
        const resp = await fetch("/api/playground/rewrite", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...edgeAuthHeaders() },
            body: JSON.stringify({
                prompt: state.prompt,
                systemInstruction: state.systemInstruction,
                responseText: state.branchA.outputText,
                evidence: activeChunks,
                axisTargets: state.dimSteerAxes,
                bidirectionalContext: buildLiveBidirectionalContext(),
            }),
        });
        const data = (await resp.json().catch(() => ({})));
        if (!resp.ok) {
            setBanner(data.error || `PEEM rewrite failed (${resp.status})`, "error");
            return;
        }
        if (data.rewrittenPrompt) {
            state.prompt = data.rewrittenPrompt;
            syncControlsToDom();
            commitStateDelta("agent", `PEEM rewrite (${(data.targetedAxes || []).join(", ") || "prompt"})`);
            renderDynamicPanels();
            setBanner(`Rewrote prompt targeting: ${(data.targetedAxes || []).join(", ")}.`, "ok");
        }
    }
    catch (err) {
        setBanner(`Network error calling /api/playground/rewrite: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
}
function populateStaticSelectors() {
    const tplSelect = domEl("pgTemplateSelect");
    if (tplSelect) {
        tplSelect.replaceChildren(...PLAYGROUND_TEMPLATES.map((t) => {
            const opt = makeEl("option", "", `${t.title} (${t.category})`);
            opt.value = t.id;
            return opt;
        }));
    }
    for (const label of ["A", "B"]) {
        const modelSel = domEl(`pgModel${label}`);
        if (!modelSel)
            continue;
        modelSel.replaceChildren(...PLAYGROUND_MODELS.map((m) => {
            const opt = makeEl("option", "", m.label);
            opt.value = m.id;
            return opt;
        }));
    }
    const catalog = buildAvailableEvidenceCatalog();
    const addSel = domEl("pgAddEvidenceSelect");
    if (addSel) {
        addSel.replaceChildren(...catalog.map((c) => {
            const opt = makeEl("option", "", `${c.title} [${c.id}]`);
            opt.value = c.id;
            return opt;
        }));
    }
}
export function loadMixIntoPlayground() {
    if (!state.initialized)
        initPlayground();
    const catalog = buildAvailableEvidenceCatalog();
    const picked = [];
    for (const packName of selectedPacks) {
        const found = catalog.find((c) => c.id === packName);
        if (found)
            picked.push(found);
    }
    for (const extraUrl of selectedExtraUrls) {
        const id = extraUrl.split("/").pop()?.replace(/\.md$/i, "") || `url-${picked.length + 1}`;
        picked.push({
            id,
            title: `Selected URL: ${id}`,
            subject: "Mix URL",
            text: `External knowledge bundle source: ${extraUrl}`,
            url: extraUrl,
            sourceVersion: getSourceVersion(),
            tokensEst: estimateTokens(extraUrl) + 12,
        });
    }
    if (picked.length > 0) {
        state.evidence = picked;
        commitStateDelta("user", `Loaded ${picked.length} item(s) from Packs Mix`);
        setBanner(`Loaded ${picked.length} item(s) from your Packs Mix with Conformal Filter & CacheWeaver enabled.`, "ok");
    }
    else {
        setBanner("No items selected in Packs Mix yet — showing default evidence.", "warn");
    }
    renderDynamicPanels();
}
function bindEvents() {
    const root = domEl("view-playground");
    if (!root || root.dataset.bound === "1")
        return;
    root.dataset.bound = "1";
    domEl("pgTemplateSelect")?.addEventListener("change", (evt) => {
        const val = evt.target.value;
        applyTemplate(val);
    });
    domEl("pgSystemInput")?.addEventListener("input", (evt) => {
        state.systemInstruction = evt.target.value;
        revokeAllStreamsForEdit("system_instruction_changed", true);
        scheduleTextCommit("Edited system instruction");
        renderDynamicPanels();
    });
    domEl("pgPromptInput")?.addEventListener("input", (evt) => {
        state.prompt = evt.target.value;
        // Volatile prompt edit revokes in-flight writes but keeps CacheWeaver static prefix warm!
        revokeAllStreamsForEdit("prompt_edited", false);
        scheduleTextCommit("Edited prompt task");
        renderDynamicPanels();
    });
    domEl("pgStructuredToggle")?.addEventListener("change", (evt) => {
        state.structuredOutput = evt.target.checked;
        revokeAllStreamsForEdit("schema_mode_changed", true);
        commitStateDelta("user", `${state.structuredOutput ? "Enabled" : "Disabled"} structured JSON output`);
        syncControlsToDom();
        renderDynamicPanels();
    });
    domEl("pgSchemaInput")?.addEventListener("input", (evt) => {
        state.jsonSchemaText = evt.target.value;
        revokeAllStreamsForEdit("json_schema_changed", true);
        scheduleTextCommit("Edited JSON schema");
        renderDynamicPanels();
    });
    domEl("pgRecallSlider")?.addEventListener("input", (evt) => {
        const prevPrefixKey = getCurrentPrefixKey();
        const pct = Number(evt.target.value || 90);
        state.targetRecall = Math.max(0.5, Math.min(0.99, pct / 100));
        const valEl = domEl("pgRecallValue");
        if (valEl)
            valEl.textContent = `${Math.round(state.targetRecall * 100)}%`;
        if (getCurrentPrefixKey() !== prevPrefixKey) {
            revokeAllStreamsForEdit("recall_threshold_changed", true);
        }
        scheduleTextCommit(`Set Conformal recall target to ${Math.round(state.targetRecall * 100)}%`);
        renderDynamicPanels();
    });
    domEl("pgCacheWeaverToggle")?.addEventListener("change", (evt) => {
        flushPendingTextCommit();
        state.useCacheWeaver = evt.target.checked;
        revokeAllStreamsForEdit("cacheweaver_toggled", true);
        commitStateDelta("user", `${state.useCacheWeaver ? "Enabled" : "Disabled"} CacheWeaver prefix ordering`);
        renderDynamicPanels();
    });
    domEl("pgSeedInput")?.addEventListener("input", (evt) => {
        state.seedText = evt.target.value;
        scheduleTextCommit("Updated generation seed");
        renderDynamicPanels();
    });
    domEl("pgAddEvidenceBtn")?.addEventListener("click", () => {
        const sel = domEl("pgAddEvidenceSelect");
        if (!sel?.value)
            return;
        const catalog = buildAvailableEvidenceCatalog();
        const match = catalog.find((c) => c.id === sel.value);
        if (match && !state.evidence.some((e) => e.id === match.id)) {
            state.evidence.push(match);
            revokeAllStreamsForEdit("evidence_changed", true);
            commitStateDelta("user", `Attached evidence "${match.id}"`);
            setBanner(`Attached "${match.title}" to evidence prefix.`, "ok");
            renderDynamicPanels();
        }
    });
    domEl("pgLoadMixBtn")?.addEventListener("click", () => {
        revokeAllStreamsForEdit("mix_reloaded", true);
        loadMixIntoPlayground();
    });
    domEl("pgForkBtn")?.addEventListener("click", () => {
        state.splitEnabled = !state.splitEnabled;
        commitStateDelta("user", `${state.splitEnabled ? "Shown" : "Hidden"} Branch B`);
        syncControlsToDom();
        renderDynamicPanels();
    });
    domEl("pgUndoBtn")?.addEventListener("click", () => {
        undoLastPatch();
    });
    domEl("pgRedoBtn")?.addEventListener("click", () => {
        redoNextPatch();
    });
    root.addEventListener("keydown", (evt) => {
        const target = evt.target;
        const tag = target?.tagName || "";
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT")
            return;
        if ((evt.metaKey || evt.ctrlKey) && evt.key.toLowerCase() === "z") {
            evt.preventDefault();
            if (evt.shiftKey)
                redoNextPatch();
            else
                undoLastPatch();
        }
    });
    domEl("pgSavePresetBtn")?.addEventListener("click", () => {
        const nameInput = domEl("pgPresetNameInput");
        const rawName = (nameInput?.value || "").trim();
        const fallbackName = state.prompt.slice(0, 32).trim() || "Saved Playground Preset";
        const name = rawName || fallbackName;
        const preset = {
            id: `pg-${Date.now()}`,
            name,
            model: state.branchA.model,
            thinkingLevel: state.branchA.thinkingLevel,
            systemInstruction: state.systemInstruction,
            prompt: state.prompt,
            structuredOutput: state.structuredOutput,
            jsonSchemaText: state.jsonSchemaText,
            targetRecall: state.targetRecall,
            evidenceIds: state.evidence.map((e) => e.id),
            savedAt: new Date().toISOString(),
        };
        state.presets.unshift(preset);
        state.presets = state.presets.slice(0, 20);
        if (nameInput)
            nameInput.value = "";
        persistPresets();
        renderPresetsList();
        setBanner(`Saved preset "${name}" locally.`, "ok");
    });
    domEl("pgSendToTutorBtn")?.addEventListener("click", () => {
        const { activeChunks } = getProcessedEvidence();
        const seedPrompt = `${state.prompt}\n\n[Playground System Instruction]: ${state.systemInstruction}\n[Attached Evidence IDs]: ${activeChunks.map((c) => c.id).join(", ")}`;
        void getFeatureHooks().openProjectTutorWithSeed({ title: "Playground Prompt", question: seedPrompt, urls: activeChunks.map((c) => c.url).filter(Boolean) }, { switchHome: true });
    });
    domEl("pgRewriteBtn")?.addEventListener("click", () => {
        void runPeemRewrite();
    });
    domEl("pgDiffModeOutputBtn")?.addEventListener("click", () => {
        state.dimSteerDiffMode = "output";
        renderDynamicPanels();
    });
    domEl("pgDiffModePromptBtn")?.addEventListener("click", () => {
        state.dimSteerDiffMode = "prompt";
        renderDynamicPanels();
    });
    domEl("pgAxisResetBtn")?.addEventListener("click", () => {
        state.dimSteerAxes = normalizeDimSteerAxes(DEFAULT_DIMSTEER_AXES);
        persistDimSteerAxes();
        commitStateDelta("user", "Reset DimSteer axes to Balanced (50)");
        syncControlsToDom();
        renderDynamicPanels();
        setBanner("Reset all 4 DimSteer authoring axes to Balanced (50).", "info");
    });
    domEl("pgCompilePeemSlidersBtn")?.addEventListener("click", () => {
        compileAxisSlidersToPrompt();
    });
    domEl("pgCacheCheckBtn")?.addEventListener("click", () => {
        state.activeInspectorTab = "cache";
        const { activeChunks } = getProcessedEvidence();
        const verdict = evaluateGroundedCacheGates(state.lastCacheEntry, state.prompt, activeChunks, getSourceVersion());
        setBanner(verdict.reason, verdict.safeToReuse ? "ok" : "warn");
        renderDynamicPanels();
    });
    domEl("pgRunABtn")?.addEventListener("click", () => {
        void runBranch("A");
    });
    domEl("pgRunBBtn")?.addEventListener("click", () => {
        if (!state.splitEnabled) {
            state.splitEnabled = true;
            syncControlsToDom();
        }
        void runBranch("B");
    });
    domEl("pgClearOutputsBtn")?.addEventListener("click", () => {
        state.branchA.outputText = "";
        state.branchA.thoughts = "";
        state.branchA.latencyMs = 0;
        state.branchA.outputTokensEst = 0;
        state.branchA.lastLivePeem = null;
        state.branchB.outputText = "";
        state.branchB.thoughts = "";
        state.branchB.latencyMs = 0;
        state.branchB.outputTokensEst = 0;
        state.branchB.lastLivePeem = null;
        commitStateDelta("user", "Cleared branch outputs");
        syncControlsToDom();
        renderDynamicPanels();
        setBanner("Cleared branch outputs.", "info");
    });
    for (const label of ["A", "B"]) {
        const branch = label === "A" ? state.branchA : state.branchB;
        domEl(`pgStop${label}`)?.addEventListener("click", () => {
            stopBranchStream(label, "manual_stop", false);
            renderDynamicPanels();
        });
        domEl(`pgModel${label}`)?.addEventListener("change", (evt) => {
            stopBranchStream(label, "model_changed", false);
            branch.model = evt.target.value;
            branch.thinkingLevel = normalizeThinkingLevelForModel(branch.model, branch.thinkingLevel);
            commitStateDelta("user", `Branch ${label} model → ${branch.model}`);
            syncBranchControls(label, branch);
            renderDynamicPanels();
        });
        domEl(`pgThink${label}`)?.addEventListener("change", (evt) => {
            stopBranchStream(label, "thinking_level_changed", false);
            branch.thinkingLevel = evt.target.value;
            commitStateDelta("user", `Branch ${label} thinking → ${branch.thinkingLevel}`);
            renderDynamicPanels();
        });
        domEl(`pgOutput${label}`)?.addEventListener("input", (evt) => {
            branch.outputText = evt.target.value;
            branch.outputTokensEst = estimateTokens(branch.outputText);
            branch.lastLivePeem = null;
            scheduleTextCommit(`Edited Branch ${label} output`);
            renderDynamicPanels();
        });
    }
    document.querySelectorAll(".pg-tab-btn[data-pg-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const tab = (btn.dataset.pgTab || "peem");
            state.activeInspectorTab = tab;
            renderDynamicPanels();
        });
    });
    domEl("pgJumpExportBtn")?.addEventListener("click", () => {
        state.activeInspectorTab = "export";
        renderDynamicPanels();
    });
    domEl("pgQueueABtn")?.addEventListener("click", () => {
        queueBranchForAiKb("A");
    });
    domEl("pgQueueBBtn")?.addEventListener("click", () => {
        queueBranchForAiKb("B");
    });
    domEl("pgDriveConfirmCancelBtn")?.addEventListener("click", () => {
        closeDriveConfirmModal();
    });
    domEl("pgDriveConfirmProceedBtn")?.addEventListener("click", () => {
        void confirmAndWriteDriveEntry();
    });
    domEl("pgDriveConfirmModal")?.addEventListener("click", (evt) => {
        if (evt.target === domEl("pgDriveConfirmModal")) {
            closeDriveConfirmModal();
        }
    });
}
export function initPlayground() {
    if (state.initialized) {
        renderDynamicPanels();
        return;
    }
    state.initialized = true;
    state.presets = loadStoredJson(PLAYGROUND_PRESETS_KEY, []);
    state.recentSequences = loadStoredJson(PLAYGROUND_SEQ_KEY, [
        ["distilled-all", "sbi-po-oral-02"],
        ["distilled-all", "interview-drill-2026-12-20"],
    ]);
    state.lastCacheEntry = loadStoredJson(PLAYGROUND_CACHE_KEY, null);
    state.driveConfig = normalizeDriveBridgeConfig(loadStoredJson(PLAYGROUND_DRIVE_CFG_KEY, DEFAULT_DRIVE_BRIDGE_CONFIG));
    state.driveQueue = loadStoredJson(PLAYGROUND_DRIVE_QUEUE_KEY, []);
    state.driveLinkedDoc = loadStoredJson(PLAYGROUND_DRIVE_LINKED_KEY, null);
    state.dimSteerAxes = normalizeDimSteerAxes(loadStoredJson(PLAYGROUND_DIMSTEER_KEY, DEFAULT_DIMSTEER_AXES));
    state.duetLoop = sanitizeDuetContextLoop(loadStoredJson(PLAYGROUND_DUET_LOOP_KEY, null));
    subscribeWorkspaceAuthChanges(() => {
        if (state.activeInspectorTab === "drive") {
            renderDynamicPanels();
        }
    });
    const catalog = buildAvailableEvidenceCatalog();
    const preferredIds = [
        "distilled-all",
        "daily-briefing-2026-12-20",
        "daily-briefing-2026-12-16",
        "sbi-po-oral-02",
    ];
    const preferred = preferredIds
        .map((id) => catalog.find((c) => c.id === id))
        .filter((c) => Boolean(c));
    state.evidence = preferred.length >= 2 ? preferred : catalog.slice(0, 4);
    populateStaticSelectors();
    bindEvents();
    const storedLog = loadStoredJson(PLAYGROUND_PATCH_LOG_KEY, null);
    if (storedLog && storedLog.baseline && Array.isArray(storedLog.entries) && storedLog.entries.length > 0) {
        state.baselineSnapshot = cloneSnapshot(storedLog.baseline);
        state.patchLog = storedLog.entries.slice(-MAX_PATCH_LOG_ENTRIES);
        state.patchConflictCount = Number(storedLog.conflictCount || 0);
        const replayed = replayPatchLog(state.baselineSnapshot, state.patchLog);
        if (!replayed.error) {
            hydrateFromSnapshot(replayed.snapshot);
            const hasDimSteerOps = state.patchLog.some((e) => !e.undone && e.ops.some((op) => op.path.startsWith("/dimSteerAxes")));
            if (!hasDimSteerOps) {
                const savedAxes = loadStoredJson(PLAYGROUND_DIMSTEER_KEY, null);
                if (savedAxes) {
                    state.dimSteerAxes = normalizeDimSteerAxes(savedAxes);
                    state.baselineSnapshot = cloneSnapshot({
                        ...state.baselineSnapshot,
                        dimSteerAxes: state.dimSteerAxes,
                    });
                    replayed.snapshot = cloneSnapshot({
                        ...replayed.snapshot,
                        dimSteerAxes: state.dimSteerAxes,
                    });
                }
            }
            state.lastCommittedSnapshot = replayed.snapshot;
            state.patchRevision = replayed.revision;
            state.redoStack = state.patchLog.filter((e) => e.undone).sort((a, b) => b.revision - a.revision);
            syncControlsToDom();
            renderDynamicPanels();
            startMcpWebPolling();
            void syncAndPollMcpWebBridge({ silent: true, force: true });
            setBanner(`Restored Rev ${state.patchRevision} from ${replayed.appliedCount} replayed RFC 6902 patch(es).`, "info");
            return;
        }
    }
    state.splitEnabled = typeof window !== "undefined" ? window.innerWidth >= 900 : true;
    applyTemplate("grounded-qa");
    const initialSnap = captureSnapshot();
    state.baselineSnapshot = initialSnap;
    state.lastCommittedSnapshot = initialSnap;
    state.patchRevision = 0;
    state.patchLog = [];
    state.redoStack = [];
    renderRevisionBadge();
    startMcpWebPolling();
    void syncAndPollMcpWebBridge({ silent: true, force: true });
}
export function renderPlaygroundView() {
    initPlayground();
    startMcpWebPolling();
    void syncAndPollMcpWebBridge({ silent: true });
}
