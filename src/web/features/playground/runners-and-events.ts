import { PLAYGROUND_ARXIV_PAPERS, PLAYGROUND_MODELS, PLAYGROUND_TEMPLATES, analyzeThinkingTrajectory, auditCiteGuardSentences, buildCacheSafeBlockLayout, computeStedSimilarity, estimateTokens, evaluateGroundedCacheGates, evaluatePeemHeuristic, exportInteractionsSdkCode, filterContextConformal, getModelSpec, normalizeThinkingLevelForModel, orderEvidenceCacheWeaver, validateJsonAgainstSimpleSchema, } from "../../../research/studio/playground-core.js";
import { applyJsonPatchWithLog, cloneSnapshot, createSnapshotDiffOps, replayPatchLog, revertPatchEntry, summarizePatchOps, } from "../../../research/studio/playground-patch.js";
import { authorizeChunkWrite, completeExecutionVersion, computeCachePrefixKey, createRetireState, failExecutionVersion, issueExecutionVersion, revokeBranchVersion, revokeStreamsOnRevision, summarizeRetireTelemetry, } from "../../../research/studio/playground-retire.js";
import { DEFAULT_DRIVE_BRIDGE_CONFIG, buildBridgeFilename, buildDriveBridgeSnapshotOps, checkDuplicateDraft, classifyDriveItem, computeNormalizedContentHash, detectDriveConflict, diffMarkdownLines, enqueueDraftEntry, mergeDriveMarkdownThreeWay, normalizeDriveBridgeConfig, parseDriveMarkdownToPlayground, removeQueueEntry, serializePlaygroundRunToMarkdown, updateQueueEntry, } from "../../../lib/playground-drive-bridge.mjs";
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
  type PlaygroundBranchId,
  type PlaygroundCacheEntry,
  type PlaygroundDimSteerAxes,
  type PlaygroundDriveConfig,
  type PlaygroundDriveLinkedDoc,
  type PlaygroundDriveQueueEntry,
  type PlaygroundEvidenceItem,
  type PlaygroundInspectorTab,
  type PlaygroundPatchLogEntry,
  type PlaygroundPeemReport,
  type PlaygroundPreset,
  type PlaygroundSnapshot,
} from "./state.js";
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
import {
  persistDriveConfig,
  persistDriveQueue,
  persistDriveLinked,
  getDriveSlotStatuses,
  getResolvedDriveSlot,
  buildDriveProxyHeaders,
  formatRelativeDriveTime,
  createGoogleIconSvg,
  callDriveProxy,
  connectDriveAccount,
  refreshDriveFolders,
  refreshDriveInbox,
  readDriveItemContent,
  getLocalDriveSections,
  buildFallbackDriveItem,
  fetchLinkedDriveMeta,
  reloadLinkedDocFromDrive,
  applyDriveSectionsPatch,
  inspectLinkedDriveDiff,
  resolveDriveMergeSection,
  applyDriveAutoMerge,
  previewDriveItem,
  loadDriveItemIntoPlayground,
  queueBranchForAiKb,
  openDriveConfirmModal,
  closeDriveConfirmModal,
  confirmAndWriteDriveEntry,
  renderInspectorDrive,
} from "./drive-bridge.js";
import {
  applyTemplate,
  syncControlsToDom,
  syncBranchControls,
  getCurrentPrefixKey,
  stopBranchStream,
  revokeAllStreamsForEdit,
  renderBanner,
  renderEvidenceList,
  renderPresetsList,
  renderBranchMetrics,
  persistDimSteerAxes,
  renderDiffSegmentsInto,
  formatSignedNumber,
  renderDimSteerPanel,
  compileAxisSlidersToPrompt,
  statusClassForScore,
  renderInspectorPeem,
  renderInspectorSted,
  renderInspectorCache,
  renderInspectorExport,
  renderInspectorPapers,
  renderInspectorState,
  renderDynamicPanels,
} from "./render-panels.js";

export async function runAgentPatch() {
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
        const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
            setBanner(String(data.error || `Agent patch failed (${resp.status})`), "error");
            return;
        }
        const ops = Array.isArray(data.ops) ? data.ops : [];
        if (ops.length === 0) {
            state.lastAgentSummary = String(data.assistantMessage || "Model inspected state and made no changes.");
            setBanner(state.lastAgentSummary, "info");
            return;
        }
        const revokedBefore = retireState.totalRevoked;
        const applied = applyExternalPatch(ops, "agent", String(data.rationale || instruction), typeof data.baseRevision === "number" ? data.baseRevision : state.patchRevision);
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
export async function consumeSseStream(resp: Response, onEvent: (eventName: string, data: Record<string, unknown>) => void): Promise<void> {
    if (!resp.body) {
        throw new Error("Streaming response body is unavailable.");
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const processBlock = (block: string) => {
        const lines = block.split("\n");
        let eventName = "message";
        const dataLines: string[] = [];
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
            const parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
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
export async function runBranch(label: PlaygroundBranchId): Promise<void> {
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
            const errData = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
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
                const outEl = domEl<HTMLTextAreaElement>(`pgOutput${label}`);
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
                    model: branch.model as PlaygroundCacheEntry["model"],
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
export async function runLivePeemJudge() {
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
        const data = (await resp.json().catch(() => ({}))) as { error?: string; report?: PlaygroundPeemReport };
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
export async function runPeemRewrite() {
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
        const data = (await resp.json().catch(() => ({}))) as { error?: string; rewrittenPrompt?: string; targetedAxes?: string[] };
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
export function populateStaticSelectors() {
    const tplSelect = domEl("pgTemplateSelect");
    if (tplSelect) {
        tplSelect.replaceChildren(...(PLAYGROUND_TEMPLATES as Array<{ id: string; title: string; category: string }>).map((t) => {
            const opt = makeEl("option", "", `${t.title} (${t.category})`);
            opt.value = t.id;
            return opt;
        }));
    }
    for (const label of ["A", "B"] as const) {
        const modelSel = domEl(`pgModel${label}`);
        if (!modelSel)
            continue;
        modelSel.replaceChildren(...(PLAYGROUND_MODELS as Array<{ id: string; label: string }>).map((m) => {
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
export function loadMixIntoPlayground(): void {
    if (!state.initialized)
        initPlayground();
    const catalog = buildAvailableEvidenceCatalog();
    const picked: PlaygroundEvidenceItem[] = [];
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
export function bindEvents() {
    const root = domEl("view-playground");
    if (!root || root.dataset.bound === "1")
        return;
    root.dataset.bound = "1";
    domEl("pgTemplateSelect")?.addEventListener("change", (evt: Event) => {
        const val = (evt.target as HTMLSelectElement).value;
        applyTemplate(val);
    });
    domEl("pgSystemInput")?.addEventListener("input", (evt: Event) => {
        state.systemInstruction = (evt.target as HTMLTextAreaElement).value;
        revokeAllStreamsForEdit("system_instruction_changed", true);
        scheduleTextCommit("Edited system instruction");
        renderDynamicPanels();
    });
    domEl("pgPromptInput")?.addEventListener("input", (evt: Event) => {
        state.prompt = (evt.target as HTMLTextAreaElement).value;
        // Volatile prompt edit revokes in-flight writes but keeps CacheWeaver static prefix warm!
        revokeAllStreamsForEdit("prompt_edited", false);
        scheduleTextCommit("Edited prompt task");
        renderDynamicPanels();
    });
    domEl("pgStructuredToggle")?.addEventListener("change", (evt: Event) => {
        state.structuredOutput = (evt.target as HTMLInputElement).checked;
        revokeAllStreamsForEdit("schema_mode_changed", true);
        commitStateDelta("user", `${state.structuredOutput ? "Enabled" : "Disabled"} structured JSON output`);
        syncControlsToDom();
        renderDynamicPanels();
    });
    domEl("pgSchemaInput")?.addEventListener("input", (evt: Event) => {
        state.jsonSchemaText = (evt.target as HTMLTextAreaElement).value;
        revokeAllStreamsForEdit("json_schema_changed", true);
        scheduleTextCommit("Edited JSON schema");
        renderDynamicPanels();
    });
    domEl("pgRecallSlider")?.addEventListener("input", (evt: Event) => {
        const prevPrefixKey = getCurrentPrefixKey();
        const pct = Number((evt.target as HTMLInputElement).value || 90);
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
    domEl("pgCacheWeaverToggle")?.addEventListener("change", (evt: Event) => {
        flushPendingTextCommit();
        state.useCacheWeaver = (evt.target as HTMLInputElement).checked;
        revokeAllStreamsForEdit("cacheweaver_toggled", true);
        commitStateDelta("user", `${state.useCacheWeaver ? "Enabled" : "Disabled"} CacheWeaver prefix ordering`);
        renderDynamicPanels();
    });
    domEl("pgSeedInput")?.addEventListener("input", (evt: Event) => {
        state.seedText = (evt.target as HTMLInputElement).value;
        scheduleTextCommit("Updated generation seed");
        renderDynamicPanels();
    });
    domEl("pgAddEvidenceBtn")?.addEventListener("click", () => {
        const sel = domEl<HTMLSelectElement>("pgAddEvidenceSelect");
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
    root.addEventListener("keydown", (evt: KeyboardEvent) => {
        const target = evt.target as HTMLElement | null;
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
        const nameInput = domEl<HTMLInputElement>("pgPresetNameInput");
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
        const verdict = evaluateGroundedCacheGates(state.lastCacheEntry as Parameters<typeof evaluateGroundedCacheGates>[0], state.prompt, activeChunks, getSourceVersion());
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
    for (const label of ["A", "B"] as const) {
        const branch = label === "A" ? state.branchA : state.branchB;
        domEl(`pgStop${label}`)?.addEventListener("click", () => {
            stopBranchStream(label, "manual_stop", false);
            renderDynamicPanels();
        });
        domEl(`pgModel${label}`)?.addEventListener("change", (evt: Event) => {
            stopBranchStream(label, "model_changed", false);
            branch.model = (evt.target as HTMLSelectElement).value;
            branch.thinkingLevel = normalizeThinkingLevelForModel(branch.model, branch.thinkingLevel);
            commitStateDelta("user", `Branch ${label} model → ${branch.model}`);
            syncBranchControls(label, branch);
            renderDynamicPanels();
        });
        domEl(`pgThink${label}`)?.addEventListener("change", (evt: Event) => {
            stopBranchStream(label, "thinking_level_changed", false);
            branch.thinkingLevel = (evt.target as HTMLSelectElement).value;
            commitStateDelta("user", `Branch ${label} thinking → ${branch.thinkingLevel}`);
            renderDynamicPanels();
        });
        domEl(`pgOutput${label}`)?.addEventListener("input", (evt: Event) => {
            branch.outputText = (evt.target as HTMLTextAreaElement).value;
            branch.outputTokensEst = estimateTokens(branch.outputText);
            branch.lastLivePeem = null;
            scheduleTextCommit(`Edited Branch ${label} output`);
            renderDynamicPanels();
        });
    }
    document.querySelectorAll<HTMLElement>(".pg-tab-btn[data-pg-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const tab = (btn.dataset.pgTab || "peem") as PlaygroundInspectorTab;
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
    domEl("pgDriveConfirmModal")?.addEventListener("click", (evt: Event) => {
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
    state.presets = loadStoredJson<PlaygroundPreset[]>(PLAYGROUND_PRESETS_KEY, []);
    state.recentSequences = loadStoredJson<string[][]>(PLAYGROUND_SEQ_KEY, [
        ["distilled-all", "sbi-po-oral-02"],
        ["distilled-all", "interview-drill-2026-12-20"],
    ]);
    state.lastCacheEntry = loadStoredJson<PlaygroundCacheEntry | null>(PLAYGROUND_CACHE_KEY, null);
    state.driveConfig = normalizeDriveBridgeConfig(loadStoredJson<Record<string, unknown>>(PLAYGROUND_DRIVE_CFG_KEY, DEFAULT_DRIVE_BRIDGE_CONFIG)) as PlaygroundDriveConfig;
    state.driveQueue = loadStoredJson<PlaygroundDriveQueueEntry[]>(PLAYGROUND_DRIVE_QUEUE_KEY, []);
    state.driveLinkedDoc = loadStoredJson<PlaygroundDriveLinkedDoc | null>(PLAYGROUND_DRIVE_LINKED_KEY, null);
    state.dimSteerAxes = normalizeDimSteerAxes(loadStoredJson<Partial<PlaygroundDimSteerAxes>>(PLAYGROUND_DIMSTEER_KEY, DEFAULT_DIMSTEER_AXES)) as PlaygroundDimSteerAxes;
    state.duetLoop = sanitizeDuetContextLoop(loadStoredJson<Record<string, unknown> | null>(PLAYGROUND_DUET_LOOP_KEY, null));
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
        .filter((c): c is PlaygroundEvidenceItem => Boolean(c));
    state.evidence = preferred.length >= 2 ? preferred : catalog.slice(0, 4);
    populateStaticSelectors();
    bindEvents();
    const storedLog = loadStoredJson<{ baseline?: PlaygroundSnapshot; entries?: PlaygroundPatchLogEntry[]; conflictCount?: number } | null>(PLAYGROUND_PATCH_LOG_KEY, null);
    if (storedLog && storedLog.baseline && Array.isArray(storedLog.entries) && storedLog.entries.length > 0) {
        state.baselineSnapshot = cloneSnapshot(storedLog.baseline) as PlaygroundSnapshot;
        state.patchLog = storedLog.entries.slice(-MAX_PATCH_LOG_ENTRIES);
        state.patchConflictCount = Number(storedLog.conflictCount || 0);
        const replayed = replayPatchLog(state.baselineSnapshot, state.patchLog);
        if (!replayed.error) {
            hydrateFromSnapshot(replayed.snapshot);
            const hasDimSteerOps = state.patchLog.some((e) => !e.undone && e.ops.some((op) => op.path.startsWith("/dimSteerAxes")));
            if (!hasDimSteerOps) {
                const savedAxes = loadStoredJson<Partial<PlaygroundDimSteerAxes> | null>(PLAYGROUND_DIMSTEER_KEY, null);
                if (savedAxes) {
                    state.dimSteerAxes = normalizeDimSteerAxes(savedAxes) as PlaygroundDimSteerAxes;
                    state.baselineSnapshot = cloneSnapshot({
                        ...state.baselineSnapshot,
                        dimSteerAxes: state.dimSteerAxes,
                    }) as PlaygroundSnapshot;
                    replayed.snapshot = cloneSnapshot({
                        ...replayed.snapshot,
                        dimSteerAxes: state.dimSteerAxes,
                    }) as unknown as typeof replayed.snapshot;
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

