import { appState } from "../core/state.js";
import { copyText, domEl, sanitizeSafeUrl, setBannerNotice } from "../core/helpers.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import { buildCuratedDirectoryStatusList } from "../../research/mcp/mcp-directory.js";
import {
  MCP_MARKETPLACE_CATALOG,
  mergeMcpMarketplaceWithRegistry,
} from "../../research/mcp/mcp-directory.js";
import { canAccessMcpApi, normalizeMcpSubTab, resolveMarketplaceConnectStrategy } from "./mcp-helpers.js";
import {
  bindMcpWorkbenchEvents,
  getMcpBaseUrl,
  loadIdentityGatewaySummary,
  loadReversePrimitivesSummary,
  loadTwoWayBridgeSummary,
  refreshMcpTelemetryAndPool,
  refreshMcpWorkbenchForTab,
  renderMcpWorkbench,
  switchMcpSubTab,
} from "./mcp-workbench.js";
import { edgeAuthHeaders, edgeRelayAwareFetch, getUnifiedEdgeEndpoints } from "./tutor-storage.js";

function isMcpApiAccessible(): boolean {
  const endpoints = getUnifiedEdgeEndpoints();
  return canAccessMcpApi(appState.edgeAuthState, {
    isLocalExpress: Boolean(endpoints?.isLocalExpress),
    unlocked: Boolean(appState.edgeWorkspaceUnlocked),
  });
}

let marketplaceSearchTimer: any = null;
let activeTokenTarget: { providerId: string; name: string; endpoint: string; oauthMode: string } | null = null;

function setMcpDirectoryNotice(msg: string, tone = "info"): void {
  setBannerNotice("tutorMcpDirectoryNotice", msg, tone);
}

function setMcpFormNotice(msg: string, tone = "info"): void {
  setBannerNotice("tutorMcpFormNotice", msg, tone);
}

function authModeLabel(item: any): string {
  if (item?.connected) return "Connected";
  if (item?.transport === "stdio" || item?.oauthMode === "local_stdio") return "Local package";
  if (item?.oauthMode === "public") return "1-Click HTTP";
  if (item?.oauthMode === "oauth21_dcr" || item?.oauth21Ready) return "OAuth 2.1";
  if (item?.oauthConfigured) return "OAuth Ready";
  return "Token / OAuth";
}

function buildUnifiedMarketplaceItems(connectors: any[]): any[] {
  const q = String(appState.mcpMarketplaceQuery || "").trim();
  const cat = String(appState.mcpMarketplaceCategory || "all");
  const serverItems = Array.isArray(appState.mcpMarketplaceServerItems) && appState.mcpMarketplaceServerItems.length
    ? appState.mcpMarketplaceServerItems
    : [];
  const curatedProviders =
    Array.isArray(appState.mcpDirectoryProviders) && appState.mcpDirectoryProviders.length
      ? appState.mcpDirectoryProviders
      : buildCuratedDirectoryStatusList({ connectors, env: {}, appUrl: window.location.origin });

  const curatedById = new Map<string, any>();
  for (const p of curatedProviders) {
    curatedById.set(String(p.providerId || p.id || "").toLowerCase(), p);
  }

  const baseItems = mergeMcpMarketplaceWithRegistry({
    catalog: MCP_MARKETPLACE_CATALOG,
    registryItems: serverItems,
    connectors,
    query: q,
    category: cat,
  });

  return baseItems.map((item: any) => {
    const curated = curatedById.get(String(item.providerId || item.id || "").toLowerCase());
    if (!curated) return item;
    return {
      ...item,
      connected: Boolean(curated.connected || item.connected),
      oauthConfigured: Boolean(curated.oauthConfigured),
      connectorId: curated.connectorId || item.connectorId,
    };
  });
}

async function handleOneClickConnect(item: any, btn?: HTMLButtonElement | null): Promise<void> {
  if (!item) return;
  const origText = btn?.textContent || "Connect";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Connecting...";
  }
  const base = getMcpBaseUrl();
  try {
    const strategy = resolveMarketplaceConnectStrategy(item);
    if (strategy.kind === "curated_oauth_url") {
      const resp = await edgeRelayAwareFetch(`${base}/oauth/${encodeURIComponent(strategy.providerId)}/url`, {
        headers: edgeAuthHeaders(),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.url) {
        const safeUrl = sanitizeSafeUrl(data.url);
        if (safeUrl) {
          window.location.href = safeUrl;
          return;
        }
      }
      openTokenDrawerForItem(item, data?.error || "OAuth app credentials are not configured on this server — connect via personal access token.");
      return;
    }

    if (strategy.kind === "open_token_drawer") {
      openTokenDrawerForItem(item);
      return;
    }

    const resp = await edgeRelayAwareFetch(`${base}/registry/connect`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        name: item.name,
        providerId: item.providerId || item.id,
        connectorId: item.connectorId,
        transport: item.transport || "streamable_http",
        endpoint: item.endpoint || "",
        command: item.command || "",
        args: Array.isArray(item.args) ? item.args : [],
        oauthMode: item.oauthMode || "",
        registryName: item.registryName || "",
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (data?.action === "oauth_redirect" && data?.url) {
      const safeUrl = sanitizeSafeUrl(data.url);
      if (safeUrl) {
        window.location.href = safeUrl;
        return;
      }
    }
    if (data?.action === "needs_token") {
      openTokenDrawerForItem(item, data?.message || "");
      return;
    }
    if (resp.ok && data?.action === "connected") {
      setMcpDirectoryNotice(`Connected ${item.name}.`, "ok");
      await loadMcpConnectors({ quiet: true });
      return;
    }
    setMcpDirectoryNotice(data?.error || data?.discoveryError || `Unable to connect ${item.name}.`, "err");
  } catch (err: any) {
    setMcpDirectoryNotice(err?.message || `Unable to connect ${item.name}.`, "err");
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

function openTokenDrawerForItem(item: any, hint = ""): void {
  const pid = String(item?.providerId || item?.id || "").trim();
  activeTokenTarget = {
    providerId: pid,
    name: String(item?.name || pid),
    endpoint: String(item?.endpoint || ""),
    oauthMode: String(item?.oauthMode || ""),
  };
  appState.mcpTokenDrawerProviderId = pid;
  const titleEl = domEl("tutorMcpTokenDrawerTitle");
  const hintEl = domEl("tutorMcpTokenDrawerHint");
  if (titleEl) titleEl.textContent = `Connect ${activeTokenTarget.name} via Access Token`;
  if (hintEl) hintEl.textContent = hint || (activeTokenTarget.endpoint ? activeTokenTarget.endpoint : "");
  renderMcpSection();
}

export async function refreshMarketplaceCatalog(): Promise<void> {
  if (!isMcpApiAccessible()) {
    renderMcpSection();
    return;
  }
  const q = encodeURIComponent(String(appState.mcpMarketplaceQuery || "").trim());
  const cat = encodeURIComponent(String(appState.mcpMarketplaceCategory || "all"));
  try {
    const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/marketplace?q=${q}&category=${cat}`, {
      headers: edgeAuthHeaders(),
    }).catch(() => null);
    if (resp?.ok) {
      const data = await resp.json().catch(() => ({}));
      if (Array.isArray(data?.items)) {
        appState.mcpMarketplaceServerItems = data.items;
      }
      renderMcpSection();
    }
  } catch {}
}

export function renderMcpSection(): void {
  const sumEl = domEl("tutorMcpSummary");
  const routingSumEl = domEl("tutorRoutingMcpSummary");
  const listEl = domEl("tutorMcpList");
  const dirGrid = domEl("tutorMcpDirectoryGrid");
  const cbText = domEl("tutorMcpCallbackUrlText");
  const cbHint = domEl("tutorMcpCallbackEnvHint");
  const cbBox = domEl("tutorMcpCallbackHelpBox");
  const addForm = domEl("tutorMcpAddForm");
  const tokenDrawer = domEl("tutorMcpTokenDrawer");

  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const isLockedOut = !isMcpApiAccessible();
  domEl("view-mcp")?.classList.toggle("mcp-locked", isLockedOut && !connectors.length);
  const enabledCount = connectors.filter((c: any) => c.enabled !== false).length;
  const toolTotal = connectors.reduce((acc: number, c: any) => acc + (Array.isArray(c?.tools) ? c.tools.length : 0), 0);
  const resourceCount = Array.isArray(appState.mcpResources) && appState.mcpResources.length
    ? appState.mcpResources.length
    : connectors.reduce((acc: number, c: any) => acc + (Array.isArray(c?.resources) ? c.resources.length : 0), 0);
  if (sumEl) {
    sumEl.textContent = appState.mcpLoadError
      ? appState.mcpLoadError
      : isLockedOut && !connectors.length
        ? "Sign in to connect study tools and external apps."
        : `${connectors.length} active · ${enabledCount} enabled · ${toolTotal} tool(s) · ${resourceCount} resource(s)`;
  }
  if (routingSumEl) {
    routingSumEl.textContent = isLockedOut && !connectors.length
      ? "Sign in required to inspect connectors"
      : `${connectors.length} connector(s) · ${enabledCount} enabled · ${toolTotal} tools`;
  }

  if (cbText) cbText.textContent = appState.mcpDirectoryCallbackUrl || `${window.location.origin}/auth/callback`;
  if (cbHint) {
    const readyProviders = (Array.isArray(appState.mcpDirectoryProviders) ? appState.mcpDirectoryProviders : [])
      .filter((p: any) => p.oauthConfigured)
      .map((p: any) => p.name || p.providerId);
    cbHint.textContent = readyProviders.length
      ? `Server OAuth ready for: ${readyProviders.join(", ")}. Remote OAuth 2.1 DCR uses /.well-known/oauth-client.json automatically.`
      : "No curated OAuth client secrets detected in env — use 1-Click OAuth 2.1 DCR connectors or paste a PAT via Token.";
  }
  if (cbBox) cbBox.classList.toggle("hidden", !appState.mcpCallbackHelpOpen);
  if (addForm) addForm.classList.toggle("hidden", !appState.mcpAddOpen);
  if (tokenDrawer) tokenDrawer.classList.toggle("hidden", !appState.mcpTokenDrawerProviderId);

  if (dirGrid) {
    const items = buildUnifiedMarketplaceItems(connectors);
    const itemsById = new Map<string, any>();
    const visible = items.slice(0, 12);
    for (const item of visible) {
      itemsById.set(String(item.id || item.providerId || item.connectorId), item);
    }

    dirGrid.innerHTML = visible.length
      ? visible
          .map((item: any) => {
            const key = String(item.id || item.providerId || item.connectorId);
            const connected = Boolean(item.connected);
            const statusLabel = authModeLabel(item);
            return `
              <div class="tutor-mcp-dir-card ${connected ? "connected" : ""}">
                <div class="tutor-mcp-dir-top">
                  <div class="tutor-mcp-dir-brand">
                    <span class="tutor-mcp-dir-name">${escapeHtml(item.name || key)}</span>
                  </div>
                  <span class="tutor-mcp-dir-status ${connected ? "connected" : item.oauth21Ready ? "oauth" : ""}">${escapeHtml(statusLabel)}</span>
                </div>
                <div class="tutor-mcp-dir-tagline">${escapeHtml(item.tagline || item.description || "")}</div>
                <div class="tutor-mcp-dir-actions">
                  ${
                    connected
                      ? `<button type="button" class="rec-btn" data-mcp-dir-disconnect="${escapeHtml(item.connectorId || key)}" data-mcp-curated="${item.curated ? "1" : "0"}" data-mcp-pid="${escapeHtml(item.providerId || key)}">Disconnect</button>`
                      : `<button type="button" class="primary-btn" data-mcp-dir-connect="${escapeHtml(key)}">Connect</button>`
                  }
                  ${
                    !connected && (item.curated || item.endpoint)
                      ? `<button type="button" class="batch-btn" data-mcp-dir-token="${escapeHtml(key)}">Token</button>`
                      : ""
                  }
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="meta">No connectors match your search. Try another term or add one manually.</div>`;

    dirGrid.querySelectorAll("button[data-mcp-dir-connect]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.mcpDirConnect || "";
        const item = itemsById.get(key);
        if (item) void handleOneClickConnect(item, btn);
      });
    });

    dirGrid.querySelectorAll("button[data-mcp-dir-token]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.mcpDirToken || "";
        const item = itemsById.get(key) || { providerId: key, name: key, endpoint: "" };
        openTokenDrawerForItem(item);
      });
    });

    dirGrid.querySelectorAll("button[data-mcp-dir-disconnect]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const connId = btn.dataset.mcpDirDisconnect;
        const pid = btn.dataset.mcpPid;
        const isCurated = btn.dataset.mcpCurated === "1";
        if (isCurated && pid) {
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/${encodeURIComponent(pid)}/disconnect`, {
            method: "POST",
            headers: edgeAuthHeaders(),
          }).catch(() => {});
        } else if (connId) {
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(connId)}`, {
            method: "DELETE",
            headers: edgeAuthHeaders(),
          }).catch(() => {});
        }
        await loadMcpConnectors({ quiet: true });
      });
    });
  }

  if (listEl) {
    if (!connectors.length) {
      listEl.innerHTML = isLockedOut
        ? `<div class="tutor-mcp-card mcp-locked-cta-card"><div class="tutor-mcp-card-head"><div><div class="tutor-mcp-card-title">Sign in to connect tools</div><div class="tutor-mcp-card-meta">Unlock built-in study tools, web search, and external app connectors for this workspace.</div></div><div class="tutor-mcp-card-actions"><button type="button" class="primary-btn" id="mcpInlineUnlockBtn">Sign In</button></div></div></div>`
        : `<div class="meta">No custom MCP servers added yet. Connect from Marketplace or + Add Connector above.</div>`;
      domEl("mcpInlineUnlockBtn")?.addEventListener("click", () => {
        domEl("topbarAuthBtn")?.click();
      });
    } else {
      listEl.innerHTML = connectors
        .map((c: any) => {
          const toolCount = Array.isArray(c.tools) ? c.tools.length : 0;
          const connResources = Array.isArray(c.resources) ? c.resources.length : 0;
          const isOn = c.enabled !== false;
          const isBuiltIn = Boolean(c.builtIn || c.transport === "builtin");
          const endpointNote = c.id === "realtime-web-search" ? " · /api/mcp/web-search" : "";
          const credMode = String(c.gatewayAuthPolicy?.credentialMode || "");
          const authBadgeNote =
            credMode === "google_sso_rfc8693"
              ? " · Google SSO (RFC 8693)"
              : credMode === "oauth21_pkce"
                ? " · OAuth 2.1"
                : credMode === "byot"
                  ? " · BYOT Token"
                  : credMode === "service_account"
                    ? " · Service Acct"
                    : credMode === "none"
                      ? " · Unauth (Risk)"
                      : "";
          const transportLabel = c.transport === "webmcp_bridge" ? "WebMCP Bridge" : c.transport || "http";
          const execTier = c.proxyExecutionTier === "confirm" || c.proxyExecutionTier === "sandbox" ? c.proxyExecutionTier : "direct";
          return `
            <div class="tutor-mcp-card ${isOn ? "" : "disabled"}">
              <div class="tutor-mcp-card-head">
                <div>
                  <div class="tutor-mcp-card-title">${escapeHtml(c.name || c.id)}</div>
                  <div class="tutor-mcp-card-meta">${escapeHtml(transportLabel)} · ${toolCount} tool(s)${connResources ? ` · ${connResources} resource(s)` : ""} · Tier: ${escapeHtml(execTier)}${escapeHtml(endpointNote)}${escapeHtml(authBadgeNote)} · ${isOn ? "Enabled" : "Paused"}</div>
                </div>
                <div class="tutor-mcp-card-actions">
                  <select class="mcp-card-tier-select" data-mcp-tier-select="${escapeHtml(c.id)}" aria-label="Execution tier for ${escapeHtml(c.name || c.id)}">
                    <option value="direct" ${execTier === "direct" ? "selected" : ""}>Tier: Direct</option>
                    <option value="confirm" ${execTier === "confirm" ? "selected" : ""}>Tier: Confirm</option>
                    <option value="sandbox" ${execTier === "sandbox" ? "selected" : ""}>Tier: Sandbox</option>
                  </select>
                  <button type="button" class="batch-btn" data-mcp-inspect="${escapeHtml(c.id)}">Inspect</button>
                  <button type="button" class="batch-btn" data-mcp-toggle="${escapeHtml(c.id)}" aria-pressed="${String(isOn)}">${isOn ? "Pause" : "Enable"}</button>
                  <button type="button" class="batch-btn" data-mcp-reconnect="${escapeHtml(c.id)}">Reconnect</button>
                  <button type="button" class="batch-btn" data-mcp-refresh="${escapeHtml(c.id)}">Refresh</button>
                  ${isBuiltIn ? "" : `<button type="button" class="rec-btn" data-mcp-remove="${escapeHtml(c.id)}">Remove</button>`}
                </div>
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll("select[data-mcp-tier-select]").forEach((sel: any) => {
        sel.addEventListener("change", async () => {
          const id = sel.dataset.mcpTierSelect;
          const executionTier = String(sel.value || "direct");
          if (!id) return;
          sel.disabled = true;
          try {
            const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/execution-tier`, {
              method: "POST",
              headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify({ executionTier }),
            }).catch(() => null);
            const data = await resp?.json().catch(() => null);
            if (resp?.ok) {
              const list = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
              const idx = list.findIndex((c: any) => c && c.id === id);
              if (idx >= 0) {
                list[idx] = data?.connector ? data.connector : { ...list[idx], proxyExecutionTier: executionTier };
              }
              renderMcpSection();
              return;
            }
            await loadMcpConnectors({ quiet: true });
          } finally {
            sel.disabled = false;
          }
        });
      });

      listEl.querySelectorAll("button[data-mcp-inspect]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.mcpInspect;
          if (!id) return;
          appState.mcpSelectedConnectorId = id;
          appState.mcpInspectedId = id;
          switchMcpSubTab("security");
        });
      });

      listEl.querySelectorAll("button[data-mcp-toggle]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.mcpToggle;
          if (!id || btn.disabled) return;
          btn.disabled = true;
          try {
            await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/toggle`, {
              method: "POST",
              headers: edgeAuthHeaders(),
            }).catch(() => {});
            await loadMcpConnectors({ quiet: true });
          } finally {
            btn.disabled = false;
          }
        });
      });

      listEl.querySelectorAll("button[data-mcp-reconnect]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.mcpReconnect;
          if (!id) return;
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/reconnect`, {
            method: "POST",
            headers: edgeAuthHeaders(),
          }).catch(() => {});
          await loadMcpConnectors({ quiet: true });
        });
      });

      listEl.querySelectorAll("button[data-mcp-refresh]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.mcpRefresh;
          if (!id) return;
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/refresh`, {
            method: "POST",
            headers: edgeAuthHeaders(),
          }).catch(() => {});
          await loadMcpConnectors({ quiet: true });
        });
      });

      listEl.querySelectorAll("button[data-mcp-remove]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.mcpRemove;
          if (!id) return;
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers: edgeAuthHeaders(),
          }).catch(() => {});
          await loadMcpConnectors({ quiet: true });
        });
      });
    }
  }
  renderMcpWorkbench();
}

export function bindMcpUiEvents(): void {
  if (typeof document === "undefined") return;
  const toggleBtn = domEl("tutorMcpToggleAddBtn");
  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "1";
    toggleBtn.addEventListener("click", () => {
      appState.mcpAddOpen = !appState.mcpAddOpen;
      toggleBtn.setAttribute("aria-expanded", String(appState.mcpAddOpen));
      renderMcpSection();
    });
  }
  const reloadBtn = domEl("tutorMcpReloadBtn");
  if (reloadBtn && !reloadBtn.dataset.bound) {
    reloadBtn.dataset.bound = "1";
    reloadBtn.addEventListener("click", () => void loadMcpConnectors({ quiet: false }));
  }
  const cbBtn = domEl("tutorMcpCallbackHelpBtn");
  if (cbBtn && !cbBtn.dataset.bound) {
    cbBtn.dataset.bound = "1";
    cbBtn.addEventListener("click", () => {
      appState.mcpCallbackHelpOpen = !appState.mcpCallbackHelpOpen;
      cbBtn.setAttribute("aria-expanded", String(appState.mcpCallbackHelpOpen));
      renderMcpSection();
    });
  }
  const copyCbBtn = domEl("tutorMcpCopyCallbackBtn");
  if (copyCbBtn && !copyCbBtn.dataset.bound) {
    copyCbBtn.dataset.bound = "1";
    copyCbBtn.addEventListener("click", () => {
      void copyText(appState.mcpDirectoryCallbackUrl || `${window.location.origin}/auth/callback`, copyCbBtn);
    });
  }
  const copyProxyBtn = domEl("mcpProxyCopyUrlBtn");
  if (copyProxyBtn && !copyProxyBtn.dataset.bound) {
    copyProxyBtn.dataset.bound = "1";
    copyProxyBtn.addEventListener("click", () => {
      void copyText(`${window.location.origin}/api/mcp/proxy`, copyProxyBtn);
    });
  }
  const searchInp = domEl("tutorMcpMarketplaceSearch") as HTMLInputElement | null;
  if (searchInp && !searchInp.dataset.bound) {
    searchInp.dataset.bound = "1";
    searchInp.addEventListener("input", () => {
      appState.mcpMarketplaceQuery = searchInp.value || "";
      renderMcpSection();
      clearTimeout(marketplaceSearchTimer);
      marketplaceSearchTimer = setTimeout(() => void refreshMarketplaceCatalog(), 280);
    });
  }
  const cats = domEl("tutorMcpMarketplaceCats");
  if (cats && !cats.dataset.bound) {
    cats.dataset.bound = "1";
    cats.querySelectorAll("button[data-mcp-cat]").forEach((b: any) => {
      b.addEventListener("click", () => {
        appState.mcpMarketplaceCategory = b.dataset.mcpCat || "all";
        cats.querySelectorAll("button[data-mcp-cat]").forEach((x: any) => {
          x.classList.toggle("active", x === b);
          x.setAttribute("aria-selected", String(x === b));
        });
        renderMcpSection();
        void refreshMarketplaceCatalog();
      });
    });
  }
  const cancelTokenBtn = domEl("tutorMcpTokenCancelBtn");
  if (cancelTokenBtn && !cancelTokenBtn.dataset.bound) {
    cancelTokenBtn.dataset.bound = "1";
    cancelTokenBtn.addEventListener("click", () => {
      appState.mcpTokenDrawerProviderId = "";
      activeTokenTarget = null;
      renderMcpSection();
    });
  }
  const tokenForm = domEl("tutorMcpTokenDrawer");
  if (tokenForm && !tokenForm.dataset.bound) {
    tokenForm.dataset.bound = "1";
    tokenForm.addEventListener("submit", async (e: Event) => {
      e.preventDefault();
      const pid = appState.mcpTokenDrawerProviderId;
      const token = String((domEl("tutorMcpTokenInput") as HTMLInputElement | null)?.value || "").trim();
      const executionMode = String((domEl("tutorMcpTokenExecSelect") as HTMLSelectElement | null)?.value || "hybrid");
      const writePolicy = String((domEl("tutorMcpTokenPolicySelect") as HTMLSelectElement | null)?.value || "ask");
      if (!pid || !token) return;
      const isCurated = ["slack", "notion", "github", "linear"].includes(pid.toLowerCase());
      const resp = isCurated
        ? await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/${encodeURIComponent(pid)}/token`, {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ token, executionMode, writePolicy }),
          }).catch(() => null)
        : await edgeRelayAwareFetch(`${getMcpBaseUrl()}/registry/connect`, {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              name: activeTokenTarget?.name || pid,
              providerId: pid,
              endpoint: activeTokenTarget?.endpoint || "",
              authToken: token,
              writePolicy,
            }),
          }).catch(() => null);
      if (resp?.ok) {
        const connectedLabel = activeTokenTarget?.name || pid;
        appState.mcpTokenDrawerProviderId = "";
        activeTokenTarget = null;
        const inp = domEl("tutorMcpTokenInput") as HTMLInputElement | null;
        if (inp) inp.value = "";
        setMcpDirectoryNotice(`Connected ${connectedLabel}.`, "ok");
        await loadMcpConnectors({ quiet: true });
      } else {
        const errData = await resp?.json().catch(() => ({}));
        setMcpDirectoryNotice(errData?.error || "Failed to connect with that token.", "err");
      }
    });
  }
  const transportSel = domEl("tutorMcpTransportSelect") as HTMLSelectElement | null;
  if (transportSel && !transportSel.dataset.bound) {
    transportSel.dataset.bound = "1";
    transportSel.addEventListener("change", () => {
      const mode = transportSel.value || "http";
      const isHttp = mode === "http";
      const isStdio = mode === "stdio";
      const isJson = mode === "server_json";
      domEl("tutorMcpHttpFields")?.classList.toggle("hidden", !isHttp);
      domEl("tutorMcpOAuthBar")?.classList.toggle("hidden", !isHttp);
      domEl("tutorMcpStdioFields")?.classList.toggle("hidden", !isStdio);
      domEl("tutorMcpServerJsonFields")?.classList.toggle("hidden", !isJson);
    });
  }
  const discoverBtn = domEl("tutorMcpDiscoverBtn");
  if (discoverBtn && !discoverBtn.dataset.bound) {
    discoverBtn.dataset.bound = "1";
    discoverBtn.addEventListener("click", async () => {
      const endpoint = String((domEl("tutorMcpEndpointInput") as HTMLInputElement | null)?.value || "").trim();
      const statusEl = domEl("tutorMcpDiscoverStatus");
      const authBtn = domEl("tutorMcpRemoteOAuthBtn");
      if (!endpoint) {
        setMcpFormNotice("Enter an https:// MCP endpoint first.", "err");
        return;
      }
      if (statusEl) statusEl.textContent = "Checking OAuth 2.1 metadata...";
      const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/discover`, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ endpoint }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (resp?.ok && data?.supportsOAuth) {
        if (statusEl) statusEl.textContent = data.supportsDcr ? "OAuth 2.1 DCR ready" : "OAuth 2.1 ready";
        authBtn?.classList.remove("hidden");
        setMcpFormNotice("OAuth 2.1 supported — click Authorize via OAuth 2.1 PKCE.", "ok");
      } else {
        authBtn?.classList.add("hidden");
        if (statusEl) statusEl.textContent = "No OAuth challenge; direct or Bearer token";
        setMcpFormNotice(data?.error || "Ready for direct connect or Bearer token.", "info");
      }
    });
  }
  const remoteOAuthBtn = domEl("tutorMcpRemoteOAuthBtn");
  if (remoteOAuthBtn && !remoteOAuthBtn.dataset.bound) {
    remoteOAuthBtn.dataset.bound = "1";
    remoteOAuthBtn.addEventListener("click", async () => {
      const name = String((domEl("tutorMcpNameInput") as HTMLInputElement | null)?.value || "").trim();
      const endpoint = String((domEl("tutorMcpEndpointInput") as HTMLInputElement | null)?.value || "").trim();
      if (!endpoint) return;
      const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/remote/start`, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ name, endpoint }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      const safeRedirect = resp?.ok ? sanitizeSafeUrl(data?.url) : "";
      if (safeRedirect) {
        window.location.href = safeRedirect;
      } else {
        setMcpFormNotice(data?.error || "Could not start OAuth flow.", "err");
      }
    });
  }
  const saveConnBtn = domEl("tutorMcpSaveBtn");
  if (saveConnBtn && !saveConnBtn.dataset.bound) {
    saveConnBtn.dataset.bound = "1";
    saveConnBtn.addEventListener("click", async () => {
      const name = String((domEl("tutorMcpNameInput") as HTMLInputElement | null)?.value || "").trim();
      const transport = String((domEl("tutorMcpTransportSelect") as HTMLSelectElement | null)?.value || "http");
      const writePolicy = String((domEl("tutorMcpPolicySelect") as HTMLSelectElement | null)?.value || "ask");
      const proxyExecutionTier = String((domEl("tutorMcpExecTierSelect") as HTMLSelectElement | null)?.value || "direct");
      const endpoint = String((domEl("tutorMcpEndpointInput") as HTMLInputElement | null)?.value || "").trim();
      const authToken = String((domEl("tutorMcpAuthInput") as HTMLInputElement | null)?.value || "").trim();
      const command = String((domEl("tutorMcpCommandInput") as HTMLInputElement | null)?.value || "").trim();
      const argsRaw = String((domEl("tutorMcpArgsInput") as HTMLInputElement | null)?.value || "").trim();
      const serverJsonRaw = String((domEl("tutorMcpServerJsonInput") as HTMLTextAreaElement | null)?.value || "").trim();
      const coordOn = Boolean((domEl("tutorMcpCoordCheck") as HTMLInputElement | null)?.checked ?? true);
      const workerOn = Boolean((domEl("tutorMcpWorkerCheck") as HTMLInputElement | null)?.checked ?? true);
      const enabledRoles = [coordOn ? "coordinator" : "", workerOn ? "worker" : ""].filter(Boolean);
      if (enabledRoles.length === 0) {
        setMcpFormNotice("Select at least one role (Coordinator or Workers), or pause the connector after adding.", "err");
        return;
      }

      if (transport === "server_json") {
        if (!serverJsonRaw) {
          setMcpFormNotice("Paste a valid official server.json manifest.", "err");
          return;
        }
        let parsedManifest: any = null;
        try {
          parsedManifest = JSON.parse(serverJsonRaw);
        } catch {
          setMcpFormNotice("Invalid server.json JSON syntax.", "err");
          return;
        }
        const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/registry/connect`, {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            name,
            serverJson: parsedManifest,
            authToken,
            writePolicy: writePolicy === "read_only" ? "deny" : "ask",
            proxyExecutionTier,
            enabledRoles,
          }),
        }).catch(() => null);
        const data = await resp?.json().catch(() => ({}));
        if (data?.action === "oauth_redirect" && data?.url) {
          const safeUrl = sanitizeSafeUrl(data.url);
          if (safeUrl) {
            window.location.href = safeUrl;
            return;
          }
        }
        if (resp?.ok && data?.action === "connected") {
          appState.mcpAddOpen = false;
          setMcpFormNotice("");
          await loadMcpConnectors({ quiet: true });
          return;
        }
        setMcpFormNotice(data?.error || data?.message || "Unable to connect from server.json.", "err");
        return;
      }

      if (!name) {
        setMcpFormNotice("Enter a connector name.", "err");
        return;
      }
      const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors`, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name,
          transport: transport === "http" ? "streamable_http" : "stdio",
          endpoint,
          authToken,
          command,
          args: argsRaw ? argsRaw.split(/\s+/) : [],
          writePolicy: writePolicy === "read_only" ? "deny" : "ask",
          proxyExecutionTier,
          enabledRoles,
        }),
      }).catch(() => null);
      const data = await resp?.json().catch(() => ({}));
      if (resp?.ok) {
        appState.mcpAddOpen = false;
        setMcpFormNotice("");
        await loadMcpConnectors({ quiet: true });
      } else {
        setMcpFormNotice(data?.error || "Unable to connect MCP server.", "err");
      }
    });
  }
  const cancelAddBtn = domEl("tutorMcpCancelAddBtn");
  if (cancelAddBtn && !cancelAddBtn.dataset.bound) {
    cancelAddBtn.dataset.bound = "1";
    cancelAddBtn.addEventListener("click", () => {
      appState.mcpAddOpen = false;
      renderMcpSection();
    });
  }

  bindMcpWorkbenchEvents(async () => {
    await loadMcpConnectors({ quiet: true });
  });
}

export function enterMcpTab(subTab = ""): void {
  bindMcpUiEvents();
  const nextSub = subTab ? normalizeMcpSubTab(subTab) : normalizeMcpSubTab(appState.mcpActiveSubTab);
  switchMcpSubTab(nextSub, { load: true });
  void loadMcpConnectors({ quiet: true }).then(list => {
    if (Array.isArray(list) && list.length > 0) {
      void refreshMcpTelemetryAndPool();
      void refreshMcpWorkbenchForTab(nextSub);
    }
  });
}

export async function loadMcpConnectors(opts: { quiet?: boolean } = {}): Promise<any[]> {
  bindMcpUiEvents();
  if (!isMcpApiAccessible()) {
    renderMcpSection();
    return appState.mcpConnectors || [];
  }
  const base = getMcpBaseUrl();
  const q = encodeURIComponent(String(appState.mcpMarketplaceQuery || "").trim());
  const cat = encodeURIComponent(String(appState.mcpMarketplaceCategory || "all"));
  try {
    const [connResp, dirResp, mktResp] = await Promise.all([
      edgeRelayAwareFetch(`${base}/connectors`, { headers: edgeAuthHeaders() }).catch(() => null),
      edgeRelayAwareFetch(`${base}/directory`, { headers: edgeAuthHeaders() }).catch(() => null),
      edgeRelayAwareFetch(`${base}/marketplace?q=${q}&category=${cat}`, { headers: edgeAuthHeaders() }).catch(() => null),
    ]);
    if (connResp?.status === 401) {
      appState.mcpLoadError = "Sign in to workspace to activate built-in & external MCP connectors.";
      renderMcpSection();
      return [];
    }
    if (connResp?.ok) {
      const data = await connResp.json().catch(() => ({}));
      appState.mcpConnectors = Array.isArray(data?.connectors) ? data.connectors : [];
      appState.mcpResources = Array.isArray(data?.resources) ? data.resources : [];
      if (data?.routingConfig) appState.mcpRoutingConfig = data.routingConfig;
      if (data?.pool) appState.mcpPoolStatus = data.pool;
      if (Array.isArray(data?.asyncTasks)) appState.mcpAsyncTasks = data.asyncTasks;
      appState.mcpLoadedOnce = true;
      appState.mcpLoadError = "";
    }
    if (dirResp?.ok) {
      const dData = await dirResp.json().catch(() => ({}));
      if (Array.isArray(dData?.providers)) appState.mcpDirectoryProviders = dData.providers;
      if (dData?.callbackUrl) appState.mcpDirectoryCallbackUrl = dData.callbackUrl;
    }
    if (mktResp?.ok) {
      const mData = await mktResp.json().catch(() => ({}));
      if (Array.isArray(mData?.items)) appState.mcpMarketplaceServerItems = mData.items;
    }
  } catch (err: any) {
    if (!opts.quiet) appState.mcpLoadError = err?.message || "Failed to load MCP connectors";
  }
  renderMcpSection();
  void loadIdentityGatewaySummary();
  void loadTwoWayBridgeSummary();
  void loadReversePrimitivesSummary();
  return appState.mcpConnectors || [];
}
