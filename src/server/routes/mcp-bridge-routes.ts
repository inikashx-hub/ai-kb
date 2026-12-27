import type { Express, Request, Response } from 'express';
import type { ServerRuntimeContext } from '../types.js';
import {
  type ExpressRequestWithRawBody,
  type McpTenantAuthLike,
  asRecord,
  createSamplingHostFn,
  extractBaseOrigin,
  getErrorStatus,
  resolveWorkspaceGoogleIdentityAsync,
  toErrorMessage,
} from './mcp-route-helpers.js';

export function registerMcpBridgeRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/mcp/two-way/connect', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site Two-Way connector creation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const baseOrigin = extractBaseOrigin(req);
    try {
      const out = await wsMcp.connectTwoWaySite({
        id: String(body.id || ''),
        name: String(body.name || ''),
        originUrl: String(body.originUrl || body.url || ''),
        readPath: String(body.readPath || '/api/me'),
        writePath: String(body.writePath || '/api/reply'),
        callbackUrl: String(body.callbackUrl || ''),
        allowAutonomousAgent: Boolean(body.allowAutonomousAgent),
        manifest: body.manifest && typeof body.manifest === 'object' ? body.manifest : null,
        probeManifest: Boolean(body.probeManifest),
        rotateSecret: Boolean(body.rotateSecret),
      });
      const summary = wsMcp.getTwoWayBridgeSummary({ baseOrigin });
      return res.status(201).json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
        summary,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to connect Two-Way Website Bridge.') });
    }
  });

  app.get('/api/mcp/two-way/events', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const baseOrigin = extractBaseOrigin(req);
    const connectorId = typeof req.query.connectorId === 'string' ? req.query.connectorId : '';
    const summary = wsMcp.getTwoWayBridgeSummary({ baseOrigin, connectorId });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary,
    });
  });

  const handleTwoWayWebhookIngest = async (req: Request, res: Response) => {
    const connectorId = String(req.params.id || '').trim();
    if (!connectorId) {
      return res.status(400).json({ error: 'Connector ID is required.' });
    }
    const sigHeader = String(req.headers['x-mcp-signature-256'] || req.headers['x-hub-signature-256'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const hasCryptoCredential = Boolean(sigHeader || /^Bearer\s+aikb_gw1\./i.test(authHeader));
    const baseOrigin = extractBaseOrigin(req);
    const body = asRecord(req.body);

    let workspaceId = String(req.query.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'default';
    let operatorVerified = false;
    let requireSignature = true;

    if (!hasCryptoCredential) {
      const originCheck = ctx.verifyExpressSameOrigin(req);
      if (!originCheck.ok) {
        return res.status(401).json({ error: 'Missing webhook signature and cross-origin operator session.' });
      }
      const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) {
        return res.status(tenant.status || 401).json({ error: tenant.error || 'Unauthorized webhook ingress.' });
      }
      if (body.simulate === true) {
        workspaceId = tenant.workspaceId;
        operatorVerified = true;
        requireSignature = false;
      }
    }

    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(workspaceId);
    const rawReq = req as ExpressRequestWithRawBody;
    try {
      const out = await wsMcp.ingestTwoWayWebhookEvent(connectorId, body, {
        rawBody: String(rawReq.rawBody || ''),
        signatureHeader: sigHeader,
        authorizationHeader: authHeader,
        requireSignature,
        operatorVerified,
        baseOrigin,
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      const status = getErrorStatus(err, 400);
      return res.status(status).json({ error: toErrorMessage(err, 'Failed to ingest inbound Two-Way webhook event.') });
    }
  };

  app.post('/api/mcp/connectors/:id/events/ingest', handleTwoWayWebhookIngest);
  app.post('/api/mcp/two-way/webhook/:id', handleTwoWayWebhookIngest);

  app.post('/api/mcp/connectors/:id/elicitations/:elicitationId/respond', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site elicitation response rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const baseOrigin = extractBaseOrigin(req);
    try {
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const out = await wsMcp.resolveTwoWayElicitation(String(req.params.id || ''), String(req.params.elicitationId || ''), {
        action: String(body.action || 'accept'),
        content: body.content && typeof body.content === 'object' ? body.content : {},
        persona: String(body.persona || 'interactive_user'),
        googleIdentity,
        dispatchCallback: body.dispatchCallback !== false,
        baseOrigin,
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      const status = getErrorStatus(err, 400);
      return res.status(status).json({ error: toErrorMessage(err, 'Failed to resolve Two-Way elicitation request.') });
    }
  });

  app.post('/api/mcp/connectors/:id/webhook-secret/rotate', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site webhook secret rotation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const out = await wsMcp.rotateTwoWayWebhookSecret(String(req.params.id || ''));
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to rotate webhook secret.') });
    }
  });

  app.get('/api/mcp/reverse/overview', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const connectorId = typeof req.query.connectorId === 'string' ? req.query.connectorId : '';
    const summary = wsMcp.getReversePrimitivesSummary({ connectorId });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary,
    });
  });

  app.get('/api/mcp/reverse/stream', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const sendEvent = (eventName: string, data: unknown) => {
      if (res.writableEnded) return;
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    const unsub = wsMcp.subscribeReverseEvents((payload: unknown) => {
      sendEvent('mcp_reverse', payload);
    });

    sendEvent('hello', {
      ok: true,
      workspaceId: tenant.workspaceId,
      connectedAt: new Date().toISOString(),
      summary: wsMcp.getReversePrimitivesSummary(),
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
  });

  app.post('/api/mcp/reverse/subscriptions', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site resource subscription rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const out = await wsMcp.subscribeReverseResource(asRecord(req.body));
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to register reverse resource subscription.') });
    }
  });

  app.delete('/api/mcp/reverse/subscriptions/:subId', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site subscription removal rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const out = await wsMcp.unsubscribeReverseResource(String(req.params.subId || ''));
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to remove subscription.') });
    }
  });

  const handleReverseJsonRpcRoute = async (req: Request, res: Response) => {
    const sigHeader = String(req.headers['x-mcp-signature-256'] || req.headers['x-hub-signature-256'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const hasCryptoCredential = Boolean(sigHeader || /^Bearer\s+aikb_gw1\./i.test(authHeader));
    const baseOrigin = extractBaseOrigin(req);

    let workspaceId = String(req.query.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'default';
    let operatorVerified = false;
    let requireSignature = true;
    let tenantForAuth: McpTenantAuthLike = { workspaceId };
    const bodyObj = asRecord(req.body);

    if (!hasCryptoCredential) {
      const originCheck = ctx.verifyExpressSameOrigin(req);
      if (!originCheck.ok) {
        return res.status(401).json({ error: 'Missing HMAC/Gateway credential and cross-origin operator session.' });
      }
      const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) {
        return res.status(tenant.status || 401).json({ error: tenant.error || 'Unauthorized reverse JSON-RPC caller.' });
      }
      workspaceId = tenant.workspaceId;
      tenantForAuth = tenant;
      if (bodyObj.operatorSimulate === true) {
        operatorVerified = true;
        requireSignature = false;
      }
    }

    const routeConnectorId = String(req.params.id || bodyObj.connectorId || req.query.connectorId || '').trim();
    const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenantForAuth, ctx).catch(() => ({ authenticated: false }));
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(workspaceId);
    const samplingHostFn = createSamplingHostFn(workspaceId, ctx, res);
    const rawReq = req as ExpressRequestWithRawBody;

    try {
      const out = await wsMcp.handleReverseJsonRpc(routeConnectorId, { ...bodyObj }, {
        rawBody: String(rawReq.rawBody || ''),
        signatureHeader: sigHeader,
        authorizationHeader: authHeader,
        requireSignature,
        operatorVerified,
        samplingHostFn,
        googleIdentity,
        baseOrigin,
      });
      return res.status(out?.httpStatus || 200).json({
        ok: !out?.rpcResponse?.error,
        runtime: 'express',
        workspaceId,
        ...(out || {}),
      });
    } catch (err: unknown) {
      const status = getErrorStatus(err, 400);
      return res.status(status).json({
        ok: false,
        error: toErrorMessage(err, 'Reverse JSON-RPC request failed.'),
      });
    }
  };

  app.post('/api/mcp/reverse/rpc', handleReverseJsonRpcRoute);
  app.post('/api/mcp/connectors/:id/reverse/rpc', handleReverseJsonRpcRoute);

  app.get('/api/mcp/tasks', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : '';
    return res.json({
      ok: true,
      runtime: 'express',
      tasks: wsMcp.listAsyncTasks(serverId),
    });
  });

  app.post('/api/mcp/tasks/:taskId/cancel', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const task = await wsMcp.cancelAsyncTask(String(req.params.taskId || ''));
      return res.json({ ok: true, runtime: 'express', task });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to cancel async MCP task') });
    }
  });

  // Shared Context Store (Step 6: arXiv:2601.11595 — scs:// Pointers & Poll Deltas)
  app.get('/api/mcp/scs', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const scope = typeof req.query.scope === 'string' ? req.query.scope.trim() : '';
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary: wsMcp.getSharedContextSummary({ scope, limit }),
    });
  });

  app.post('/api/mcp/scs/read', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const uri = String(body.uri || '').trim();
    if (!uri) return res.status(400).json({ ok: false, error: 'uri is required.' });
    const out = wsMcp.readSharedContext(uri, {
      ...(body.jsonPath ? { jsonPath: String(body.jsonPath) } : {}),
      ...(body.startLine !== undefined ? { startLine: Number(body.startLine) } : {}),
      ...(body.endLine !== undefined ? { endLine: Number(body.endLine) } : {}),
      ...(body.fromRevision !== undefined ? { fromRevision: Number(body.fromRevision) } : {}),
      ...(body.offsetChars !== undefined ? { offsetChars: Number(body.offsetChars) } : {}),
      ...(body.maxChars !== undefined ? { maxChars: Number(body.maxChars) } : {}),
      allowQuarantined: false,
    });
    if (!out.ok) {
      return res.status(out.blocked ? 403 : 404).json({ ok: false, ...out });
    }
    return res.json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, result: out });
  });

  app.post('/api/mcp/scs/poll-demo', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site SCS simulation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const demo = await wsMcp.runSharedContextPollDemo({
        taskId: String(body.taskId || '').trim(),
        connectorId: String(body.connectorId || 'study-actions').trim(),
        toolName: String(body.toolName || 'async_corpus_reindex').trim(),
        payloadSize: Number(body.payloadSize || 1800),
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...demo,
        tasks: wsMcp.listAsyncTasks(),
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'SCS poll simulation failed.') });
    }
  });

  app.post('/api/mcp/scs/clear', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site SCS clear rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
    const out = wsMcp.clearSharedContext(scope);
    return res.json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, ...out });
  });
}
