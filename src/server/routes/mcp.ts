import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_CSP,
  applyDeclarativeUiAction,
  canRenderMcpAppsUi,
  compileMcpWebSurfaceTools,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
  isStudyArtifactUri,
  renderMcpUiResourceToSrcdoc,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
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

interface StudyMcpRegistryBridge {
  listStudyArtifacts?: () => Array<JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord }>;
  getStudyArtifact?: (idOrUri: string) => (JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord }) | null;
  createStudyArtifact?: (input: JsonRecord) => {
    artifact: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
    resourceUri: string;
    mimeType: string;
    _meta: JsonRecord;
  };
  patchStudyArtifactSchema?: (
    idOrUri: string,
    ops: unknown,
    opts?: { baseVersion?: number; reason?: string }
  ) => {
    ok: boolean;
    error?: string;
    validationErrors?: string[];
    prevVersion?: number;
    version?: number;
    changedPaths?: string[];
    historyEntry?: JsonRecord;
    resourceUri?: string;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  handleStudyArtifactBridgeEvent?: (
    idOrUri: string,
    eventType: string,
    payload: JsonRecord
  ) => {
    ok: boolean;
    error?: string;
    eventType?: string;
    toolName?: string;
    resourceUri?: string;
    summary?: string;
    hint?: string;
    grade?: JsonRecord;
    state?: JsonRecord;
    artifact?: JsonRecord;
  };
  getStudyArtifactEvents?: (idOrUri?: string) => Array<JsonRecord>;
}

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
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const activeSurfaces = getWorkspaceSurfacesWithState(tenant.workspaceId);
    const compiledFull = compileMcpWebSurfaceTools(activeSurfaces);
    const compiledCompact = compileMcpWebSurfaceTools(activeSurfaces, { forceCompactIndex: true });
    const studyArtifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const studyEvents = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaces: activeSurfaces,
      studyArtifacts,
      studyEvents: studyEvents.slice(0, 20),
      compiledFull,
      compiledCompact,
      connectorApps: buildConnectorMcpAppsList(wsMcp.listPublic() as McpConnectorLike[]),
    });
  });

  app.get('/api/mcp/apps/study/artifacts', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const artifactId = String(req.query.artifactId || '').trim();
    const artifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents(artifactId) : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      artifacts,
      events,
    });
  });

  app.post('/api/mcp/apps/study/create', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study artifact creation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.createStudyArtifact !== 'function') {
      return res.status(501).json({ error: 'Study artifact registry unavailable.' });
    }
    const body = asRecord(req.body);
    const title = String(body.title || '').trim();
    if (!title) {
      return res.status(400).json({ error: 'Artifact title is required.' });
    }
    const created = studyReg.createStudyArtifact({
      ...body,
      title,
    });
    const bridgeNonce = crypto.randomBytes(12).toString('hex');
    const srcdoc = renderStudyArtifactHtml(created.artifact, { bridgeNonce });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.status(201).json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'create_study_artifact',
      resourceUri: created.resourceUri,
      mimeType: MCP_APP_HTML_MIME,
      _meta: created._meta,
      artifact: created.artifact,
      events: events.slice(0, 20),
      rendered: {
        uri: created.resourceUri,
        artifactId: created.artifact.id,
        title: created.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: created.artifact.state,
        _meta: created._meta,
        mcpApp: {
          isUiResource: true,
          allowed: true,
          code: 'LOCAL_STUDY_UI',
          reason: 'Study artifact ui:// resource ready for bidirectional JSON-RPC sandbox.',
        },
      },
    });
  });

  app.post('/api/mcp/apps/study/patch', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study artifact patch rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.patchStudyArtifactSchema !== 'function') {
      return res.status(501).json({ error: 'Study artifact patch engine unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const patchOps = body.patch ?? body.ops;
    const baseVersion = body.baseVersion !== undefined && Number.isFinite(Number(body.baseVersion))
      ? Number(body.baseVersion)
      : undefined;
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const patched = studyReg.patchStudyArtifactSchema(targetId, patchOps, { baseVersion, reason });
    if (!patched.ok || !patched.artifact) {
      const statusCode = /not found/i.test(String(patched.error || ''))
        ? 404
        : /version conflict/i.test(String(patched.error || ''))
          ? 409
          : 400;
      return res.status(statusCode).json({
        ok: false,
        error: patched.error || 'Failed patching study artifact schema.',
        ...(patched.validationErrors ? { validationErrors: patched.validationErrors } : {}),
      });
    }
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const srcdoc = renderStudyArtifactHtml(patched.artifact, { bridgeNonce });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'patch_artifact_schema',
      resourceUri: patched.resourceUri || patched.artifact.uri,
      prevVersion: patched.prevVersion,
      version: patched.version,
      changedPaths: patched.changedPaths,
      historyEntry: patched.historyEntry,
      artifact: patched.artifact,
      events: events.slice(0, 20),
      rendered: {
        uri: patched.artifact.uri,
        artifactId: patched.artifact.id,
        title: patched.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: patched.artifact.state,
        artifact: patched.artifact,
        _meta: patched.artifact._meta,
        mcpApp: {
          isUiResource: true,
          allowed: true,
          code: 'LOCAL_STUDY_UI',
          reason: 'Study artifact spec patched atomically.',
        },
      },
    });
  });

  app.post('/api/mcp/apps/study/bridge', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Cross-site MCP UI bridge request rejected.' },
      });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) {
      return res.status(tenant.status || 401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: tenant.error || 'Unauthorized' },
      });
    }
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const body = asRecord(req.body);
    const rpcId = typeof body.id === 'string' || typeof body.id === 'number' || body.id === null ? body.id : null;
    const nonce = String(body.bridgeNonce || asRecord(asRecord(body.params)._meta).bridgeNonce || '').trim();
    const checked = validateStudyBridgeJsonRpcMessage(body, nonce || 'server-bypass-guard');
    if (!checked.ok) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: checked.error || 'Invalid bridge JSON-RPC payload.' },
      });
    }
    if (checked.method !== 'ui/event' || !checked.eventType) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Unsupported study bridge method: ${checked.method}` },
      });
    }
    if (typeof studyReg.handleStudyArtifactBridgeEvent !== 'function') {
      return res.status(501).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32603, message: 'Study artifact bridge handler unavailable.' },
      });
    }
    const params = asRecord(checked.params);
    const targetUri = String(params.resourceUri || params.artifactId || '').trim();
    const payload = asRecord(params.payload);
    const outcome = studyReg.handleStudyArtifactBridgeEvent(targetUri, checked.eventType, payload);
    if (!outcome.ok) {
      return res.status(404).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: outcome.error || 'Failed handling study bridge event.' },
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: {
        ok: true,
        eventType: outcome.eventType,
        toolName: outcome.toolName,
        resourceUri: outcome.resourceUri,
        summary: outcome.summary,
        ...(outcome.hint ? { hint: outcome.hint } : {}),
        ...(outcome.grade ? { grade: outcome.grade } : {}),
        state: outcome.state,
        artifact: outcome.artifact,
        events: events.slice(0, 20),
      },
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
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const body = asRecord(req.body);
    const serverId = String(body.serverId || 'study-actions').trim() || 'study-actions';
    const rawUri = String(body.uri || body.surfaceId || 'ui://ai-kb/study-radar').trim();
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    try {
      if (isStudyArtifactUri(rawUri) && typeof studyReg.getStudyArtifact === 'function') {
        const artifact = studyReg.getStudyArtifact(rawUri);
        if (!artifact) {
          return res.status(404).json({ error: `Study artifact "${rawUri}" not found.` });
        }
        const srcdoc = renderStudyArtifactHtml(artifact, { bridgeNonce });
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          serverId,
          uri: artifact.uri,
          artifactId: artifact.id,
          title: artifact.title,
          kind: 'study_artifact',
          mimeType: MCP_APP_HTML_MIME,
          csp: MCP_STUDY_APPS_CSP,
          srcdoc,
          bridgeNonce,
          state: artifact.state,
          artifact,
          _meta: artifact._meta,
          mcpApp: {
            isUiResource: true,
            allowed: true,
            code: 'LOCAL_STUDY_UI',
            reason: 'Study artifact ui:// resource ready for bidirectional JSON-RPC sandbox.',
          },
        });
      }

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

