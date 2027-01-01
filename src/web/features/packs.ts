import {
  DATA,
  MAX_URLS,
  selectedExtraUrls,
  selectedPacks,
} from "../core/state.js";
import { copyText, domEl } from "../core/helpers.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { switchMode } from "./navigation.js";
import { loadMixIntoPlayground } from "./playground.js";

export function getSelectedUrls(): string[] {
  const urls: string[] = [];
  for (const name of selectedPacks) {
    const p = (DATA.packs || []).find((pack: any) => pack.name === name);
    if (p && Array.isArray(p.urls)) urls.push(...p.urls);
  }
  for (const u of selectedExtraUrls) {
    urls.push(u);
  }
  return Array.from(new Set(urls)).slice(0, MAX_URLS);
}

export function updateMixBar(): void {
  const bar = domEl("mixBar");
  const info = domEl("mixInfo");
  if (!bar || !info) return;
  const urls = getSelectedUrls();
  if (selectedPacks.size > 0 || selectedExtraUrls.size > 0) {
    bar.classList.add("show");
    info.textContent = `${urls.length} / ${MAX_URLS} URLs selected (${selectedPacks.size} pack${selectedPacks.size === 1 ? "" : "s"})`;
  } else {
    bar.classList.remove("show");
    info.textContent = "0 URLs selected";
  }
}

export function renderSubjectTabs(): void {
  getFeatureHooks().renderDocSearch();
}

export function renderPacksList(): void {
  getFeatureHooks().renderDocSearch();
}

export function initPacksUI(): void {
  const clearBtn = domEl("clearMixBtn");
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "1";
    clearBtn.addEventListener("click", () => {
      selectedPacks.clear();
      selectedExtraUrls.clear();
      updateMixBar();
      getFeatureHooks().renderDocSearch();
    });
  }
  const copyBtn = domEl("copyMixBtn");
  if (copyBtn && !copyBtn.dataset.bound) {
    copyBtn.dataset.bound = "1";
    copyBtn.addEventListener("click", () => {
      const urls = getSelectedUrls();
      if (urls.length) void copyText(urls.join("\n"), copyBtn);
    });
  }
  const pgBtn = domEl("openMixPlaygroundBtn");
  if (pgBtn && !pgBtn.dataset.bound) {
    pgBtn.dataset.bound = "1";
    pgBtn.addEventListener("click", () => {
      switchMode("playground");
      loadMixIntoPlayground();
    });
  }
  updateMixBar();
}
