import { appState, getActiveDomainPack } from "./core/state.js";
import { domEl } from "./core/helpers.js";
import { getPackFunctionScope } from "../lib/coding-session-core.mjs";
import { initAudioAndSpeakingUI } from "./features/audio-companion.js";
import { initDomainPackUi } from "./features/domain-packs.js";
import { bindMorningBriefPanelEvents, refreshWorkspaceMorningBrief, renderMorningBriefCard } from "./features/google-workspace.js";
import { checkServerProjectHealth, initKeysUI } from "./features/keys.js";
import { initRoutineControls } from "./features/make-studio.js";
import { initNavigationBindings, switchMode } from "./features/navigation.js";
import { initPacksUI } from "./features/packs.js";
import { initSearchUI } from "./features/search.js";
import { initStudioSideEffects, renderSubInfo } from "./features/studio-flashcards.js";
import {
  initAuthWorkspaceModalListeners,
  initBrowserTakeoverModalListeners,
} from "./features/takeover-nodes.js";
import { initTutorBindings, renderTutorAll } from "./features/tutor-chat.js";
import { refreshEdgeAuthStatus } from "./features/tutor-edge.js";
import { loadMcpConnectors } from "./features/tutor-mcp.js";
import {
  loadProjectThreads,
  refreshSeedArtifactsFromData,
  replaceThreadInCache,
  saveProjectThreads,
  updateTopbarAuthBadge,
} from "./features/tutor-storage.js";
import { renderHomePriorityDeck } from "./features/tasks.js";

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
