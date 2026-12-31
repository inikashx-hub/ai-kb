import {
  DEFAULT_DOMAIN_PACK_ID,
  MAX_PACK_SLOTS,
  MIN_PACK_SLOTS,
  computeMilestoneDays,
  duplicateDomainPack,
  isBuiltInDomainPackId,
  normalizeDomainPack,
  parseDomainPackImport,
  serializeDomainPackToJson,
  serializeDomainPackToMarkdown,
  validateDomainPackCandidate,
} from "../../research/studio/domain-packs.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import {
  appState,
  getActiveDomainPack,
  saveLocalDomainPacksRegistry,
} from "../core/state.js";
import { domEl } from "../core/helpers.js";
import {
  refreshCodePackBrief,
  refreshCodeSlotConnectors,
  renderMorningBriefCard,
  renderWorkspaceAccountsPanel,
  refreshWorkspaceMorningBrief,
} from "./google-workspace.js";
import { renderSubInfo } from "./studio-flashcards.js";
import { getDomainPackChromeCopy, getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { resolvePackManifestById } from "../../research/studio/packs-core.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getUnifiedEdgeEndpoints,
  refreshSeedArtifactsFromData,
  refreshWorkspaceVaultStatuses,
} from "./tutor-storage.js";

function setBuilderStatus(msg: string, tone = "info"): void {
  const el = domEl("dpBuilderStatus");
  if (!el) return;
  const clean = String(msg || "").trim();
  if (!clean) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = clean;
  el.classList.remove("hidden", "err-txt", "ok-txt");
  if (tone === "err") el.classList.add("err-txt");
  else if (tone === "ok") el.classList.add("ok-txt");
}

function setBuilderError(errors: string[] = []): void {
  const box = domEl("dpBuilderErrorBox");
  if (!box) return;
  if (!errors.length) {
    box.replaceChildren();
    box.classList.add("hidden");
    return;
  }
  box.innerHTML = errors.map(e => `<div>• ${escapeHtml(e)}</div>`).join("");
  box.classList.remove("hidden");
}

export function renderActiveDomainPackChrome(): void {
  const pack = getActiveDomainPack();
  const brandTitle = domEl("brandMarkTitle");
  const activeLbl = domEl("domainPackActiveLabel");
  const slotMeta = domEl("domainPackSlotCountMeta");
  const tagline = domEl("domainPackActiveTagline");
  const wfTitle = domEl("makeWorkflowsTitle");
  const launchTitle = domEl("makeLaunchersTitle");
  const quickBar = domEl("quickBar");

  const label = pack?.shortLabel || pack?.name || "SBI PO 2027";
  const slots = Array.isArray(pack?.workspaceSlots) ? pack.workspaceSlots : [];
  if (brandTitle) brandTitle.textContent = `Threadbook · ${label}`;
  if (activeLbl) activeLbl.textContent = label;
  if (slotMeta) slotMeta.textContent = `${slots.length} slot${slots.length === 1 ? "" : "s"}`;
  if (tagline) tagline.textContent = pack?.tagline || "";
  if (wfTitle && pack?.capabilities?.workflowsTitle) wfTitle.textContent = pack.capabilities.workflowsTitle;
  if (launchTitle && pack?.capabilities?.launchersTitle) launchTitle.textContent = pack.capabilities.launchersTitle;

  const milestones = Array.isArray(pack?.milestones) ? pack.milestones : [];
  if (quickBar) {
    if (!milestones.length) {
      quickBar.classList.add("hidden");
      quickBar.replaceChildren();
    } else {
      quickBar.classList.remove("hidden");
      quickBar.innerHTML = milestones
        .slice(0, 3)
        .map((m: { label?: string; targetDateIso?: string }) => {
          const rawLabel = String(m.label || "").trim();
          const days = computeMilestoneDays(m.targetDateIso);
          const badge = days >= 0 ? `${days}d left` : `${Math.abs(days)}d ago`;
          const shortBadge = days >= 0 ? `${days}d` : `${Math.abs(days)}d ago`;
          const escapedPrefix = label.replace(/\s+\d{4}$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const stripped = rawLabel
            .replace(/\s*\([^)]*\)\s*/g, " ")
            .replace(escapedPrefix ? new RegExp(`^${escapedPrefix}\\s+`, "i") : /^$/, "")
            .trim() || rawLabel;
          return `<span class="meta-tag accent tabular" title="${escapeHtml(`${rawLabel}: ${badge}`)}"><span class="milestone-full">${escapeHtml(rawLabel)}: ${escapeHtml(badge)}</span><span class="milestone-short">${escapeHtml(stripped)} ${escapeHtml(shortBadge)}</span></span>`;
        })
        .join("");
    }
  }
  const chromeCopy = getDomainPackChromeCopy(pack);
  const quickBtn = domEl("quickStudioBtn");
  if (quickBtn) quickBtn.textContent = chromeCopy.quickActionLabel;
  const dynSummary = domEl("tutorDynamicSummary");
  if (dynSummary && (/^Live context ·/i.test(dynSummary.textContent || "") || /is part of the Code pack/i.test(dynSummary.textContent || ""))) {
    dynSummary.textContent = chromeCopy.contextSummaryLabel;
  }
  const inputBox = domEl("tutorInputBox") as HTMLTextAreaElement | null;
  if (inputBox) {
    inputBox.placeholder = chromeCopy.inputPlaceholder;
    inputBox.setAttribute("aria-label", chromeCopy.inputAriaLabel);
  }
  const statusEl = domEl("tutorStatusSummary");
  if (statusEl && /Local (?:study|code) mode/i.test(statusEl.textContent || "")) {
    statusEl.textContent = statusEl.textContent!.replace(/Local (?:study|code) mode/i, chromeCopy.statusKeysPrefix);
  }
  const briefStrip = domEl("homeBriefStrip");
  if (briefStrip) {
    briefStrip.setAttribute("aria-label", chromeCopy.briefKicker);
    const kicker = briefStrip.querySelector(".home-brief-kicker");
    if (kicker) kicker.textContent = chromeCopy.briefKicker;
  }
  const bPri = domEl("homeBriefPracticeBtn");
  if (bPri) bPri.textContent = chromeCopy.briefPrimaryBtn;
  const bSec = domEl("homeBriefAddTaskBtn");
  if (bSec) bSec.textContent = chromeCopy.briefSecondaryBtn;
  const bTer = domEl("homeBriefScheduleBtn");
  if (bTer) bTer.textContent = chromeCopy.briefTertiaryBtn;
  const bAcc = domEl("homeBriefAccountsBtn");
  if (bAcc) bAcc.textContent = chromeCopy.briefAccountsBtn;

  const manifest = resolvePackManifestById(pack?.id);
  const scope = manifest
    ? {
        ...getPackFunctionScope(pack),
        ...manifest.capabilities,
        profile: manifest.profile,
      }
    : getPackFunctionScope(pack);
  if (typeof document !== "undefined" && document.body) {
    document.body.dataset.packProfile = String(scope.profile || "study");
    document.body.dataset.packId = String(manifest?.id || pack?.id || "");
    document.body.dataset.packNamespace = String(manifest?.memory?.namespace || pack?.id || "");
  }

  // Separate topbar & mobile navigation functions
  const navStudio = domEl("navStudioBtn");
  if (navStudio) navStudio.classList.toggle("hidden", !scope.showStudio);
  document.querySelectorAll('.mobile-nav-btn[data-mode="studio"]').forEach(el => {
    el.classList.toggle("hidden", !scope.showStudio);
  });
  document.querySelectorAll('#navMoreMenu [data-mode="audio"]').forEach(el => {
    el.classList.toggle("hidden", !scope.showAudioCoach);
  });
  document.querySelectorAll('.mode-btn[data-mode="packs"], .mobile-nav-btn[data-mode="packs"]').forEach(el => {
    const labelEl = el.querySelector('.mobile-nav-label, span');
    if (labelEl) {
      labelEl.textContent = scope.navPacksLabel;
    } else {
      el.textContent = scope.navPacksLabel;
    }
  });
  document.querySelectorAll('#navMoreMenu [data-mode="journey"]').forEach(el => {
    const labelEl = el.querySelector("span");
    if (labelEl) {
      labelEl.textContent = scope.navJourneyLabel;
    } else {
      el.textContent = scope.navJourneyLabel;
    }
  });
  const moreMenu = domEl("navMoreMenu");
  if (moreMenu) moreMenu.setAttribute("aria-label", scope.moreMenuAriaLabel);

  // Separate composer slash tools (Code-only engineering buttons vs Study/Shared)
  const codeOnlyBtnIds = [
    "tutorPlanModeBtn",
    "tutorAutonomousModeBtn",
    "codingAutoModeBtn",
    "tutorSlashCodeBtn",
    "tutorSlashRewindBtn",
    "tutorSlashLspBtn",
    "tutorSlashGoalBtn",
    "tutorSlashSecurityBtn",
    "tutorSlashShipBtn",
    "tutorSlashHooksBtn",
    "tutorSlashSkillsBtn",
    "tutorSlashTeamBtn",
    "tutorSlashSandboxBtn",
    "tutorSlashTeleportBtn",
  ];
  for (const id of codeOnlyBtnIds) {
    const el = domEl(id);
    if (!el) continue;
    el.classList.toggle("hidden", !scope.showCodeSlashTools);
    el.hidden = !scope.showCodeSlashTools;
  }

  // Separate Artifacts Workspace Code IDE tab and full-window launcher
  const artCodeBtn = domEl("artModeCodeBtn");
  if (artCodeBtn) {
    artCodeBtn.classList.toggle("hidden", !scope.showCodeWorkbench);
    artCodeBtn.hidden = !scope.showCodeWorkbench;
  }
  domEl("openCodeIdeLink")?.classList.toggle("hidden", !scope.isCodePack);
  const mobileArtTab = domEl("tutorMobileArtTab");
  if (mobileArtTab) {
    const label = String(scope.mobileArtifactsLabel || (scope.isCodePack ? "Artifacts / Code" : "Artifacts")).trim();
    mobileArtTab.textContent = label;
    mobileArtTab.classList.toggle("hidden", !label);
  }

  // Gate Context Inspector repo rules, coder routing row, Plan Mode banner, and tooltips
  const ctxPopover = domEl("tutorContextPopover");
  const ctxTitle = ctxPopover?.querySelector(".tutor-routing-head strong");
  if (ctxTitle) {
    ctxTitle.textContent = scope.isCodePack ? "Context Budget & Repo Rules" : "Context Budget";
  }
  const ctxSub = domEl("tutorContextPopoverSub");
  if (ctxSub) {
    ctxSub.textContent = scope.isCodePack
      ? "Live token breakdown · Auto-discovered CLAUDE.md / AGENTS.md / REVIEW.md"
      : "Live token breakdown for your active study thread";
  }
  ctxPopover?.querySelectorAll(".tutor-ctx-rules-wrap").forEach((el: Element) => {
    el.classList.toggle("hidden", !scope.isCodePack);
  });
  const ctxBtn = domEl("tutorSlashContextBtn");
  if (ctxBtn) {
    ctxBtn.title = scope.isCodePack
      ? "Inspect live token breakdown and discovered repo rules (/context)"
      : "Inspect live token breakdown (/context)";
  }
  const budgetMeta = domEl("tutorContextBudgetMeta");
  if (budgetMeta) {
    budgetMeta.title = scope.isCodePack
      ? "Click to open live /context token breakdown & repo rules"
      : "Click to open live /context token breakdown";
  }
  document.querySelectorAll('#tutorRoutingPopover .tutor-routing-row[data-role="coder"]').forEach(el => {
    el.classList.toggle("hidden", !scope.isCodePack);
  });
  if (!scope.isCodePack) {
    appState.tutorPlanMode = false;
    appState.tutorAutonomousMode = false;
    domEl("tutorPlanModeBanner")?.classList.add("hidden");
    domEl("tutorPlanModeBtn")?.setAttribute("aria-pressed", "false");
    domEl("tutorAutonomousModeBanner")?.classList.add("hidden");
    domEl("tutorAutonomousModeBtn")?.setAttribute("aria-pressed", "false");
    domEl("codingAutoModeBtn")?.setAttribute("aria-pressed", "false");
  }

  // Keep stats strip free of flashcard due count in Code mode
  renderSubInfo();
}

export async function switchActiveDomainPack(packId: string): Promise<void> {
  const next = appState.domainPacksList.find((p: any) => p.id === packId);
  if (!next) return;
  const scope = getPackFunctionScope(next);
  appState.activeDomainPackId = next.id;
  appState.domainPackPopoverOpen = false;
  domEl("domainPackPopover")?.classList.add("hidden");
  domEl("domainPackSwitcherBtn")?.setAttribute("aria-expanded", "false");

  // Cleanly close/reset cross-pack UI surfaces and state when switching profiles
  if (!scope.isCodePack) {
    appState.tutorRewindOpen = false;
    appState.tutorCodeIntelOpen = false;
    appState.tutorExtOpen = false;
    appState.tutorSurfaceOpen = false;
    appState.tutorRepoRules = null;
    appState.codePackBrief = null;
    appState.codeSlotConnectors = [];
    appState.codeConnectorsLoaded = false;
    appState.codingActiveSessionId = "";
    domEl("tutorRewindPopover")?.classList.add("hidden");
    domEl("tutorCodeIntelPopover")?.classList.add("hidden");
    domEl("tutorExtPopover")?.classList.add("hidden");
    domEl("tutorSurfacePopover")?.classList.add("hidden");
    if (appState.tutorArtifactMode === "code") {
      appState.tutorArtifactMode = "preview";
    }
    if (appState.tutorPlanMode) {
      appState.tutorPlanMode = false;
      domEl("tutorPlanModeBanner")?.classList.add("hidden");
      domEl("tutorPlanModeBtn")?.setAttribute("aria-pressed", "false");
    }
    if (appState.tutorAutonomousMode) {
      appState.tutorAutonomousMode = false;
      domEl("tutorAutonomousModeBanner")?.classList.add("hidden");
      domEl("tutorAutonomousModeBtn")?.setAttribute("aria-pressed", "false");
      domEl("codingAutoModeBtn")?.setAttribute("aria-pressed", "false");
    }
  } else {
    if (appState.activeMode === "studio" || appState.activeMode === "audio") {
      appState.activeMode = "home";
      appState.currentMode = "home";
    }
    appState.tutorArtifactMode = "code";
  }

  saveLocalDomainPacksRegistry();
  renderActiveDomainPackChrome();
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("ai-kb-pack-changed", {
        detail: { packId: next.id, isCodePack: scope.isCodePack },
      })
    );
  }
  renderWorkspaceAccountsPanel();
  renderMorningBriefCard("home");
  refreshSeedArtifactsFromData();
  window.renderAllModes?.();

  try {
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(endpoints.domainPackActiveUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ packId: next.id }),
    });
    if (scope.isCodePack) {
      await Promise.all([
        refreshCodeSlotConnectors({ quiet: true }),
        refreshCodePackBrief(),
      ]);
    } else {
      await refreshWorkspaceVaultStatuses({ quiet: true, packId: next.id });
      void refreshWorkspaceMorningBrief({ syncDigest: false });
    }
  } catch {}
}

function renderDomainPackPopover(): void {
  const pop = domEl("domainPackPopover");
  const btn = domEl("domainPackSwitcherBtn");
  if (!pop) return;
  pop.classList.toggle("hidden", !appState.domainPackPopoverOpen);
  btn?.setAttribute("aria-expanded", String(Boolean(appState.domainPackPopoverOpen)));
  if (!appState.domainPackPopoverOpen) return;

  pop.innerHTML = (appState.domainPacksList || [])
    .map((p: any) => {
      const isAct = p.id === appState.activeDomainPackId;
      const slotCount = Array.isArray(p.workspaceSlots) ? p.workspaceSlots.length : 0;
      const kind = getPackFunctionScope(p).packKindLabel;
      return `
        <button type="button" class="nav-more-item ${isAct ? "active" : ""}" data-dp-pick="${escapeHtml(p.id)}" role="menuitem">
          <span>${escapeHtml(p.shortLabel || p.name)} <span class="meta">(${escapeHtml(kind)})</span></span>
          <span class="meta tabular">${slotCount} slots${isAct ? " · Active" : ""}</span>
        </button>
      `;
    })
    .join("") + `
      <a href="./code/" class="nav-more-item" role="menuitem" style="text-decoration:none;border-top:1px solid var(--border);margin-top:4px;padding-top:8px;">
        <span>Open standalone Code IDE</span>
        <span class="meta">/code/</span>
      </a>
    `;

  pop.querySelectorAll("button[data-dp-pick]").forEach((el: any) => {
    el.addEventListener("click", () => {
      void switchActiveDomainPack(el.dataset.dpPick || DEFAULT_DOMAIN_PACK_ID);
    });
  });
}

function loadDraftForPack(packId: string): void {
  const found =
    appState.domainPacksList.find((p: any) => p.id === packId) ||
    getActiveDomainPack();
  appState.dpSelectedPackId = found.id;
  appState.dpDraftPack = normalizeDomainPack(JSON.parse(JSON.stringify(found)), {
    preserveBuiltInFlag: found.isBuiltIn,
  });
  setBuilderError([]);
  setBuilderStatus("");
}

function syncDraftInputsToFields(): void {
  const d = appState.dpDraftPack;
  if (!d) return;
  const setVal = (id: string, v: string) => {
    const el = domEl(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (el) el.value = v || "";
  };
  setVal("dpFieldName", d.name);
  setVal("dpFieldShortLabel", d.shortLabel);
  setVal("dpFieldTagline", d.tagline);
  setVal("dpFieldCoordRole", d.persona?.coordinatorRoleLabel || "");
  setVal("dpFieldTrackerLabel", d.capabilities?.trackerLabel || "");
  setVal("dpFieldAudioLabel", d.capabilities?.audioCompanionLabel || "");
  setVal("dpFieldGmailQuery", d.defaultGmailQuery || "");
  setVal("dpFieldCoordPrompt", d.persona?.coordinatorPrompt || "");
  setVal("dpFieldWorkerPrompt", d.persona?.workerPrompt || "");
  setVal("dpFieldVoicePrompt", d.persona?.voicePrompt || "");
  setVal("dpFieldTrackerHint", d.persona?.trackerTagHint || "");
  const calcChk = domEl("dpFieldRapidCalcEnabled") as HTMLInputElement | null;
  if (calcChk) calcChk.checked = Boolean(d.capabilities?.rapidCalcEnabled);
}

function readDraftFieldsFromInputs(): any {
  const d = appState.dpDraftPack || normalizeDomainPack({});
  const getVal = (id: string) => String((domEl(id) as HTMLInputElement | HTMLTextAreaElement | null)?.value || "");
  const calcChk = domEl("dpFieldRapidCalcEnabled") as HTMLInputElement | null;
  return normalizeDomainPack(
    {
      ...d,
      name: getVal("dpFieldName").trim() || d.name,
      shortLabel: getVal("dpFieldShortLabel").trim() || getVal("dpFieldName").trim(),
      tagline: getVal("dpFieldTagline").trim(),
      defaultGmailQuery: getVal("dpFieldGmailQuery").trim(),
      persona: {
        ...(d.persona || {}),
        coordinatorRoleLabel: getVal("dpFieldCoordRole").trim(),
        coordinatorPrompt: getVal("dpFieldCoordPrompt").trim(),
        workerPrompt: getVal("dpFieldWorkerPrompt").trim(),
        voicePrompt: getVal("dpFieldVoicePrompt").trim(),
        trackerTagHint: getVal("dpFieldTrackerHint").trim(),
      },
      capabilities: {
        ...(d.capabilities || {}),
        trackerLabel: getVal("dpFieldTrackerLabel").trim(),
        audioCompanionLabel: getVal("dpFieldAudioLabel").trim(),
        rapidCalcEnabled: Boolean(calcChk?.checked),
      },
    },
    { preserveBuiltInFlag: d.isBuiltIn }
  );
}

export function renderDomainPackModal(): void {
  const modal = domEl("domainPackModal");
  if (!modal) return;
  modal.classList.toggle("hidden", !appState.domainPackModalOpen);
  if (!appState.domainPackModalOpen) return;

  if (!appState.dpDraftPack) {
    loadDraftForPack(appState.dpSelectedPackId || appState.activeDomainPackId);
  }
  const d = appState.dpDraftPack;

  const regList = domEl("dpRegistryList");
  if (regList) {
    regList.innerHTML = appState.domainPacksList
      .map((p: any) => {
        const isSel = p.id === appState.dpSelectedPackId;
        const isAct = p.id === appState.activeDomainPackId;
        return `
          <button type="button" class="domain-pack-reg-btn ${isSel ? "active" : ""}" data-dp-edit="${escapeHtml(p.id)}">
            <div>
              <strong>${escapeHtml(p.shortLabel || p.name)}</strong>
              <div class="meta">${p.workspaceSlots?.length || 1} slots${isAct ? " · Active" : ""}</div>
            </div>
            <span class="meta-tag">${p.isBuiltIn ? "Built-In" : "Custom"}</span>
          </button>
        `;
      })
      .join("");
    regList.querySelectorAll("button[data-dp-edit]").forEach((b: any) => {
      b.addEventListener("click", () => {
        loadDraftForPack(b.dataset.dpEdit || DEFAULT_DOMAIN_PACK_ID);
        renderDomainPackModal();
      });
    });
  }

  domEl("dpImportDrawer")?.classList.toggle("hidden", !appState.dpImportOpen);
  domEl("dpToggleImportBtn")?.setAttribute("aria-expanded", String(Boolean(appState.dpImportOpen)));
  const kindTag = domEl("dpEditorKindTag");
  if (kindTag) kindTag.textContent = d.isBuiltIn ? (d.hasOverride ? "BUILT-IN (EDITED)" : "BUILT-IN") : "CUSTOM";
  const resetBtn = domEl("dpResetOrDeleteBtn");
  if (resetBtn) {
    const showReset = !d.isBuiltIn || d.hasOverride;
    resetBtn.classList.toggle("hidden", !showReset);
    resetBtn.textContent = d.isBuiltIn ? "Reset to Default" : "Delete Pack";
  }

  syncDraftInputsToFields();

  const slotsEl = domEl("dpSlotsEditorList");
  if (slotsEl) {
    const slots = Array.isArray(d.workspaceSlots) ? d.workspaceSlots : [];
    slotsEl.innerHTML = slots
      .map(
        (s: any, idx: number) => `
          <div class="domain-pack-slot-row card" style="margin-bottom:6px;padding:8px;">
            <div class="row" style="gap:8px;align-items:center;">
              <input type="text" value="${escapeHtml(s.id)}" data-slot-idx="${idx}" data-slot-field="id" placeholder="slot-id" style="width:110px;margin:0;" />
              <input type="text" value="${escapeHtml(s.label)}" data-slot-idx="${idx}" data-slot-field="label" placeholder="Slot Label" style="flex:1;margin:0;" />
              <input type="text" value="${escapeHtml(s.shortLabel || "")}" data-slot-idx="${idx}" data-slot-field="shortLabel" placeholder="Short" style="width:90px;margin:0;" />
              ${
                slots.length > MIN_PACK_SLOTS
                  ? `<button type="button" class="rec-btn" data-slot-del="${idx}">Remove</button>`
                  : ""
              }
            </div>
          </div>
        `
      )
      .join("");
    slotsEl.querySelectorAll("input[data-slot-idx]").forEach((inp: any) => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.slotIdx);
        const field = inp.dataset.slotField;
        if (d.workspaceSlots[idx] && field) d.workspaceSlots[idx][field] = inp.value;
      });
    });
    slotsEl.querySelectorAll("button[data-slot-del]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.slotDel);
        if (d.workspaceSlots.length > MIN_PACK_SLOTS) {
          d.workspaceSlots.splice(idx, 1);
          renderDomainPackModal();
        }
      });
    });
  }

  const msEl = domEl("dpMilestonesEditorList");
  if (msEl) {
    const ms = Array.isArray(d.milestones) ? d.milestones : [];
    msEl.innerHTML = ms.length
      ? ms
          .map(
            (m: any, idx: number) => `
              <div class="row" style="gap:8px;margin-bottom:6px;align-items:center;">
                <input type="text" value="${escapeHtml(m.label)}" data-ms-idx="${idx}" data-ms-field="label" placeholder="Milestone label" style="flex:1;margin:0;" />
                <input type="date" value="${escapeHtml(m.targetDateIso)}" data-ms-idx="${idx}" data-ms-field="targetDateIso" style="width:150px;margin:0;" />
                <button type="button" class="rec-btn" data-ms-del="${idx}">Remove</button>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No countdown milestones configured (evergreen mode).</div>`;
    msEl.querySelectorAll("input[data-ms-idx]").forEach((inp: any) => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.msIdx);
        const field = inp.dataset.msField;
        if (d.milestones[idx] && field) d.milestones[idx][field] = inp.value;
      });
    });
    msEl.querySelectorAll("button[data-ms-del]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        d.milestones.splice(Number(btn.dataset.msDel), 1);
        renderDomainPackModal();
      });
    });
  }
}

export function openDomainPackModal(packId?: string): void {
  loadDraftForPack(packId || appState.activeDomainPackId);
  appState.domainPackModalOpen = true;
  renderDomainPackModal();
}

function downloadPackText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function initDomainPackUi(): void {
  if (typeof document === "undefined") return;
  renderActiveDomainPackChrome();

  const swBtn = domEl("domainPackSwitcherBtn");
  if (swBtn && !swBtn.dataset.bound) {
    swBtn.dataset.bound = "1";
    swBtn.addEventListener("click", (e: Event) => {
      e.stopPropagation();
      appState.domainPackPopoverOpen = !appState.domainPackPopoverOpen;
      renderDomainPackPopover();
    });
    document.addEventListener("click", (e: any) => {
      const wrap = domEl("domainPackSwitcherWrap");
      if (wrap && !wrap.contains(e.target) && appState.domainPackPopoverOpen) {
        appState.domainPackPopoverOpen = false;
        renderDomainPackPopover();
      }
    });
  }

  domEl("openDomainPackBuilderBtn")?.addEventListener("click", () => openDomainPackModal());
  domEl("domainPackCloseBtn")?.addEventListener("click", () => {
    appState.domainPackModalOpen = false;
    renderDomainPackModal();
  });
  domEl("dpNewPackBtn")?.addEventListener("click", () => {
    const fresh = duplicateDomainPack(getActiveDomainPack(), appState.domainPacksList, "Custom Study Pack");
    appState.dpSelectedPackId = fresh.id;
    appState.dpDraftPack = fresh;
    renderDomainPackModal();
  });
  domEl("dpDuplicateBtn")?.addEventListener("click", () => {
    const src = readDraftFieldsFromInputs();
    const copy = duplicateDomainPack(src, appState.domainPacksList);
    appState.dpSelectedPackId = copy.id;
    appState.dpDraftPack = copy;
    setBuilderStatus("Duplicated into a new custom draft. Click Save Pack to keep.", "ok");
    renderDomainPackModal();
  });
  domEl("dpAddSlotBtn")?.addEventListener("click", () => {
    const d = readDraftFieldsFromInputs();
    if (d.workspaceSlots.length >= MAX_PACK_SLOTS) {
      setBuilderStatus(`Maximum ${MAX_PACK_SLOTS} workspace slots supported.`, "err");
      return;
    }
    d.workspaceSlots.push({
      id: `slot-${d.workspaceSlots.length + 1}`,
      label: `Slot ${d.workspaceSlots.length + 1}`,
      shortLabel: `Slot ${d.workspaceSlots.length + 1}`,
      accent: "#3b82f6",
      description: "Custom workspace account slot",
      defaultSubjects: [],
      keywords: [],
      gmailAlertKeywords: [],
    });
    appState.dpDraftPack = d;
    renderDomainPackModal();
  });
  domEl("dpAddMilestoneBtn")?.addEventListener("click", () => {
    const d = readDraftFieldsFromInputs();
    if ((d.milestones || []).length >= 3) {
      setBuilderStatus("Up to 3 milestones supported.", "err");
      return;
    }
    d.milestones = [...(d.milestones || []), { id: `ms-${Date.now()}`, label: "Exam Target", targetDateIso: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10) }];
    appState.dpDraftPack = d;
    renderDomainPackModal();
  });
  domEl("dpSavePackBtn")?.addEventListener("click", async () => {
    const cand = readDraftFieldsFromInputs();
    const check = validateDomainPackCandidate(cand);
    if (!check.ok) {
      setBuilderError(check.errors || ["Invalid Domain Pack fields"]);
      return;
    }
    setBuilderError([]);
    if (isBuiltInDomainPackId(cand.id)) cand.hasOverride = true;
    const idx = appState.domainPacksList.findIndex((p: any) => p.id === cand.id);
    if (idx >= 0) appState.domainPacksList[idx] = cand;
    else appState.domainPacksList.push(cand);
    appState.dpSelectedPackId = cand.id;
    appState.dpDraftPack = cand;
    saveLocalDomainPacksRegistry();
    renderActiveDomainPackChrome();
    renderDomainPackModal();
    setBuilderStatus("Domain Pack saved locally.", "ok");
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      await edgeRelayAwareFetch(endpoints.domainPackItemUrl(cand.id), {
        method: "PUT",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(cand),
      });
    } catch {}
  });
  domEl("dpActivateBtn")?.addEventListener("click", () => {
    const id = appState.dpSelectedPackId || appState.dpDraftPack?.id;
    if (id) void switchActiveDomainPack(id);
    appState.domainPackModalOpen = false;
    renderDomainPackModal();
  });
  domEl("dpExportJsonBtn")?.addEventListener("click", () => {
    const d = readDraftFieldsFromInputs();
    downloadPackText(`${d.id || "domain-pack"}.json`, serializeDomainPackToJson(d), "application/json");
  });
  domEl("dpExportMdBtn")?.addEventListener("click", () => {
    const d = readDraftFieldsFromInputs();
    downloadPackText(`${d.id || "domain-pack"}.md`, serializeDomainPackToMarkdown(d), "text/markdown");
  });
  domEl("dpToggleImportBtn")?.addEventListener("click", () => {
    appState.dpImportOpen = !appState.dpImportOpen;
    renderDomainPackModal();
  });
  domEl("dpImportCloseBtn")?.addEventListener("click", () => {
    appState.dpImportOpen = false;
    renderDomainPackModal();
  });
  domEl("dpImportSubmitBtn")?.addEventListener("click", () => {
    const raw = String((domEl("dpImportTextarea") as HTMLTextAreaElement | null)?.value || "");
    const parsed = parseDomainPackImport(raw);
    const errEl = domEl("dpImportError");
    if (!parsed?.ok || !parsed.pack) {
      if (errEl) {
        errEl.textContent = parsed?.errors?.join("; ") || "Unable to parse Domain Pack JSON/Markdown.";
        errEl.classList.remove("hidden");
      }
      return;
    }
    if (errEl) errEl.classList.add("hidden");
    const pack = normalizeDomainPack(parsed.pack);
    const idx = appState.domainPacksList.findIndex((p: any) => p.id === pack.id);
    if (idx >= 0) appState.domainPacksList[idx] = pack;
    else appState.domainPacksList.push(pack);
    appState.dpImportOpen = false;
    saveLocalDomainPacksRegistry();
    void switchActiveDomainPack(pack.id);
    loadDraftForPack(pack.id);
    renderDomainPackModal();
    setBuilderStatus(`Imported & activated "${pack.name}".`, "ok");
  });
  domEl("dpImportFileBtn")?.addEventListener("click", () => domEl("dpImportFileInput")?.click());
  domEl("dpImportFileInput")?.addEventListener("change", async (e: any) => {
    const f = e.target?.files?.[0];
    if (!f) return;
    const txt = await f.text().catch(() => "");
    const ta = domEl("dpImportTextarea") as HTMLTextAreaElement | null;
    if (ta) ta.value = txt;
  });
}
