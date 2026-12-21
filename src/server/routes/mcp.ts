import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  applyDeclarativeUiAction,
  canRenderMcpAppsUi,
  compileMcpWebSurfaceTools,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
  renderMcpUiResourceToSrcdoc,
} from '../../../web/lib/mcp-protocol-core.mjs';
import type { ServerRuntimeContext } from '../types.js';
import {
  type JsonRecord,
  type McpConnectorLike,
  asRecord,
  createMcpSurfaceRegistry,
  toErrorMessage,
} from './mcp-route-helpers.js';
import { registerMcpOAuthRoutes } from './mcp-oauth-routes.js';
import { registerMcpBridgeRoutes } from './mcp-bridge-routes.js';
import { registerMcpGovernanceRoutes } from './mcp-governance-routes.js';
import { registerMcpRuntimeRoutes } from './mcp-runtime-routes.js';

export function registerMcpRoutes(app: Express, ctx: ServerRuntimeContext): void {
  const surfaces = createMcpSurfaceRegistry();
  const {
    getWorkspaceSurfaceStateMap,
    getWorkspaceSurfacesWithState,
    resolveDeclarativeSurface,
    buildConnectorMcpAppsList,
  } = surfaces;

  app.get('/api/mcp/apps/surfaces', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const activeSurfaces = getWorkspaceSurfacesWithState(tenant.workspaceId);
    const compiledFull = compileMcpWebSurfaceTools(activeSurfaces);
    const compiledCompact = compileMcpWebSurfaceTools(activeSurfaces, { forceCompactIndex: true });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaces: activeSurfaces,
      compiledFull,
      compiledCompact,
      connectorApps: buildConnectorMcpAppsList(wsMcp.listPublic() as McpConnectorLike[]),
    });
  });

  app.post('/api/mcp/apps/render', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP Apps UI render rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const serverId = String(body.serverId || 'study-actions').trim() || 'study-actions';
    const rawUri = String(body.uri || body.surfaceId || 'ui://ai-kb/study-radar').trim();
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    try {
      const matchedSurface = resolveDeclarativeSurface(rawUri);
      if (matchedSurface) {
        const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
        const liveState: JsonRecord = {
          ...(matchedSurface.defaultState || {}),
          ...(wsMap.get(matchedSurface.surfaceId) || {}),
          ...(body.stateOverride && typeof body.stateOverride === 'object' ? (body.stateOverride as JsonRecord) : {}),
        };
        const gate = canRenderMcpAppsUi(null, matchedSurface.uiUri);
        const rendered = renderMcpUiResourceToSrcdoc(matchedSurface, {
          bridgeNonce,
          initialState: liveState,
        });
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          serverId,
          surfaceId: matchedSurface.surfaceId,
          state: liveState,
          mcpApp: { isUiResource: true, ...gate },
          bridgeNonce,
          ...rendered,
        });
      }

      const conn = wsMcp.getConnector(serverId);
      if (!conn) {
        return res.status(404).json({ error: `MCP connector "${serverId}" not found.` });
      }
      const gate = canRenderMcpAppsUi(conn, rawUri);
      if (!gate.allowed) {
        return res.status(403).json({
          error: gate.reason,
          code: gate.code,
          mcpApp: { isUiResource: true, ...gate },
        });
      }
      const rawRes = await wsMcp.readResource(conn.id, rawUri);
      const rendered = renderMcpUiResourceToSrcdoc(rawRes, {
        uri: rawUri,
        bridgeNonce,
        initialState: body.stateOverride && typeof body.stateOverride === 'object' ? body.stateOverride : null,
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        serverId: conn.id,
        mcpApp: { isUiResource: isMcpUiResourceUri(rawUri) || isMcpAppsUiContent(rawRes), ...gate },
        bridgeNonce,
        rawResource: rawRes,
        ...rendered,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to render MCP Apps UI view.') });
    }
  });

  app.post('/api/mcp/apps/action', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP Apps UI action rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = asRecord(req.body);
    const surfaceId = String(body.surfaceId || body.uri || '').trim();
    const actionName = String(body.actionName || body.action || '').trim();
    const args = asRecord(body.args);
    const surface = resolveDeclarativeSurface(surfaceId);
    if (!surface) {
      return res.status(404).json({ error: `Declarative MCP-Web surface "${surfaceId}" not found.` });
    }
    const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
    const curState = wsMap.get(surface.surfaceId) || surface.defaultState || {};
    const outcome = applyDeclarativeUiAction(surface, actionName, args, curState);
    if (!outcome.ok) {
      return res.status(400).json({ ok: false, error: outcome.error || 'Invalid declarative UI action.' });
    }
    wsMap.set(surface.surfaceId, outcome.state);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const rendered = renderMcpUiResourceToSrcdoc(surface, {
      bridgeNonce,
      initialState: outcome.state,
    });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaceId: surface.surfaceId,
      uiUri: surface.uiUri,
      actionName: outcome.actionName,
      changedKeys: outcome.changedKeys,
      state: outcome.state,
      bridgeNonce,
      rendered,
    });
  });

  registerMcpOAuthRoutes(app, ctx);
  registerMcpBridgeRoutes(app, ctx);
  registerMcpGovernanceRoutes(app, ctx, surfaces);
  registerMcpRuntimeRoutes(app, ctx, surfaces);
}
