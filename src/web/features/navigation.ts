import { appState, getActiveDomainPack } from "../core/state.js";
import { getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { domEl, qs, qsa, refreshAllHorizontalScrollFades, syncTutorSheetChrome } from "../core/helpers.js";
import { getFeatureHooks } from "../core/feature-hooks.js";

export function syncTopbarHeightVar(): void {
  if (typeof document === "undefined") return;
  const topbar = qs(".topbar") as HTMLElement | null;
  if (!topbar) return;
  const h = Math.round(topbar.getBoundingClientRect().height || 0);
  if (h > 0) {
    document.documentElement.style.setProperty("--topbar-h", `${h}px`);
  }
}

export function syncResponsiveTabLabels(): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const isMobile = window.innerWidth < 900;
  for (const btn of qsa("#mcpSubTabBar [data-mobile-label]")) {
    const mobileLabel = btn.dataset?.mobileLabel;
    const desktopLabel = btn.dataset?.desktopLabel;
    if (!mobileLabel || !desktopLabel) continue;
    const target = isMobile ? mobileLabel : desktopLabel;
    if (btn.textContent !== target) btn.textContent = target;
  }
}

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
  const hooks = getFeatureHooks();
  const prevMode = appState.activeMode || "home";
  const prevFocus = hooks.getClientFocusState({ activeMode: prevMode });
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
  if (typeof document !== "undefined" && document.body) {
    document.body.dataset.activeMode = m;
  }

  if (pushHistory) {
    if (!appState.navHistory) appState.navHistory = [];
    appState.navHistory.push({ mode: m, sub, time: Date.now() });
    if (appState.navHistory.length > 30) appState.navHistory.shift();
  }

  for (const b of qsa(".mode-btn, .mobile-nav-btn, .nav-more-item[data-mode]")) {
    const dataMode = b.dataset.mode;
    b.classList.toggle("active", dataMode === m);
  }
  const moreMenuModes = new Set(["search", "semantic", "journey", "audio", "keys", "packs"]);
  domEl("navMoreBtn")?.classList.toggle("active", moreMenuModes.has(m));
  domEl("mobileNavMoreBtn")?.classList.toggle("active", moreMenuModes.has(m));

  const sections: Record<string, string> = {
    home: "view-tutor",
    packs: "view-packs",
    studio: "view-studio",
    make: "view-make",
    tasks: "view-tasks",
    mcp: "view-mcp",
    playground: "view-playground",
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
  domEl("navMoreBackdrop")?.classList.add("hidden");
  if (typeof document !== "undefined" && document.body) {
    document.body.classList.remove("nav-more-open");
  }
  domEl("navMoreBtn")?.setAttribute("aria-expanded", "false");
  domEl("mobileNavMoreBtn")?.setAttribute("aria-expanded", "false");
  syncContextBackButtons();

  if (m === "home") {
    hooks.renderTutorAll();
  } else if (m === "packs") {
    hooks.initPacksUI();
    hooks.renderPacksList();
  } else if (m === "studio") {
    hooks.renderStudioStats();
    if (sub === "quiz" || sub === "calc" || sub === "flashcards") {
      hooks.switchStudioSubMode(sub);
    } else if (appState.studioSubMode === "quiz") {
      hooks.renderQuizPane();
    } else if (appState.studioSubMode === "calc") {
      hooks.renderCalcPane();
    } else {
      hooks.renderFlashcardsPane();
    }
  } else if (m === "make") {
    hooks.initAndRenderMake();
  } else if (m === "tasks") {
    void hooks.refreshTasksData();
  } else if (m === "mcp") {
    hooks.enterMcpTab(typeof sub === "string" ? sub : "");
  } else if (m === "playground") {
    hooks.renderPlaygroundView();
  } else if (m === "search") {
    hooks.renderDocSearch();
  } else if (m === "semantic") {
    hooks.renderSemantic();
  } else if (m === "journey") {
    hooks.renderJourney();
  } else if (m === "audio") {
    hooks.refreshLiveCoachVisibility();
  } else if (m === "keys") {
    hooks.renderKeysTab();
  }

  hooks.renderBoundaryProactiveNudge();
  hooks.scheduleBoundaryProactiveCheck({
    kind: m === "home" && ["studio", "audio", "search"].includes(prevMode) ? "mode_return_home" : "",
    prevFocusState: prevFocus,
  });

  syncTopbarHeightVar();
  syncResponsiveTabLabels();
  refreshAllHorizontalScrollFades();
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      syncTopbarHeightVar();
      refreshAllHorizontalScrollFades();
    });
  }
}

export function handleApprovalResolvedEvent(detail: any): void {
  if (!detail) return;
  const evt = new CustomEvent("ai-kb-approval-resolved", { detail });
  if (typeof window !== "undefined") window.dispatchEvent(evt);
}

export function initNavigationBindings(): void {
  if (typeof document === "undefined") return;
  syncTopbarHeightVar();
  syncResponsiveTabLabels();
  refreshAllHorizontalScrollFades();
  if (typeof window !== "undefined" && !(window as any).__aiKbResponsiveSyncBound) {
    (window as any).__aiKbResponsiveSyncBound = true;
    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        syncTopbarHeightVar();
        syncResponsiveTabLabels();
        refreshAllHorizontalScrollFades();
      });
    }, { passive: true });
  }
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
  const moreBackdrop = domEl("navMoreBackdrop");
  const moreCloseBtn = domEl("navMoreCloseBtn");
  const closeNavMoreMenu = (restoreFocus = false) => {
    if (!moreMenu) return;
    moreMenu.classList.add("hidden");
    moreBackdrop?.classList.add("hidden");
    document.body?.classList.remove("nav-more-open");
    moreBtn?.setAttribute("aria-expanded", "false");
    mobMoreBtn?.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      if (window.innerWidth < 900) mobMoreBtn?.focus();
      else moreBtn?.focus();
    }
  };
  const toggleNavMoreMenu = (anchor: HTMLElement | null) => {
    if (!moreMenu) return;
    const willOpen = moreMenu.classList.contains("hidden");
    if (willOpen) {
      moreMenu.scrollTop = 0;
      if (window.innerWidth >= 900 && anchor) {
        const rect = anchor.getBoundingClientRect();
        moreMenu.style.top = `${rect.bottom + 6}px`;
        moreMenu.style.left = `${Math.max(10, Math.min(window.innerWidth - 220, rect.left - 40))}px`;
        moreMenu.style.bottom = "auto";
        moreMenu.style.right = "auto";
      } else {
        moreMenu.style.top = "";
        moreMenu.style.left = "";
        moreMenu.style.bottom = "";
        moreMenu.style.right = "";
      }
      moreMenu.classList.remove("hidden");
      moreBackdrop?.classList.toggle("hidden", window.innerWidth >= 900);
      document.body?.classList.toggle("nav-more-open", window.innerWidth < 900);
      moreBtn?.setAttribute("aria-expanded", "true");
      mobMoreBtn?.setAttribute("aria-expanded", "true");
    } else {
      closeNavMoreMenu(false);
    }
  };
  if (moreMenu && !moreMenu.dataset.bound) {
    moreMenu.dataset.bound = "1";
    moreMenu.addEventListener("click", (e: any) => {
      const btn = e.target?.closest?.("button[data-mode]");
      if (btn?.dataset?.mode) {
        switchMode(btn.dataset.mode);
        return;
      }
      if (e.target?.closest?.("#navOpenInspectorBtn")) {
        closeNavMoreMenu(false);
        appState.advancedInspectorOpen = true;
        domEl("advancedInspectorDrawer")?.classList.remove("hidden");
      }
    });
  }
  if (moreBackdrop && !moreBackdrop.dataset.bound) {
    moreBackdrop.dataset.bound = "1";
    moreBackdrop.addEventListener("click", () => closeNavMoreMenu(false));
  }
  if (moreCloseBtn && !moreCloseBtn.dataset.bound) {
    moreCloseBtn.dataset.bound = "1";
    moreCloseBtn.addEventListener("click", () => closeNavMoreMenu(true));
  }
  if (moreBtn && moreMenu && !moreBtn.dataset.bound) {
    moreBtn.dataset.bound = "1";
    moreBtn.addEventListener("click", (e: Event) => {
      e.stopPropagation();
      toggleNavMoreMenu(moreBtn);
    });
    document.addEventListener("click", (e: any) => {
      if (
        !moreMenu.classList.contains("hidden") &&
        moreWrap &&
        !moreWrap.contains(e.target) &&
        e.target !== mobMoreBtn &&
        !mobMoreBtn?.contains?.(e.target) &&
        !moreMenu.contains(e.target)
      ) {
        closeNavMoreMenu(false);
      }
    });
    document.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Escape" && !moreMenu.classList.contains("hidden")) {
        closeNavMoreMenu(true);
      }
    });
  }
  if (mobMoreBtn && moreMenu && !mobMoreBtn.dataset.bound) {
    mobMoreBtn.dataset.bound = "1";
    mobMoreBtn.addEventListener("click", (e: Event) => {
      e.stopPropagation();
      toggleNavMoreMenu(null);
    });
  }
  domEl("tabFlashcardsBtn")?.addEventListener("click", () => getFeatureHooks().switchStudioSubMode("flashcards"));
  domEl("tabQuizBtn")?.addEventListener("click", () => getFeatureHooks().switchStudioSubMode("quiz"));
  domEl("tabCalcBtn")?.addEventListener("click", () => getFeatureHooks().switchStudioSubMode("calc"));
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
    domEl("tutorRoutingBtn")?.setAttribute("aria-expanded", "false");
    syncTutorSheetChrome();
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
