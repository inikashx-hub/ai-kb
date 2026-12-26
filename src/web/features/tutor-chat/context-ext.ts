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

export function updateContextBudgetBadge(breakdown: any): void {
  const budgetEl = domEl("tutorContextBudgetMeta");
  const totalsEl = domEl("tutorContextTotalsLabel");
  if (!breakdown) return;
  const used = Number(breakdown.usedTokens ?? 0);
  const cap = Number(breakdown.maxTokens ?? 48000);
  const pct = Number(breakdown.utilizationPct ?? (cap > 0 ? Math.round((used / cap) * 100) : 0));
  const text = `${used.toLocaleString()} / ${cap.toLocaleString()} tok (${pct}%)`;
  if (budgetEl && cap > 0) {
    budgetEl.textContent = `${used.toLocaleString()} / ${cap.toLocaleString()} tok`;
    budgetEl.classList.toggle("warn", breakdown.status === "warn");
    budgetEl.classList.toggle("danger", breakdown.status === "danger");
  }
  if (totalsEl) totalsEl.textContent = text;
}

export function renderContextInspector(payload?: { breakdown?: any; repoRules?: any }): void {
  const popover = domEl("tutorContextPopover");
  const isCodePack = getPackFunctionScope(getActiveDomainPack()).isCodePack;
  const breakdown = payload?.breakdown || appState.tutorContextData;
  const repoRules = isCodePack ? (payload?.repoRules || appState.tutorRepoRules) : null;
  if (breakdown) updateContextBudgetBadge(breakdown);
  if (!popover || !appState.tutorContextOpen) return;

  popover.querySelectorAll(".tutor-ctx-rules-wrap").forEach((el: Element) => {
    el.classList.toggle("hidden", !isCodePack);
  });

  const barEl = domEl("tutorContextBar");
  const gridEl = domEl("tutorContextGrid");
  const rulesCountEl = domEl("tutorRepoRulesCount");
  const rulesListEl = domEl("tutorRepoRulesList");

  const cats = Array.isArray(breakdown?.categories) ? breakdown.categories : [];
  if (barEl) {
    const segs = cats
      .filter((c: any) => Number(c?.tokens) > 0)
      .map((c: any) => {
        const widthPct = Math.max(1, Math.min(100, Number(c.pct) || 0));
        return `<span class="tutor-ctx-bar-seg" style="width:${widthPct}%;background:${escapeHtml(c.color || "#64748b")};" title="${escapeHtml(c.label)}: ${Number(c.tokens || 0).toLocaleString()} tok (${widthPct}%)"></span>`;
      })
      .join("");
    barEl.innerHTML = segs || `<span class="tutor-ctx-bar-seg" style="width:2%;background:#334155;" title="Empty context"></span>`;
  }
  if (gridEl) {
    gridEl.innerHTML = cats
      .map(
        (c: any) => `
          <div class="tutor-ctx-cell">
            <div class="tutor-ctx-cell-head">
              <span class="tutor-ctx-swatch" style="background:${escapeHtml(c.color || "#64748b")};"></span>
              <span>${escapeHtml(c.label || c.key)}</span>
            </div>
            <div class="tutor-ctx-val tabular">${Number(c.tokens || 0).toLocaleString()} tok · ${Number(c.pct || 0)}%</div>
            <div class="meta">${escapeHtml(c.detail || "")}</div>
          </div>
        `
      )
      .join("");
  }

  if (!isCodePack) {
    if (rulesCountEl) rulesCountEl.textContent = "0 loaded";
    if (rulesListEl) rulesListEl.replaceChildren();
    return;
  }

  const ruleFiles = Array.isArray(repoRules?.files) ? repoRules.files : [];
  if (rulesCountEl) {
    const totalTok = Number(repoRules?.totalTokensEst || 0);
    rulesCountEl.textContent = ruleFiles.length
      ? `${ruleFiles.length} loaded · ~${totalTok.toLocaleString()} tok`
      : "0 loaded";
  }
  if (rulesListEl) {
    rulesListEl.innerHTML = ruleFiles.length
      ? ruleFiles
          .map((f: any) => {
            const scopeLabel = f.scope === "user" ? "User" : f.scope === "root" ? "Root" : "Subdir";
            const localBadge = f.isLocal ? " · local" : "";
            const preview = String(f.preview || f.content || "").slice(0, 320);
            return `
              <div class="tutor-ctx-rule-item">
                <div class="tutor-ctx-rule-head">
                  <span class="tutor-ctx-rule-path">${escapeHtml(f.path || f.name)}</span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(scopeLabel + localBadge)}</span>
                    <span class="meta tabular">~${Number(f.tokensEst || 0).toLocaleString()} tok</span>
                  </div>
                </div>
                ${
                  preview
                    ? `<details><summary class="meta">Preview${f.truncated ? " (truncated)" : ""}</summary><pre class="tutor-ctx-rule-preview">${escapeHtml(preview)}</pre></details>`
                    : ""
                }
              </div>
            `;
          })
          .join("")
      : `<div class="meta">No <code>CLAUDE.md</code>, <code>AGENTS.md</code>, or <code>REVIEW.md</code> files discovered in the active repository or worktree.</div>`;
  }
}


export function setContextPopoverOpen(open: boolean): void {
  appState.tutorContextOpen = Boolean(open);
  domEl("tutorContextPopover")?.classList.toggle("hidden", !appState.tutorContextOpen);
  domEl("tutorSlashContextBtn")?.setAttribute("aria-expanded", String(appState.tutorContextOpen));
  domEl("tutorContextBudgetMeta")?.setAttribute("aria-expanded", String(appState.tutorContextOpen));
  if (appState.tutorContextOpen) {
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) tcBridge.setSurfacePopoverOpen(false);
    void tcBridge.refreshContextInspector();
  }
  syncTutorSheetChrome(appState.tutorContextOpen ? "tutorContextPopover" : "");
}

export function setRewindPopoverOpen(open: boolean): void {
  appState.tutorRewindOpen = Boolean(open);
  domEl("tutorRewindPopover")?.classList.toggle("hidden", !appState.tutorRewindOpen);
  domEl("tutorSlashRewindBtn")?.setAttribute("aria-expanded", String(appState.tutorRewindOpen));
  if (appState.tutorRewindOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) tcBridge.setSurfacePopoverOpen(false);
    void tcBridge.refreshRewindCheckpoints();
  }
  syncTutorSheetChrome(appState.tutorRewindOpen ? "tutorRewindPopover" : "");
}

export function setCodeIntelTab(tab: "lsp" | "security" | "stack" | "ship" | "stratum"): void {
  appState.tutorCodeIntelTab = tab;
  const tabMap: Array<[string, string, "lsp" | "security" | "stack" | "ship" | "stratum"]> = [
    ["intelTabLsp", "intelPanelLsp", "lsp"],
    ["intelTabSecurity", "intelPanelSecurity", "security"],
    ["intelTabStack", "intelPanelStack", "stack"],
    ["intelTabShip", "intelPanelShip", "ship"],
    ["intelTabStratum", "intelPanelStratum", "stratum"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = key === tab;
    const btn = domEl(btnId);
    const panel = domEl(panelId);
    btn?.classList.toggle("active", active);
    btn?.setAttribute("aria-selected", String(active));
    panel?.classList.toggle("hidden", !active);
  }
  if (tab === "lsp") {
    const pInp = domEl("intelLspPathInput") as HTMLInputElement | null;
    if (pInp && !pInp.value.trim() && appState.codingSelectedFile) {
      pInp.value = String(appState.codingSelectedFile);
    }
    void tcBridge.refreshLspConfig();
  } else if (tab === "stack") {
    void tcBridge.refreshBranchStackView();
  } else if (tab === "stratum") {
    void tcBridge.refreshStratumMemoryView();
  }
}

export function setCodeIntelPopoverOpen(open: boolean, tab?: "lsp" | "security" | "stack" | "ship" | "stratum"): void {
  appState.tutorCodeIntelOpen = Boolean(open);
  domEl("tutorCodeIntelPopover")?.classList.toggle("hidden", !appState.tutorCodeIntelOpen);
  ["tutorSlashLspBtn", "tutorSlashGoalBtn", "tutorSlashSecurityBtn", "tutorSlashShipBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorCodeIntelOpen));
  });
  if (appState.tutorCodeIntelOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorExtOpen) setExtPopoverOpen(false);
    if (appState.tutorSurfaceOpen) tcBridge.setSurfacePopoverOpen(false);
    setCodeIntelTab(tab || (appState.tutorCodeIntelTab as any) || "lsp");
  }
  syncTutorSheetChrome(appState.tutorCodeIntelOpen ? "tutorCodeIntelPopover" : "");
}

// ============================================================================
// Category 3: Lifecycle Hooks, Skills & Plugins, Peer-to-Peer Agent Teams
// ============================================================================

export function setExtTab(tab: "hooks" | "skills" | "team"): void {
  appState.tutorExtTab = tab;
  const tabMap: Array<[string, string, "hooks" | "skills" | "team"]> = [
    ["extTabHooks", "extPanelHooks", "hooks"],
    ["extTabSkills", "extPanelSkills", "skills"],
    ["extTabTeam", "extPanelTeam", "team"],
  ];
  for (const [btnId, panelId, key] of tabMap) {
    const active = key === tab;
    domEl(btnId)?.classList.toggle("active", active);
    domEl(btnId)?.setAttribute("aria-selected", String(active));
    domEl(panelId)?.classList.toggle("hidden", !active);
  }
  if (tab === "hooks") void refreshHooksView();
  else if (tab === "skills") void refreshSkillsAndPluginsView();
  else if (tab === "team") void refreshTeamStateView();
}

export function setExtPopoverOpen(open: boolean, tab?: "hooks" | "skills" | "team"): void {
  appState.tutorExtOpen = Boolean(open);
  domEl("tutorExtPopover")?.classList.toggle("hidden", !appState.tutorExtOpen);
  ["tutorSlashHooksBtn", "tutorSlashSkillsBtn", "tutorSlashTeamBtn"].forEach(id => {
    domEl(id)?.setAttribute("aria-expanded", String(appState.tutorExtOpen));
  });
  if (appState.tutorExtOpen) {
    if (appState.tutorContextOpen) setContextPopoverOpen(false);
    if (appState.tutorRewindOpen) setRewindPopoverOpen(false);
    if (appState.tutorCodeIntelOpen) setCodeIntelPopoverOpen(false);
    if (appState.tutorSurfaceOpen) tcBridge.setSurfacePopoverOpen(false);
    setExtTab(tab || (appState.tutorExtTab as any) || "hooks");
  }
  syncTutorSheetChrome(appState.tutorExtOpen ? "tutorExtPopover" : "");
}

export async function refreshHooksView(): Promise<void> {
  const metaEl = domEl("extHooksMeta");
  const listEl = domEl("extHooksList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/hooks${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Failed to load hooks config.";
      return;
    }
    appState.tutorHooksState = data;
    const hooks = Array.isArray(data.hooks) ? data.hooks : [];
    const customCount = Array.isArray(data.customHooks) ? data.customHooks.length : 0;
    const rejCount = Array.isArray(data.rejected) ? data.rejected.length : 0;
    if (metaEl) {
      metaEl.textContent = `${hooks.length} active hook(s) · ${data.configExists ? `.hooks.json (${customCount} custom)` : "no .hooks.json"}${rejCount ? ` · ${rejCount} rejected` : ""} (${data.mode || "repo"})`;
    }
    if (listEl) {
      const rejHtml = (Array.isArray(data.rejected) ? data.rejected : [])
        .map((r: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong class="tutor-intel-row-path">${escapeHtml(r.id || "hook")}</strong><span class="meta-tag tutor-ext-badge-err">REJECTED</span></div><div class="meta">${escapeHtml(r.reason || "")}</div></div>`)
        .join("");
      const hookHtml = hooks
        .map((h: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>${escapeHtml(h.id)}</strong> <span class="meta">${escapeHtml(h.event)} · matcher: ${escapeHtml(h.matcher || "*")}</span></span>
              <div class="btns">
                <span class="meta-tag">${escapeHtml(h.type === "builtin" ? `builtin:${h.builtinId}` : h.command)}</span>
                <span class="meta-tag ${h.blocking ? "tutor-ext-badge-warn" : ""}">${h.blocking ? "blocking" : "advisory"}</span>
              </div>
            </div>
            ${h.description ? `<div class="meta">${escapeHtml(h.description)}</div>` : ""}
          </div>
        `)
        .join("");
      listEl.innerHTML = hookHtml + rejHtml;
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load lifecycle hooks.";
  }
}

export async function runHooksTestView(): Promise<void> {
  const outEl = domEl("extHooksRunOutput");
  const event = String((domEl("extHookEventSelect") as HTMLSelectElement | null)?.value || "PreToolUse");
  const toolName = String((domEl("extHookToolInput") as HTMLInputElement | null)?.value || "code_write_file").trim();
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (outEl) outEl.innerHTML = `<div class="meta">Running ${escapeHtml(event)} hooks...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/hooks/run"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ sessionId: sid, event, toolName, args: { path: "src/index.ts" } }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Hook execution failed.")}</div>`;
      return;
    }
    const results = Array.isArray(data.results) ? data.results : [];
    const header = `<div class="meta"><strong>${escapeHtml(data.event)}</strong>: ${data.passedCount}/${data.totalCount} passed${data.blocked ? ` · BLOCKED (${escapeHtml(data.blockerReason)})` : " · allowed"}</div>`;
    const rows = results
      .map((r: any) => `
        <div class="tutor-intel-row">
          <div class="tutor-intel-row-head">
            <span class="tutor-intel-row-path">${escapeHtml(r.hookId)}</span>
            <span class="meta-tag ${r.ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${r.ok ? "PASS" : r.blocked ? "BLOCKED" : "WARN"} · ${Number(r.durationMs || 0)}ms</span>
          </div>
          <div class="meta">${escapeHtml(r.summary || "")}</div>
          ${r.output ? `<pre class="tutor-intel-code">${escapeHtml(r.output)}</pre>` : ""}
        </div>
      `)
      .join("");
    if (outEl) outEl.innerHTML = header + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Hook request failed.</div>`;
  }
}

export async function refreshSkillsAndPluginsView(): Promise<void> {
  const metaEl = domEl("extSkillsMeta");
  const listEl = domEl("extSkillsList");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Skill discovery unavailable.";
      return;
    }
    appState.tutorSkillsState = data;
    const skills = Array.isArray(data.skills) ? data.skills : [];
    const plugins = Array.isArray(data.plugins) ? data.plugins : [];
    if (metaEl) metaEl.textContent = `${skills.length} SKILL.md bundle(s) · ${plugins.length} plugin.json manifest(s) (${data.mode || "repo"})`;
    if (listEl) {
      if (!skills.length && !plugins.length) {
        listEl.innerHTML = `<div class="meta">No SKILL.md or plugin.json bundles found in .claude/skills/, skills/, or plugins/.</div>`;
        return;
      }
      const sHtml = skills
        .map((sk: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>${escapeHtml(sk.name)}</strong> <span class="meta">${escapeHtml(sk.sourcePath)}</span></span>
              <div class="btns">
                <span class="meta-tag">~${Number(sk.estimatedTokens || 0)} tok</span>
                <button type="button" class="batch-btn" data-skill-load-path="${escapeHtml(sk.sourcePath)}">Inspect</button>
              </div>
            </div>
            <div class="meta">${escapeHtml(sk.description || "No description in frontmatter.")}</div>
          </div>
        `)
        .join("");
      const pHtml = plugins
        .map((p: any) => `
          <div class="tutor-intel-row">
            <div class="tutor-intel-row-head">
              <span class="tutor-intel-row-path"><strong>plugin: ${escapeHtml(p.name || p.sourcePath)}</strong> <span class="meta">v${escapeHtml(p.version || "0.0.0")}</span></span>
              <span class="meta-tag ${p.ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${p.ok ? "valid" : "invalid"}</span>
            </div>
            <div class="meta">${escapeHtml(p.description || p.error || "")}</div>
          </div>
        `)
        .join("");
      listEl.innerHTML = sHtml + pHtml;
      listEl.querySelectorAll("button[data-skill-load-path]").forEach((btn: any) => {
        btn.addEventListener("click", () => void loadAndInspectSkill(String(btn.dataset.skillLoadPath || "")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to scan skills and plugins.";
  }
}

async function loadAndInspectSkill(relPath: string): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  if (!outEl || !relPath) return;
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = new URLSearchParams({ path: relPath });
  if (sid) qs.set("sessionId", sid);
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills/load?${qs.toString()}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "Failed to load SKILL.md.")}</div>`;
      return;
    }
    outEl.innerHTML = `
      <div class="tutor-intel-row">
        <div class="tutor-intel-row-head">
          <strong>${escapeHtml(data.skill?.name || relPath)}</strong>
          <span class="meta-tag">${escapeHtml(relPath)}</span>
        </div>
        <pre class="tutor-intel-code">${escapeHtml(String(data.content || "").slice(0, 2400))}</pre>
      </div>
    `;
  } catch {
    outEl.innerHTML = `<div class="meta">Failed to read skill content.</div>`;
  }
}

export async function runSkillDoctorView(): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/skills/doctor${qs}`), { credentials: "same-origin", headers: edgeAuthHeaders() });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "/skill-doctor failed.")}</div>`;
      return;
    }
    const issues = Array.isArray(data.issues) ? data.issues : [];
    const header = `<div class="meta"><strong>/skill-doctor</strong>: ${escapeHtml(data.summary || "")}</div>`;
    const rows = issues
      .map((i: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>${escapeHtml(i.skillName)}</strong><span class="meta-tag ${i.severity === "error" ? "tutor-ext-badge-err" : "tutor-ext-badge-warn"}">${escapeHtml(i.severity)} · ${escapeHtml(i.code)}</span></div><div class="meta">${escapeHtml(i.message)}</div></div>`)
      .join("");
    if (outEl) outEl.innerHTML = header + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">/skill-doctor request failed.</div>`;
  }
}

export async function runPluginEvalView(): Promise<void> {
  const outEl = domEl("extSkillEvalOutput");
  const sid = String(appState.codingActiveSessionId || "").trim();
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/plugins/eval"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ sessionId: sid }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(data?.error || "No plugin.json found to evaluate.")}</div>`;
      return;
    }
    const rows = (Array.isArray(data.results) ? data.results : [])
      .map((r: any) => `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><span class="tutor-intel-row-path">${escapeHtml(r.query)}</span><span class="meta-tag ${r.passed ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${r.passed ? "PASS" : "FAIL"}</span></div><div class="meta">${escapeHtml(r.reason || "")}</div></div>`)
      .join("");
    if (outEl) outEl.innerHTML = `<div class="meta"><strong>Plugin Eval</strong>: ${escapeHtml(data.summary || "")}</div>` + rows;
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Plugin eval request failed.</div>`;
  }
}

function showTeamLeaseNotice(msg = "", isError = false): void {
  const el = domEl("extTeamLeaseNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = msg;
  el.style.borderColor = isError ? "rgba(239, 68, 68, 0.55)" : "rgba(245, 158, 11, 0.45)";
  el.style.background = isError ? "rgba(239, 68, 68, 0.1)" : "rgba(245, 158, 11, 0.1)";
  el.classList.remove("hidden");
}

function getActiveCodingSessionId(): string {
  return String(appState.codingActiveSessionId || "").trim();
}

export async function refreshTeamStateView(keepNotice = false): Promise<void> {
  const metaEl = domEl("extTeamMeta");
  const tasksEl = domEl("extTeamTasksList");
  const msgsEl = domEl("extTeamMessagesList");
  const permsEl = domEl("extTeamPermsList");
  const subMetaEl = domEl("extTeamSubagentsMeta");
  const subListEl = domEl("extTeamSubagentsList");
  const leasesEl = domEl("extTeamLeasesList");
  const branchListEl = domEl("extTeamChildBranches");
  if (!keepNotice) showTeamLeaseNotice("");
  const activeSid = getActiveCodingSessionId();
  try {
    const subagentsUrl = activeSid
      ? resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(activeSid)}/subagents`)
      : resolveSiteUrl("api/coding/subagents");
    const [resp, subResp, sessResp] = await Promise.all([
      fetch(resolveSiteUrl("api/coding/team?viewer=coordinator"), { credentials: "same-origin", headers: edgeAuthHeaders() }),
      fetch(subagentsUrl, { credentials: "same-origin", headers: edgeAuthHeaders() }).catch(() => null),
      fetch(resolveSiteUrl("api/coding/sessions"), { credentials: "same-origin", headers: edgeAuthHeaders() }).catch(() => null),
    ]);
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (metaEl) metaEl.textContent = data?.error || "Team state unavailable.";
      return;
    }
    appState.tutorTeamState = data;
    const sum = data.summary || {};
    const readiness = data.readiness || {};
    const leases = Array.isArray(data.leases) ? data.leases : [];
    const readyCount = Array.isArray(readiness.readyIds) ? readiness.readyIds.length : 0;
    const blockedCount = Array.isArray(readiness.blockedIds) ? readiness.blockedIds.length : 0;
    const quarCount = Array.isArray(readiness.quarantinedIds) ? readiness.quarantinedIds.length : 0;
    if (metaEl) {
      metaEl.textContent = `${readyCount} ready · ${blockedCount} blocked · ${quarCount} quarantined · ${Number(sum.doneTasks || 0)} done · ${leases.length} lease(s) · ${Number(sum.unreadMessages || 0)} unread`;
    }
    if (tasksEl) {
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      tasksEl.innerHTML = tasks.length
        ? tasks
            .map((t: any) => {
              const badgeCls = t.status === "done"
                ? "tutor-ext-badge-ok"
                : t.status === "quarantined" || t.quarantined
                  ? "tutor-ext-badge-err"
                  : t.status === "blocked"
                    ? "tutor-ext-badge-warn"
                    : "";
              return `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><strong>${escapeHtml(t.title)}</strong>${t.assignee ? ` <span class="meta">@${escapeHtml(t.assignee)}</span>` : ""}</span>
                  <div class="btns">
                    <span class="meta-tag ${badgeCls}">${escapeHtml(t.status)}</span>
                    ${t.status === "todo" ? `<button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="claim">Claim</button>` : ""}
                    ${t.status === "claimed" || t.status === "in_progress" ? `<button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="complete">Done</button><button type="button" class="batch-btn" data-team-task-id="${escapeHtml(t.id)}" data-team-task-act="release">Release</button>` : ""}
                  </div>
                </div>
              </div>
            `;
            })
            .join("")
        : `<div class="meta">No shared tasks yet. Add one above so workers can claim it peer-to-peer.</div>`;
      tasksEl.querySelectorAll("button[data-team-task-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void actOnTeamTask(String(btn.dataset.teamTaskId || ""), String(btn.dataset.teamTaskAct || "claim")));
      });
    }
    if (msgsEl) {
      const msgs = Array.isArray(data.messages) ? data.messages : [];
      msgsEl.innerHTML = msgs.length
        ? msgs
            .slice(-20)
            .map((m: any) => `<div class="tutor-intel-row"><div class="tutor-ext-msg-meta"><strong>${escapeHtml(m.from)}</strong> → ${escapeHtml(m.to)}${m.quarantined ? ` · <span class="meta-tag tutor-ext-badge-err">quarantined</span>` : ""}</div><div>${escapeHtml(m.body)}</div></div>`)
            .join("")
        : `<div class="meta">No teammate messages yet.</div>`;
    }
    if (subListEl) {
      const subData = subResp && subResp.ok ? await subResp.json().catch(() => null) : null;
      const subagents = Array.isArray(subData?.subagents) ? subData.subagents : [];
      if (subMetaEl) subMetaEl.textContent = `${subagents.length} discovered`;
      subListEl.innerHTML = subagents.length
        ? subagents
            .map((a: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-intel-row-head">
                  <span><strong>${escapeHtml(a.name)}</strong> <span class="meta">${escapeHtml(a.sourcePath || "")}</span></span>
                  <div class="btns">
                    <span class="meta-tag">${escapeHtml(a.modelTier || "balanced")}</span>
                    <span class="meta-tag ${a.isolation === "worktree" ? "tutor-ext-badge-ok" : ""}">${escapeHtml(a.isolation || "shared")}</span>
                    <span class="meta-tag">${Number(a.maxRounds || 12)}r</span>
                  </div>
                </div>
                <div class="meta">${escapeHtml(a.description || "No description")}</div>
                ${Array.isArray(a.issues) && a.issues.length ? `<div class="meta">Warning: ${escapeHtml(a.issues.join("; "))}</div>` : ""}
              </div>
            `)
            .join("")
        : `<div class="meta">No subagent definitions found in <code>.agents/*.md</code> or <code>.claude/agents/*.md</code>.</div>`;
    }
    if (leasesEl) {
      leasesEl.innerHTML = leases.length
        ? leases
            .map((l: any) => {
              const target = l.symbol ? `${l.path}#${l.symbol}` : l.path;
              const exp = l.expiresAt ? new Date(l.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
              return `
                <div class="tutor-intel-row">
                  <div class="tutor-intel-row-head">
                    <span><span class="tutor-intel-row-path">${escapeHtml(target)}</span> <span class="meta">@${escapeHtml(l.owner || "unknown")}${l.branch ? ` · ${escapeHtml(l.branch)}` : ""}${exp ? ` · until ${escapeHtml(exp)}` : ""}</span></span>
                    <button type="button" class="batch-btn" data-lease-id="${escapeHtml(l.id)}" data-lease-owner="${escapeHtml(l.owner || "")}">Release</button>
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="meta">No active STORM write-time leases.</div>`;
      leasesEl.querySelectorAll("button[data-lease-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void releaseTeamLeaseFromUi(String(btn.dataset.leaseId || ""), String(btn.dataset.leaseOwner || "")));
      });
    }
    if (branchListEl && sessResp && sessResp.ok) {
      const sessData = await sessResp.json().catch(() => null);
      const sessions = Array.isArray(sessData?.sessions) ? sessData.sessions : [];
      branchListEl.innerHTML = sessions
        .filter((s: any) => s?.branch && s?.sessionId !== activeSid)
        .map((s: any) => `<option value="${escapeHtml(s.branch)}">${escapeHtml(s.title || s.branch)}</option>`)
        .join("");
    }
    if (permsEl) {
      const perms = Array.isArray(data.permissions) ? data.permissions : [];
      permsEl.innerHTML = perms.length
        ? perms
            .map((p: any) => `
              <div class="tutor-intel-row">
                <div class="tutor-ext-perm-row">
                  <span><strong>${escapeHtml(p.agentName)}</strong> · <span class="tutor-intel-row-path">${escapeHtml(p.toolName)}</span> <span class="meta">${escapeHtml(p.summary)}</span></span>
                  <div class="btns">
                    ${p.status === "pending"
                      ? `<button type="button" class="batch-btn" data-perm-id="${escapeHtml(p.id)}" data-perm-dec="approved_once">Allow Once</button><button type="button" class="batch-btn" data-perm-id="${escapeHtml(p.id)}" data-perm-dec="denied">Deny</button>`
                      : `<span class="meta-tag ${p.status === "denied" ? "tutor-ext-badge-err" : "tutor-ext-badge-ok"}">${escapeHtml(p.status)}</span>`}
                  </div>
                </div>
              </div>
            `)
            .join("")
        : `<div class="meta">No forwarded subagent permission requests.</div>`;
      permsEl.querySelectorAll("button[data-perm-id]").forEach((btn: any) => {
        btn.addEventListener("click", () => void decideTeamPermission(String(btn.dataset.permId || ""), String(btn.dataset.permDec || "approved_once")));
      });
    }
  } catch {
    if (metaEl) metaEl.textContent = "Failed to load team coordination board.";
  }
}

export async function acquireTeamLeaseFromForm(): Promise<void> {
  const ownerInp = domEl("extTeamLeaseOwnerInput") as HTMLInputElement | null;
  const pathInp = domEl("extTeamLeasePathInput") as HTMLInputElement | null;
  const symInp = domEl("extTeamLeaseSymbolInput") as HTMLInputElement | null;
  const pathVal = String(pathInp?.value || "").trim();
  if (!pathVal) {
    showTeamLeaseNotice("Enter a relative file path to lock.", true);
    return;
  }
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/team/leases/acquire"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        owner: String(ownerInp?.value || "coordinator").trim(),
        sessionId: getActiveCodingSessionId(),
        path: pathVal,
        symbol: String(symInp?.value || "").trim(),
        reason: "Acquired via Agent Teams console",
      }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok || !out?.ok) {
      showTeamLeaseNotice(out?.error || `Lease request failed (HTTP ${resp.status}).`, true);
      await refreshTeamStateView(true);
      return;
    }
    if (pathInp) pathInp.value = "";
    if (symInp) symInp.value = "";
    showTeamLeaseNotice(`Locked ${out.lease?.path || pathVal}${out.lease?.symbol ? `#${out.lease.symbol}` : ""} for @${out.lease?.owner || "coordinator"}.`, false);
    await refreshTeamStateView(true);
  } catch {
    showTeamLeaseNotice("Lease request failed.", true);
  }
}

async function releaseTeamLeaseFromUi(leaseId: string, owner: string): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/team/leases/release"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ leaseId, owner }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok || !out?.ok) {
      showTeamLeaseNotice(out?.error || "Failed to release lease.", true);
    } else {
      showTeamLeaseNotice(`Released ${Number(out.released || 0)} lease(s).`, false);
    }
  } catch {
    showTeamLeaseNotice("Release lease request failed.", true);
  }
  await refreshTeamStateView(true);
}

export async function runTeamMergeGate(dryRun: boolean): Promise<void> {
  const outEl = domEl("extTeamMergeOutput");
  const branchInp = domEl("extTeamMergeBranchInput") as HTMLInputElement | null;
  const verifyInp = domEl("extTeamMergeVerifyInput") as HTMLInputElement | null;
  const childBranch = String(branchInp?.value || "").trim();
  const activeSid = getActiveCodingSessionId();
  if (!activeSid) {
    if (outEl) outEl.innerHTML = `<div class="meta">Start or select a parent coding session before running the 3-layer merge gate.</div>`;
    return;
  }
  if (!childBranch) {
    if (outEl) outEl.innerHTML = `<div class="meta">Enter a child branch name (e.g. sub/worker-1) to check or merge.</div>`;
    return;
  }
  if (outEl) outEl.innerHTML = `<div class="meta">Running 3-layer pre-merge gate (${dryRun ? "dry run" : "merge"})...</div>`;
  try {
    const resp = await fetch(resolveSiteUrl(`api/coding/sessions/${encodeURIComponent(activeSid)}/merge-subagent`), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        childBranch,
        dryRun,
        verifyCommand: String(verifyInp?.value || "").trim(),
      }),
    });
    const res = await resp.json().catch(() => null);
    if (!res || (!resp.ok && !res.layers)) {
      if (outEl) outEl.innerHTML = `<div class="meta">${escapeHtml(res?.error || `Merge gate failed (HTTP ${resp.status}).`)}</div>`;
      return;
    }
    const layers = res.layers || {};
    const renderLayer = (label: string, layer: any) => {
      const ok = Boolean(layer?.ok);
      return `<div class="tutor-intel-row"><div class="tutor-intel-row-head"><strong>${escapeHtml(label)}</strong><span class="meta-tag ${ok ? "tutor-ext-badge-ok" : "tutor-ext-badge-err"}">${ok ? "PASS" : "FAIL"}</span></div><div class="meta">${escapeHtml(layer?.summary || "")}</div></div>`;
    };
    const sigIssues = Array.isArray(res.signatureIssues) ? res.signatureIssues : [];
    const issueHtml = sigIssues.length
      ? sigIssues.map((i: any) => `<div class="tutor-intel-row"><span class="meta-tag ${i.severity === "error" ? "tutor-ext-badge-err" : "tutor-ext-badge-warn"}">${escapeHtml(i.kind || "drift")}</span> <strong>${escapeHtml(i.path)}</strong> · <code>${escapeHtml(i.symbol)}</code> <span class="meta">${escapeHtml(i.detail || "")}</span></div>`).join("")
      : "";
    if (outEl) {
      outEl.innerHTML = `
        <div class="meta"><strong>${res.merged ? "Merged" : res.ok ? "Dry-Run Passed" : "Merge Blocked"}</strong>: ${escapeHtml(res.childBranch || childBranch)} → ${escapeHtml(res.parentBranch || "parent")}${res.error ? ` — ${escapeHtml(res.error)}` : ""}</div>
        <div class="tutor-ext-merge-grid">
          ${renderLayer("1. Textual Merge", layers.textualMerge)}
          ${renderLayer("2. Verification", layers.verification)}
          ${renderLayer("3. Symbol Signatures", layers.signatureCompatibility)}
        </div>
        ${issueHtml}
      `;
    }
  } catch {
    if (outEl) outEl.innerHTML = `<div class="meta">Merge gate request failed.</div>`;
  }
}

async function actOnTeamTask(taskId: string, action: string): Promise<void> {
  await fetch(resolveSiteUrl(`api/coding/team/tasks/${encodeURIComponent(taskId)}`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ action, agentName: "worker-1" }),
  }).catch(() => {});
  await refreshTeamStateView(true);
}

async function decideTeamPermission(requestId: string, decision: string): Promise<void> {
  await fetch(resolveSiteUrl(`api/coding/team/permissions/${encodeURIComponent(requestId)}`), {
    method: "POST",
    credentials: "same-origin",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ decision }),
  }).catch(() => {});
  await refreshTeamStateView(true);
}

// ============================================================================
// Category 4: Execution Security, OS Sandbox, Teleport / Resume & IDE Bridge
// ============================================================================

