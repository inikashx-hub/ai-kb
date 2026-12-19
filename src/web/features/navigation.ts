import { appState, getActiveDomainPack } from "../core/state.js";
import { getPackFunctionScope } from "../../lib/coding-session-core.mjs";
import { domEl, qs, qsa } from "../core/helpers.js";
import { refreshLiveCoachVisibility } from "./audio-companion.js";
import { renderJourney, renderSemantic } from "./clusters.js";
import { renderKeysTab } from "./keys.js";
import { initAndRenderMake } from "./make-studio.js";
import { initPacksUI, renderPacksList } from "./packs.js";
import { renderDocSearch } from "./search.js";
import { renderFlashcardsPane, renderStudioStats } from "./studio-flashcards.js";
import { renderQuizPane, switchStudioSubMode } from "./studio-quiz.js";
import { renderCalcPane } from "./studio-calc.js";
import {
  getClientFocusState,
  refreshTasksData,
  renderBoundaryProactiveNudge,
  scheduleBoundaryProactiveCheck,
} from "./tasks.js";
import { renderTutorAll } from "./tutor-chat.js";
import { enterMcpTab } from "./tutor-mcp.js";

export interface BackNavFunction {
  (): void;
  keysBackTo?: string;
  [k: string]: any;
}

export function stopStudioTimers(): void {
  if (appState.quizTimerHandle) {
    clearInterval(appState.quizTimerHandle);
    appState.quizTimerHandle = null;
  }
  if (appState.fcTimerHandle) {
    clearInterval(appState.fcTimerHandle);
    appState.fcTimerHandle = null;
  }
  if (appState.calcFlashTimer) {
    clearTimeout(appState.calcFlashTimer);
    appState.calcFlashTimer = null;
  }
  if (appState.calcTickTimer) {
    clearInterval(appState.calcTickTimer);
    appState.calcTickTimer = null;
  }
}

export function syncContextBackButtons(): void {
  const studioBack = domEl("studioBackNavBtn");
  const keysBack = domEl("keysBackNavBtn");
  if (studioBack) studioBack.classList.toggle("hidden", !backNavState.studioBackTo);
  if (keysBack) keysBack.classList.toggle("hidden", !backNavState.keysBackTo);
  for (const btn of qsa(".context-back-btn")) {
    btn.classList.toggle("hidden", !appState.navHistory || appState.navHistory.length <= 1);
  }
}

export const backNavState: BackNavFunction = Object.assign(
  function backNavState(): void {
    if (appState.navHistory && appState.navHistory.length > 1) {
      appState.navHistory.pop();
      const prev = appState.navHistory[appState.navHistory.length - 1];
      if (prev) {
        switchMode(prev.mode || "home", prev.sub || "", false);
        return;
      }
    }
    switchMode("home", "", false);
  },
  { keysBackTo: "", studioBackTo: "" }
);

export function switchMode(mode: string, sub: any = "", pushHistory = true): void {
  const prevMode = appState.activeMode || "home";
  const prevFocus = getClientFocusState({ activeMode: prevMode });
  let m = String(mode || "home").toLowerCase();
  const activeScope = getPackFunctionScope(getActiveDomainPack());
  if ((m === "studio" && !activeScope.showStudio) || (m === "audio" && !activeScope.showAudioCoach)) {
    m = "home";
  }
  if (sub && typeof sub === "object" && sub.backFrom) {
    if (m === "keys") backNavState.keysBackTo = String(sub.backFrom);
    if (m === "studio") backNavState.studioBackTo = String(sub.backFrom);
  }
  appState.activeMode = m;
  appState.currentMode = m;

  if (pushHistory) {
    if (!appState.navHistory) appState.navHistory = [];
    appState.navHistory.push({ mode: m, sub, time: Date.now() });
    if (appState.navHistory.length > 30) appState.navHistory.shift();
  }

  for (const b of qsa(".mode-btn, .mobile-nav-btn, .nav-more-item[data-mode]")) {
    const dataMode = b.dataset.mode;
    b.classList.toggle("active", dataMode === m);
  }

  const sections: Record<string, string> = {
    home: "view-tutor",
    packs: "view-packs",
    studio: "view-studio",
    make: "view-make",
    tasks: "view-tasks",
    mcp: "view-mcp",
    search: "view-search",
    semantic: "view-semantic",
    journey: "view-journey",
    audio: "view-audio",
    keys: "view-keys",
  };
  for (const [k, id] of Object.entries(sections)) {
    domEl(id)?.classList.toggle("hidden", k !== m);
  }

  if (typeof window !== "undefined" && typeof history !== "undefined") {
    const targetHash = m === "home" ? "" : `#${m}`;
    if (window.location.hash !== targetHash) {
      try {
        history.replaceState(null, "", targetHash || `${window.location.pathname}${window.location.search}`);
      } catch {}
    }
  }

  domEl("navMoreMenu")?.classList.add("hidden");
  domEl("navMoreBtn")?.setAttribute("aria-expanded", "false");
  syncContextBackButtons();

  if (m === "home") {
    renderTutorAll();
  } else if (m === "packs") {
    initPacksUI();
    renderPacksList();
  } else if (m === "studio") {
    renderStudioStats();
    if (sub === "quiz" || sub === "calc" || sub === "flashcards") {
      switchStudioSubMode(sub);
    } else if (appState.studioSubMode === "quiz") {
      renderQuizPane();
    } else if (appState.studioSubMode === "calc") {
      renderCalcPane();
    } else {
      renderFlashcardsPane();
    }
  } else if (m === "make") {
    initAndRenderMake();
  } else if (m === "tasks") {
    void refreshTasksData();
  } else if (m === "mcp") {
    enterMcpTab(typeof sub === "string" ? sub : "");
  } else if (m === "search") {
    renderDocSearch();
  } else if (m === "semantic") {
    renderSemantic();
  } else if (m === "journey") {
    renderJourney();
  } else if (m === "audio") {
    refreshLiveCoachVisibility();
  } else if (m === "keys") {
    renderKeysTab();
  }

  renderBoundaryProactiveNudge();
  scheduleBoundaryProactiveCheck({
    kind: m === "home" && ["studio", "audio", "search"].includes(prevMode) ? "mode_return_home" : "",
    prevFocusState: prevFocus,
  });
}

export function handleApprovalResolvedEvent(detail: any): void {
  if (!detail) return;
  const evt = new CustomEvent("ai-kb-approval-resolved", { detail });
  if (typeof window !== "undefined") window.dispatchEvent(evt);
}

export function initNavigationBindings(): void {
  if (typeof document === "undefined") return;
  const nav = qs(".mode-nav");
  if (nav && !nav.dataset.bound) {
    nav.dataset.bound = "1";
    nav.addEventListener("click", (e: any) => {
      const btn = e.target?.closest?.("button[data-mode]");
      if (btn?.dataset?.mode) switchMode(btn.dataset.mode);
    });
  }
  const mobNav = domEl("mobileBottomNav");
  if (mobNav && !mobNav.dataset.bound) {
    mobNav.dataset.bound = "1";
    mobNav.addEventListener("click", (e: any) => {
      const btn = e.target?.closest?.("button[data-mode]");
      if (btn?.dataset?.mode) switchMode(btn.dataset.mode);
    });
  }
  const moreWrap = domEl("navMoreWrap");
  const moreBtn = domEl("navMoreBtn");
  const mobMoreBtn = domEl("mobileNavMoreBtn");
  const moreMenu = domEl("navMoreMenu");
  if (moreMenu && !moreMenu.dataset.bound) {
    moreMenu.dataset.bound = "1";
    moreMenu.addEventListener("click", (e: any) => {
      const btn = e.target?.closest?.("button[data-mode]");
      if (btn?.dataset?.mode) {
        switchMode(btn.dataset.mode);
        return;
      }
      if (e.target?.closest?.("#navOpenInspectorBtn")) {
        moreMenu.classList.add("hidden");
        appState.advancedInspectorOpen = true;
        domEl("advancedInspectorDrawer")?.classList.remove("hidden");
      }
    });
  }
  if (moreBtn && moreMenu && !moreBtn.dataset.bound) {
    moreBtn.dataset.bound = "1";
    moreBtn.addEventListener("click", (e: Event) => {
      e.stopPropagation();
      const willOpen = moreMenu.classList.contains("hidden");
      if (willOpen) {
        const rect = moreBtn.getBoundingClientRect();
        moreMenu.style.top = `${rect.bottom + 4}px`;
        moreMenu.style.left = `${Math.max(10, Math.min(window.innerWidth - 190, rect.left - 40))}px`;
        moreMenu.style.bottom = "auto";
        moreMenu.style.right = "auto";
      }
      moreMenu.classList.toggle("hidden", !willOpen);
      moreBtn.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e: any) => {
      if (
        moreWrap &&
        !moreWrap.contains(e.target) &&
        e.target !== mobMoreBtn &&
        !moreMenu.contains(e.target)
      ) {
        moreMenu.classList.add("hidden");
        moreBtn.setAttribute("aria-expanded", "false");
      }
    });
  }
  if (mobMoreBtn && moreMenu && !mobMoreBtn.dataset.bound) {
    mobMoreBtn.dataset.bound = "1";
    mobMoreBtn.addEventListener("click", (e: Event) => {
      e.stopPropagation();
      const willOpen = moreMenu.classList.contains("hidden");
      if (willOpen) {
        const rect = mobMoreBtn.getBoundingClientRect();
        moreMenu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        moreMenu.style.right = "12px";
        moreMenu.style.top = "auto";
        moreMenu.style.left = "auto";
      }
      moreMenu.classList.toggle("hidden", !willOpen);
      mobMoreBtn.setAttribute("aria-expanded", String(willOpen));
    });
  }
  domEl("tabFlashcardsBtn")?.addEventListener("click", () => switchStudioSubMode("flashcards"));
  domEl("tabQuizBtn")?.addEventListener("click", () => switchStudioSubMode("quiz"));
  domEl("tabCalcBtn")?.addEventListener("click", () => switchStudioSubMode("calc"));
  domEl("studioBackNavBtn")?.addEventListener("click", () => {
    const target = backNavState.studioBackTo || "journey";
    backNavState.studioBackTo = "";
    switchMode(target);
  });
  domEl("inspectorCloseBtn")?.addEventListener("click", () => {
    appState.advancedInspectorOpen = false;
    domEl("advancedInspectorDrawer")?.classList.add("hidden");
  });
  domEl("tutorOpenMcpTabBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = false;
    domEl("tutorRoutingPopover")?.classList.add("hidden");
    switchMode("mcp");
  });
  domEl("inspectorOpenMcpTabBtn")?.addEventListener("click", () => {
    appState.advancedInspectorOpen = false;
    domEl("advancedInspectorDrawer")?.classList.add("hidden");
    switchMode("mcp");
  });
  domEl("inspectorOpenMcpSecurityBtn")?.addEventListener("click", () => {
    appState.advancedInspectorOpen = false;
    domEl("advancedInspectorDrawer")?.classList.add("hidden");
    switchMode("mcp", "security");
  });
}
