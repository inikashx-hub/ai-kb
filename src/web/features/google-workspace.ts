import {
  HOME_BRIEF_EXPANDED_KEY,
  appState,
  getActiveDomainPack,
  safeGet,
  safeSet,
} from "../core/state.js";
import { domEl, resolveSiteUrl } from "../core/helpers.js";
import { escapeHtml } from "../../lib/studio-core.mjs";
import { resolveWorkspaceSlots } from "../../lib/workspace-core.mjs";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getUnifiedEdgeEndpoints,
  refreshWorkspaceVaultStatuses,
  syncWorkspaceTokensToEdgeVault,
} from "./tutor-storage.js";

function setCredNotice(msg: string, tone = "info"): void {
  const el = domEl("credVaultNotice");
  if (!el) return;
  const clean = String(msg || "").trim();
  if (!clean) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = clean;
  el.classList.remove("hidden", "err-txt", "ok-txt");
  if (tone === "err") el.classList.add("err-txt");
  else if (tone === "ok") el.classList.add("ok-txt");
}

function setWsNotice(msg: string, tone = "info"): void {
  const el = domEl("wsAccountsNotice");
  if (!el) return;
  const clean = String(msg || "").trim();
  if (!clean) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = clean;
  el.classList.remove("hidden", "err-txt", "ok-txt");
  if (tone === "err") el.classList.add("err-txt");
  else if (tone === "ok") el.classList.add("ok-txt");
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
  if (btn) btn.textContent = next ? "Cancel" : "+ Add Credential";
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
      } catch (err: any) {
        setCredNotice(err?.message || "Delete failed", "err");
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
  } catch (err: any) {
    if (!opts.quiet) setCredNotice(err?.message || "Failed to load credentials", "err");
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
  } catch (err: any) {
    setCredNotice(err?.message || "Save failed", "err");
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
  } catch (err: any) {
    setCredNotice(err?.message || "1Password lookup failed", "err");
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
  } catch (err: any) {
    setCredNotice(err?.message || "1Password bind failed", "err");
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

export function renderWorkspaceAccountsPanel(): void {
  const heading = domEl("wsAccountsHeading");
  const sumEl = domEl("wsAccountsSummaryLine");
  const listEl = domEl("wsAccountsList");
  if (!listEl) return;
  const pack = getActiveDomainPack();
  const slots = resolveWorkspaceSlots(pack?.workspaceSlots || null);
  const vaultMap = appState.workspaceVaultStatusByPack?.[pack?.id || ""] || {};
  const connectedCount = slots.filter((s: any) => Boolean(vaultMap[s.id]?.connected || vaultMap[s.id]?.email)).length;

  if (heading) heading.textContent = `Google Workspace Accounts (${slots.length} Slots · ${pack?.shortLabel || pack?.name || "Active"})`;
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
        window.location.href = data.url;
      } catch (err: any) {
        setWsNotice(err?.message || "Unable to start Google Workspace OAuth.", "err");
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
    payload: appState.workspaceMorningBriefState?.payload || null,
    ...(appState.workspaceMorningBriefState || {}),
    loading: true,
    error: "",
  };
  renderMorningBriefCard("home");
  renderMorningBriefCard("tutor");
  renderMorningBriefCard("tasks");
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
  } catch (err: any) {
    appState.workspaceMorningBriefState = {
      loading: false,
      error: err?.message || "Unable to sync morning brief.",
      payload: null,
    };
  }
  renderMorningBriefCard("home");
  renderMorningBriefCard("tutor");
  renderMorningBriefCard("tasks");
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
          : "Local Study Radar ready · Connect Google Workspace in Sign In for live Calendar/Gmail sync";
    } else {
      headlineEl.textContent = "Study Brief ready · Connect Google Workspace in Sign In for live triage";
    }
  }

  if (subEl) {
    subEl.textContent = st.error
      ? st.error
      : brief?.summary || "Connect Google Workspace accounts in Sign In for live Calendar, Gmail & Tasks triage.";
  }

  if (bodyEl) {
    if (st.loading) {
      bodyEl.innerHTML = `<div class="meta">Loading brief items...</div>`;
    } else if (!events.length && !tasks.length && !emails.length) {
      const pack = getActiveDomainPack();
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

export function bindMorningBriefPanelEvents(surface = "home"): void {
  if (typeof document === "undefined") return;
  if (surface === "home") {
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
  }
  const prefix = surface === "tutor" ? "tutorBrief" : surface === "tasks" ? "tasksBrief" : "homeBrief";
  const refreshBtn = domEl(`${prefix}RefreshBtn`);
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = "1";
    refreshBtn.addEventListener("click", () => void refreshWorkspaceMorningBrief({ syncDigest: true }));
  }
  const acctsBtn = domEl(`${prefix}AccountsBtn`);
  if (acctsBtn && !acctsBtn.dataset.bound) {
    acctsBtn.dataset.bound = "1";
    acctsBtn.addEventListener("click", () => domEl("topbarAuthBtn")?.click());
  }
  const closeBtn = domEl("tutorBriefCloseBtn");
  if (closeBtn && !closeBtn.dataset.bound) {
    closeBtn.dataset.bound = "1";
    closeBtn.addEventListener("click", () => {
      appState.tutorBriefOpen = false;
      domEl("tutorMorningBriefPanel")?.classList.add("hidden");
    });
  }
  const practiceBtn = domEl(`${prefix}PracticeBtn`);
  if (practiceBtn && !practiceBtn.dataset.bound) {
    practiceBtn.dataset.bound = "1";
    practiceBtn.addEventListener("click", () => {
      const box = domEl("tutorInputBox") as HTMLTextAreaElement | null;
      if (box) {
        box.value = "Create a high-yield daily practice drill targeting today's weakest topics.";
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
