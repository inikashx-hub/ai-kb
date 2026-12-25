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
  type PlaygroundBranchState,
  type PlaygroundCacheWeaverResult,
  type PlaygroundConformalResult,
  type PlaygroundDimSteerAxisId,
  type PlaygroundDuetModule,
  type PlaygroundEvidenceItem,
  type PlaygroundExportLang,
  type PlaygroundPeemReport,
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
import { renderInspectorDrive } from "./drive-bridge.js";

export function applyTemplate(templateId: string): void {
    flushPendingTextCommit();
    const prevSnap = captureSnapshot();
    const templates = PLAYGROUND_TEMPLATES;
    const tpl = templates.find((t) => t.id === templateId) ?? templates[0];
    state.activeTemplateId = String(tpl.id);
    state.systemInstruction = String(tpl.systemInstruction);
    state.prompt = String(tpl.prompt);
    state.structuredOutput = Boolean(tpl.structuredOutput);
    state.jsonSchemaText = String(tpl.jsonSchemaText);
    state.branchA.model = String(tpl.model);
    state.branchA.thinkingLevel = normalizeThinkingLevelForModel(String(tpl.model), String(tpl.thinkingLevel));
    state.branchA.outputText = String(tpl.sampleOutput);
    state.branchA.outputTokensEst = estimateTokens(String(tpl.sampleOutput));
    state.branchA.thoughts = "";
    state.branchA.lastLivePeem = null;
    state.branchB.model = String(tpl.model);
    state.branchB.thinkingLevel = normalizeThinkingLevelForModel(String(tpl.model), String(tpl.branchBThinkingLevel));
    state.branchB.outputText = String(tpl.branchBSampleOutput);
    state.branchB.outputTokensEst = estimateTokens(String(tpl.branchBSampleOutput));
    state.branchB.thoughts = "";
    state.branchB.lastLivePeem = null;
    state.lastCacheEntry = {
        key: `tpl-${String(tpl.id)}`,
        query: String(tpl.prompt),
        evidenceIds: state.evidence.map((e) => e.id),
        sourceVersion: getSourceVersion(),
        responseText: String(tpl.sampleOutput),
        model: tpl.model,
        thinkingLevel: state.branchA.thinkingLevel,
        createdAt: new Date().toISOString(),
    };
    let revoked = false;
    if (state.baselineSnapshot) {
        revoked = revokeStreamsForSnapshotDiff(prevSnap, captureSnapshot(), "template_loaded");
    }
    if (!revoked) {
        setBanner(`Loaded template "${String(tpl.title)}". Edit controls freely or run live Gemini Interactions API calls.`, "info");
    }
    syncControlsToDom();
    if (state.baselineSnapshot)
        commitStateDelta("user", `Loaded template "${String(tpl.title)}"`);
    renderDynamicPanels();
}
export function syncControlsToDom() {
    const tplSelect = domEl<HTMLSelectElement>("pgTemplateSelect");
    if (tplSelect)
        tplSelect.value = state.activeTemplateId;
    const sysEl = domEl<HTMLTextAreaElement>("pgSystemInput");
    if (sysEl && document.activeElement !== sysEl)
        sysEl.value = state.systemInstruction;
    const promptEl = domEl<HTMLTextAreaElement>("pgPromptInput");
    if (promptEl && document.activeElement !== promptEl)
        promptEl.value = state.prompt;
    const structCheck = domEl<HTMLInputElement>("pgStructuredToggle");
    if (structCheck)
        structCheck.checked = state.structuredOutput;
    const schemaWrap = domEl("pgSchemaWrap");
    if (schemaWrap)
        schemaWrap.classList.toggle("hidden", !state.structuredOutput);
    const schemaEl = domEl<HTMLTextAreaElement>("pgSchemaInput");
    if (schemaEl && document.activeElement !== schemaEl)
        schemaEl.value = state.jsonSchemaText;
    const recallSlider = domEl<HTMLInputElement>("pgRecallSlider");
    if (recallSlider)
        recallSlider.value = String(Math.round(state.targetRecall * 100));
    const recallVal = domEl("pgRecallValue");
    if (recallVal)
        recallVal.textContent = `${Math.round(state.targetRecall * 100)}%`;
    const cwCheck = domEl<HTMLInputElement>("pgCacheWeaverToggle");
    if (cwCheck)
        cwCheck.checked = state.useCacheWeaver;
    const seedEl = domEl<HTMLInputElement>("pgSeedInput");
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
        const axisId = spec.id as PlaygroundDimSteerAxisId;
        const val = state.dimSteerAxes[axisId];
        const slider = domEl<HTMLInputElement>(`pgAxisSlider_${spec.id}`);
        if (slider && document.activeElement !== slider)
            slider.value = String(val);
        const valSpan = domEl(`pgAxisVal_${spec.id}`);
        if (valSpan)
            valSpan.textContent = `${val} · ${describeAxisState(spec.id, val)}`;
    }
    syncBranchControls("A", state.branchA);
    syncBranchControls("B", state.branchB);
}
export function syncBranchControls(label: PlaygroundBranchId, branch: PlaygroundBranchState): void {
    const modelSel = domEl<HTMLSelectElement>(`pgModel${label}`);
    if (modelSel)
        modelSel.value = branch.model;
    const thinkSel = domEl<HTMLSelectElement>(`pgThink${label}`);
    if (thinkSel) {
        const spec = getModelSpec(branch.model);
        const opts = (spec.supportedThinkingLevels as string[]).map((lvl) => {
            const opt = makeEl("option", "", lvl.toUpperCase());
            opt.value = lvl;
            return opt;
        });
        thinkSel.replaceChildren(...opts);
        branch.thinkingLevel = normalizeThinkingLevelForModel(branch.model, branch.thinkingLevel);
        thinkSel.value = branch.thinkingLevel;
    }
    const outEl = domEl<HTMLTextAreaElement>(`pgOutput${label}`);
    if (outEl && document.activeElement !== outEl)
        outEl.value = branch.outputText;
    const runBtn = domEl<HTMLButtonElement>(`pgRun${label}Btn`);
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
export function getCurrentPrefixKey(chunks?: PlaygroundEvidenceItem[]): string {
    const activeChunks = chunks ?? getProcessedEvidence().activeChunks;
    return computeCachePrefixKey({
        systemInstruction: state.systemInstruction,
        structuredOutput: state.structuredOutput,
        jsonSchemaText: state.jsonSchemaText,
        evidenceIds: activeChunks.map((c) => c.id),
    });
}
export function stopBranchStream(label: PlaygroundBranchId, reason: string, invalidatePrefix = false): void {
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
export function revokeAllStreamsForEdit(reason: string, isStaticPrefixEdit: boolean): void {
    const nextPrefixKey = getCurrentPrefixKey();
    const revoked = revokeStreamsOnRevision(retireState, reason, isStaticPrefixEdit ? nextPrefixKey : undefined) as Array<{ branchId: PlaygroundBranchId; versionId: number }>;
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
export function renderBanner() {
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
export function renderEvidenceList(conformal: PlaygroundConformalResult, cacheWeaver: PlaygroundCacheWeaverResult): void {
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
    const orderIndex = new Map<string, number>();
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
export function renderPresetsList() {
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
export function renderBranchMetrics(label: PlaygroundBranchId, branch: PlaygroundBranchState, activeChunks: PlaygroundEvidenceItem[]): void {
    const el = domEl(`pgMetrics${label}`);
    if (!el)
        return;
    const peem = branch.lastLivePeem ?? evaluatePeemHeuristic(state.prompt, branch.outputText, activeChunks, state.systemInstruction);
    const cite = auditCiteGuardSentences(branch.outputText, activeChunks);
    const tok = branch.outputTokensEst || estimateTokens(branch.outputText);
    const lat = branch.latencyMs > 0 ? `${branch.latencyMs}ms` : "local";
    el.textContent = `PEEM ${peem.overallScore}/5 · CiteGuard ${cite.groundedPct}% · ~${tok} tok · ${lat}`;
}
export function persistDimSteerAxes(): void {
    safeSet(PLAYGROUND_DIMSTEER_KEY, JSON.stringify(state.dimSteerAxes));
}
export function renderDiffSegmentsInto(streamEl: HTMLElement, segments: Array<{ kind: string; text: string }>): void {
    const nodes: Node[] = [];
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
export function formatSignedNumber(n: number): string {
    return n > 0 ? `+${n}` : String(n);
}
export function renderDimSteerPanel(activeChunks: PlaygroundEvidenceItem[]): void {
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
        const cells = (specs as Array<{ id: PlaygroundDimSteerAxisId; label: string; description: string; leftPole: string; rightPole: string }>).map((spec) => {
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
    for (const spec of specs as Array<{ id: PlaygroundDimSteerAxisId; label: string }>) {
        const val = state.dimSteerAxes[spec.id];
        const slider = domEl<HTMLInputElement>(`pgAxisSlider_${spec.id}`);
        if (slider && document.activeElement !== slider) {
            slider.value = String(val);
        }
        const valSpan = domEl(`pgAxisVal_${spec.id}`);
        if (valSpan) {
            valSpan.textContent = `${val} · ${describeAxisState(spec.id, val)}`;
        }
        const metric = (branchDiff.axisDiffs as Array<{ id: string; aScore: number; bScore: number }>).find((d) => d.id === spec.id);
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
export function compileAxisSlidersToPrompt() {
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
export function statusClassForScore(val: number, okMin: number, warnMin: number): string {
    if (val >= okMin)
        return "is-ok";
    if (val >= warnMin)
        return "is-warn";
    return "is-danger";
}
export function renderInspectorPeem(container: HTMLElement, activeChunks: PlaygroundEvidenceItem[]): void {
    const peemA = (state.branchA.lastLivePeem ?? evaluatePeemHeuristic(state.prompt, state.branchA.outputText, activeChunks, state.systemInstruction)) as PlaygroundPeemReport;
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
        void pgBridge.runLivePeemJudge();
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
    const points: Array<Record<string, unknown>> = [];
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
    const traj = analyzeThinkingTrajectory(points as unknown as Parameters<typeof analyzeThinkingTrajectory>[0]);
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
export function renderInspectorSted(container: HTMLElement): void {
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
export function renderInspectorCache(container: HTMLElement, cacheWeaver: PlaygroundCacheWeaverResult, activeChunks: PlaygroundEvidenceItem[]): void {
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
    const verdict = evaluateGroundedCacheGates(state.lastCacheEntry as Parameters<typeof evaluateGroundedCacheGates>[0], state.prompt, activeChunks, getSourceVersion());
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
export function renderInspectorExport(container: HTMLElement, activeChunks: PlaygroundEvidenceItem[]): void {
    const cfg = buildRunConfig(state.branchA, activeChunks);
    const code = exportInteractionsSdkCode(cfg as Parameters<typeof exportInteractionsSdkCode>[0], state.exportLang);
    const head = makeEl("div", "pg-section-head");
    head.appendChild(makeEl("span", "pg-section-title", "Interactions API SDK Export"));
    const langGroup = makeEl("div", "pg-btn-group");
    const langs: PlaygroundExportLang[] = ["typescript", "python", "curl"];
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
export function renderInspectorPapers(container: HTMLElement): void {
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
export function renderInspectorState(container: HTMLElement): void {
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
        void pgBridge.runAgentPatch();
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
    }) as PlaygroundDuetModule[];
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
        const outcome = applyMcpWebSingleToolRequest(execRes.normalizedRequest as unknown as Parameters<typeof applyMcpWebSingleToolRequest>[0], "MCP-Web local");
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
                const rpc = (await resp.json().catch(() => ({}))) as {
                    error?: { message?: string };
                    result?: { isError?: boolean; content?: Array<{ text?: string }> };
                };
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
export function renderDynamicPanels() {
    const { conformal, cacheWeaver, activeChunks } = getProcessedEvidence();
    renderRevisionBadge();
    renderEvidenceList(conformal, cacheWeaver);
    renderBranchMetrics("A", state.branchA, activeChunks);
    renderBranchMetrics("B", state.branchB, activeChunks);
    renderDimSteerPanel(activeChunks);
    renderPresetsList();
    const tabs = document.querySelectorAll<HTMLElement>(".pg-tab-btn[data-pg-tab]");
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
