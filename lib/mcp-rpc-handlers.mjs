// MCP reverse JSON-RPC and streamable HTTP proxy handlers.

import crypto from 'node:crypto';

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

  const handleReverseJsonRpc = async (payload = {}, ctx = {}) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const id = req.id ?? null;
    const method = String(req.method || '');
    const params = req.params && typeof req.params === 'object' ? req.params : {};

    if (!method) return jsonRpcError(id, -32600, 'Invalid JSON-RPC request: missing method.');

    try {
      if (ctx.requireAuth && typeof verifyWebhookCallerAuth === 'function') {
        const auth = await verifyWebhookCallerAuth(ctx.req || ctx);
        if (auth && auth.ok === false) {
          return jsonRpcError(id, -32001, auth.error || 'Unauthorized webhook caller.');
        }
      }

      if (method === 'ping') {
        return jsonRpcResult(id, { ok: true, ts: new Date().toISOString() });
      }
      if (method === 'resources/subscribe') {
        const res = subscribeReverseResource ? subscribeReverseResource(params) : { ok: true };
        if (typeof persistStateAsync === 'function') void persistStateAsync();
        return jsonRpcResult(id, res);
      }
      if (method === 'resources/unsubscribe') {
        const res = unsubscribeReverseResource ? unsubscribeReverseResource(params) : { ok: true };
        if (typeof persistStateAsync === 'function') void persistStateAsync();
        return jsonRpcResult(id, res);
      }
      if (method === 'notifications/resources/updated') {
        if (typeof emitReverseStreamEvent === 'function') {
          emitReverseStreamEvent({ type: 'resources/updated', params, ts: Date.now() });
        }
        return jsonRpcResult(id, { ok: true });
      }
      if (method === 'sampling/createMessage') {
        const record = {
          id: `smp-${crypto.randomUUID().slice(0, 8)}`,
          method,
          serverId: String(params.serverId || ctx.serverId || ''),
          createdAt: new Date().toISOString(),
          summary: String(params?.messages?.[0]?.content?.text || '').slice(0, 200),
          status: 'queued',
        };
        if (typeof appendSamplingHistoryRecord === 'function') appendSamplingHistoryRecord(record);
        return jsonRpcResult(id, { ok: true, queued: true, sampling: record });
      }
      if (method === 'summary' || method === 'reverse/summary') {
        return jsonRpcResult(
          id,
          typeof getReversePrimitivesSummary === 'function'
            ? getReversePrimitivesSummary()
            : { subscriptions: reverseSubscriptions?.size || 0 }
        );
      }
      return jsonRpcError(id, -32601, `Method not found: ${method}`);
    } catch (err) {
      return jsonRpcError(id, -32603, String(err?.message || err || 'Internal reverse RPC error'));
    }
  };

  const closeStreamableProxySession = (sessionId, reason = 'closed') => {
    const key = String(sessionId || '').trim();
    if (!key) return { ok: false, closed: false };
    const existed = proxySessions.delete(key);
    if (existed && typeof emitReverseStreamEvent === 'function') {
      emitReverseStreamEvent({ type: 'proxy_session_closed', sessionId: key, reason, ts: Date.now() });
    }
    return { ok: true, closed: existed, sessionId: key, reason };
  };

  const handleStreamableProxyRpc = async (payload = {}, ctx = {}) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const id = req.id ?? null;
    const method = String(req.method || '');
    const params = req.params && typeof req.params === 'object' ? req.params : {};
    const sessionId = String(ctx.sessionId || params.sessionId || `mcp-sess-${crypto.randomUUID().slice(0, 8)}`);

    if (!proxySessions.has(sessionId)) {
      proxySessions.set(sessionId, { id: sessionId, createdAt: Date.now(), lastUsedAt: Date.now() });
    } else {
      proxySessions.get(sessionId).lastUsedAt = Date.now();
    }

    try {
      if (method === 'initialize') {
        return jsonRpcResult(id, {
          protocolVersion: String(params.protocolVersion || '2025-03-26'),
          capabilities: {
            tools: { listChanged: true },
            resources: { subscribe: true, listChanged: true },
          },
          serverInfo: { name: 'ai-kb-mcp-proxy', version: '1.0.0' },
          sessionId,
          allowLocalhost: Boolean(allowLocalhost),
          trustStats: crossSiteTrustStats || null,
          sharedContextReady: Boolean(scsStore),
        });
      }
      if (method === 'ping') {
        return jsonRpcResult(id, { ok: true, sessionId });
      }
      if (method === 'tools/list') {
        const list = [];
        if (connectors && typeof connectors.values === 'function') {
          for (const conn of connectors.values()) {
            if (!conn || conn.enabled === false) continue;
            for (const tool of conn.tools || []) {
              list.push({ ...tool, _serverId: conn.id });
            }
          }
        }
        return jsonRpcResult(id, { tools: list });
      }
      if (method === 'tools/call') {
        const serverId = String(params.serverId || params._meta?.serverId || ctx.serverId || '');
        const name = String(params.name || '');
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        if (!name) return jsonRpcError(id, -32602, 'Missing tool name.');
        if (stdioPool && serverId && typeof callPooledStdioRpc === 'function' && stdioPool.has?.(serverId)) {
          const out = await callPooledStdioRpc(serverId, 'tools/call', { name, arguments: args });
          return jsonRpcResult(id, out);
        }
        if (typeof executeTool === 'function') {
          const out = await executeTool(serverId, name, args, ctx);
          return jsonRpcResult(id, out);
        }
        return jsonRpcError(id, -32603, 'No tool executor available.');
      }
      if (method === 'resources/read') {
        const serverId = String(params.serverId || ctx.serverId || '');
        const uri = String(params.uri || '');
        if (!uri) return jsonRpcError(id, -32602, 'Missing resource uri.');
        if (typeof readResource === 'function') {
          const out = await readResource(serverId, uri, ctx);
          return jsonRpcResult(id, out);
        }
        return jsonRpcError(id, -32603, 'No resource reader available.');
      }
      return jsonRpcError(id, -32601, `Unsupported proxy RPC method: ${method}`);
    } catch (err) {
      return jsonRpcError(id, -32603, String(err?.message || err || 'Proxy RPC error'));
    }
  };

  return {
    handleReverseJsonRpc,
    closeStreamableProxySession,
    handleStreamableProxyRpc,
  };
}
