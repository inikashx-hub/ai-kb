import { escapeHtml } from "../../lib/studio-core.mjs";
import { appState } from "../core/state.js";
import { domEl, resolveSiteUrl, setBannerNotice } from "../core/helpers.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getUnifiedEdgeEndpoints,
  saveEdgeRelayUrl,
  loadEdgeRelayUrl,
} from "./tutor-storage.js";
import {
  connectEdgeWs,
  lockEdgeWorkspaceSession,
  refreshEdgeAuthStatus,
  syncEdgeWorkspaceState,
} from "./tutor-edge.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import {
  bindOnePasswordEntry,
  browseOnePasswordItems,
  refreshCredentialVaultPanel,
  refreshWorkspaceMorningBrief,
  refreshWorkspaceOauthStatus,
  renderWorkspaceAccountsPanel,
  saveLocalVaultCredential,
  toggleCredentialVaultForm,
} from "./google-workspace.js";

function setAuthModalNotice(msg: string, tone = "info"): void {
  setBannerNotice("authModalNotice", msg, tone);
}

function setTakeoverStatus(msg: string, tone = "info"): void {
  setBannerNotice("takeoverModalStatus", msg, tone);
}

export function renderAuthModalSections(): void {
  const st: any = appState.edgeAuthState || {};
  const bootSec = domEl("authBootstrapSection");
  const loginSec = domEl("authLoginSection");
  const sesSec = domEl("authSessionSection");
  const statusLine = domEl("authModalStatusLine");
  const sesDetail = domEl("authSessionDetail");
  const rtBadge = domEl("containerRuntimeBadge");
  const rtLine = domEl("containerRuntimeStatusLine");

  const needsBoot = Boolean(st.needsBootstrap);
  const authed = Boolean(st.authenticated || appState.edgeWorkspaceUnlocked);

  if (bootSec) bootSec.classList.toggle("hidden", authed || !needsBoot);
  if (loginSec) loginSec.classList.toggle("hidden", authed || needsBoot);
  if (sesSec) sesSec.classList.toggle("hidden", !authed);

  if (statusLine) {
    statusLine.textContent = authed
      ? `Unlocked (${st.runtime || "express"}) · Rev ${appState.edgeRevision || 0}`
      : needsBoot
        ? "First-time setup · Claim workspace passcode"
        : "Workspace locked · Enter passcode or passkey";
  }
  if (sesDetail) {
    sesDetail.textContent = `Method: ${st.method || "cookie"} · Passkeys: ${st.passkeyCount || 0}`;
  }

  const health: any = appState.serverProjectHealth || {};
  if (rtBadge && rtLine) {
    const tier = health.isolationTier || health.sandboxMode || "checking";
    rtBadge.textContent = String(tier).toUpperCase();
    rtLine.textContent = `Chromium: ${health.chromiumReady ? "Ready" : "Unavailable"} · Sandbox: ${tier} · Network: ${health.defaultNetworkPolicy || "offline"}`;
  }

  const workerUrlInp = domEl("authWorkerUrlInput") as HTMLInputElement | null;
  if (workerUrlInp && document.activeElement !== workerUrlInp) {
    workerUrlInp.value = loadEdgeRelayUrl();
  }

  renderWorkspaceAccountsPanel();
  if (authed) {
    void refreshCredentialVaultPanel({ quiet: true });
  }
}

export async function openAuthWorkspaceModal(): Promise<void> {
  appState.authModalOpen = true;
  domEl("authWorkspaceModal")?.classList.remove("hidden");
  domEl("topbarAuthBtn")?.setAttribute("aria-expanded", "true");
  const authSt = await refreshEdgeAuthStatus();
  if (authSt?.authenticated || authSt?.needsBootstrap || appState.edgeWorkspaceUnlocked) {
    await refreshWorkspaceOauthStatus();
  }
  renderAuthModalSections();
}

export function closeAuthWorkspaceModal(): void {
  appState.authModalOpen = false;
  domEl("authWorkspaceModal")?.classList.add("hidden");
  domEl("topbarAuthBtn")?.setAttribute("aria-expanded", "false");
}

let activeTakeoverSessionId = "";

export async function refreshBrowserTakeoverState(sessionId?: string): Promise<void> {
  const targetId = sessionId || activeTakeoverSessionId;
  const metaEl = domEl("takeoverMetaLine");
  const urlEl = domEl("takeoverUrlLine");
  const badgeEl = domEl("takeoverStreamStatusBadge");
  const targetsEl = domEl("takeoverTargetsList");
  const countEl = domEl("takeoverTargetCount");
  const selEl = domEl("takeoverTargetSelect") as HTMLSelectElement | null;
  const imgEl = domEl("takeoverPreviewImg") as HTMLImageElement | null;
  const emptyEl = domEl("takeoverPreviewEmpty");

  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const url = targetId ? endpoints.browserTakeoverUrl(encodeURIComponent(targetId)) : endpoints.browserTakeoverUrl("");
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (!resp.ok) {
      if (metaEl) metaEl.textContent = "No active remote browser session.";
      return;
    }
    const data = await resp.json().catch(() => ({}));
    const session = data?.session || (Array.isArray(data?.sessions) ? data.sessions[0] : null);
    if (!session) {
      if (metaEl) metaEl.textContent = "No parked browser sessions in this workspace.";
      if (badgeEl) badgeEl.textContent = "IDLE";
      return;
    }
    activeTakeoverSessionId = session.sessionId || session.id || "";
    if (metaEl) metaEl.textContent = `Session ${activeTakeoverSessionId} · Controller: ${session.controller || "human"}`;
    if (urlEl) urlEl.textContent = session.url || "about:blank";
    if (badgeEl) badgeEl.textContent = session.status === "paused" || session.controller === "human" ? "LIVE CONTROL" : "ACTIVE";
    if (imgEl && session.screenshotDataUrl) {
      imgEl.src = session.screenshotDataUrl;
      imgEl.classList.remove("hidden");
      emptyEl?.classList.add("hidden");
    }
    const targets = Array.isArray(session.targets) ? session.targets : [];
    if (countEl) countEl.textContent = `${targets.length} target(s)`;
    if (selEl) {
      selEl.innerHTML = targets.length
        ? targets.map((t: any, i: number) => `<option value="${escapeHtml(t.somId ?? i)}">${escapeHtml(t.label || t.role || `Element ${i + 1}`)}</option>`).join("")
        : `<option value="">Active Focused Element</option>`;
    }
    if (targetsEl) {
      targetsEl.innerHTML = targets.length
        ? targets
            .slice(0, 18)
            .map(
              (t: any, i: number) =>
                `<button type="button" class="batch-btn" data-tk-som="${escapeHtml(t.somId ?? i)}">[${i + 1}] ${escapeHtml(t.label || t.role || "Target")}</button>`
            )
            .join("")
        : `<div class="meta">No Set-of-Mark interactive elements extracted yet.</div>`;
    }
  } catch (err: any) {
    setTakeoverStatus(err?.message || "Failed to inspect browser takeover session", "err");
  }
}

export async function openBrowserTakeoverModal(sessionId = ""): Promise<void> {
  if (sessionId) activeTakeoverSessionId = sessionId;
  domEl("browserTakeoverModal")?.classList.remove("hidden");
  await refreshBrowserTakeoverState(sessionId);
}

export function initAuthWorkspaceModalListeners(): void {
  if (typeof document === "undefined") return;
  domEl("topbarAuthBtn")?.addEventListener("click", () => void openAuthWorkspaceModal());
  domEl("tutorOpenAuthModalBtn")?.addEventListener("click", () => void openAuthWorkspaceModal());
  domEl("authModalCloseBtn")?.addEventListener("click", closeAuthWorkspaceModal);

  domEl("authBootSubmitBtn")?.addEventListener("click", async () => {
    const p1 = String((domEl("authBootPasscodeInput") as HTMLInputElement | null)?.value || "");
    const p2 = String((domEl("authBootConfirmInput") as HTMLInputElement | null)?.value || "");
    if (p1.length < 6 || p1 !== p2) {
      setAuthModalNotice("Passcode must be at least 6 characters and match.", "err");
      return;
    }
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.authBootstrapUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ passcode: p1, label: "Browser" }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => ({}));
    if (!resp?.ok) {
      setAuthModalNotice(data?.error || "Passcode bootstrap failed.", "err");
      return;
    }
    appState.edgeWorkspaceUnlocked = true;
    appState.mcpLoadError = "";
    setAuthModalNotice("Passcode created & signed in.", "ok");
    await refreshEdgeAuthStatus();
    await getFeatureHooks().loadMcpConnectors({ quiet: true });
    renderAuthModalSections();
    connectEdgeWs();
  });

  domEl("authLoginSubmitBtn")?.addEventListener("click", async () => {
    const p = String((domEl("authLoginPasscodeInput") as HTMLInputElement | null)?.value || "");
    if (!p) return;
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.authLoginUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ passcode: p }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => ({}));
    if (!resp?.ok) {
      setAuthModalNotice(data?.error || "Invalid passcode.", "err");
      return;
    }
    appState.edgeWorkspaceUnlocked = true;
    appState.mcpLoadError = "";
    setAuthModalNotice("Signed in.", "ok");
    await refreshEdgeAuthStatus();
    await getFeatureHooks().loadMcpConnectors({ quiet: true });
    renderAuthModalSections();
    void syncEdgeWorkspaceState({ pullOnly: true, quiet: true });
  });

  domEl("authSignOutBtn")?.addEventListener("click", async () => {
    await lockEdgeWorkspaceSession();
    renderAuthModalSections();
    setAuthModalNotice("Signed out.", "info");
  });

  domEl("authSyncNowBtn")?.addEventListener("click", async () => {
    const ok = await syncEdgeWorkspaceState({ quiet: true });
    setAuthModalNotice(ok ? "Workspace synced." : "Sync unavailable.", ok ? "ok" : "err");
  });

  domEl("wsSyncBriefModalBtn")?.addEventListener("click", () => {
    void refreshWorkspaceMorningBrief({ syncDigest: true });
  });

  domEl("authSaveWorkerUrlBtn")?.addEventListener("click", () => {
    const val = String((domEl("authWorkerUrlInput") as HTMLInputElement | null)?.value || "");
    const out = saveEdgeRelayUrl(val);
    setAuthModalNotice(out.ok ? "Edge Worker URL updated." : out.error || "Invalid URL", out.ok ? "ok" : "err");
  });
  domEl("authClearWorkerUrlBtn")?.addEventListener("click", () => {
    saveEdgeRelayUrl("");
    const inp = domEl("authWorkerUrlInput") as HTMLInputElement | null;
    if (inp) inp.value = "";
    setAuthModalNotice("Edge relay cleared (using Express).", "info");
  });

  // Credential Vault listeners
  domEl("credVaultToggleFormBtn")?.addEventListener("click", () => toggleCredentialVaultForm());
  domEl("credCancelBtn")?.addEventListener("click", () => toggleCredentialVaultForm(false));
  domEl("credVaultRefreshBtn")?.addEventListener("click", () => void refreshCredentialVaultPanel({ quiet: false }));
  domEl("credVaultAddForm")?.addEventListener("submit", (e: Event) => {
    e.preventDefault();
    void saveLocalVaultCredential();
  });
  domEl("credOpBrowseBtn")?.addEventListener("click", () => void browseOnePasswordItems());
  domEl("credOpBindBtn")?.addEventListener("click", () => void bindOnePasswordEntry());

  // Companion Node Lease
  domEl("nodePairBtn")?.addEventListener("click", async () => {
    const name = String((domEl("nodePairNameInput") as HTMLInputElement | null)?.value || "Study Workstation").trim();
    const platform = String((domEl("nodePairPlatformSelect") as HTMLSelectElement | null)?.value || "linux");
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.nodePairUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name, platform }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => ({}));
    const line = domEl("nodeLeaseStatusLine");
    if (resp?.ok && line) {
      line.textContent = `Paired: ${name} (${platform}) · 18h lease active`;
    } else if (data?.error) {
      const notice = domEl("nodeLeaseNotice");
      if (notice) {
        notice.textContent = data.error;
        notice.classList.remove("hidden");
      }
    }
  });
  domEl("nodeCmdValidateBtn")?.addEventListener("click", async () => {
    const cmd = String((domEl("nodeCmdValidateInput") as HTMLInputElement | null)?.value || "").trim();
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.nodeValidateUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ command: cmd }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => ({}));
    const notice = domEl("nodeLeaseNotice");
    if (notice) {
      notice.textContent = resp?.ok && data?.allowed ? "Command allowed by local companion allowlist." : data?.reason || "Blocked command.";
      notice.classList.remove("hidden");
    }
  });
}

export function initBrowserTakeoverModalListeners(): void {
  if (typeof document === "undefined") return;
  domEl("takeoverCloseBtn")?.addEventListener("click", () => {
    domEl("browserTakeoverModal")?.classList.add("hidden");
  });
  domEl("takeoverRefreshBtn")?.addEventListener("click", () => void refreshBrowserTakeoverState());
  domEl("takeoverHandbackBtn")?.addEventListener("click", async () => {
    if (!activeTakeoverSessionId) return;
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(endpoints.browserTakeoverUrl(`${encodeURIComponent(activeTakeoverSessionId)}/handback`), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({}),
    }).catch(() => {});
    domEl("browserTakeoverModal")?.classList.add("hidden");
  });
  domEl("takeoverTerminateBtn")?.addEventListener("click", async () => {
    if (!activeTakeoverSessionId) {
      domEl("browserTakeoverModal")?.classList.add("hidden");
      return;
    }
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(endpoints.browserTakeoverUrl(encodeURIComponent(activeTakeoverSessionId)), {
      method: "DELETE",
      headers: edgeAuthHeaders(),
    }).catch(() => {});
    activeTakeoverSessionId = "";
    domEl("browserTakeoverModal")?.classList.add("hidden");
  });
  domEl("takeoverSendInputBtn")?.addEventListener("click", async () => {
    if (!activeTakeoverSessionId) return;
    const inp = domEl("takeoverTypeInput") as HTMLInputElement | null;
    const sel = domEl("takeoverTargetSelect") as HTMLSelectElement | null;
    const text = String(inp?.value || "");
    if (!text) return;
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.browserTakeoverUrl(`${encodeURIComponent(activeTakeoverSessionId)}/action`), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        action: "type",
        somId: Number(sel?.value || 0),
        text,
        isPassword: inp?.type === "password",
      }),
    }).catch(() => null);
    if (inp) inp.value = "";
    setTakeoverStatus(resp?.ok ? "Masked input dispatched cleanly." : "Action failed.", resp?.ok ? "ok" : "err");
    await refreshBrowserTakeoverState();
  });
  domEl("takeoverCredForm")?.addEventListener("submit", async (e: Event) => {
    e.preventDefault();
    if (!activeTakeoverSessionId) {
      setTakeoverStatus("No active browser session to receive credentials.", "err");
      return;
    }
    const userInp = domEl("takeoverCredUsername") as HTMLInputElement | null;
    const passInp = domEl("takeoverCredPassword") as HTMLInputElement | null;
    const totpInp = domEl("takeoverCredTotp") as HTMLInputElement | null;
    const urlText = String(domEl("takeoverUrlLine")?.textContent || "").trim();
    let origin = "";
    try {
      const parsed = new URL(urlText);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") origin = parsed.origin;
    } catch {}
    if (!origin) {
      setTakeoverStatus("Cannot submit credentials without a valid target origin.", "err");
      return;
    }
    const username = String(userInp?.value || "");
    const password = String(passInp?.value || "");
    const totp = String(totpInp?.value || "");
    if (!username && !password && !totp) {
      setTakeoverStatus("Enter a username, password, or one-time code.", "err");
      return;
    }
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(
        endpoints.browserTakeoverUrl(`${encodeURIComponent(activeTakeoverSessionId)}/credentials`),
        {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            url: urlText,
            allowedOrigins: [origin],
            username,
            password,
            totp,
            resumeJob: true,
          }),
        }
      ).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (resp?.ok && data?.injected) {
        const fields = Array.isArray(data.fieldsInjected) ? data.fieldsInjected.join(", ") : "credentials";
        setTakeoverStatus(`Injected out-of-band (${fields}); nothing echoed to chat.`, "ok");
        await refreshBrowserTakeoverState();
      } else {
        setTakeoverStatus(String(data?.error || "Credential injection failed."), "err");
      }
    } finally {
      if (userInp) userInp.value = "";
      if (passInp) passInp.value = "";
      if (totpInp) totpInp.value = "";
    }
  });
  let takeoverPrivacyOn = true;
  const privacyBtn = domEl("takeoverPrivacyToggleBtn");
  const privacyBadge = domEl("takeoverPrivacyBadge");
  const syncPrivacyUi = () => {
    if (privacyBtn) {
      privacyBtn.setAttribute("aria-pressed", String(takeoverPrivacyOn));
      privacyBtn.textContent = takeoverPrivacyOn ? "Privacy Shield On" : "Privacy Shield Off";
    }
    if (privacyBadge) {
      privacyBadge.textContent = takeoverPrivacyOn ? "PRIVACY MODE · ACTIVE" : "PRIVACY MODE · OFF";
      privacyBadge.classList.toggle("ok", takeoverPrivacyOn);
      privacyBadge.classList.toggle("warn", !takeoverPrivacyOn);
    }
    domEl("takeoverPreviewFrame")?.classList.toggle("privacy-shield-on", takeoverPrivacyOn);
    if (!takeoverPrivacyOn) {
      domEl("takeoverSensitiveBanner")?.classList.add("hidden");
    }
  };
  syncPrivacyUi();
  privacyBtn?.addEventListener("click", () => {
    takeoverPrivacyOn = !takeoverPrivacyOn;
    syncPrivacyUi();
  });

  const maskBtn = domEl("takeoverMaskToggleBtn");
  if (maskBtn) {
    maskBtn.setAttribute("aria-label", "Reveal masked input");
    maskBtn.setAttribute("aria-pressed", "false");
  }
  maskBtn?.addEventListener("click", () => {
    const inp = domEl("takeoverTypeInput") as HTMLInputElement | null;
    if (!inp || !maskBtn) return;
    const willReveal = inp.type === "password";
    inp.type = willReveal ? "text" : "password";
    maskBtn.textContent = willReveal ? "Hide" : "Show";
    maskBtn.setAttribute("aria-pressed", String(willReveal));
  });
  void resolveSiteUrl;
}
