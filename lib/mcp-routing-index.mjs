import {
  auditMcpConnectorSecurity,
  buildMcpGeminiToolDeclarations,
  buildMcpToolCanonicalText,
  buildMcpToolQualifiedName,
  computeMcpManifestDigest,
  MCP_DISCOVER_TOOL_NAME,
  sanitizeMcpServerId,
  selectCoarseMcpConnectorsDetailed,
} from "../web/lib/mcp-core.mjs";
import {
  analyzeMcpEcosystem,
  buildScaleMcpSyncLedger,
  diffScaleMcpConnectorManifest,
  retrieveMcpToolsForIntent,
} from "../web/lib/mcp-routing-core.mjs";
import { synthesizeWebSiteConnectorSpec } from "../web/lib/mcp-bidirectional-bridge-core.mjs";
import {
  detectMidSessionToolInjection,
  resolveVerifiedConnectorOrigin,
} from "../web/lib/mcp-cross-site-trust-core.mjs";

export function createMcpRoutingIndexManager({
  cleanWs,
  connectors,
  allowLocalhost,
  toolVectorsCache,
  transitionGraphCache,
  queryVectorLru,
  scaleMcpSyncMeta,
  crossSiteTrustStats,
  getActiveEmbedTextsFn,
  getRoutingConfigRef,
  hasPg,
  enqueuePgWrite,
  pgExec,
  getApprovalDb,
  discoverConnector,
  persistToDisk,
  persistStateAsync,
  emitReverseStreamEvent,
  listPublic,
  listEnabledForRole,
  getPoolStatus,
}) {
  const getToolVectorsMap = () => {
    const out = new Map();
    for (const [k, rec] of toolVectorsCache.entries()) {
      if (Array.isArray(rec?.vector) && rec.vector.length > 0) {
        out.set(k, rec.vector);
      }
    }
    return out;
  };

  const recordToolTransition = ({ role = "worker", prevTool = "", nextTool = "", ok = true } = {}) => {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") return null;
    const prev = String(prevTool || "").trim().slice(0, 80);
    const next = String(nextTool || "").trim().slice(0, 80);
    if (!prev || !next || prev === next || next === MCP_DISCOVER_TOOL_NAME || prev === MCP_DISCOVER_TOOL_NAME) {
      return null;
    }
    const key = `${cleanRole}::${prev}::${next}`;
    const existing = transitionGraphCache.get(key) || {
      role: cleanRole,
      prevTool: prev,
      nextTool: next,
      transitionCount: 0,
      successCount: 0,
      lastUsedAtMs: 0,
    };
    const nextRec = {
      role: cleanRole,
      prevTool: prev,
      nextTool: next,
      transitionCount: existing.transitionCount + 1,
      successCount: existing.successCount + (ok ? 1 : 0),
      lastUsedAtMs: Date.now(),
    };
    transitionGraphCache.set(key, nextRec);
    const approvalDb = getApprovalDb();
    if (hasPg) {
      enqueuePgWrite(() =>
        pgExec(
          `INSERT INTO mcp_tool_transitions (workspace_id, role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, role, prev_tool, next_tool) DO UPDATE SET
             transition_count = excluded.transition_count,
             success_count = excluded.success_count,
             last_used_at_ms = excluded.last_used_at_ms`,
          [cleanWs, nextRec.role, nextRec.prevTool, nextRec.nextTool, nextRec.transitionCount, nextRec.successCount, nextRec.lastUsedAtMs]
        )
      );
    } else if (approvalDb) {
      try {
        approvalDb
          .prepare(
            `INSERT INTO mcp_tool_transitions (role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(role, prev_tool, next_tool) DO UPDATE SET
               transition_count = excluded.transition_count,
               success_count = excluded.success_count,
               last_used_at_ms = excluded.last_used_at_ms`
          )
          .run(nextRec.role, nextRec.prevTool, nextRec.nextTool, nextRec.transitionCount, nextRec.successCount, nextRec.lastUsedAtMs);
      } catch (err) {
        console.warn("[mcp-routing] failed to persist tool transition:", err?.message || String(err));
      }
    }
    return nextRec;
  };

  const getTransitionEdges = (role = "", limit = 24) => {
    const filterRole = role === "coordinator" || role === "worker" ? role : "";
    return Array.from(transitionGraphCache.values())
      .filter(e => !filterRole || e.role === filterRole)
      .sort((a, b) => b.transitionCount - a.transitionCount || b.successCount - a.successCount)
      .slice(0, Math.max(1, Number(limit) || 24));
  };

  const warmToolEmbeddings = async (serverId = "") => {
    const activeEmbedTextsFn = getActiveEmbedTextsFn();
    if (!activeEmbedTextsFn) {
      return { indexedCount: 0, totalVectors: toolVectorsCache.size, backend: "bm25_fallback" };
    }
    const cleanFilter = serverId ? sanitizeMcpServerId(serverId) : "";
    const pending = [];
    for (const conn of connectors.values()) {
      if (!conn || conn.enabled === false) continue;
      if (cleanFilter && conn.id !== cleanFilter) continue;
      const digest = String(conn.manifestDigest || conn.attestedDigest || computeMcpManifestDigest(conn.tools || [], conn.resources || []));
      for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
        if (!tool || !tool.name) continue;
        const toolKey = buildMcpToolQualifiedName(conn.id, tool.name);
        const cached = toolVectorsCache.get(toolKey);
        if (cached && cached.manifestDigest === digest && Array.isArray(cached.vector) && cached.vector.length > 0) {
          continue;
        }
        pending.push({
          toolKey,
          serverId: conn.id,
          manifestDigest: digest,
          text: buildMcpToolCanonicalText({ connector: conn, tool }),
        });
      }
    }
    const approvalDb = getApprovalDb();
    let indexedCount = 0;
    for (let i = 0; i < pending.length; i += 6) {
      const batch = pending.slice(i, i + 6);
      try {
        const vectors = await activeEmbedTextsFn(batch.map(b => b.text));
        if (!Array.isArray(vectors) || !vectors.length) continue;
        const now = Date.now();
        for (let j = 0; j < batch.length; j += 1) {
          const vec = vectors[j];
          if (!Array.isArray(vec) || !vec.length) continue;
          const rec = {
            toolKey: batch[j].toolKey,
            serverId: batch[j].serverId,
            manifestDigest: batch[j].manifestDigest,
            modelId: "gemini-embedding-2",
            vector: vec,
            updatedAtMs: now,
          };
          toolVectorsCache.set(rec.toolKey, rec);
          indexedCount += 1;
          if (hasPg) {
            await enqueuePgWrite(() =>
              pgExec(
                `INSERT INTO mcp_tool_vectors (workspace_id, tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(workspace_id, tool_key) DO UPDATE SET
                   manifest_digest = excluded.manifest_digest,
                   model_id = excluded.model_id,
                   dims = excluded.dims,
                   vector_json = excluded.vector_json,
                   updated_at_ms = excluded.updated_at_ms`,
                [cleanWs, rec.toolKey, rec.serverId, rec.manifestDigest, rec.modelId, vec.length, JSON.stringify(vec), now]
              )
            );
          } else if (approvalDb) {
            try {
              approvalDb
                .prepare(
                  `INSERT INTO mcp_tool_vectors (tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms)
                   VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(tool_key) DO UPDATE SET
                     manifest_digest = excluded.manifest_digest,
                     model_id = excluded.model_id,
                     dims = excluded.dims,
                     vector_json = excluded.vector_json,
                     updated_at_ms = excluded.updated_at_ms`
                )
                .run(rec.toolKey, rec.serverId, rec.manifestDigest, rec.modelId, vec.length, JSON.stringify(vec), now);
            } catch (err) {
              console.warn("[mcp-routing] failed to persist tool vector:", err?.message || String(err));
            }
          }
        }
      } catch (err) {
        console.warn("[mcp-routing] embedding batch failed:", err?.message || String(err));
        break;
      }
    }
    return {
      indexedCount,
      totalVectors: toolVectorsCache.size,
      backend: toolVectorsCache.size > 0 ? "hybrid_embeddings" : "bm25_fallback",
    };
  };

  const embedQueryWithCache = async (query = "") => {
    const activeEmbedTextsFn = getActiveEmbedTextsFn();
    const routingConfig = getRoutingConfigRef();
    const cleanQ = String(query || "").trim().slice(0, 600);
    if (!cleanQ || !activeEmbedTextsFn || routingConfig.semanticMode === "bm25_only") return null;
    const cacheKey = cleanQ.toLowerCase();
    if (queryVectorLru.has(cacheKey)) {
      const hit = queryVectorLru.get(cacheKey);
      queryVectorLru.delete(cacheKey);
      queryVectorLru.set(cacheKey, hit);
      return hit;
    }
    try {
      const vectors = await activeEmbedTextsFn([cleanQ]);
      const vec = Array.isArray(vectors?.[0]) && vectors[0].length > 0 ? vectors[0] : null;
      if (vec) {
        if (queryVectorLru.size >= 64) {
          const oldest = queryVectorLru.keys().next().value;
          if (oldest) queryVectorLru.delete(oldest);
        }
        queryVectorLru.set(cacheKey, vec);
      }
      return vec;
    } catch (err) {
      console.warn("[mcp-routing] query embedding failed:", err?.message || String(err));
      return null;
    }
  };

  const getRoutingContextAsync = async ({ query = "", role = "worker", forceSemantic = false } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const activeEmbedTextsFn = getActiveEmbedTextsFn();
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return { queryVector: null, toolVectors: new Map(), transitionEdges: [] };
    }
    const wantSemantic = (forceSemantic || routingConfig.mode !== "static_all") && routingConfig.semanticMode !== "bm25_only";
    if (wantSemantic && activeEmbedTextsFn) {
      await warmToolEmbeddings().catch(err => {
        console.warn("[mcp-routing] warmToolEmbeddings failed:", err?.message || String(err));
      });
    }
    const queryVector = wantSemantic && query ? await embedQueryWithCache(query) : null;
    return {
      queryVector,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(cleanRole),
    };
  };

  const invalidateConnectorToolVectors = async (serverId = "") => {
    const cleanId = serverId ? sanitizeMcpServerId(serverId) : "";
    for (const [k, v] of toolVectorsCache.entries()) {
      if (!cleanId || v?.serverId === cleanId) {
        toolVectorsCache.delete(k);
      }
    }
    const approvalDb = getApprovalDb();
    if (hasPg) {
      enqueuePgWrite(async () => {
        if (cleanId) {
          await pgExec("DELETE FROM mcp_tool_vectors WHERE workspace_id = ? AND server_id = ?", [cleanWs, cleanId]);
        } else {
          await pgExec("DELETE FROM mcp_tool_vectors WHERE workspace_id = ?", [cleanWs]);
        }
      });
    } else if (approvalDb) {
      try {
        if (cleanId) approvalDb.prepare("DELETE FROM mcp_tool_vectors WHERE server_id = ?").run(cleanId);
        else approvalDb.prepare("DELETE FROM mcp_tool_vectors").run();
      } catch (err) {
        console.warn("[mcp-routing] failed to invalidate tool vectors:", err?.message || String(err));
      }
    }
  };

  const autoSyncRoutingIndex = async (serverId = "") => {
    await invalidateConnectorToolVectors(serverId);
    scaleMcpSyncMeta.indexVersion = Math.max(1, Number(scaleMcpSyncMeta.indexVersion || 1)) + 1;
    scaleMcpSyncMeta.lastFullSyncAt = new Date().toISOString();
    if (getActiveEmbedTextsFn()) {
      await warmToolEmbeddings(serverId).catch(err => {
        console.warn("[mcp-routing] autoSync warmToolEmbeddings failed:", err?.message || String(err));
      });
    }
    persistToDisk();
    return scaleMcpSyncMeta.indexVersion;
  };

  const syncScaleMcpRegistry = async ({ connectorId = "", probeWellKnown = true } = {}) => {
    const cleanTarget = connectorId ? sanitizeMcpServerId(connectorId) : "";
    const targets = cleanTarget
      ? (connectors.has(cleanTarget) ? [connectors.get(cleanTarget)] : [])
      : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
    const changes = [];
    const nowIso = new Date().toISOString();

    for (const conn of targets) {
      if (!conn) continue;
      const prevTools = Array.isArray(conn.tools) ? conn.tools : [];
      let nextTools = prevTools;
      let nextResources = Array.isArray(conn.resources) ? conn.resources : [];
      let nextManifestSource = String(conn.twoWayChannel?.manifestSource || "");
      let syncErr = "";

      if (conn.transport === "webmcp_bridge") {
        if (probeWellKnown && conn.twoWayChannel?.origin) {
          try {
            const probeResp = await fetch(`${conn.twoWayChannel.origin}/.well-known/webmcp.json`, {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: AbortSignal.timeout(2500),
            });
            if (probeResp.ok) {
              const rawManifest = await probeResp.json().catch(() => null);
              if (rawManifest && typeof rawManifest === "object") {
                const parsedSpec = synthesizeWebSiteConnectorSpec({
                  id: conn.id,
                  name: conn.name,
                  originUrl: conn.twoWayChannel.origin,
                  readPath: conn.twoWayChannel.readPath,
                  writePath: conn.twoWayChannel.writePath,
                  callbackUrl: conn.twoWayChannel.callbackUrl,
                  allowAutonomousAgent: conn.enabledRoles?.includes("worker"),
                  manifest: rawManifest,
                  manifestSource: "webmcp_well_known",
                  allowLocalhost,
                });
                nextTools = parsedSpec.tools;
                nextResources = parsedSpec.resources;
                nextManifestSource = "webmcp_well_known";
              }
            }
          } catch (err) {
            console.warn("[mcp-routing] well-known webmcp probe failed:", conn.id, err?.message || String(err));
          }
        }
        const prevDigest = String(conn.attestedDigest || "");
        const nextDigest = computeMcpManifestDigest(nextTools, nextResources);
        const diff = diffScaleMcpConnectorManifest(prevTools, nextTools);
        const mstiReport = detectMidSessionToolInjection({
          connector: conn,
          baselineTools: conn.attestedToolsSnapshot || prevTools,
          proposedTools: nextTools,
          sourceOrigin: resolveVerifiedConnectorOrigin(conn),
          checkedAt: nowIso,
        });
        conn.tools = nextTools;
        conn.resources = nextResources;
        if (conn.twoWayChannel) conn.twoWayChannel.manifestSource = nextManifestSource || conn.twoWayChannel.manifestSource;
        conn.lastSyncedAt = nowIso;
        conn.scaleMcpAutoSynced = true;
        if (prevDigest && prevDigest !== nextDigest) {
          conn.driftDetected = true;
          conn.mstiReport = mstiReport;
          if (mstiReport.mstiDetected) crossSiteTrustStats.mstiDetections += 1;
          conn.lastError = "AttestMCP: live manifest changed during ScaleMCP sync; review and re-attest connector.";
        }
        if (diff.hasChanges || prevDigest !== nextDigest) {
          changes.push({ serverId: conn.id, serverName: conn.name, ...diff, driftFlagged: Boolean(conn.driftDetected), mstiDetected: Boolean(mstiReport.mstiDetected) });
        }
      } else if (!conn.builtIn) {
        try {
          await discoverConnector(conn, { respectCache: false, nowMs: Date.now() });
          nextTools = Array.isArray(conn.tools) ? conn.tools : [];
          const diff = diffScaleMcpConnectorManifest(prevTools, nextTools);
          const allNow = Array.from(connectors.values());
          const audit = auditMcpConnectorSecurity(conn, allNow);
          const mstiReport = detectMidSessionToolInjection({
            connector: conn,
            baselineTools: conn.attestedToolsSnapshot || prevTools,
            proposedTools: nextTools,
            sourceOrigin: resolveVerifiedConnectorOrigin(conn),
            checkedAt: nowIso,
          });
          if (conn.attestedDigest && conn.attestedDigest !== audit.manifestDigest) {
            conn.driftDetected = true;
            conn.mstiReport = mstiReport;
            if (mstiReport.mstiDetected) crossSiteTrustStats.mstiDetections += 1;
            conn.lastError = "AttestMCP: live tools/list changed during ScaleMCP sync; review and re-attest connector.";
          }
          conn.scaleMcpAutoSynced = true;
          if (diff.hasChanges) {
            changes.push({ serverId: conn.id, serverName: conn.name, ...diff, driftFlagged: Boolean(conn.driftDetected), mstiDetected: Boolean(mstiReport.mstiDetected) });
          }
        } catch (err) {
          syncErr = String(err?.message || "Sync failed");
        }
      } else {
        conn.lastSyncedAt = nowIso;
        conn.scaleMcpAutoSynced = true;
      }

      if (!syncErr) {
        await invalidateConnectorToolVectors(conn.id);
      }
    }

    scaleMcpSyncMeta.syncRunCount = Number(scaleMcpSyncMeta.syncRunCount || 0) + 1;
    scaleMcpSyncMeta.lastFullSyncAt = nowIso;
    scaleMcpSyncMeta.indexVersion = Math.max(1, Number(scaleMcpSyncMeta.indexVersion || 1)) + 1;
    scaleMcpSyncMeta.lastSyncSummary = `Synced ${targets.length} site(s) · ${changes.length} change(s) · v${scaleMcpSyncMeta.indexVersion}`;

    if (getActiveEmbedTextsFn()) {
      await warmToolEmbeddings(cleanTarget).catch(err => {
        console.warn("[mcp-routing] post-sync warmToolEmbeddings failed:", err?.message || String(err));
      });
    }
    await persistStateAsync();

    const syncLedger = buildScaleMcpSyncLedger({
      connectors: listPublic(),
      syncMeta: scaleMcpSyncMeta,
    });
    emitReverseStreamEvent({
      type: "scale_mcp/synced",
      connectorId: cleanTarget || "all",
      indexVersion: scaleMcpSyncMeta.indexVersion,
      summary: scaleMcpSyncMeta.lastSyncSummary,
    });
    return {
      ok: true,
      indexVersion: scaleMcpSyncMeta.indexVersion,
      changes,
      syncLedger,
    };
  };

  const discoverToolsForRun = async ({
    query = "",
    connectorId = "",
    role = "worker",
    excludeTools = [],
    usedTools = [],
    limit = 3,
  } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return {
        ok: false,
        scoringBackend: "isolated_side",
        declarations: [],
        toolLookup: new Map(),
        stage1MatchedSites: [],
        stage1SkippedSites: [],
        activatedTools: [],
        matchedResources: [],
      };
    }
    const cleanLimit = Math.max(1, Math.min(6, Number.parseInt(String(limit ?? 3), 10) || 3));
    const routingCtx = await getRoutingContextAsync({ query, role: cleanRole, forceSemantic: true });
    const enabled = listEnabledForRole(cleanRole);
    const coarseLimit = connectorId
      ? 1
      : routingConfig.coarseToFineSites
        ? routingConfig.coarseSiteLimit
        : Math.min(enabled.length || 1, Math.max(2, Math.min(6, Math.ceil((enabled.length || 2) / 2))));
    const stage1 = selectCoarseMcpConnectorsDetailed(enabled, {
      query,
      role: cleanRole,
      maxConnectors: coarseLimit,
      minConnectors: 1,
      usedTools,
      connectorFilter: connectorId,
    });
    const pack = buildMcpGeminiToolDeclarations(stage1.selected, cleanRole, cleanLimit, {
      routingConfig: {
        ...routingConfig,
        mode: "rag_mcp_adaptive",
        topK: cleanLimit,
        coarseToFineSites: false,
      },
      userIntentText: query,
      connectorFilter: connectorId,
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    const trace = retrieveMcpToolsForIntent({
      connectors: enabled,
      query,
      role: cleanRole,
      routingConfig: {
        ...routingConfig,
        mode: "rag_mcp_adaptive",
        topK: cleanLimit,
        coarseToFineSites: !connectorId,
        coarseSiteLimit: coarseLimit,
      },
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    return {
      ok: true,
      scoringBackend: pack.routingTrace.scoringBackend,
      declarations: pack.declarations,
      toolLookup: pack.toolLookup,
      stage1MatchedSites: stage1.matchedSites,
      stage1SkippedSites: stage1.skippedSites,
      activatedTools: trace.selectedTools,
      matchedResources: trace.matchedResources,
      tokenBudget: trace.tokenBudget,
    };
  };

  const getEcosystemReport = ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const pub = listPublic();
    return analyzeMcpEcosystem({
      connectors: pub,
      routingConfig,
      query,
      role,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      poolStatus: getPoolStatus(),
      scaleMcpSync: buildScaleMcpSyncLedger({ connectors: pub, syncMeta: scaleMcpSyncMeta }),
    });
  };

  const getEcosystemReportAsync = async ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const pub = listPublic();
    const ctx = await getRoutingContextAsync({ query, role, forceSemantic: true });
    return analyzeMcpEcosystem({
      connectors: pub,
      routingConfig,
      query,
      role,
      queryVector: ctx.queryVector,
      toolVectors: ctx.toolVectors,
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      poolStatus: getPoolStatus(),
      scaleMcpSync: buildScaleMcpSyncLedger({ connectors: pub, syncMeta: scaleMcpSyncMeta }),
    });
  };

  const simulateRouting = ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const pub = listPublic();
    return retrieveMcpToolsForIntent({
      connectors: pub,
      query,
      role,
      routingConfig,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
    });
  };

  const simulateRoutingAsync = async ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const routingConfig = getRoutingConfigRef();
    const pub = listPublic();
    const ctx = await getRoutingContextAsync({ query, role, forceSemantic: true });
    return retrieveMcpToolsForIntent({
      connectors: pub,
      query,
      role,
      routingConfig,
      queryVector: ctx.queryVector,
      toolVectors: ctx.toolVectors,
      transitionEdges: ctx.transitionEdges,
      usedTools,
      includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
    });
  };

  return {
    getToolVectorsMap,
    recordToolTransition,
    getTransitionEdges,
    warmToolEmbeddings,
    embedQueryWithCache,
    getRoutingContextAsync,
    invalidateConnectorToolVectors,
    autoSyncRoutingIndex,
    syncScaleMcpRegistry,
    discoverToolsForRun,
    getEcosystemReport,
    getEcosystemReportAsync,
    simulateRouting,
    simulateRoutingAsync,
  };
}
