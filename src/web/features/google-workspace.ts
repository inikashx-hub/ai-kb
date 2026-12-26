import {
  HOME_BRIEF_EXPANDED_KEY,
  appState,
  getActiveDomainPack,
  safeGet,
  safeSet,
} from "../core/state.js";
import { domEl, resolveSiteUrl, sanitizeSafeUrl, setBannerNotice } from "../core/helpers.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import { resolveWorkspaceSlots } from "../../research/workspace/workspace-core.js";
import { DEFAULT_CODE_SLOT_BINDINGS, PROVIDER_LABELS, SLOT_CONNECTOR_PROVIDERS, getDomainPackChromeCopy, isCodeDomainPack } from "../../research/studio/domain-packs.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getUnifiedEdgeEndpoints,
  refreshWorkspaceVaultStatuses,
  syncWorkspaceTokensToEdgeVault,
} from "./tutor-storage.js";

function setCredNotice(msg: string, tone = "info"): void {
  setBannerNotice("credVaultNotice", msg, tone);
}

function setWsNotice(msg: string, tone = "info"): void {
  setBannerNotice("wsAccountsNotice", msg, tone);
}

export function clearCredentialFormInputs(): void {
  const ids = ["credLabelInput", "credOriginsInput", "credUserInput", "credPassInput", "credTotpInput"];
  for (const id of ids) {
    const inp = domEl(id) as HTMLInputElement | null;
    if (inp) inp.value = "";
  }
}

export function toggleCredentialVaultForm(show?: boolean): void {
  const form = domEl("credVaultAddForm");
  const btn = domEl("credVaultToggleFormBtn");
  if (!form) return;
  const next = typeof show === "boolean" ? show : !appState.credVaultFormOpen;
  appState.credVaultFormOpen = next;
  form.classList.toggle("hidden", !next);
  if (btn) {
    btn.textContent = next ? "Cancel" : "+ Add Credential";
    btn.setAttribute("aria-expanded", String(next));
  }
  if (!next) clearCredentialFormInputs();
}

export function renderCredentialVaultPanel(): void {
  const panel = domEl("authCredentialVaultPanel");
  const listEl = domEl("credVaultList");
  const sumEl = domEl("credVaultSummaryLine");
  const opLine = domEl("credOpStatusLine");
  const opBrowseBtn = domEl("credOpBrowseBtn");
  if (!panel || !listEl) return;

  panel.classList.toggle("hidden", !appState.edgeWorkspaceUnlocked);
  const entries = Array.isArray(appState.edgeCredentialEntries) ? appState.edgeCredentialEntries : [];
  if (sumEl) {
    sumEl.textContent = `${entries.length} ${entries.length === 1 ? "entry" : "entries"} · Passkey-gated CDP injection`;
  }
  const op = appState.edgeOnePasswordStatus || {};
  if (opLine) {
    opLine.textContent = op.available
      ? `1Password bridge active (${op.mode || "connect"})`
      : "1Password bridge: configure OP_CONNECT_HOST or OP_SERVICE_ACCOUNT_TOKEN on server";
  }
  if (opBrowseBtn) opBrowseBtn.classList.toggle("hidden", !op.available);

  if (!entries.length) {
    listEl.innerHTML = `<div class="meta">No saved portal credentials yet. Secrets stay encrypted on server/1Password.</div>`;
    return;
  }

  listEl.innerHTML = entries
    .map((e: any) => {
      const origins = Array.isArray(e.allowedOrigins) ? e.allowedOrigins.join(", ") : String(e.allowedOrigins || "");
      return `
        <div class="cred-vault-row">
          <div class="cred-vault-info">
            <div class="cred-vault-title">${escapeHtml(e.label || e.id)}</div>
            <div class="cred-vault-meta">
              <span>${escapeHtml(e.usernameHint || e.username || "••••")}</span>
              <span class="cred-vault-meta-sep">·</span>
              <span>${escapeHtml(origins || "Any origin")}</span>
              ${e.hasTotp ? `<span class="cred-vault-meta-sep">·</span><span class="meta-tag accent">TOTP</span>` : ""}
            </div>
          </div>
          <button type="button" class="rec-btn" data-cred-delete="${escapeHtml(e.id)}">Remove</button>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll("button[data-cred-delete]").forEach((btn: any) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.credDelete;
      if (!id) return;
      try {
        const endpoints = getUnifiedEdgeEndpoints();
        const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: edgeAuthHeaders(),
        });
        if (resp.ok) {
          appState.edgeCredentialEntries = (appState.edgeCredentialEntries || []).filter((x: any) => x.id !== id);
          renderCredentialVaultPanel();
          setCredNotice("Credential entry removed.", "ok");
        }
      } catch (err: unknown) {
        setCredNotice(err instanceof Error ? err.message : "Delete failed", "err");
      }
    });
  });
}

export async function refreshCredentialVaultPanel(opts: { quiet?: boolean } = {}): Promise<void> {
  const endpoints = getUnifiedEdgeEndpoints();
  try {
    const [credResp, opResp] = await Promise.all([
      edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials`, { headers: edgeAuthHeaders() }).catch(() => null),
      edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials/onepassword/status`, { headers: edgeAuthHeaders() }).catch(
        () => null
      ),
    ]);
    if (credResp?.ok) {
      const data = await credResp.json().catch(() => ({}));
      appState.edgeCredentialEntries = Array.isArray(data?.entries) ? data.entries : [];
    }
    if (opResp?.ok) {
      const opData = await opResp.json().catch(() => ({}));
      appState.edgeOnePasswordStatus = opData || appState.edgeOnePasswordStatus;
    }
    renderCredentialVaultPanel();
  } catch (err: unknown) {
    if (!opts.quiet) setCredNotice(err instanceof Error ? err.message : "Failed to load credentials", "err");
  }
}

export async function saveLocalVaultCredential(): Promise<void> {
  const label = String((domEl("credLabelInput") as HTMLInputElement | null)?.value || "").trim();
  const originsRaw = String((domEl("credOriginsInput") as HTMLInputElement | null)?.value || "").trim();
  const username = String((domEl("credUserInput") as HTMLInputElement | null)?.value || "").trim();
  const password = String((domEl("credPassInput") as HTMLInputElement | null)?.value || "");
  const totpSeed = String((domEl("credTotpInput") as HTMLInputElement | null)?.value || "").trim();

  if (!label || !originsRaw || !username || !password) {
    setCredNotice("Fill label, allowed origin(s), username, and password.", "err");
    return;
  }
  const allowedOrigins = originsRaw
    .split(/[,\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ label, allowedOrigins, username, password, totpSeed }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setCredNotice(data?.error || "Failed to encrypt & save credential.", "err");
      return;
    }
    toggleCredentialVaultForm(false);
    await refreshCredentialVaultPanel({ quiet: true });
    setCredNotice("Credential encrypted & stored in vault.", "ok");
  } catch (err: unknown) {
    setCredNotice(err instanceof Error ? err.message : "Save failed", "err");
  }
}

export async function browseOnePasswordItems(): Promise<void> {
  const endpoints = getUnifiedEdgeEndpoints();
  const picker = domEl("credOpPickerRow");
  const select = domEl("credOpItemSelect") as HTMLSelectElement | null;
  try {
    const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials/onepassword/items`, {
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setCredNotice(data?.error || "Unable to browse 1Password items.", "err");
      return;
    }
    const items = Array.isArray(data?.items) ? data.items : [];
    appState.edgeOnePasswordItems = items;
    if (select) {
      select.innerHTML = items.length
        ? items.map((i: any) => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.title || i.id)}</option>`).join("")
        : `<option value="">No items found</option>`;
    }
    if (picker) picker.classList.remove("hidden");
  } catch (err: unknown) {
    setCredNotice(err instanceof Error ? err.message : "1Password lookup failed", "err");
  }
}

export async function bindOnePasswordEntry(): Promise<void> {
  const select = domEl("credOpItemSelect") as HTMLSelectElement | null;
  const originsInp = domEl("credOpOriginsInput") as HTMLInputElement | null;
  const itemId = String(select?.value || "").trim();
  const allowedOrigins = String(originsInp?.value || "")
    .split(/[,\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (!itemId || !allowedOrigins.length) {
    setCredNotice("Select a 1Password item and enter at least one allowed origin.", "err");
    return;
  }
  const matched = (appState.edgeOnePasswordItems || []).find((x: any) => x.id === itemId);
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/credentials`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        label: matched?.title || "1Password Entry",
        allowedOrigins,
        provider: "onepassword",
        opReference: matched?.reference || itemId,
      }),
    });
    if (resp.ok) {
      await refreshCredentialVaultPanel({ quiet: true });
      setCredNotice("1Password item bound cleanly.", "ok");
    }
  } catch (err: unknown) {
    setCredNotice(err instanceof Error ? err.message : "1Password bind failed", "err");
  }
}

export async function refreshWorkspaceOauthStatus(): Promise<void> {
  try {
    const resp = await fetch(resolveSiteUrl("api/workspace/oauth/status"), {
      headers: edgeAuthHeaders(),
      credentials: "same-origin",
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      appState.edgeWorkspaceOauthStatus = data;
      renderWorkspaceAccountsPanel();
    }
  } catch {}
}

export async function refreshCodeSlotConnectors(opts: { quiet?: boolean } = {}): Promise<any[]> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/connectors"), {
      headers: edgeAuthHeaders(),
      credentials: "same-origin",
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && Array.isArray(data?.connectors)) {
      appState.codeSlotConnectors = data.connectors;
      appState.codeConnectorsLoaded = true;
      appState.codeConnectorsError = "";
      renderWorkspaceAccountsPanel();
      return data.connectors;
    }
    appState.codeConnectorsError = data?.error || "Unable to load Repo/CI connectors.";
  } catch (err: unknown) {
    appState.codeConnectorsError = err instanceof Error ? err.message : "Unable to reach Repo/CI connectors API.";
  }
  appState.codeConnectorsLoaded = true;
  if (!opts.quiet) setWsNotice(appState.codeConnectorsError, "err");
  return appState.codeSlotConnectors || [];
}

export async function refreshCodePackBrief(): Promise<any> {
  try {
    const resp = await fetch(resolveSiteUrl("api/coding/brief"), {
      headers: edgeAuthHeaders(),
      credentials: "same-origin",
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.brief) {
      appState.codePackBrief = data.brief;
      if (Array.isArray(data.connectors)) {
        appState.codeSlotConnectors = data.connectors;
        appState.codeConnectorsLoaded = true;
      }
      renderMorningBriefCard("home");
      return data.brief;
    }
  } catch {}
  return appState.codePackBrief;
}

export function renderWorkspaceAccountsPanel(): void {
  const heading = domEl("wsAccountsHeading");
  const sumEl = domEl("wsAccountsSummaryLine");
  const descEl = domEl("wsAccountsDescLine");
  const listEl = domEl("wsAccountsList");
  if (!listEl) return;
  const pack = getActiveDomainPack();
  const slots = resolveWorkspaceSlots(pack?.workspaceSlots || null);

  if (isCodeDomainPack(pack)) {
    const connectors: any[] = Array.isArray(appState.codeSlotConnectors) ? appState.codeSlotConnectors : [];
    const bySlot = new Map<string, any>(connectors.map(c => [String(c.slotId || "").toLowerCase(), c]));
    const connectedCount = slots.filter((s: any) => Boolean(bySlot.get(s.id)?.connected)).length;
    if (heading) heading.textContent = `Repo & CI Slot Connectors (${slots.length} Slots · ${pack?.shortLabel || pack?.name || "Code"})`;
    if (sumEl) sumEl.textContent = `${connectedCount} / ${slots.length} linked · Native GitHub, GitLab, Linear & CI (tokens masked server-side)`;
    if (descEl) {
      descEl.textContent = "Bind each Code slot (architecture, code, ops) directly to a GitHub/GitLab repository, Linear team, CI workflow, or optional Google Workspace fallback. Access tokens are stored server-side only and never returned in responses.";
    }
    if (!appState.codeConnectorsLoaded) {
      void refreshCodeSlotConnectors({ quiet: true });
    }
    listEl.innerHTML = slots
      .map((s: any) => {
        const defaults = DEFAULT_CODE_SLOT_BINDINGS[s.id] || { provider: "github", label: s.label, targetBranch: "main" };
        const rec = bySlot.get(s.id) || {
          slotId: s.id,
          provider: defaults.provider,
          repoSlug: "",
          targetBranch: defaults.targetBranch,
          ciWorkflow: "",
          projectKey: "",
          hasToken: false,
          maskedToken: "",
          connected: false,
        };
        const provider = String(rec.provider || defaults.provider);
        const optionsHtml = SLOT_CONNECTOR_PROVIDERS.map(
          (p: string) => `<option value="${escapeHtml(p)}"${p === provider ? " selected" : ""}>${escapeHtml(PROVIDER_LABELS[p as keyof typeof PROVIDER_LABELS] || p)}</option>`
        ).join("");
        const statusBadge = rec.connected
          ? `<span class="meta-tag ok">Linked · ${escapeHtml(PROVIDER_LABELS[provider as keyof typeof PROVIDER_LABELS] || provider)}</span>`
          : `<span class="meta-tag">Unlinked</span>`;
        const tokenPlaceholder = rec.hasToken
          ? `Saved (${rec.maskedToken || "masked"}) — leave blank to keep`
          : "Optional token (stored server-side only)";
        return `
          <div class="code-slot-card" data-code-slot-card="${escapeHtml(s.id)}">
            <div class="code-slot-card-head">
              <div class="ws-account-title">
                <strong>${escapeHtml(s.label || s.id)}</strong>
                <span class="meta-tag">${escapeHtml(s.id)}</span>
                ${statusBadge}
              </div>
              <span class="meta">${escapeHtml(s.description || "")}</span>
            </div>
            <div class="code-slot-grid">
              <label>Provider
                <select data-slot-field="provider">${optionsHtml}</select>
              </label>
              <label>Repo (owner/repo)
                <input type="text" data-slot-field="repoSlug" value="${escapeHtml(rec.repoSlug || "")}" placeholder="acme/service-api" autocomplete="off" />
              </label>
              <label>Target Branch
                <input type="text" data-slot-field="targetBranch" value="${escapeHtml(rec.targetBranch || "main")}" placeholder="main" autocomplete="off" />
              </label>
              <label>Linear Key / CI Workflow
                <input type="text" data-slot-field="${provider === "linear" ? "projectKey" : "ciWorkflow"}" value="${escapeHtml(provider === "linear" ? rec.projectKey || "" : rec.ciWorkflow || "")}" placeholder="${provider === "linear" ? "ENG" : "ci.yml"}" autocomplete="off" />
              </label>
            </div>
            <div class="code-slot-grid">
              <label>API Token (masked, never shown)
                <input type="password" data-slot-field="token" value="" placeholder="${escapeHtml(tokenPlaceholder)}" autocomplete="new-password" />
              </label>
              <label>API Base URL (optional, https://)
                <input type="url" data-slot-field="apiBaseUrl" value="${escapeHtml(rec.apiBaseUrl || "")}" placeholder="https://api.github.com" autocomplete="off" />
              </label>
            </div>
            <div class="code-slot-actions">
              <div class="meta">${rec.hasToken ? `Token stored: <code>${escapeHtml(rec.maskedToken || "••••••")}</code>` : "No token saved yet."}</div>
              <div class="btns">
                <button type="button" class="batch-btn" data-code-slot-save="${escapeHtml(s.id)}">Save Slot</button>
                ${rec.connected || rec.hasToken ? `<button type="button" class="rec-btn" data-code-slot-clear="${escapeHtml(s.id)}">Unlink</button>` : ""}
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("select[data-slot-field='provider']").forEach((sel: any) => {
      sel.addEventListener("change", () => {
        const card = sel.closest("[data-code-slot-card]") as HTMLElement | null;
        if (!card) return;
        const p = String(sel.value || "github");
        const secondaryInp = card.querySelector("[data-slot-field='ciWorkflow'], [data-slot-field='projectKey']") as HTMLInputElement | null;
        if (secondaryInp) {
          secondaryInp.setAttribute("data-slot-field", p === "linear" ? "projectKey" : "ciWorkflow");
          secondaryInp.placeholder = p === "linear" ? "ENG" : "ci.yml";
        }
        const urlInp = card.querySelector("[data-slot-field='apiBaseUrl']") as HTMLInputElement | null;
        if (urlInp && !urlInp.value.trim()) {
          urlInp.placeholder =
            p === "gitlab"
              ? "https://gitlab.com/api/v4"
              : p === "linear"
                ? "https://api.linear.app/graphql"
                : "https://api.github.com";
        }
      });
    });

    listEl.querySelectorAll("button[data-code-slot-save]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const slotId = String(btn.dataset.codeSlotSave || "");
        const card = listEl.querySelector(`[data-code-slot-card="${slotId}"]`) as HTMLElement | null;
        if (!slotId || !card) return;
        const val = (f: string) => String((card.querySelector(`[data-slot-field="${f}"]`) as HTMLInputElement | HTMLSelectElement | null)?.value || "").trim();
        const provider = val("provider");
        const payload: Record<string, any> = {
          provider,
          repoSlug: val("repoSlug"),
          targetBranch: val("targetBranch") || "main",
          apiBaseUrl: val("apiBaseUrl"),
          ...(provider === "linear" ? { projectKey: val("projectKey") } : { ciWorkflow: val("ciWorkflow") }),
        };
        const tok = val("token");
        if (tok) payload.token = tok;
        try {
          const resp = await fetch(resolveSiteUrl(`api/coding/connectors/${encodeURIComponent(slotId)}`), {
            method: "PUT",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            credentials: "same-origin",
            body: JSON.stringify(payload),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            setWsNotice(data?.error || `Failed to save ${slotId} slot.`, "err");
            return;
          }
          appState.codeSlotConnectors = Array.isArray(data?.connectors) ? data.connectors : appState.codeSlotConnectors;
          renderWorkspaceAccountsPanel();
          void refreshCodePackBrief();
          setWsNotice(`Saved ${slotId} slot (${PROVIDER_LABELS[provider as keyof typeof PROVIDER_LABELS] || provider}).`, "ok");
        } catch (err: unknown) {
          setWsNotice(err instanceof Error ? err.message : "Failed to save connector.", "err");
        }
      });
    });

    listEl.querySelectorAll("button[data-code-slot-clear]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const slotId = String(btn.dataset.codeSlotClear || "");
        if (!slotId) return;
        try {
          const resp = await fetch(resolveSiteUrl(`api/coding/connectors/${encodeURIComponent(slotId)}`), {
            method: "DELETE",
            headers: edgeAuthHeaders(),
            credentials: "same-origin",
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok) {
            appState.codeSlotConnectors = Array.isArray(data?.connectors) ? data.connectors : [];
            renderWorkspaceAccountsPanel();
            void refreshCodePackBrief();
            setWsNotice(`Unlinked ${slotId} slot.`, "ok");
          }
        } catch (err: unknown) {
          setWsNotice(err instanceof Error ? err.message : "Failed to unlink connector.", "err");
        }
      });
    });
    return;
  }

  const vaultMap = appState.workspaceVaultStatusByPack?.[pack?.id || ""] || {};
  const connectedCount = slots.filter((s: any) => Boolean(vaultMap[s.id]?.connected || vaultMap[s.id]?.email)).length;

  if (heading) heading.textContent = `Google Workspace Accounts (${slots.length} Slots · ${pack?.shortLabel || pack?.name || "Active"})`;
  if (descEl) {
    descEl.textContent = "Link separate Google accounts per domain slot. Uses persistent Offline OAuth auto-refresh when configured (or Firebase popup fallback) inside your encrypted Cloud Vault.";
  }
  if (sumEl) {
    const oauthMode = appState.edgeWorkspaceOauthStatus?.googleOfflineConfigured
      ? "Offline OAuth auto-refresh configured"
      : "Encrypted Vault";
    sumEl.textContent = `${connectedCount} / ${slots.length} connected · ${oauthMode}`;
  }

  listEl.innerHTML = slots
    .map((s: any) => {
      const st = vaultMap[s.id] || {};
      const connected = Boolean(st.connected || st.email);
      return `
        <div class="ws-account-row">
          <div class="ws-account-info">
            <div class="ws-account-title">${escapeHtml(s.label || s.id)} <span class="meta-tag">${escapeHtml(s.id)}</span></div>
            <div class="ws-account-email">${
              connected
                ? `${escapeHtml(st.email || "Connected")}${st.expired ? " (Expired — Reconnect)" : ""}`
                : escapeHtml(s.description || "Not linked")
            }</div>
          </div>
          <div class="btns">
            <button type="button" class="batch-btn" data-ws-connect="${escapeHtml(s.id)}">${connected ? "Reconnect" : "Connect"}</button>
            ${connected ? `<button type="button" class="rec-btn" data-ws-disconnect="${escapeHtml(s.id)}">Disconnect</button>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll("button[data-ws-connect]").forEach((btn: any) => {
    btn.addEventListener("click", async () => {
      const slot = btn.dataset.wsConnect;
      if (!slot) return;
      try {
        const q = new URLSearchParams({ slot, packId: pack?.id || "" }).toString();
        const resp = await fetch(resolveSiteUrl(`api/workspace/oauth/url?${q}`), {
          headers: edgeAuthHeaders(),
          credentials: "same-origin",
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.url) {
          setWsNotice(data?.error || "Configure Google OAuth Client ID/Secret on server to link Workspace slots.", "err");
          return;
        }
        const safeUrl = sanitizeSafeUrl(data.url);
        if (!safeUrl) {
          setWsNotice("Server returned an invalid OAuth redirect URL.", "err");
          return;
        }
        window.location.href = safeUrl;
      } catch (err: unknown) {
        setWsNotice(err instanceof Error ? err.message : "Unable to start Google Workspace OAuth.", "err");
      }
    });
  });

  listEl.querySelectorAll("button[data-ws-disconnect]").forEach((btn: any) => {
    btn.addEventListener("click", async () => {
      const slot = btn.dataset.wsDisconnect;
      if (!slot) return;
      try {
        const endpoints = getUnifiedEdgeEndpoints();
        await edgeRelayAwareFetch(
          `${endpoints.origin}/api/edge/workspace/tokens/${encodeURIComponent(slot)}?packId=${encodeURIComponent(pack?.id || "")}`,
          { method: "DELETE", headers: edgeAuthHeaders() }
        );
        await refreshWorkspaceVaultStatuses({ quiet: true });
        renderWorkspaceAccountsPanel();
        setWsNotice(`Disconnected slot ${slot}.`, "ok");
      } catch {}
    });
  });
}

export async function refreshWorkspaceMorningBrief(opts: { syncDigest?: boolean; focusSlot?: string } = {}): Promise<any> {
  appState.workspaceMorningBriefState = {
    ...(appState.workspaceMorningBriefState || {}),
    payload: appState.workspaceMorningBriefState?.payload || null,
    loading: true,
    error: "",
  };
  renderMorningBriefCard("home");
  try {
    const pack = getActiveDomainPack();
    const resp = await fetch(resolveSiteUrl("api/workspace/morning-brief"), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      credentials: "same-origin",
      body: JSON.stringify({
        packId: pack?.id || "",
        focusSlot: opts.focusSlot || "all",
        syncDigest: Boolean(opts.syncDigest),
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.brief) {
      appState.workspaceMorningBriefState = { loading: false, error: "", payload: data.brief };
    } else {
      appState.workspaceMorningBriefState = {
        loading: false,
        error: data?.error || "Morning brief unavailable.",
        payload: null,
      };
    }
  } catch (err: unknown) {
    appState.workspaceMorningBriefState = {
      loading: false,
      error: err instanceof Error ? err.message : "Unable to sync morning brief.",
      payload: null,
    };
  }
  const activePack = getActiveDomainPack();
  if (isCodeDomainPack(activePack)) {
    await refreshCodePackBrief();
  }
  renderMorningBriefCard("home");
  return appState.workspaceMorningBriefState;
}

export function renderMorningBriefCard(surface = "home"): void {
  const st = appState.workspaceMorningBriefState || { loading: false, error: "", payload: null };
  const brief = st.payload;
  const prefix = surface === "tutor" ? "tutorBrief" : surface === "tasks" ? "tasksBrief" : "homeBrief";
  const headlineEl = surface === "home" ? domEl("homeBriefHeadline") : null;
  const subEl = domEl(`${prefix}Subtitle`);
  const bodyEl = domEl(`${prefix}Body`);
  const expEl = surface === "home" ? domEl("homeBriefExpandable") : null;
  const toggleBtn = surface === "home" ? domEl("homeBriefToggleBtn") : null;

  if (surface === "home" && expEl && toggleBtn) {
    const expanded = Boolean(appState.homeBriefExpanded);
    expEl.classList.toggle("hidden", !expanded);
    toggleBtn.textContent = expanded ? "Collapse" : "Expand";
    toggleBtn.setAttribute("aria-expanded", String(expanded));
  }

  const pack = getActiveDomainPack();
  const chromeCopy = getDomainPackChromeCopy(pack);

  if (chromeCopy.isCodePack) {
    const cb = appState.codePackBrief;
    if (headlineEl) {
      if (st.loading && !cb) {
        headlineEl.textContent = "Checking repo worktrees, diagnostics & CI slot bindings...";
      } else if (cb?.headline) {
        headlineEl.textContent = cb.headline;
      } else {
        headlineEl.textContent = chromeCopy.briefIdleHeadline;
      }
    }
    if (subEl) {
      subEl.textContent = st.error
        ? st.error
        : cb?.subtitle || chromeCopy.briefIdleSubtitle;
    }
    if (bodyEl) {
      const rows = Array.isArray(cb?.rows) ? cb.rows : [];
      if (!rows.length) {
        bodyEl.innerHTML = `<div class="meta">Active Domain Pack: <strong>${escapeHtml(pack?.name || "Code")}</strong>. No remote GitHub, GitLab, Linear, or CI slots linked yet. Open <strong>Repo &amp; CI Connectors</strong> to link <code>architecture</code>, <code>code</code>, and <code>ops</code>.</div>`;
      } else {
        bodyEl.innerHTML = rows
          .map(
            (r: any) =>
              `<div class="ws-account-row"><span class="meta-tag ${escapeHtml(r.tone || "accent")}">${escapeHtml(r.tag || "Repo")}</span><span>${escapeHtml(r.text || "")}</span></div>`
          )
          .join("");
      }
    }
    return;
  }

  const events = Array.isArray(brief?.events) ? brief.events : [];
  const tasks = Array.isArray(brief?.tasks) ? brief.tasks : [];
  const emails = Array.isArray(brief?.emails) ? brief.emails : [];
  const connectedCount = Array.isArray(brief?.connectedSlots) ? brief.connectedSlots.length : 0;

  if (headlineEl) {
    if (st.loading) {
      headlineEl.textContent = "Syncing Google Calendar, Gmail & Tasks...";
    } else if (brief) {
      headlineEl.textContent =
        connectedCount > 0
          ? `${events.length} events · ${tasks.length} tasks · ${emails.length} priority alerts`
          : chromeCopy.briefLocalHeadline;
    } else {
      headlineEl.textContent = chromeCopy.briefIdleHeadline;
    }
  }

  if (subEl) {
    subEl.textContent = st.error
      ? st.error
      : brief?.summary || chromeCopy.briefIdleSubtitle;
  }

  if (bodyEl) {
    if (st.loading) {
      bodyEl.innerHTML = `<div class="meta">Loading brief items...</div>`;
    } else if (!events.length && !tasks.length && !emails.length) {
      bodyEl.innerHTML = `<div class="meta">Active Domain Pack: <strong>${escapeHtml(pack?.name || "SBI PO 2027")}</strong>. No upcoming remote Workspace items synced yet.</div>`;
    } else {
      const itemsHtml = [
        ...events.slice(0, 3).map((ev: any) => `<div class="ws-account-row"><span class="meta-tag accent">Event</span><span>${escapeHtml(ev.summary || ev.title || "Untitled event")}</span></div>`),
        ...tasks.slice(0, 3).map((tk: any) => `<div class="ws-account-row"><span class="meta-tag ok">Task</span><span>${escapeHtml(tk.title || "Study task")}</span></div>`),
        ...emails.slice(0, 3).map((em: any) => `<div class="ws-account-row"><span class="meta-tag warn">Mail</span><span>${escapeHtml(em.subject || "Priority notice")}</span></div>`),
      ];
      bodyEl.innerHTML = itemsHtml.join("");
    }
  }
}

export function bindMorningBriefPanelEvents(_surface = "home"): void {
  if (typeof document === "undefined") return;
  appState.homeBriefExpanded = safeGet(HOME_BRIEF_EXPANDED_KEY, "0") === "1";
  const toggleBtn = domEl("homeBriefToggleBtn");
  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "1";
    toggleBtn.addEventListener("click", () => {
      appState.homeBriefExpanded = !appState.homeBriefExpanded;
      safeSet(HOME_BRIEF_EXPANDED_KEY, appState.homeBriefExpanded ? "1" : "0");
      renderMorningBriefCard("home");
    });
  }
  const refreshBtn = domEl("homeBriefRefreshBtn");
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = "1";
    refreshBtn.addEventListener("click", () => void refreshWorkspaceMorningBrief({ syncDigest: true }));
  }
  const acctsBtn = domEl("homeBriefAccountsBtn");
  if (acctsBtn && !acctsBtn.dataset.bound) {
    acctsBtn.dataset.bound = "1";
    acctsBtn.addEventListener("click", () => domEl("topbarAuthBtn")?.click());
  }
  const practiceBtn = domEl("homeBriefPracticeBtn");
  if (practiceBtn && !practiceBtn.dataset.bound) {
    practiceBtn.dataset.bound = "1";
    practiceBtn.addEventListener("click", () => {
      const box = domEl("tutorInputBox") as HTMLTextAreaElement | null;
      if (box) {
        box.value = getDomainPackChromeCopy(getActiveDomainPack()).briefPrimaryPrompt;
        box.focus();
      }
    });
  }
  void syncWorkspaceTokensToEdgeVault;
}

export function initWorkspaceConfirmModal(): void {
  const modal = domEl("wsConfirmModal");
  const close = () => modal?.classList.add("hidden");
  domEl("wsConfirmCloseBtn")?.addEventListener("click", close);
  domEl("wsConfirmCancelBtn")?.addEventListener("click", close);
  domEl("wsConfirmSubmitBtn")?.addEventListener("click", close);
}
