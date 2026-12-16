import { appState } from "./core/state.js";
import { domEl } from "./core/helpers.js";
import { initAudioAndSpeakingUI } from "./features/audio-companion.js";
import { initDomainPackUi } from "./features/domain-packs.js";
import { bindMorningBriefPanelEvents, refreshWorkspaceMorningBrief } from "./features/google-workspace.js";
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
import { initTutorBindings } from "./features/tutor-chat.js";
import { refreshEdgeAuthStatus } from "./features/tutor-edge.js";
import { loadMcpConnectors } from "./features/tutor-mcp.js";
import { refreshSeedArtifactsFromData, updateTopbarAuthBadge } from "./features/tutor-storage.js";

function wirePwaControls(): void {
  if (typeof window === "undefined") return;
  const offlineFlag = domEl("pwaOfflineFlag");
  const syncOnlineState = () => {
    offlineFlag?.classList.toggle("hidden", navigator.onLine !== false);
  };
  window.addEventListener("online", syncOnlineState);
  window.addEventListener("offline", syncOnlineState);
  syncOnlineState();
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

  domEl("quickStudioBtn")?.addEventListener("click", () => switchMode("studio"));

  window.addEventListener("hashchange", () => {
    const nextHash = window.location.hash.replace(/^#/, "") || "home";
    if (nextHash !== appState.activeMode) {
      switchMode(nextHash, "", false);
    }
  });

  const hash = window.location.hash.replace(/^#/, "");
  const initialMode = hash || "home";
  switchMode(initialMode, "", false);

  void checkServerProjectHealth();
  void refreshEdgeAuthStatus();
  void loadMcpConnectors({ quiet: true });
  void refreshWorkspaceMorningBrief({ syncDigest: false });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrapApp);
  } else {
    bootstrapApp();
  }
}
