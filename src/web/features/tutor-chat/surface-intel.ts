import {
  SLEEP_INF_DISMISSED_KEY,
  appState,
  DATA,
  DEFAULT_PROJECT_INST,
  HOME_BRIEF_EXPANDED_KEY,
  PROJECT_BG_MODE_KEY,
  PROJECT_VISUAL_ARTIFACTS_KEY,
  getActiveDomainPack,
  safeGet,
  safeSet,
  tutorThreadAbortMap,
} from "../../core/state.js";
import { copyText, domEl, formatComposerToolsSummary, resolveSiteUrl, setBannerNotice, syncTutorSheetChrome } from "../../core/helpers.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import { isStudyArtifactUri } from "../../../research/mcp/mcp-protocol.js";
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  appendTurnPairToThread,
  buildChatTurnAttachmentEnvelope,
  buildConversationMessagesFromNodes,
  classifyChatAttachmentFile,
  deleteChatThreadFromList,
  formatAttachmentSize,
  getActiveThreadNodes,
  makeThreadUid,
  parseArtifactsFromResponse,
  parseSlashCommand,
} from "../../../research/studio/project-core.js";
import type { StagedChatAttachment } from "../../core/types.js";
import { getPackFunctionScope } from "../../../research/studio/domain-packs.js";
import { isCodeOnlySlashCommand, splitCodingShellCommand } from "../../../research/workspace/coding-session.js";
import { buildDeterministicCompactionSummary, buildTurnCheckpointRecord, computeContextBreakdown, computeRewindPreview, createClearUndoBuffer, evaluateGoalExitCondition, parseGoalCommandArg, parseLoopIntervalMs, restoreClearedThread } from "../../../research/workspace/repo-memory.js";
import { resolvePackManifestById } from "../../../research/studio/packs-core.js";
import {
  applyEvpiChoiceToTurnParams,
  assessQueryClarificationEvpi,
  buildLocalStudyStateSnapshot,
  normalizeAuditDecisionEntry,
  recordInterventionFeedback,
} from "../../../research/agents/proactivity.js";
import { selectAmbientInnerThoughtCue } from "../../../research/agents/sleep-time-compute.js";
import { getOrderedBrowserKeyEntries, loadBrowserKeyPool, searchProviderKeyHeaders } from "../keys.js";
import { handleApprovalResolvedEvent, switchMode } from "../navigation.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getAllWorkspaceArtifacts,
  getRunningThreadIdSet,
  getUnifiedEdgeEndpoints,
  loadCustomArtifacts,
  loadPinnedSourceIds,
  loadProjectInstructions,
  loadProjectMemory,
  loadProjectThreads,
  loadRoleRouting,
  replaceThreadInCache,
  renderTutorHashropeMeta,
  renderTutorRoutingPopover,
  resolveBackgroundJobEndpointBase,
  saveCustomArtifacts,
  saveProjectInstructions,
  saveProjectMemory,
  saveProjectThreads,
} from "../tutor-storage.js";
import { renderMorningBriefCard } from "../google-workspace.js";
import { openAuthWorkspaceModal, openBrowserTakeoverModal } from "../takeover-nodes.js";
import {
  getClientFocusState,
  loadLocalProactiveAudit,
  loadLocalProactiveCalibration,
  loadRecentPracticedTopicsMap,
  markTopicPracticedNow,
  renderHomePriorityDeck,
  saveLocalProactiveAudit,
  saveLocalProactiveCalibration,
  scheduleBoundaryProactiveCheck,
  syncProactiveFeedbackToEdge,
} from "../tasks.js";
import type { NormalizedApprovalDescriptor } from "../tool-approval-ui.js";
import {
  buildEmbeddedIdePromptContext,
  getEffectiveAutonomousProfile,
  getTutorThreadsState,
  initCodingWorkbenchBindings,
  renderArtifactWorkspace,
  renderTutorAlertsUi,
  renderTutorBatchProgressBar,
  renderTutorConversation,
  renderTutorLibraryHub,
  renderTutorRemindPopover,
  renderTutorSharePopover,
  renderTutorSidebar,
  renderTutorSplitPane,
  setAutonomousMode,
  setCodingSubTab,
  syncCodingWorkbench,
} from "../tutor-coding.js";
import { tcBridge } from "./bridge.js";

function formatModeBadgeLabel(mode: string): string {
  if (mode === "accept_edits") return "Accept Edits";
  if (mode === "auto_bypass") return "Auto / Bypass";
  return "Manual";
}

function syncPermissionModeBadges(mode: string): void {
  const label = formatModeBadgeLabel(mode);
  const b1 = domEl("surfaceActiveModeBadge");
  const b2 = domEl("codingTermModeBadge");
  if (b1) b1.textContent = label;
  if (b2) b2.textContent = label;
  [
    ["surfaceModeManualBtn", "manual"],
    ["surfaceModeAcceptBtn", "accept_edits"],
    ["surfaceModeAutoBtn", "auto_bypass"],
  ].forEach(([id, val]) => {
    const el = domEl(id);
    if (el) el.classList.toggle("active", mode === val);
  });
}

export function setSurfaceTab(tab: "sandbox" | "teleport" | "ide"): void {
  appState.tutorSurfaceTab = tab;
  const tabMap: Array<[string, string, "sandbox" | "teleport" | "ide"]> = [
    ["surfaceTabSandbox", "surfacePanelSandbox", "sandbox"],
    ["surfaceTabTeleport", "surfacePanelTeleport", "teleport"],
    ["surfaceTabIde", "surfacePanelIde", "ide"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = tab === key;
    const btn = domEl(btnId);
    if (btn) {
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    }
    domEl(panelId)?.classList.toggle("hidden", !active);
  }
  if (tab === "sandbox") void refreshSecurityPolicyView();
  else if (tab === "teleport") void refreshTeleportBundlesView();
  else if (tab === "ide") void refreshIdeConfigView((appState.tutorIdeSelected as "vscode" | "jetbrains") || "vscode");
}

export function setSurfacePopoverOpen(open: boolean, tab?: "sandbox" | "teleport" | "ide"): void {
  appState.tutorSurfaceOpen = Boolean(open);
  domEl("tutorSurfacePopover")?.classList.toggle("hidden", !appState.tutorSurfaceOpen);
  ["tutorSlashSandboxBtn", "tutorSlashTeleportBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorSurfaceOpen));
  });
  if (appState.tutorSurfaceOpen) {
    if (appState.tutorContextOpen) tcBridge.setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) tcBridge.setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) tcBridge.setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) tcBridge.setExtPopoverOpen(false);
    setSurfaceTab(tab || (appState.tutorSurfaceTab as any) || "sandbox");
  }
}

export async function refreshSecurityPolicyView(): Promise<void> {
  const metaEl = domEl("surfaceSandboxStatusMeta");
  const rulesEl = domEl("surfaceRulesList");
  const sbChk = domEl("surfaceSandboxEnabledChk") as HTMLInputElement | null;
  const netChk = domEl("surfaceNetIsolatedChk") as HTMLInputElement | null;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/policy"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load execution security policy.";
      return;
    }
    const pol = data.policy || {};
    const sb = data.sandbox || {};
    appState.tutorPermissionPolicy = pol;
    appState.tutorSandboxCaps = sb;
    syncPermissionModeBadges(String(pol.mode || "manual"));
    if (sbChk) sbChk.checked = Boolean(pol.sandboxEnabled !== false);
    if (netChk) netChk.checked = Boolean(pol.networkIsolated !== false);
    if (metaEl) {
      metaEl.textContent = `Backend: ${sb.label || sb.backend || "constrained_exec"} · ${sb.osIsolated ? "OS-isolated" : "Allowlist + cwd confined"}`;
    }
    if (rulesEl) {
      const renderGroup = (bucket: "allowRules" | "askRules" | "denyRules", badge: string, badgeCls: string) => {
        const list = Array.isArray(pol[bucket]) ? pol[bucket] : [];
        return list
          .map(
            (rule: string, idx: number) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><span class="meta-tag ${badgeCls}">${escapeHtml(badge)}</span> <code class="tutor-intel-row-path">${escapeHtml(rule)}</code></span>
                  <button type="button" class="batch-btn" data-del-rule-bucket="${escapeHtml(bucket)}" data-del-rule-idx="${idx}">Remove</button>
                </div>
              </div>
            `
          )
          .join("");
      };
      const html = [
        renderGroup("denyRules", "DENY", "tutor-ext-badge-err"),
        renderGroup("askRules", "ASK", "tutor-ext-badge-warn"),
        renderGroup("allowRules", "ALLOW", "tutor-ext-badge-ok"),
      ].join("");
      rulesEl.innerHTML = html || `<div class="meta">No custom pattern rules configured.</div>`;
      rulesEl.querySelectorAll("button[data-del-rule-bucket]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const bucket = String(btn.dataset.delRuleBucket || "") as "allowRules" | "askRules" | "denyRules";
          const idx = Number(btn.dataset.delRuleIdx);
          const cur = Array.isArray(pol[bucket]) ? [...pol[bucket]] : [];
          if (idx >= 0 && idx < cur.length) {
            cur.splice(idx, 1);
            void updateSecurityPolicy({ [bucket]: cur });
          }
        });
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Execution security policy endpoint unavailable.";
  }
}

export async function updateSecurityPolicy(patch: Record<string, any>): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/policy"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(patch),
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok) {
      appState.tutorPermissionPolicy = data.policy;
      appState.tutorSandboxCaps = data.sandbox;
      syncPermissionModeBadges(String(data.policy?.mode || "manual"));
      await refreshSecurityPolicyView();
    }
  } catch {}
}

export async function previewCommandPermission(commandLine: string): Promise<void> {
  const outEl = domEl("surfacePreviewOutput");
  const cmd = String(commandLine || "").trim();
  if (!cmd || !outEl) return;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/security/preview"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ commandLine: cmd }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Preview failed.")}</div>`;
      return;
    }
    const ev = data.evaluation || {};
    const dec = String(ev.decision || "ask").toUpperCase();
    const cls = dec === "DENY" ? "tutor-ext-badge-err" : dec === "ASK" ? "tutor-ext-badge-warn" : "tutor-ext-badge-ok";
    outEl.innerHTML = `
      <div class="tutor-intel-row">
        <div class="tutor-intel-row-head">
          <span><span class="meta-tag ${cls}">${escapeHtml(dec)}</span> <code>${escapeHtml(cmd)}</code></span>
          <span class="meta tabular">${escapeHtml(ev.matchedRule || "")}</span>
        </div>
        <div class="meta">${escapeHtml(ev.reason || "")}</div>
      </div>
    `;
  } catch {
    outEl.innerHTML = `<div class="meta">Failed to evaluate command.</div>`;
  }
}

export async function refreshTeleportBundlesView(): Promise<void> {
  const metaEl = domEl("surfaceTeleportMeta");
  const listEl = domEl("surfaceTeleportList");
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/teleport"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load teleport bundles.";
      return;
    }
    const bundles = Array.isArray(data.bundles) ? data.bundles : [];
    appState.tutorTeleportBundles = bundles;
    if (metaEl) metaEl.textContent = `${bundles.length} saved handoff bundle(s) · SHA/digest integrity checked.`;
    if (listEl) {
      listEl.innerHTML = bundles.length
        ? bundles
            .map(
              (b: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span><strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode || b.bundleId)}</strong> <span class="meta">${escapeHtml(b.sourceSurface || "web")} → ${escapeHtml(b.targetSurface || "cli")} · ${escapeHtml(b.branch || "main")} · ${escapeHtml(b.permissionMode || "manual")}</span></span>
                    <button type="button" class="batch-btn" data-resume-code="${escapeHtml(b.handoffCode || b.bundleId)}">Resume</button>
                  </div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No handoff bundles yet. Create one above to teleport this session to CLI, VS Code, JetBrains, or Desktop.</div>`;
      listEl.querySelectorAll("button[data-resume-code]").forEach((btn: any) => {
        btn.addEventListener("click", () => void resumeTeleportView(String(btn.dataset.resumeCode || "")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Teleport endpoint unavailable.";
  }
}

export async function refreshUnifiedTasksView(): Promise<any> {
  const metaEl = domEl("surfaceTeleportMeta");
  const listEl = domEl("surfaceTeleportList");
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/tasks/unified"), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load unified tasks.";
      return null;
    }
    const counts = data.counts || {};
    if (metaEl) {
      metaEl.textContent = `${counts.runningTasks || 0} running / ${counts.totalTasks || 0} tasks · ${counts.pendingCredentialPrompts || 0} secure prompt(s) · ${counts.teleportBundles || 0} handoff bundle(s)`;
    }
    if (listEl) {
      const taskRows = (Array.isArray(data.tasks) ? data.tasks : []).map((t: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><strong class="tutor-intel-row-path">${escapeHtml(t.label || t.taskId)}</strong> <span class="meta">${escapeHtml(t.kind)} · ${escapeHtml(t.status)}</span></span>
            ${t.canStop ? `<button type="button" class="batch-btn" data-stop-task="${escapeHtml(t.taskId)}">Stop</button>` : ""}
          </div>
        </div>
      `);
      const promptRows = (Array.isArray(data.credentialPrompts) ? data.credentialPrompts : []).map((p: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><span class="meta-tag tutor-ext-badge-ok">AUTH</span> <strong class="tutor-intel-row-path">${escapeHtml(p.origin || p.sessionId)}</strong> <span class="meta">${escapeHtml(p.reason)} (out-of-band)</span></span>
            <button type="button" class="batch-btn" data-open-cred-session="${escapeHtml(p.sessionId)}">Enter Securely</button>
          </div>
        </div>
      `);
      const bundleRows = (Array.isArray(data.teleportBundles) ? data.teleportBundles : []).map((b: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode || b.bundleId)}</strong> <span class="meta">${escapeHtml(b.sourceSurface)} → ${escapeHtml(b.targetSurface)} · ${escapeHtml(b.branch || "main")}${b.expired ? " · expired" : ""}</span></span>
            ${!b.expired ? `<button type="button" class="batch-btn" data-resume-code="${escapeHtml(b.handoffCode || b.bundleId)}">Resume</button>` : ""}
          </div>
        </div>
      `);
      const allHtml = [...promptRows, ...taskRows, ...bundleRows].join("");
      listEl.innerHTML = allHtml || `<div class="meta">No active background tasks, credential prompts, or teleport bundles.</div>`;
      listEl.querySelectorAll("button[data-stop-task]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const tid = String(btn.dataset.stopTask || "");
          if (!tid) return;
          await fetch(resolveSiteUrl(`api/coding/tasks/${encodeURIComponent(tid)}/stop`), {
            method: "POST",
            credentials: "same-origin",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ reason: "Stopped from /tasks panel." }),
          }).catch(() => {});
          await refreshUnifiedTasksView();
        });
      });
      listEl.querySelectorAll("button[data-open-cred-session]").forEach((btn: any) => {
        btn.addEventListener("click", () => void openBrowserTakeoverModal(String(btn.dataset.openCredSession || "")));
      });
      listEl.querySelectorAll("button[data-resume-code]").forEach((btn: any) => {
        btn.addEventListener("click", () => void resumeTeleportView(String(btn.dataset.resumeCode || "")));
      });
    }
    return data;
  } catch {
    if (metaEl) metaEl.textContent = "Unified tasks endpoint unavailable.";
    return null;
  }
}

export async function createTeleportBundleView(targetSurface = "cli"): Promise<void> {
  const outEl = domEl("surfaceTeleportLatest");
  const { threads, activeId } = getTutorThreadsState();
  const active = threads.find((t: any) => t.id === activeId);
  const recentTurns = (Array.isArray(active?.nodes) ? active.nodes : [])
    .slice(-8)
    .map((n: any) => ({
      role: n?.role === "user" ? "user" : "assistant",
      text: String(n?.text || n?.content || "").slice(0, 1200),
      at: n?.createdAt || undefined,
    }));
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/teleport"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        sessionId: String(appState.codingActiveSessionId || "").trim(),
        sourceSurface: "web",
        targetSurface,
        threadId: activeId,
        threadTitle: String(active?.title || "Coordinator"),
        recentTurns,
      }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data.bundle) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to create teleport bundle.")}</div>`;
      return;
    }
    const b = data.bundle;
    const jsonText = JSON.stringify(b, null, 2);
    if (outEl) {
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span><span class="meta-tag tutor-ext-badge-ok">READY</span> <strong class="tutor-intel-row-path">${escapeHtml(b.handoffCode)}</strong></span>
            <div class="btns">
              <button type="button" class="batch-btn" id="surfaceCopyBundleBtn">Copy JSON</button>
              <button type="button" class="batch-btn" id="surfaceDlBundleBtn">Download</button>
            </div>
          </div>
          <div class="meta">Digest: ${escapeHtml(String(b.digest || "").slice(0, 16))}… · Mode: ${escapeHtml(b.permissionMode || "manual")} · Target: ${escapeHtml(b.targetSurface || targetSurface)}</div>
          <pre class="tutor-intel-code">${escapeHtml(data.cliResumeCommand || `node bin/aikb-cli.mjs resume ${b.handoffCode}`)}</pre>
        </div>
      `;
      outEl.querySelector("#surfaceCopyBundleBtn")?.addEventListener("click", (ev: any) => {
        void copyText(jsonText, ev.currentTarget);
      });
      outEl.querySelector("#surfaceDlBundleBtn")?.addEventListener("click", () => {
        const blob = new Blob([jsonText], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `teleport-${b.handoffCode}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }
    await refreshTeleportBundlesView();
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Failed to create teleport bundle.</div>`;
  }
}

export async function resumeTeleportView(inputText: string): Promise<void> {
  const statusEl = domEl("surfaceResumeStatus");
  const raw = String(inputText || "").trim();
  if (!raw) return;
  const payload = raw.startsWith("{") ? { bundleJson: raw } : { code: raw };
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/resume"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok || !data.bundle) {
      if (statusEl) statusEl.innerHTML = `<div class="tutor-intel-row"><span class="meta-tag tutor-ext-badge-err">ERROR</span> ${escapeHtml(data?.error || "Resume failed.")}</div>`;
      return;
    }
    const b = data.bundle;
    if (b.permissionMode) syncPermissionModeBadges(String(b.permissionMode));
    if (b.sessionId && data.activeSessionExists) appState.codingActiveSessionId = String(b.sessionId);
    if (statusEl) {
      statusEl.innerHTML = `<div class="tutor-intel-row"><span class="meta-tag tutor-ext-badge-ok">RESUMED</span> <strong>${escapeHtml(b.handoffCode)}</strong> · branch <code>${escapeHtml(b.branch || "main")}</code> · mode <code>${escapeHtml(b.permissionMode || "manual")}</code> (${data.activeSessionExists ? "worktree attached" : "metadata restored"}).</div>`;
    }
  } catch {
    if (statusEl) statusEl.innerHTML = `<div class="meta">Resume request failed.</div>`;
  }
}

export async function refreshIdeConfigView(ide: "vscode" | "jetbrains"): Promise<void> {
  appState.tutorIdeSelected = ide;
  domEl("surfaceIdeVscodeBtn")?.classList.toggle("active", ide === "vscode");
  domEl("surfaceIdeJetbrainsBtn")?.classList.toggle("active", ide === "jetbrains");
  const titleEl = domEl("surfaceIdeTitle");
  const outEl = domEl("surfaceIdeManifestOutput");
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/ide-config?ide=${encodeURIComponent(ide)}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to load IDE config.")}</div>`;
      return;
    }
    appState.tutorIdeConfig = data;
    if (titleEl) titleEl.textContent = `${data.displayName || ide} Manifest`;
    if (outEl) {
      outEl.innerHTML = `<pre class="tutor-intel-code">${escapeHtml(data.manifestJson || "{}")}</pre>`;
    }
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">IDE config endpoint unavailable.</div>`;
  }
}

export async function refreshLspConfig(): Promise<void> {
  const metaEl = domEl("intelLspConfigMeta");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const url = sid
    ? `api/coding/sessions/${encodeURIComponent(sid)}/lsp/config`
    : "api/coding/lsp/config";
  try {
    const resp = await fetch(resolveSiteUrl(url), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok) {
      appState.tutorLspConfig = data;
      const customCount = Array.isArray(data.customServers) ? data.customServers.length : 0;
      const rejCount = Array.isArray(data.rejected) ? data.rejected.length : 0;
      if (metaEl) {
        metaEl.textContent = `Built-in TS/JS LSP ready · ${data.configExists ? `.lsp.json loaded (${customCount} custom)` : "no .lsp.json"}${rejCount ? ` · ${rejCount} rejected` : ""} (${data.mode || "repo"})`;
      }
      return;
    }
    if (metaEl) metaEl.textContent = data?.error || "LSP config unavailable.";
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load LSP config.";
  }
}

function getLspInputs(): { sessionId: string; path: string; line: number; column: number } {
  const pathInp = domEl("intelLspPathInput") as HTMLInputElement | null;
  const lineInp = domEl("intelLspLineInput") as HTMLInputElement | null;
  const colInp = domEl("intelLspColInput") as HTMLInputElement | null;
  return {
    sessionId: String(appState.codingActiveSessionId || "").trim(),
    path: String(pathInp?.value || "").trim(),
    line: Math.max(1, Number(lineInp?.value) || 1),
    column: Math.max(1, Number(colInp?.value) || 1),
  };
}

export async function runLspSymbols(): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const { sessionId, path: relPath } = getLspInputs();
  if (!outEl) return;
  if (!relPath) {
    outEl.innerHTML = `<div class="meta">Enter a TS/JS file path first.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="meta">Analyzing symbols in <code>${escapeHtml(relPath)}</code>...</div>`;
  const qs = new URLSearchParams({ path: relPath, ...(sessionId ? { sessionId } : {}) });
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/lsp/symbols?${qs.toString()}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Symbols lookup failed.")}</div>`;
      return;
    }
    const syms = Array.isArray(data.symbols) ? data.symbols : [];
    outEl.innerHTML = syms.length
      ? syms
          .map(
            (s: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span class="tutor-intel-row-path"><strong>${escapeHtml(s.name)}</strong>${s.containerName ? ` <span class="meta">in ${escapeHtml(s.containerName)}</span>` : ""}</span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(s.kind || "sym")}</span>
                    <button type="button" class="batch-btn" data-lsp-jump-line="${Number(s.line || 1)}" data-lsp-jump-col="${Number(s.column || 1)}">L${Number(s.line || 1)}:${Number(s.column || 1)}</button>
                  </div>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No symbols found in <code>${escapeHtml(relPath)}</code>.</div>`;
    outEl.querySelectorAll("button[data-lsp-jump-line]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const lineInp = domEl("intelLspLineInput") as HTMLInputElement | null;
        const colInp = domEl("intelLspColInput") as HTMLInputElement | null;
        if (lineInp) lineInp.value = String(btn.dataset.lspJumpLine || "1");
        if (colInp) colInp.value = String(btn.dataset.lspJumpCol || "1");
      });
    });
  } catch {
    outEl.innerHTML = `<div class="meta">Network error running LSP symbols lookup.</div>`;
  }
}

export async function runLspPointAction(action: "hover" | "definition" | "references"): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const payload = getLspInputs();
  if (!outEl) return;
  if (!payload.path) {
    outEl.innerHTML = `<div class="meta">Enter a TS/JS file path first.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="meta">Querying LSP ${escapeHtml(action)}...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/lsp/${action}`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || `LSP ${action} failed.`)}</div>`;
      return;
    }
    if (action === "hover") {
      if (!data.found) {
        outEl.innerHTML = `<div class="meta">No hover type info at ${escapeHtml(payload.path)}:${payload.line}:${payload.column}.</div>`;
        return;
      }
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span class="tutor-intel-row-path">${escapeHtml(data.path)}:${Number(data.line)}:${Number(data.column)}</span>
            <span class="meta-tag">${escapeHtml(data.kind || "type")}</span>
          </div>
          <pre class="tutor-intel-code">${escapeHtml(data.signature || "")}</pre>
          ${data.documentation ? `<div class="meta">${escapeHtml(data.documentation)}</div>` : ""}
        </div>
      `;
      return;
    }
    const locs = Array.isArray(data.locations) ? data.locations : [];
    outEl.innerHTML = locs.length
      ? locs
          .map(
            (l: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span class="tutor-intel-row-path">${escapeHtml(l.path)}:${Number(l.line)}:${Number(l.column)}</span>
                  <div class="btns">
                    ${l.isDefinition ? '<span class="meta-tag accent">def</span>' : ""}
                    ${l.kind ? `<span class="meta-tag">${escapeHtml(l.kind)}</span>` : ""}
                  </div>
                </div>
                ${l.preview ? `<pre class="tutor-intel-code">${escapeHtml(l.preview)}</pre>` : ""}
              </div>
            `
          )
          .join("")
      : `<div class="meta">No ${escapeHtml(action)} found at ${escapeHtml(payload.path)}:${payload.line}:${payload.column}.</div>`;
  } catch {
    outEl.innerHTML = `<div class="meta">Network error querying LSP ${escapeHtml(action)}.</div>`;
  }
}

export async function runLspRename(dryRun = true): Promise<void> {
  const outEl = domEl("intelLspOutput");
  const applyBtn = domEl("intelLspRenameApplyBtn");
  const newName = String((domEl("intelLspRenameInput") as HTMLInputElement | null)?.value || "").trim();
  const payload = getLspInputs();
  if (!outEl) return;
  if (!payload.sessionId) {
    outEl.innerHTML = `<div class="meta">Cross-file rename requires an active coding worktree session (create one in <code>/code</code>).</div>`;
    applyBtn?.classList.add("hidden");
    return;
  }
  if (!payload.path || !newName) {
    outEl.innerHTML = `<div class="meta">Specify a file path, line/column on a symbol, and a new symbol name.</div>`;
    return;
  }
  try {
    const resp = await fetch(
      resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(payload.sessionId)}/lsp/rename`),
      {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path: payload.path, line: payload.line, column: payload.column, newName, dryRun }),
      }
    );
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      applyBtn?.classList.add("hidden");
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Symbol rename failed.")}</div>`;
      return;
    }
    if (dryRun) {
      applyBtn?.classList.remove("hidden");
      const files = Array.isArray(data.preview?.files) ? data.preview.files : [];
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <strong>Rename Preview: ${escapeHtml(data.preview?.summary || `${data.oldName} -> ${data.newName}`)}</strong>
          <div class="meta">Click <strong>Apply Rename</strong> to refactor atomically with FeAVL backup snapshots.</div>
        </div>
        ${files
          .map(
            (f: any) => `<div class="tutor-intel-row"><span class="tutor-intel-row-path">${escapeHtml(f.path)} · ${Number(f.count || 0)} edit(s) (lines ${(f.lines || []).join(", ")})</span></div>`
          )
          .join("")}
      `;
    } else {
      applyBtn?.classList.add("hidden");
      outEl.innerHTML = `
        <div class="tutor-intel-row">
          <strong>Renamed ${escapeHtml(data.oldName)} &rarr; ${escapeHtml(data.newName)}</strong>
          <div class="meta">Modified ${(data.modifiedFiles || []).length} file(s) with FeAVL pre_rename/post_rename snapshots.</div>
        </div>
      `;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-kb-coding-event", { detail: { name: "lsp_rename", status: "done" } }));
      }
    }
  } catch {
    outEl.innerHTML = `<div class="meta">Network error running symbol rename.</div>`;
  }
}

export async function runSecurityAuditView(scope: "diff" | "worktree" | "repo" = "repo"): Promise<void> {
  const sumEl = domEl("intelSecSummary");
  const statsEl = domEl("intelSecStats");
  const outEl = domEl("intelSecOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const effectiveScope = sid ? scope : "repo";
  if (sumEl) sumEl.textContent = `Scanning ${effectiveScope}...`;
  const url = sid
    ? `api/coding/sessions/${encodeURIComponent(sid)}/security-review`
    : "api/coding/security-review";
  try {
    const resp = await fetch(resolveSiteUrl(url), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ scope: effectiveScope }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Security audit failed.";
      return;
    }
    appState.tutorSecurityReport = data;
    if (sumEl) sumEl.textContent = String(data.summary || "Audit complete.");
    if (statsEl) {
      statsEl.classList.remove("hidden");
      const c = data.counts || { critical: 0, high: 0, medium: 0, low: 0 };
      statsEl.innerHTML = [
        `<span class="meta-tag ${data.passed ? "tutor-intel-step-pass" : "tutor-intel-sev-critical"}">Score ${Number(data.score ?? 100)}/100</span>`,
        `<span class="meta-tag tutor-intel-sev-critical">Critical: ${Number(c.critical || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-high">High: ${Number(c.high || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-medium">Medium: ${Number(c.medium || 0)}</span>`,
        `<span class="meta-tag tutor-intel-sev-low">Low: ${Number(c.low || 0)}</span>`,
      ].join("");
    }
    if (outEl) {
      const list = Array.isArray(data.findings) ? data.findings : [];
      outEl.innerHTML = list.length
        ? list
            .map(
              (f: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path"><strong>${escapeHtml(f.title)}</strong> · ${escapeHtml(f.path)}:${Number(f.line)}</span>
                    <span class="meta-tag tutor-intel-sev-${escapeHtml(f.severity || "low")}">${escapeHtml(String(f.severity || "low").toUpperCase())}</span>
                  </div>
                  ${f.snippet ? `<pre class="tutor-intel-code">${escapeHtml(f.snippet)}</pre>` : ""}
                  <div class="meta">${escapeHtml(f.remediation || "")}</div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">Clean scan — 0 findings across ${Number(data.filesScanned || 0)} file(s).</div>`;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error running security audit.";
  }
}

export async function refreshBranchStackView(): Promise<void> {
  const sumEl = domEl("intelStackSummary");
  const layersEl = domEl("intelStackLayers");
  const commentsEl = domEl("intelReviewCommentsList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (!sid) {
    if (sumEl) sumEl.textContent = "No active coding worktree session — run /code to create one.";
    if (layersEl) layersEl.innerHTML = `<div class="meta">Stack review inspects branch commits, uncommitted diff layer, and inline file:line comments.</div>`;
    if (commentsEl) commentsEl.replaceChildren();
    return;
  }
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/stack`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Failed to inspect stack.";
      return;
    }
    appState.tutorStackReport = data;
    const layers = Array.isArray(data.layers) ? data.layers : [];
    const comments = Array.isArray(data.reviewComments) ? data.reviewComments : [];
    if (sumEl) sumEl.textContent = `Branch ${data.branch || ""} · ${layers.length} layer(s) · ${comments.length} comment(s)`;
    if (layersEl) {
      layersEl.innerHTML = layers.length
        ? layers
            .map(
              (l: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path"><span class="meta-tag ${l.isWorkingTree ? "accent" : ""}">${escapeHtml(l.shortSha)}</span> ${escapeHtml(l.subject)}</span>
                    <span class="meta tabular">${Number(l.filesChanged || 0)}f · +${Number(l.insertions || 0)}/-${Number(l.deletions || 0)}</span>
                  </div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No stacked commits or uncommitted changes ahead of base ref.</div>`;
    }
    if (commentsEl) {
      commentsEl.innerHTML = comments.length
        ? comments
            .slice()
            .reverse()
            .map(
              (c: any) => `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span class="tutor-intel-row-path">${escapeHtml(c.path)}:${Number(c.line)}</span>
                    <span class="meta-tag">${escapeHtml(c.severity || "suggestion")}</span>
                  </div>
                  <div>${escapeHtml(c.body || "")}</div>
                </div>
              `
            )
            .join("")
        : `<div class="meta">No inline review comments yet.</div>`;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error refreshing branch stack.";
  }
}

export async function runShipChecklistView(): Promise<void> {
  const sumEl = domEl("intelShipSummary");
  const outEl = domEl("intelShipOutput");
  const prBtn = domEl("intelShipOpenPrBtn");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const runTests = Boolean((domEl("intelShipRunTestsCheck") as HTMLInputElement | null)?.checked);
  if (!sid) {
    if (sumEl) sumEl.textContent = "Create or select a coding worktree session (/code) to run /ship gates.";
    if (outEl) outEl.innerHTML = `<div class="meta">No active worktree session selected.</div>`;
    prBtn?.classList.add("hidden");
    return;
  }
  if (sumEl) sumEl.textContent = "Running /ship verification gates...";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(sid)}/ship-check`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ runTests, testCommand: "npm test" }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "/ship checks failed.";
      return;
    }
    appState.tutorShipReport = data;
    const cl = data.checklist || { readyToShip: false, steps: [], summary: "" };
    if (sumEl) sumEl.textContent = String(cl.summary || "");
    prBtn?.classList.toggle("hidden", !cl.readyToShip);
    if (outEl) {
      const su = data.stratumUpdate;
      const stratumRow = su
        ? `
            <div class="tutor-intel-row">
              <div class="tutor-intel-row-head">
                <strong>Stratum Memory Sync</strong>
                <span class="meta-tag tutor-intel-step-${su.taintedBlocked ? "warn" : "pass"}">${su.taintedBlocked ? "GATED" : "SYNCED"}</span>
              </div>
              <div class="meta">L1 notes: +${Number(su.l1Added || 0)} added, ${Number(su.l1Updated || 0)} updated, ${Number(su.l1Reverified || 0)} re-verified, ${Number(su.l1Blocked || 0)} blocked by provenance gate · L2 ledger ${su.l2Recorded ? "recorded" : "skipped"}.</div>
            </div>
          `
        : "";
      outEl.innerHTML =
        (Array.isArray(cl.steps) ? cl.steps : [])
          .map(
            (st: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>${escapeHtml(st.label)}</strong>
                  <span class="meta-tag tutor-intel-step-${escapeHtml(st.status || "warn")}">${escapeHtml(String(st.status || "").toUpperCase())}</span>
                </div>
                <div class="meta">${escapeHtml(st.detail || "")}</div>
              </div>
            `
          )
          .join("") + stratumRow;
    }
  } catch {
    if (sumEl) sumEl.textContent = "Network error running /ship checks.";
  }
}

export async function refreshStratumMemoryView(doRefreshIndex = false, keepNotice = false): Promise<void> {
  const sumEl = domEl("intelStratumSummary");
  const outEl = domEl("intelStratumOutput");
  const noticeEl = domEl("intelStratumNotice");
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (sumEl) sumEl.textContent = doRefreshIndex ? "Refreshing Stratum L0 index & staleness..." : "Loading Stratum memory...";
  try {
    if (doRefreshIndex) {
      await fetch(resolveSiteUrl("api/coding/stratum/refresh"), {
        method: "POST",
        credentials: "same-origin",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ sessionId: sid }),
      });
    }
    const qs = new URLSearchParams();
    if (sid) qs.set("sessionId", sid);
    qs.set("includeStale", "1");
    const resp = await fetch(resolveSiteUrl(`api/coding/stratum?${qs.toString()}`), {
      credentials: "same-origin",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (sumEl) sumEl.textContent = data?.error || "Unable to load Stratum memory.";
      return;
    }
    const l0 = data.l0 || {};
    const sym = l0.symbolSummary || {};
    const coEdges = Array.isArray(l0.coChangeEdges) ? l0.coChangeEdges : [];
    const l1Notes = Array.isArray(data.l1Notes) ? data.l1Notes : [];
    const l2Ledger = Array.isArray(data.l2Ledger) ? data.l2Ledger : [];
    const rejected = Array.isArray(data.rejectedPromotions) ? data.rejectedPromotions : [];
    const staleCount = Number(data.staleCount || 0);
    if (sumEl) {
      sumEl.textContent = `L0: ${Number(sym.files || 0)} files · ${coEdges.length} co-change edges | L1: ${l1Notes.length} notes (${staleCount} stale) | L2: ${l2Ledger.length} runs | Blocked: ${rejected.length}`;
    }
    if (noticeEl && !keepNotice) {
      noticeEl.textContent = "";
      noticeEl.classList.add("hidden");
    }
    if (!outEl) return;

    const l1Html = l1Notes.length
      ? l1Notes
          .slice(0, 12)
          .map(
            (n: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>[${escapeHtml(String(n.kind || "note"))}] ${escapeHtml(String(n.title || ""))}</strong>
                  <div class="btns">
                    <span class="meta-tag tutor-intel-step-${n.stale ? "warn" : "pass"}">${n.stale ? "STALE" : "VERIFIED"}</span>
                    <button type="button" class="batch-btn" data-stratum-del="${escapeHtml(String(n.id || ""))}" aria-label="Delete Stratum note ${escapeHtml(String(n.title || ""))}">Delete</button>
                  </div>
                </div>
                <div class="meta">${escapeHtml(String(n.content || ""))}${n.command ? ` · cmd: ${escapeHtml(String(n.command))}` : ""}${n.pinnedCommit ? ` · @${escapeHtml(String(n.pinnedCommit).slice(0, 7))}` : ""} · hits: ${Number(n.hitCount || 0)}</div>
                ${n.stale && n.staleReason ? `<div class="meta">${escapeHtml(String(n.staleReason))}</div>` : ""}
              </div>
            `
          )
          .join("")
      : `<div class="meta">No verified L1 notes yet. Save one above or pass /ship checks.</div>`;

    const edgeHtml = coEdges.length
      ? `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>L0 Top Co-Change Edges</strong><span class="meta tabular">${coEdges.length} edge(s)</span></div><div class="meta">${coEdges
          .slice(0, 6)
          .map((e: any) => `${escapeHtml(String(e.from))} ↔ ${escapeHtml(String(e.to))} (${Number(e.count || 1)}x)`)
          .join(" · ")}</div></div>`
      : "";

    const l2Html = l2Ledger.length
      ? l2Ledger
          .slice(-4)
          .reverse()
          .map(
            (r: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <strong>L2 · ${escapeHtml(String(r.title || "Run"))}</strong>
                  <span class="meta-tag tutor-intel-step-${r.outcome === "shipped" ? "pass" : "warn"}">${escapeHtml(String(r.outcome || "partial").toUpperCase())}</span>
                </div>
                <div class="meta">${escapeHtml(String(r.summary || ""))}</div>
              </div>
            `
          )
          .join("")
      : "";

    const rejHtml = rejected.length
      ? `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>Provenance Gate Audit (Blocked)</strong><span class="meta-tag tutor-intel-step-warn">${rejected.length}</span></div><div class="meta">${rejected
          .slice(-3)
          .reverse()
          .map((r: any) => `${escapeHtml(String(r.rule || "RAC"))}: ${escapeHtml(String(r.title || ""))}`)
          .join(" · ")}</div></div>`
      : "";

    outEl.innerHTML = l1Html + edgeHtml + l2Html + rejHtml;
    outEl.querySelectorAll("button[data-stratum-del]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const noteId = String(btn.dataset.stratumDel || "").trim();
        if (!noteId) return;
        const delResp = await fetch(
          resolveSiteUrl(`api/coding/stratum/notes/${encodeURIComponent(noteId)}${sid ? `?sessionId=${encodeURIComponent(sid)}` : ""}`),
          {
            method: "DELETE",
            credentials: "same-origin",
            headers: edgeAuthHeaders(),
          }
        ).catch(() => null);
        if (delResp?.ok) {
          await refreshStratumMemoryView(false);
        }
      });
    });
  } catch {
    if (sumEl) sumEl.textContent = "Network error loading Stratum memory.";
  }
}

