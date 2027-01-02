import { appState, getActiveDomainPack } from "./core/state.js";
import { domEl } from "./core/helpers.js";
import { registerFeatureHooks } from "./core/feature-hooks.js";
import { initThemeToggle } from "./core/theme.js";
import { getPackFunctionScope } from "../research/studio/domain-packs.js";
import { initAudioAndSpeakingUI, refreshLiveCoachVisibility } from "./features/audio-companion.js";
import { renderJourney, renderSemantic } from "./features/clusters.js";
import { initDomainPackUi } from "./features/domain-packs.js";
import { bindMorningBriefPanelEvents, refreshWorkspaceMorningBrief, renderMorningBriefCard } from "./features/google-workspace.js";
import { checkServerProjectHealth, initKeysUI, renderKeysTab } from "./features/keys.js";
import { initAndRenderMake, initRoutineControls, renderTasksRoutinesList } from "./features/make-studio.js";
import { initNavigationBindings, switchMode } from "./features/navigation.js";
import { initPacksUI, renderPacksList } from "./features/packs.js";
import { initSearchUI, openProjectTutorWithSeed, renderDocSearch } from "./features/search.js";
import { renderCalcPane } from "./features/studio-calc.js";
import { initStudioSideEffects, renderFlashcardsPane, renderStudioStats, renderSubInfo } from "./features/studio-flashcards.js";
import { renderQuizPane, switchStudioSubMode } from "./features/studio-quiz.js";
import {
  initAuthWorkspaceModalListeners,
  initBrowserTakeoverModalListeners,
} from "./features/takeover-nodes.js";
import { executeThreadTurn, initTutorBindings, renderTutorAll, resumePendingBackgroundJobs } from "./features/tutor-chat.js";
import { refreshEdgeAuthStatus } from "./features/tutor-edge.js";
import { enterMcpTab, loadMcpConnectors } from "./features/tutor-mcp.js";
import { renderPlaygroundView } from "./features/playground.js";
import {
  loadProjectThreads,
  refreshSeedArtifactsFromData,
  replaceThreadInCache,
  saveProjectThreads,
  updateTopbarAuthBadge,
} from "./features/tutor-storage.js";
import {
  getClientFocusState,
  initInspectorToggleBindings,
  refreshTasksData,
  renderBoundaryProactiveNudge,
  renderHomePriorityDeck,
  scheduleBoundaryProactiveCheck,
} from "./features/tasks.js";

function focusThreadAndApproval(threadId = "", approvalId = ""): void {
  const threads = loadProjectThreads();
  let targetId = threadId;
  if (!targetId && approvalId) {
    const match = threads.find(
      (t: any) =>
        t.pendingApproval?.approvalId === approvalId ||
        t.clarification?.pendingToolAction?.approvalId === approvalId
    );
    if (match) targetId = match.id;
  }
  if (targetId && threads.some((t: any) => t.id === targetId)) {
    saveProjectThreads(threads, targetId);
  }
  if (approvalId) appState.focusedApprovalId = approvalId;
  switchMode("home", "", false);
  renderTutorAll();
  setTimeout(() => {
    const el = domEl("tutorWaitSteerBanner");
    if (el && !el.classList.contains("hidden")) {
      el.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }
  }, 60);
}

function wirePwaControls(): void {
  if (typeof window === "undefined") return;
  const offlineFlag = domEl("pwaOfflineFlag");
  const syncOnlineState = () => {
    offlineFlag?.classList.toggle("hidden", navigator.onLine !== false);
  };
  window.addEventListener("online", syncOnlineState);
  window.addEventListener("offline", syncOnlineState);
  syncOnlineState();

  if ("serviceWorker" in navigator && !(window as any).__aiKbSwListenerBound) {
    (window as any).__aiKbSwListenerBound = true;
    navigator.serviceWorker.addEventListener("message", (evt: MessageEvent) => {
      const msg: any = evt?.data || {};
      if (msg.type === "duet_navigate") {
        focusThreadAndApproval(String(msg.threadId || ""), String(msg.focusApproval || ""));
      } else if (msg.type === "approval_resolved") {
        const threads = loadProjectThreads();
        const target = threads.find(
          (t: any) =>
            (msg.threadId && t.id === msg.threadId) ||
            (msg.jobId && t.bgJobId === msg.jobId) ||
            (msg.approvalId && t.pendingApproval?.approvalId === msg.approvalId)
        );
        if (target) {
          target.pendingApproval = null;
          target.clarification = null;
          target.status = msg.status === "running" ? "running" : "idle";
          replaceThreadInCache(target);
        }
        appState.focusedApprovalId = "";
        renderTutorAll();
        renderHomePriorityDeck();
      }
    });
  }
}

export function bootstrapApp(): void {
  if (typeof document === "undefined") return;
  if (window.__aiKbBooted) return;
  window.__aiKbBooted = true;

  initThemeToggle();

  registerFeatureHooks({
    refreshLiveCoachVisibility,
    renderJourney,
    renderSemantic,
    renderKeysTab,
    initAndRenderMake,
    initPacksUI,
    renderPacksList,
    renderDocSearch,
    renderFlashcardsPane,
    renderStudioStats,
    renderQuizPane,
    switchStudioSubMode,
    renderCalcPane,
    getClientFocusState,
    refreshTasksData,
    renderBoundaryProactiveNudge,
    scheduleBoundaryProactiveCheck,
    renderTutorAll,
    enterMcpTab,
    renderPlaygroundView,
    renderTasksRoutinesList,
    openProjectTutorWithSeed,
    executeThreadTurn,
    loadMcpConnectors,
  });

  refreshSeedArtifactsFromData();
  initNavigationBindings();
  initDomainPackUi();
  initPacksUI();
  initStudioSideEffects();
  initSearchUI();
  initAudioAndSpeakingUI();
  initKeysUI();
  initAuthWorkspaceModalListeners();
  initBrowserTakeoverModalListeners();
  initRoutineControls();
  initInspectorToggleBindings();
  initTutorBindings();

  bindMorningBriefPanelEvents("home");
  wirePwaControls();
  renderSubInfo();
  updateTopbarAuthBadge();

  window.renderAllModes = () => {
    switchMode(appState.activeMode || "home", "", false);
  };

  domEl("quickStudioBtn")?.addEventListener("click", () => {
    if (getPackFunctionScope(getActiveDomainPack()).isCodePack) {
      switchMode("home");
      domEl("tutorSlashCodeBtn")?.click();
    } else {
      switchMode("studio");
    }
  });

  window.addEventListener("hashchange", () => {
    const nextHash = window.location.hash.replace(/^#/, "") || "home";
    if (nextHash !== appState.activeMode) {
      switchMode(nextHash, "", false);
    }
  });

  const qs = new URLSearchParams(window.location.search || "");
  const queryMode = String(qs.get("mode") || "").trim().toLowerCase();
  const queryThread = String(qs.get("thread") || "").trim();
  const queryFocusApproval = String(qs.get("focusApproval") || "").trim();
  const hash = window.location.hash.replace(/^#/, "");
  const initialMode = queryMode || hash || "home";
  if (queryThread || queryFocusApproval) {
    focusThreadAndApproval(queryThread, queryFocusApproval);
    if (initialMode !== "home") switchMode(initialMode, "", false);
  } else {
    switchMode(initialMode, "", false);
  }

  void checkServerProjectHealth();
  void resumePendingBackgroundJobs({ forcePollNow: true });
  void refreshEdgeAuthStatus().then(authState => {
    if (authState?.authenticated || authState?.needsBootstrap) {
      if (!authState?.authenticated) {
        void loadMcpConnectors({ quiet: true });
      }
      void refreshWorkspaceMorningBrief({ syncDigest: false });
    } else {
      renderMorningBriefCard("home");
    }
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrapApp);
  } else {
    bootstrapApp();
  }
}
