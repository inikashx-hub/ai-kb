import {
  BROWSER_EXA_KEY_STORAGE_KEY,
  BROWSER_KEYS_STORAGE_KEY,
  BROWSER_TAVILY_KEY_STORAGE_KEY,
  buildBrowserAttemptSequence,
  maskApiKey,
  parseBrowserApiKeys,
} from "../../research/studio/browser-keys.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import {
  appState,
  browserDisabledKeyCooldowns,
  browserOverloadedFallbacks,
  browserPairCooldowns,
  browserUnavailableModels,
  getActiveDomainPack,
  safeDel,
  safeGet,
  safeSet,
} from "../core/state.js";
import { getDomainPackChromeCopy } from "../../research/studio/domain-packs.js";
import { domEl, resolveSiteUrl } from "../core/helpers.js";
import { backNavState, switchMode } from "./navigation.js";
import { edgeAuthHeaders } from "./tutor-storage.js";

export function loadBrowserKeyPool(): string[] {
  const raw = safeGet(BROWSER_KEYS_STORAGE_KEY, "");
  return parseBrowserApiKeys(raw);
}

export function saveBrowserKeyPool(keys: string[]): string[] {
  const clean = Array.isArray(keys) ? parseBrowserApiKeys(keys.join("\n")) : [];
  if (!clean.length) {
    safeDel(BROWSER_KEYS_STORAGE_KEY);
    return [];
  }
  safeSet(BROWSER_KEYS_STORAGE_KEY, clean.join("\n"));
  return clean;
}

export function loadBrowserTavilyKey(): string {
  return String(safeGet(BROWSER_TAVILY_KEY_STORAGE_KEY, "") || "").replace(/[\r\n]/g, "").trim();
}

export function loadBrowserExaKey(): string {
  return String(safeGet(BROWSER_EXA_KEY_STORAGE_KEY, "") || "").replace(/[\r\n]/g, "").trim();
}

export function saveBrowserSearchKeys(tavilyKey: string, exaKey: string): { tavily: string; exa: string } {
  const cleanTavily = String(tavilyKey || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
  const cleanExa = String(exaKey || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
  if (cleanTavily) safeSet(BROWSER_TAVILY_KEY_STORAGE_KEY, cleanTavily);
  else safeDel(BROWSER_TAVILY_KEY_STORAGE_KEY);
  if (cleanExa) safeSet(BROWSER_EXA_KEY_STORAGE_KEY, cleanExa);
  else safeDel(BROWSER_EXA_KEY_STORAGE_KEY);
  return { tavily: cleanTavily, exa: cleanExa };
}

export function searchProviderKeyHeaders(baseHeaders: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = { ...(baseHeaders || {}) };
  const tv = loadBrowserTavilyKey();
  const ex = loadBrowserExaKey();
  if (tv) out["X-Tavily-Api-Key"] = tv;
  if (ex) out["X-Exa-Api-Key"] = ex;
  return out;
}

export function getBrowserCooldownState(keys: string[] = loadBrowserKeyPool()): {
  skippedModels: Set<string>;
  cooldownPairs: Set<string>;
  disabledKeys: Set<number>;
} {
  const now = Date.now();
  const skippedModels = new Set<string>();
  for (const [m, exp] of browserUnavailableModels.entries()) {
    if (exp > now) skippedModels.add(m);
    else browserUnavailableModels.delete(m);
  }
  for (const [m, exp] of browserOverloadedFallbacks.entries()) {
    const expMs = typeof exp === "number" ? exp : Number(exp?.untilMs || 0);
    if (expMs > now) skippedModels.add(m);
    else browserOverloadedFallbacks.delete(m);
  }
  const cooldownPairs = new Set<string>();
  for (const [pair, exp] of browserPairCooldowns.entries()) {
    if (exp > now) cooldownPairs.add(pair);
    else browserPairCooldowns.delete(pair);
  }
  const disabledKeys = new Set<number>();
  const sig = keys.join("|");
  if (appState.browserDisabledPoolSig && appState.browserDisabledPoolSig !== sig) {
    browserDisabledKeyCooldowns.clear();
  }
  appState.browserDisabledPoolSig = sig;
  for (const [idxStr, info] of browserDisabledKeyCooldowns.entries()) {
    const idx = Number(idxStr);
    const exp = typeof info === "number" ? info : Number(info?.untilMs || 0);
    if (exp > now && idx >= 0 && idx < keys.length) disabledKeys.add(idx);
    else browserDisabledKeyCooldowns.delete(idxStr);
  }
  return { skippedModels, cooldownPairs, disabledKeys };
}

export function getOrderedBrowserKeyEntries(
  keys: string[] = loadBrowserKeyPool()
): Array<{ idx: number; apiKey: string; model: string }> {
  const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
  if (!list.length) return [];
  const { skippedModels, cooldownPairs, disabledKeys } = getBrowserCooldownState(list);
  const seq = buildBrowserAttemptSequence({
    keys: list,
    preferredKeyIndex: appState.browserPreferredKeyIndex || 0,
    skippedModels,
    cooldownPairs,
    disabledKeys,
  });
  const seenIdx = new Set<number>();
  const ordered: Array<{ idx: number; apiKey: string; model: string }> = [];
  for (const step of seq) {
    if (!seenIdx.has(step.idx)) {
      seenIdx.add(step.idx);
      ordered.push({ idx: step.idx, apiKey: step.apiKey, model: step.model });
    }
  }
  if (!ordered.length) {
    return list.map((apiKey, idx) => ({ idx, apiKey, model: "gemini-helium" }));
  }
  return ordered;
}

export function resetBrowserKeyRotation(): void {
  appState.browserPreferredKeyIndex = 0;
  browserUnavailableModels.clear();
  browserOverloadedFallbacks.clear();
  browserPairCooldowns.clear();
  browserDisabledKeyCooldowns.clear();
}

export function renderKeysTab(): void {
  const keys = loadBrowserKeyPool();
  const countTag = domEl("keysPoolCountTag");
  const nextTag = domEl("keysActiveNextTag");
  const listEl = domEl("browserKeysList");
  const input = domEl("browserKeysInput") as HTMLTextAreaElement | null;
  const { disabledKeys } = getBrowserCooldownState(keys);

  if (countTag) countTag.textContent = `${keys.length} saved`;
  if (input && document.activeElement !== input) {
    input.value = keys.join("\n");
  }
  const ordered = getOrderedBrowserKeyEntries(keys);
  if (nextTag) {
    nextTag.textContent = ordered.length
      ? `Next key: #${ordered[0].idx + 1} (${maskApiKey(ordered[0].apiKey)})`
      : "Next key: —";
  }
  if (listEl) {
    if (!keys.length) {
      listEl.innerHTML = `<div class="meta">No browser Gemini API keys saved. Server AI fallback is used when available.</div>`;
      return;
    }
    const pref = Number(appState.browserPreferredKeyIndex || 0) % keys.length;
    listEl.innerHTML = keys
      .map((k, idx) => {
        const disabled = disabledKeys.has(idx);
        const isPref = idx === pref && !disabled;
        const badge = disabled ? "Cooldown" : isPref ? "Primary" : "Standby";
        const tone = disabled ? "warn" : isPref ? "ok" : "";
        return `
          <div class="key-vault-item">
            <div class="key-vault-item-main">
              <strong>Key #${idx + 1}</strong>
              <code class="inline-code tabular">${escapeHtml(maskApiKey(k))}</code>
              <span class="meta-tag ${tone}">${badge}</span>
            </div>
            <div class="btns">
              <button type="button" class="batch-btn" data-key-primary="${idx}">Use Next</button>
              <button type="button" class="rec-btn" data-key-del="${idx}">Remove</button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("button[data-key-primary]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.browserPreferredKeyIndex = Number(btn.dataset.keyPrimary || 0);
        renderKeysTab();
      });
    });
    listEl.querySelectorAll("button[data-key-del]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.keyDel);
        const next = keys.filter((_, i) => i !== idx);
        saveBrowserKeyPool(next);
        if ((appState.browserPreferredKeyIndex || 0) >= next.length) {
          appState.browserPreferredKeyIndex = 0;
        }
        renderKeysTab();
      });
    });
  }
  renderSearchProviderKeysStatus();
}

function renderSearchProviderKeysStatus(): void {
  const health = appState.serverProjectHealth || {};
  const tvLocal = loadBrowserTavilyKey();
  const exLocal = loadBrowserExaKey();
  const tvTag = domEl("tavilyStatusTag");
  const exTag = domEl("exaStatusTag");
  const tvInput = domEl("browserTavilyKeyInput") as HTMLInputElement | null;
  const exInput = domEl("browserExaKeyInput") as HTMLInputElement | null;

  if (tvInput && document.activeElement !== tvInput) tvInput.value = tvLocal;
  if (exInput && document.activeElement !== exInput) exInput.value = exLocal;

  if (tvTag) {
    const active = Boolean(tvLocal || health.tavilyConfigured);
    tvTag.textContent = tvLocal
      ? `Tavily: Browser (${maskApiKey(tvLocal)})`
      : health.tavilyConfigured
        ? "Tavily: Server ready"
        : "Tavily: Not set";
    tvTag.className = `meta-tag ${active ? "ok" : "warn"}`;
  }
  if (exTag) {
    const active = Boolean(exLocal || health.exaConfigured);
    exTag.textContent = exLocal
      ? `Exa: Browser (${maskApiKey(exLocal)})`
      : health.exaConfigured
        ? "Exa: Server ready"
        : "Exa: Not set";
    exTag.className = `meta-tag ${active ? "ok" : "warn"}`;
  }
}

export async function checkServerProjectHealth(): Promise<any> {
  const statusEl = domEl("tutorStatusSummary");
  try {
    const resp = await fetch(resolveSiteUrl("api/project/health"), {
      headers: edgeAuthHeaders(),
      credentials: "same-origin",
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      const serverAiAvailable = Boolean(data.serverAiAvailable ?? data.geminiConfigured);
      appState.serverProjectHealth = {
        ...appState.serverProjectHealth,
        ...data,
        serverAiAvailable,
        backgroundJobsAvailable: Boolean(data.backgroundJobsAvailable ?? serverAiAvailable),
        checked: true,
      };
      if (statusEl) {
        const copy = getDomainPackChromeCopy(getActiveDomainPack());
        const bCount = loadBrowserKeyPool().length;
        const modeParts: string[] = [];
        modeParts.push(
          serverAiAvailable
            ? data.keyCount
              ? `Server AI ready (${data.keyCount} ${data.keyCount === 1 ? "key" : "keys"})`
              : "Server AI ready"
            : bCount > 0
              ? `${copy.statusKeysPrefix} · ${bCount} key${bCount === 1 ? "" : "s"} saved`
              : copy.statusReadyLabel
        );
        if (data.postgresEnabled) modeParts.push("Postgres synced");
        statusEl.textContent = modeParts.join(" · ");
      }
      renderSearchProviderKeysStatus();
      return appState.serverProjectHealth;
    }
  } catch {}
  appState.serverProjectHealth = {
    ...appState.serverProjectHealth,
    checked: true,
    serverAiAvailable: false,
  };
  if (statusEl) {
    const copy = getDomainPackChromeCopy(getActiveDomainPack());
    const bCount = loadBrowserKeyPool().length;
    statusEl.textContent = bCount
      ? `${copy.statusKeysPrefix} · ${bCount} key${bCount === 1 ? "" : "s"} saved`
      : copy.statusOfflineLabel;
  }
  return appState.serverProjectHealth;
}

export function initKeysUI(): void {
  if (typeof document === "undefined") return;
  const saveBtn = domEl("saveBrowserKeysBtn");
  const resetBtn = domEl("resetKeyRotationBtn");
  const clearBtn = domEl("clearBrowserKeysBtn");
  const maskBtn = domEl("toggleKeysMaskBtn");
  const backBtn = domEl("keysBackNavBtn");
  const statusEl = domEl("keysStatusMsg");
  const input = domEl("browserKeysInput") as HTMLTextAreaElement | null;

  const setMsg = (msg: string) => {
    if (statusEl) statusEl.textContent = msg;
  };

  if (saveBtn && !saveBtn.dataset.bound) {
    saveBtn.dataset.bound = "1";
    saveBtn.addEventListener("click", () => {
      const parsed = parseBrowserApiKeys(input?.value || "");
      saveBrowserKeyPool(parsed);
      resetBrowserKeyRotation();
      renderKeysTab();
      setMsg(parsed.length ? `Saved ${parsed.length} key(s) in browser localStorage.` : "Cleared key list.");
    });
  }
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "1";
    resetBtn.addEventListener("click", () => {
      resetBrowserKeyRotation();
      renderKeysTab();
      setMsg("Reset key rotation pointer and model cooldowns.");
    });
  }
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "1";
    clearBtn.addEventListener("click", () => {
      saveBrowserKeyPool([]);
      if (input) input.value = "";
      resetBrowserKeyRotation();
      renderKeysTab();
      setMsg("Cleared all browser Gemini API keys.");
    });
  }
  if (maskBtn && input && !maskBtn.dataset.bound) {
    maskBtn.dataset.bound = "1";
    const syncMaskBtn = () => {
      const masked = input.classList.contains("masked");
      maskBtn.textContent = masked ? "Show Keys" : "Hide Keys";
      maskBtn.setAttribute("aria-label", masked ? "Reveal API keys" : "Hide API keys");
      maskBtn.setAttribute("aria-pressed", String(!masked));
    };
    syncMaskBtn();
    maskBtn.addEventListener("click", () => {
      input.classList.toggle("masked");
      syncMaskBtn();
    });
  }
  if (backBtn && !backBtn.dataset.bound) {
    backBtn.dataset.bound = "1";
    backBtn.addEventListener("click", () => {
      const target = backNavState.keysBackTo || "audio";
      backNavState.keysBackTo = "";
      switchMode(target);
    });
  }

  const saveSearchBtn = domEl("saveSearchKeysBtn");
  const clearSearchBtn = domEl("clearSearchKeysBtn");
  const maskSearchBtn = domEl("toggleSearchKeysMaskBtn");
  const tvInput = domEl("browserTavilyKeyInput") as HTMLInputElement | null;
  const exInput = domEl("browserExaKeyInput") as HTMLInputElement | null;
  const searchStatusEl = domEl("searchKeysStatusMsg");
  const setSearchMsg = (msg: string) => {
    if (searchStatusEl) searchStatusEl.textContent = msg;
  };
  if (saveSearchBtn && !saveSearchBtn.dataset.bound) {
    saveSearchBtn.dataset.bound = "1";
    saveSearchBtn.addEventListener("click", () => {
      const saved = saveBrowserSearchKeys(tvInput?.value || "", exInput?.value || "");
      renderSearchProviderKeysStatus();
      const parts: string[] = [];
      if (saved.tavily) parts.push("Tavily");
      if (saved.exa) parts.push("Exa");
      setSearchMsg(
        parts.length
          ? `Saved ${parts.join(" + ")} key(s) in browser localStorage.`
          : "No browser search keys saved (server env keys will be used if configured)."
      );
    });
  }
  if (clearSearchBtn && !clearSearchBtn.dataset.bound) {
    clearSearchBtn.dataset.bound = "1";
    clearSearchBtn.addEventListener("click", () => {
      saveBrowserSearchKeys("", "");
      if (tvInput) tvInput.value = "";
      if (exInput) exInput.value = "";
      renderSearchProviderKeysStatus();
      setSearchMsg("Cleared browser Tavily and Exa keys.");
    });
  }
  if (maskSearchBtn && !maskSearchBtn.dataset.bound) {
    maskSearchBtn.dataset.bound = "1";
    maskSearchBtn.setAttribute("aria-label", "Reveal search API keys");
    maskSearchBtn.setAttribute("aria-pressed", "false");
    maskSearchBtn.addEventListener("click", () => {
      const reveal = (tvInput?.type || "password") === "password";
      if (tvInput) tvInput.type = reveal ? "text" : "password";
      if (exInput) exInput.type = reveal ? "text" : "password";
      maskSearchBtn.textContent = reveal ? "Hide Search Keys" : "Show Search Keys";
      maskSearchBtn.setAttribute("aria-label", reveal ? "Hide search API keys" : "Reveal search API keys");
      maskSearchBtn.setAttribute("aria-pressed", String(reveal));
    });
  }
  renderKeysTab();
}
