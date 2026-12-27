import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  buildExpressOpenApiSpec,
  deriveDefaultMcpPrompts,
  deriveMcpToolsFromExpressRoutes,
  introspectExpressAppRoutes,
  resolveMcpPromptGet,
} from '../../../web/lib/mcp-core.mjs';
import {
  DEFAULT_MCP_WEB_SURFACES,
  MCP_APP_HTML_MIME,
  MCP_APP_JSON_MIME,
  MCP_PROTOCOL_LATEST,
  isStudyArtifactUri,
  normalizeMcpProtocolVersion,
  renderStudyArtifactHtml,
} from '../../../web/lib/mcp-protocol-core.mjs';
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  buildRealtimeWebSearchResourcesListResult,
  buildRealtimeWebSearchToolsListResult,
} from '../../../web/lib/web-search-mcp-core.mjs';
import {
  inspectOutboundPayloadDlp,
  scanAndSanitizeInboundContent,
} from '../../../web/lib/security-core.mjs';
import { validateEditedToolArgs } from '../../../web/lib/duet-core.mjs';
import { normalizeProxyExecutionTier } from '../../../web/lib/mcp-bidirectional-bridge-core.mjs';
import type { ServerRuntimeContext } from '../types.js';
import {
  type ExpressRequestWithRawBody,
  type JsonRecord,
  type McpConnectorLike,
  type McpDeclarativeSurface,
  type McpSurfaceRegistry,
  type McpTenantAuthLike,
  asRecord,
  createSamplingHostFn,
  extractBaseOrigin,
  resolveWorkspaceGoogleIdentityAsync,
  toErrorMessage,
} from './mcp-route-helpers.js';

interface DerivedAutoMcpBinding {
  pathTemplate?: string;
  pathParams?: string[];
  method?: string;
  prunedFields?: string[];
}

interface DerivedAutoMcpTool {
  name: string;
  description?: string;
  annotations?: JsonRecord;
  inputSchema?: JsonRecord;
  _automcp: DerivedAutoMcpBinding;
}

interface DerivedPromptItem {
  name: string;
  template?: unknown;
  [key: string]: unknown;
}

interface TextContentBlock {
  text?: string;
}

export function registerMcpRuntimeRoutes(
  app: Express,
  ctx: ServerRuntimeContext,
  surfaces: McpSurfaceRegistry
): void {
  const { getWorkspaceSurfaceStateMap, resolveDeclarativeSurface } = surfaces;

  app.post('/api/mcp/web-search', async (req: Request, res: Response) => {
    if (req.headers.origin) {
      const originCheck = ctx.verifyExpressSameOrigin(req);
      if (!originCheck.ok) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Cross-site MCP request rejected.' },
        });
      }
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) {
      return res.status(tenant.status || 401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: tenant.error || 'Unauthorized' },
      });
    }

    const msg = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as JsonRecord) : null;
    if (!msg || typeof msg.method !== 'string' || !msg.method.trim()) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: (msg?.id as string | number | null | undefined) ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      });
    }

    const rpcId = msg.id !== undefined ? msg.id : null;
    const method = msg.method.trim();
    const params = asRecord(msg.params);
    const headerVer = String(req.headers['mcp-protocol-version'] || '').trim();
    const negotiatedVer = normalizeMcpProtocolVersion(
      String(params.protocolVersion || headerVer || MCP_PROTOCOL_LATEST),
      MCP_PROTOCOL_LATEST
    );
    res.setHeader('MCP-Protocol-Version', negotiatedVer);

    const existingSid = String(req.headers['mcp-session-id'] || '').trim();
    if (existingSid) {
      res.setHeader('Mcp-Session-Id', existingSid);
    }

    if (method === 'notifications/initialized' || (rpcId === null && method.startsWith('notifications/'))) {
      return res.status(202).end();
    }

    if (method === 'ping') {
      return res.json({ jsonrpc: '2.0', id: rpcId, result: {} });
    }

    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const conn = wsMcp.getConnector(BUILTIN_WEB_SEARCH_CONNECTOR_ID) as
      | (McpConnectorLike & { prompts?: unknown[] })
      | null;

    if (method === 'initialize') {
      const sessionId = existingSid || `ws_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      res.setHeader('Mcp-Session-Id', sessionId);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: negotiatedVer,
          capabilities: {
            tools: {},
            resources: {},
            prompts: { listChanged: true },
            ...(negotiatedVer === MCP_PROTOCOL_LATEST ? { stateless: true } : {}),
          },
          serverInfo: {
            name: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
            title: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
            version: '1.0.0',
          },
        },
      });
    }

    if (method === 'tools/list') {
      const enabled = conn ? conn.enabled !== false : true;
      const tools = enabled
        ? (Array.isArray(conn?.tools) && conn.tools.length ? conn.tools : REALTIME_WEB_SEARCH_TOOLS)
        : [];
      const result = buildRealtimeWebSearchToolsListResult({
        tools,
        enabled,
        manifestDigest: conn?.attestedDigest || '',
      });
      res.setHeader('Cache-Control', `private, max-age=${Math.max(1, Math.round(result.ttlMs / 1000))}`);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result,
      });
    }

    if (method === 'resources/list') {
      const resources = Array.isArray(conn?.resources) && conn.resources.length
        ? conn.resources
        : REALTIME_WEB_SEARCH_RESOURCES;
      const result = buildRealtimeWebSearchResourcesListResult({
        resources,
        manifestDigest: conn?.attestedDigest || '',
      });
      res.setHeader('Cache-Control', `private, max-age=${Math.max(1, Math.round(result.ttlMs / 1000))}`);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result,
      });
    }

    if (method === 'resources/read') {
      try {
        const uri = String(params.uri || '').trim();
        const readResult = await wsMcp.readResource(BUILTIN_WEB_SEARCH_CONNECTOR_ID, uri);
        return res.json({ jsonrpc: '2.0', id: rpcId, result: readResult });
      } catch (err: unknown) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: toErrorMessage(err, 'Failed to read MCP resource.') },
        });
      }
    }

    if (method === 'prompts/list') {
      const rawPrompts = deriveDefaultMcpPrompts({
        serverId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
        serverName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
        tools: conn?.tools || REALTIME_WEB_SEARCH_TOOLS,
        resources: conn?.resources || REALTIME_WEB_SEARCH_RESOURCES,
        customPrompts: conn?.prompts || [],
        source: 'automcp_builtin',
      }) as unknown as DerivedPromptItem[];
      const prompts = rawPrompts.map(({ template: _tpl, ...pubPrompt }) => pubPrompt);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { prompts },
      });
    }

    if (method === 'prompts/get') {
      const prompts = deriveDefaultMcpPrompts({
        serverId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
        serverName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
        tools: conn?.tools || REALTIME_WEB_SEARCH_TOOLS,
        resources: conn?.resources || REALTIME_WEB_SEARCH_RESOURCES,
        customPrompts: conn?.prompts || [],
        source: 'automcp_builtin',
      });
      const resolved = resolveMcpPromptGet({
        name: String(params.name || '').trim(),
        arguments: asRecord(params.arguments),
        prompts,
        serverName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
      });
      if (!resolved.ok) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: resolved.errorCode || -32602, message: resolved.error || 'Invalid prompt request.' },
        });
      }
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: resolved.result,
      });
    }

    if (method === 'tools/call') {
      if (conn && conn.enabled === false) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32002, message: `${BUILTIN_WEB_SEARCH_CONNECTOR_NAME} is currently paused in this workspace.` },
        });
      }
      const toolName = String(params.name || '').trim();
      const toolMeta = REALTIME_WEB_SEARCH_TOOLS.find((t: { name?: string }) => t.name === toolName);
      if (!toolMeta) {
        return res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });
      }
      let cleanArgs = asRecord(params.arguments);
      if (toolMeta.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: checked.error || 'Invalid tool arguments.' },
          });
        }
        cleanArgs = asRecord(checked.args);
      }
      const dlp = inspectOutboundPayloadDlp(`mcp__${BUILTIN_WEB_SEARCH_CONNECTOR_ID}__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: dlp.blockReason || 'Blocked by outbound DLP guard.' },
        });
      }
      try {
        const hdrTavily = String(req.headers['x-tavily-api-key'] || '').replace(/[\r\n]/g, '').trim().slice(0, 256);
        const hdrExa = String(req.headers['x-exa-api-key'] || '').replace(/[\r\n]/g, '').trim().slice(0, 256);
        const rawRes = await wsMcp.executeTool(BUILTIN_WEB_SEARCH_CONNECTOR_ID, toolName, cleanArgs, {
          ...(existingSid ? { sessionId: existingSid.slice(0, 80) } : {}),
          ...(hdrTavily ? { tavilyApiKey: hdrTavily } : {}),
          ...(hdrExa ? { exaApiKey: hdrExa } : {}),
        });
        const blocks = Array.isArray(rawRes?.content) ? (rawRes.content as TextContentBlock[]) : [];
        const firstText = blocks.map(b => String(b?.text || '')).filter(Boolean).join('\n\n');
        if (firstText) {
          const scan = scanAndSanitizeInboundContent(firstText, {
            sourceKind: 'web',
            sourceName: `${BUILTIN_WEB_SEARCH_CONNECTOR_ID}:${toolName}`,
          });
          if (scan.flagged && scan.wrappedText) {
            return res.json({
              jsonrpc: '2.0',
              id: rpcId,
              result: {
                ...rawRes,
                content: [{ type: 'text', text: scan.wrappedText }],
                security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
              },
            });
          }
        }
        return res.json({ jsonrpc: '2.0', id: rpcId, result: rawRes });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'racBlocked' in err && (err as { racBlocked?: boolean }).racBlocked) {
          return res.status(403).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: toErrorMessage(err, 'Blocked by RAC workflow-lineage guard.') },
          });
        }
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32000, message: toErrorMessage(err, 'Real-time web search execution failed.') },
        });
      }
    }

    return res.status(400).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  });

  app.get('/api/mcp/web-search', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).json({
      ok: false,
      endpoint: '/api/mcp/web-search',
      protocolVersion: MCP_PROTOCOL_LATEST,
      message: 'Use POST with application/json JSON-RPC 2.0 payloads for Streamable HTTP MCP.',
    });
  });

  app.delete('/api/mcp/web-search', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    return res.json({ ok: true, closed: true });
  });

  // Unified LLM-Agnostic Streamable HTTP / REST Proxy (arXiv:2504.08999 — Step 1)
  const handleUnifiedStreamableProxyPost = async (req: Request, res: Response) => {
    const sigHeader = String(req.headers['x-mcp-signature-256'] || req.headers['x-hub-signature-256'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const hasCryptoCredential = Boolean(sigHeader || /^Bearer\s+aikb_gw1\./i.test(authHeader));
    const baseOrigin = extractBaseOrigin(req);

    let workspaceId = String(req.query.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'default';
    let tenantForAuth: McpTenantAuthLike = { workspaceId };

    if (!hasCryptoCredential) {
      if (req.headers.origin) {
        const originCheck = ctx.verifyExpressSameOrigin(req);
        if (!originCheck.ok) {
          return res.status(403).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: 'Cross-site MCP proxy request rejected.' },
          });
        }
      }
      const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) {
        return res.status(tenant.status || 401).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: tenant.error || 'Unauthorized' },
        });
      }
      workspaceId = tenant.workspaceId;
      tenantForAuth = tenant;
    }

    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(workspaceId);
    const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenantForAuth, ctx).catch(() => ({ authenticated: false }));
    const samplingHostFn = createSamplingHostFn(workspaceId, ctx, res);
    const rawReq = req as ExpressRequestWithRawBody;

    try {
      const out = await wsMcp.handleStreamableProxyRpc(req.body, {
        routeServerId: String(req.params.id || ''),
        queryServerId: String(req.query?.serverId || ''),
        headerServerId: String(req.headers['x-mcp-server-id'] || ''),
        headerExecutionTier: String(req.headers['x-mcp-execution-tier'] || ''),
        headerConfirmed: String(req.headers['x-mcp-confirmed'] || '').toLowerCase() === 'true',
        headerSessionId: String(req.headers['mcp-session-id'] || ''),
        protocolVersion: String(req.headers['mcp-protocol-version'] || MCP_PROTOCOL_LATEST),
        rawBody: String(rawReq.rawBody || ''),
        signatureHeader: sigHeader,
        authorizationHeader: authHeader,
        requireSignature: hasCryptoCredential,
        operatorVerified: !hasCryptoCredential,
        samplingHostFn,
        googleIdentity,
        baseOrigin,
      });

      res.setHeader('MCP-Protocol-Version', out.protocolVersion || MCP_PROTOCOL_LATEST);
      if (out.sessionId) {
        res.setHeader('Mcp-Session-Id', out.sessionId);
      }
      if (out.notificationOnly) {
        return res.status(202).end();
      }
      return res.status(out.httpStatus || 200).json(out.rpcResponse);
    } catch (err: unknown) {
      return res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: toErrorMessage(err, 'Internal MCP Streamable Proxy error.') },
      });
    }
  };

  const handleUnifiedStreamableProxyGet = async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const accept = String(req.headers.accept || '').toLowerCase();

    if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      const routeId = String(req.params.id || req.query.serverId || '').trim();
      const sendEvent = (eventName: string, data: unknown) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {}
      };
      const unsub = wsMcp.subscribeReverseEvents((payload: { connectorId?: string } | null) => {
        if (routeId && payload?.connectorId && payload.connectorId !== routeId) return;
        sendEvent('mcp_proxy_event', payload);
      });
      sendEvent('hello', {
        ok: true,
        endpoint: routeId ? `/api/mcp/proxy/${routeId}` : '/api/mcp/proxy',
        protocolVersion: MCP_PROTOCOL_LATEST,
        executionTiers: ['direct', 'confirm', 'sandbox'],
        workspaceId: tenant.workspaceId,
        connectedAt: new Date().toISOString(),
      });
      const heartbeat = setInterval(() => {
        if (res.writableEnded) return;
        try {
          res.write(`: heartbeat ${Date.now()}\n\n`);
        } catch {}
      }, 20000);
      req.on('close', () => {
        clearInterval(heartbeat);
        unsub();
      });
      return undefined;
    }

    const connectors = wsMcp.listPublic() as McpConnectorLike[];
    const routeId = String(req.params.id || '').trim();
    const selected = routeId ? wsMcp.getConnector(routeId) : null;
    if (routeId && !selected) {
      return res.status(404).json({ ok: false, error: `MCP connector "${routeId}" not found.` });
    }
    return res.json({
      ok: true,
      endpoint: routeId ? `/api/mcp/proxy/${routeId}` : '/api/mcp/proxy',
      protocolVersion: MCP_PROTOCOL_LATEST,
      executionTiers: ['direct', 'confirm', 'sandbox'],
      connectors: selected ? [selected] : connectors.map(c => ({
        id: c.id,
        name: c.name,
        transport: c.transport,
        proxyExecutionTier: c.proxyExecutionTier || 'direct',
        enabled: c.enabled !== false,
        toolCount: Array.isArray(c.tools) ? c.tools.length : 0,
      })),
    });
  };

  const handleUnifiedStreamableProxyDelete = async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const sid = String(req.headers['mcp-session-id'] || '').trim();
    const closed = sid ? Boolean(wsMcp.closeStreamableProxySession?.(sid)) : true;
    return res.json({ ok: true, closed: true, sessionFound: closed });
  };

  app.post('/api/mcp/proxy', handleUnifiedStreamableProxyPost);
  app.post('/api/mcp/proxy/:id', handleUnifiedStreamableProxyPost);
  app.get('/api/mcp/proxy', handleUnifiedStreamableProxyGet);
  app.get('/api/mcp/proxy/:id', handleUnifiedStreamableProxyGet);
  app.delete('/api/mcp/proxy', handleUnifiedStreamableProxyDelete);
  app.delete('/api/mcp/proxy/:id', handleUnifiedStreamableProxyDelete);

  app.post('/api/mcp/stream', handleUnifiedStreamableProxyPost);
  app.post('/api/mcp/stream/:id', handleUnifiedStreamableProxyPost);
  app.get('/api/mcp/stream', handleUnifiedStreamableProxyGet);
  app.get('/api/mcp/stream/:id', handleUnifiedStreamableProxyGet);
  app.delete('/api/mcp/stream', handleUnifiedStreamableProxyDelete);
  app.delete('/api/mcp/stream/:id', handleUnifiedStreamableProxyDelete);

  // AutoMCP Outbound Express REST Server & OpenAPI Synthesis (arXiv:2507.16044 — Step 2)
  const buildAutoMcpCatalog = () => {
    const routes = introspectExpressAppRoutes(app);
    const derived = deriveMcpToolsFromExpressRoutes(routes) as {
      tools: DerivedAutoMcpTool[];
      stats: JsonRecord;
    };
    const prompts = deriveDefaultMcpPrompts({
      serverId: 'automcp-express',
      serverName: 'AI-KB Express AutoMCP',
      tools: derived.tools,
      source: 'automcp_express',
    }) as unknown as DerivedPromptItem[];
    return {
      routes,
      ...derived,
      prompts,
    };
  };

  app.get('/api/mcp/openapi.json', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
    const catalog = buildAutoMcpCatalog();
    const spec = buildExpressOpenApiSpec(catalog.tools, {
      serverUrl: host ? `${proto}://${host}` : 'http://localhost:3000',
    });
    return res.json(spec);
  });

  app.get('/api/mcp/auto/catalog', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const catalog = buildAutoMcpCatalog();
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      endpoint: '/api/mcp/auto',
      openApiUrl: '/api/mcp/openapi.json',
      stats: {
        ...catalog.stats,
        promptCount: catalog.prompts.length,
      },
      tools: catalog.tools.map(t => ({
        name: t.name,
        description: t.description,
        annotations: t.annotations,
        inputSchema: t.inputSchema,
        binding: t._automcp,
      })),
      prompts: catalog.prompts.map(({ template: _tpl, ...p }) => p),
    });
  });

  app.post('/api/mcp/auto/import-openapi', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site OpenAPI import rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const openApiSpec = body.openApiSpec ?? body.spec ?? body;
    try {
      const out = await wsMcp.upsertOpenApiConnector({
        id: String(body.id || '').trim(),
        name: String(body.name || '').trim(),
        openApiSpec,
        endpoint: String(body.endpoint || '').trim(),
        authToken: String(body.authToken || '').trim(),
        authHeaderName: String(body.authHeaderName || '').trim(),
        writePolicy: body.writePolicy === 'deny' ? 'deny' : 'ask',
        proxyExecutionTier: normalizeProxyExecutionTier(body.proxyExecutionTier, 'direct'),
      });
      return res.status(201).json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'OpenAPI import failed.') });
    }
  });

  const handleAutoMcpPost = async (req: Request, res: Response) => {
    if (req.headers.origin) {
      const originCheck = ctx.verifyExpressSameOrigin(req);
      if (!originCheck.ok) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Cross-site AutoMCP request rejected.' },
        });
      }
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) {
      return res.status(tenant.status || 401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: tenant.error || 'Unauthorized' },
      });
    }

    const msg = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as JsonRecord) : null;
    if (!msg || typeof msg.method !== 'string' || !msg.method.trim()) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: (msg?.id as string | number | null | undefined) ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      });
    }

    const rpcId = msg.id !== undefined ? msg.id : null;
    const method = msg.method.trim();
    const params = asRecord(msg.params);
    const namespace = String(req.params.namespace || '').trim().toLowerCase();
    const headerVer = String(req.headers['mcp-protocol-version'] || '').trim();
    const negotiatedVer = normalizeMcpProtocolVersion(
      String(params.protocolVersion || headerVer || MCP_PROTOCOL_LATEST),
      MCP_PROTOCOL_LATEST
    );
    res.setHeader('MCP-Protocol-Version', negotiatedVer);

    const existingSid = String(req.headers['mcp-session-id'] || '').trim();
    if (existingSid) res.setHeader('Mcp-Session-Id', existingSid);

    if (method === 'notifications/initialized' || (rpcId === null && method.startsWith('notifications/'))) {
      return res.status(202).end();
    }
    if (method === 'ping') {
      return res.json({ jsonrpc: '2.0', id: rpcId, result: { ok: true, automcp: true } });
    }

    const catalog = buildAutoMcpCatalog();
    const scopedTools = namespace
      ? catalog.tools.filter(t => String(t._automcp?.pathTemplate || '').toLowerCase().includes(`/${namespace}`))
      : catalog.tools;

    if (method === 'initialize') {
      const sid = existingSid || `automcp_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      res.setHeader('Mcp-Session-Id', sid);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: negotiatedVer,
          capabilities: {
            tools: { listChanged: true },
            resources: {},
            prompts: { listChanged: true },
            extensions: {
              'io.modelcontextprotocol/ui': {},
            },
            ...(negotiatedVer === MCP_PROTOCOL_LATEST ? { stateless: true } : {}),
          },
          serverInfo: {
            name: namespace ? `automcp-express-${namespace}` : 'automcp-express',
            title: namespace ? `AI-KB Express AutoMCP (${namespace})` : 'AI-KB Express AutoMCP Outbound Server',
            version: '1.0.0',
          },
        },
      });
    }

    if (method === 'tools/list') {
      const publicTools = scopedTools.map(({ _automcp: _meta, ...tool }) => tool);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          tools: publicTools,
          _meta: {
            source: 'automcp_express',
            stats: catalog.stats,
          },
        },
      });
    }

    if (method === 'resources/list') {
      const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
      const studyReg = wsMcp as unknown as {
        listStudyArtifacts?: () => Array<JsonRecord & { uri: string; title: string; description?: string; _meta?: JsonRecord }>;
      };
      const studyResources = (typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : []).map(a => ({
        uri: a.uri,
        name: a.title,
        description: String(a.description || ''),
        mimeType: MCP_APP_HTML_MIME,
        _meta: a._meta,
      }));
      const uiResources = (DEFAULT_MCP_WEB_SURFACES as unknown as McpDeclarativeSurface[]).map(s => ({
        uri: s.uiUri,
        name: s.title,
        description: s.description,
        mimeType: MCP_APP_JSON_MIME,
      }));
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          resources: [
            {
              uri: 'automcp://openapi.json',
              name: 'Express OpenAPI 3.1 Spec',
              description: 'Synthesized OpenAPI 3.1 schema derived from active Express routes.',
              mimeType: 'application/json',
            },
            {
              uri: 'automcp://catalog',
              name: 'AutoMCP Catalog & Pruning Stats',
              description: 'Derived REST-to-MCP bindings, pruned internal parameters, and repaired schemas.',
              mimeType: 'application/json',
            },
            ...uiResources,
            ...studyResources,
          ],
        },
      });
    }

    if (method === 'resources/read') {
      const uri = String(params.uri || '').trim();
      if (uri === 'automcp://openapi.json') {
        const spec = buildExpressOpenApiSpec(scopedTools, { serverUrl: 'http://localhost:3000' });
        return res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(spec, null, 2) }],
          },
        });
      }
      if (uri === 'automcp://catalog') {
        return res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  { stats: catalog.stats, bindings: scopedTools.map(t => t._automcp), prompts: catalog.prompts.length },
                  null,
                  2
                ),
              },
            ],
          },
        });
      }
      if (isStudyArtifactUri(uri)) {
        const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
        const studyReg = wsMcp as unknown as {
          getStudyArtifact?: (idOrUri: string) => (JsonRecord & { id: string; uri: string; title: string; _meta?: JsonRecord }) | null;
          inspectStudyArtifactSecurity?: (input?: JsonRecord) => JsonRecord & { blocked?: boolean; blockingCount?: number };
        };
        const studyArt = typeof studyReg.getStudyArtifact === 'function' ? studyReg.getStudyArtifact(uri) : null;
        if (studyArt) {
          const html = renderStudyArtifactHtml(studyArt as unknown as Parameters<typeof renderStudyArtifactHtml>[0]);
          const securityReport = typeof studyReg.inspectStudyArtifactSecurity === 'function'
            ? studyReg.inspectStudyArtifactSecurity({ artifactId: studyArt.id, probeHtml: html })
            : null;
          if (securityReport && securityReport.blocked) {
            return res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32003,
                message: `Study artifact "${studyArt.uri}" blocked by static sandbox security inspection (${Number(securityReport.blockingCount || 0)} finding(s)).`,
              },
            });
          }
          return res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              contents: [
                {
                  uri: studyArt.uri,
                  name: studyArt.title,
                  mimeType: MCP_APP_HTML_MIME,
                  text: html,
                  _meta: studyArt._meta,
                },
              ],
            },
          });
        }
      }
      const matchedUi = resolveDeclarativeSurface(uri);
      if (matchedUi) {
        const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
        const liveState = {
          ...(matchedUi.defaultState || {}),
          ...(wsMap.get(matchedUi.surfaceId) || {}),
        };
        return res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [
              {
                uri: matchedUi.uiUri,
                mimeType: MCP_APP_JSON_MIME,
                text: JSON.stringify({ ...matchedUi, state: liveState }, null, 2),
              },
            ],
          },
        });
      }
      return res.status(404).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: `Unknown AutoMCP resource URI: ${uri}` },
      });
    }

    if (method === 'prompts/list') {
      const publicPrompts = catalog.prompts.map(({ template: _tpl, ...p }) => p);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { prompts: publicPrompts },
      });
    }

    if (method === 'prompts/get') {
      const resolved = resolveMcpPromptGet({
        name: String(params.name || '').trim(),
        arguments: asRecord(params.arguments),
        serverName: 'AI-KB Express AutoMCP',
      });
      if (!resolved.ok) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: resolved.errorCode || -32602, message: resolved.error || 'Invalid prompt request.' },
        });
      }
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: resolved.result,
      });
    }

    if (method === 'tools/call') {
      const toolName = String(params.name || '').trim();
      const matched = scopedTools.find(t => t.name === toolName) || null;
      if (!matched) {
        return res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unknown AutoMCP tool: ${toolName}` },
        });
      }

      let cleanArgs = asRecord(params.arguments);
      if (matched.inputSchema) {
        const checked = validateEditedToolArgs(matched.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: checked.error || 'Invalid tool arguments.' },
          });
        }
        cleanArgs = asRecord(checked.args);
      }

      const dlp = inspectOutboundPayloadDlp(`automcp__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: dlp.blockReason || 'Blocked by outbound DLP guard.' },
        });
      }

      const binding = matched._automcp;
      let resolvedPath = String(binding.pathTemplate || '/');
      for (const pName of Array.isArray(binding.pathParams) ? binding.pathParams : []) {
        const val = cleanArgs[pName];
        if (val === undefined || val === null || String(val).trim() === '') {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: `Missing required path parameter "${pName}".` },
          });
        }
        resolvedPath = resolvedPath.replace(new RegExp(`:${pName}\\b`, 'g'), encodeURIComponent(String(val)));
      }

      const localPort = Number((req.socket as { localPort?: number } | undefined)?.localPort) || Number(process.env.PORT) || 3000;
      const targetUrl = new URL(`http://127.0.0.1:${localPort}${resolvedPath}`);
      const httpMethod = String(binding.method || 'GET').toUpperCase();
      if (httpMethod === 'GET' || httpMethod === 'DELETE') {
        for (const [k, v] of Object.entries(cleanArgs)) {
          if ((binding.pathParams || []).includes(k) || v === undefined || v === null) continue;
          targetUrl.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
        }
      }
      const bodyPayload =
        httpMethod === 'POST' || httpMethod === 'PUT' || httpMethod === 'PATCH'
          ? Object.fromEntries(
              Object.entries(cleanArgs).filter(([k]) => !(binding.pathParams || []).includes(k))
            )
          : null;

      const forwardHeaders: Record<string, string> = {
        Accept: 'application/json',
        Origin: `http://127.0.0.1:${localPort}`,
      };
      for (const hName of ['cookie', 'authorization', 'x-workspace-token', 'x-firebase-uid', 'x-firebase-email', 'x-firebase-token']) {
        const hv = req.headers[hName];
        if (typeof hv === 'string' && hv.trim()) forwardHeaders[hName] = hv;
      }
      if (bodyPayload) forwardHeaders['Content-Type'] = 'application/json';

      try {
        const upstreamResp = await fetch(targetUrl.toString(), {
          method: httpMethod,
          headers: forwardHeaders,
          ...(bodyPayload ? { body: JSON.stringify(bodyPayload) } : {}),
          signal: AbortSignal.timeout(10_000),
        });
        const rawText = await upstreamResp.text();
        const scan = rawText
          ? scanAndSanitizeInboundContent(rawText, { sourceKind: 'mcp', sourceName: `automcp:${toolName}` })
          : { flagged: false, wrappedText: '', risk: 'none', reasons: [] };
        const finalText = scan.flagged && scan.wrappedText ? scan.wrappedText : (rawText || `HTTP ${upstreamResp.status}`);
        return res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [{ type: 'text', text: finalText }],
            isError: !upstreamResp.ok,
            _meta: {
              automcp: true,
              httpMethod,
              path: targetUrl.pathname,
              httpStatus: upstreamResp.status,
              prunedFields: binding.prunedFields || [],
            },
          },
        });
      } catch (err: unknown) {
        return res.status(500).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32000, message: toErrorMessage(err, 'AutoMCP REST dispatch failed.') },
        });
      }
    }

    return res.status(400).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  };

  const handleAutoMcpGet = async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const catalog = buildAutoMcpCatalog();
    return res.json({
      ok: true,
      endpoint: '/api/mcp/auto',
      openApiUrl: '/api/mcp/openapi.json',
      protocolVersion: MCP_PROTOCOL_LATEST,
      capabilities: ['tools', 'resources', 'prompts'],
      stats: { ...catalog.stats, promptCount: catalog.prompts.length },
      message: 'Use POST with application/json JSON-RPC 2.0 payloads for AutoMCP Express outbound server.',
    });
  };

  const handleAutoMcpDelete = async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    return res.json({ ok: true, closed: true });
  };

  app.post('/api/mcp/auto', handleAutoMcpPost);
  app.post('/api/mcp/auto/:namespace', handleAutoMcpPost);
  app.get('/api/mcp/auto', handleAutoMcpGet);
  app.get('/api/mcp/auto/:namespace', handleAutoMcpGet);
  app.delete('/api/mcp/auto', handleAutoMcpDelete);
  app.delete('/api/mcp/auto/:namespace', handleAutoMcpDelete);
}
