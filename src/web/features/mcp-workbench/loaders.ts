import { normalizeMcpSubTab } from "../mcp-helpers.js";
import { edgeAuthHeaders, edgeRelayAwareFetch, getUnifiedEdgeEndpoints } from "../tutor-storage.js";
import { appState } from "../../core/state.js";
import { domEl } from "../../core/helpers.js";
import {
  type WorkbenchMemorySnapshot,
  type WorkbenchSecurityReport,
  reverseSseFrames,
  wb,
} from "./state.js";
import {
  getMcpBaseUrl,
  getSelectedConnector,
} from "./helpers.js";
import {
  renderTwoWayBridgeCard,
  renderReversePrimitivesSection,
  renderOverviewKpis,
  renderSharedContextCard,
  renderAutoMcpCard,
} from "./render-cards.js";
import {
  renderIdentityGatewayPane,
  renderCrossSiteTrustPane,
  renderLineagePane,
  renderPoolPane,
  renderBenchmarksPane,
  renderDesignAndRoutingPane,
} from "./render-panes.js";
import { renderMcpAppsPane } from "./render-apps-pane.js";

export async function refreshPoolAndTasks(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderOverviewKpis();
    renderPoolPane();
    return;
  }
  const base = getMcpBaseUrl();
  const [poolResp, tasksResp] = await Promise.all([
    edgeRelayAwareFetch(`${base}/pool`, { headers: edgeAuthHeaders() }).catch(() => null),
    edgeRelayAwareFetch(`${base}/tasks`, { headers: edgeAuthHeaders() }).catch(() => null),
  ]);
  if (poolResp?.ok) {
    const data = await poolResp.json().catch(() => ({}));
    if (data?.pool) appState.mcpPoolStatus = data.pool;
  }
  if (tasksResp?.ok) {
    const data = await tasksResp.json().catch(() => ({}));
    if (Array.isArray(data?.tasks)) appState.mcpAsyncTasks = data.tasks;
  }
  renderOverviewKpis();
  renderPoolPane();
}

export async function refreshMcpTelemetryAndPool(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderOverviewKpis();
    if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "benchmarks") renderBenchmarksPane();
    if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "pool") renderPoolPane();
    return;
  }
  const base = getMcpBaseUrl();
  const [metricsResp, poolResp] = await Promise.all([
    edgeRelayAwareFetch(`${base}/eval/metrics`, { headers: edgeAuthHeaders() }).catch(() => null),
    edgeRelayAwareFetch(`${base}/pool`, { headers: edgeAuthHeaders() }).catch(() => null),
  ]);
  if (metricsResp?.ok) {
    const m = await metricsResp.json().catch(() => ({}));
    if (m?.telemetry && typeof m.telemetry === "object") appState.mcpTelemetryByServer = m.telemetry;
    if (Array.isArray(m?.history)) appState.mcpEvalHistory = m.history;
  }
  if (poolResp?.ok) {
    const p = await poolResp.json().catch(() => ({}));
    if (p?.pool) appState.mcpPoolStatus = p.pool;
  }
  renderOverviewKpis();
  if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "benchmarks") renderBenchmarksPane();
  if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "pool") renderPoolPane();
}

export async function loadLineageReport(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderLineagePane();
    return;
  }
  const inp = domEl("mcpLineageSessionInput") as HTMLInputElement | null;
  const sessionId = String(inp?.value || appState.mcpLineageSessionId || "mcp-playground").trim() || "mcp-playground";
  appState.mcpLineageSessionId = sessionId;
  wb.lineageLoading = true;
  renderLineagePane();
  try {
    const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/lineage?sessionId=${encodeURIComponent(sessionId)}`, {
      headers: edgeAuthHeaders(),
    }).catch(() => null);
    if (resp?.ok) {
      const data = await resp.json().catch(() => ({}));
      if (data?.report) appState.mcpLineageReport = data.report;
    }
  } finally {
    wb.lineageLoading = false;
    renderLineagePane();
  }
}

export async function loadAutoMcpCatalog(): Promise<void> {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.isLocalExpress && appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderAutoMcpCard();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/auto/catalog`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.ok) {
      appState.mcpAutoMcpCatalog = data;
    }
  }
  renderAutoMcpCard();
}

export async function loadMcpAppsSurfaces(): Promise<void> {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.isLocalExpress && appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderMcpAppsPane();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/apps/surfaces`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.ok) {
      appState.mcpAppsSurfacesData = data;
      if (Array.isArray(data.studyEvents)) {
        wb.mcpStudyBridgeEvents = data.studyEvents;
      }
      if (data.studyMemory && typeof data.studyMemory === "object") {
        wb.mcpStudyMemorySnapshot = data.studyMemory as WorkbenchMemorySnapshot;
      }
      if (data.studySecurity && typeof data.studySecurity === "object") {
        wb.mcpStudySecurityReport = data.studySecurity as WorkbenchSecurityReport;
      }
    }
  }
  renderMcpAppsPane();
}

export async function loadSharedContextSummary(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderSharedContextCard();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/scs`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.summary) appState.mcpScsSummary = data.summary;
  }
  renderSharedContextCard();
}

export async function inspectSharedContextEntry(uri: string): Promise<void> {
  if (!uri) return;
  wb.mcpScsStatusMsg = `Reading ${uri}...`;
  renderSharedContextCard();
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/scs/read`, {
    method: "POST",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ uri, maxChars: 4000 }),
  }).catch(() => null);
  const data = await resp?.json().catch(() => ({}));
  if (resp?.ok && data?.result) {
    appState.mcpScsInspectResult = data.result;
    wb.mcpScsStatusMsg = `Dereferenced ${data.result.versionedUri || uri} (${data.result.returnedChars || 0} chars · sha256=${String(data.result.sha256 || "").slice(0, 12)})`;
  } else {
    appState.mcpScsInspectResult = data || { ok: false, error: `HTTP ${resp?.status || 0}` };
    wb.mcpScsStatusMsg = data?.error || `Failed to read ${uri} (HTTP ${resp?.status || 0})`;
  }
  renderSharedContextCard();
}

export async function loadDesignAndEcosystem(): Promise<void> {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.isLocalExpress && appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderDesignAndRoutingPane();
    return;
  }
  const base = getMcpBaseUrl();
  const conn = getSelectedConnector();
  const serverIdParam = conn?.id ? `?serverId=${encodeURIComponent(conn.id)}` : "";
  const [designResp, ecoResp] = await Promise.all([
    edgeRelayAwareFetch(`${base}/design/audit${serverIdParam}`, { headers: edgeAuthHeaders() }).catch(() => null),
    edgeRelayAwareFetch(`${base}/ecosystem`, { headers: edgeAuthHeaders() }).catch(() => null),
    loadAutoMcpCatalog(),
  ]);
  if (designResp?.ok) {
    const data = await designResp.json().catch(() => ({}));
    if (data?.report) appState.mcpDesignReport = data.report;
  }
  if (ecoResp?.ok) {
    const data = await ecoResp.json().catch(() => ({}));
    if (data?.report) {
      appState.mcpEcosystemReport = data.report;
      if (data.report?.routingPreview?.routingConfig) {
        appState.mcpRoutingConfig = data.report.routingPreview.routingConfig;
      }
    }
  }
  renderDesignAndRoutingPane();
}

export async function loadIdentityGatewaySummary(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderOverviewKpis();
    if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "security") renderIdentityGatewayPane();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/identity-gateway`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.summary) appState.mcpGatewaySummary = data.summary;
  }
  renderOverviewKpis();
  if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "security") {
    renderIdentityGatewayPane();
  }
}

export async function loadCrossSiteTrustSummary(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "security") renderCrossSiteTrustPane();
    return;
  }
  const sessionId = String(appState.mcpLineageSessionId || "mcp-playground").trim();
  const resp = await edgeRelayAwareFetch(
    `${getMcpBaseUrl()}/trust-boundary/summary?sessionId=${encodeURIComponent(sessionId)}`,
    { headers: edgeAuthHeaders() }
  ).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.summary) appState.mcpCrossSiteSummary = data.summary;
  }
  if (normalizeMcpSubTab(appState.mcpActiveSubTab) === "security") {
    renderCrossSiteTrustPane();
  }
}

export async function loadTwoWayBridgeSummary(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderTwoWayBridgeCard();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/two-way/events`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.summary) appState.mcpTwoWaySummary = data.summary;
  }
  renderTwoWayBridgeCard();
}

export async function loadReversePrimitivesSummary(): Promise<void> {
  if (appState.edgeAuthState?.checked && !appState.edgeWorkspaceUnlocked) {
    renderReversePrimitivesSection();
    return;
  }
  const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/reverse/overview`, {
    headers: edgeAuthHeaders(),
  }).catch(() => null);
  if (resp?.ok) {
    const data = await resp.json().catch(() => ({}));
    if (data?.summary) appState.mcpReverseSummary = data.summary;
  }
  renderReversePrimitivesSection();
}

export async function connectReverseSseStream(): Promise<void> {
  if (wb.reverseSseController) {
    wb.reverseSseController.abort();
    wb.reverseSseController = null;
    appState.mcpReverseSseConnected = false;
    renderReversePrimitivesSection();
    return;
  }
  const controller = new AbortController();
  wb.reverseSseController = controller;
  appState.mcpReverseSseConnected = true;
  renderReversePrimitivesSection();
  try {
    const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/reverse/stream`, {
      method: "GET",
      headers: edgeAuthHeaders({ Accept: "text/event-stream" }),
      signal: controller.signal,
    });
    if (!resp?.ok || !resp.body) {
      throw new Error(`SSE stream rejected (${resp?.status || 0})`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let splitIdx = buffer.indexOf("\n\n");
      while (splitIdx >= 0) {
        const block = buffer.slice(0, splitIdx);
        buffer = buffer.slice(splitIdx + 2);
        splitIdx = buffer.indexOf("\n\n");
        if (!block.trim() || block.startsWith(":")) continue;
        let eventName = "message";
        const dataLines: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        const rawData = dataLines.join("\n");
        if (!rawData) continue;
        try {
          const parsed = JSON.parse(rawData);
          if (eventName === "hello" && parsed?.summary) {
            appState.mcpReverseSummary = parsed.summary;
          }
          reverseSseFrames.unshift({ type: parsed?.type || eventName, ...parsed });
          if (reverseSseFrames.length > 10) reverseSseFrames.length = 10;
          renderReversePrimitivesSection();
          if (eventName === "mcp_reverse") {
            void loadReversePrimitivesSummary();
            void loadTwoWayBridgeSummary();
            if (wb.onReloadConnectorsGlobal) void wb.onReloadConnectorsGlobal();
          }
        } catch {}
      }
    }
  } catch (err: any) {
    if (err?.name !== "AbortError") {
      wb.reverseSubStatusMsg = `SSE closed: ${String(err?.message || "stream ended")}`;
    }
  } finally {
    if (wb.reverseSseController === controller) {
      wb.reverseSseController = null;
      appState.mcpReverseSseConnected = false;
      renderReversePrimitivesSection();
    }
  }
}

export async function refreshMcpWorkbenchForTab(subTab = appState.mcpActiveSubTab): Promise<void> {
  const normalized = normalizeMcpSubTab(subTab);
  if (normalized === "marketplace") {
    await Promise.all([loadTwoWayBridgeSummary(), loadReversePrimitivesSummary()]);
  } else if (normalized === "security") {
    await Promise.all([loadIdentityGatewaySummary(), loadCrossSiteTrustSummary(), loadLineageReport()]);
  } else if (normalized === "pool") {
    await Promise.all([refreshPoolAndTasks(), loadMcpAppsSurfaces(), loadSharedContextSummary()]);
  } else if (normalized === "benchmarks") {
    await refreshMcpTelemetryAndPool();
  } else if (normalized === "design") {
    await loadDesignAndEcosystem();
  }
}

wb.refreshPoolAndTasks = refreshPoolAndTasks;
wb.inspectSharedContextEntry = inspectSharedContextEntry;
wb.refreshMcpWorkbenchForTab = refreshMcpWorkbenchForTab;
