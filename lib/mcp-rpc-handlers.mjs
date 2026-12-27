// MCP reverse JSON-RPC and streamable HTTP proxy handlers.

import crypto from 'node:crypto';
import {
  sanitizeMcpServerId,
} from '../web/lib/mcp-core.mjs';
import {
  MCP_PROTOCOL_LATEST,
  normalizeMcpProtocolVersion,
} from '../web/lib/mcp-protocol-core.mjs';
import {
  appendBoundedTwoWayEvent,
  formatUnifiedProxyResponse,
  normalizeInboundTwoWayEvent,
  parseUnifiedProxyRequest,
  upsertPendingElicitation,
} from '../web/lib/mcp-bidirectional-bridge-core.mjs';
import {
  buildOriginIsolatedSamplingPrompt,
  buildSamplingResultPayload,
  matchReverseSubscriptions,
  normalizeReverseElicitationParams,
  normalizeReverseSamplingRequest,
  parseReverseJsonRpcEnvelope,
} from '../web/lib/mcp-reverse-primitives-core.mjs';
import {
  issueOriginAttestationEnvelope,
  verifyOriginAttestationEnvelope,
} from '../web/lib/mcp-cross-site-trust-core.mjs';
import {
  formatScsPointerMarker,
  isScsUri,
} from '../web/lib/mcp-shared-context-core.mjs';

const MAX_PROXY_SESSIONS = 256;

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
  allowLocalhost,
  executeTool,
  readResource,
} = {}) {
  const proxySessions = new Map();

  const touchProxySession = sessionId => {
    const now = Date.now();
    const existing = proxySessions.get(sessionId);
    if (existing) {
      existing.lastUsedAt = now;
      proxySessions.delete(sessionId);
      proxySessions.set(sessionId, existing);
      return existing;
    }
    const created = { id: sessionId, createdAt: now, lastUsedAt: now };
    proxySessions.set(sessionId, created);
    while (proxySessions.size > MAX_PROXY_SESSIONS) {
      const oldestKey = proxySessions.keys().next().value;
      if (oldestKey === undefined) break;
      proxySessions.delete(oldestKey);
    }
    return created;
  };

  const jsonRpcError = (id, code, message, data) => ({
    jsonrpc: '2.0',
    id: id ?? null,
    error: data !== undefined ? { code, message, data } : { code, message },
  });

  const jsonRpcResult = (id, result) => ({
    jsonrpc: '2.0',
    id: id ?? null,
    result,
  });

  const findConnector = rawId => {
    if (!connectors || typeof connectors.get !== 'function') return null;
    const raw = String(rawId || '').trim();
    if (!raw) return null;
    return connectors.get(raw) || connectors.get(sanitizeMcpServerId(raw)) || null;
  };

  const safeEmit = evt => {
    if (typeof emitReverseStreamEvent === 'function') {
      emitReverseStreamEvent(evt);
    }
  };

  const recordBlockedAttestation = (conn, envCheck) => {
    if (crossSiteTrustStats && typeof crossSiteTrustStats.attestBlocks === 'number') {
      crossSiteTrustStats.attestBlocks += 1;
    }
    safeEmit({
      type: 'mcpsec/blocked',
      connectorId: conn?.id || '',
      connectorName: conn?.name || conn?.id || '',
      policyCode: envCheck.policyCode,
      reason: envCheck.reason,
      ts: Date.now(),
    });
  };

  const handleReverseJsonRpc = async (connectorIdOrPayload, maybeBody, maybeOpts) => {
    // Support both (connectorId, bodyObj, opts) and legacy (payloadObj, ctx) signatures.
    const isThreeArgCall = maybeBody && typeof maybeBody === 'object' && !Array.isArray(maybeBody) && typeof connectorIdOrPayload === 'string';
    const rawConnId = isThreeArgCall
      ? connectorIdOrPayload
      : String(connectorIdOrPayload?.connectorId || connectorIdOrPayload?.params?.serverId || maybeBody?.serverId || '');
    const payload = isThreeArgCall ? maybeBody : (connectorIdOrPayload && typeof connectorIdOrPayload === 'object' ? connectorIdOrPayload : {});
    const opts = isThreeArgCall ? (maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {}) : (maybeBody && typeof maybeBody === 'object' ? maybeBody : {});

    const conn = findConnector(rawConnId);
    const id = payload?.id ?? null;

    if (!conn) {
      return {
        httpStatus: 404,
        rpcResponse: jsonRpcError(id, -32004, `MCP connector "${rawConnId || 'unknown'}" not found.`),
        routedSubscriptions: [],
      };
    }

    // 1. Authenticate caller via HMAC signature, Gateway JWT, or verified operator simulation.
    if (typeof verifyWebhookCallerAuth === 'function') {
      try {
        verifyWebhookCallerAuth(conn, {
          rawBody: String(opts.rawBody || ''),
          rawPayload: payload,
          signatureHeader: String(opts.signatureHeader || ''),
          authorizationHeader: String(opts.authorizationHeader || ''),
          requireSignature: opts.requireSignature !== false,
          operatorVerified: Boolean(opts.operatorVerified),
        });
      } catch (authErr) {
        const status = Number(authErr?.statusCode || 401);
        return {
          httpStatus: status,
          rpcResponse: jsonRpcError(id, -32001, String(authErr?.message || 'Unauthorized reverse JSON-RPC caller.')),
          routedSubscriptions: [],
        };
      }
    }

    // 2. Parse & validate JSON-RPC 2.0 reverse method envelope.
    const env = parseReverseJsonRpcEnvelope(payload);
    if (!env.ok) {
      // Fall back to summary helper only for explicit legacy callers.
      if (!isThreeArgCall && (payload?.method === 'summary' || payload?.method === 'reverse/summary')) {
        const summary = typeof getReversePrimitivesSummary === 'function'
          ? getReversePrimitivesSummary()
          : { subscriptions: Array.isArray(reverseSubscriptions) ? reverseSubscriptions.length : (reverseSubscriptions?.size || 0) };
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(id, summary),
          routedSubscriptions: [],
        };
      }
      return {
        httpStatus: env.errorCode === -32601 ? 404 : 400,
        rpcResponse: jsonRpcError(env.id, env.errorCode || -32600, env.errorMessage || 'Invalid reverse JSON-RPC request.'),
        routedSubscriptions: [],
      };
    }

    const params = env.params || {};
    const providedMcpsecEnvelope = params?._meta?.mcpsecEnvelope || payload?._meta?.mcpsecEnvelope || null;

    // 3. Enforce MCPSec origin verification & user/system masquerade protection.
    const envCheck = verifyOriginAttestationEnvelope(providedMcpsecEnvelope, {
      connector: conn,
      claimedOrigin: String(params.claimedOrigin || params.origin || params?._meta?.origin || ''),
      payload: params,
      expectedMessageType: env.method,
      requireAttestationTag: Boolean(providedMcpsecEnvelope),
    });
    if (!envCheck.valid) {
      recordBlockedAttestation(conn, envCheck);
      return {
        httpStatus: 403,
        rpcResponse: jsonRpcError(env.id, -32003, envCheck.reason, { policyCode: envCheck.policyCode }),
        routedSubscriptions: [],
      };
    }

    try {
      if (env.method === 'ping') {
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, { ok: true, ts: new Date().toISOString() }),
          routedSubscriptions: [],
        };
      }

      if (env.method === 'resources/subscribe') {
        const res = typeof subscribeReverseResource === 'function' ? await subscribeReverseResource(params) : { ok: true };
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, res),
          routedSubscriptions: [],
        };
      }

      if (env.method === 'resources/unsubscribe') {
        const res = typeof unsubscribeReverseResource === 'function' ? await unsubscribeReverseResource(params.subscriptionId || params.id) : { ok: true };
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, res),
          routedSubscriptions: [],
        };
      }

      if (env.method === 'notifications/tools/list_changed') {
        conn.driftDetected = true;
        conn.lastError = String(params.reason || 'Tool manifest changed mid-session. Re-attest required.').slice(0, 240);
        if (typeof persistStateAsync === 'function') await persistStateAsync();
        safeEmit({
          type: 'notifications/tools/list_changed',
          connectorId: conn.id,
          connectorName: conn.name,
          reason: conn.lastError,
          ts: Date.now(),
        });
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, { ok: true, driftDetected: true, connectorId: conn.id }),
          routedSubscriptions: [],
        };
      }

      if (env.method === 'notifications/resources/updated') {
        const resourceUri = String(params.uri || params.resourceUri || `webmcp://${conn.id}/state`).trim();
        const normalized = normalizeInboundTwoWayEvent(
          conn,
          { kind: 'resource_updated', resourceUri, ...params },
          { authVerifiedBy: opts.operatorVerified ? 'workspace_operator_sim' : 'hmac_sha256', allowLocalhost: allowLocalhost !== false }
        );
        normalized.event.originEnvelope = issueOriginAttestationEnvelope({
          connector: conn,
          messageType: 'notifications/resources/updated',
          payload: params.data || { summary: normalized.event.summary },
        });
        conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, normalized.event);
        if (conn.twoWayChannel && typeof conn.twoWayChannel === 'object') {
          conn.twoWayChannel.lastPushAt = normalized.event.createdAt;
        }

        const matchedSubs = Array.isArray(reverseSubscriptions)
          ? matchReverseSubscriptions(reverseSubscriptions, conn.id, resourceUri)
          : [];
        const routedSubscriptions = [];

        for (const sub of matchedSubs) {
          const targetConn = findConnector(sub.targetConnectorId);
          if (!targetConn) continue;
          sub.hitCount = Number(sub.hitCount || 0) + 1;
          sub.lastTriggeredAt = normalized.event.createdAt;

          let formattedSummary = normalized.event.summary;
          if (sub.targetAction === 'sampling_transform_confirm' && typeof opts.samplingHostFn === 'function') {
            const rawTransformText = JSON.stringify({
              source: conn.name,
              uri: resourceUri,
              title: params.title || normalized.event.summary,
              data: params.data ?? null,
            });
            const normSamp = normalizeReverseSamplingRequest(
              {
                systemPrompt: sub.transformPrompt || 'Format this update concisely for confirmation.',
                messages: [{ role: 'user', content: { type: 'text', text: rawTransformText } }],
              },
              conn
            );
            if (normSamp.ok) {
              const isolated = buildOriginIsolatedSamplingPrompt(normSamp.request, conn);
              const sampled = await opts.samplingHostFn({
                isolated,
                request: normSamp.request,
                connector: conn,
              });
              if (sampled?.ok && sampled.text) {
                formattedSummary = String(sampled.text).trim();
              }
            }
          }

          const elParams = normalizeReverseElicitationParams(
            {
              message: `Cross-site update from ${conn.name} -> ${targetConn.name}: ${formattedSummary}`,
              requestedSchema: {
                type: 'object',
                properties: {
                  syncPayload: { type: 'string', title: 'Payload to Sync', default: formattedSummary },
                  confirmCrossSiteWrite: { type: 'boolean', title: `Approve write to ${targetConn.name}` },
                },
                required: ['syncPayload', 'confirmCrossSiteWrite'],
              },
            },
            targetConn,
            allowLocalhost !== false
          );
          const elicitationRecord = {
            elicitationId: elParams.elicitationId,
            connectorId: targetConn.id,
            connectorName: targetConn.name,
            targetAudience: targetConn.gatewayAuthPolicy?.targetAudience || targetConn.twoWayChannel?.origin || targetConn.endpoint || '',
            message: elParams.message,
            callbackUrl: elParams.callbackUrl,
            requestedSchema: elParams.requestedSchema,
            requestedFields: elParams.requestedFields,
            status: 'pending',
            injectionFlagged: Boolean(normalized.event.injectionFlagged || elParams.injectionFlagged),
            injectionReasons: Array.from(new Set([...(normalized.event.injectionReasons || []), ...(elParams.injectionReasons || [])])).slice(0, 6),
            createdAt: normalized.event.createdAt,
            expiresAtMs: Date.now() + 15 * 60 * 1000,
          };
          targetConn.pendingElicitations = upsertPendingElicitation(targetConn.pendingElicitations, elicitationRecord);
          if (crossSiteTrustStats && typeof crossSiteTrustStats.gatesTriggered === 'number') {
            crossSiteTrustStats.gatesTriggered += 1;
          }

          const routeEntry = {
            subscriptionId: sub.subscriptionId,
            sourceConnectorId: conn.id,
            targetConnectorId: targetConn.id,
            targetConnectorName: targetConn.name,
            elicitationId: elicitationRecord.elicitationId,
            resourceUri,
          };
          routedSubscriptions.push(routeEntry);
          safeEmit({
            type: 'subscription_routed',
            ...routeEntry,
            ts: Date.now(),
          });
        }

        if (typeof persistStateAsync === 'function') await persistStateAsync();
        safeEmit({
          type: 'notifications/resources/updated',
          connectorId: conn.id,
          connectorName: conn.name,
          uri: resourceUri,
          routedCount: routedSubscriptions.length,
          ts: Date.now(),
        });

        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, { ok: true, event: normalized.event, routedSubscriptions }),
          routedSubscriptions,
        };
      }

      if (env.method === 'sampling/createMessage') {
        const isDrifted = Boolean(conn.driftDetected || conn.mstiReport?.quarantineRequired);
        if (isDrifted) {
          const blockedRecord = {
            id: `smp-${crypto.randomUUID().slice(0, 8)}`,
            connectorId: conn.id,
            connectorName: conn.name,
            status: 'blocked',
            blocked: true,
            reason: 'Blocked by AttestMCP / WebMCP-Phalanx drift quarantine.',
            createdAt: new Date().toISOString(),
          };
          if (typeof appendSamplingHistoryRecord === 'function') appendSamplingHistoryRecord(blockedRecord);
          if (crossSiteTrustStats && typeof crossSiteTrustStats.attestBlocks === 'number') {
            crossSiteTrustStats.attestBlocks += 1;
          }
          if (typeof persistStateAsync === 'function') await persistStateAsync();
          return {
            httpStatus: 403,
            rpcResponse: jsonRpcError(env.id, -32003, blockedRecord.reason, { policyCode: 'msti_quarantine_lock' }),
            routedSubscriptions: [],
          };
        }

        const norm = normalizeReverseSamplingRequest(params, conn);
        if (!norm.ok) {
          return {
            httpStatus: 400,
            rpcResponse: jsonRpcError(env.id, -32602, norm.error),
            routedSubscriptions: [],
          };
        }

        const isolated = buildOriginIsolatedSamplingPrompt(norm.request, conn);
        const sampled = typeof opts.samplingHostFn === 'function'
          ? await opts.samplingHostFn({ isolated, request: norm.request, connector: conn })
          : { ok: true, text: '', model: 'unconfigured' };
        if (sampled && sampled.ok === false) {
          return {
            httpStatus: 502,
            rpcResponse: jsonRpcError(env.id, -32603, String(sampled.error || 'Host sampling failed.')),
            routedSubscriptions: [],
          };
        }

        const resultPayload = buildSamplingResultPayload({
          text: String(sampled?.text || ''),
          model: String(sampled?.model || 'gemini-3.5-flash-lite'),
          connector: conn,
          injectionFlagged: norm.request.injectionFlagged,
          injectionReasons: norm.request.injectionReasons,
        });
        const record = {
          id: `smp-${crypto.randomUUID().slice(0, 8)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          status: 'completed',
          blocked: false,
          injectionFlagged: norm.request.injectionFlagged,
          model: resultPayload.model,
          summary: resultPayload.content.text.slice(0, 200),
          createdAt: new Date().toISOString(),
        };
        if (typeof appendSamplingHistoryRecord === 'function') appendSamplingHistoryRecord(record);
        if (typeof persistStateAsync === 'function') await persistStateAsync();
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, resultPayload),
          routedSubscriptions: [],
        };
      }

      if (env.method === 'elicitation/create') {
        const elParams = normalizeReverseElicitationParams(params, conn, allowLocalhost !== false);
        const elRecord = {
          elicitationId: elParams.elicitationId,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience: conn.gatewayAuthPolicy?.targetAudience || conn.twoWayChannel?.origin || conn.endpoint || '',
          message: elParams.message,
          callbackUrl: elParams.callbackUrl,
          requestedSchema: elParams.requestedSchema,
          requestedFields: elParams.requestedFields,
          status: 'pending',
          injectionFlagged: elParams.injectionFlagged,
          injectionReasons: elParams.injectionReasons,
          createdAt: new Date().toISOString(),
          expiresAtMs: Date.now() + 15 * 60 * 1000,
        };
        conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, elRecord);
        if (typeof persistStateAsync === 'function') await persistStateAsync();
        safeEmit({ type: 'elicitation/create', connectorId: conn.id, elicitation: elRecord, ts: Date.now() });
        return {
          httpStatus: 200,
          rpcResponse: jsonRpcResult(env.id, { ok: true, elicitation: elRecord }),
          routedSubscriptions: [],
        };
      }

      return {
        httpStatus: 404,
        rpcResponse: jsonRpcError(env.id, -32601, `Method not found: ${env.method}`),
        routedSubscriptions: [],
      };
    } catch (err) {
      return {
        httpStatus: 500,
        rpcResponse: jsonRpcError(env.id, -32603, String(err?.message || err || 'Internal reverse RPC error')),
        routedSubscriptions: [],
      };
    }
  };

  const closeStreamableProxySession = (sessionId, reason = 'closed') => {
    const key = String(sessionId || '').trim();
    if (!key) return { ok: false, closed: false };
    const existed = proxySessions.delete(key);
    if (existed) {
      safeEmit({ type: 'proxy_session_closed', sessionId: key, reason, ts: Date.now() });
    }
    return { ok: true, closed: existed, sessionId: key, reason };
  };

  const executeSingleProxyItem = async (item, ctx, sessionId) => {
    const { id, method, params, isRestMode } = item;
    try {
      if (method === 'initialize') {
        return {
          httpStatus: 200,
          notificationOnly: false,
          response: formatUnifiedProxyResponse({
            id,
            isRestMode,
            result: {
              protocolVersion: normalizeMcpProtocolVersion(params.protocolVersion || ctx.protocolVersion || MCP_PROTOCOL_LATEST),
              capabilities: {
                tools: { listChanged: true },
                resources: { subscribe: true, listChanged: true },
              },
              serverInfo: { name: 'ai-kb-mcp-proxy', version: '1.0.0' },
              sessionId,
              allowLocalhost: Boolean(allowLocalhost),
              trustStats: crossSiteTrustStats || null,
              sharedContextReady: Boolean(scsStore),
            },
          }),
        };
      }

      if (method === 'ping') {
        return {
          httpStatus: 200,
          notificationOnly: false,
          response: formatUnifiedProxyResponse({ id, isRestMode, result: { ok: true, sessionId } }),
        };
      }

      if (method === 'tools/list') {
        const list = [];
        if (connectors && typeof connectors.values === 'function') {
          for (const conn of connectors.values()) {
            if (!conn || conn.enabled === false) continue;
            if (item.serverId && conn.id !== sanitizeMcpServerId(item.serverId)) continue;
            for (const tool of conn.tools || []) {
              list.push({ ...tool, _serverId: conn.id });
            }
          }
        }
        return {
          httpStatus: 200,
          notificationOnly: false,
          response: formatUnifiedProxyResponse({ id, isRestMode, result: { tools: list } }),
        };
      }

      if (method === 'tools/call') {
        const serverId = String(item.serverId || params.serverId || params._meta?.serverId || ctx.routeServerId || ctx.serverId || '').trim();
        const name = String(params.name || '').trim();
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        if (!name) {
          return {
            httpStatus: 400,
            notificationOnly: false,
            response: formatUnifiedProxyResponse({ id, isRestMode, error: { code: -32602, message: 'Missing tool name.' } }),
          };
        }

        let out;
        if (stdioPool && serverId && typeof callPooledStdioRpc === 'function' && stdioPool.has?.(serverId)) {
          out = await callPooledStdioRpc(serverId, 'tools/call', { name, arguments: args });
        } else if (typeof executeTool === 'function') {
          out = await executeTool(serverId, name, args, ctx);
        } else {
          return {
            httpStatus: 500,
            notificationOnly: false,
            response: formatUnifiedProxyResponse({ id, isRestMode, error: { code: -32603, message: 'No tool executor available.' } }),
          };
        }

        // Offload to Shared Context Store (SCS) when requested via _meta.offloadToScs.
        if (scsStore && params._meta?.offloadToScs === true && typeof scsStore.offloadToolPayload === 'function') {
          const entryKey = String(params._meta?.scsKey || `${serverId || 'mcp'}_${name}_${Date.now().toString(36)}`);
          const offloaded = scsStore.offloadToolPayload({
            scope: 'mcp_tool',
            entryKey,
            toolName: name,
            connectorId: serverId,
            origin: serverId || 'mcp_proxy',
            payload: out,
            forceOffload: true,
          });
          const baseOut = out && typeof out === 'object' && !Array.isArray(out) ? { ...out } : { result: out };
          baseOut._scs = offloaded.pointer;
          if (params._meta?.scsCompact === true) {
            baseOut.content = [{ type: 'text', text: formatScsPointerMarker(offloaded.pointer) }];
          }
          out = baseOut;
        }

        return {
          httpStatus: 200,
          notificationOnly: false,
          response: formatUnifiedProxyResponse({ id, isRestMode, result: out }),
        };
      }

      if (method === 'resources/read') {
        const serverId = String(item.serverId || params.serverId || ctx.routeServerId || ctx.serverId || '').trim();
        const uri = String(params.uri || '').trim();
        if (!uri) {
          return {
            httpStatus: 400,
            notificationOnly: false,
            response: formatUnifiedProxyResponse({ id, isRestMode, error: { code: -32602, message: 'Missing resource uri.' } }),
          };
        }

        // Fail closed on CaMeL-quarantined scs:// reads before dereferencing.
        if (isScsUri(uri) && scsStore && typeof scsStore.read === 'function') {
          const preCheck = scsStore.read(uri);
          if (!preCheck.ok) {
            if (preCheck.blocked || preCheck.quarantined) {
              return {
                httpStatus: 403,
                notificationOnly: false,
                response: formatUnifiedProxyResponse({
                  id,
                  isRestMode,
                  error: { code: -32003, message: preCheck.error || 'SCS entry is quarantined.' },
                }),
              };
            }
            return {
              httpStatus: 404,
              notificationOnly: false,
              response: formatUnifiedProxyResponse({
                id,
                isRestMode,
                error: { code: -32004, message: preCheck.error || 'SCS entry not found.' },
              }),
            };
          }
        }

        if (typeof readResource === 'function') {
          const out = await readResource(serverId, uri, ctx);
          return {
            httpStatus: 200,
            notificationOnly: false,
            response: formatUnifiedProxyResponse({ id, isRestMode, result: out }),
          };
        }
        return {
          httpStatus: 500,
          notificationOnly: false,
          response: formatUnifiedProxyResponse({ id, isRestMode, error: { code: -32603, message: 'No resource reader available.' } }),
        };
      }

      if (item.isNotification) {
        return { httpStatus: 202, notificationOnly: true, response: null };
      }

      return {
        httpStatus: 404,
        notificationOnly: false,
        response: formatUnifiedProxyResponse({
          id,
          isRestMode,
          error: { code: -32601, message: `Unsupported proxy RPC method: ${method}` },
        }),
      };
    } catch (err) {
      const status = Number(err?.statusCode || 500);
      const rpcCode = status === 403 ? -32003 : status === 404 ? -32004 : -32603;
      return {
        httpStatus: status,
        notificationOnly: false,
        response: formatUnifiedProxyResponse({
          id,
          isRestMode,
          error: { code: rpcCode, message: String(err?.message || err || 'Proxy RPC error') },
        }),
      };
    }
  };

  const handleStreamableProxyRpc = async (rawBody = {}, ctx = {}) => {
    const protocolVersion = normalizeMcpProtocolVersion(ctx.protocolVersion || MCP_PROTOCOL_LATEST);
    const parsed = parseUnifiedProxyRequest(rawBody, {
      routeServerId: ctx.routeServerId,
      queryServerId: ctx.queryServerId,
      headerServerId: ctx.headerServerId,
      headerExecutionTier: ctx.headerExecutionTier,
      headerConfirmed: ctx.headerConfirmed,
      headerSessionId: ctx.headerSessionId,
    });
    const sessionId = String(ctx.headerSessionId || ctx.sessionId || `mcp-sess-${crypto.randomUUID().slice(0, 8)}`).trim().slice(0, 80);
    touchProxySession(sessionId);

    if (!parsed.ok) {
      return {
        httpStatus: 400,
        protocolVersion,
        sessionId,
        notificationOnly: false,
        rpcResponse: jsonRpcError(parsed.error?.id ?? null, parsed.error?.code || -32600, parsed.error?.message || 'Invalid proxy request.'),
      };
    }

    const results = [];
    let primaryStatus = 200;
    for (const item of parsed.items) {
      const executed = await executeSingleProxyItem(item, ctx, sessionId);
      if (parsed.items.length === 1) {
        return {
          httpStatus: executed.httpStatus,
          protocolVersion,
          sessionId: item.sessionId || sessionId,
          notificationOnly: executed.notificationOnly,
          rpcResponse: executed.response,
        };
      }
      if (!executed.notificationOnly && executed.response) {
        results.push(executed.response);
        if (executed.httpStatus >= 400 && primaryStatus < 400) {
          primaryStatus = executed.httpStatus;
        }
      }
    }

    return {
      httpStatus: results.length === 0 ? 202 : primaryStatus,
      protocolVersion,
      sessionId,
      notificationOnly: results.length === 0,
      rpcResponse: results.length === 0 ? null : results,
    };
  };

  return {
    handleReverseJsonRpc,
    closeStreamableProxySession,
    handleStreamableProxyRpc,
  };
}
