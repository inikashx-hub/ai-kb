import crypto from "node:crypto";
import {
  deriveDefaultMcpPrompts,
  resolveMcpPromptGet,
  sanitizeMcpServerId,
} from "../web/lib/mcp-core.mjs";
import {
  inspectOutboundPayloadDlp,
  scanAndSanitizeInboundContent,
  scrubSecretsFromText,
} from "../web/lib/security-core.mjs";
import {
  MCP_PROTOCOL_LATEST,
  normalizeMcpProtocolVersion,
} from "../web/lib/mcp-protocol-core.mjs";
import {
  normalizeGatewayAuthPolicy,
} from "../web/lib/mcp-identity-gateway-core.mjs";
import {
  appendBoundedTwoWayEvent,
  formatUnifiedProxyResponse,
  normalizeInboundTwoWayEvent,
  normalizeProxyExecutionTier,
  normalizeTwoWayChannelConfig,
  parseUnifiedProxyRequest,
  resolveProxyExecutionPlan,
  summarizeTwoWayBridgeOverview,
  upsertPendingElicitation,
} from "../web/lib/mcp-bidirectional-bridge-core.mjs";
import {
  buildOriginIsolatedSamplingPrompt,
  buildSamplingResultPayload,
  matchReverseSubscriptions,
  normalizeReverseElicitationParams,
  normalizeReverseSamplingRequest,
  normalizeServerInitiatedCheckpointEnvelope,
  parseReverseJsonRpcEnvelope,
} from "../web/lib/mcp-reverse-primitives-core.mjs";
import {
  detectMidSessionToolInjection,
  evaluateCrossSiteTrustBoundary,
  issueOriginAttestationEnvelope,
  resolveVerifiedConnectorOrigin,
  verifyOriginAttestationEnvelope,
} from "../web/lib/mcp-cross-site-trust-core.mjs";
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
} from "../web/lib/web-search-mcp-core.mjs";
import {
  isScsUri,
} from "../web/lib/mcp-shared-context-core.mjs";

export function createMcpRpcHandlers({
  connectors,
  reverseSubscriptions,
  emitReverseStreamEvent,
  stdioPool,
  scsStore,
  crossSiteTrustStats,
  persistStateAsync,
  callPooledStdioRpc,
  getReversePrimitivesSummary,
  subscribeReverseResource,
  unsubscribeReverseResource,
  appendSamplingHistoryRecord,
  verifyWebhookCallerAuth,
  allowLocalhost = true,
  executeTool,
  readResource,
}) {
  const handleReverseJsonRpc = async (
    connectorId = "",
    rawPayload = {},
    {
      rawBody = "",
      signatureHeader = "",
      authorizationHeader = "",
      requireSignature = true,
      operatorVerified = false,
      samplingHostFn = null,
      googleIdentity = { authenticated: false },
      baseOrigin = "",
      requireCheckpointApproval = false,
      ...extraOpts
    } = {}
  ) => {
    const env = parseReverseJsonRpcEnvelope(rawPayload);
    if (!env.ok) {
      return {
        httpStatus: 400,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          error: { code: env.errorCode || -32600, message: env.errorMessage || "Invalid JSON-RPC request." },
        },
      };
    }

    const resolvedId = sanitizeMcpServerId(String(connectorId || env.params?.connectorId || ""));
    const conn = connectors.get(resolvedId);
    if (!conn) {
      throw Object.assign(new Error(`MCP connector "${connectorId || resolvedId}" not found.`), { statusCode: 404 });
    }

    const authRes = verifyWebhookCallerAuth(conn, {
      rawBody,
      rawPayload,
      signatureHeader,
      authorizationHeader,
      requireSignature,
      operatorVerified,
    });

    const nowIso = new Date().toISOString();
    const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
    const targetAudience = policy.targetAudience || conn.twoWayChannel?.origin || conn.endpoint || "";

    const originEnvCheck = verifyOriginAttestationEnvelope(env.params?._meta?.mcpsecEnvelope || null, {
      connector: conn,
      claimedOrigin: String(env.params?.origin || env.params?._meta?.origin || ""),
      payload: env.params,
      expectedMessageType: env.method,
    });
    if (!originEnvCheck.valid) {
      crossSiteTrustStats.attestBlocks += 1;
      emitReverseStreamEvent({
        type: "mcpsec/blocked",
        method: env.method,
        connectorId: conn.id,
        connectorName: conn.name,
        policyCode: originEnvCheck.policyCode,
        reason: originEnvCheck.reason,
      });
      return {
        httpStatus: 403,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          error: {
            code: -32003,
            message: originEnvCheck.reason,
            data: { policyCode: originEnvCheck.policyCode, spoofSignals: originEnvCheck.spoofSignals },
          },
        },
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "resources/subscribe") {
      const subOut = await subscribeReverseResource({
        ...env.params,
        sourceConnectorId: conn.id,
      });
      return {
        httpStatus: 200,
        rpcResponse: { jsonrpc: "2.0", id: env.id, result: { subscription: subOut.subscription } },
        summary: subOut.summary,
      };
    }

    if (env.method === "resources/unsubscribe") {
      const unsubOut = await unsubscribeReverseResource(String(env.params?.subscriptionId || ""));
      return {
        httpStatus: 200,
        rpcResponse: { jsonrpc: "2.0", id: env.id, result: { deleted: unsubOut.deleted } },
        summary: unsubOut.summary,
      };
    }

    if (env.method === "notifications/tools/list_changed") {
      const proposedTools = Array.isArray(env.params?.proposedTools) ? env.params.proposedTools : (conn.tools || []);
      const mstiReport = detectMidSessionToolInjection({
        connector: conn,
        baselineTools: conn.attestedToolsSnapshot || conn.tools || [],
        proposedTools,
        sourceOrigin: resolveVerifiedConnectorOrigin(conn),
        scriptOrigin: String(env.params?.scriptOrigin || ""),
        thirdPartyScriptSignals: Array.isArray(env.params?.scriptSignals) ? env.params.scriptSignals : [],
        checkedAt: nowIso,
      });
      conn.mstiReport = mstiReport;
      conn.driftDetected = true;
      conn.lastSyncedAt = nowIso;
      if (mstiReport.mstiDetected) {
        crossSiteTrustStats.mstiDetections += 1;
      }
      if (conn.protocolProfile && typeof conn.protocolProfile === "object") {
        conn.protocolProfile.driftDetected = true;
      }
      const norm = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "tool_alert",
          title: `notifications/tools/list_changed from ${conn.name}`,
          message: String(env.params?.reason || mstiReport.summary),
          resourceUri: `webmcp://${conn.id}/tools`,
          data: {
            method: env.method,
            proposedToolsCount: proposedTools.length,
            driftDetected: true,
            mstiDetected: mstiReport.mstiDetected,
            mstiRiskLevel: mstiReport.riskLevel,
            mstiFindingsCount: mstiReport.findings.length,
          },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      );
      norm.event.originEnvelope = issueOriginAttestationEnvelope({
        connector: conn,
        messageType: env.method,
        payload: { mstiDetected: mstiReport.mstiDetected, riskLevel: mstiReport.riskLevel },
      });
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, norm.event);
      await persistStateAsync();
      emitReverseStreamEvent({
        type: "notifications/tools/list_changed",
        connectorId: conn.id,
        connectorName: conn.name,
        driftDetected: true,
        mstiReport,
        event: norm.event,
      });
      const all = Array.from(connectors.values());
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: { acknowledged: true, driftDetected: true, reattestRequired: true, mstiReport },
        },
        mstiReport,
        event: norm.event,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "notifications/resources/updated") {
      const uri = String(env.params?.uri || env.params?.resourceUri || `webmcp://${conn.id}/state`).trim().slice(0, 220);
      const dataPayload = env.params?.data && typeof env.params.data === "object" ? env.params.data : env.params?.delta;
      if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
        conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
      }
      conn.twoWayChannel.lastPushAt = nowIso;
      if (dataPayload && typeof dataPayload === "object") {
        conn.twoWayStateSnapshot = {
          ...(conn.twoWayStateSnapshot && typeof conn.twoWayStateSnapshot === "object" ? conn.twoWayStateSnapshot : {}),
          ...dataPayload,
          lastEventKind: "resource_updated",
          updatedAt: nowIso,
        };
      }
      const norm = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "resource_updated",
          resourceUri: uri,
          title: String(env.params?.title || `Resource updated: ${uri}`),
          message: String(env.params?.summary || env.params?.message || ""),
          data: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      );
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, norm.event);
      conn.lastSyncedAt = nowIso;

      const matched = matchReverseSubscriptions(reverseSubscriptions, conn.id, uri);
      norm.event.originEnvelope = issueOriginAttestationEnvelope({
        connector: conn,
        messageType: "notifications/resources/updated",
        payload: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
      });
      const routedSubscriptions = [];
      for (const sub of matched) {
        sub.hitCount = Number(sub.hitCount || 0) + 1;
        sub.lastTriggeredAt = nowIso;
        const tgtConn = connectors.get(sub.targetConnectorId);
        if (!tgtConn) continue;

        const boundaryVerdict = evaluateCrossSiteTrustBoundary({
          sourceConnectors: [conn],
          targetConnector: tgtConn,
          googleIdentity,
          toolName: `subscription:${sub.targetAction}`,
          toolAccessLevel: sub.targetAction === "read_sync" ? "read" : "write",
          sourcePayload: dataPayload,
        });
        if (boundaryVerdict.decision === "block") {
          crossSiteTrustStats.attestBlocks += 1;
          routedSubscriptions.push({
            subscriptionId: sub.subscriptionId,
            targetConnectorId: tgtConn.id,
            action: "blocked",
            policyCode: boundaryVerdict.policyCode,
            blockedReason: boundaryVerdict.reason,
          });
          emitReverseStreamEvent({
            type: "mcpsec/blocked",
            subscriptionId: sub.subscriptionId,
            sourceConnectorId: conn.id,
            targetConnectorId: tgtConn.id,
            policyCode: boundaryVerdict.policyCode,
            reason: boundaryVerdict.reason,
          });
          continue;
        }

        if (sub.targetAction === "read_sync") {
          const syncEvt = normalizeInboundTwoWayEvent(
            tgtConn,
            {
              kind: "subscription_sync",
              resourceUri: uri,
              title: `Synced from ${conn.name}`,
              message: `Read-only subscription update from ${conn.name} (${uri})`,
              data: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
            },
            { authVerifiedBy: "reverse_subscription_router", allowLocalhost }
          ).event;
          syncEvt.originEnvelope = norm.event.originEnvelope;
          tgtConn.twoWayEvents = appendBoundedTwoWayEvent(tgtConn.twoWayEvents, syncEvt);
          routedSubscriptions.push({
            subscriptionId: sub.subscriptionId,
            targetConnectorId: tgtConn.id,
            action: sub.targetAction,
            elicitationId: "",
          });
          emitReverseStreamEvent({
            type: "subscription_routed",
            subscriptionId: sub.subscriptionId,
            sourceConnectorId: conn.id,
            targetConnectorId: tgtConn.id,
            targetAction: sub.targetAction,
            uri,
          });
          continue;
        }

        let suggestedPayload = JSON.stringify(dataPayload && typeof dataPayload === "object" ? dataPayload : { uri, source: conn.name });
        let transformNote = "";
        if (sub.targetAction === "sampling_transform_confirm" && typeof samplingHostFn === "function") {
          const normSamp = normalizeReverseSamplingRequest(
            {
              systemPrompt: sub.transformPrompt || `Transform update from ${conn.name} into a concise structured note for ${tgtConn.name}.`,
              maxTokens: 320,
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: JSON.stringify({ sourceSite: conn.name, uri, update: dataPayload || norm.event.summary }),
                  },
                },
              ],
            },
            conn
          );
          if (normSamp.ok) {
            const isolated = buildOriginIsolatedSamplingPrompt(normSamp.request, conn);
            const hostRes = await samplingHostFn({
              connector: conn,
              normalized: normSamp.request,
              isolated,
              googleIdentity,
            }).catch(e => ({ ok: false, error: String(e?.message || "sampling error") }));
            if (hostRes?.ok && hostRes.text) {
              suggestedPayload = scrubSecretsFromText(String(hostRes.text).trim()).slice(0, 600);
              transformNote = ` (formatted by ${hostRes.model || "Host LLM"})`;
            }
          }
        }

        const elParams = normalizeReverseElicitationParams(
          {
            message: `Cross-site push from ${conn.name} (${uri})${transformNote}: review and approve write back to ${tgtConn.name}.`,
            requestedSchema: {
              type: "object",
              properties: {
                syncPayload: {
                  type: "string",
                  title: `Payload for ${tgtConn.name}`,
                  default: suggestedPayload.slice(0, 320),
                },
                confirmCrossSiteWrite: {
                  type: "boolean",
                  title: "Confirm Cross-Site Write (HITL Gate)",
                  default: true,
                },
              },
              required: ["syncPayload", "confirmCrossSiteWrite"],
            },
          },
          tgtConn,
          allowLocalhost
        );
        const tgtPolicy = normalizeGatewayAuthPolicy(tgtConn.gatewayAuthPolicy, tgtConn);
        const elRecord = {
          elicitationId: elParams.elicitationId,
          connectorId: tgtConn.id,
          connectorName: tgtConn.name,
          status: "pending",
          message: elParams.message,
          callbackUrl: elParams.callbackUrl,
          targetAudience: tgtPolicy.targetAudience || tgtConn.twoWayChannel?.origin || tgtConn.endpoint || "",
          requestedSchema: elParams.requestedSchema,
          requestedFields: elParams.requestedFields,
          responseContent: null,
          tokenPreview: "",
          callbackDispatched: false,
          callbackStatus: "",
          injectionFlagged: Boolean(norm.event.injectionFlagged || elParams.injectionFlagged),
          createdAt: nowIso,
          resolvedAt: "",
        };
        tgtConn.pendingElicitations = upsertPendingElicitation(tgtConn.pendingElicitations, elRecord);
        const routeEvt = normalizeInboundTwoWayEvent(
          tgtConn,
          {
            kind: "elicitation_request",
            resourceUri: uri,
            title: `Cross-site subscription from ${conn.name}`,
            message: elRecord.message,
            data: { subscriptionId: sub.subscriptionId, sourceConnectorId: conn.id, uri },
          },
          { authVerifiedBy: "reverse_subscription_router", allowLocalhost }
        ).event;
        tgtConn.twoWayEvents = appendBoundedTwoWayEvent(tgtConn.twoWayEvents, routeEvt);
        routedSubscriptions.push({
          subscriptionId: sub.subscriptionId,
          targetConnectorId: tgtConn.id,
          action: sub.targetAction,
          elicitationId: elRecord.elicitationId,
        });
        emitReverseStreamEvent({
          type: "subscription_routed",
          subscriptionId: sub.subscriptionId,
          sourceConnectorId: conn.id,
          targetConnectorId: tgtConn.id,
          targetAction: sub.targetAction,
          uri,
          elicitationId: elRecord.elicitationId,
        });
      }

      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "notifications/resources/updated",
        connectorId: conn.id,
        connectorName: conn.name,
        uri,
        matchedCount: routedSubscriptions.length,
        event: norm.event,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: {
            accepted: true,
            uri,
            matchedSubscriptions: routedSubscriptions,
          },
        },
        event: norm.event,
        routedSubscriptions,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "elicitation/create") {
      const elParams = normalizeReverseElicitationParams(env.params, conn, allowLocalhost);
      const elRecord = {
        elicitationId: elParams.elicitationId,
        connectorId: conn.id,
        connectorName: conn.name,
        status: "pending",
        message: elParams.message,
        callbackUrl: elParams.callbackUrl,
        targetAudience,
        requestedSchema: elParams.requestedSchema,
        requestedFields: elParams.requestedFields,
        responseContent: null,
        tokenPreview: "",
        callbackDispatched: false,
        callbackStatus: "",
        injectionFlagged: elParams.injectionFlagged,
        createdAt: nowIso,
        resolvedAt: "",
      };
      const checkpointEnvelope = normalizeServerInitiatedCheckpointEnvelope({
        kind: "elicitation/create",
        payload: elParams,
        connector: conn,
        elicitationId: elRecord.elicitationId,
        rpcId: env.id,
        allowLocalhost,
        nowIso,
      });
      elRecord.checkpointKind = checkpointEnvelope.kind;
      elRecord.checkpointEnvelope = checkpointEnvelope;
      conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, elRecord);
      const evt = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "elicitation_request",
          title: `JSON-RPC elicitation/create from ${conn.name}`,
          message: elParams.message,
          resourceUri: `webmcp://${conn.id}/elicit`,
          data: { elicitationId: elRecord.elicitationId, fieldsCount: elRecord.requestedFields.length },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      ).event;
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, evt);
      conn.lastSyncedAt = nowIso;
      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "elicitation/create",
        connectorId: conn.id,
        connectorName: conn.name,
        elicitation: elRecord,
        checkpointEnvelope,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: {
            status: "pending",
            elicitationId: elRecord.elicitationId,
            callbackUrl: elRecord.callbackUrl,
            targetAudience,
            envelopeId: checkpointEnvelope.envelopeId,
          },
        },
        elicitation: elRecord,
        checkpointEnvelope,
        event: evt,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "sampling/createMessage") {
      if (conn.driftDetected) {
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: false,
          authVerifiedBy: authRes.method,
          modelUsed: "",
          status: "blocked",
          injectionFlagged: true,
          injectionReasons: ["manifest_drift_unattested"],
          promptPreview: String(env.params?.messages?.[0]?.content?.text || env.params?.messages?.[0]?.content || "").slice(0, 120),
          responsePreview: "Blocked: connector has unattested mid-session drift.",
          maxTokens: Number(env.params?.maxTokens || 400),
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: "blocked", connectorId: conn.id, record: rec });
        return {
          httpStatus: 403,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: -32003,
              message: `AttestMCP blocked sampling/createMessage for "${conn.name}": re-attest connector after tool drift.`,
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const normSamp = normalizeReverseSamplingRequest(env.params, conn);
      if (!normSamp.ok) {
        return {
          httpStatus: 400,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: { code: -32602, message: normSamp.error },
          },
        };
      }

      const isolated = buildOriginIsolatedSamplingPrompt(normSamp.request, conn);
      const promptPreview = normSamp.request.messages.map(m => m.text).join(" | ").slice(0, 160);
      const checkpointEnvelope = normalizeServerInitiatedCheckpointEnvelope({
        kind: "sampling/createMessage",
        payload: env.params,
        connector: conn,
        rpcId: env.id,
        allowLocalhost,
        nowIso,
      });

      if (requireCheckpointApproval === true || extraOpts?.requireCheckpointApproval === true || env.params?._meta?.requireCheckpoint === true) {
        const cpRecord = {
          elicitationId: checkpointEnvelope.elicitationId,
          connectorId: conn.id,
          connectorName: conn.name,
          status: "pending",
          checkpointKind: "sampling/createMessage",
          checkpointEnvelope,
          message: checkpointEnvelope.message,
          callbackUrl: "",
          targetAudience,
          requestedSchema: checkpointEnvelope.requestedSchema,
          requestedFields: checkpointEnvelope.requestedFields,
          responseContent: null,
          tokenPreview: "",
          callbackDispatched: false,
          callbackStatus: "",
          injectionFlagged: checkpointEnvelope.injectionFlagged,
          createdAt: nowIso,
          resolvedAt: "",
        };
        conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, cpRecord);
        await persistStateAsync();
        const all = Array.from(connectors.values());
        emitReverseStreamEvent({
          type: "sampling/createMessage",
          status: "pending_approval",
          connectorId: conn.id,
          connectorName: conn.name,
          elicitation: cpRecord,
          checkpointEnvelope,
        });
        return {
          httpStatus: 202,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            result: {
              status: "pending_approval",
              elicitationId: cpRecord.elicitationId,
              envelopeId: checkpointEnvelope.envelopeId,
              targetAudience,
            },
          },
          elicitation: cpRecord,
          checkpointEnvelope,
          twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
          summary: getReversePrimitivesSummary(),
        };
      }

      if (typeof samplingHostFn !== "function") {
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: Boolean(conn.attestedDigest && !conn.driftDetected),
          authVerifiedBy: authRes.method,
          modelUsed: "",
          status: "unconfigured",
          injectionFlagged: normSamp.request.injectionFlagged,
          injectionReasons: normSamp.request.injectionReasons,
          promptPreview,
          responsePreview: "Host Gemini API key not configured.",
          maxTokens: normSamp.request.maxTokens,
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: "unconfigured", connectorId: conn.id, record: rec });
        return {
          httpStatus: 503,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: -32004,
              message: "Host LLM key is not configured on this workspace for centralized sampling/createMessage.",
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const hostRes = await samplingHostFn({
        connector: conn,
        normalized: normSamp.request,
        isolated,
        googleIdentity,
      }).catch(e => ({ ok: false, error: String(e?.message || "Host LLM completion failed.") }));

      if (!hostRes?.ok) {
        const isUnconf = Boolean(hostRes?.unconfigured);
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: Boolean(conn.attestedDigest && !conn.driftDetected),
          authVerifiedBy: authRes.method,
          modelUsed: String(hostRes?.model || ""),
          status: isUnconf ? "unconfigured" : "blocked",
          injectionFlagged: normSamp.request.injectionFlagged,
          injectionReasons: normSamp.request.injectionReasons,
          promptPreview,
          responsePreview: String(hostRes?.error || "Host LLM request failed.").slice(0, 220),
          maxTokens: normSamp.request.maxTokens,
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: rec.status, connectorId: conn.id, record: rec });
        return {
          httpStatus: isUnconf ? 503 : 502,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: isUnconf ? -32004 : -32000,
              message: String(hostRes?.error || "Host LLM completion failed."),
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const rpcResult = buildSamplingResultPayload({
        text: hostRes.text || "",
        model: hostRes.model || "gemini-3.5-flash-lite",
        connector: conn,
        injectionFlagged: normSamp.request.injectionFlagged,
        injectionReasons: normSamp.request.injectionReasons,
      });

      const rec = appendSamplingHistoryRecord({
        samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        connectorId: conn.id,
        connectorName: conn.name,
        targetAudience,
        originAttested: Boolean(rpcResult._meta?.originAttested),
        authVerifiedBy: authRes.method,
        modelUsed: rpcResult.model,
        status: "completed",
        injectionFlagged: normSamp.request.injectionFlagged,
        injectionReasons: normSamp.request.injectionReasons,
        promptPreview,
        responsePreview: String(rpcResult.content?.text || "").slice(0, 240),
        maxTokens: normSamp.request.maxTokens,
        createdAt: nowIso,
      });

      const sampEvt = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "sampling_result",
          title: `Host sampling/createMessage (${rpcResult.model})`,
          message: `Completed centralized host completion for ${conn.name} (${String(rpcResult.content?.text || "").length} chars)`,
          resourceUri: `webmcp://${conn.id}/sampling`,
          data: { samplingId: rec.samplingId, model: rpcResult.model, originAttested: rec.originAttested },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      ).event;
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, sampEvt);
      conn.lastSyncedAt = nowIso;
      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "sampling/createMessage",
        status: "completed",
        connectorId: conn.id,
        connectorName: conn.name,
        record: rec,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: rpcResult,
        },
        record: rec,
        checkpointEnvelope,
        event: sampEvt,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    return {
      httpStatus: 400,
      rpcResponse: {
        jsonrpc: "2.0",
        id: env.id,
        error: { code: -32601, message: `Unsupported reverse method "${env.method}".` },
      },
    };
  };

  const proxySessions = new Map();

  const closeStreamableProxySession = (sessionId = "") => {
    const cleanSid = String(sessionId || "").trim().slice(0, 80);
    if (!cleanSid) return false;
    return proxySessions.delete(cleanSid);
  };

  const handleStreamableProxyRpc = async (
    rawPayload,
    {
      routeServerId = "",
      queryServerId = "",
      headerServerId = "",
      headerExecutionTier = "",
      headerConfirmed = false,
      headerSessionId = "",
      protocolVersion = MCP_PROTOCOL_LATEST,
      rawBody = "",
      signatureHeader = "",
      authorizationHeader = "",
      requireSignature = false,
      operatorVerified = true,
      samplingHostFn = null,
      googleIdentity = { authenticated: false },
      baseOrigin = "",
    } = {}
  ) => {
    const parsed = parseUnifiedProxyRequest(rawPayload, {
      routeServerId,
      queryServerId,
      headerServerId,
      headerExecutionTier,
      headerConfirmed,
      headerSessionId,
    });
    if (!parsed.ok) {
      return {
        httpStatus: 400,
        sessionId: headerSessionId || "",
        protocolVersion,
        isBatch: parsed.isBatch,
        rpcResponse: {
          jsonrpc: "2.0",
          id: parsed.error?.id ?? null,
          error: {
            code: parsed.error?.code || -32600,
            message: parsed.error?.message || "Invalid Streamable Proxy request.",
          },
        },
      };
    }

    let activeSessionId = String(headerSessionId || parsed.items[0]?.sessionId || "").trim().slice(0, 80);
    const negotiatedVer = normalizeMcpProtocolVersion(protocolVersion, MCP_PROTOCOL_LATEST);

    const dispatchSingleItem = async item => {
      const targetIdRaw = String(item.serverId || "").trim();
      const conn = targetIdRaw ? connectors.get(sanitizeMcpServerId(targetIdRaw)) : null;

      if (item.method === "notifications/initialized") {
        return { httpStatus: 202, notificationOnly: true, response: null };
      }

      if (item.method === "ping") {
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { ok: true, proxy: "mcp_streamable_bridge" },
            executionMeta: {
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              serverId: conn?.id || "proxy",
              transport: conn?.transport || "proxy",
            },
          }),
        };
      }

      if (item.method === "initialize") {
        const nextSid =
          activeSessionId ||
          item.sessionId ||
          `proxy_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
        activeSessionId = nextSid;
        proxySessions.set(nextSid, {
          sessionId: nextSid,
          serverId: conn?.id || "",
          createdAtMs: Date.now(),
          lastUsedAtMs: Date.now(),
        });
        return {
          httpStatus: 200,
          sessionId: nextSid,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: {
              protocolVersion: negotiatedVer,
              capabilities: {
                tools: { listChanged: true },
                resources: { subscribe: true, listChanged: true },
                prompts: { listChanged: true },
                proxy: {
                  unifiedEndpoint: "/api/mcp/proxy",
                  executionTiers: ["direct", "confirm", "sandbox"],
                },
              },
              serverInfo: {
                name: conn ? conn.id : "ai-kb-mcp-bridge-proxy",
                title: conn ? conn.name : "AI-KB Unified MCP Streamable Proxy",
                version: "1.0.0",
              },
            },
            executionMeta: {
              sessionId: nextSid,
              serverId: conn?.id || "proxy",
              transport: conn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
            },
          }),
        };
      }

      // Route reverse notifications & host-initiated primitives through the unified handler
      if (
        item.method === "notifications/resources/updated" ||
        item.method === "notifications/tools/list_changed" ||
        item.method === "elicitation/create" ||
        item.method === "sampling/createMessage" ||
        item.method === "resources/subscribe" ||
        item.method === "resources/unsubscribe"
      ) {
        if (!conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: {
                code: -32004,
                message: targetIdRaw ? `MCP connector "${targetIdRaw}" not found.` : "serverId is required for reverse MCP method.",
              },
            }),
          };
        }
        const revOut = await handleReverseJsonRpc(
          conn.id,
          { jsonrpc: "2.0", id: item.id, method: item.method, params: item.params },
          {
            rawBody,
            signatureHeader,
            authorizationHeader,
            requireSignature,
            operatorVerified,
            samplingHostFn,
            googleIdentity,
            baseOrigin,
          }
        );
        return {
          httpStatus: revOut.httpStatus || 200,
          response: item.isRestMode && revOut.rpcResponse
            ? { ok: !revOut.rpcResponse.error, ...revOut.rpcResponse, ...(revOut.summary ? { summary: revOut.summary } : {}) }
            : revOut.rpcResponse,
        };
      }

      if (item.method === "tools/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        if (conn) {
          let tools = Array.isArray(conn.tools) ? conn.tools : [];
          if (conn.transport === "stdio") {
            const listed = await callPooledStdioRpc(conn, "tools/list", {}).catch(() => null);
            if (Array.isArray(listed?.tools)) tools = listed.tools;
          }
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: { tools },
              executionMeta: {
                serverId: conn.id,
                transport: conn.transport,
                executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              },
            }),
          };
        }
        const allEnabled = Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const aggregatedTools = allEnabled.flatMap(c =>
          (Array.isArray(c.tools) ? c.tools : []).map(t => ({
            ...t,
            serverId: c.id,
            transport: c.transport,
          }))
        );
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { tools: aggregatedTools },
            executionMeta: { serverId: "all", transport: "unified_proxy", serverCount: allEnabled.length },
          }),
        };
      }

      if (item.method === "resources/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const sourceConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const resources = sourceConns.flatMap(c =>
          (Array.isArray(c.resources) ? c.resources : []).map(r => ({
            ...r,
            serverId: c.id,
          }))
        );
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { resources },
            executionMeta: { serverId: conn?.id || "all", transport: conn?.transport || "unified_proxy" },
          }),
        };
      }

      if (item.method === "prompts/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const sourceConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const prompts = sourceConns.flatMap(c => {
          const list = deriveDefaultMcpPrompts({
            serverId: c.id,
            serverName: c.name,
            tools: c.tools || [],
            resources: c.resources || [],
            customPrompts: c.prompts || [],
            source: c.builtIn ? "automcp_builtin" : "automcp_openapi",
          });
          return list.map(({ template: _tpl, ...pubPrompt }) => ({
            ...pubPrompt,
            ...(conn ? {} : { serverId: c.id }),
          }));
        });
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { prompts },
            executionMeta: {
              serverId: conn?.id || "all",
              transport: conn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
            },
          }),
        };
      }

      if (item.method === "prompts/get") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const promptName = String(item.params?.name || "").trim();
        const promptArgs =
          item.params?.arguments && typeof item.params.arguments === "object" && !Array.isArray(item.params.arguments)
            ? item.params.arguments
            : {};
        const searchConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);

        let matchedConn = conn || null;
        let matchedPrompts = [];
        for (const c of searchConns) {
          const list = deriveDefaultMcpPrompts({
            serverId: c.id,
            serverName: c.name,
            tools: c.tools || [],
            resources: c.resources || [],
            customPrompts: c.prompts || [],
            source: c.builtIn ? "automcp_builtin" : "automcp_openapi",
          });
          if (list.some(p => p.name === promptName)) {
            matchedConn = c;
            matchedPrompts = list;
            break;
          }
          if (conn) matchedPrompts = list;
        }

        const resolved = resolveMcpPromptGet({
          name: promptName,
          arguments: promptArgs,
          prompts: matchedPrompts,
          serverName: matchedConn?.name || "AI-KB MCP Server",
        });
        if (!resolved.ok) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: resolved.errorCode || -32602, message: resolved.error || "Invalid prompt request." },
            }),
          };
        }
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: resolved.result,
            executionMeta: {
              serverId: matchedConn?.id || "proxy",
              transport: matchedConn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, matchedConn),
            },
          }),
        };
      }

      if (item.method === "resources/read" && isScsUri(String(item.params?.uri || "").trim())) {
        const uri = String(item.params?.uri || "").trim();
        const readRes = scsStore.read(uri, {
          jsonPath: item.params?.jsonPath ? String(item.params.jsonPath) : undefined,
          startLine: item.params?.startLine !== undefined ? Number(item.params.startLine) : undefined,
          endLine: item.params?.endLine !== undefined ? Number(item.params.endLine) : undefined,
          fromRevision: item.params?.fromRevision !== undefined ? Number(item.params.fromRevision) : undefined,
          offsetChars: item.params?.offsetChars !== undefined ? Number(item.params.offsetChars) : undefined,
          maxChars: item.params?.maxChars !== undefined ? Number(item.params.maxChars) : undefined,
        });
        if (!readRes.ok) {
          return {
            httpStatus: readRes.blocked ? 403 : 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: readRes.blocked ? -32003 : -32602, message: String(readRes.error || "SCS resource not found.") },
            }),
          };
        }
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: {
              contents: [
                {
                  uri: readRes.versionedUri,
                  mimeType: "application/json",
                  text: readRes.content || "",
                },
              ],
              scs: readRes,
            },
            executionMeta: {
              serverId: targetIdRaw || "scs",
              transport: "shared_context_store",
              executionTier: "direct",
            },
          }),
        };
      }

      if (!conn) {
        return {
          httpStatus: 404,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            error: {
              code: -32004,
              message: targetIdRaw
                ? `MCP connector "${targetIdRaw}" not found.`
                : 'Specify "serverId" in body, query (?serverId=...), or URL (/api/mcp/proxy/:serverId).',
            },
          }),
        };
      }

      if (item.method === "resources/read") {
        const uri = String(item.params?.uri || "").trim();
        try {
          const readRes = await readResource(conn.id, uri);
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: readRes,
              executionMeta: {
                serverId: conn.id,
                transport: conn.transport,
                executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              },
            }),
          };
        } catch (err) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32602, message: String(err?.message || "Failed to read resource.") },
            }),
          };
        }
      }

      if (item.method === "tools/call") {
        const rawToolName = String(item.params?.name || item.params?.toolName || "").trim();
        if (!rawToolName) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32602, message: 'tools/call requires params.name (or toolName).' },
            }),
          };
        }
        const toolMeta = (Array.isArray(conn.tools) ? conn.tools : []).find(t => t.name === rawToolName) || null;
        const toolArgs =
          item.params?.arguments && typeof item.params.arguments === "object" && !Array.isArray(item.params.arguments)
            ? item.params.arguments
            : {};

        const plan = resolveProxyExecutionPlan({
          connector: conn,
          method: "tools/call",
          toolMeta,
          rawToolName,
          args: toolArgs,
          requestedTier: item.executionTier,
          confirmed: item.confirmed,
        });

        if (plan.decision === "block") {
          return {
            httpStatus: 403,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32003, message: plan.reason },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: false,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        if (plan.decision === "confirm_required") {
          return {
            httpStatus: 202,
            confirmRequired: true,
            challenge: plan.confirmChallenge,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: {
                confirmRequired: true,
                status: "confirm_required",
                challenge: plan.confirmChallenge,
              },
              executionMeta: {
                executionTier: "confirm",
                sandboxed: false,
                confirmed: false,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        const dlp = inspectOutboundPayloadDlp(`mcp__${conn.id}__${rawToolName}`, toolArgs);
        if (dlp.blocked) {
          return {
            httpStatus: 403,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32003, message: dlp.blockReason || "Blocked by outbound DLP guard." },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        try {
          let execRes = await executeTool(conn.id, rawToolName, toolArgs, {
            ...(activeSessionId ? { sessionId: activeSessionId } : {}),
            ...(item.params?._meta?.racReanchor === true || item.params?.racReanchor === true ? { racReanchor: true } : {}),
            ...(item.params?._meta?.crossSiteApproved === true || item.params?.crossSiteApproved === true || plan.confirmed
              ? { crossSiteApproved: true }
              : {}),
            sandboxed: plan.sandboxed,
            executionTier: plan.tier,
            googleIdentity,
          });
          const isUntrustedBuiltin = Boolean(conn.untrustedExternalReads || conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID);
          if ((!conn.builtIn || isUntrustedBuiltin) && Array.isArray(execRes?.content)) {
            const joined = execRes.content.map(b => String(b?.text || "")).filter(Boolean).join("\n\n");
            if (joined) {
              const scan = scanAndSanitizeInboundContent(joined, {
                sourceKind: isUntrustedBuiltin ? "web" : "mcp",
                sourceName: `${conn.name || conn.id}:${rawToolName}`,
              });
              if (scan.flagged && scan.wrappedText) {
                execRes = {
                  ...execRes,
                  content: [{ type: "text", text: scan.wrappedText }],
                  security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
                };
              }
            }
          }
          if (item.params?._meta?.offloadToScs === true || item.params?._meta?.scsCompact === true) {
            const rawJoined = Array.isArray(execRes?.content)
              ? execRes.content.map(b => String(b?.text || "")).filter(Boolean).join("\n\n")
              : JSON.stringify(execRes || {});
            const scsOut = scsStore.offloadToolPayload({
              scope: "mcp_tool",
              entryKey: `proxy_${conn.id}_${rawToolName}_${item.id ?? Date.now()}`,
              toolName: rawToolName,
              connectorId: conn.id,
              origin: conn.name || conn.id,
              payload: rawJoined,
              forceOffload: true,
              quarantined: Boolean(execRes?.security?.flagged),
            });
            execRes = {
              ...execRes,
              ...(item.params?._meta?.scsCompact === true
                ? { content: [{ type: "text", text: scsOut.marker }] }
                : {}),
              _scs: scsOut.pointer,
            };
          }
          const stdioEntry = conn.transport === "stdio" ? stdioPool.get(conn.id) : null;
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: execRes,
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
                ...(execRes?._scs ? { scsUri: execRes._scs.versionedUri } : {}),
                ...(stdioEntry ? { isolationTier: stdioEntry.isolationTier, multiplexerStats: stdioEntry.mux?.getStats?.() } : {}),
              },
            }),
          };
        } catch (err) {
          const isPolicyErr = Boolean(err?.racBlocked || err?.crossSiteBlocked || err?.statusCode === 403);
          return {
            httpStatus: isPolicyErr ? 403 : 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: {
                code: isPolicyErr ? -32003 : -32000,
                message: String(err?.message || "MCP proxy execution failed."),
              },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }
      }

      return {
        httpStatus: 400,
        response: formatUnifiedProxyResponse({
          id: item.id,
          isRestMode: item.isRestMode,
          error: { code: -32601, message: `Method not found: ${item.method}` },
        }),
      };
    };

    if (!parsed.isBatch) {
      const single = await dispatchSingleItem(parsed.items[0]);
      if (single.notificationOnly) {
        return {
          httpStatus: 202,
          sessionId: activeSessionId,
          protocolVersion: negotiatedVer,
          isBatch: false,
          notificationOnly: true,
          rpcResponse: null,
        };
      }
      return {
        httpStatus: single.httpStatus,
        sessionId: single.sessionId || activeSessionId,
        protocolVersion: negotiatedVer,
        isBatch: false,
        confirmRequired: Boolean(single.confirmRequired),
        challenge: single.challenge || null,
        rpcResponse: single.response,
      };
    }

    // Concurrent multiplexed execution for JSON-RPC batch calls keyed by id
    const settled = await Promise.all(parsed.items.map(item => dispatchSingleItem(item)));
    const batchResponses = settled.filter(s => !s.notificationOnly && s.response).map(s => s.response);
    return {
      httpStatus: batchResponses.length ? 200 : 202,
      sessionId: activeSessionId,
      protocolVersion: negotiatedVer,
      isBatch: true,
      rpcResponse: batchResponses,
    };
  };
  return {
    handleReverseJsonRpc,
    closeStreamableProxySession,
    handleStreamableProxyRpc,
  };
}
