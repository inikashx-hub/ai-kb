import { sanitizeMcpServerId } from "../web/lib/mcp-core.mjs";
import { executeWithAsyncTaskPolling } from "../web/lib/mcp-protocol-core.mjs";
import {
  detectMidSessionToolInjection,
  evaluateCrossSiteTrustBoundary,
  issueOriginAttestationEnvelope,
  resolveVerifiedConnectorOrigin,
  summarizeCrossSiteTrustPosture,
} from "../web/lib/mcp-cross-site-trust-core.mjs";

export function createMcpTrustContextManager({
  cleanWs,
  scsStore,
  trackAsyncTaskUpdate,
  activeAsyncTasks,
  connectors,
  getSessionOriginProvenance,
  crossSiteTrustStats,
  persistToDisk,
}) {
  const getSharedContextSummary = ({ scope = "", limit = 50, maxItems = 14 } = {}) => ({
    workspaceId: cleanWs,
    stats: scsStore.getStats(),
    entries: scsStore.list({ scope, limit }),
    manifest: scsStore.buildManifest({ scope, maxItems }),
  });

  const readSharedContext = (uriOrKey, opts = {}) => scsStore.read(uriOrKey, opts);

  const writeSharedContext = (entryKey, payload, meta = {}) => scsStore.write(entryKey, payload, meta);

  const offloadToolToSharedContext = (opts = {}) => scsStore.offloadToolPayload(opts);

  const offloadPollToSharedContext = (opts = {}) => scsStore.offloadPollUpdate(opts);

  const clearSharedContext = (scope = "") => ({
    ...scsStore.clear(scope),
    summary: getSharedContextSummary(),
  });

  const runSharedContextPollDemo = async ({
    taskId = "",
    connectorId = "study-actions",
    toolName = "async_corpus_reindex",
    payloadSize = 1800,
  } = {}) => {
    const tid = String(taskId || `scs_poll_${Date.now().toString(36)}`).trim();
    const repeatBlob = Array.from({ length: Math.max(8, Math.round(Number(payloadSize || 1800) / 72)) }, (_, idx) => ({
      shard: `part_${idx + 1}`,
      checksum: `chk_${(idx + 17).toString(16)}`,
      indexedDocs: 40 + idx * 3,
      note: "Static workspace shard inventory carried across async polling turns",
    }));
    let pollIdx = 0;
    const polled = await executeWithAsyncTaskPolling({
      connectorId,
      connectorName: "Study Actions & Notes",
      toolName,
      pollIntervalMs: 12,
      maxPolls: 5,
      sharedContextStore: scsStore,
      scsThresholdBytes: 256,
      onTaskUpdate: rec => {
        trackAsyncTaskUpdate(rec, null);
      },
      invokeInitial: async () => ({
        task: {
          taskId: tid,
          status: "working",
          statusMessage: "Shard pass 1/2 running (poll #0)",
          pollIntervalMs: 12,
          progress: 0.45,
          shards: repeatBlob,
        },
      }),
      pollTask: async () => {
        pollIdx += 1;
        if (pollIdx === 1) {
          return {
            task: {
              taskId: tid,
              status: "working",
              statusMessage: "Shard pass 1/2 running (poll #0)",
              pollIntervalMs: 12,
              progress: 0.45,
              shards: repeatBlob,
            },
          };
        }
        return {
          status: "completed",
          statusMessage: "Corpus reindex complete (poll #2 delta verified)",
          progress: 1,
          shards: repeatBlob,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "completed",
                  indexedShards: repeatBlob.length,
                  deltaNote: "Shard pass 2 completed without re-injecting duplicate inventory.",
                }),
              },
            ],
            structuredContent: {
              indexedShards: repeatBlob.length,
              verified: true,
            },
          },
        };
      },
    });
    return {
      ok: true,
      taskId: tid,
      pollCount: polled.task?.pollCount ?? pollIdx,
      task: activeAsyncTasks.get(tid) || polled.task || null,
      result: polled.result,
      summary: getSharedContextSummary(),
    };
  };

  const getCrossSiteTrustSummary = ({ sessionId = "" } = {}) => {
    const provenance = sessionId ? getSessionOriginProvenance(sessionId) : [];
    return summarizeCrossSiteTrustPosture(Array.from(connectors.values()), {
      crossSiteGatesTriggered: crossSiteTrustStats.gatesTriggered,
      crossSiteAttestBlocks: crossSiteTrustStats.attestBlocks,
      sessionVisitedOrigins: provenance.map(p => p.origin),
    });
  };

  const runMstiCheck = (serverId, { proposedTools = null, scriptOrigin = "", thirdPartyScriptSignals = [], applyReport = false } = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    const baseline = Array.isArray(conn.attestedToolsSnapshot) ? conn.attestedToolsSnapshot : (conn.tools || []);
    const candidate = Array.isArray(proposedTools) ? proposedTools : (conn.tools || []);
    const report = detectMidSessionToolInjection({
      connector: conn,
      baselineTools: baseline,
      proposedTools: candidate,
      sourceOrigin: resolveVerifiedConnectorOrigin(conn),
      scriptOrigin: String(scriptOrigin || ""),
      thirdPartyScriptSignals: Array.isArray(thirdPartyScriptSignals) ? thirdPartyScriptSignals : [],
    });
    if (applyReport) {
      conn.mstiReport = report;
      if (report.mstiDetected) {
        conn.driftDetected = true;
        crossSiteTrustStats.mstiDetections += 1;
      }
      persistToDisk();
    }
    return { ok: true, report, summary: getCrossSiteTrustSummary() };
  };

  const simulateCrossSiteBoundary = ({
    sourceServerId = "",
    targetServerId = "",
    toolName = "",
    toolAccessLevel = "write",
    presentedAudience = "",
    requestedScopes = [],
    crossSiteApproved = false,
    racReanchor = false,
    claimedOrigin = "",
    claimedSenderRole = "external_origin",
    sourcePayload = undefined,
    googleIdentity = { authenticated: false },
  } = {}) => {
    const targetConn = connectors.get(sanitizeMcpServerId(targetServerId));
    if (!targetConn) throw new Error(`Target connector "${targetServerId}" not found.`);
    const srcConn = sourceServerId ? connectors.get(sanitizeMcpServerId(sourceServerId)) : null;
    if (sourceServerId && !srcConn) {
      throw new Error(`Source connector "${sourceServerId}" not found.`);
    }
    const envelope = issueOriginAttestationEnvelope({
      connector: srcConn || targetConn,
      messageType: sourcePayload ? "notifications/resources/updated" : "tools/call",
      payload: sourcePayload || { toolName, action: "cross_site_trigger" },
      claimedSenderRole,
    });
    const verdict = evaluateCrossSiteTrustBoundary({
      sourceConnectors: srcConn ? [srcConn] : [],
      targetConnector: targetConn,
      googleIdentity,
      toolName: String(toolName || (targetConn.tools?.[0]?.name || "write_action")),
      toolAccessLevel,
      requestedScopes,
      presentedAudience,
      crossSiteApproved: Boolean(crossSiteApproved),
      racReanchor: Boolean(racReanchor),
      sourcePayload,
      claimedOrigin,
      claimedSenderRole,
    });
    if (verdict.requiresHitl) crossSiteTrustStats.gatesTriggered += 1;
    else if (verdict.decision === "block") crossSiteTrustStats.attestBlocks += 1;
    return {
      ok: verdict.allowed,
      verdict,
      envelope,
      summary: getCrossSiteTrustSummary(),
    };
  };

  return {
    getSharedContextSummary,
    readSharedContext,
    writeSharedContext,
    offloadToolToSharedContext,
    offloadPollToSharedContext,
    clearSharedContext,
    runSharedContextPollDemo,
    getCrossSiteTrustSummary,
    runMstiCheck,
    simulateCrossSiteBoundary,
  };
}
