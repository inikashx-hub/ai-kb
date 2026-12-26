import { appState } from "../../core/state.js";
import { domEl } from "../../core/helpers.js";
import { normalizeMcpSubTab, summarizeMcpWorkspaceMetrics } from "../mcp-helpers.js";
import { buildJsonSchemaFormFieldsHtml, collectJsonSchemaFormValues } from "../tool-approval-ui.js";
import { edgeAuthHeaders, edgeRelayAwareFetch } from "../tutor-storage.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import { summarizeReversePrimitivesOverview } from "../../../research/mcp/mcp-reverse-primitives.js";
import {
  SCOPED_SUB_TABS,
  twoWayOneTimeSecrets,
  twoWayElicitDrafts,
  reverseSseFrames,
  wb,
} from "./state.js";
import {
  getMcpBaseUrl,
  getSelectedConnector,
  syncSelectOptions,
  formatJsonPreview,
  getComputedGatewaySummary,
  getComputedTwoWaySummary,
} from "./helpers.js";

export function renderTwoWayBridgeCard(): void {
  const kpiEl = domEl("mcpTwoWayKpis");
  const statusEl = domEl("mcpTwoWayFormStatus");
  const connectBtn = domEl("mcpTwoWayConnectBtn") as HTMLButtonElement | null;
  const siteSel = domEl("mcpTwoWaySiteSelect") as HTMLSelectElement | null;
  const secretEl = domEl("mcpTwoWaySecretPreviewText");
  const webhookEl = domEl("mcpTwoWayWebhookEndpointText");
  const copyBtn = domEl("mcpTwoWayCopyWebhookBtn") as HTMLButtonElement | null;
  const rotateBtn = domEl("mcpTwoWayRotateSecretBtn") as HTMLButtonElement | null;
  const simPushBtn = domEl("mcpTwoWaySimPushBtn") as HTMLButtonElement | null;
  const simElicitBtn = domEl("mcpTwoWaySimElicitBtn") as HTMLButtonElement | null;
  const elicitListEl = domEl("mcpTwoWayElicitList");
  const eventsListEl = domEl("mcpTwoWayEventsList");

  const summary = getComputedTwoWaySummary();
  const sites = Array.isArray(summary?.sites) ? summary.sites : [];

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Connected WebMCP Sites</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.twoWaySiteCount || 0)} site(s)</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Inbound / Outbound Events</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.totalEventsCount || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Pending Elicitations</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.pendingElicitationCount || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Injection Alerts Scrubbed</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.injectionFlaggedCount || 0)}</div>
      </div>
    `;
  }

  if (connectBtn) connectBtn.disabled = wb.twoWaySaving;
  if (statusEl) {
    statusEl.textContent = wb.twoWayFormStatusMsg;
  }

  const chosenId = syncSelectOptions(
    siteSel,
    sites.map((s: any) => ({
      value: String(s.id),
      label: `${s.name || s.id} (${s.manifestSource === "webmcp_well_known" ? ".well-known" : "WebMCP"})`,
    })),
    wb.twoWaySelectedSiteId
  );
  if (chosenId) wb.twoWaySelectedSiteId = chosenId;
  const activeSite = sites.find((s: any) => s.id === chosenId) || sites[0] || null;

  if (webhookEl) {
    webhookEl.textContent = activeSite?.webhookUrl
      ? activeSite.webhookUrl
      : "Connect a site to assign a webhook endpoint";
  }
  if (secretEl) {
    const oneTime = activeSite?.id ? twoWayOneTimeSecrets.get(activeSite.id) : "";
    secretEl.textContent = oneTime
      ? `${oneTime} (copied/save now)`
      : activeSite?.webhookSecretPreview
        ? `${activeSite.webhookSecretPreview} (sealed)`
        : "—";
  }

  const hasSite = Boolean(activeSite);
  if (copyBtn) copyBtn.disabled = !hasSite;
  if (rotateBtn) rotateBtn.disabled = !hasSite || wb.twoWayActionLoading;
  if (simPushBtn) simPushBtn.disabled = !hasSite || wb.twoWayActionLoading;
  if (simElicitBtn) simElicitBtn.disabled = !hasSite || wb.twoWayActionLoading;

  if (elicitListEl) {
    const elicitations = Array.isArray(summary?.elicitations) ? summary.elicitations : [];
    const byElicitId = new Map<string, any>(elicitations.map((e: any) => [String(e.elicitationId || ""), e]));
    elicitListEl.innerHTML = elicitations.length
      ? elicitations
          .slice(0, 10)
          .map((el: any) => {
            const elicitId = String(el.elicitationId || "");
            const st = String(el.status || "pending").toLowerCase();
            const isPending = st === "pending";
            const badgeCls = st === "accepted" ? "ok" : st === "declined" || st === "cancelled" ? "err" : "warn";
            const draft = twoWayElicitDrafts.get(elicitId) || { values: {}, fieldErrors: {} };
            const formHtml = isPending
              ? `${buildJsonSchemaFormFieldsHtml({
                  requestedSchema: el.requestedSchema,
                  requestedFields: el.requestedFields,
                  formPrefix: `tw_${elicitId}`,
                  values: draft.values,
                  fieldErrors: draft.fieldErrors,
                  disabled: wb.twoWayActionLoading,
                })}
                <div class="mcp-two-way-elicit-actions">
                  <button type="button" class="good-btn" data-elicit-respond="accept" data-conn-id="${escapeHtml(el.connectorId)}" data-elicit-id="${escapeHtml(elicitId)}">Accept &amp; Send Signed Reply</button>
                  <button type="button" class="rec-btn" data-elicit-respond="decline" data-conn-id="${escapeHtml(el.connectorId)}" data-elicit-id="${escapeHtml(elicitId)}">Decline</button>
                </div>`
              : `<div class="meta" style="margin-top:6px;">Resolved (${escapeHtml(st)})${el.callbackStatus ? ` · Callback: ${escapeHtml(el.callbackStatus)}` : ""}${el.tokenPreview ? ` · Token ${escapeHtml(el.tokenPreview)}` : ""}</div>`;
            return `
              <div class="tutor-mcp-eval-case-row" data-elicit-card="${escapeHtml(elicitId)}">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(el.connectorName || el.connectorId)}</strong>
                  <span class="tutor-mcp-eval-case-status ${badgeCls}">${escapeHtml(st.toUpperCase())}${el.injectionFlagged ? " · SCRUBBED" : ""}</span>
                </div>
                <div style="font-size:0.84rem;margin-top:4px;">${escapeHtml(el.message || "Elicitation request")}</div>
                <div class="meta" style="margin-top:4px;">${el.checkpointKind ? `${escapeHtml(el.checkpointKind)} · ` : ""}Callback: ${escapeHtml(el.callbackUrl || "origin-pinned")} · Audience: ${escapeHtml(el.targetAudience || "")}</div>
                ${formHtml}
              </div>
            `;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No pending two-way elicitations. Connect a site above and trigger Simulate Elicitation or receive an inbound request.</div></div>`;

    elicitListEl.querySelectorAll("button[data-elicit-respond]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const action = String(btn.dataset.elicitRespond || "accept");
        const connId = String(btn.dataset.connId || "");
        const elicitId = String(btn.dataset.elicitId || "");
        if (!connId || !elicitId) return;

        const card = btn.closest("[data-elicit-card]");
        const elObj = byElicitId.get(elicitId);
        let content: Record<string, any> = {};
        if (action === "accept") {
          const collected = collectJsonSchemaFormValues(card, elObj?.requestedSchema || elObj?.requestedFields);
          twoWayElicitDrafts.set(elicitId, {
            values: collected.rawContent,
            fieldErrors: collected.fieldErrors,
          });
          if (!collected.ok) {
            wb.twoWayFormStatusMsg = collected.errors[0] || "Fix highlighted fields before replying.";
            renderTwoWayBridgeCard();
            return;
          }
          content = collected.content;
        }

        wb.twoWayActionLoading = true;
        wb.twoWayFormStatusMsg = `Signing & dispatching ${action} reply for ${elicitId}...`;
        renderTwoWayBridgeCard();
        try {
          const resp = await edgeRelayAwareFetch(
            `${getMcpBaseUrl()}/connectors/${encodeURIComponent(connId)}/elicitations/${encodeURIComponent(elicitId)}/respond`,
            {
              method: "POST",
              headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify({ action, content, persona: "interactive_user" }),
            }
          ).catch(() => null);
          const data = await resp?.json().catch(() => ({}));
          if (resp?.ok) {
            twoWayElicitDrafts.delete(elicitId);
            if (data?.summary) appState.mcpTwoWaySummary = data.summary;
            wb.twoWayFormStatusMsg = `Elicitation ${action}: ${data?.elicitation?.callbackStatus || "processed"}${data?.tokenPreview ? ` · JWT ${data.tokenPreview}` : ""}`;
            if (wb.onReloadConnectorsGlobal) void wb.onReloadConnectorsGlobal();
          } else {
            wb.twoWayFormStatusMsg = `Failed to respond: ${data?.error || "request rejected"}`;
          }
        } finally {
          wb.twoWayActionLoading = false;
          renderTwoWayBridgeCard();
        }
      });
    });
  }

  if (eventsListEl) {
    const events = Array.isArray(summary?.events) ? summary.events : [];
    eventsListEl.innerHTML = events.length
      ? events
          .slice(0, 15)
          .map((ev: any) => {
            const isOutbound = ev.direction === "outbound";
            const statusCls = ev.injectionFlagged ? "err" : isOutbound ? "ok" : "warn";
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(String(ev.direction || "inbound").toUpperCase())} · ${escapeHtml(ev.kind || "event")}</strong>
                  <span class="tutor-mcp-eval-case-status ${statusCls}">${escapeHtml(ev.authVerifiedBy || "verified")}${ev.injectionFlagged ? " · FLAGGED" : ""}</span>
                </div>
                <div style="font-size:0.83rem;margin-top:3px;">${escapeHtml(ev.summary || "")}</div>
                <div class="meta" style="margin-top:3px;">${escapeHtml(ev.connectorName || ev.connectorId)} · Aud: ${escapeHtml(ev.targetAudience || "")}</div>
              </div>
            `;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No inbound webhook pushes or outbound signed callbacks recorded yet.</div></div>`;
  }

  renderReversePrimitivesSection();
}


export function getComputedReverseSummary(): any {
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const serverSum = appState.mcpReverseSummary;
  if (serverSum && typeof serverSum === "object" && Array.isArray(serverSum.subscriptions)) {
    return serverSum;
  }
  return summarizeReversePrimitivesOverview({ connectors, subscriptions: [], samplingHistory: [], sseSubscriberCount: 0 });
}

export function renderReversePrimitivesSection(): void {
  const sseStatusEl = domEl("mcpReverseSseStatus");
  const sseToggleBtn = domEl("mcpReverseSseToggleBtn") as HTMLButtonElement | null;
  const kpiEl = domEl("mcpReverseKpis");
  const srcSel = domEl("mcpReverseSubSourceSelect") as HTMLSelectElement | null;
  const tgtSel = domEl("mcpReverseSubTargetSelect") as HTMLSelectElement | null;
  const sampleSiteSel = domEl("mcpReverseSampleSiteSelect") as HTMLSelectElement | null;
  const subAddBtn = domEl("mcpReverseSubAddBtn") as HTMLButtonElement | null;
  const pushResBtn = domEl("mcpReversePushResBtn") as HTMLButtonElement | null;
  const pushToolsBtn = domEl("mcpReversePushToolsBtn") as HTMLButtonElement | null;
  const subStatusEl = domEl("mcpReverseSubStatus");
  const subListEl = domEl("mcpReverseSubList");
  const sampleRunBtn = domEl("mcpReverseSampleRunBtn") as HTMLButtonElement | null;
  const sampleStatusEl = domEl("mcpReverseSampleStatus");
  const samplePreEl = domEl("mcpReverseSamplePre");
  const sampleHistEl = domEl("mcpReverseSampleHistoryList");

  const summary = getComputedReverseSummary();
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const orderedConnectors = [
    ...connectors.filter((c: any) => c.transport === "webmcp_bridge"),
    ...connectors.filter((c: any) => c.transport !== "webmcp_bridge"),
  ];
  const siteOptions = orderedConnectors.map((c: any) => ({
    value: String(c.id),
    label: `${c.name || c.id}${c.transport === "webmcp_bridge" ? " [WebMCP]" : ""}`,
  }));

  const selectedSource = syncSelectOptions(srcSel, siteOptions, srcSel?.value || wb.twoWaySelectedSiteId);
  const preferredTarget =
    tgtSel?.value && tgtSel.value !== selectedSource
      ? tgtSel.value
      : (siteOptions.find(o => o.value !== selectedSource)?.value || siteOptions[0]?.value || "");
  syncSelectOptions(tgtSel, siteOptions, preferredTarget);
  syncSelectOptions(sampleSiteSel, siteOptions, sampleSiteSel?.value || selectedSource || wb.twoWaySelectedSiteId);

  const isLive = Boolean(appState.mcpReverseSseConnected);
  if (sseStatusEl) {
    sseStatusEl.textContent = isLive
      ? `SSE Live · ${reverseSseFrames.length} frame(s) · ${Number(summary?.activeSubscriptionCount || 0)} sub(s)`
      : `SSE Idle · ${Number(summary?.sseSubscriberCount || 0)} listener(s) · ${Number(summary?.activeSubscriptionCount || 0)} sub(s)`;
  }
  if (sseToggleBtn) {
    sseToggleBtn.textContent = isLive ? "Disconnect SSE" : "Connect Live SSE";
  }

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Active Subscriptions</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.activeSubscriptionCount || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Reverse Notifications</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.reverseNotificationCount || 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Host Sampling Runs</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.samplingCount || 0)} (${Number(summary?.blockedSamplingCount || 0)} blocked)</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Mid-Session Drift Alerts</div>
        <div class="tutor-mcp-metric-val">${Number(summary?.driftFlaggedCount || 0)}</div>
      </div>
    `;
  }

  if (subAddBtn) subAddBtn.disabled = wb.reverseSubSaving || orderedConnectors.length < 2;
  if (pushResBtn) pushResBtn.disabled = wb.reverseSubSaving || !selectedSource;
  if (pushToolsBtn) pushToolsBtn.disabled = wb.reverseSubSaving || !selectedSource;
  if (sampleRunBtn) sampleRunBtn.disabled = wb.reverseSampleRunning || !orderedConnectors.length;

  if (subStatusEl) subStatusEl.textContent = wb.reverseSubStatusMsg;
  if (sampleStatusEl) {
    sampleStatusEl.textContent = wb.reverseSampleRunning
      ? "Running origin-isolated Host sampling/createMessage..."
      : wb.reverseSampleStatusMsg;
  }
  if (samplePreEl) {
    const hasOut = Boolean(wb.reverseSampleOutput);
    samplePreEl.classList.toggle("hidden", !hasOut);
    if (hasOut) samplePreEl.textContent = formatJsonPreview(wb.reverseSampleOutput);
  }

  if (subListEl) {
    const subs = Array.isArray(summary?.subscriptions) ? summary.subscriptions : [];
    subListEl.innerHTML = subs.length
      ? subs
          .map(
            (s: any) => `
          <div class="tutor-mcp-eval-case-row">
            <div class="tutor-mcp-eval-case-top">
              <strong>${escapeHtml(s.sourceConnectorName || s.sourceConnectorId)} &rarr; ${escapeHtml(s.targetConnectorName || s.targetConnectorId)}</strong>
              <div class="btns" style="margin:0;width:auto;">
                <span class="tutor-mcp-eval-case-status ok">${escapeHtml(s.targetAction || "elicitation_confirm")} · ${Number(s.hitCount || 0)} hit(s)</span>
                <button type="button" class="rec-btn" data-reverse-unsub="${escapeHtml(s.subscriptionId)}">Unsubscribe</button>
              </div>
            </div>
            <div class="meta">Pattern: <code>${escapeHtml(s.resourceUriPattern || "*")}</code>${s.transformPrompt ? ` · Hint: ${escapeHtml(s.transformPrompt)}` : ""}</div>
          </div>`
          )
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No cross-site resource subscriptions yet. Connect 2 sites above and bind source &rarr; target notifications.</div></div>`;

    subListEl.querySelectorAll("button[data-reverse-unsub]").forEach((btn: any) => {
      btn.addEventListener("click", async () => {
        const subId = String(btn.dataset.reverseUnsub || "").trim();
        if (!subId) return;
        const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/reverse/subscriptions/${encodeURIComponent(subId)}`, {
          method: "DELETE",
          headers: edgeAuthHeaders(),
        }).catch(() => null);
        const data = await resp?.json().catch(() => ({}));
        if (resp?.ok) {
          if (data?.summary) appState.mcpReverseSummary = data.summary;
          wb.reverseSubStatusMsg = `Removed subscription ${subId}.`;
        } else {
          wb.reverseSubStatusMsg = `Unsubscribe failed: ${data?.error || "request rejected"}`;
        }
        renderReversePrimitivesSection();
      });
    });
  }

  if (sampleHistEl) {
    const hist = Array.isArray(summary?.samplingHistory) ? summary.samplingHistory : [];
    const frameRows = reverseSseFrames.slice(0, 4).map((f: any) => {
      const cls = f.status === "blocked" ? "err" : f.type === "subscription_routed" || f.type === "hello" ? "ok" : "warn";
      return `
        <div class="tutor-mcp-eval-case-row">
          <div class="tutor-mcp-eval-case-top">
            <strong>SSE · ${escapeHtml(f.type || "event")}</strong>
            <span class="tutor-mcp-eval-case-status ${cls}">${escapeHtml(f.connectorName || f.connectorId || f.workspaceId || "stream")}</span>
          </div>
          <div class="meta">${escapeHtml(f.timestamp || f.connectedAt || "")}</div>
        </div>
      `;
    });
    const histRows = hist.slice(0, 8).map((r: any) => {
      const cls = r.status === "completed" ? "ok" : r.status === "blocked" ? "err" : "warn";
      return `
        <div class="tutor-mcp-eval-case-row">
          <div class="tutor-mcp-eval-case-top">
            <strong>${escapeHtml(r.connectorName || r.connectorId)} · ${escapeHtml(r.modelUsed || "host-llm")}</strong>
            <span class="tutor-mcp-eval-case-status ${cls}">${escapeHtml(String(r.status || "ok").toUpperCase())}${r.injectionFlagged ? " · SCRUBBED" : ""}</span>
          </div>
          <div class="meta">${escapeHtml(r.responsePreview || r.promptPreview || "")}</div>
        </div>
      `;
    });
    const combined = [...frameRows, ...histRows];
    sampleHistEl.innerHTML = combined.length
      ? combined.join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No host sampling completions or live SSE push frames yet.</div></div>`;
  }
}


export function renderOverviewKpis(): void {
  const grid = domEl("mcpOverviewKpis");
  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const gwSummary = getComputedGatewaySummary();
  const badgeEl = domEl("mcpGatewayOverviewBadge");
  if (badgeEl) {
    const idNote = gwSummary?.googleIdentity?.authenticated
      ? gwSummary.googleIdentity.email || "Google Linked"
      : "Gateway Ready";
    badgeEl.textContent = `${idNote} · ${Number(gwSummary?.googleSsoCount || 0)} SSO · ${Number(gwSummary?.governedPct ?? 100)}% governed · ${Number(gwSummary?.autonomousReadyCount || 0)}/${Number(gwSummary?.totalConnectors || 0)} agent-ready`;
  }
  if (!grid) return;
  const metrics = summarizeMcpWorkspaceMetrics(
    connectors,
    appState.mcpPoolStatus,
    appState.mcpTelemetryByServer || {}
  );
  const quarantinedNote = metrics.quarantinedTools > 0 ? ` · ${metrics.quarantinedTools} flagged` : "";
  grid.innerHTML = `
    <div class="tutor-mcp-metric-cell">
      <div class="tutor-mcp-metric-label">Active Connectors</div>
      <div class="tutor-mcp-metric-val">${metrics.enabledConnectors}/${metrics.totalConnectors} enabled</div>
    </div>
    <div class="tutor-mcp-metric-cell">
      <div class="tutor-mcp-metric-label">Tool &amp; Resource Surface</div>
      <div class="tutor-mcp-metric-val">${metrics.totalTools} tools · ${metrics.totalResources} res${escapeHtml(quarantinedNote)}</div>
    </div>
    <div class="tutor-mcp-metric-cell">
      <div class="tutor-mcp-metric-label">Session Pool</div>
      <div class="tutor-mcp-metric-val">${metrics.warmSessions} warm · ${metrics.pooledCalls} calls</div>
    </div>
    <div class="tutor-mcp-metric-cell">
      <div class="tutor-mcp-metric-label">Reliability &amp; Latency</div>
      <div class="tutor-mcp-metric-val">${metrics.avgSuccessRatePct}% ok · ${metrics.avgLatencyMs}ms</div>
    </div>
  `;
}

export function syncInspectedConnectorBar(): void {
  const subTab = normalizeMcpSubTab(appState.mcpActiveSubTab);
  const scopeBar = domEl("mcpConnectorScopeBar");
  if (scopeBar) scopeBar.classList.toggle("hidden", !SCOPED_SUB_TABS.has(subTab));

  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const sel = domEl("mcpInspectedConnectorSelect") as HTMLSelectElement | null;
  const selected = getSelectedConnector();
  syncSelectOptions(
    sel,
    connectors.map((c: any) => ({
      value: String(c.id),
      label: `${c.name || c.id} (${Array.isArray(c.tools) ? c.tools.length : 0}T)`,
    })),
    String(selected?.id || "")
  );
}


export function renderSharedContextCard(): void {
  const kpisEl = domEl("mcpScsKpis");
  const statusEl = domEl("mcpScsStatusMeta");
  const listEl = domEl("mcpScsEntriesList");
  const preEl = domEl("mcpScsInspectorPre");
  const simBtn = domEl("mcpScsSimulateBtn") as HTMLButtonElement | null;
  const clearBtn = domEl("mcpScsClearBtn") as HTMLButtonElement | null;
  if (!kpisEl && !listEl && !statusEl) return;

  const summary = appState.mcpScsSummary;
  const stats = summary?.stats || {
    entriesCount: 0,
    totalRevisions: 0,
    pollPayloadsOffloaded: 0,
    pollUnchangedHits: 0,
    pollDeltaHits: 0,
    bytesSaved: 0,
    tokensSavedEst: 0,
    savedPct: 0,
  };
  const entries = Array.isArray(summary?.entries) ? summary.entries : [];

  if (simBtn) {
    simBtn.disabled = Boolean(appState.mcpScsLoading);
    simBtn.textContent = appState.mcpScsLoading ? "Running Poll Check..." : "Run 3-Poll Delta Check";
  }
  if (clearBtn) {
    clearBtn.disabled = Boolean(appState.mcpScsLoading) || entries.length === 0;
  }

  if (kpisEl) {
    kpisEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">SCS Pointers</div>
        <div class="tutor-mcp-metric-val">${stats.entriesCount || 0} (${stats.totalRevisions || 0} rev)</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Poll Dedup &amp; Deltas</div>
        <div class="tutor-mcp-metric-val">${stats.pollUnchangedHits || 0} unchanged &middot; ${stats.pollDeltaHits || 0} delta</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Payload Offloaded</div>
        <div class="tutor-mcp-metric-val">${stats.pollPayloadsOffloaded || 0} polls</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Context Saved</div>
        <div class="tutor-mcp-metric-val">${stats.bytesSaved || 0} B (${stats.savedPct || 0}% &middot; ~${stats.tokensSavedEst || 0} tok)</div>
      </div>
    `;
  }

  if (statusEl) {
    if (appState.mcpScsLoading) {
      statusEl.textContent = "Running 3-poll async task check against Shared Context Store...";
    } else if (wb.mcpScsStatusMsg) {
      statusEl.textContent = wb.mcpScsStatusMsg;
    } else if (entries.length > 0) {
      statusEl.textContent = `Tracking ${entries.length} scs:// pointer(s) · Saved ~${stats.tokensSavedEst || 0} tokens (${stats.savedPct || 0}% reduction across ${stats.totalRevisions || 0} revision(s)).`;
    } else {
      statusEl.textContent = "No payloads offloaded to SCS yet. Run a 3-poll delta check or execute a multi-poll MCP task.";
    }
  }

  if (listEl) {
    listEl.innerHTML = entries.length
      ? entries
          .map((e: any) => {
            const cls = e.quarantined ? "err" : e.unchangedPollCount > 0 ? "ok" : "warn";
            const badge = e.quarantined
              ? "CaMeL QUARANTINED"
              : `${e.bytes || 0} B · v${e.revision || 1}${e.pollCount > 0 ? ` · ${e.pollCount} polls` : ""}`;
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong><code>${escapeHtml(e.versionedUri || e.uri)}</code></strong>
                  <div class="mcp-scs-row-actions">
                    <span class="tutor-mcp-eval-case-status ${cls}">${escapeHtml(badge)}</span>
                    <button type="button" class="batch-btn" data-scs-inspect="${escapeHtml(e.versionedUri || e.uri)}">Inspect</button>
                  </div>
                </div>
                <div class="meta">${escapeHtml(e.scope || "context")} · ${escapeHtml(e.toolName || e.entryKey || "")}${e.summary ? ` — ${escapeHtml(e.summary)}` : ""}</div>
              </div>
            `;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No active <code>scs://</code> pointers stored in this workspace.</div></div>`;

    listEl.querySelectorAll("button[data-scs-inspect]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const uri = btn.dataset.scsInspect;
        if (uri) void wb.inspectSharedContextEntry(uri);
      });
    });
  }

  if (preEl) {
    const inspected = appState.mcpScsInspectResult;
    if (inspected) {
      preEl.classList.remove("hidden");
      preEl.textContent = JSON.stringify(inspected, null, 2);
    } else {
      preEl.classList.add("hidden");
      preEl.textContent = "";
    }
  }
}


export function renderAutoMcpCard(): void {
  const cat = appState.mcpAutoMcpCatalog;
  const endpointMeta = domEl("mcpAutoMcpEndpointMeta");
  const kpisEl = domEl("mcpAutoMcpKpis");
  const statusEl = domEl("mcpAutoMcpStatusMeta");
  const toolsEl = domEl("mcpAutoMcpToolsList");
  const promptsEl = domEl("mcpAutoMcpPromptsList");
  const preEl = domEl("mcpAutoMcpPreviewPre");

  if (endpointMeta) {
    const ep = String(cat?.endpoint || "/api/mcp/auto");
    const oa = String(cat?.openApiUrl || "/api/mcp/openapi.json");
    endpointMeta.textContent = `Derives pruned/repaired MCP tools, OpenAPI 3.1 JSON, and prompts/list + prompts/get directly from Express routes · ${ep} · ${oa}`;
  }

  const stats = cat?.stats || {};
  const tools = Array.isArray(cat?.tools) ? cat.tools : [];
  const prompts = Array.isArray(cat?.prompts) ? cat.prompts : [];
  if (kpisEl) {
    kpisEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Express Routes</div>
        <div class="tutor-mcp-metric-val">${Number(stats.routeCount ?? stats.expressRouteCount ?? tools.length)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Derived Tools</div>
        <div class="tutor-mcp-metric-val">${Number(stats.toolCount ?? tools.length)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Pruned Internal Fields</div>
        <div class="tutor-mcp-metric-val">${Number(stats.prunedFieldCount ?? 0)}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Generated Prompts</div>
        <div class="tutor-mcp-metric-val">${Number(stats.promptCount ?? prompts.length)}</div>
      </div>
    `;
  }

  if (statusEl) {
    if (wb.autoMcpLoading) {
      statusEl.textContent = wb.autoMcpStatusMsg || "Running AutoMCP derivation / OpenAPI import...";
    } else if (wb.autoMcpStatusMsg) {
      statusEl.textContent = wb.autoMcpStatusMsg;
    } else if (cat?.ok) {
      statusEl.textContent = `AutoMCP ready: ${tools.length} Express REST tools (${Number(stats.prunedFieldCount || 0)} internal auth/tenant params pruned, ${Number(stats.repairedSchemaCount ?? stats.repairedCount ?? 0)} schema repairs) + ${prompts.length} prompts.`;
    }
  }

  if (toolsEl) {
    toolsEl.innerHTML = tools.length
      ? tools
          .slice(0, 14)
          .map((t: any) => {
            const b = t?.binding || t || {};
            const pruned = Array.isArray(b.prunedFields) ? b.prunedFields : [];
            const repairedCount = Number(b.repairedCount || 0);
            const badgeText = pruned.length
              ? `Pruned ${pruned.length} (${pruned.slice(0, 3).join(", ")})`
              : repairedCount > 0
                ? `Repaired ${repairedCount}`
                : "Clean schema";
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(t.name)}</strong>
                  <span class="tutor-mcp-eval-case-status ${pruned.length > 0 ? "ok" : "warn"}">${escapeHtml(String(b.method || "GET"))} ${escapeHtml(String(b.pathTemplate || ""))} · ${escapeHtml(badgeText)}</span>
                </div>
                <div class="meta">${escapeHtml(t.description || "")}</div>
              </div>`;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Unlock workspace or click Refresh Catalog to inspect derived Express REST MCP tools.</div></div>`;
  }

  if (promptsEl) {
    promptsEl.innerHTML = prompts.length
      ? prompts
          .map((p: any) => {
            const argsList = Array.isArray(p.arguments) ? p.arguments : [];
            const argSummary = argsList.length
              ? argsList.map((a: any) => `${a.name}${a.required ? "*" : ""}`).join(", ")
              : "no required args";
            return `
              <div class="tutor-mcp-eval-case-row">
                <div class="tutor-mcp-eval-case-top">
                  <strong>${escapeHtml(p.name)}</strong>
                  <button type="button" class="batch-btn" data-automcp-prompt-get="${escapeHtml(p.name)}">Run prompts/get</button>
                </div>
                <div class="meta">${escapeHtml(p.description || "")} · args: ${escapeHtml(argSummary)}</div>
              </div>`;
          })
          .join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">Auto-generated prompts/list templates will appear once AutoMCP catalog loads.</div></div>`;
  }

  if (preEl) {
    const showPreview = appState.mcpAutoMcpPreview !== null && appState.mcpAutoMcpPreview !== undefined;
    preEl.classList.toggle("hidden", !showPreview);
    if (showPreview) {
      preEl.textContent = formatJsonPreview(appState.mcpAutoMcpPreview);
    }
  }
}

