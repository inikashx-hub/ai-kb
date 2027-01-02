import { escapeHtml } from "../../research/studio/studio-core.js";
import { appState } from "../core/state.js";
import { domEl, resolveSiteUrl, sanitizeSafeUrl, setBannerNotice } from "../core/helpers.js";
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
import {
  base64UrlToUint8Array,
  bufferToBase64Url,
  formatWebAuthnError,
  isEmbeddedBrowserFrame,
} from "./tool-approval-ui.js";

function setAuthModalNotice(msg: string, tone = "info"): void {
  setBannerNotice("authModalNotice", msg, tone);
}

function setBootstrapNotice(msg: string, tone = "info"): void {
  setBannerNotice("authBootstrapNotice", msg, tone);
  if (msg) setAuthModalNotice(msg, tone);
}

function setPasskeyLoginNotice(msg: string, tone = "info"): void {
  setBannerNotice("authPasskeyLoginNotice", msg, tone);
  if (msg) setAuthModalNotice(msg, tone);
}

function setPasskeyRegisterNotice(msg: string, tone = "info"): void {
  setBannerNotice("authPasskeyRegisterNotice", msg, tone);
  if (msg) setAuthModalNotice(msg, tone);
}

function setBackupPasscodeNotice(msg: string, tone = "info"): void {
  setBannerNotice("authSetPasscodeNotice", msg, tone);
  if (msg) setAuthModalNotice(msg, tone);
}

function resolveSafeWebAuthnRpId(serverRpId: unknown): string {
  const host = typeof window !== "undefined" ? String(window.location.hostname || "localhost").toLowerCase() : "localhost";
  const candidate = String(serverRpId || "").trim().toLowerCase();
  if (!candidate) return host;
  if (candidate === host || host.endsWith(`.${candidate}`)) return candidate;
  return host;
}

async function updateBiometricAvailabilityUi(): Promise<void> {
  const barEl = domEl("authBiometricStatusBar");
  const textEl = domEl("authBiometricStatusText");
  const linkEl = domEl("authOpenTabLink");
  if (!barEl || !textEl) return;

  const inFrame = isEmbeddedBrowserFrame();
  if (linkEl) linkEl.classList.toggle("hidden", !inFrame);

  if (typeof window === "undefined" || !window.isSecureContext || typeof PublicKeyCredential === "undefined") {
    barEl.classList.remove("hidden");
    barEl.classList.add("is-warn");
    textEl.textContent = inFrame
      ? "Embedded preview blocks fingerprint prompts. Open in a browser tab for Touch ID / Windows Hello."
      : "Fingerprint and passkeys require HTTPS or localhost in a supported browser.";
    return;
  }

  let platformReady = false;
  if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
    try {
      platformReady = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      platformReady = false;
    }
  }

  barEl.classList.remove("hidden");
  if (inFrame) {
    barEl.classList.add("is-warn");
    textEl.textContent = "Embedded preview may restrict fingerprint prompts. Open in a dedicated browser tab if biometric unlock is blocked.";
  } else if (platformReady) {
    barEl.classList.remove("is-warn");
    textEl.textContent = "Device fingerprint / biometric passkey sensor is ready on this browser.";
  } else {
    barEl.classList.remove("is-warn");
    textEl.textContent = "No built-in fingerprint sensor detected here—you can use a passcode or an external security key.";
  }
}

function getWebAuthnAvailabilityError(mode: "login" | "register"): string {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return "Passkeys are unavailable in this environment.";
  }
  if (!window.isSecureContext) {
    return "Passkeys require a secure HTTPS connection (or localhost). Open this app over HTTPS directly in a browser tab.";
  }
  const hasApi =
    typeof PublicKeyCredential !== "undefined" &&
    Boolean(navigator.credentials) &&
    (mode === "register"
      ? typeof navigator.credentials.create === "function"
      : typeof navigator.credentials.get === "function");
  if (!hasApi) {
    return isEmbeddedBrowserFrame()
      ? "Fingerprint and passkey sign-in are not available inside this embedded preview. Open this app directly in its own browser tab."
      : "This browser does not support passkeys or fingerprint sign-in. Try Chrome, Safari, or Edge.";
  }
  return "";
}

function formatPasskeyCreatedDate(raw: any): string {
  if (!raw) return "Registered";
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return "Registered";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function renderPasskeyCountDetail(): void {
  const st: any = appState.edgeAuthState || {};
  const sesDetail = domEl("authSessionDetail");
  if (sesDetail) {
    sesDetail.textContent = `Method: ${st.method || "cookie"} · Passkeys: ${st.passkeyCount || 0}`;
  }
}

function createPasskeyEmptyRow(text: string): HTMLDivElement {
  const empty = document.createElement("div");
  empty.className = "auth-passkey-empty";
  empty.textContent = text;
  return empty;
}

interface AuthPasskeyRecord {
  id?: string;
  label?: string;
  createdAt?: string;
  attachment?: string;
  userVerified?: boolean;
  transports?: string[];
}

export async function loadAndRenderAuthPasskeys(): Promise<void> {
  const listEl = domEl("authPasskeysList");
  if (!listEl) return;
  const endpoints = getUnifiedEdgeEndpoints();
  try {
    const resp = await edgeRelayAwareFetch(endpoints.passkeysUrl, {
      headers: edgeAuthHeaders(),
    });
    if (!resp.ok) {
      listEl.replaceChildren(createPasskeyEmptyRow("Could not load passkeys."));
      return;
    }
    const data = (await resp.json().catch(() => ({}))) as { passkeys?: AuthPasskeyRecord[] };
    const passkeys = Array.isArray(data?.passkeys) ? data.passkeys : [];
    appState.edgeAuthState = {
      ...(appState.edgeAuthState || {}),
      passkeyCount: passkeys.length,
    };
    renderPasskeyCountDetail();
    if (!passkeys.length) {
      listEl.replaceChildren(
        createPasskeyEmptyRow("No fingerprints or passkeys enrolled yet. Add this device below for one-tap biometric unlock.")
      );
      return;
    }
    const rows = passkeys.map((pk) => {
      const id = String(pk?.id || "");
      const label = String(pk?.label || "Passkey Device");
      const created = formatPasskeyCreatedDate(pk?.createdAt);
      const transports = Array.isArray(pk?.transports) ? pk.transports : [];
      const isFingerprint = pk?.attachment === "platform" || transports.includes("internal");

      const row = document.createElement("div");
      row.className = "auth-passkey-row";

      const meta = document.createElement("div");
      meta.className = "auth-passkey-meta";

      const nameRow = document.createElement("div");
      nameRow.className = "auth-passkey-name-row";

      const nameEl = document.createElement("span");
      nameEl.className = "auth-passkey-name";
      nameEl.textContent = label;

      const typeBadge = document.createElement("span");
      typeBadge.className = `auth-passkey-type${isFingerprint ? " is-fingerprint" : ""}`;
      typeBadge.textContent = isFingerprint ? "Fingerprint" : "Passkey";

      nameRow.append(nameEl, typeBadge);

      const dateEl = document.createElement("span");
      dateEl.className = "auth-passkey-date";
      dateEl.textContent = `${created}${pk?.userVerified ? " · Verified" : ""}`;

      meta.append(nameRow, dateEl);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "rec-btn auth-passkey-remove";
      removeBtn.setAttribute("data-pk-remove", id);
      removeBtn.setAttribute("aria-label", `Remove ${label}`);
      removeBtn.textContent = "Remove";

      row.append(meta, removeBtn);
      return row;
    });
    listEl.replaceChildren(...rows);
  } catch {
    listEl.replaceChildren(createPasskeyEmptyRow("Could not load passkeys."));
  }
}

async function handlePasskeySignIn(): Promise<void> {
  const btn = domEl("authPasskeyLoginBtn") as HTMLButtonElement | null;
  const supportErr = getWebAuthnAvailabilityError("login");
  if (supportErr) {
    setPasskeyLoginNotice(supportErr, "err");
    return;
  }
  const origLabel = btn?.textContent || "Sign in with Fingerprint / Passkey";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Waiting for fingerprint...";
  }
  setPasskeyLoginNotice("", "info");
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const optsResp = await edgeRelayAwareFetch(endpoints.passkeyLoginOptsUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ userVerification: "preferred" }),
    }).catch(() => null);
    const optsData = (await optsResp?.json().catch(() => ({}))) as Record<string, unknown>;
    if (!optsResp?.ok || !optsData?.challenge) {
      setPasskeyLoginNotice(String(optsData?.error || "Could not start fingerprint/passkey sign-in."), "err");
      return;
    }

    const rawAllow = Array.isArray(optsData.allowCredentials)
      ? (optsData.allowCredentials as Array<Record<string, unknown>>)
      : [];
    const allowCredentials: PublicKeyCredentialDescriptor[] = rawAllow
      .map((c) => {
        const idBytes = base64UrlToUint8Array(String(c?.id || c?.credentialId || ""));
        const transports = Array.isArray(c?.transports)
          ? (c.transports.filter(Boolean) as AuthenticatorTransport[])
          : [];
        return {
          type: "public-key" as const,
          id: idBytes as BufferSource,
          ...(transports.length > 0 ? { transports } : {}),
        };
      })
      .filter((c) => (c.id as Uint8Array).length > 0);

    if (!allowCredentials.length) {
      setPasskeyLoginNotice(
        "No fingerprint or passkey is registered yet. Sign in with your passcode first, then enroll this device.",
        "info"
      );
      return;
    }

    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToUint8Array(String(optsData.challenge)) as BufferSource,
        rpId: resolveSafeWebAuthnRpId(optsData.rpId),
        allowCredentials,
        userVerification: (String(optsData.userVerification || "preferred") as UserVerificationRequirement),
        timeout: Number(optsData.timeout || 60000),
      },
    })) as PublicKeyCredential | null;

    if (!cred) {
      setPasskeyLoginNotice("Fingerprint sign-in was cancelled.", "info");
      return;
    }
    const assertResp = cred.response as AuthenticatorAssertionResponse;
    const verifyResp = await edgeRelayAwareFetch(endpoints.passkeyLoginVerifyUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        id: cred.id || bufferToBase64Url(cred.rawId),
        rawId: bufferToBase64Url(cred.rawId),
        challenge: optsData.challenge,
        response: {
          clientDataJSON: bufferToBase64Url(assertResp.clientDataJSON),
          authenticatorData: bufferToBase64Url(assertResp.authenticatorData),
          signature: bufferToBase64Url(assertResp.signature),
          ...(assertResp.userHandle ? { userHandle: bufferToBase64Url(assertResp.userHandle) } : {}),
        },
      }),
    }).catch(() => null);
    const verifyData = (await verifyResp?.json().catch(() => ({}))) as Record<string, unknown>;
    if (!verifyResp?.ok) {
      setPasskeyLoginNotice(String(verifyData?.error || "Fingerprint verification failed."), "err");
      return;
    }

    appState.edgeWorkspaceUnlocked = true;
    appState.mcpLoadError = "";
    const refreshed = await refreshEdgeAuthStatus();
    if (!refreshed?.authenticated) {
      setPasskeyLoginNotice(
        "Fingerprint verified, but your browser did not keep the session cookie. Open this app in its own tab and try again.",
        "err"
      );
      renderAuthModalSections();
      return;
    }
    setPasskeyLoginNotice("", "info");
    setAuthModalNotice("Signed in with fingerprint / passkey.", "ok");
    await getFeatureHooks().loadMcpConnectors({ quiet: true });
    renderAuthModalSections();
    await loadAndRenderAuthPasskeys();
    void syncEdgeWorkspaceState({ pullOnly: true, quiet: true });
    connectEdgeWs();
  } catch (err: unknown) {
    setPasskeyLoginNotice(formatWebAuthnError(err, "login"), "err");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }
}

async function handlePasskeyRegister(attachment: "platform" | "any" = "platform"): Promise<boolean> {
  const fpBtn = domEl("authFingerprintRegisterBtn") as HTMLButtonElement | null;
  const pkBtn = domEl("authPasskeyRegisterBtn") as HTMLButtonElement | null;
  const activeBtn = attachment === "platform" ? fpBtn || pkBtn : pkBtn || fpBtn;
  const labelInp = domEl("authPasskeyLabelInput") as HTMLInputElement | null;
  const supportErr = getWebAuthnAvailabilityError("register");
  if (supportErr) {
    setPasskeyRegisterNotice(supportErr, "err");
    return false;
  }
  const fpOrig = fpBtn?.textContent || "Add Fingerprint (This Device)";
  const pkOrig = pkBtn?.textContent || "Add External Passkey";
  if (fpBtn) fpBtn.disabled = true;
  if (pkBtn) pkBtn.disabled = true;
  if (activeBtn) {
    activeBtn.textContent = attachment === "platform" ? "Waiting for fingerprint..." : "Waiting for device...";
  }
  setPasskeyRegisterNotice("", "info");
  try {
    const defaultLabel = attachment === "platform" ? "This Device Fingerprint" : "External Passkey";
    const label = String(labelInp?.value || "").trim().slice(0, 48) || defaultLabel;
    const endpoints = getUnifiedEdgeEndpoints();
    const optsResp = await edgeRelayAwareFetch(endpoints.passkeyRegOptsUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        attachment,
        userVerification: attachment === "platform" ? "required" : "preferred",
      }),
    }).catch(() => null);
    const optsData = (await optsResp?.json().catch(() => ({}))) as {
      error?: string;
      challenge?: string;
      timeout?: number;
      rp?: { id?: string; name?: string };
      user?: { id?: string; name?: string; displayName?: string };
      pubKeyCredParams?: PublicKeyCredentialParameters[];
      authenticatorSelection?: AuthenticatorSelectionCriteria;
      excludeCredentials?: Array<Record<string, unknown>>;
    };
    if (!optsResp?.ok || !optsData?.challenge || !optsData?.user?.id) {
      setPasskeyRegisterNotice(optsData?.error || "Could not start passkey setup.", "err");
      return false;
    }

    const excludeCredentials: PublicKeyCredentialDescriptor[] = Array.isArray(optsData.excludeCredentials)
      ? optsData.excludeCredentials
          .map((c) => {
            const idBytes = base64UrlToUint8Array(String(c?.id || c?.credentialId || ""));
            const transports = Array.isArray(c?.transports)
              ? (c.transports.filter(Boolean) as AuthenticatorTransport[])
              : [];
            return {
              type: "public-key" as const,
              id: idBytes as BufferSource,
              ...(transports.length > 0 ? { transports } : {}),
            };
          })
          .filter((c) => (c.id as Uint8Array).length > 0)
      : [];

    const fallbackSelection: AuthenticatorSelectionCriteria = {
      ...(attachment === "platform" ? { authenticatorAttachment: "platform" } : {}),
      residentKey: "preferred",
      userVerification: attachment === "platform" ? "required" : "preferred",
    };

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToUint8Array(optsData.challenge) as BufferSource,
        rp: {
          id: resolveSafeWebAuthnRpId(optsData.rp?.id),
          name: optsData.rp?.name || "AI KB Workspace",
        },
        user: {
          id: base64UrlToUint8Array(optsData.user.id) as BufferSource,
          name: String(optsData.user.name || "member@ai-kb"),
          displayName: String(optsData.user.displayName || "Workspace Member"),
        },
        pubKeyCredParams:
          Array.isArray(optsData.pubKeyCredParams) && optsData.pubKeyCredParams.length
            ? optsData.pubKeyCredParams
            : [
                { type: "public-key", alg: -7 },
                { type: "public-key", alg: -257 },
              ],
        authenticatorSelection: optsData.authenticatorSelection || fallbackSelection,
        excludeCredentials,
        timeout: Number(optsData.timeout || 60000),
      },
    })) as PublicKeyCredential | null;

    if (!cred) {
      setPasskeyRegisterNotice("Fingerprint enrollment was cancelled.", "info");
      return false;
    }
    const attResp = cred.response as AuthenticatorAttestationResponse;
    const transports = typeof attResp.getTransports === "function" ? attResp.getTransports() : [];

    const verifyResp = await edgeRelayAwareFetch(endpoints.passkeyRegVerifyUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        id: cred.id || bufferToBase64Url(cred.rawId),
        rawId: bufferToBase64Url(cred.rawId),
        challenge: optsData.challenge,
        label,
        attachment,
        response: {
          clientDataJSON: bufferToBase64Url(attResp.clientDataJSON),
          attestationObject: bufferToBase64Url(attResp.attestationObject),
          transports,
        },
      }),
    }).catch(() => null);
    const verifyData = (await verifyResp?.json().catch(() => ({}))) as Record<string, unknown>;
    if (!verifyResp?.ok) {
      setPasskeyRegisterNotice(String(verifyData?.error || "Could not save passkey."), "err");
      return false;
    }

    if (labelInp) labelInp.value = "";
    await loadAndRenderAuthPasskeys();
    setPasskeyRegisterNotice(
      attachment === "platform"
        ? "Fingerprint enrolled. You can now sign in with your fingerprint or screen lock."
        : "External passkey added.",
      "ok"
    );
    return true;
  } catch (err: unknown) {
    setPasskeyRegisterNotice(formatWebAuthnError(err, "register"), "err");
    return false;
  } finally {
    if (fpBtn) {
      fpBtn.disabled = false;
      fpBtn.textContent = fpOrig;
    }
    if (pkBtn) {
      pkBtn.disabled = false;
      pkBtn.textContent = pkOrig;
    }
  }
}

async function handlePasskeyDelete(credentialId: string): Promise<void> {
  if (!credentialId) return;
  const endpoints = getUnifiedEdgeEndpoints();
  try {
    const resp = await edgeRelayAwareFetch(endpoints.passkeyDeleteUrl(credentialId), {
      method: "DELETE",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setPasskeyRegisterNotice(data?.error || "Could not remove passkey.", "err");
      return;
    }
    await loadAndRenderAuthPasskeys();
    setPasskeyRegisterNotice("Passkey removed.", "info");
  } catch {
    setPasskeyRegisterNotice("Could not remove passkey.", "err");
  }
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
        ? "First-time setup · Set passcode or fingerprint"
        : "Workspace locked · Enter passcode or fingerprint";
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
  } else {
    domEl("authCredentialVaultPanel")?.classList.add("hidden");
  }
}

export async function openAuthWorkspaceModal(): Promise<void> {
  appState.authModalOpen = true;
  setBootstrapNotice("", "info");
  setPasskeyLoginNotice("", "info");
  setPasskeyRegisterNotice("", "info");
  setBackupPasscodeNotice("", "info");
  domEl("authWorkspaceModal")?.classList.remove("hidden");
  domEl("topbarAuthBtn")?.setAttribute("aria-expanded", "true");
  void updateBiometricAvailabilityUi();
  const authSt = await refreshEdgeAuthStatus();
  if (authSt?.authenticated || authSt?.needsBootstrap || appState.edgeWorkspaceUnlocked) {
    await refreshWorkspaceOauthStatus();
  }
  renderAuthModalSections();
  if (authSt?.authenticated || appState.edgeWorkspaceUnlocked) {
    void loadAndRenderAuthPasskeys();
  }
}

export function closeAuthWorkspaceModal(): void {
  appState.authModalOpen = false;
  domEl("authWorkspaceModal")?.classList.add("hidden");
  domEl("topbarAuthBtn")?.setAttribute("aria-expanded", "false");
}

let activeTakeoverSessionId = "";
let takeoverPrivacyOn = true;
let takeoverSensitiveFocused = false;

function syncTakeoverPrivacyUi(): void {
  const privacyBtn = domEl("takeoverPrivacyToggleBtn");
  const privacyBadge = domEl("takeoverPrivacyBadge");
  const frameEl = domEl("takeoverPreviewFrame");
  const bannerEl = domEl("takeoverSensitiveBanner");
  if (privacyBtn) {
    privacyBtn.setAttribute("aria-pressed", String(takeoverPrivacyOn));
    privacyBtn.textContent = takeoverPrivacyOn ? "Privacy Shield On" : "Privacy Shield Off";
  }
  if (privacyBadge) {
    privacyBadge.textContent = takeoverPrivacyOn ? "PRIVACY MODE · ACTIVE" : "PRIVACY MODE · OFF";
    privacyBadge.classList.toggle("ok", takeoverPrivacyOn);
    privacyBadge.classList.toggle("warn", !takeoverPrivacyOn);
  }
  if (frameEl) {
    frameEl.classList.toggle("privacy-shield-on", takeoverPrivacyOn);
    frameEl.classList.toggle("sensitive-focused", Boolean(takeoverPrivacyOn && takeoverSensitiveFocused));
  }
  if (bannerEl) {
    bannerEl.classList.toggle("hidden", !(takeoverPrivacyOn && takeoverSensitiveFocused));
  }
}

function applyTakeoverSessionPreview(session: Record<string, unknown> | null): void {
  if (!session) return;
  const imgEl = domEl("takeoverPreviewImg") as HTMLImageElement | null;
  const emptyEl = domEl("takeoverPreviewEmpty");
  if (typeof session.privacyMode === "boolean") {
    takeoverPrivacyOn = session.privacyMode;
  }
  takeoverSensitiveFocused = Boolean(session.sensitiveFocused);
  syncTakeoverPrivacyUi();
  const safeShotUrl = sanitizeSafeUrl(String(session.screenshotDataUrl || ""), { allowDataImage: true });
  if (imgEl && safeShotUrl) {
    imgEl.src = safeShotUrl;
    imgEl.classList.remove("hidden");
    emptyEl?.classList.add("hidden");
  }
}

export async function refreshBrowserTakeoverState(sessionId?: string): Promise<void> {
  const targetId = sessionId || activeTakeoverSessionId;
  const metaEl = domEl("takeoverMetaLine");
  const urlEl = domEl("takeoverUrlLine");
  const badgeEl = domEl("takeoverStreamStatusBadge");
  const targetsEl = domEl("takeoverTargetsList");
  const countEl = domEl("takeoverTargetCount");
  const selEl = domEl("takeoverTargetSelect") as HTMLSelectElement | null;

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
    applyTakeoverSessionPreview(session);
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

  let authBootInFlight = false;
  const submitAuthBootstrap = async (): Promise<void> => {
    if (authBootInFlight) return;
    const p1Inp = domEl("authBootPasscodeInput") as HTMLInputElement | null;
    const p2Inp = domEl("authBootConfirmInput") as HTMLInputElement | null;
    const enrollFpChk = domEl("authBootAddFingerprintChk") as HTMLInputElement | null;
    const btn = domEl("authBootSubmitBtn") as HTMLButtonElement | null;
    const fpBootBtn = domEl("authBootFingerprintBtn") as HTMLButtonElement | null;
    const p1 = String(p1Inp?.value || "");
    const p2 = String(p2Inp?.value || "");
    if (p1.length < 6 || p1 !== p2) {
      setBootstrapNotice("Passcode must be at least 6 characters and match.", "err");
      return;
    }
    authBootInFlight = true;
    const origLabel = btn?.textContent || "Create Passcode & Sign In";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Creating...";
    }
    if (fpBootBtn) fpBootBtn.disabled = true;
    setBootstrapNotice("", "info");
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      let resp: Response;
      try {
        resp = await edgeRelayAwareFetch(endpoints.authBootstrapUrl, {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ passcode: p1, label: "Browser" }),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error && err.message ? ` (${err.message})` : "";
        setBootstrapNotice(`Could not reach the server to create your passcode${msg}. Please try again.`, "err");
        return;
      }
      const rawText = await resp.text().catch(() => "");
      let data: Record<string, unknown> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = {};
        }
      }
      if (!resp.ok) {
        if (!endpoints.isLocalExpress && resp.status === 401) {
          setBootstrapNotice(
            "A remote Cloudflare Edge Worker URL is configured. Clear it under Optional: Remote Cloudflare Edge Worker URL to set up this workspace locally.",
            "err"
          );
          return;
        }
        if (resp.status === 409) {
          await refreshEdgeAuthStatus();
          renderAuthModalSections();
          setBootstrapNotice(String(data?.error || "Workspace owner is already configured. Please sign in."), "err");
          return;
        }
        setBootstrapNotice(String(data?.error || `Passcode bootstrap failed (HTTP ${resp.status}).`), "err");
        return;
      }
      if (p1Inp) p1Inp.value = "";
      if (p2Inp) p2Inp.value = "";
      appState.edgeWorkspaceUnlocked = true;
      appState.mcpLoadError = "";
      const refreshed = await refreshEdgeAuthStatus();
      if (!refreshed?.authenticated) {
        setBootstrapNotice(
          "Passcode created, but your browser did not keep the session cookie. Open the app in its own tab or sign in again.",
          "err"
        );
        renderAuthModalSections();
        return;
      }
      const wantFp = Boolean(enrollFpChk?.checked);
      setBootstrapNotice("", "info");
      setAuthModalNotice("Passcode created & signed in.", "ok");
      await getFeatureHooks().loadMcpConnectors({ quiet: true });
      renderAuthModalSections();
      await loadAndRenderAuthPasskeys();
      connectEdgeWs();
      if (wantFp) {
        const enrolled = await handlePasskeyRegister("platform");
        if (enrolled) {
          setAuthModalNotice("Passcode created & device fingerprint registered.", "ok");
        }
      }
    } finally {
      authBootInFlight = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origLabel;
      }
      if (fpBootBtn) fpBootBtn.disabled = false;
    }
  };

  const handleFingerprintBootstrap = async (): Promise<void> => {
    if (authBootInFlight) return;
    const supportErr = getWebAuthnAvailabilityError("register");
    if (supportErr) {
      setBootstrapNotice(supportErr, "err");
      return;
    }
    const fpBootBtn = domEl("authBootFingerprintBtn") as HTMLButtonElement | null;
    const passBootBtn = domEl("authBootSubmitBtn") as HTMLButtonElement | null;
    const origLabel = fpBootBtn?.textContent || "Setup with Fingerprint (This Device)";
    authBootInFlight = true;
    if (fpBootBtn) {
      fpBootBtn.disabled = true;
      fpBootBtn.textContent = "Waiting for fingerprint...";
    }
    if (passBootBtn) passBootBtn.disabled = true;
    setBootstrapNotice("", "info");
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const optsResp = await edgeRelayAwareFetch(endpoints.passkeyBootOptsUrl, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ attachment: "platform", userVerification: "required" }),
      }).catch(() => null);
      const optsData = (await optsResp?.json().catch(() => ({}))) as {
        error?: string;
        challenge?: string;
        timeout?: number;
        rp?: { id?: string; name?: string };
        user?: { id?: string; name?: string; displayName?: string };
        pubKeyCredParams?: PublicKeyCredentialParameters[];
        authenticatorSelection?: AuthenticatorSelectionCriteria;
      };
      if (optsResp?.status === 409) {
        await refreshEdgeAuthStatus();
        renderAuthModalSections();
        setAuthModalNotice(optsData?.error || "Workspace owner is already configured. Please sign in.", "err");
        return;
      }
      if (!optsResp?.ok || !optsData?.challenge || !optsData?.user?.id) {
        setBootstrapNotice(optsData?.error || "Could not start fingerprint setup.", "err");
        return;
      }

      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: base64UrlToUint8Array(optsData.challenge) as BufferSource,
          rp: {
            id: resolveSafeWebAuthnRpId(optsData.rp?.id),
            name: optsData.rp?.name || "AI KB Workspace",
          },
          user: {
            id: base64UrlToUint8Array(optsData.user.id) as BufferSource,
            name: String(optsData.user.name || "owner@ai-kb"),
            displayName: String(optsData.user.displayName || "Workspace Owner"),
          },
          pubKeyCredParams:
            Array.isArray(optsData.pubKeyCredParams) && optsData.pubKeyCredParams.length
              ? optsData.pubKeyCredParams
              : [
                  { type: "public-key", alg: -7 },
                  { type: "public-key", alg: -257 },
                ],
          authenticatorSelection: optsData.authenticatorSelection || {
            authenticatorAttachment: "platform",
            residentKey: "preferred",
            userVerification: "required",
          },
          excludeCredentials: [],
          timeout: Number(optsData.timeout || 60000),
        },
      })) as PublicKeyCredential | null;

      if (!cred) {
        setBootstrapNotice("Fingerprint setup was cancelled.", "info");
        return;
      }

      const attResp = cred.response as AuthenticatorAttestationResponse;
      const transports = typeof attResp.getTransports === "function" ? attResp.getTransports() : [];

      const verifyResp = await edgeRelayAwareFetch(endpoints.passkeyBootVerifyUrl, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          id: cred.id || bufferToBase64Url(cred.rawId),
          rawId: bufferToBase64Url(cred.rawId),
          challenge: optsData.challenge,
          label: "This Device Fingerprint",
          response: {
            clientDataJSON: bufferToBase64Url(attResp.clientDataJSON),
            attestationObject: bufferToBase64Url(attResp.attestationObject),
            transports,
          },
        }),
      }).catch(() => null);
      const verifyData = (await verifyResp?.json().catch(() => ({}))) as Record<string, unknown>;
      if (!verifyResp?.ok) {
        setBootstrapNotice(String(verifyData?.error || "Fingerprint setup verification failed."), "err");
        return;
      }

      appState.edgeWorkspaceUnlocked = true;
      appState.mcpLoadError = "";
      const refreshed = await refreshEdgeAuthStatus();
      if (!refreshed?.authenticated) {
        setBootstrapNotice(
          "Fingerprint registered, but your browser did not keep the session cookie. Open the app in its own tab and sign in with Fingerprint.",
          "err"
        );
        renderAuthModalSections();
        return;
      }
      setBootstrapNotice("", "info");
      setAuthModalNotice("Workspace secured with your fingerprint & signed in.", "ok");
      await getFeatureHooks().loadMcpConnectors({ quiet: true });
      renderAuthModalSections();
      await loadAndRenderAuthPasskeys();
      connectEdgeWs();
    } catch (err: unknown) {
      setBootstrapNotice(formatWebAuthnError(err, "register"), "err");
    } finally {
      authBootInFlight = false;
      if (fpBootBtn) {
        fpBootBtn.disabled = false;
        fpBootBtn.textContent = origLabel;
      }
      if (passBootBtn) passBootBtn.disabled = false;
    }
  };

  domEl("authBootSubmitBtn")?.addEventListener("click", () => void submitAuthBootstrap());
  domEl("authBootFingerprintBtn")?.addEventListener("click", () => void handleFingerprintBootstrap());
  for (const inpId of ["authBootPasscodeInput", "authBootConfirmInput"]) {
    domEl(inpId)?.addEventListener("keydown", (e: Event) => {
      if ((e as KeyboardEvent).key === "Enter") {
        e.preventDefault();
        void submitAuthBootstrap();
      }
    });
  }

  const submitPasscodeLogin = async (): Promise<void> => {
    const loginInp = domEl("authLoginPasscodeInput") as HTMLInputElement | null;
    const p = String(loginInp?.value || "");
    if (!p) return;
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.authLoginUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ passcode: p }),
    }).catch(() => null);
    const data = (await resp?.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp?.ok) {
      setPasskeyLoginNotice(String(data?.error || "Invalid passcode."), "err");
      return;
    }
    if (loginInp) loginInp.value = "";
    appState.edgeWorkspaceUnlocked = true;
    appState.mcpLoadError = "";
    setPasskeyLoginNotice("", "info");
    setAuthModalNotice("Signed in.", "ok");
    await refreshEdgeAuthStatus();
    await getFeatureHooks().loadMcpConnectors({ quiet: true });
    renderAuthModalSections();
    void loadAndRenderAuthPasskeys();
    void syncEdgeWorkspaceState({ pullOnly: true, quiet: true });
  };
  domEl("authLoginSubmitBtn")?.addEventListener("click", () => void submitPasscodeLogin());
  domEl("authLoginPasscodeInput")?.addEventListener("keydown", (e: Event) => {
    if ((e as KeyboardEvent).key === "Enter") {
      e.preventDefault();
      void submitPasscodeLogin();
    }
  });

  const submitBackupPasscodeSave = async (): Promise<void> => {
    const inp = domEl("authSetPasscodeInput") as HTMLInputElement | null;
    const btn = domEl("authSetPasscodeBtn") as HTMLButtonElement | null;
    const passcode = String(inp?.value || "");
    if (passcode.length < 6) {
      setBackupPasscodeNotice("Backup passcode must be at least 6 characters.", "err");
      return;
    }
    const orig = btn?.textContent || "Save Passcode";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving...";
    }
    setBackupPasscodeNotice("", "info");
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.authPasscodeUrl, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ passcode }),
      }).catch(() => null);
      const data = (await resp?.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp?.ok) {
        setBackupPasscodeNotice(String(data?.error || "Could not save passcode."), "err");
        return;
      }
      if (inp) inp.value = "";
      setBackupPasscodeNotice("Backup passcode saved.", "ok");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  };
  domEl("authSetPasscodeBtn")?.addEventListener("click", () => void submitBackupPasscodeSave());
  domEl("authSetPasscodeInput")?.addEventListener("keydown", (e: Event) => {
    if ((e as KeyboardEvent).key === "Enter") {
      e.preventDefault();
      void submitBackupPasscodeSave();
    }
  });

  domEl("authPasskeyLoginBtn")?.addEventListener("click", () => {
    void handlePasskeySignIn();
  });

  domEl("authFingerprintRegisterBtn")?.addEventListener("click", () => {
    void handlePasskeyRegister("platform");
  });

  domEl("authPasskeyRegisterBtn")?.addEventListener("click", () => {
    void handlePasskeyRegister("any");
  });

  domEl("authPasskeysList")?.addEventListener("click", (e: Event) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest("[data-pk-remove]") as HTMLElement | null;
    const credId = btn?.getAttribute("data-pk-remove") || "";
    if (credId) void handlePasskeyDelete(credId);
  });

  domEl("authSignOutBtn")?.addEventListener("click", async () => {
    await lockEdgeWorkspaceSession();
    setBootstrapNotice("", "info");
    setPasskeyLoginNotice("", "info");
    setPasskeyRegisterNotice("", "info");
    setBackupPasscodeNotice("", "info");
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
        privacyMode: takeoverPrivacyOn,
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
  const privacyBtn = domEl("takeoverPrivacyToggleBtn") as HTMLButtonElement | null;
  syncTakeoverPrivacyUi();
  privacyBtn?.addEventListener("click", async () => {
    const prevPrivacyOn = takeoverPrivacyOn;
    const nextPrivacyOn = !prevPrivacyOn;
    if (!activeTakeoverSessionId) {
      takeoverPrivacyOn = nextPrivacyOn;
      syncTakeoverPrivacyUi();
      return;
    }
    if (privacyBtn) privacyBtn.disabled = true;
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(
        endpoints.browserTakeoverUrl(`${encodeURIComponent(activeTakeoverSessionId)}/privacy`),
        {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ privacyMode: nextPrivacyOn }),
        }
      ).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (!resp?.ok || !data?.ok) {
        takeoverPrivacyOn = prevPrivacyOn;
        syncTakeoverPrivacyUi();
        setTakeoverStatus(String(data?.error || "Failed to update Privacy Shield."), "err");
        return;
      }
      takeoverPrivacyOn = typeof data.privacyMode === "boolean" ? data.privacyMode : nextPrivacyOn;
      takeoverSensitiveFocused = Boolean(data.sensitiveFocused ?? takeoverSensitiveFocused);
      if (data.session && typeof data.session === "object") {
        applyTakeoverSessionPreview(data.session as Record<string, unknown>);
      } else {
        syncTakeoverPrivacyUi();
      }
      setTakeoverStatus(
        takeoverPrivacyOn
          ? "Privacy Shield active — password fields redacted & keystrokes unlogged."
          : "Privacy Shield paused for non-password viewport inspection (keystrokes stay unlogged).",
        "info"
      );
    } finally {
      if (privacyBtn) privacyBtn.disabled = false;
    }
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
