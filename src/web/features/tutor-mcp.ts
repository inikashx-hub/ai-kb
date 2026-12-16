import { appState } from "../core/state.js";
import { copyText, domEl } from "../core/helpers.js";
import { escapeHtml } from "../../lib/studio-core.mjs";
import { buildCuratedDirectoryStatusList } from "../../lib/mcp-directory-core.mjs";
import { edgeAuthHeaders, edgeRelayAwareFetch, getUnifiedEdgeEndpoints } from "./tutor-storage.js";

function setMcpDirectoryNotice(msg: string, tone = "info"): void {
  const el = domEl("tutorMcpDirectoryNotice");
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

function setMcpFormNotice(msg: string, tone = "info"): void {
  const el = domEl("tutorMcpFormNotice");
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

function getMcpBaseUrl(): string {
  const endpoints = getUnifiedEdgeEndpoints();
  return endpoints && !endpoints.isLocalExpress && endpoints.origin
    ? `${endpoints.origin}/api/edge/mcp`
    : `${endpoints.origin}/api/mcp`;
}

export function renderMcpSection(): void {
  const sumEl = domEl("tutorMcpSummary");
  const listEl = domEl("tutorMcpList");
  const dirGrid = domEl("tutorMcpDirectoryGrid");
  const cbText = domEl("tutorMcpCallbackUrlText");
  const cbBox = domEl("tutorMcpCallbackHelpBox");
  const addForm = domEl("tutorMcpAddForm");
  const tokenDrawer = domEl("tutorMcpTokenDrawer");

  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const enabledCount = connectors.filter((c: any) => c.enabled !== false).length;
  if (sumEl) {
    sumEl.textContent = appState.mcpLoadError
      ? appState.mcpLoadError
      : `${connectors.length} configured · ${enabledCount} enabled · ${appState.mcpResources?.length || 0} resource(s)`;
  }

  if (cbText) cbText.textContent = appState.mcpDirectoryCallbackUrl || `${window.location.origin}/auth/callback`;
  if (cbBox) cbBox.classList.toggle("hidden", !appState.mcpCallbackHelpOpen);
  if (addForm) addForm.classList.toggle("hidden", !appState.mcpAddOpen);
  if (tokenDrawer) tokenDrawer.classList.toggle("hidden", !appState.mcpTokenDrawerProviderId);

  if (dirGrid) {
    const q = String(appState.mcpMarketplaceQuery || "").trim().toLowerCase();
    const cat = String(appState.mcpMarketplaceCategory || "all");
    const providers = (
      Array.isArray(appState.mcpDirectoryProviders) && appState.mcpDirectoryProviders.length
        ? appState.mcpDirectoryProviders
        : buildCuratedDirectoryStatusList({ connectors, env: {}, appUrl: window.location.origin })
    ).filter((p: any) => {
      if (cat !== "all" && p.category !== cat) return false;
      if (!q) return true;
      return `${p.name || ""} ${p.tagline || ""} ${p.id || ""}`.toLowerCase().includes(q);
    });

    dirGrid.innerHTML = providers.length
      ? providers
          .slice(0, 12)
          .map((p: any) => {
            const connected = Boolean(p.connected);
            return `
              <div class="tutor-mcp-dir-card">
                <div class="tutor-mcp-dir-top">
                  <div class="tutor-mcp-dir-brand">
                    <span class="tutor-mcp-dir-name">${escapeHtml(p.name || p.id)}</span>
                  </div>
                  <span class="tutor-mcp-dir-status ${connected ? "connected" : ""}">${connected ? "Connected" : escapeHtml(p.authKind || "OAuth / Token")}</span>
                </div>
                <div class="tutor-mcp-dir-tagline">${escapeHtml(p.tagline || p.description || "")}</div>
                <div class="tutor-mcp-dir-actions">
                  <button type="button" class="batch-btn" data-mcp-dir-token="${escapeHtml(p.id)}">${connected ? "Update Token" : "Token"}</button>
                  ${
                    connected
                      ? `<button type="button" class="rec-btn" data-mcp-dir-disconnect="${escapeHtml(p.id)}">Disconnect</button>`
                      : ""
                  }
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="meta">No curated connectors match your filter.</div>`;

    dirGrid.querySelectorAll("button[data-mcp-dir-token]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.mcpTokenDrawerProviderId = btn.dataset.mcpDirToken || "";
        const titleEl = domEl("tutorMcpTokenDrawerTitle");
        if (titleEl) titleEl.textContent = `Connect ${appState.mcpTokenDrawerProviderId} via Access Token`;
        renderMcpSection();
      });
    });

    dirGrid.querySelectorAll("button[data-mcp-dir-disconnect]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const pid = btn.dataset.mcpDirDisconnect;
        if (!pid) return;
        await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/${encodeURIComponent(pid)}/disconnect`, {
          method: "POST",
          headers: edgeAuthHeaders(),
        }).catch(() => {});
        await loadMcpConnectors({ quiet: true });
      });
    });
  }

  if (listEl) {
    if (!connectors.length) {
      listEl.innerHTML = `<div class="meta">No custom MCP servers added yet. Use Marketplace or + Add Connector above.</div>`;
    } else {
      listEl.innerHTML = connectors
        .map((c: any) => {
          const toolCount = Array.isArray(c.tools) ? c.tools.length : 0;
          const isOn = c.enabled !== false;
          return `
            <div class="tutor-mcp-card">
              <div class="tutor-mcp-card-head">
                <div>
                  <div class="tutor-mcp-card-title">${escapeHtml(c.name || c.id)}</div>
                  <div class="tutor-mcp-card-meta">${escapeHtml(c.transport || "http")} · ${toolCount} tool(s) · ${isOn ? "Enabled" : "Paused"}</div>
                </div>
                <div class="tutor-mcp-card-actions">
                  <button type="button" class="batch-btn" data-mcp-toggle="${escapeHtml(c.id)}">${isOn ? "Pause" : "Enable"}</button>
                  <button type="button" class="batch-btn" data-mcp-refresh="${escapeHtml(c.id)}">Refresh</button>
                  <button type="button" class="rec-btn" data-mcp-remove="${escapeHtml(c.id)}">Remove</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll("button[data-mcp-toggle]").forEach((btn: any) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.mcpToggle;
          if (!id) return;
          await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/toggle`, {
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
}

export function bindMcpUiEvents(): void {
  if (typeof document === "undefined") return;
  const toggleBtn = domEl("tutorMcpToggleAddBtn");
  if (toggleBtn && !toggleBtn.dataset.bound) {
    toggleBtn.dataset.bound = "1";
    toggleBtn.addEventListener("click", () => {
      appState.mcpAddOpen = !appState.mcpAddOpen;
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
  const searchInp = domEl("tutorMcpMarketplaceSearch") as HTMLInputElement | null;
  if (searchInp && !searchInp.dataset.bound) {
    searchInp.dataset.bound = "1";
    searchInp.addEventListener("input", () => {
      appState.mcpMarketplaceQuery = searchInp.value || "";
      renderMcpSection();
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
      });
    });
  }
  const cancelTokenBtn = domEl("tutorMcpTokenCancelBtn");
  if (cancelTokenBtn && !cancelTokenBtn.dataset.bound) {
    cancelTokenBtn.dataset.bound = "1";
    cancelTokenBtn.addEventListener("click", () => {
      appState.mcpTokenDrawerProviderId = "";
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
      const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/oauth/${encodeURIComponent(pid)}/token`, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ token, executionMode, writePolicy }),
      }).catch(() => null);
      if (resp?.ok) {
        appState.mcpTokenDrawerProviderId = "";
        (domEl("tutorMcpTokenInput") as HTMLInputElement | null)!.value = "";
        setMcpDirectoryNotice(`Connected ${pid}.`, "ok");
        await loadMcpConnectors({ quiet: true });
      } else {
        setMcpDirectoryNotice("Failed to save provider token.", "err");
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
      const endpoint = String((domEl("tutorMcpEndpointInput") as HTMLInputElement | null)?.value || "").trim();
      const authToken = String((domEl("tutorMcpAuthInput") as HTMLInputElement | null)?.value || "").trim();
      const command = String((domEl("tutorMcpCommandInput") as HTMLInputElement | null)?.value || "").trim();
      const argsRaw = String((domEl("tutorMcpArgsInput") as HTMLInputElement | null)?.value || "").trim();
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
          writePolicy,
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
  domEl("tutorMcpCancelAddBtn")?.addEventListener("click", () => {
    appState.mcpAddOpen = false;
    renderMcpSection();
  });
}

export async function loadMcpConnectors(opts: { quiet?: boolean } = {}): Promise<any[]> {
  bindMcpUiEvents();
  const base = getMcpBaseUrl();
  try {
    const [connResp, dirResp] = await Promise.all([
      edgeRelayAwareFetch(`${base}/connectors`, { headers: edgeAuthHeaders() }).catch(() => null),
      edgeRelayAwareFetch(`${base}/directory`, { headers: edgeAuthHeaders() }).catch(() => null),
    ]);
    if (connResp?.ok) {
      const data = await connResp.json().catch(() => ({}));
      appState.mcpConnectors = Array.isArray(data?.connectors) ? data.connectors : [];
      appState.mcpResources = Array.isArray(data?.resources) ? data.resources : [];
      appState.mcpLoadedOnce = true;
      appState.mcpLoadError = "";
    }
    if (dirResp?.ok) {
      const dData = await dirResp.json().catch(() => ({}));
      if (Array.isArray(dData?.providers)) appState.mcpDirectoryProviders = dData.providers;
      if (dData?.callbackUrl) appState.mcpDirectoryCallbackUrl = dData.callbackUrl;
    }
  } catch (err: any) {
    if (!opts.quiet) appState.mcpLoadError = err?.message || "Failed to load MCP connectors";
  }
  renderMcpSection();
  return appState.mcpConnectors || [];
}
