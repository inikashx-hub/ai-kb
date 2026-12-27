import { getUnifiedEdgeEndpoints } from "../tutor-storage.js";
import { appState } from "../../core/state.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import { summarizeGatewayAuthPosture } from "../../../research/mcp/mcp-identity-gateway.js";
import { summarizeTwoWayBridgeOverview } from "../../../research/mcp/mcp-bidirectional-bridge.js";
import { summarizeCrossSiteTrustPosture } from "../../../research/mcp/mcp-core.js";

export function getMcpBaseUrl(): string {
  const endpoints = getUnifiedEdgeEndpoints();
  return endpoints && !endpoints.isLocalExpress && endpoints.origin
    ? `${endpoints.origin}/api/edge/mcp`
    : `${endpoints.origin}/api/mcp`;
}

export function getSelectedConnector(): any | null {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  if (!connectors.length) return null;
  const preferredId = String(appState.mcpSelectedConnectorId || appState.mcpInspectedId || "").trim();
  const found =
    connectors.find((c: any) => c.id === preferredId) ||
    connectors.find((c: any) => c.id === "study-actions") ||
    connectors[0];
  if (found?.id) {
    appState.mcpSelectedConnectorId = found.id;
    appState.mcpInspectedId = found.id;
  }
  return found || null;
}

export function syncSelectOptions(
  selectEl: HTMLSelectElement | null,
  options: Array<{ value: string; label: string }>,
  preferredValue = ""
): string {
  if (!selectEl) return preferredValue;
  const current = preferredValue || selectEl.value;
  selectEl.innerHTML = options.length
    ? options.map(opt => `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`).join("")
    : `<option value="">No items available</option>`;
  const hasMatch = options.some(opt => opt.value === current);
  if (hasMatch) {
    selectEl.value = current;
  } else if (options.length) {
    selectEl.value = options[0].value;
  }
  return selectEl.value;
}

export function formatJsonPreview(value: any): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value ?? "");
  }
}

export function getComputedGatewaySummary(): any {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const serverSum = appState.mcpGatewaySummary;
  if (serverSum && typeof serverSum === "object" && serverSum.totalConnectors === connectors.length) {
    return serverSum;
  }
  return summarizeGatewayAuthPosture(connectors, serverSum?.googleIdentity || null);
}

export function getComputedTwoWaySummary(): any {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const serverSum = appState.mcpTwoWaySummary;
  if (serverSum && typeof serverSum === "object" && Array.isArray(serverSum.sites)) {
    return serverSum;
  }
  const baseOrigin = typeof window !== "undefined" ? window.location.origin : "";
  return summarizeTwoWayBridgeOverview(connectors, baseOrigin);
}

export function getComputedCrossSiteSummary(): any {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const serverSum = appState.mcpCrossSiteSummary;
  if (serverSum && typeof serverSum === "object" && serverSum.totalConnectors === connectors.length) {
    return serverSum;
  }
  return summarizeCrossSiteTrustPosture(connectors);
}


export function buildSamplePromptArgs(promptMeta: any): Record<string, string> {
  const argsList = Array.isArray(promptMeta?.arguments) ? promptMeta.arguments : [];
  const out: Record<string, string> = {};
  for (const arg of argsList) {
    const argName = String(arg?.name || "").trim();
    if (!argName) continue;
    if (argName === "query") out[argName] = "Probability and Vector Calculus";
    else if (argName === "claim") out[argName] = "RBI repo rate update";
    else if (argName === "subject") out[argName] = "Quant";
    else if (argName === "topic") out[argName] = "Eigenvalues and Linear Algebra";
    else if (argName === "method" || argName === "path") out[argName] = argName === "method" ? "GET" : "/api/domain-packs";
    else if (arg?.required) out[argName] = "sample-input";
  }
  return out;
}

