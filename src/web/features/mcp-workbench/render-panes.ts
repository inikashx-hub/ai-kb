import { mountSandboxedSrcdocIframe, unmountSandboxedSrcdocIframe } from "../tutor-coding.js";
import { edgeAuthHeaders, edgeRelayAwareFetch } from "../tutor-storage.js";
import { buildToolArgsTemplate } from "../mcp-helpers.js";
import { dispatchMcpAppsAction, renderMcpAppsPane } from "./render-apps-pane.js";
import { appState } from "../../core/state.js";
import { domEl } from "../../core/helpers.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import {
  auditMcpConnectorSecurity,
  classifyMcpToolAccess,
} from "../../../research/mcp/mcp-core.js";
import {
  MCP_EVAL_SUITES,
  MCP_FAULT_PROFILES,
} from "../../../research/mcp/mcp-eval.js";
import { MCP_INTERFACE_PROFILES } from "../../../research/mcp/mcp-design.js";
import {
  MCP_ROUTING_MODES,
  normalizeEcosystemRoutingConfig,
} from "../../../research/mcp/mcp-core.js";
import { normalizeGatewayAuthPolicy } from "../../../research/mcp/mcp-identity-gateway.js";
import { DEFAULT_MCP_WEB_SURFACES } from "../../../research/mcp/mcp-protocol.js";
import { wb } from "./state.js";
import {
  getMcpBaseUrl,
  getSelectedConnector,
  syncSelectOptions,
  formatJsonPreview,
  getComputedGatewaySummary,
  getComputedCrossSiteSummary,
} from "./helpers.js";
import {
  renderSharedContextCard,
  renderAutoMcpCard,
} from "./render-cards.js";

export function renderPlaygroundPane(): void {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const serverSel = domEl("mcpPlayServerSelect") as HTMLSelectElement | null;
  const toolSel = domEl("mcpPlayToolSelect") as HTMLSelectElement | null;
  const argsInput = domEl("mcpPlayArgsInput") as HTMLTextAreaElement | null;
  const descEl = domEl("mcpPlayToolDesc");
  const sessionInp = domEl("mcpPlaySessionInput") as HTMLInputElement | null;

  if (sessionInp && !sessionInp.value.trim()) {
    sessionInp.value = appState.mcpLineageSessionId || "mcp-playground";
  }

  const serverId = syncSelectOptions(
    serverSel,
    connectors.map((c: any) => ({
      value: String(c.id),
      label: `${c.name || c.id}${c.enabled === false ? " [Paused]" : ""}`,
    })),
    appState.mcpSelectedConnectorId || "study-actions"
  );
  const activeConn = connectors.find((c: any) => c.id === serverId) || connectors[0] || null;
  const tools = Array.isArray(activeConn?.tools) ? activeConn.tools : [];
  const toolName = syncSelectOptions(
    toolSel,
    tools.map((t: any) => ({
      value: String(t.name),
      label: `${t.name} [${classifyMcpToolAccess(t).toUpperCase()}]`,
    }))
  );
  const toolMeta = tools.find((t: any) => t.name === toolName) || null;
  if (descEl) {
    descEl.textContent = toolMeta
      ? `${classifyMcpToolAccess(toolMeta).toUpperCase()} · ${toolMeta.description || "No description"}`
      : "No tools exposed on the selected connector.";
  }

  const key = `${serverId}::${toolName}`;
  if (argsInput && key !== wb.playgroundSelectedKey) {
    wb.playgroundSelectedKey = key;
    wb.playgroundArgsDirty = false;
    argsInput.value = toolMeta ? buildToolArgsTemplate(toolMeta.inputSchema) : "{}";
  }

  const playStatus = domEl("mcpPlayStatusMeta");
  const playPre = domEl("mcpPlayResultPre");
  const playRes = appState.mcpPlaygroundResult;
  if (playStatus) {
    if (wb.playgroundLoading) {
      playStatus.textContent = "Executing MCP tool...";
    } else if (playRes?.crossSiteBlocked && playRes?.requiresHitl) {
      playStatus.textContent = `HITL Gate Triggered: ${playRes.error || "Cross-site write requires explicit user confirmation."} Tick "Approve Cross-Site Write (HITL)" and re-run to confirm.`;
    } else if (playRes?.error) {
      playStatus.textContent = `Blocked / Failed: ${playRes.error}`;
    } else if (playRes?.executed) {
      const scanNote = playRes.security?.flagged ? `Inbound scan flagged (${playRes.security.risk})` : "Inbound clean";
      const citeNote = playRes.citeKey ? ` · Cite ${playRes.citeKey}` : "";
      playStatus.textContent = `${playRes.ok ? "Executed cleanly" : "Tool returned error"} · ${scanNote}${citeNote}`;
    }
  }
  if (playPre) {
    const hasOut = Boolean(playRes && (playRes.content !== undefined || playRes.result !== undefined || playRes.error));
    playPre.classList.toggle("hidden", !hasOut);
    if (hasOut) {
      playPre.textContent = playRes.error
        ? formatJsonPreview(playRes)
        : String(playRes.content || formatJsonPreview(playRes.result));
    }
  }

  // Resources selector + output
  const resSel = domEl("mcpResSelect") as HTMLSelectElement | null;
  const resUriInp = domEl("mcpResUriInput") as HTMLInputElement | null;
  const allResources: Array<{ value: string; label: string; serverId: string; uri: string }> = [];
  const seenUris = new Set<string>();
  for (const conn of connectors) {
    for (const r of Array.isArray(conn?.resources) ? conn.resources : []) {
      if (!r?.uri) continue;
      seenUris.add(String(r.uri));
      allResources.push({
        value: JSON.stringify({ serverId: conn.id, uri: r.uri }),
        label: `${conn.name || conn.id} · ${r.name || r.uri}`,
        serverId: conn.id,
        uri: r.uri,
      });
    }
  }
  for (const surf of DEFAULT_MCP_WEB_SURFACES) {
    if (seenUris.has(surf.uiUri)) continue;
    allResources.push({
      value: JSON.stringify({ serverId: "study-actions", uri: surf.uiUri }),
      label: `MCP-Web UI · ${surf.title} (${surf.uiUri})`,
      serverId: "study-actions",
      uri: surf.uiUri,
    });
  }
  const selectedResVal = syncSelectOptions(resSel, allResources);
  if (resUriInp && !resUriInp.value.trim() && selectedResVal) {
    try {
      const parsed = JSON.parse(selectedResVal);
      resUriInp.value = String(parsed.uri || "");
    } catch {}
  }

  const resStatus = domEl("mcpResStatusMeta");
  const resPre = domEl("mcpResResultPre");
  const resHost = domEl("mcpResUiFrameHost");
  const resToggleRawBtn = domEl("mcpResToggleRawBtn") as HTMLButtonElement | null;
  const resOut = appState.mcpResourceResult;
  const hasRenderedUi = Boolean(resOut?.rendered?.srcdoc);
  if (resStatus) {
    if (wb.resourceLoading) {
      resStatus.textContent = "Reading MCP resource...";
    } else if (resOut?.error) {
      resStatus.textContent = `Resource read failed: ${resOut.error}`;
    } else if (resOut?.mcpApp?.isUiResource && !resOut?.mcpApp?.allowed) {
      resStatus.textContent = `AttestMCP Blocked UI (${resOut.mcpApp.code || "LOCKED"}): ${resOut.mcpApp.reason || "Attestation and opt-in required."}`;
    } else if (hasRenderedUi) {
      resStatus.textContent = `Rendered sandboxed ${resOut.rendered.kind === "declarative_surface" ? "MCP-Web Surface" : "MCP App"} (${resOut.uri || resOut.rendered.uri})`;
    } else if (resOut?.contents) {
      resStatus.textContent = `Loaded ${resOut.contents.length} content block(s) from ${resOut.uri || "resource"}.`;
    }
  }
  if (resToggleRawBtn) {
    resToggleRawBtn.classList.toggle("hidden", !hasRenderedUi);
    resToggleRawBtn.textContent = appState.mcpResShowRaw ? "Hide Raw" : "Raw Payload";
    resToggleRawBtn.setAttribute("aria-pressed", String(Boolean(appState.mcpResShowRaw)));
  }
  if (resHost) {
    if (hasRenderedUi) {
      resHost.classList.remove("hidden");
      const sig = `${resOut.rendered.bridgeNonce || ""}:${resOut.uri || resOut.rendered.uri || ""}`;
      if (resHost.dataset.renderedSig !== sig) {
        resHost.dataset.renderedSig = sig;
        mountSandboxedSrcdocIframe(resHost, String(resOut.rendered.srcdoc), {
          isPrebuiltSrcdoc: true,
          bridgeNonce: String(resOut.rendered.bridgeNonce || ""),
          title: String(resOut.rendered.title || resOut.uri || "MCP App UI"),
          onBridgeAction: (action, payload) => {
            if (action === "mcp_ui_action" && payload?.surfaceId && payload?.actionName) {
              void dispatchMcpAppsAction(
                String(payload.surfaceId),
                String(payload.actionName),
                payload.args || {},
                "playground"
              );
            }
          },
        });
      }
    } else {
      resHost.classList.add("hidden");
      delete resHost.dataset.renderedSig;
      unmountSandboxedSrcdocIframe(resHost);
    }
  }
  if (resPre) {
    const hasOut = Boolean(resOut && (resOut.contents || resOut.error));
    const showRes = hasOut && (!hasRenderedUi || Boolean(appState.mcpResShowRaw));
    resPre.classList.toggle("hidden", !showRes);
    if (showRes) {
      const textBlocks = Array.isArray(resOut.contents)
        ? resOut.contents.map((b: any) => b?.text || formatJsonPreview(b)).join("\n\n")
        : formatJsonPreview(resOut);
      resPre.textContent = textBlocks;
    }
  }

  // Unified Streamable HTTP / REST Proxy controls & output
  const proxyServerSel = domEl("mcpProxyServerSelect") as HTMLSelectElement | null;
  const proxyMethodSel = domEl("mcpWsMethodSelect") as HTMLSelectElement | null;
  const proxyTierSel = domEl("mcpWsTierSelect") as HTMLSelectElement | null;
  const proxyToolSel = domEl("mcpWsToolSelect") as HTMLSelectElement | null;
  const proxyEndpointMeta = domEl("mcpProxyEndpointMeta");
  const confirmBar = domEl("mcpProxyConfirmBar");
  const confirmMsg = domEl("mcpProxyConfirmMsg");

  const proxyServerId = syncSelectOptions(
    proxyServerSel,
    connectors.map((c: any) => ({
      value: String(c.id),
      label: `${c.name || c.id} [${c.proxyExecutionTier || "direct"}]`,
    })),
    appState.mcpProxyServerId || appState.mcpSelectedConnectorId || "study-actions"
  );
  if (proxyServerId) appState.mcpProxyServerId = proxyServerId;
  const proxyConn = connectors.find((c: any) => c.id === proxyServerId) || connectors[0] || null;
  const proxyTools = Array.isArray(proxyConn?.tools) ? proxyConn.tools : [];
  syncSelectOptions(
    proxyToolSel,
    proxyTools.length
      ? proxyTools.map((t: any) => ({
          value: String(t.name),
          label: `${t.name} [${classifyMcpToolAccess(t).toUpperCase()}]`,
        }))
      : [{ value: "web_search", label: "web_search" }]
  );
  if (proxyMethodSel && appState.mcpProxyMethod) {
    proxyMethodSel.value = appState.mcpProxyMethod;
  }
  if (proxyTierSel) {
    proxyTierSel.value = String(appState.mcpProxyTierOverride || "");
  }
  if (proxyEndpointMeta) {
    const connTier = proxyConn?.proxyExecutionTier || "direct";
    proxyEndpointMeta.textContent = proxyConn
      ? `Target: ${proxyConn.name || proxyConn.id} (${proxyConn.transport}) · Tier: ${appState.mcpProxyTierOverride || connTier} · /api/mcp/proxy/${proxyConn.id}`
      : "One JSON-RPC id multiplexer + 3-tier execution policy (direct · confirm · sandbox) · /api/mcp/proxy";
  }

  const pendingConfirm = appState.mcpProxyPendingConfirm;
  if (confirmBar) {
    confirmBar.classList.toggle("hidden", !pendingConfirm);
  }
  if (confirmMsg && pendingConfirm) {
    confirmMsg.textContent = String(
      pendingConfirm.message || `Confirm execution of ${pendingConfirm.toolName || pendingConfirm.method}?`
    );
  }

  const wsStatus = domEl("mcpWsStatusMeta");
  const wsPre = domEl("mcpWsResultPre");
  const wsOut = appState.mcpWebSearchResult;
  if (wsStatus) {
    if (wb.webSearchLoading) {
      wsStatus.textContent = "Dispatching Streamable HTTP Proxy JSON-RPC 2.0 request...";
    } else if (wsOut?.statusText) {
      wsStatus.textContent = wsOut.statusText;
    }
  }
  if (wsPre) {
    const showWs = Boolean(wsOut && wsOut.payload !== undefined);
    wsPre.classList.toggle("hidden", !showWs);
    if (showWs) wsPre.textContent = formatJsonPreview(wsOut.payload);
  }
}

export function renderSecurityPane(): void {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const conn = getSelectedConnector();
  const sumEl = domEl("tutorMcpSecuritySummary");
  const titleEl = domEl("tutorMcpInspectorTitle");
  const metaEl = domEl("tutorMcpInspectorMeta");
  const findingsEl = domEl("tutorMcpInspectorFindings");
  const toolsEl = domEl("tutorMcpInspectorTools");
  const attestBtn = domEl("tutorMcpInspectorAttestBtn");
  const trustAllBtn = domEl("tutorMcpInspectorTrustAllBtn");
  const guardToolSel = domEl("tutorMcpGuardToolSelect") as HTMLSelectElement | null;
  const guardResEl = domEl("tutorMcpGuardResult");

  let driftCount = 0;
  let flaggedConnCount = 0;
  const auditsById = new Map<string, any>();
  for (const c of connectors) {
    const audit = auditMcpConnectorSecurity(c, connectors);
    auditsById.set(c.id, audit);
    if (audit.driftDetected) driftCount += 1;
    if ((audit.quarantinedTools || []).length > 0) flaggedConnCount += 1;
  }

  if (sumEl) {
    sumEl.textContent = `Workspace Audit: ${connectors.length} connector(s) · ${driftCount} with manifest drift · ${flaggedConnCount} with flagged tools`;
  }

  if (findingsEl) findingsEl.classList.toggle("hidden", !conn);
  if (toolsEl) toolsEl.classList.toggle("hidden", !conn);

  if (!conn) {
    if (titleEl) titleEl.textContent = "Connector Security Audit";
    if (metaEl) metaEl.textContent = "No connectors loaded.";
    if (findingsEl) findingsEl.replaceChildren();
    if (toolsEl) toolsEl.replaceChildren();
    attestBtn?.classList.add("hidden");
    trustAllBtn?.classList.add("hidden");
    renderIdentityGatewayPane();
    renderCrossSiteTrustPane();
    renderLineagePane();
    return;
  }

  const audit = auditsById.get(conn.id) || auditMcpConnectorSecurity(conn, connectors);
  const needsAttest = Boolean(audit.driftDetected || !conn.attestedDigest);
  const quarantinedSet = new Set<string>(Array.isArray(audit.quarantinedTools) ? audit.quarantinedTools : []);

  if (titleEl) titleEl.textContent = `Security Audit · ${conn.name || conn.id}`;
  if (metaEl) {
    const statusLabel = audit.driftDetected
      ? "Drift Detected"
      : quarantinedSet.size > 0
        ? `${quarantinedSet.size} Flagged`
        : "Attested & Verified";
    const etdiTotal = Number(audit.etdi?.totalPinned ?? Object.keys(conn.discoveryCache?.pinnedTools || {}).length ?? 0);
    const oauthShort = String(audit.etdi?.oauthBindingSha256 || "").replace(/^sha256:/i, "").slice(0, 8);
    metaEl.textContent = `${statusLabel} · ${(audit.manifestDigest || "").slice(0, 15) || "pending"} · ${etdiTotal} ETDI pinned${oauthShort ? ` · OAuth ${oauthShort}` : ""} · ${audit.readToolCount}R/${audit.writeToolCount}W`;
  }

  if (attestBtn) attestBtn.classList.toggle("hidden", !needsAttest);
  if (trustAllBtn) trustAllBtn.classList.toggle("hidden", quarantinedSet.size === 0);

  if (findingsEl) {
    const findings: any[] = [];
    const seenMessages = new Set<string>();
    const pushFinding = (severity: string, message: string) => {
      const msg = String(message || "").trim();
      if (!msg || seenMessages.has(msg)) return;
      seenMessages.add(msg);
      findings.push({ severity, message: msg });
    };

    for (const f of Array.isArray(audit.findings) ? audit.findings : []) {
      if (f?.code === "manifest_drift") {
        pushFinding("critical", "Manifest drift detected: tool/resource definitions changed since last operator attestation.");
      } else {
        pushFinding(f?.severity === "critical" || f?.severity === "high" ? "critical" : "warn", f?.label || f?.message || f?.code || "");
      }
    }
    if (audit.driftDetected && !seenMessages.size) {
      pushFinding("critical", "Manifest drift detected: tool/resource definitions changed since last operator attestation.");
    }
    if (conn.mstiReport?.mstiDetected) {
      for (const f of Array.isArray(conn.mstiReport.findings) ? conn.mstiReport.findings : []) {
        pushFinding(
          f.severity === "critical" || f.severity === "high" ? "critical" : "warn",
          `MSTI (${f.code}): ${f.message}`
        );
      }
    }
    for (const r of Array.isArray(audit.toolReports) ? audit.toolReports : []) {
      for (const f of Array.isArray(r.findings) ? r.findings : []) {
        pushFinding(
          f.severity === "critical" || f.severity === "high" ? "critical" : "warn",
          `${r.toolName}: ${f.label || f.detail || f.code}`
        );
      }
    }
    findingsEl.innerHTML = findings.length
      ? findings
          .map(
            (f: any) =>
              `<div class="tutor-mcp-finding-row ${escapeHtml(f.severity || "warn")}">${escapeHtml(f.message)}</div>`
          )
          .join("")
      : `<div class="tutor-mcp-finding-row">Clean manifest: ETDI SHA-256 pins intact, no metadata poisoning, and no unverified drift detected.</div>`;
  }

  if (toolsEl) {
    const tools = Array.isArray(conn.tools) ? conn.tools : [];
    const reportByTool = new Map<string, any>();
    for (const r of Array.isArray(audit.toolReports) ? audit.toolReports : []) {
      if (r?.toolName) reportByTool.set(String(r.toolName), r);
    }
    const pinnedMap = (audit.etdi?.pinnedTools || conn.discoveryCache?.pinnedTools || {}) as Record<string, any>;

    toolsEl.innerHTML = tools.length
      ? tools
          .map((t: any) => {
            const access = classifyMcpToolAccess(t);
            const isFlagged = quarantinedSet.has(t.name);
            const report = reportByTool.get(t.name);
            const pinned = pinnedMap[t.name];
            const etdiVer = Number(report?.etdiVersion ?? pinned?.version ?? 1);
            const shaFull = String(report?.definitionSha256 || pinned?.definitionSha256 || "").replace(/^sha256:/i, "");
            const shaShort = shaFull ? shaFull.slice(0, 8) : "unpinned";
            const oauthHex = String(pinned?.oauthBinding?.bindingSha256 || "").replace(/^sha256:/i, "");
            const oauthBound =
              pinned?.oauthBinding?.credentialMode && pinned.oauthBinding.credentialMode !== "none"
                ? ` · OAuth ${oauthHex.slice(0, 6)}`
                : "";
            let statusTag = isFlagged ? "QUARANTINED" : access.toUpperCase();
            if (report?.etdiDriftDetected) statusTag = "ETDI RUG-PULL";
            else if (report?.etdiOAuthMismatch) statusTag = "OAUTH MISMATCH";
            const isErr = Boolean(isFlagged || report?.etdiDriftDetected || report?.etdiOAuthMismatch);
            return `
              <div class="tutor-mcp-tool-row">
                <div class="tutor-mcp-tool-top">
                  <span class="tutor-mcp-tool-name">${escapeHtml(t.name)}</span>
                  <span class="tutor-mcp-tool-meta tabular ${isErr ? "err" : "ok"}">${escapeHtml(statusTag)} · v${etdiVer} · ${escapeHtml(shaShort)}${escapeHtml(oauthBound)}</span>
                </div>
                <div class="meta">${escapeHtml(String(t.description || "No description").slice(0, 110))}</div>
              </div>
            `;
          })
          .join("")
      : `<div class="meta">This connector exposes no tools.</div>`;

    syncSelectOptions(
      guardToolSel,
      tools.map((t: any) => ({
        value: String(t.name),
        label: `${t.name} (${classifyMcpToolAccess(t).toUpperCase()})`,
      }))
    );
  }

  if (guardResEl) {
    if (wb.guardLoading) {
      guardResEl.textContent = "Evaluating DLP, schema, intent binding, and standing rules...";
    } else if (appState.mcpGuardResult?.error) {
      guardResEl.textContent = `Guard error: ${appState.mcpGuardResult.error}`;
    } else if (appState.mcpGuardResult?.decision) {
      const g = appState.mcpGuardResult;
      const decisionLabel = String(g.decision).toUpperCase();
      guardResEl.textContent = `${decisionLabel} [${g.riskLevel || "normal"} · ${g.policy || "policy"}] — ${g.reason || ""}`;
    }
  }

  renderIdentityGatewayPane();
  renderCrossSiteTrustPane();
  renderLineagePane();
}

export function renderIdentityGatewayPane(): void {
  const summary = getComputedGatewaySummary();
  const conn = getSelectedConnector();
  const kpiEl = domEl("mcpGatewayKpis");
  const titleEl = domEl("mcpGatewayPolicyTitle");
  const hintEl = domEl("mcpGatewayPolicyAudienceHint");
  const credSel = domEl("mcpGatewayCredModeSelect") as HTMLSelectElement | null;
  const audInp = domEl("mcpGatewayAudienceInput") as HTMLInputElement | null;
  const scopesInp = domEl("mcpGatewayScopesInput") as HTMLInputElement | null;
  const endpointInp = domEl("mcpGatewayRfcEndpointInput") as HTMLInputElement | null;
  const userChk = domEl("mcpGatewayUserPersonaCheck") as HTMLInputElement | null;
  const agentChk = domEl("mcpGatewayAgentPersonaCheck") as HTMLInputElement | null;
  const saveBtn = domEl("mcpGatewaySavePolicyBtn") as HTMLButtonElement | null;
  const statusEl = domEl("mcpGatewayPolicyStatus");
  const resMetaEl = domEl("mcpGatewayResultMeta");
  const resPreEl = domEl("mcpGatewayResultPre");
  const simGoogleChk = domEl("mcpGatewaySimGoogleCheck") as HTMLInputElement | null;

  if (kpiEl) {
    const gId = summary?.googleIdentity || {};
    const identityText = gId.authenticated
      ? gId.email || gId.displayName || "Google Signed In"
      : "Unlinked (Sim Mode)";
    kpiEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Google Gateway Identity</div>
        <div class="tutor-mcp-metric-val">${escapeHtml(identityText)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Unified Google SSO</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.googleSsoCount || 0)} / ${Number(summary?.totalConnectors || 0)} sites</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Autonomous Agent Ready</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.autonomousReadyCount || 0)} / ${Number(summary?.totalConnectors || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Governed Auth Posture</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.governedPct ?? 100)}% (${Number(summary?.unauthenticatedCount || 0)} open)</div>
      </div>
    `;
  }

  if (simGoogleChk && summary?.googleIdentity?.authenticated) {
    simGoogleChk.checked = true;
  }

  if (!conn) {
    if (titleEl) titleEl.textContent = "Connector Identity & Persona Policy";
    if (hintEl) hintEl.textContent = "Pinned Audience: —";
    if (saveBtn) saveBtn.disabled = true;
  } else {
    const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
    if (titleEl) titleEl.textContent = `Identity & Persona Policy · ${conn.name || conn.id}`;
    if (hintEl) hintEl.textContent = `Pinned Audience: ${policy.targetAudience}`;
    if (saveBtn) saveBtn.disabled = wb.gatewaySaving;

    if (conn.id !== wb.gatewayFormConnectorId || !wb.gatewayFormDirty) {
      wb.gatewayFormConnectorId = String(conn.id);
      wb.gatewayFormDirty = false;
      if (credSel) credSel.value = policy.credentialMode;
      if (audInp) audInp.value = policy.targetAudience;
      if (scopesInp) scopesInp.value = (policy.delegatedScopes || []).join(" ");
      if (endpointInp) endpointInp.value = policy.rfc8693TokenEndpoint || "";
      if (userChk) userChk.checked = Boolean(policy.allowInteractiveUser);
      if (agentChk) agentChk.checked = Boolean(policy.allowAutonomousAgent);
    }
  }

  if (statusEl && wb.gatewayPolicyStatusMsg) {
    statusEl.textContent = wb.gatewayPolicyStatusMsg;
  }

  const delRes = appState.mcpGatewayDelegationResult;
  if (resMetaEl) {
    if (wb.gatewaySimLoading) {
      resMetaEl.textContent = "Evaluating Two-Axis Persona policy & minting RFC 8693 assertion...";
    } else if (delRes?.error) {
      resMetaEl.textContent = `Delegation failed: ${delRes.error}`;
    } else if (delRes?.verdict) {
      const v = delRes.verdict;
      const decisionLabel = String(v.decision || "block").toUpperCase();
      const simNote = delRes.simulatedGoogleIdentity ? " · Using Simulated Google Identity" : "";
      const previewNote = delRes.tokenPreview ? ` · Token ${delRes.tokenPreview}` : "";
      resMetaEl.textContent = `${decisionLabel} [${v.persona} · ${delRes.exchangeMethod || "gateway"}] — ${v.reason || ""}${previewNote}${simNote}`;
    }
  }
  if (resPreEl) {
    const showOut = Boolean(delRes && (delRes.claims || delRes.rfc8693RequestPreview || delRes.verdict || delRes.error));
    resPreEl.classList.toggle("hidden", !showOut);
    if (showOut) {
      resPreEl.textContent = delRes.error
        ? formatJsonPreview(delRes)
        : formatJsonPreview({
            decision: delRes.verdict?.decision,
            policyCode: delRes.verdict?.policyCode,
            exchangeMethod: delRes.exchangeMethod,
            targetAudience: delRes.verdict?.targetAudience,
            grantedScopes: delRes.verdict?.grantedScopes,
            strippedScopes: delRes.verdict?.strippedScopes,
            tokenPreview: delRes.tokenPreview || "",
            claims: delRes.claims || null,
            rfc8693RequestPreview: delRes.rfc8693RequestPreview || null,
          });
    }
  }
}

export function renderCrossSiteTrustPane(): void {
  const summary = getComputedCrossSiteSummary();
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const kpiEl = domEl("mcpCrossSiteKpis");
  const mstiTargetSel = domEl("mcpCrossSiteMstiTargetSelect") as HTMLSelectElement | null;
  const srcSel = domEl("mcpCrossSiteSourceSelect") as HTMLSelectElement | null;
  const tgtSel = domEl("mcpCrossSiteTargetSelect") as HTMLSelectElement | null;
  const mstiMetaEl = domEl("mcpCrossSiteMstiMeta");
  const mstiPreEl = domEl("mcpCrossSiteMstiPre");
  const simMetaEl = domEl("mcpCrossSiteSimMeta");
  const simPreEl = domEl("mcpCrossSiteSimPre");
  const mstiRunBtn = domEl("mcpCrossSiteMstiRunBtn") as HTMLButtonElement | null;
  const simRunBtn = domEl("mcpCrossSiteSimBtn") as HTMLButtonElement | null;

  if (kpiEl) {
    const total = Number(summary?.totalConnectors || 0);
    const attested = Number(summary?.attestedOriginsCount || 0);
    const locked = Number(summary?.originLockedCount || 0);
    const mstiFlagged = Number(summary?.mstiFlaggedCount || 0);
    const gates = Number(summary?.crossSiteGatesTriggered || 0);
    const blocks = Number(summary?.crossSiteAttestBlocks || 0);
    kpiEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Attested Origins</div>
        <div class="tutor-mcp-metric-val">${attested} / ${total} clean</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">MSTI Guard Status</div>
        <div class="tutor-mcp-metric-val">${mstiFlagged > 0 ? `${mstiFlagged} Flagged` : "0 Injections"}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Cross-Site Gates / Blocks</div>
        <div class="tutor-mcp-metric-val">${gates} gated · ${blocks} blocked</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Per-Origin Scope Locks</div>
        <div class="tutor-mcp-metric-val">${locked} / ${total} pinned</div>
      </div>
    `;
  }

  const siteOpts = connectors.map((c: any) => ({
    value: String(c.id),
    label: `${c.name || c.id} (${c.gatewayAuthPolicy?.targetAudience || c.twoWayChannel?.origin || c.id})`,
  }));
  const selectedConnId = getSelectedConnector()?.id || siteOpts[0]?.value || "";
  syncSelectOptions(mstiTargetSel, siteOpts, selectedConnId);
  const srcSelected = syncSelectOptions(srcSel, siteOpts, siteOpts[0]?.value || selectedConnId);
  const secondOpt = siteOpts.find(o => o.value !== srcSelected)?.value || selectedConnId;
  syncSelectOptions(tgtSel, siteOpts, secondOpt);

  if (mstiRunBtn) mstiRunBtn.disabled = wb.crossSiteMstiLoading || !connectors.length;
  if (simRunBtn) simRunBtn.disabled = wb.crossSiteSimLoading || !connectors.length;

  const mstiRes = appState.mcpCrossSiteMstiResult;
  if (mstiMetaEl) {
    if (wb.crossSiteMstiLoading) {
      mstiMetaEl.textContent = "Running WebMCP-Phalanx MSTI diff against attested manifest baseline...";
    } else if (mstiRes?.error) {
      mstiMetaEl.textContent = `MSTI scan failed: ${mstiRes.error}`;
    } else if (mstiRes?.report) {
      const rep = mstiRes.report;
      mstiMetaEl.textContent = rep.mstiDetected
        ? `ALERT [${String(rep.riskLevel || "high").toUpperCase()}] — ${rep.summary || "MSTI drift detected"}`
        : `CLEAN — ${rep.summary || "Surface matches attested manifest baseline."}`;
    }
  }
  if (mstiPreEl) {
    const showMsti = Boolean(mstiRes && (mstiRes.report || mstiRes.error));
    mstiPreEl.classList.toggle("hidden", !showMsti);
    if (showMsti) {
      mstiPreEl.textContent = mstiRes.error
        ? formatJsonPreview(mstiRes)
        : formatJsonPreview({
            connectorId: mstiRes.report?.connectorId,
            verifiedOrigin: mstiRes.report?.verifiedOrigin,
            scriptOrigin: mstiRes.report?.scriptOrigin,
            mstiDetected: mstiRes.report?.mstiDetected,
            quarantineRequired: mstiRes.report?.quarantineRequired,
            riskLevel: mstiRes.report?.riskLevel,
            findings: mstiRes.report?.findings || [],
            addedTools: mstiRes.report?.addedTools || [],
            modifiedTools: mstiRes.report?.modifiedTools || [],
          });
    }
  }

  const simRes = appState.mcpCrossSiteSimResult;
  if (simMetaEl) {
    if (wb.crossSiteSimLoading) {
      simMetaEl.textContent = "Evaluating MCPSec origin attestation & cross-site trust boundary...";
    } else if (simRes?.error) {
      simMetaEl.textContent = `Boundary simulation failed: ${simRes.error}`;
    } else if (simRes?.verdict) {
      const v = simRes.verdict;
      simMetaEl.textContent = `${String(v.decision || "block").toUpperCase()} [${v.policyCode || "policy"}] — ${v.reason || ""}`;
    }
  }
  if (simPreEl) {
    const showSim = Boolean(simRes && (simRes.verdict || simRes.error));
    simPreEl.classList.toggle("hidden", !showSim);
    if (showSim) {
      simPreEl.textContent = simRes.error
        ? formatJsonPreview(simRes)
        : formatJsonPreview({
            verdict: simRes.verdict,
            mcpsecEnvelope: simRes.envelope,
          });
    }
  }
}

export function renderLineagePane(): void {
  const sessionInp = domEl("mcpLineageSessionInput") as HTMLInputElement | null;
  if (sessionInp && !sessionInp.value.trim()) {
    sessionInp.value = appState.mcpLineageSessionId || "mcp-playground";
  }

  const kpiEl = domEl("mcpLineageKpis");
  const nodesEl = domEl("mcpLineageNodesList");
  const violEl = domEl("mcpLineageViolationsList");
  const edgesEl = domEl("mcpLineageEdgesList");
  const metaEl = domEl("mcpLineageMeta");
  const report = appState.mcpLineageReport;

  if (!report) {
    if (metaEl) metaEl.textContent = "Inspect cross-tool privilege attenuation, ETDI verification, and MindGuard causal dependence edges per session.";
    if (kpiEl) {
      kpiEl.innerHTML = `
        <div class="tutor-mcp-metric-cell"><div class="tutor-mcp-metric-label">Lineage Integrity</div><div class="tutor-mcp-metric-val">Pending load</div></div>
        <div class="tutor-mcp-metric-cell"><div class="tutor-mcp-metric-label">Zone &amp; Ceiling</div><div class="tutor-mcp-metric-val">—</div></div>
        <div class="tutor-mcp-metric-cell"><div class="tutor-mcp-metric-label">Steps / RAC Blocks</div><div class="tutor-mcp-metric-val">0 / 0</div></div>
        <div class="tutor-mcp-metric-cell"><div class="tutor-mcp-metric-label">MindGuard DDG</div><div class="tutor-mcp-metric-val">0 edges · 0 blocks</div></div>
      `;
    }
    if (nodesEl) nodesEl.innerHTML = `<div class="tutor-mcp-eval-case-row"><div class="meta">Click Inspect Lineage or execute a tool in Playground to inspect session hops.</div></div>`;
    if (violEl) violEl.innerHTML = `<div class="tutor-mcp-eval-case-row"><div class="meta">No boundary or poisoning blocks recorded.</div></div>`;
    if (edgesEl) edgesEl.innerHTML = `<div class="tutor-mcp-eval-case-row"><div class="meta">No MindGuard causal dependence edges recorded yet.</div></div>`;
    return;
  }

  const dg = report.decisionGraph || {};
  const dgStats = dg.stats || {};
  const dgNodes = Array.isArray(dg.nodes) ? dg.nodes : [];
  const dgEdges = Array.isArray(dg.edges) ? dg.edges : [];
  const dgBlocked = Array.isArray(dg.blockedEdges) ? dg.blockedEdges : [];

  if (metaEl) {
    metaEl.textContent = wb.lineageLoading
      ? "Inspecting RAC workflow lineage & MindGuard DDG..."
      : `Session "${appState.mcpLineageSessionId}" · Visited: ${(report.visitedConnectors || []).join(", ") || "none"} · DDG ${Number(dgStats.nodeCount ?? dgNodes.length)} nodes`;
  }

  if (kpiEl) {
    const effTier = Number(report.effectivePrivilegeCeiling ?? 4);
    const rootTier = Number(report.rootPrivilegeCeiling ?? 4);
    const stepCount = Number(report.stats?.totalSteps ?? report.stats?.stepCount ?? (report.nodes?.length || 0));
    const blockedCount = Number(report.stats?.blockedSteps ?? report.stats?.blockedCount ?? (report.violations?.length || 0));
    const edgeCount = Number(dgStats.edgeCount ?? dgEdges.length);
    const poisonBlocked = Number(dgStats.blockedPoisonPaths ?? dgBlocked.length);
    const latencyUs = Number(dgStats.lastCheckLatencyUs ?? 0);
    kpiEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Lineage Integrity</div>
        <div class="tutor-mcp-metric-val">${report.integrityValid !== false ? "Valid" : "Tampered"}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Zone &amp; Ceiling</div>
        <div class="tutor-mcp-metric-val">${escapeHtml(report.trustZone || "user_root")} · T${effTier}/T${rootTier}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Steps / RAC Blocks</div>
        <div class="tutor-mcp-metric-val">${stepCount} / ${blockedCount}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">MindGuard DDG</div>
        <div class="tutor-mcp-metric-val">${edgeCount} edges · ${poisonBlocked} blocks${latencyUs > 0 ? ` · ${latencyUs}µs` : ""}</div>
      </div>
    `;
  }

  const nodes = Array.isArray(report.nodes) ? report.nodes : [];
  if (nodesEl) {
    nodesEl.innerHTML = nodes.length
      ? nodes
          .slice(-12)
          .reverse()
          .map(
            (n: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>${escapeHtml(n.toolName || n.qualifiedName || n.kind || "step")}</strong>
                <span class="tutor-mcp-eval-case-status ${n.taintPropagated ? "warn" : "ok"}">${escapeHtml(n.connectorId || "session")} · T${Number(n.privilegeTier ?? n.privilegeAfter ?? n.privilegeCeiling ?? 0)}</span>
              </div>
              <div class="meta">${escapeHtml(n.summary || n.reason || n.trustZone || "")}</div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No tool steps recorded in this lineage session yet.</div></div>`;
  }

  const violations = Array.isArray(report.violations) ? report.violations : [];
  const mergedBlocks = [
    ...violations.map((v: any) => ({
      title: v.ruleId || v.violationKind || v.kind || "RAC Guard",
      badge: "RAC BLOCK",
      reason: v.reason || v.message || "",
    })),
    ...dgBlocked.map((b: any) => ({
      title: `${b.sourceTool || "source"} → ${b.targetTool || "target"}`,
      badge: `DDG · ${b.edgeKind || "poison"}`,
      reason: b.reason || "",
    })),
  ];

  if (violEl) {
    violEl.innerHTML = mergedBlocks.length
      ? mergedBlocks
          .slice(-12)
          .reverse()
          .map(
            (b: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>${escapeHtml(b.title)}</strong>
                <span class="tutor-mcp-eval-case-status err">${escapeHtml(b.badge)}</span>
              </div>
              <div class="meta">${escapeHtml(b.reason)}</div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No RAC or MindGuard boundary violations triggered for this session.</div></div>`;
  }

  if (edgesEl) {
    const nodeById = new Map<string, any>();
    for (const dn of dgNodes) {
      if (dn?.nodeId) nodeById.set(String(dn.nodeId), dn);
    }
    edgesEl.innerHTML = dgEdges.length
      ? dgEdges
          .slice(-12)
          .reverse()
          .map((e: any) => {
            const src = nodeById.get(String(e.sourceNodeId || ""));
            const tgt = nodeById.get(String(e.targetNodeId || ""));
            const srcLabel = src ? `${src.kind === "user_intent" ? "intent" : src.toolName || src.kind}` : e.sourceNodeId;
            const tgtLabel = tgt ? `${tgt.toolName || tgt.kind}` : e.targetNodeId;
            const poisoned = Boolean(e.poisoningPropagated);
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(srcLabel)} &rarr; ${escapeHtml(tgtLabel)}</strong>
                  <span class="tutor-mcp-eval-case-status ${poisoned ? "err" : "ok"}">${escapeHtml(e.edgeKind || "edge")} · w=${Number(e.causalWeight ?? 0).toFixed(2)} · ${poisoned ? "POISONED" : "CLEAN"}</span>
                </div>
                <div class="meta">${escapeHtml(e.reason || "")}</div>
              </div>`;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No MindGuard causal dependence edges recorded yet for this session.</div></div>`;
  }
}

export function renderPoolPane(): void {
  const poolSummaryEl = domEl("tutorMcpPoolSummary");
  const poolListEl = domEl("tutorMcpPoolList");
  const capSummaryEl = domEl("tutorMcpProtocolCapSummary");
  const extStatusEl = domEl("tutorMcpExtStatus");
  const appsCheck = domEl("tutorMcpAppsOptInCheck") as HTMLInputElement | null;
  const taskListEl = domEl("tutorMcpAsyncTaskList");

  const pool = appState.mcpPoolStatus;
  if (poolSummaryEl) {
    const sum = pool?.summary || {};
    poolSummaryEl.textContent = `${Number(sum.totalWarmCount || 0)} warm · ${Number(sum.totalIdleCount || 0)} idle · ${Number(sum.totalPooledCalls || 0)} pooled calls`;
  }

  const poolServers = Array.isArray(pool?.servers) ? pool.servers : [];
  if (poolListEl) {
    poolListEl.innerHTML = poolServers.length
      ? poolServers
          .map((s: any) => {
            const isWarm = s.state === "warm";
            return `
              <div class="tutor-mcp-pool-row">
                <div class="tutor-mcp-pool-info">
                  <span class="tutor-mcp-pool-status ${isWarm ? "warm" : "idle"}">
                    <span class="tutor-mcp-pool-dot"></span>${escapeHtml((s.state || "idle").toUpperCase())}
                  </span>
                  <strong>${escapeHtml(s.serverName || s.serverId)}</strong>
                  <span class="meta">${escapeHtml(s.transport || "http")} · ${Number(s.callCount || 0)} calls · ${Number(s.failureCount || 0)} errs</span>
                </div>
                <button type="button" class="batch-btn" data-pool-reconnect="${escapeHtml(s.serverId)}">Reconnect</button>
              </div>
            `;
          })
          .join("")
      : `<div class="meta" style="padding-top:6px;">No pooled connections active yet.</div>`;

    poolListEl.querySelectorAll("button[data-pool-reconnect]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.poolReconnect;
        if (!id) return;
        await edgeRelayAwareFetch(`${getMcpBaseUrl()}/connectors/${encodeURIComponent(id)}/reconnect`, {
          method: "POST",
          headers: edgeAuthHeaders(),
        }).catch(() => null);
        await wb.refreshPoolAndTasks();
      });
    });
  }

  const conn = getSelectedConnector();
  const proto = conn?.protocolProfile || {};
  const ext = proto?.extensions || {};
  if (capSummaryEl) {
    capSummaryEl.textContent = conn
      ? `${conn.name || conn.id} · MCP ${proto.protocolVersion || "2026-07-28"} · ${proto.stateless || conn.transport === "builtin" ? "Stateless Ready" : "Stateful Session"}`
      : "Select a connector above.";
  }
  if (appsCheck) {
    appsCheck.checked = Boolean(ext.mcpAppsOptIn);
    appsCheck.disabled = !conn;
  }
  if (extStatusEl) {
    extStatusEl.textContent = ext.mcpAppsOptIn
      ? "Sandboxed MCP Apps enabled for this attested connector · Async task polling active"
      : "Stateless core ready · Async tasks polling ready · Sandboxed MCP Apps locked until opted in";
  }

  const tasks = Array.isArray(appState.mcpAsyncTasks) ? appState.mcpAsyncTasks : [];
  if (taskListEl) {
    taskListEl.innerHTML = tasks.length
      ? tasks
          .map((t: any) => {
            const st = String(t.status || "working").toLowerCase();
            const isTerminal = st === "completed" || st === "failed" || st === "cancelled";
            const cls = st === "completed" ? "ok" : st === "failed" || st === "cancelled" ? "err" : "warn";
            const scsUri = String(t._scs?.versionedUri || t._scs?.uri || "").trim();
            const scsInfo = scsUri
              ? ` · ${escapeHtml(scsUri)}${t._scs?.unchanged ? " (unchanged)" : ""}`
              : "";
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(t.toolName || t.taskId)} (${escapeHtml(t.serverId || "")})</strong>
                  <div class="btns" style="margin:0;width:auto;">
                    <span class="tutor-mcp-eval-case-status ${cls}">${escapeHtml(st.toUpperCase())}</span>
                    ${isTerminal ? "" : `<button type="button" class="rec-btn" data-task-cancel="${escapeHtml(t.taskId)}">Cancel</button>`}
                  </div>
                </div>
                <div class="meta">${escapeHtml(t.statusMessage || t.taskId)}${scsInfo}</div>
              </div>
            `;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No long-running SEP-1686 async MCP tasks queued in this workspace.</div></div>`;

    taskListEl.querySelectorAll("button[data-task-cancel]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const taskId = btn.dataset.taskCancel;
        if (!taskId) return;
        await edgeRelayAwareFetch(`${getMcpBaseUrl()}/tasks/${encodeURIComponent(taskId)}/cancel`, {
          method: "POST",
          headers: edgeAuthHeaders(),
        }).catch(() => null);
        await wb.refreshPoolAndTasks();
      });
    });
  }

  renderMcpAppsPane();
  renderSharedContextCard();
}


export function renderBenchmarksPane(): void {
  const conn = getSelectedConnector();
  const telemetryGrid = domEl("tutorMcpTelemetryGrid");
  const faultSel = domEl("tutorMcpFaultModeSelect") as HTMLSelectElement | null;
  const faultStatusEl = domEl("tutorMcpFaultStatus");
  const suiteSel = domEl("tutorMcpEvalSuiteSelect") as HTMLSelectElement | null;
  const summaryEl = domEl("tutorMcpEvalSummary");
  const dimsEl = domEl("tutorMcpEvalDimensions");
  const casesEl = domEl("tutorMcpEvalCases");
  const histEl = domEl("mcpEvalHistoryList");

  const configuredFaultMode = String(conn?.faultInjection?.mode || "none");
  syncSelectOptions(
    faultSel,
    MCP_FAULT_PROFILES.map((p: any) => ({ value: p.id, label: p.label })),
    configuredFaultMode
  );
  syncSelectOptions(
    suiteSel,
    MCP_EVAL_SUITES.map((s: any) => ({ value: s.id, label: s.label }))
  );

  if (faultStatusEl) {
    const profile = MCP_FAULT_PROFILES.find((p: any) => p.id === configuredFaultMode);
    faultStatusEl.textContent = profile
      ? `${profile.label} — ${profile.description}`
      : "Normal execution (no synthetic fault armed)";
  }

  const telemetry = (conn?.id && (appState.mcpTelemetryByServer?.[conn.id] || conn.telemetry)) || {
    totalCalls: 0,
    successRatePct: 100,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    retryRecoveries: 0,
  };
  if (telemetryGrid) {
    telemetryGrid.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Total Calls (${escapeHtml(conn?.name || conn?.id || "Server")})</div>
        <div class="tutor-mcp-metric-val">${Number(telemetry.totalCalls || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Success Rate</div>
        <div class="tutor-mcp-metric-val">${Number(telemetry.successRatePct ?? 100)}%</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Avg / P95 Latency</div>
        <div class="tutor-mcp-metric-val">${Number(telemetry.avgLatencyMs || 0)} / ${Number(telemetry.p95LatencyMs || 0)}ms</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Retry Recoveries</div>
        <div class="tutor-mcp-metric-val">${Number(telemetry.retryRecoveries || 0)}</div>
      </div>
    `;
  }

  const report = conn?.id ? appState.mcpEvalReportsByServer?.get(conn.id) : null;
  if (summaryEl) {
    if (wb.evalRunning) {
      summaryEl.textContent = `Running 4-dimension reliability benchmark for ${conn?.name || conn?.id || "connector"}...`;
    } else if (report) {
      summaryEl.textContent = `${report.serverName}: ${report.overallScorePct}% overall (${report.passedCount}/${report.totalCount} checks passed in ${report.durationMs}ms)`;
    } else {
      summaryEl.textContent = "Run a deterministic benchmark across grounded execution, fault recovery, policy compliance, and latency overhead.";
    }
  }

  if (dimsEl) {
    const dims = Array.isArray(report?.dimensions) ? report.dimensions : [];
    dimsEl.innerHTML = dims
      .map((d: any) => {
        const cls = d.scorePct >= 90 ? "ok" : d.scorePct < 70 ? "err" : "";
        return `
          <div class="tutor-mcp-dim-card">
            <div class="tutor-mcp-dim-title">${escapeHtml(d.label)}</div>
            <div class="tutor-mcp-dim-score ${cls}">${Number(d.scorePct)}% (${Number(d.passed)}/${Number(d.total)})</div>
            <div class="meta">Avg ${Number(d.avgLatencyMs || 0)}ms</div>
          </div>
        `;
      })
      .join("");
  }

  if (casesEl) {
    const cases = Array.isArray(report?.cases) ? report.cases : [];
    casesEl.innerHTML = cases.length
      ? cases
          .map(
            (c: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>${escapeHtml(c.title)}</strong>
                <span class="tutor-mcp-eval-case-status ${c.passed ? "ok" : "err"}">${c.passed ? "PASS" : "FAIL"} · ${Number(c.durationMs || 0)}ms</span>
              </div>
              <div class="meta">${escapeHtml(c.detail || "")}</div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No benchmark cases run yet for this connector.</div></div>`;
  }

  if (histEl) {
    const history = Array.isArray(appState.mcpEvalHistory) ? appState.mcpEvalHistory : [];
    histEl.innerHTML = history.length
      ? history
          .slice(0, 8)
          .map(
            (h: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>${escapeHtml(h.serverName || h.serverId || "Server")}</strong>
                <span class="tutor-mcp-eval-case-status ${h.overallScorePct >= 80 ? "ok" : "warn"}">${Number(h.overallScorePct || 0)}% · ${Number(h.passedCount || 0)}/${Number(h.totalCount || 0)}</span>
              </div>
              <div class="meta">${escapeHtml(h.ranAt || "")}</div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Benchmark history is empty.</div></div>`;
  }
}

export function renderDesignAndRoutingPane(): void {
  const conn = getSelectedConnector();
  const designKpisEl = domEl("tutorMcpDesignKpis");
  const designStatusEl = domEl("tutorMcpDesignStatus");
  const profileSel = domEl("tutorMcpDesignProfileSelect") as HTMLSelectElement | null;
  const augmentCheck = domEl("tutorMcpDesignAugmentCheck") as HTMLInputElement | null;
  const designToolsEl = domEl("tutorMcpDesignToolList");

  const report = appState.mcpDesignReport;
  syncSelectOptions(
    profileSel,
    MCP_INTERFACE_PROFILES.map((p: any) => ({ value: p.id, label: p.label })),
    String(report?.interfaceDesign?.interfaceProfile || conn?.interfaceDesign?.interfaceProfile || "full")
  );
  if (augmentCheck) {
    augmentCheck.checked = Boolean(
      report?.interfaceDesign?.augmentDescriptions ?? conn?.interfaceDesign?.augmentDescriptions
    );
  }

  if (designKpisEl) {
    const g = report?.granularity || {};
    const tb = report?.tokenBudget || {};
    designKpisEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Surface Granularity</div>
        <div class="tutor-mcp-metric-val">${Number(g.activeToolCount ?? (conn?.tools?.length || 0))}/${Number(g.toolCount ?? (conn?.tools?.length || 0))} tools</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Schema Richness</div>
        <div class="tutor-mcp-metric-val">${Number(report?.postSchemaRichnessPct ?? report?.schemaRichnessPct ?? 100)}%</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Active Smells</div>
        <div class="tutor-mcp-metric-val">${Number(report?.effectiveSmells ?? 0)} / ${Number(report?.totalSmells ?? 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Prompt Tokens</div>
        <div class="tutor-mcp-metric-val">${Number(tb.effectiveTokens || 0)} (-${Number(tb.savedPct || 0)}%)</div>
      </div>
    `;
  }
  if (designStatusEl) {
    designStatusEl.textContent =
      report?.granularity?.recommendation || "Select an interface profile or auto-augment schemas to optimize agent tool selection.";
  }
  if (designToolsEl) {
    const toolDesigns = Array.isArray(report?.toolDesigns) ? report.toolDesigns : [];
    designToolsEl.innerHTML = toolDesigns.length
      ? toolDesigns
          .map((td: any) => {
            const smells = Array.isArray(td.remainingSmells) ? td.remainingSmells : td.smells || [];
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(td.toolName)} (${escapeHtml(String(td.accessLevel || "read").toUpperCase())})</strong>
                  <span class="tutor-mcp-design-tool-meta ${smells.length === 0 ? "ok" : "warn"}">${td.activeInProfile ? "Exposed" : "Pruned"} · Richness ${Number(td.postSchemaRichnessPct || td.schemaRichnessPct || 0)}% · ~${Number(td.rawTokensEstimate || 0)} tok</span>
                </div>
                <div class="meta">${smells.length ? smells.map((s: any) => s.message).join(" · ") : "Zero schema or description smells."}</div>
              </div>
            `;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Run design audit or switch connector above to inspect tool schemas.</div></div>`;
  }

  // Ecosystem Routing (Step 4: RAG-MCP, MCP-Zero Coarse-to-Fine, ScaleMCP)
  const routingKpisEl = domEl("tutorMcpRoutingKpis");
  const routingStatusEl = domEl("tutorMcpRoutingStatus");
  const routingBackendEl = domEl("tutorMcpRoutingBackendMeta");
  const scaleSyncMetaEl = domEl("mcpRoutingScaleSyncMeta");
  const syncNowBtn = domEl("mcpRoutingSyncNowBtn") as HTMLButtonElement | null;
  const modeSel = domEl("tutorMcpRoutingModeSelect") as HTMLSelectElement | null;
  const topKSel = domEl("tutorMcpRoutingTopKSelect") as HTMLSelectElement | null;
  const coarseLimitSel = domEl("tutorMcpRoutingCoarseLimitSelect") as HTMLSelectElement | null;
  const semSel = domEl("tutorMcpRoutingSemanticSelect") as HTMLSelectElement | null;
  const coarseCheck = domEl("tutorMcpRoutingCoarseCheck") as HTMLInputElement | null;
  const autoSyncCheck = domEl("tutorMcpRoutingAutoSyncCheck") as HTMLInputElement | null;
  const lazyCheck = domEl("tutorMcpRoutingLazyCheck") as HTMLInputElement | null;
  const dedupeCheck = domEl("tutorMcpRoutingDedupeCheck") as HTMLInputElement | null;
  const graphCheck = domEl("tutorMcpRoutingGraphCheck") as HTMLInputElement | null;
  const discCheck = domEl("tutorMcpRoutingDiscoverCheck") as HTMLInputElement | null;

  const cfg = normalizeEcosystemRoutingConfig(appState.mcpRoutingConfig || appState.mcpEcosystemReport?.routingPreview?.routingConfig || {});
  syncSelectOptions(
    modeSel,
    MCP_ROUTING_MODES.map((m: any) => ({ value: m.id, label: m.label })),
    cfg.mode
  );
  if (topKSel && !topKSel.dataset.dirty) topKSel.value = String(cfg.topK);
  if (coarseLimitSel && !coarseLimitSel.dataset.dirty) coarseLimitSel.value = String(cfg.coarseSiteLimit || 2);
  if (semSel && !semSel.dataset.dirty) semSel.value = cfg.semanticMode;
  if (coarseCheck && !coarseCheck.dataset.dirty) coarseCheck.checked = Boolean(cfg.coarseToFineSites);
  if (autoSyncCheck && !autoSyncCheck.dataset.dirty) autoSyncCheck.checked = cfg.autoSyncOnConnect !== false;
  if (lazyCheck && !lazyCheck.dataset.dirty) lazyCheck.checked = Boolean(cfg.lazySchemas);
  if (dedupeCheck && !dedupeCheck.dataset.dirty) dedupeCheck.checked = cfg.crossServerDedupe;
  if (graphCheck && !graphCheck.dataset.dirty) graphCheck.checked = cfg.useTransitionPriors;
  if (discCheck && !discCheck.dataset.dirty) discCheck.checked = cfg.discoverMetaTool;

  const eco = appState.mcpEcosystemReport;
  const topo = eco?.topology || {};
  const scaleSync = eco?.scaleMcpSync || null;
  const activeTrace = appState.mcpRoutingDiscoverResult || appState.mcpRouteProbeResult || eco?.routingPreview || null;
  const previewBudget = activeTrace?.tokenBudget || eco?.routingPreview?.tokenBudget || {};
  if (routingKpisEl) {
    routingKpisEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Ecosystem Topology</div>
        <div class="tutor-mcp-metric-val">${Number(topo.enabledConnectors || 0)} sites · ${Number(topo.totalTools || 0)}T</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Stage 1 Scanned Sites</div>
        <div class="tutor-mcp-metric-val">${Number(activeTrace?.scannedConnectorCount ?? (activeTrace?.stage1MatchedSites?.length || topo.enabledConnectors || 0))}/${Number(activeTrace?.eligibleConnectorCount ?? topo.enabledConnectors ?? 0)} sites</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">ScaleMCP Synced Sites</div>
        <div class="tutor-mcp-metric-val">${Number(scaleSync?.syncedCount || 0)}/${Number(scaleSync?.totalCount || topo.totalConnectors || 0)} (v${Number(scaleSync?.indexVersion || 1)})</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Prompt Bloat Cut</div>
        <div class="tutor-mcp-metric-val">-${Number(previewBudget.savedPct || 0)}% (${Number(previewBudget.savedTokens || 0)} tok)</div>
      </div>
    `;
  }
  if (routingStatusEl) {
    const activeModeMeta = MCP_ROUTING_MODES.find((m: any) => m.id === cfg.mode);
    const stage1Label = cfg.coarseToFineSites ? ` · Stage 1 Top-${cfg.coarseSiteLimit} sites` : "";
    routingStatusEl.textContent = `${activeModeMeta?.label || cfg.mode} (Top-${cfg.topK}${stage1Label}) — ${activeModeMeta?.description || ""}`;
  }
  if (routingBackendEl) {
    routingBackendEl.textContent = `Scoring: ${cfg.semanticMode} · Vectors indexed: ${Number(topo.indexedVectorCount || 0)} · Lazy schemas: ${cfg.lazySchemas ? "ON" : "OFF"}`;
  }
  if (scaleSyncMetaEl) {
    if (wb.scaleSyncStatusMsg) {
      scaleSyncMetaEl.textContent = wb.scaleSyncStatusMsg;
    } else if (scaleSync?.lastSyncSummary) {
      scaleSyncMetaEl.textContent = `ScaleMCP: ${scaleSync.lastSyncSummary}${scaleSync.lastFullSyncAt ? ` (${scaleSync.lastFullSyncAt})` : ""}`;
    } else {
      scaleSyncMetaEl.textContent = `ScaleMCP Index v${Number(scaleSync?.indexVersion || 1)} · ${cfg.autoSyncOnConnect ? "Auto-sync ON on connect/refresh" : "Manual sync mode"}`;
    }
  }
  if (syncNowBtn) {
    syncNowBtn.disabled = wb.scaleSyncRunning;
    syncNowBtn.textContent = wb.scaleSyncRunning ? "Syncing tools/list..." : "Sync Live tools/list";
  }

  const probeSumEl = domEl("tutorMcpRouteProbeSummary");
  const stage1El = domEl("mcpRoutingStage1Sites");
  const resultsEl = domEl("tutorMcpRoutingResults");
  const syncLedgerEl = domEl("mcpRoutingSyncLedger");
  const overlapsEl = domEl("mcpRoutingOverlapsList");
  const edgesEl = domEl("tutorMcpTransitionEdges");

  const discRes = appState.mcpRoutingDiscoverResult;
  const trace = appState.mcpRouteProbeResult || eco?.routingPreview || null;
  if (probeSumEl) {
    if (discRes) {
      const tb = discRes.tokenBudget || {};
      probeSumEl.textContent = `Active discover_mcp_tools: Stage 1 matched ${(discRes.stage1MatchedSites || []).length} site(s), loaded ${(discRes.activatedTools || []).length} schema(s) (${Number(tb.routedTokens || 0)} vs ${Number(tb.flatTokens || 0)} flat tokens, -${Number(tb.savedPct || 0)}%) · Backend: ${discRes.scoringBackend || "bm25"}`;
    } else if (trace) {
      const tb = trace.tokenBudget || {};
      const st1 = trace.hierarchicalStage1Used
        ? `Stage 1 narrowed ${Number(trace.eligibleConnectorCount || 0)} -> ${Number(trace.scannedConnectorCount || 0)} site(s) · `
        : "";
      probeSumEl.textContent = `${st1}Selected ${(trace.selectedTools || []).length} tool(s), pruned ${(trace.prunedTools || []).length}, matched ${(trace.matchedResources || []).length} resource(s) · ${Number(tb.routedTokens || 0)} vs ${Number(tb.flatTokens || 0)} flat tokens (-${Number(tb.savedPct || 0)}%) · Backend: ${trace.scoringBackend || "bm25"}`;
    }
  }

  if (stage1El) {
    const matchedSites = Array.isArray(activeTrace?.stage1MatchedSites) ? activeTrace.stage1MatchedSites : [];
    const skippedSites = Array.isArray(activeTrace?.stage1SkippedSites) ? activeTrace.stage1SkippedSites : [];
    const siteRows = [
      ...matchedSites.map(
        (s: any) => `
          <div class="tutor-mcp-eval-case-row">
            <div class="tutor-mcp-eval-case-top">
              <strong>${escapeHtml(s.serverName || s.serverId)}</strong>
              <span class="tutor-mcp-eval-case-status ok">MATCHED · Score ${Number(s.score || 0).toFixed(2)}</span>
            </div>
            <div class="meta">${Number(s.toolCount || 0)} tool(s) · ${Number(s.resourceCount || 0)} res${Array.isArray(s.matchedTerms) && s.matchedTerms.length ? ` · terms: ${escapeHtml(s.matchedTerms.join(", "))}` : ""}</div>
          </div>`
      ),
      ...skippedSites.map(
        (s: any) => `
          <div class="tutor-mcp-eval-case-row">
            <div class="tutor-mcp-eval-case-top">
              <strong>${escapeHtml(s.serverName || s.serverId)}</strong>
              <span class="tutor-mcp-eval-case-status warn">PRUNED AT STAGE 1 · ${Number(s.toolCount || 0)}T skipped</span>
            </div>
            <div class="meta">Excluded before fine schema expansion (${escapeHtml(s.origin || s.transport || "connector")})</div>
          </div>`
      ),
    ];
    stage1El.innerHTML = siteRows.length
      ? siteRows.join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Enable Coarse-to-Fine Sites and simulate an intent query to inspect Stage 1 website matching.</div></div>`;
  }

  if (resultsEl) {
    const activeTools = Array.isArray(discRes?.activatedTools)
      ? discRes.activatedTools
      : Array.isArray(trace?.selectedTools)
        ? trace.selectedTools
        : [];
    const matchedRes = Array.isArray(discRes?.matchedResources)
      ? discRes.matchedResources
      : Array.isArray(trace?.matchedResources)
        ? trace.matchedResources
        : [];
    const rows = [
      ...activeTools.map(
        (t: any) => `
          <div class="tutor-mcp-eval-case-row">
            <div class="tutor-mcp-eval-case-top">
              <strong>Tool: ${escapeHtml(t.qualifiedName || t.toolName || t.name)}</strong>
              <span class="tutor-mcp-eval-case-status ok">${t.lexicalFloorApplied ? "FLOOR · " : ""}${t.lazySchemaStub ? "STUB · " : "FULL · "}Score ${Number(t.score ?? t.hybridScore ?? 0).toFixed(2)}</span>
            </div>
            <div class="meta">${escapeHtml(t.serverName || t.serverId || "")} · ~${Number(t.tokensEstimate || 0)} tok${Array.isArray(t.matchedTerms) && t.matchedTerms.length ? ` · terms: ${escapeHtml(t.matchedTerms.join(", "))}` : ""}</div>
          </div>`
      ),
      ...matchedRes.map(
        (r: any) => `
          <div class="tutor-mcp-eval-case-row">
            <div class="tutor-mcp-eval-case-top">
              <strong>Resource: ${escapeHtml(r.uri || r.name)}</strong>
              <span class="tutor-mcp-eval-case-status warn">Score ${Number(r.score || 0).toFixed(2)}</span>
            </div>
            <div class="meta">${escapeHtml(r.serverName || "")}</div>
          </div>`
      ),
    ];
    resultsEl.innerHTML = rows.length
      ? rows.join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Enter an intent query and click Simulate Route or Test discover_mcp_tools to inspect ranked schemas.</div></div>`;
  }

  if (syncLedgerEl) {
    const syncEntries = Array.isArray(scaleSync?.entries) ? scaleSync.entries : [];
    syncLedgerEl.innerHTML = syncEntries.length
      ? syncEntries
          .map((e: any) => {
            const st = String(e.syncStatus || "synced");
            const cls = st === "synced" ? "ok" : st === "drift_flagged" || st === "error" ? "err" : "warn";
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(e.serverName || e.serverId)}</strong>
                  <span class="tutor-mcp-eval-case-status ${cls}">${escapeHtml(st.toUpperCase())} · ${escapeHtml(e.syncSource || "")}</span>
                </div>
                <div class="meta">${Number(e.toolCount || 0)} tool(s) · ${Number(e.resourceCount || 0)} res${e.manifestDigest ? ` · ${escapeHtml(e.manifestDigest)}...` : ""}${e.lastSyncedAt ? ` · Synced ${escapeHtml(e.lastSyncedAt)}` : ""}</div>
              </div>`;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Connect websites or MCP servers to inspect ScaleMCP live tools/list synchronization.</div></div>`;
  }

  if (overlapsEl) {
    const overlaps = Array.isArray(eco?.crossServerOverlaps) ? eco.crossServerOverlaps : [];
    overlapsEl.innerHTML = overlaps.length
      ? overlaps
          .slice(0, 8)
          .map(
            (o: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>Overlap: ${escapeHtml(o.left)} &harr; ${escapeHtml(o.right)}</strong>
                <span class="tutor-mcp-eval-case-status ${o.exactCollision ? "err" : "warn"}">${Number(o.similarityPct || 0)}% · ${escapeHtml(o.basis || "")}</span>
              </div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No cross-server tool name or synonym collisions detected across active connectors.</div></div>`;
  }

  if (edgesEl) {
    const edges = Array.isArray(eco?.transitionGraph) ? eco.transitionGraph : [];
    edgesEl.innerHTML = edges.length
      ? edges
          .slice(0, 8)
          .map(
            (e: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>${escapeHtml(e.prevTool)} &rarr; ${escapeHtml(e.nextTool)}</strong>
                <span class="tutor-mcp-eval-case-status ok">${Number(e.transitionCount || 0)}x · ${Math.round(Number(e.successRate || 0) * 100)}% ok</span>
              </div>
              <div class="meta">Role: ${escapeHtml(e.role || "worker")}</div>
            </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Transition priors will populate automatically as tools run sequentially across sessions.</div></div>`;
  }

  renderAutoMcpCard();
}

wb.renderPlaygroundPane = renderPlaygroundPane;
