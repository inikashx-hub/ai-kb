import {
  sanitizeMcpId,
  validateWorkerMcpUrl,
} from "./mcp-helpers.mjs";
import {
  ROUTINE_TEMPLATES,
  validateEditedToolArgs,
} from "../../../web/lib/duet-core.mjs";
import {
  computeQuotaPressureSnapshot,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  inspectOutboundPayloadDlp,
} from "../../../web/lib/security-core.mjs";
import {
  commitRacStepOutcome,
  createInitialRacState,
  evaluateRacStepAuthorization,
  normalizeRacState,
  reanchorRacLineage,
} from "../../../web/lib/rac-lineage-core.mjs";
import {
  auditMcpConnectorSecurity,
  classifyMcpToolAccess,
  computeMcpManifestDigest,
} from "../../../web/lib/mcp-core.mjs";
import {
  analyzeMcpEcosystem,
  retrieveMcpToolsForIntent,
} from "../../../web/lib/mcp-routing-core.mjs";
import {
  enforceAttestedExtensionPolicy,
  isValidMcpTaskId,
  MCP_PROTOCOL_LATEST,
  normalizeMcpProtocolProfile,
  normalizeMcpTaskRecord,
} from "../../../web/lib/mcp-protocol-core.mjs";

export function createMcpAndRoutineRouteHandler({
  EDGE_BUILTIN_MCP_ID,
  collectGeminiKeys,
  jsonRes,
}) {
  return async function handleMcpAndRoutineRoutes(request, url, pathname) {
    // Worker 1 MCP Connector Management Routes
    if (pathname === "/api/edge/mcp/connectors" && request.method === "GET") {
      return jsonRes({
        ok: true,
        runtime: "worker",
        connectors: this.listMcpConnectorsPublic(),
        routingConfig: this.getWorkerMcpRoutingConfig(),
        pool: this.getWorkerMcpPoolStatus(),
        asyncTasks: Array.from(this.activeMcpTasks.values()).reverse(),
      });
    }

    if (pathname === "/api/edge/mcp/connectors" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return jsonRes({ error: "Invalid JSON payload" }, 400);
      if (body.transport === "stdio") {
        return jsonRes({ error: "Local stdio connectors require the local Express server; Cloudflare Worker supports Streamable HTTP (HTTPS) and built-in Edge Vault connectors." }, 400);
      }
      const name = String(body.name || "").trim().slice(0, 80);
      if (!name) return jsonRes({ error: "Connector name is required." }, 400);
      const id = sanitizeMcpId(body.id, name);
      if (id === EDGE_BUILTIN_MCP_ID) return jsonRes({ error: "Reserved built-in connector ID." }, 400);

      const urlCheck = validateWorkerMcpUrl(body.endpoint || "", { allowLocalhost: this.env.ALLOW_LOCAL_MCP_TEST === "1" });
      if (!urlCheck.ok) return jsonRes({ error: urlCheck.error }, 400);

      const storedHeaders = body.headers && typeof body.headers === "object" ? { ...body.headers } : {};
      if (body.authToken && !storedHeaders.Authorization) {
        storedHeaders.Authorization = String(body.authToken).startsWith("Bearer ") ? String(body.authToken) : `Bearer ${body.authToken}`;
      }
      const roles = Array.isArray(body.enabledRoles) ? body.enabledRoles.filter((r) => r === "coordinator" || r === "worker") : ["coordinator", "worker"];
      const writePolicy = body.writePolicy === "deny" ? "deny" : "ask";
      const nowIso = new Date().toISOString();

      let tools = [];
      let resources = [];
      let protocolProfile = normalizeMcpProtocolProfile({}, { transport: "streamable_http" });
      let attestedDigest = "";
      let status = "connected";
      let lastError = "";
      try {
        const disc = await this.discoverWorkerMcpConnector({ id, transport: "streamable_http", endpoint: urlCheck.url, headers_json: JSON.stringify(storedHeaders) });
        tools = disc.tools;
        resources = disc.resources;
        protocolProfile = disc.protocolProfile || protocolProfile;
        attestedDigest = computeMcpManifestDigest(tools, resources, { extensions: protocolProfile.extensions });
      } catch (err) {
        status = "error";
        lastError = String(err?.message || "MCP discovery failed").slice(0, 240);
      }

      const sealedHeadersJson = await this.sealMcpHeadersRecord(storedHeaders);
      this.sql.exec(
        `INSERT INTO mcp_connectors (id, name, transport, endpoint, headers_json, enabled, enabled_roles_json, write_policy, status, last_error, last_synced_at, tools_json, resources_json, protocol_profile_json, attested_digest, drift_detected, updated_at)
         VALUES (?, ?, 'streamable_http', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, endpoint=excluded.endpoint, headers_json=excluded.headers_json, enabled=excluded.enabled, enabled_roles_json=excluded.enabled_roles_json, write_policy=excluded.write_policy, status=excluded.status, last_error=excluded.last_error, last_synced_at=excluded.last_synced_at, tools_json=excluded.tools_json, resources_json=excluded.resources_json, protocol_profile_json=excluded.protocol_profile_json, attested_digest=excluded.attested_digest, drift_detected=0, updated_at=excluded.updated_at`,
        id,
        name,
        urlCheck.url,
        sealedHeadersJson,
        body.enabled === false ? 0 : 1,
        JSON.stringify(roles.length ? roles : ["coordinator", "worker"]),
        writePolicy,
        status,
        lastError,
        nowIso,
        JSON.stringify(tools),
        JSON.stringify(resources),
        JSON.stringify(protocolProfile),
        attestedDigest,
        nowIso
      );
      const connector = this.listMcpConnectorsPublic().find((c) => c.id === id);
      return jsonRes({ ok: true, runtime: "worker", connector, discoveryError: lastError }, 201);
    }

    const mcpRefreshMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/refresh$/);
    if (mcpRefreshMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpRefreshMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const nowIso = new Date().toISOString();
      try {
        const disc = await this.discoverWorkerMcpConnector(row);
        const nextDigest = computeMcpManifestDigest(disc.tools, disc.resources, { extensions: disc.protocolProfile?.extensions });
        const prevDigest = String(row.attested_digest || "");
        const driftDetected = row.transport !== "builtin" && Boolean(prevDigest && prevDigest !== nextDigest);
        const nextProfile = enforceAttestedExtensionPolicy(disc.protocolProfile, {
          attested: Boolean(!driftDetected && (prevDigest || row.transport === "builtin")),
          driftDetected,
        });
        const nextErr = driftDetected
          ? "AttestMCP: manifest changed since prior attestation. Review and Trust Manifest before running tools."
          : "";
        this.sql.exec(
          "UPDATE mcp_connectors SET status = 'connected', last_error = ?, last_synced_at = ?, tools_json = ?, resources_json = ?, protocol_profile_json = ?, attested_digest = ?, drift_detected = ?, updated_at = ? WHERE id = ?",
          nextErr,
          nowIso,
          JSON.stringify(disc.tools),
          JSON.stringify(disc.resources),
          JSON.stringify(nextProfile),
          prevDigest || nextDigest,
          driftDetected ? 1 : 0,
          nowIso,
          row.id
        );
        return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
      } catch (err) {
        const msg = String(err?.message || "Refresh failed").slice(0, 240);
        this.sql.exec("UPDATE mcp_connectors SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?", msg, nowIso, row.id);
        return jsonRes({ error: msg }, 400);
      }
    }

    const mcpAttestMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/attest$/);
    if (mcpAttestMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpAttestMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      let tools = [];
      let resources = [];
      try { tools = JSON.parse(row.tools_json || "[]"); } catch {}
      try { resources = JSON.parse(row.resources_json || "[]"); } catch {}
      const prof = this.parseWorkerRowProtocolProfile(row);
      const digest = computeMcpManifestDigest(tools, resources, { extensions: prof.extensions });
      const cleanProf = enforceAttestedExtensionPolicy(prof, { attested: true, driftDetected: false });
      this.sql.exec(
        "UPDATE mcp_connectors SET attested_digest = ?, drift_detected = 0, last_error = '', protocol_profile_json = ?, updated_at = ? WHERE id = ?",
        digest,
        JSON.stringify(cleanProf),
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    const mcpExtPolicyMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/extension-policy$/);
    if (mcpExtPolicyMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpExtPolicyMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const body = await request.json().catch(() => ({}));
      const optIn = Boolean(body?.mcpAppsOptIn);
      const prof = this.parseWorkerRowProtocolProfile(row);
      if (optIn) {
        if (row.transport === "builtin") {
          return jsonRes({ error: "Built-in Edge connectors do not advertise external MCP Apps." }, 400);
        }
        if (!row.attested_digest || row.drift_detected) {
          return jsonRes({ error: "AttestMCP policy: trust manifest without drift before opting into MCP Apps." }, 400);
        }
        if (!prof.extensions.mcpAppsAdvertised) {
          return jsonRes({ error: "Connector did not advertise MCP Apps UI capability." }, 400);
        }
      }
      prof.extensions.mcpAppsOptIn = optIn;
      this.sql.exec(
        "UPDATE mcp_connectors SET protocol_profile_json = ?, updated_at = ? WHERE id = ?",
        JSON.stringify(prof),
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    if (pathname === "/api/edge/mcp/tasks" && request.method === "GET") {
      const srvFilter = String(url.searchParams.get("serverId") || "").trim();
      let list = Array.from(this.activeMcpTasks.values()).reverse();
      if (srvFilter) list = list.filter((t) => t.connectorId === sanitizeMcpId(srvFilter));
      return jsonRes({ ok: true, runtime: "worker", tasks: list });
    }

    const mcpTaskCancelMatch = pathname.match(/^\/api\/edge\/mcp\/tasks\/([a-zA-Z0-9._:-]{3,96})\/cancel$/);
    if (mcpTaskCancelMatch && request.method === "POST") {
      const taskId = mcpTaskCancelMatch[1];
      if (!isValidMcpTaskId(taskId)) return jsonRes({ error: "Invalid MCP task ID" }, 400);
      const holder = this.mcpTaskControllers.get(taskId);
      if (holder?.controller) {
        holder.controller.abort();
        this.mcpTaskControllers.delete(taskId);
      }
      const existing = this.activeMcpTasks.get(taskId);
      if (!existing) return jsonRes({ error: "Async MCP task not found" }, 404);
      const updated = normalizeMcpTaskRecord({
        ...existing,
        status: "cancelled",
        statusMessage: "Cancelled by user",
        updatedAt: new Date().toISOString(),
      });
      this.activeMcpTasks.set(taskId, updated);
      const row = this.getMcpConnectorRow(existing.connectorId);
      if (row && row.transport === "streamable_http") {
        await this.callWorkerMcpHttp(
          row,
          { jsonrpc: "2.0", id: 5, method: "tasks/cancel", params: { taskId } },
          { protocolVersion: MCP_PROTOCOL_LATEST }
        ).catch(() => {});
      }
      return jsonRes({ ok: true, runtime: "worker", task: updated });
    }

    const mcpToggleMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/toggle$/);
    if (mcpToggleMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpToggleMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const body = await request.json().catch(() => ({}));
      const enabled = typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : row.enabled;
      const roles = Array.isArray(body.enabledRoles) ? JSON.stringify(body.enabledRoles.filter((r) => r === "coordinator" || r === "worker")) : row.enabled_roles_json;
      const writePolicy = body.writePolicy === "deny" || body.writePolicy === "ask" ? body.writePolicy : row.write_policy;
      this.sql.exec(
        "UPDATE mcp_connectors SET enabled = ?, enabled_roles_json = ?, write_policy = ?, updated_at = ? WHERE id = ?",
        enabled,
        roles,
        writePolicy,
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    const mcpDelMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})$/);
    if (mcpDelMatch && request.method === "DELETE") {
      const cleanId = sanitizeMcpId(mcpDelMatch[1]);
      if (cleanId === EDGE_BUILTIN_MCP_ID) return jsonRes({ error: "Built-in Edge connector cannot be deleted." }, 400);
      this.mcpHttpSessions.delete(cleanId);
      try { this.sql.exec("DELETE FROM mcp_tool_vectors WHERE server_id = ?", cleanId); } catch {}
      this.sql.exec("DELETE FROM mcp_connectors WHERE id = ?", cleanId);
      return jsonRes({ ok: true, deleted: true });
    }

    if (pathname === "/api/edge/mcp/resources/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const resData = await this.readWorkerMcpResource(body.serverId, body.uri);
        return jsonRes({ ok: true, runtime: "worker", ...resData });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Failed to read MCP resource") }, 400);
      }
    }

    if (pathname === "/api/edge/mcp/tools/execute" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const serverId = String(body?.serverId || "").trim();
      const toolName = String(body?.toolName || "").trim();
      const rawArgs = body?.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
      if (!serverId || !toolName) {
        return jsonRes({ error: "serverId and toolName are required." }, 400);
      }
      const row = this.getMcpConnectorRow(serverId);
      if (!row) return jsonRes({ error: `Connector "${serverId}" not found.` }, 404);
      if (!row.enabled) return jsonRes({ error: `Connector "${row.name}" is disabled.` }, 403);

      const pub = this.listMcpConnectorsPublic().find((c) => c.id === row.id);
      const audit = pub?.securityAudit || (pub ? auditMcpConnectorSecurity(pub, [pub]) : null);
      if (row.drift_detected || audit?.driftDetected) {
        return jsonRes({ error: `AttestMCP manifest drift detected on "${row.name}". Re-attest before running tools.` }, 403);
      }
      if (audit?.quarantinedTools?.includes(toolName)) {
        return jsonRes({ error: `MCPInspect quarantined tool "${toolName}" due to security findings.` }, 403);
      }
      const toolMeta = (pub?.tools || []).find((t) => t.name === toolName) || { name: toolName };
      if (classifyMcpToolAccess(toolMeta) === "write" && row.write_policy === "deny") {
        return jsonRes({ error: `Tool "${toolName}" is blocked by connector read-only policy.` }, 403);
      }

      let cleanArgs = rawArgs;
      if (toolMeta?.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return jsonRes({ error: checked.error || "Invalid tool arguments." }, 400);
        }
        cleanArgs = checked.args;
      }
      const dlp = inspectOutboundPayloadDlp(`mcp__${row.id}__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return jsonRes({ error: dlp.blockReason, dlpBlocked: true }, 403);
      }
      const racSessionId = String(body?.sessionId || "").trim().slice(0, 80);
      const racRunId = String(body?.runId || "").trim().slice(0, 80);
      const racReanchor = Boolean(body?.racReanchor === true);
      const racKey = racSessionId || (racRunId ? `run:${racRunId}` : "");
      let activeRacState = null;
      if (racKey) {
        if (!this.mcpRacSessionStates.has(racKey) && racRunId) {
          const existingRun = this.getDurableRun(racRunId, { includeSteps: false });
          if (existingRun?.racState) {
            this.mcpRacSessionStates.set(racKey, normalizeRacState(existingRun.racState, { runId: racRunId, sessionId: racSessionId }));
          }
        }
        activeRacState = this.mcpRacSessionStates.get(racKey) || createInitialRacState({
          sessionId: racSessionId,
          runId: racRunId,
          workspaceId: "default",
        });
        if (racReanchor) {
          activeRacState = reanchorRacLineage(activeRacState, {
            approvalId: `edge_mcp_reanchor_${Date.now()}`,
            authorizedBy: "edge_api_reanchor",
          });
        }
        const qualified = `mcp__${row.id}__${toolName}`;
        const racAccess = classifyMcpToolAccess(toolMeta);
        const racVerdict = evaluateRacStepAuthorization(activeRacState, {
          toolName: qualified,
          rawToolName: toolName,
          args: cleanArgs,
          connectorId: row.id,
          accessLevel: racAccess,
          builtIn: row.transport === "builtin",
          transport: row.transport || "",
          sessionId: racSessionId,
          runId: racRunId,
          workspaceId: "default",
          racReanchor,
        });
        if (!racVerdict.allowed) {
          const nextBlocked = commitRacStepOutcome(activeRacState, {
            toolName: qualified,
            rawToolName: toolName,
            args: cleanArgs,
            connectorId: row.id,
            accessLevel: racAccess,
            builtIn: row.transport === "builtin",
            transport: row.transport || "",
            ok: false,
            blocked: true,
            violationKind: racVerdict.violationKind,
            reason: racVerdict.reason,
          });
          this.mcpRacSessionStates.set(racKey, nextBlocked);
          return jsonRes({
            error: racVerdict.reason,
            racBlocked: true,
            racViolationKind: racVerdict.violationKind,
            racRuleId: racVerdict.ruleId,
          }, 403);
        }
      }
      try {
        const hdrTavily = String(request.headers.get("x-tavily-api-key") || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
        const hdrExa = String(request.headers.get("x-exa-api-key") || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
        const result = await this.executeWorkerMcpTool(row, toolName, cleanArgs, {
          ...(hdrTavily ? { tavilyApiKey: hdrTavily } : {}),
          ...(hdrExa ? { exaApiKey: hdrExa } : {}),
        });
        if (racKey && activeRacState) {
          const qualified = `mcp__${row.id}__${toolName}`;
          const racAccess = classifyMcpToolAccess(toolMeta);
          const committed = commitRacStepOutcome(activeRacState, {
            toolName: qualified,
            rawToolName: toolName,
            args: cleanArgs,
            connectorId: row.id,
            accessLevel: racAccess,
            builtIn: row.transport === "builtin",
            transport: row.transport || "",
            ok: !result?.isError,
          });
          this.mcpRacSessionStates.set(racKey, committed);
        }
        return jsonRes({ ok: true, runtime: "worker", result });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "MCP tool execution failed") }, 400);
      }
    }

    if (pathname === "/api/edge/mcp/ecosystem" && request.method === "GET") {
      const query = String(url.searchParams.get("query") || "").trim().slice(0, 400);
      const role = String(url.searchParams.get("role") || "worker").trim();
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query, role, forceSemantic: true });
      const report = analyzeMcpEcosystem({
        connectors: this.listMcpConnectorsPublic(),
        routingConfig: this.getWorkerMcpRoutingConfig(),
        query,
        role,
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: this.getWorkerMcpTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
        poolStatus: this.getWorkerMcpPoolStatus(),
      });
      return jsonRes({ ok: true, runtime: "worker", report });
    }

    if (pathname === "/api/edge/mcp/routing-config" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const routingConfig = this.setWorkerMcpRoutingConfig(body);
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query: "", role: "worker", forceSemantic: routingConfig.mode !== "static_all" });
      const report = analyzeMcpEcosystem({
        connectors: this.listMcpConnectorsPublic(),
        routingConfig,
        query: "",
        role: "worker",
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: this.getWorkerMcpTransitionEdges(),
        poolStatus: this.getWorkerMcpPoolStatus(),
      });
      return jsonRes({ ok: true, runtime: "worker", routingConfig, report });
    }

    if (pathname === "/api/edge/mcp/routing/simulate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const query = String(body?.query || "").trim().slice(0, 400);
      const role = String(body?.role || "worker").trim();
      const routingConfig = this.getWorkerMcpRoutingConfig();
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query, role, forceSemantic: true });
      const trace = retrieveMcpToolsForIntent({
        connectors: this.listMcpConnectorsPublic(),
        query,
        role,
        routingConfig,
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: ctx.transitionEdges,
        includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
      });
      return jsonRes({ ok: true, runtime: "worker", trace });
    }

    if (pathname === "/api/edge/mcp/pool" && request.method === "GET") {
      const serverId = String(url.searchParams.get("serverId") || "").trim();
      return jsonRes({ ok: true, runtime: "worker", pool: this.getWorkerMcpPoolStatus(serverId) });
    }

    const mcpReconnectMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/reconnect$/);
    if (mcpReconnectMatch && request.method === "POST") {
      try {
        const pool = await this.reconnectWorkerMcpPool(mcpReconnectMatch[1]);
        return jsonRes({ ok: true, runtime: "worker", pool });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Failed to reconnect MCP connector") }, 404);
      }
    }

    if (pathname === "/api/edge/mcp/pool/reset" && request.method === "POST") {
      const pool = await this.reconnectWorkerMcpPool("");
      return jsonRes({ ok: true, runtime: "worker", pool });
    }

    // Standing Rules & Hard-Block Routes
    if (pathname === "/api/edge/standing-rules" && request.method === "GET") {
      return jsonRes({ ok: true, runtime: "worker", ...this.getStandingRulesSnapshot() });
    }

    if (pathname === "/api/edge/standing-rules" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.upsertStandingRule(body, body?.meta || {});
      if (!out.ok) {
        return jsonRes(out, out.hardBlocked ? 403 : 400);
      }
      return jsonRes(out, 201);
    }

    const standingRuleIdMatch = pathname.match(/^\/api\/edge\/standing-rules\/([a-zA-Z0-9_-]{3,48})$/);
    if (standingRuleIdMatch && request.method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const out = this.toggleStandingRule(standingRuleIdMatch[1], body);
      if (!out.ok) {
        return jsonRes(out, out.status || 400);
      }
      return jsonRes(out);
    }
    if (standingRuleIdMatch && request.method === "DELETE") {
      const out = this.deleteStandingRule(standingRuleIdMatch[1]);
      if (!out.ok) {
        return jsonRes(out, out.status || 404);
      }
      return jsonRes(out);
    }

    if (pathname === "/api/edge/standing-rules/evaluate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const evaluation = this.evaluateStandingRuleForTool({
        toolName: String(body?.toolName || ""),
        args: body?.args && typeof body.args === "object" ? body.args : {},
        connectorId: String(body?.connectorId || ""),
        workspaceSlot: String(body?.workspaceSlot || ""),
        taintedReasons: Array.isArray(body?.taintedReasons) ? body.taintedReasons : [],
        meta: body?.meta && typeof body.meta === "object" ? body.meta : {},
      });
      return jsonRes({ ok: true, evaluation });
    }

    // Duet Unified Rolling Quota Summary
    if (pathname === "/api/edge/quota" && request.method === "GET") {
      const quota = this.getQuotaSummary();
      return jsonRes({
        ok: true,
        quota,
        quotaPressure: computeQuotaPressureSnapshot({ quotaSummary: quota }),
        pilotRouting: this.pilotRouter?.getTelemetry?.() || null,
        cscrRouting: this.cscrRouter?.getTelemetry?.() || null,
        planCache: this.planCache?.getTelemetry?.() || null,
        sleepCompute: this.sleepCompute?.getStats?.() || null,
      });
    }

    // Duet Autonomous Routines & Templates
    if (pathname === "/api/edge/routines" && request.method === "GET") {
      return jsonRes({ ok: true, routines: this.listRoutines(), templates: ROUTINE_TEMPLATES });
    }

    if (pathname === "/api/edge/routines" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object" || !String(body.goalPrompt || "").trim()) {
        return jsonRes({ error: "goalPrompt is required" }, 400);
      }
      const saved = this.upsertRoutineRecord(body);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, routine: saved }, 201);
    }

    const rtnIdMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})$/);
    if (rtnIdMatch && request.method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const existing = this.listRoutines().find((r) => r.id === rtnIdMatch[1]);
      if (!existing) {
        return jsonRes({ error: "Routine not found" }, 404);
      }
      const saved = this.upsertRoutineRecord({ ...existing, ...body, id: rtnIdMatch[1] });
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, routine: saved });
    }
    if (rtnIdMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM routines WHERE id = ?", rtnIdMatch[1]);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, deleted: true });
    }

    const rtnRunsMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/runs$/);
    if (rtnRunsMatch && request.method === "GET") {
      const id = rtnRunsMatch[1];
      const existing = this.listRoutines().find((r) => r.id === id);
      if (!existing) return jsonRes({ error: "Routine not found" }, 404);
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 40));
      return jsonRes({ ok: true, routineId: id, runs: this.listRoutineRuns(id, limit) });
    }

    const rtnSingleRunMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/runs\/([a-zA-Z0-9_-]{4,80})$/);
    if (rtnSingleRunMatch && request.method === "GET") {
      const [, id, runId] = rtnSingleRunMatch;
      const run = this.getRoutineRunEntry(id, runId);
      if (!run) return jsonRes({ error: "Routine run not found" }, 404);
      return jsonRes({ ok: true, run });
    }

    const rtnRunMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/run$/);
    if (rtnRunMatch && request.method === "POST") {
      if (!collectGeminiKeys(this.env).length) {
        return jsonRes({ error: "GEMINI_API_KEY is not configured on Worker 1", code: "MISSING_API_KEY" }, 503);
      }
      const body = await request.json().catch(() => ({}));
      const out = await this.triggerRoutineById(rtnRunMatch[1], "manual", {
        overrideQuota: Boolean(body.overrideQuota),
      });
      if (!out) return jsonRes({ error: "Routine not found" }, 404);
      await this.scheduleNextAlarm();
      if (out.quotaExceeded) {
        return jsonRes(
          { error: "Rolling 5h/24h quota limit reached; routine paused. Pass overrideQuota: true to force run.", ...out },
          429
        );
      }
      return jsonRes({ ok: true, ...out }, 202);
    }

    return null;
  };
}
