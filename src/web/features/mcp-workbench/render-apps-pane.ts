import { mountSandboxedSrcdocIframe, unmountSandboxedSrcdocIframe } from "../tutor-coding.js";
import { edgeAuthHeaders, edgeRelayAwareFetch } from "../tutor-storage.js";
import { appState } from "../../core/state.js";
import { domEl, sanitizeSafeUrl } from "../../core/helpers.js";
import { escapeHtml } from "../../../research/studio/studio-core.js";
import {
  DEFAULT_MCP_WEB_SURFACES,
  STUDY_MISCONCEPTION_LABELS,
  STUDY_SCAFFOLDING_STAGE_LABELS,
  canRenderMcpAppsUi,
  checkSymbolLedgerConsistency,
  compileMcpWebSurfaceTools,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
} from "../../../research/mcp/mcp-protocol.js";
import {
  type WorkbenchLedgerEntry,
  type WorkbenchPedagogyPlan,
  type WorkbenchScaffoldingState,
  type WorkbenchRavSummary,
  type WorkbenchRavReport,
  type WorkbenchJitCallout,
  type WorkbenchMemorySnapshot,
  type WorkbenchSecurityReport,
  studyBridgeHost,
  wb,
} from "./state.js";
import {
  getMcpBaseUrl,
  syncSelectOptions,
  formatJsonPreview,
} from "./helpers.js";

export function getSelectedMcpAppOption(): { serverId: string; uri: string; kind: string; surfaceId?: string } {
  const sel = domEl("mcpAppsSurfaceSelect") as HTMLSelectElement | null;
  if (sel?.value) {
    try {
      const parsed = JSON.parse(sel.value);
      if (parsed?.uri) return parsed;
    } catch {}
  }
  return {
    serverId: "study-actions",
    uri: String(appState.mcpAppsSelectedUri || "ui://ai-kb/study-radar"),
    kind: "declarative",
    surfaceId: "study-radar",
  };
}

export async function dispatchMcpAppsAction(
  surfaceId: string,
  actionName: string,
  args: Record<string, any> = {},
  source: "pool" | "playground" = "pool"
): Promise<void> {
  wb.mcpAppsStatusMsg = `Applying declarative action "${actionName}" on ${surfaceId}...`;
  if (source === "pool") renderMcpAppsPane();
  try {
    const resp = await edgeRelayAwareFetch(`${getMcpBaseUrl()}/apps/action`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ surfaceId, actionName, args }),
    }).catch(() => null);
    const data = await resp?.json().catch(() => ({}));
    if (!resp?.ok || !data?.ok) {
      wb.mcpAppsStatusMsg = `Action "${actionName}" failed: ${data?.error || "request rejected"}`;
      if (source === "playground" && appState.mcpResourceResult) {
        appState.mcpResourceResult = { ...appState.mcpResourceResult, error: data?.error || "Action rejected" };
        wb.renderPlaygroundPane();
      }
      renderMcpAppsPane();
      return;
    }

    if (Array.isArray(appState.mcpAppsSurfacesData?.surfaces)) {
      appState.mcpAppsSurfacesData = {
        ...appState.mcpAppsSurfacesData,
        surfaces: appState.mcpAppsSurfacesData.surfaces.map((s: any) =>
          s.surfaceId === data.surfaceId || s.uiUri === data.uiUri ? { ...s, state: data.state } : s
        ),
      };
    }

    const updatedRendered = {
      ...(data.rendered || {}),
      uri: data.uiUri,
      surfaceId: data.surfaceId,
      state: data.state,
      bridgeNonce: data.bridgeNonce,
      mcpApp: {
        isUiResource: true,
        allowed: true,
        code: "LOCAL_DECLARATIVE_UI",
        reason: "Local declarative MCP-Web surface updated via sandboxed srcdoc bridge.",
      },
    };

    if (
      source === "pool" ||
      appState.mcpAppsRendered?.uri === data.uiUri ||
      appState.mcpAppsRendered?.surfaceId === data.surfaceId
    ) {
      appState.mcpAppsRendered = updatedRendered;
    }
    if (source === "playground" || appState.mcpResourceResult?.uri === data.uiUri) {
      appState.mcpResourceResult = {
        ...(appState.mcpResourceResult || {}),
        ok: true,
        uri: data.uiUri,
        rendered: updatedRendered,
      };
      wb.renderPlaygroundPane();
    }
    wb.mcpAppsStatusMsg = `Updated ${data.surfaceId} via "${data.actionName}" (${(data.changedKeys || []).join(", ") || "no changes"}).`;
    renderMcpAppsPane();
  } catch (err: any) {
    wb.mcpAppsStatusMsg = `Action failed: ${String(err?.message || "network error")}`;
    renderMcpAppsPane();
  }
}

export function renderMcpAppsPane(): void {
  const surfSel = domEl("mcpAppsSurfaceSelect") as HTMLSelectElement | null;
  const schemaSel = domEl("mcpAppsSchemaModeSelect") as HTMLSelectElement | null;
  const renderBtn = domEl("mcpAppsRenderBtn") as HTMLButtonElement | null;
  const toggleRawBtn = domEl("mcpAppsToggleRawBtn") as HTMLButtonElement | null;
  const kpisEl = domEl("mcpAppsKpis");
  const statusEl = domEl("mcpAppsStatusMeta");
  const toolsEl = domEl("mcpAppsToolsList");
  const hostEl = domEl("mcpAppsSandboxHost");
  const rawEl = domEl("mcpAppsRawPre");

  const connectors = Array.isArray(appState.mcpConnectors) ? appState.mcpConnectors : [];
  const surfacesData = appState.mcpAppsSurfacesData;
  const surfaces =
    Array.isArray(surfacesData?.surfaces) && surfacesData.surfaces.length
      ? surfacesData.surfaces
      : DEFAULT_MCP_WEB_SURFACES;

  const connectorApps = Array.isArray(surfacesData?.connectorApps)
    ? surfacesData.connectorApps
    : connectors
        .filter((c: any) => {
          const res = Array.isArray(c?.resources) ? c.resources : [];
          return Boolean(
            c?.protocolProfile?.extensions?.mcpAppsAdvertised ||
              res.some((r: any) => isMcpUiResourceUri(r?.uri) || isMcpAppsUiContent(r))
          );
        })
        .map((c: any) => {
          const res = (Array.isArray(c?.resources) ? c.resources : []).filter(
            (r: any) => isMcpUiResourceUri(r?.uri) || isMcpAppsUiContent(r)
          );
          return {
            id: c.id,
            name: c.name || c.id,
            renderGate: canRenderMcpAppsUi(c, res[0]?.uri || "ui://connector/view"),
            uiResources: res,
          };
        });

  const studyArtifacts = Array.isArray(surfacesData?.studyArtifacts) ? surfacesData.studyArtifacts : [];
  const studyOptions: Array<{ value: string; label: string; uri: string }> = studyArtifacts.map((a: any) => ({
    value: JSON.stringify({ serverId: "study-actions", uri: a.uri, kind: "study_artifact", artifactId: a.id }),
    label: `Study Widget · ${a.title} (${a.uri})`,
    uri: a.uri,
  }));

  const surfaceOptions: Array<{ value: string; label: string; uri: string }> = [
    ...studyOptions,
    ...surfaces.map((s: any) => ({
      value: JSON.stringify({ serverId: "study-actions", uri: s.uiUri, kind: "declarative", surfaceId: s.surfaceId }),
      label: `MCP-Web · ${s.title} (${s.uiUri})`,
      uri: s.uiUri,
    })),
  ];

  const seenStudyUris = new Set(studyOptions.map(o => o.uri));
  for (const cApp of connectorApps) {
    const uiRes = Array.isArray(cApp.uiResources) && cApp.uiResources.length
      ? cApp.uiResources
      : [{ uri: `ui://${cApp.id}/view`, name: "Connector App View" }];
    for (const r of uiRes) {
      if (seenStudyUris.has(r.uri)) continue;
      surfaceOptions.push({
        value: JSON.stringify({ serverId: cApp.id, uri: r.uri, kind: "connector" }),
        label: `${cApp.name} · ${r.name || r.uri} [${cApp.renderGate?.allowed ? "Attested Opt-In" : cApp.renderGate?.code || "Locked"}]`,
        uri: r.uri,
      });
    }
  }

  const preferredOption =
    surfaceOptions.find(o => o.uri === appState.mcpAppsSelectedUri)?.value || surfaceOptions[0]?.value || "";
  const chosenVal = syncSelectOptions(
    surfSel,
    surfaceOptions.map(o => ({ value: o.value, label: o.label })),
    preferredOption
  );
  if (chosenVal) {
    try {
      const parsed = JSON.parse(chosenVal);
      if (parsed?.uri) appState.mcpAppsSelectedUri = parsed.uri;
    } catch {}
  }

  const mode = appState.mcpAppsSchemaMode === "compact_index" ? "compact_index" : "full";
  if (schemaSel) schemaSel.value = mode;

  const compiled =
    mode === "compact_index"
      ? surfacesData?.compiledCompact || compileMcpWebSurfaceTools(surfaces, { forceCompactIndex: true })
      : surfacesData?.compiledFull || compileMcpWebSurfaceTools(surfaces);

  const selectedOpt = getSelectedMcpAppOption();
  const matchedConn = connectors.find((c: any) => c.id === selectedOpt.serverId) || null;
  const gate = canRenderMcpAppsUi(matchedConn, selectedOpt.uri);

  if (renderBtn) {
    renderBtn.disabled = wb.mcpAppsLoading;
    renderBtn.textContent = wb.mcpAppsLoading ? "Rendering..." : "Render ui:// View";
  }
  if (toggleRawBtn) {
    toggleRawBtn.textContent = appState.mcpAppsShowRaw ? "Hide Raw" : "Raw Payload";
    toggleRawBtn.setAttribute("aria-pressed", String(Boolean(appState.mcpAppsShowRaw)));
  }

  if (kpisEl) {
    const fullBytes = Number(compiled?.fullSchemaBytes || compiled?.schemaBytes || 0);
    const activeBytes = Number(compiled?.schemaBytes || 0);
    const savedPct = fullBytes > 0 ? Math.max(0, Math.round(((fullBytes - activeBytes) / fullBytes) * 100)) : 0;
    const gateLabel = gate.allowed ? (gate.code === "LOCAL_DECLARATIVE_UI" ? "Local Ready" : "Opt-In Ready") : gate.code;
    kpisEl.innerHTML = `
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Schema Mode</div>
        <div class="tutor-mcp-metric-val">${mode === "compact_index" ? "Compact Index" : "Full Small"}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Exposed UI Tools</div>
        <div class="tutor-mcp-metric-val">${Array.isArray(compiled?.tools) ? compiled.tools.length : 0} tool(s)</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">Schema Footprint</div>
        <div class="tutor-mcp-metric-val">${activeBytes} B${savedPct > 0 ? ` (-${savedPct}%)` : ""}</div>
      </div>
      <div class="tutor-mcp-metric-cell">
        <div class="tutor-mcp-metric-label">AttestMCP UI Gate</div>
        <div class="tutor-mcp-metric-val">${escapeHtml(gateLabel)}</div>
      </div>
    `;
  }

  if (statusEl) {
    if (wb.mcpAppsLoading) {
      statusEl.textContent = "Rendering sandboxed ui:// view via srcdoc host...";
    } else if (wb.mcpAppsStatusMsg) {
      statusEl.textContent = wb.mcpAppsStatusMsg;
    } else {
      statusEl.textContent = gate.reason || "Select a declarative surface or external ui:// resource and render inside the sandboxed srcdoc host.";
    }
  }

  if (toolsEl) {
    const tools = Array.isArray(compiled?.tools) ? compiled.tools : [];
    const indexRows =
      mode === "compact_index" && Array.isArray(compiled?.surfaceIndex)
        ? compiled.surfaceIndex.map(
            (idx: any) => `
            <div class="tutor-mcp-eval-case-row">
              <div class="tutor-mcp-eval-case-top">
                <strong>Index: ${escapeHtml(idx.uiUri)}</strong>
                <span class="tutor-mcp-eval-case-status warn">${Array.isArray(idx.actions) ? idx.actions.length : 0} action(s) · ${(idx.stateKeys || []).length} key(s)</span>
              </div>
              <div class="meta">State: ${escapeHtml((idx.stateKeys || []).join(", "))} · Actions: ${escapeHtml((idx.actions || []).map((a: any) => a.name).join(", "))}</div>
            </div>`
          )
        : [];
    const toolRows = tools.map((t: any) => {
      const kind = t?._mcpWeb?.kind || "tool";
      const reqCount = Array.isArray(t?.inputSchema?.required) ? t.inputSchema.required.length : 0;
      return `
        <div class="tutor-mcp-eval-case-row">
          <div class="tutor-mcp-eval-case-top">
            <strong>${escapeHtml(t.name)}</strong>
            <span class="tutor-mcp-eval-case-status ok">${escapeHtml(String(kind).toUpperCase())} · ${reqCount} req</span>
          </div>
          <div class="meta">${escapeHtml(t.description || "")}</div>
        </div>
      `;
    });
    const combined = [...toolRows, ...indexRows];
    toolsEl.innerHTML = combined.length
      ? combined.join("")
      : `<div class="tutor-mcp-eval-case-row"><div class="meta">No declarative MCP-Web schemas compiled yet.</div></div>`;
  }

  const rendered = appState.mcpAppsRendered;
  const bridgeLogEl = domEl("mcpAppsBridgeLog");
  if (bridgeLogEl) {
    studyBridgeHost.renderEventLog(bridgeLogEl, wb.mcpStudyBridgeEvents);
  }
  const createStudyBtn = domEl("mcpStudyCreateBtn") as HTMLButtonElement | null;
  if (createStudyBtn) {
    createStudyBtn.disabled = wb.mcpStudyCreating;
    createStudyBtn.textContent = wb.mcpStudyCreating ? "Creating..." : "Create ui://study/ Widget";
  }

  const activeStudyUri =
    rendered?.kind === "study_artifact" && rendered?.uri
      ? String(rendered.uri)
      : studyOptions.some(o => o.uri === appState.mcpAppsSelectedUri)
        ? String(appState.mcpAppsSelectedUri)
        : studyOptions[0]?.uri || "";
  const activeStudyArtifact =
    studyArtifacts.find((a: any) => a?.uri === activeStudyUri) ||
    (rendered?.kind === "study_artifact" ? rendered.artifact : null) ||
    null;

  const schemaPanelEl = domEl("mcpStudySchemaPanel");
  const specSummaryEl = domEl("mcpStudySpecSummary");
  const specPreEl = domEl("mcpStudySpecPre");
  const toggleSpecBtn = domEl("mcpStudyToggleSpecBtn") as HTMLButtonElement | null;
  const patchBtn = domEl("mcpStudyPatchBtn") as HTMLButtonElement | null;
  const patchStatusEl = domEl("mcpStudyPatchStatus");
  const patchHistoryEl = domEl("mcpStudyPatchHistory");

  if (schemaPanelEl) {
    schemaPanelEl.classList.toggle("hidden", !activeStudyArtifact);
  }
  if (activeStudyArtifact) {
    const conceptsCount = Array.isArray(activeStudyArtifact.concepts)
      ? activeStudyArtifact.concepts.length
      : Array.isArray(activeStudyArtifact.nodes)
        ? activeStudyArtifact.nodes.length
        : 0;
    const edgesCount = Array.isArray(activeStudyArtifact.edges) ? activeStudyArtifact.edges.length : 0;
    const stepsCount = Array.isArray(activeStudyArtifact.steps) ? activeStudyArtifact.steps.length : 0;
    const qsCount = Array.isArray(activeStudyArtifact.questions) ? activeStudyArtifact.questions.length : 1;
    const paramsCount = Array.isArray(activeStudyArtifact.parameters) ? activeStudyArtifact.parameters.length : 0;
    const refsCount = Array.isArray(activeStudyArtifact.sourceRefs) ? activeStudyArtifact.sourceRefs.length : 0;
    if (specSummaryEl) {
      const mc = activeStudyArtifact.malleableControls;
      const mcLabel =
        mc && typeof mc === "object"
          ? ` · ${String(mc.depth || "balanced")}/${String(mc.abstraction || "analogy")}/${String(mc.scaffoldLevel || "hint_only")}/${String(mc.analogyDomain || "everyday")}`
          : "";
      specSummaryEl.textContent = `${activeStudyArtifact.uri} · v${Number(activeStudyArtifact.version || 1)} · ${conceptsCount} concepts · ${edgesCount} edges · ${stepsCount} steps · ${qsCount} Q · ${paramsCount} params · ${refsCount} refs${mcLabel}`;
    }
    if (toggleSpecBtn) {
      toggleSpecBtn.textContent = wb.mcpStudyShowSpec ? "Hide Canonical Spec" : "View Canonical Spec";
      toggleSpecBtn.setAttribute("aria-pressed", String(wb.mcpStudyShowSpec));
    }
    if (specPreEl) {
      specPreEl.classList.toggle("hidden", !wb.mcpStudyShowSpec);
      if (wb.mcpStudyShowSpec) {
        specPreEl.textContent = formatJsonPreview(activeStudyArtifact);
      }
    }
    if (patchBtn) {
      patchBtn.disabled = wb.mcpStudyPatching;
      patchBtn.textContent = wb.mcpStudyPatching ? "Patching..." : "Apply JSON Patch";
    }
    if (patchStatusEl) {
      patchStatusEl.textContent = wb.mcpStudyPatchStatusMsg;
    }
    if (patchHistoryEl) {
      patchHistoryEl.replaceChildren();
      const hist = Array.isArray(activeStudyArtifact.patchHistory) ? activeStudyArtifact.patchHistory : [];
      if (!hist.length) {
        const empty = document.createElement("div");
        empty.className = "mcp-study-log-empty meta";
        empty.textContent = "No schema patches applied yet. Use a preset above or enter RFC 6902 JSON Patch ops.";
        patchHistoryEl.appendChild(empty);
      } else {
        for (const h of hist.slice(0, 6)) {
          const row = document.createElement("div");
          row.className = "mcp-study-log-row";
          const top = document.createElement("div");
          top.className = "mcp-study-log-top";
          const title = document.createElement("strong");
          title.textContent = `v${h.prevVersion} -> v${h.version} · ${h.opsCount} op(s)`;
          const meta = document.createElement("span");
          meta.className = "meta tabular";
          meta.textContent = `${Array.isArray(h.paths) ? h.paths.join(", ") : ""} · ${String(h.ts || "").slice(11, 19)}`;
          top.appendChild(title);
          top.appendChild(meta);
          const desc = document.createElement("div");
          desc.className = "meta";
          desc.textContent = String(h.reason || "Incremental JSON-Patch update");
          row.appendChild(top);
          row.appendChild(desc);
          patchHistoryEl.appendChild(row);
        }
      }
    }
    const pedPanelEl = domEl("mcpStudyPedagogyPanel");
    const pedSummaryEl = domEl("mcpStudyPedagogySummary");
    const ledgerListEl = domEl("mcpStudySymbolLedgerList");
    const scafSummaryEl = domEl("mcpStudyScaffoldingSummary");
    const scafPromptEl = domEl("mcpStudyScaffoldingPrompt");
    const pedStatusEl = domEl("mcpStudyPedagogyStatus");
    const planPedBtn = domEl("mcpStudyPlanPedagogyBtn") as HTMLButtonElement | null;
    const escalateBtn = domEl("mcpStudyEscalateBtn") as HTMLButtonElement | null;

    if (pedPanelEl) {
      pedPanelEl.classList.remove("hidden");
      const rawLedger = Array.isArray(activeStudyArtifact.symbolLedger)
        ? (activeStudyArtifact.symbolLedger as WorkbenchLedgerEntry[])
        : [];
      const rawPlan =
        activeStudyArtifact.pedagogyPlan && typeof activeStudyArtifact.pedagogyPlan === "object"
          ? (activeStudyArtifact.pedagogyPlan as WorkbenchPedagogyPlan)
          : null;
      const consistency = checkSymbolLedgerConsistency({
        symbolLedger: rawLedger.map((entry, idx) => ({
          id: entry.id || `sym_${idx}`,
          symbol: entry.symbol || "",
          meaning: entry.meaning || "",
          colorToken: (entry.colorToken || "slate") as "slate" | "blue" | "amber" | "green" | "teal" | "rose",
          colorHex: entry.colorHex || "#64748b",
          units: entry.units || "",
          role: (entry.role || "variable") as "baseline" | "rate" | "intermediate" | "output" | "cross_term" | "parameter" | "variable",
        })),
        concepts: Array.isArray(activeStudyArtifact.concepts) ? activeStudyArtifact.concepts : [],
        steps: Array.isArray(activeStudyArtifact.steps) ? activeStudyArtifact.steps : [],
        chartSeries: Array.isArray(activeStudyArtifact.chartSeries) ? activeStudyArtifact.chartSeries : [],
      });
      if (pedSummaryEl) {
        const planVer = rawPlan?.ledgerVersion ? `Ledger v${rawPlan.ledgerVersion}` : "Ledger ready";
        const plannedTag = rawPlan?.plannedBeforeRender !== false ? "Planned before render" : "Pending plan";
        pedSummaryEl.textContent = `${planVer} · ${rawLedger.length} symbol(s) · ${consistency.coveragePct}% coverage · ${plannedTag}`;
      }
      if (ledgerListEl) {
        ledgerListEl.replaceChildren();
        if (!rawLedger.length) {
          const emptyEl = document.createElement("div");
          emptyEl.className = "mcp-study-log-empty meta";
          emptyEl.textContent = "No symbols in ledger yet. Click Plan Symbol Ledger to generate symbol mappings.";
          ledgerListEl.appendChild(emptyEl);
        } else {
          for (const entry of rawLedger) {
            const item = document.createElement("div");
            item.className = "mcp-study-ledger-item";

            const top = document.createElement("div");
            top.className = "mcp-study-ledger-top";

            const swatch = document.createElement("span");
            swatch.className = "mcp-study-ledger-swatch";
            swatch.style.backgroundColor = String(entry.colorHex || "#3b82f6");
            swatch.setAttribute("aria-hidden", "true");

            const symEl = document.createElement("span");
            symEl.className = "mcp-study-ledger-sym";
            symEl.textContent = String(entry.symbol || "x");

            const tokenEl = document.createElement("span");
            tokenEl.className = "meta";
            tokenEl.textContent = String(entry.colorToken || "blue");

            const unitsEl = document.createElement("span");
            unitsEl.className = "mcp-study-ledger-units tabular";
            unitsEl.textContent = String(entry.units || "units");

            top.appendChild(swatch);
            top.appendChild(symEl);
            top.appendChild(tokenEl);
            top.appendChild(unitsEl);

            const meaningEl = document.createElement("div");
            meaningEl.className = "mcp-study-ledger-meaning";
            meaningEl.textContent = `${String(entry.meaning || "")} (${String(entry.role || "variable")})`;

            item.appendChild(top);
            item.appendChild(meaningEl);
            ledgerListEl.appendChild(item);
          }
        }
      }

      const activeState = (activeStudyArtifact.state && typeof activeStudyArtifact.state === "object"
        ? activeStudyArtifact.state
        : {}) as Record<string, unknown>;
      const scaf =
        activeState.scaffolding && typeof activeState.scaffolding === "object"
          ? (activeState.scaffolding as WorkbenchScaffoldingState)
          : null;
      const attemptCount = Number(scaf?.attemptCount ?? activeState.attemptCount ?? activeState.attempts ?? 0);
      const hintTier = Number(scaf?.hintTier ?? activeState.hintTier ?? 0);
      const stageKey = String(scaf?.stage || "initial");
      const stageMap = STUDY_SCAFFOLDING_STAGE_LABELS as Record<string, string>;
      const miscMap = STUDY_MISCONCEPTION_LABELS as Record<string, string>;
      const stageLabel = stageMap[stageKey] || "Cold Probe";
      const miscKey = String(scaf?.misconceptionTag || activeState.misconceptionTag || "none");
      const miscLabel = String(
        scaf?.misconceptionLabel || miscMap[miscKey] || "None recorded"
      );
      const guardLabel = scaf?.answerWithheld === false ? "Answer revealed" : "Answer withheld";

      if (scafSummaryEl) {
        scafSummaryEl.textContent = `Attempt #${attemptCount} · Hint Tier ${hintTier}/4 · ${stageLabel} · ${guardLabel} · Misconception: ${miscLabel}`;
      }
      if (scafPromptEl) {
        scafPromptEl.textContent = String(
          scaf?.activePrompt ||
            "Submit an answer or request a hint inside the widget to step through Socratic Question -> Structural Hint -> Faded Worked Example -> Full Reveal."
        );
      }
      if (pedStatusEl) {
        pedStatusEl.textContent = wb.mcpStudyPedagogyStatusMsg || (rawPlan?.notationRule || "");
      }
      if (planPedBtn) {
        planPedBtn.disabled = wb.mcpStudyPedagogyLoading;
        planPedBtn.textContent = wb.mcpStudyPedagogyLoading ? "Planning..." : "Plan Symbol Ledger";
      }
      if (escalateBtn) {
        escalateBtn.disabled = wb.mcpStudyPedagogyLoading || hintTier >= 4;
        escalateBtn.textContent = wb.mcpStudyPedagogyLoading
          ? "Updating..."
          : hintTier >= 4
            ? "Tier 4 · Max Revealed"
            : "Escalate Scaffolding Tier";
      }
    }

    const ravPanelEl = domEl("mcpStudyRavPanel");
    const ravSummaryEl = domEl("mcpStudyRavSummary");
    const ravMetricsEl = domEl("mcpStudyRavMetrics");
    const ravChecklistEl = domEl("mcpStudyRavChecklist");
    const ravRevisionsEl = domEl("mcpStudyRavRevisions");
    const ravCapturesEl = domEl("mcpStudyRavCaptures");
    const ravStatusEl = domEl("mcpStudyRavStatus");
    const verifyRavBtn = domEl("mcpStudyVerifyRavBtn") as HTMLButtonElement | null;
    const testDefectBtn = domEl("mcpStudyTestRavDefectBtn") as HTMLButtonElement | null;
    const toggleCapsBtn = domEl("mcpStudyRavToggleCapsBtn") as HTMLButtonElement | null;

    if (ravPanelEl) {
      ravPanelEl.classList.remove("hidden");
      const activeRavReport =
        (wb.mcpStudyRavReport && (!wb.mcpStudyRavReport.resourceUri || wb.mcpStudyRavReport.resourceUri === activeStudyArtifact.uri)
          ? wb.mcpStudyRavReport
          : null) ||
        (rendered?.kind === "study_artifact" && rendered?.uri === activeStudyArtifact.uri && rendered?.ravReport
          ? (rendered.ravReport as WorkbenchRavReport)
          : null);
      const ravData: WorkbenchRavSummary | null =
        activeRavReport ||
        (activeStudyArtifact.ravSummary as WorkbenchRavSummary | null) ||
        (activeStudyArtifact.state?.ravSummary as WorkbenchRavSummary | null) ||
        null;

      if (verifyRavBtn) {
        verifyRavBtn.disabled = wb.mcpStudyRavLoading;
        verifyRavBtn.textContent = wb.mcpStudyRavLoading ? "Verifying..." : "Run RaV Self-Check";
      }
      if (testDefectBtn) {
        testDefectBtn.disabled = wb.mcpStudyRavLoading;
        testDefectBtn.textContent = wb.mcpStudyRavLoading ? "Revising..." : "Test Defect Self-Correction";
      }
      if (toggleCapsBtn) {
        const capCount = Array.isArray(activeRavReport?.captures) ? activeRavReport.captures.length : 0;
        toggleCapsBtn.disabled = capCount === 0;
        toggleCapsBtn.setAttribute("aria-pressed", String(wb.mcpStudyRavShowCaptures && capCount > 0));
        toggleCapsBtn.textContent =
          capCount > 0
            ? (wb.mcpStudyRavShowCaptures ? `Hide Temporal Captures (${capCount})` : `View Temporal Captures (${capCount})`)
            : "View Temporal Captures";
      }

      if (ravSummaryEl) {
        if (ravData && ravData.verified) {
          const verdict = ravData.passed ? "PASSED" : "NEEDS REVIEW";
          const vlmTag = ravData.vlmUsed ? " · VLM Critic" : " · Deterministic Critic";
          ravSummaryEl.textContent = `${verdict} (${Number(ravData.overallScore || 0)}/100) · ${String(ravData.runner || "headless_chromium")}${vlmTag} · Revisions ${Number(ravData.revisionCount || 0)}/${Number(ravData.maxRevisions || 2)}`;
        } else {
          ravSummaryEl.textContent = "Pre-serve RaV pending: click Run RaV Self-Check or Render Widget to run temporal Chromium inspection.";
        }
      }

      if (ravMetricsEl) {
        ravMetricsEl.replaceChildren();
        const ds = ravData?.domSummary || {};
        const kpiPairs: Array<{ label: string; val: string }> = ravData && ravData.verified
          ? [
              { label: "RaV Score", val: `${Number(ravData.overallScore || 0)} / 100` },
              { label: "Horizontal Overflow", val: `${Number(ds.maxOverflowPx || 0)} px` },
              { label: "AABB Overlaps", val: String(Number(ds.overlapCount || 0)) },
              { label: "Console Errors", val: String(Number(ds.consoleErrorCount || 0)) },
              { label: "Revisions Applied", val: `${Number(ravData.revisionCount || 0)} / ${Number(ravData.maxRevisions || 2)}` },
            ]
          : [
              { label: "RaV Score", val: "Pending" },
              { label: "Horizontal Overflow", val: "—" },
              { label: "AABB Overlaps", val: "—" },
              { label: "Console Errors", val: "—" },
              { label: "Revisions Applied", val: "0 / 2" },
            ];
        for (const k of kpiPairs) {
          const cell = document.createElement("div");
          cell.className = "tutor-mcp-metric-cell";
          const lbl = document.createElement("div");
          lbl.className = "tutor-mcp-metric-label";
          lbl.textContent = k.label;
          const val = document.createElement("div");
          val.className = "tutor-mcp-metric-val";
          val.textContent = k.val;
          cell.appendChild(lbl);
          cell.appendChild(val);
          ravMetricsEl.appendChild(cell);
        }
      }

      if (ravChecklistEl) {
        ravChecklistEl.replaceChildren();
        const items = Array.isArray(ravData?.checklist) ? ravData.checklist : [];
        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "mcp-study-log-empty meta";
          empty.textContent = "Checklist diagnostics populate after Chromium temporal verification runs.";
          ravChecklistEl.appendChild(empty);
        } else {
          for (const item of items) {
            const box = document.createElement("div");
            box.className = `mcp-study-rav-check-item ${item.passed ? "ok" : "warn"}`;
            const top = document.createElement("div");
            top.className = "mcp-study-log-head";
            const strong = document.createElement("strong");
            strong.textContent = String(item.label || item.id || "Check");
            const badge = document.createElement("span");
            badge.className = "meta tabular";
            badge.textContent = `${item.passed ? "PASS" : "REVISE"} · ${Number(item.score || 0)}/100`;
            top.appendChild(strong);
            top.appendChild(badge);
            const det = document.createElement("div");
            det.className = "meta tabular";
            det.textContent = String(item.details || "");
            box.appendChild(top);
            box.appendChild(det);
            ravChecklistEl.appendChild(box);
          }
        }
      }

      if (ravRevisionsEl) {
        ravRevisionsEl.replaceChildren();
        const revs = Array.isArray(ravData?.revisions) ? ravData.revisions : [];
        if (!revs.length) {
          const cleanNote = document.createElement("div");
          cleanNote.className = "mcp-study-log-empty meta";
          cleanNote.textContent = ravData?.verified
            ? "0 revision patches needed — initial render passed all 5 RaV visual & pedagogy checks."
            : "Revision trace will list up to 2 targeted code/override patches if any layout or ledger defect is flagged.";
          ravRevisionsEl.appendChild(cleanNote);
        } else {
          for (const rev of revs) {
            const row = document.createElement("div");
            row.className = "mcp-study-log-row";
            const top = document.createElement("div");
            top.className = "mcp-study-log-head";
            const title = document.createElement("strong");
            title.textContent = `Patch #${Number(rev.attempt || 1)} (${String(rev.patchId || "rav-patch")})`;
            const tag = document.createElement("span");
            tag.className = "meta tabular";
            tag.textContent = Array.isArray(rev.targetDefects) ? rev.targetDefects.join(", ") : "";
            top.appendChild(title);
            top.appendChild(tag);
            const desc = document.createElement("div");
            desc.className = "meta";
            desc.textContent = String(rev.rationale || "");
            row.appendChild(top);
            row.appendChild(desc);
            ravRevisionsEl.appendChild(row);
          }
        }
      }

      if (ravCapturesEl) {
        const caps = Array.isArray(activeRavReport?.captures) ? activeRavReport.captures : [];
        const showCaps = Boolean(wb.mcpStudyRavShowCaptures && caps.length > 0);
        ravCapturesEl.classList.toggle("hidden", !showCaps);
        ravCapturesEl.replaceChildren();
        if (showCaps) {
          for (const cap of caps) {
            const card = document.createElement("div");
            card.className = "mcp-study-rav-cap-card";
            const lbl = document.createElement("strong");
            lbl.textContent = String(cap.label || cap.stage || "Stage");
            card.appendChild(lbl);
            const metaLine = document.createElement("div");
            metaLine.className = "meta tabular";
            const ov = Number(cap.domDiagnostics?.overflowPx || 0);
            const ovl = Array.isArray(cap.domDiagnostics?.overlappingPairs) ? cap.domDiagnostics.overlappingPairs.length : 0;
            metaLine.textContent = `View: ${String(cap.activeView || "map")} · Changed: ${cap.stateChanged ? "yes" : "initial"} · Overflow: ${ov}px · Overlaps: ${ovl}`;
            card.appendChild(metaLine);
            const safeShotUrl = sanitizeSafeUrl(cap.screenshotDataUrl, { allowDataImage: true });
            if (safeShotUrl) {
              const img = document.createElement("img");
              img.className = "mcp-study-rav-cap-img";
              img.alt = `Temporal capture: ${String(cap.label || cap.stage || "stage")}`;
              img.src = safeShotUrl;
              card.appendChild(img);
            }
            ravCapturesEl.appendChild(card);
          }
        }
      }

      if (ravStatusEl) {
        ravStatusEl.textContent = wb.mcpStudyRavStatusMsg || String(activeRavReport?.vlmSummary || "");
      }
    }

    const memPanelEl = domEl("mcpStudyMemoryPanel");
    const memSummaryEl = domEl("mcpStudyMemorySummary");
    const memMetricsEl = domEl("mcpStudyMemoryMetrics");
    const memPairsEl = domEl("mcpStudyMemoryPairs");
    const memJitEl = domEl("mcpStudyMemoryJit");
    const memEventsEl = domEl("mcpStudyMemoryEvents");
    const memStatusEl = domEl("mcpStudyMemoryStatus");
    const logMissBtn = domEl("mcpStudyLogMissBtn") as HTMLButtonElement | null;
    const contrastBtn = domEl("mcpStudyContrastBtn") as HTMLButtonElement | null;
    const refreshMemBtn = domEl("mcpStudyRefreshMemoryBtn") as HTMLButtonElement | null;
    if (memPanelEl) {
      memPanelEl.classList.remove("hidden");
      const snap = wb.mcpStudyMemorySnapshot || {};
      const mSum = snap.summary || {};
      const pairs = Array.isArray(snap.confusionPairs) ? snap.confusionPairs : [];
      const jitList = Array.isArray(activeStudyArtifact?.jitCallouts) && activeStudyArtifact.jitCallouts.length
        ? (activeStudyArtifact.jitCallouts as WorkbenchJitCallout[])
        : Array.isArray(snap.jitCallouts)
          ? snap.jitCallouts
          : [];
      const recentEvs = Array.isArray(snap.recentEvents) ? snap.recentEvents : [];
      const contrastCount = Array.isArray(snap.contrastArtifacts) ? snap.contrastArtifacts.length : 0;
      if (memSummaryEl) {
        memSummaryEl.textContent = `${Number(mSum.totalEvents || 0)} events · ${Number(mSum.confusablePairsCount || 0)} confusable pair(s) · ${Number(mSum.dueNowCount || 0)} due now`;
      }
      if (logMissBtn) {
        logMissBtn.disabled = wb.mcpStudyMemoryLoading;
        logMissBtn.textContent = wb.mcpStudyMemoryLoading ? "Recording..." : "Log Missed Attempt";
      }
      if (contrastBtn) {
        contrastBtn.disabled = wb.mcpStudyMemoryLoading;
        contrastBtn.textContent = wb.mcpStudyMemoryLoading ? "Building..." : "Generate Contrast Artifact";
      }
      if (refreshMemBtn) {
        refreshMemBtn.disabled = wb.mcpStudyMemoryLoading;
      }
      if (memMetricsEl) {
        memMetricsEl.replaceChildren();
        const kpis: Array<{ label: string; value: string }> = [
          { label: "Events", value: String(Number(mSum.totalEvents || 0)) },
          { label: "Tracked", value: String(Number(mSum.monitoredConcepts || 0)) },
          { label: "Pairs", value: String(Number(mSum.confusablePairsCount || 0)) },
          { label: "Due Now", value: String(Number(mSum.dueNowCount || 0)) },
          { label: "Contrasts", value: String(contrastCount) },
        ];
        for (const k of kpis) {
          const cell = document.createElement("div");
          cell.className = "mcp-study-prov-cell";
          const lbl = document.createElement("div");
          lbl.className = "mcp-study-prov-label";
          lbl.textContent = k.label;
          const val = document.createElement("div");
          val.className = "mcp-study-prov-value mcp-study-prov-mono";
          val.textContent = k.value;
          cell.appendChild(lbl);
          cell.appendChild(val);
          memMetricsEl.appendChild(cell);
        }
      }
      if (memPairsEl) {
        memPairsEl.replaceChildren();
        const contrastList = Array.isArray(snap.contrastArtifacts) ? snap.contrastArtifacts : [];
        if (!pairs.length && !contrastList.length) {
          const empty = document.createElement("div");
          empty.className = "mcp-study-log-empty meta";
          empty.textContent = "No high-interference pairs yet. Miss a quiz item or click Log Missed Attempt to score semantic similarity + co-mistake rate.";
          memPairsEl.appendChild(empty);
        } else {
          for (const p of pairs.slice(0, 4)) {
            const card = document.createElement("div");
            const cls = p.recommendedAction === "auto_contrast" ? "high" : p.recommendedAction === "review_pair" ? "review" : "";
            card.className = `mcp-study-mem-pair${cls ? ` ${cls}` : ""}`;
            const head = document.createElement("div");
            head.className = "mcp-study-log-head";
            const titleEl = document.createElement("strong");
            titleEl.textContent = `${String(p.conceptALabel || p.conceptAId || "A")} ↔ ${String(p.conceptBLabel || p.conceptBId || "B")}`;
            const scoreEl = document.createElement("span");
            scoreEl.className = "meta tabular";
            scoreEl.textContent = `${Math.round(Number(p.interferenceScore || 0) * 100)}% interference`;
            head.appendChild(titleEl);
            head.appendChild(scoreEl);
            const metaLine = document.createElement("div");
            metaLine.className = "meta tabular";
            metaLine.textContent = `Semantic ${Math.round(Number(p.semanticSimilarity || 0) * 100)}% · Co-mistakes: ${Number(p.coMistakeCount || 0)} (${Math.round(Number(p.coMistakeRate || 0) * 100)}%)`;
            const actBtn = document.createElement("button");
            actBtn.type = "button";
            actBtn.className = "batch-btn";
            actBtn.textContent = `Contrast ${String(p.conceptALabel || "A")} vs ${String(p.conceptBLabel || "B")}`;
            actBtn.addEventListener("click", () => {
              void wb.triggerStudyContrastHandler?.(String(p.conceptAId || ""), String(p.conceptBId || ""));
            });
            card.appendChild(head);
            card.appendChild(metaLine);
            card.appendChild(actBtn);
            memPairsEl.appendChild(card);
          }
          for (const c of contrastList.slice(0, 4)) {
            const uri = String(c.uri || (c.id ? `ui://study/${c.id}` : "")).trim();
            if (!uri) continue;
            const card = document.createElement("div");
            card.className = "mcp-study-mem-pair review";
            const head = document.createElement("div");
            head.className = "mcp-study-log-head";
            const titleEl = document.createElement("strong");
            titleEl.textContent = String(c.title || uri);
            const badgeEl = document.createElement("span");
            badgeEl.className = "meta tabular";
            badgeEl.textContent = uri;
            head.appendChild(titleEl);
            head.appendChild(badgeEl);
            const openBtn = document.createElement("button");
            openBtn.type = "button";
            openBtn.className = "batch-btn mcp-study-open-contrast-btn";
            openBtn.textContent = `Open Contrast ${uri}`;
            openBtn.addEventListener("click", () => {
              const prevData = appState.mcpAppsSurfacesData || {};
              const prevList = Array.isArray(prevData.studyArtifacts) ? prevData.studyArtifacts : [];
              if (!prevList.some((a: any) => a?.uri === uri || (c.id && a?.id === c.id))) {
                appState.mcpAppsSurfacesData = { ...prevData, studyArtifacts: [c, ...prevList] };
              }
              appState.mcpAppsSelectedUri = uri;
              renderMcpAppsPane();
              (domEl("mcpAppsRenderBtn") as HTMLButtonElement | null)?.click();
            });
            card.appendChild(head);
            card.appendChild(openBtn);
            memPairsEl.appendChild(card);
          }
        }
      }
      if (memJitEl) {
        memJitEl.replaceChildren();
        if (jitList.length > 0) {
          for (const item of jitList.slice(0, 3)) {
            const box = document.createElement("div");
            box.className = `mcp-study-mem-callout${item.severity === "high" ? " high" : ""}`;
            const hd = document.createElement("strong");
            hd.textContent = String(item.headline || "Irec Recall Checkpoint");
            const body = document.createElement("div");
            body.className = "meta";
            body.textContent = String(item.socraticPrompt || "");
            box.appendChild(hd);
            box.appendChild(body);
            memJitEl.appendChild(box);
          }
        }
      }
      if (memEventsEl) {
        memEventsEl.replaceChildren();
        if (!recentEvs.length) {
          const empty = document.createElement("div");
          empty.className = "mcp-study-log-empty meta";
          empty.textContent = "No persisted learner interaction events yet.";
          memEventsEl.appendChild(empty);
        } else {
          for (const ev of recentEvs.slice(0, 5)) {
            const row = document.createElement("div");
            row.className = "mcp-study-log-row";
            const top = document.createElement("div");
            top.className = "mcp-study-log-top";
            const strong = document.createElement("strong");
            strong.textContent = `${ev.correct ? "Recalled" : "Missed"} · ${String(ev.conceptLabel || ev.conceptId || "concept")}`;
            const m = document.createElement("span");
            m.className = "meta tabular";
            m.textContent = `tier ${Number(ev.hintTier || 0)} · ${Number(ev.responseTimeMs || 0)}ms${ev.confusedWith ? ` · vs ${ev.confusedWith}` : ""}`;
            top.appendChild(strong);
            top.appendChild(m);
            row.appendChild(top);
            memEventsEl.appendChild(row);
          }
        }
      }
      if (memStatusEl) {
        memStatusEl.textContent = wb.mcpStudyMemoryStatusMsg;
      }
    }

    const secPanelEl = domEl("mcpStudySecurityPanel");
    if (secPanelEl) {
      secPanelEl.classList.remove("hidden");
      const secSummaryEl = domEl("mcpStudySecuritySummary");
      const secMetricsEl = domEl("mcpStudySecurityMetrics");
      const secConfirmEl = domEl("mcpStudyConfirmBanner");
      const secCspEl = domEl("mcpStudySecurityCsp");
      const secFindingsEl = domEl("mcpStudySecurityFindings");
      const secStatusEl = domEl("mcpStudySecurityStatus");
      const scanSecBtn = domEl("mcpStudyScanSecBtn") as HTMLButtonElement | null;
      const poisonSecBtn = domEl("mcpStudyTestPoisonBtn") as HTMLButtonElement | null;
      const toggleGateBtn = domEl("mcpStudyToggleConfirmBtn") as HTMLButtonElement | null;

      const report = wb.mcpStudySecurityReport || ((rendered as Record<string, unknown> | null)?.securityReport as WorkbenchSecurityReport | undefined) || null;
      const blocked = Boolean(report?.blocked);
      const isoMode = String((rendered as Record<string, unknown> | null)?.isolationMode || report?.isolationMode || "double_sandbox_srcdoc");
      const isoLabel = isoMode === "double_sandbox_srcdoc" ? "Double srcdoc" : "Single srcdoc";
      const connectSrcLabel = String(report?.csp?.connectSrc || "'none'");
      const sanitizedCount = Number(report?.sanitizedFieldsCount || 0);
      secPanelEl.classList.toggle("blocked", blocked);
      if (secSummaryEl) {
        const risk = String(report?.riskLevel || "safe").toUpperCase();
        const score = Number(report?.score ?? 100);
        secSummaryEl.textContent = blocked
          ? `BLOCKED (${score}/100 · ${risk}) · ${Number(report?.blockingCount || 0)} critical/high finding(s)`
          : `VERIFIED (${score}/100 · ${risk}) · ${isoLabel} · connect-src ${connectSrcLabel}${sanitizedCount > 0 ? ` · ${sanitizedCount} sanitized` : ""}`;
      }
      if (scanSecBtn) {
        scanSecBtn.disabled = wb.mcpStudySecurityLoading;
        scanSecBtn.textContent = wb.mcpStudySecurityLoading ? "Scanning..." : "Run Security Scan";
      }
      if (poisonSecBtn) {
        poisonSecBtn.disabled = wb.mcpStudySecurityLoading;
      }
      if (toggleGateBtn) {
        toggleGateBtn.setAttribute("aria-pressed", wb.mcpStudyRequireConfirm ? "true" : "false");
        toggleGateBtn.textContent = `Mutating Gate: ${wb.mcpStudyRequireConfirm ? "ON" : "OFF"}`;
      }
      if (secMetricsEl) {
        secMetricsEl.replaceChildren();
        const secKpis: Array<{ label: string; value: string }> = [
          { label: "Verdict", value: blocked ? "BLOCKED" : "PASS" },
          { label: "Score", value: `${Number(report?.score ?? 100)} / 100` },
          { label: "Isolation", value: isoLabel },
          { label: "Findings", value: String((report?.findings || []).length) },
          { label: "Sanitized", value: String(sanitizedCount) },
          { label: "Blocked Calls", value: String(wb.mcpStudyBlockedCallsCount) },
        ];
        for (const k of secKpis) {
          const cell = document.createElement("div");
          cell.className = "mcp-study-prov-cell";
          const lbl = document.createElement("div");
          lbl.className = "mcp-study-prov-label";
          lbl.textContent = k.label;
          const val = document.createElement("div");
          val.className = "mcp-study-prov-value mcp-study-prov-mono";
          val.textContent = k.value;
          cell.appendChild(lbl);
          cell.appendChild(val);
          secMetricsEl.appendChild(cell);
        }
      }
      if (secConfirmEl) {
        secConfirmEl.replaceChildren();
        if (wb.mcpStudyPendingConfirm) {
          const pending = wb.mcpStudyPendingConfirm;
          secConfirmEl.classList.remove("hidden");
          const hd = document.createElement("strong");
          hd.textContent = `Host Confirmation Required: ${pending.req.method} -> ${pending.req.eventType} (${pending.req.actionTier})`;
          const msg = document.createElement("div");
          msg.className = "meta";
          msg.textContent = pending.req.reason;
          const payloadLine = document.createElement("div");
          payloadLine.className = "meta tabular";
          payloadLine.textContent = `Target: ${pending.req.resourceUri} · Payload: ${JSON.stringify(pending.req.payload).slice(0, 140)}`;
          const actions = document.createElement("div");
          actions.className = "mcp-study-sec-confirm-actions";
          const approveBtn = document.createElement("button");
          approveBtn.type = "button";
          approveBtn.className = "primary-btn";
          approveBtn.id = "mcpStudyConfirmApproveBtn";
          approveBtn.textContent = "Approve Action";
          approveBtn.addEventListener("click", () => {
            const cur = wb.mcpStudyPendingConfirm;
            wb.mcpStudyPendingConfirm = null;
            cur?.resolve(true);
            renderMcpAppsPane();
          });
          const denyBtn = document.createElement("button");
          denyBtn.type = "button";
          denyBtn.className = "batch-btn";
          denyBtn.id = "mcpStudyConfirmDenyBtn";
          denyBtn.textContent = "Deny Action";
          denyBtn.addEventListener("click", () => {
            const cur = wb.mcpStudyPendingConfirm;
            wb.mcpStudyPendingConfirm = null;
            cur?.resolve(false);
            renderMcpAppsPane();
          });
          actions.appendChild(approveBtn);
          actions.appendChild(denyBtn);
          secConfirmEl.appendChild(hd);
          secConfirmEl.appendChild(msg);
          secConfirmEl.appendChild(payloadLine);
          secConfirmEl.appendChild(actions);
        } else {
          secConfirmEl.classList.add("hidden");
        }
      }
      if (secCspEl) {
        const metaCsp = String(report?.csp?.metaCsp || "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; worker-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';");
        const allowedList = Array.isArray(report?.allowedMethods) && report.allowedMethods.length > 0
          ? report.allowedMethods.join(", ")
          : "ui/event, ui/resize, tools/call, resources/read";
        secCspEl.textContent = `Active Dynamic CSP: ${metaCsp} · RPC Allowlist: ${allowedList}`;
      }
      if (secFindingsEl) {
        secFindingsEl.replaceChildren();
        const findings = Array.isArray(report?.findings) ? report.findings : [];
        if (findings.length === 0) {
          const clean = document.createElement("div");
          clean.className = "mcp-study-log-empty meta";
          clean.textContent = "0 poisoning, prompt-injection, exfiltration, or deceptive overlay findings across tool metadata and rendered HTML.";
          secFindingsEl.appendChild(clean);
        } else {
          for (const f of findings.slice(0, 6)) {
            const card = document.createElement("div");
            const sev = String(f.severity || "low").toLowerCase();
            card.className = `mcp-study-sec-finding ${sev}`;
            const top = document.createElement("div");
            top.className = "mcp-study-log-head";
            const t = document.createElement("strong");
            t.textContent = `${f.blocking ? "BLOCKED" : "NOTE"} · ${String(f.category || "security")} (${String(f.target || "artifact")})`;
            const badge = document.createElement("span");
            badge.className = "meta tabular";
            badge.textContent = sev.toUpperCase();
            top.appendChild(t);
            top.appendChild(badge);
            const body = document.createElement("div");
            body.className = "meta";
            body.textContent = String(f.message || "");
            card.appendChild(top);
            card.appendChild(body);
            if (f.snippet) {
              const sn = document.createElement("div");
              sn.className = "meta tabular";
              sn.textContent = `Matched: ${String(f.snippet).slice(0, 96)}`;
              card.appendChild(sn);
            }
            secFindingsEl.appendChild(card);
          }
        }
      }
      if (secStatusEl) {
        secStatusEl.textContent = wb.mcpStudySecurityStatusMsg;
      }
    }

    const provPanelEl = domEl("mcpStudyProvenancePanel");
    const provSummaryEl = domEl("mcpStudyProvenanceSummary");
    const provBodyEl = domEl("mcpStudyProvenanceBody");
    const provPreEl = domEl("mcpStudyProvenancePre");
    const matchesActiveUri = (ctx: Record<string, unknown> | null | undefined) => {
      if (!ctx) return false;
      const uri = typeof ctx.resourceUri === "string" ? ctx.resourceUri : "";
      return !uri || uri === activeStudyArtifact.uri;
    };
    const renderedMatchesActive = rendered?.kind === "study_artifact" && rendered.uri === activeStudyArtifact.uri;
    const mcpCtx =
      (matchesActiveUri(wb.mcpStudyActiveMcpContext) ? wb.mcpStudyActiveMcpContext : null) ||
      (renderedMatchesActive ? (rendered.mcpContext as Record<string, unknown> | null) : null) ||
      null;
    const prov =
      (wb.mcpStudyActiveProvenance && (!wb.mcpStudyActiveMcpContext || matchesActiveUri(wb.mcpStudyActiveMcpContext))
        ? wb.mcpStudyActiveProvenance
        : null) ||
      (renderedMatchesActive ? (rendered.provenance as Record<string, unknown> | null) : null) ||
      activeStudyArtifact?.state?.activeProvenance ||
      activeStudyArtifact?.concepts?.[0]?.provenance ||
      null;
    if (provPanelEl) {
      provPanelEl.classList.toggle("hidden", !prov);
    }
    if (prov && provBodyEl && provSummaryEl) {
      const entityLabel = `${String(prov.entityType || "concept")}:${String(prov.entityId || "item")}`;
      const chunkId = String(prov.sourceChunkId || "unanchored");
      provSummaryEl.textContent = `Anchored to ${entityLabel} · chunk:${chunkId}`;
      provBodyEl.replaceChildren();
      const cells: Array<{ label: string; value: string; mono?: boolean }> = [
        { label: "Source Chunk & Location", value: `${chunkId}${prov.sourceLocation ? ` · ${String(prov.sourceLocation)}` : ""}${prov.sourceTitle ? ` (${String(prov.sourceTitle)})` : ""}`, mono: true },
        { label: "Formula", value: String(prov.formula || "—"), mono: true },
        { label: "Live Data Slice", value: JSON.stringify(prov.dataSlice || {}), mono: true },
        {
          label: "Assumptions",
          value: Array.isArray(prov.assumptions) && prov.assumptions.length
            ? prov.assumptions.map((a: unknown) => String(a)).join(" · ")
            : "Standard model assumptions apply",
        },
      ];
      for (const c of cells) {
        const cell = document.createElement("div");
        cell.className = "mcp-study-prov-cell";
        const lbl = document.createElement("div");
        lbl.className = "mcp-study-prov-label";
        lbl.textContent = c.label;
        const val = document.createElement("div");
        val.className = `mcp-study-prov-value${c.mono ? " mcp-study-prov-mono" : ""}`;
        val.textContent = c.value;
        cell.appendChild(lbl);
        cell.appendChild(val);
        provBodyEl.appendChild(cell);
      }
      if (provPreEl) {
        const ctxPayload = mcpCtx || {
          resourceUri: activeStudyArtifact.uri,
          specVersion: activeStudyArtifact.version,
          anchored: true,
          ...prov,
        };
        provPreEl.textContent = formatJsonPreview(ctxPayload);
      }
    }
  } else {
    domEl("mcpStudyPedagogyPanel")?.classList.add("hidden");
    domEl("mcpStudyRavPanel")?.classList.add("hidden");
    domEl("mcpStudyMemoryPanel")?.classList.add("hidden");
    domEl("mcpStudySecurityPanel")?.classList.add("hidden");
    domEl("mcpStudyProvenancePanel")?.classList.add("hidden");
  }

  if (hostEl) {
    if (rendered?.srcdoc) {
      hostEl.classList.remove("hidden");
      const sig = `${rendered.bridgeNonce || ""}:${rendered.uri || rendered.surfaceId || ""}`;
      if (hostEl.dataset.renderedSig !== sig) {
        hostEl.dataset.renderedSig = sig;
        if (rendered.kind === "study_artifact") {
          wb.mcpStudyActiveProvenance = (rendered.provenance as Record<string, unknown> | null) || (rendered.state?.activeProvenance as Record<string, unknown> | null) || null;
          wb.mcpStudyActiveMcpContext = (rendered.mcpContext as Record<string, unknown> | null) || null;
          unmountSandboxedSrcdocIframe(hostEl);
          studyBridgeHost.mount(hostEl, {
            title: String(rendered.title || rendered.uri || "Study Artifact"),
            resourceUri: String(rendered.uri || "ui://study/artifact"),
            bridgeNonce: String(rendered.bridgeNonce || ""),
            srcdoc: String(rendered.srcdoc),
            mcpBaseUrl: getMcpBaseUrl(),
            getHeaders: (extra = {}) => edgeAuthHeaders(extra),
            fetchFn: (url, init) => edgeRelayAwareFetch(url, init),
            onStatus: msg => {
              wb.mcpAppsStatusMsg = msg;
              const liveStatus = domEl("mcpAppsStatusMeta");
              if (liveStatus) liveStatus.textContent = msg;
            },
            onEventsUpdated: events => {
              wb.mcpStudyBridgeEvents = events;
              studyBridgeHost.renderEventLog(domEl("mcpAppsBridgeLog"), wb.mcpStudyBridgeEvents);
            },
            onStateUpdated: (nextState) => {
              if (appState.mcpAppsRendered) {
                appState.mcpAppsRendered = { ...appState.mcpAppsRendered, state: nextState };
              }
            },
            onArtifactUpdated: (nextArtifact, eventType) => {
              const nextUri = String(nextArtifact.uri || "");
              const prevData = appState.mcpAppsSurfacesData || {};
              const prevList = Array.isArray(prevData.studyArtifacts) ? prevData.studyArtifacts : [];
              const nextList = prevList.some((a: Record<string, unknown>) => a?.uri === nextUri)
                ? prevList.map((a: Record<string, unknown>) => (a?.uri === nextUri ? nextArtifact : a))
                : [nextArtifact, ...prevList];
              appState.mcpAppsSurfacesData = { ...prevData, studyArtifacts: nextList };
              if (appState.mcpAppsRendered) {
                appState.mcpAppsRendered = {
                  ...appState.mcpAppsRendered,
                  artifact: nextArtifact,
                  state: (nextArtifact.state as Record<string, unknown>) || appState.mcpAppsRendered.state,
                };
              }
              if (eventType === "malleable_controls_changed") {
                wb.mcpStudyPatchStatusMsg = `Malleable controls updated ${nextUri} in place -> v${Number(nextArtifact.version || 1)}`;
              }
              if (
                eventType === "malleable_controls_changed" ||
                eventType === "symbol_selected" ||
                eventType === "scaffold_escalated" ||
                eventType === "request_hint" ||
                eventType === "answer_submitted"
              ) {
                renderMcpAppsPane();
              }
            },
            onProvenanceUpdated: (nextProv, nextCtx) => {
              wb.mcpStudyActiveProvenance = nextProv;
              wb.mcpStudyActiveMcpContext = nextCtx;
              if (appState.mcpAppsRendered) {
                appState.mcpAppsRendered = {
                  ...appState.mcpAppsRendered,
                  provenance: nextProv,
                  mcpContext: nextCtx,
                };
              }
              renderMcpAppsPane();
            },
            onMemoryUpdated: (nextMem, nextArtifacts, contrastInfo) => {
              wb.mcpStudyMemorySnapshot = nextMem as WorkbenchMemorySnapshot;
              if (Array.isArray(nextArtifacts) && nextArtifacts.length > 0) {
                const prevData = appState.mcpAppsSurfacesData || {};
                appState.mcpAppsSurfacesData = { ...prevData, studyArtifacts: nextArtifacts };
              }
              if (contrastInfo?.contrastResourceUri) {
                const latency =
                  typeof contrastInfo.memoryEvent?.responseTimeMs === "number"
                    ? ` (${Number(contrastInfo.memoryEvent.responseTimeMs)}ms)`
                    : "";
                wb.mcpStudyMemoryStatusMsg = `Recorded quiz miss${latency} & auto-generated contrast artifact ${contrastInfo.contrastResourceUri}.`;
              } else if (contrastInfo?.memoryEvent) {
                const outcome = contrastInfo.memoryEvent.correct ? "recall" : "miss";
                const latency =
                  typeof contrastInfo.memoryEvent.responseTimeMs === "number"
                    ? ` (${Number(contrastInfo.memoryEvent.responseTimeMs)}ms)`
                    : "";
                wb.mcpStudyMemoryStatusMsg = `Recorded quiz ${outcome}${latency} into adaptive memory.`;
              }
              renderMcpAppsPane();
            },
            requireMutatingConfirmation: wb.mcpStudyRequireConfirm,
            onConfirmRequired: (req) =>
              new Promise<boolean>((resolve) => {
                if (wb.mcpStudyPendingConfirm) {
                  wb.mcpStudyPendingConfirm.resolve(false);
                }
                wb.mcpStudyPendingConfirm = { req, resolve };
                renderMcpAppsPane();
                domEl("mcpStudySecurityPanel")?.scrollIntoView({ behavior: "smooth", block: "center" });
              }),
            onSecurityBlocked: (reason) => {
              wb.mcpStudyBlockedCallsCount += 1;
              wb.mcpStudySecurityStatusMsg = reason;
              renderMcpAppsPane();
            },
          });
        } else {
          studyBridgeHost.unmount(hostEl);
          mountSandboxedSrcdocIframe(hostEl, String(rendered.srcdoc), {
            isPrebuiltSrcdoc: true,
            bridgeNonce: String(rendered.bridgeNonce || ""),
            title: String(rendered.title || rendered.uri || "MCP App UI"),
            onBridgeAction: (action, payload) => {
              if (action === "mcp_ui_action" && payload?.surfaceId && payload?.actionName) {
                void dispatchMcpAppsAction(
                  String(payload.surfaceId),
                  String(payload.actionName),
                  payload.args || {},
                  "pool"
                );
              }
            },
          });
        }
      }
    } else {
      hostEl.classList.add("hidden");
      delete hostEl.dataset.renderedSig;
      studyBridgeHost.unmount(hostEl);
      unmountSandboxedSrcdocIframe(hostEl);
    }
  }

  if (rawEl) {
    const showRaw = Boolean(appState.mcpAppsShowRaw);
    rawEl.classList.toggle("hidden", !showRaw);
    if (showRaw) {
      rawEl.textContent = formatJsonPreview(
        rendered
          ? {
              uri: rendered.uri,
              surfaceId: rendered.surfaceId,
              kind: rendered.kind,
              csp: rendered.csp,
              mcpApp: rendered.mcpApp,
              state: rendered.state,
              compiled,
            }
          : compiled
      );
    }
  }
}

