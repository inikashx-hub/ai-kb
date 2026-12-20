import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  OAUTH_STATE_COOKIE_NAME,
  buildOAuthStateCookieOptions,
  buildProviderOAuthStartAsync,
  buildRemoteMcpOAuthStartAsync,
  discoverRemoteMcpOAuth,
  getGoogleWorkspaceOAuthStatus,
  getOAuthAppUrl,
  getOAuthRedirectUri,
  isAllowedOAuthMutationOrigin,
  probeProviderAccountMeta,
} from '../../../server-oauth-mcp.mjs';
import {
  auditMcpConnectorSecurity,
  buildExpressOpenApiSpec,
  classifyMcpToolAccess,
  deriveDefaultMcpPrompts,
  deriveMcpToolsFromExpressRoutes,
  formatMcpToolResultAsCitation,
  inspectMcpToolMetadata,
  introspectExpressAppRoutes,
  resolveMcpPromptGet,
} from '../../../web/lib/mcp-core.mjs';
import {
  DEFAULT_MCP_WEB_SURFACES,
  MCP_APP_JSON_MIME,
  MCP_PROTOCOL_LATEST,
  applyDeclarativeUiAction,
  canRenderMcpAppsUi,
  compileMcpWebSurfaceTools,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
  normalizeMcpProtocolVersion,
  renderMcpUiResourceToSrcdoc,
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
  buildCuratedConnectorId,
  buildCuratedDirectoryStatusList,
  getCuratedDirectorySpec,
  normalizeCuratedTokenInput,
} from '../../../web/lib/mcp-directory-core.mjs';
import {
  MCP_MARKETPLACE_CATALOG,
  MCP_MARKETPLACE_CATEGORIES,
  MCP_REGISTRY_DEFAULT_URL,
  buildClientMetadataDocument,
  mergeMcpMarketplaceWithRegistry,
  normalizeMcpRegistrySearchResponse,
  parseMcpRegistryServerEntry,
  validateRemoteOAuthUrl,
} from '../../../web/lib/mcp-oauth-dcr-core.mjs';
import { evaluateIntentBoundToolAuth, evaluateSafeMcpLookahead } from '../../../web/lib/security-core.mjs';
import { inspectOutboundPayloadDlp, scanAndSanitizeInboundContent } from '../../../web/lib/security-core.mjs';
import { validateEditedToolArgs } from '../../../web/lib/duet-core.mjs';
import { normalizeProxyExecutionTier } from '../../../web/lib/mcp-bidirectional-bridge-core.mjs';
import type { ServerRuntimeContext } from '../types.js';

const REGISTRY_CACHE = new Map<string, { ts: number; items: any[] }>();
const REGISTRY_CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchOfficialMcpRegistryItems(query = '', allowLocalhost = false): Promise<any[]> {
  const cleanQ = String(query || '').trim().slice(0, 120);
  const cacheKey = cleanQ.toLowerCase();
  const cached = REGISTRY_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < REGISTRY_CACHE_TTL_MS) {
    return cached.items;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3200);
  try {
    const url = new URL(MCP_REGISTRY_DEFAULT_URL);
    url.searchParams.set('limit', '36');
    if (cleanQ) url.searchParams.set('search', cleanQ);
    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!resp.ok) return cached?.items || [];
    const json = await resp.json().catch(() => null);
    if (!json) return cached?.items || [];
    const parsed = normalizeMcpRegistrySearchResponse(json, { allowLocalhost });
    if (REGISTRY_CACHE.size >= 40) {
      const oldestKey = REGISTRY_CACHE.keys().next().value;
      if (oldestKey !== undefined) REGISTRY_CACHE.delete(oldestKey);
    }
    REGISTRY_CACHE.set(cacheKey, { ts: Date.now(), items: parsed.items });
    return parsed.items;
  } catch {
    return cached?.items || [];
  } finally {
    clearTimeout(timer);
  }
}

async function resolveWorkspaceGoogleIdentityAsync(req: Request, tenant: any, ctx: ServerRuntimeContext) {
  const oauthMeta = getGoogleWorkspaceOAuthStatus(process.env);
  let user: any = null;
  try {
    if (tenant?.userId && ctx.localEdge?.authService?.getUserById) {
      user = await ctx.localEdge.authService.getUserById(tenant.userId);
    }
  } catch {}
  let vaultedTokens: Record<string, string> = {};
  try {
    const wsCtx =
      (await ctx.localEdge?.getWorkspaceContextAsync?.(tenant.workspaceId).catch(() => null)) ||
      ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) ||
      ctx.localEdge;
    if (wsCtx?.resolveVaultedTokensAsync && ctx.verifyExpressSameOrigin(req).ok) {
      vaultedTokens = (await wsCtx.resolveVaultedTokensAsync({})) || {};
    }
  } catch {}
  const firstToken = Object.values(vaultedTokens || {}).find(v => typeof v === 'string' && v.trim().length > 0) || '';
  const headerEmail = String(req.get?.('x-firebase-email') || '').trim();
  const userEmail = String(user?.email || headerEmail || '').trim();
  const hasToken = Boolean(firstToken);
  const authenticated = Boolean(
    hasToken ||
      (userEmail && !/^(default|anonymous|local)/i.test(String(tenant?.mode || ''))) ||
      user?.firebaseUid
  );
  return {
    authenticated,
    email: userEmail,
    subject: String(user?.firebaseUid || (authenticated ? tenant?.userId || '' : '')).slice(0, 128),
    displayName: String(user?.displayName || userEmail || '').slice(0, 120),
    provider: 'google',
    googleOfflineConfigured: Boolean(oauthMeta.configured),
    hasSubjectToken: hasToken,
    subjectToken: firstToken,
  };
}

export function registerMcpRoutes(app: Express, ctx: ServerRuntimeContext): void {
  const mcpWebSurfaceStatesByWorkspace = new Map<string, Map<string, Record<string, any>>>();

  const getWorkspaceSurfaceStateMap = (workspaceId: string) => {
    const key = String(workspaceId || 'default');
    let wsMap = mcpWebSurfaceStatesByWorkspace.get(key);
    if (!wsMap) {
      wsMap = new Map<string, Record<string, any>>();
      for (const s of DEFAULT_MCP_WEB_SURFACES) {
        wsMap.set(s.surfaceId, { ...(s.defaultState || {}) });
      }
      mcpWebSurfaceStatesByWorkspace.set(key, wsMap);
    }
    return wsMap;
  };

  const getWorkspaceSurfacesWithState = (workspaceId: string) => {
    const wsMap = getWorkspaceSurfaceStateMap(workspaceId);
    return DEFAULT_MCP_WEB_SURFACES.map((s: any) => ({
      ...s,
      state: { ...(s.defaultState || {}), ...(wsMap.get(s.surfaceId) || {}) },
    }));
  };

  const resolveDeclarativeSurface = (surfaceOrUri = '') => {
    const clean = String(surfaceOrUri || '').trim();
    if (!clean) return null;
    return DEFAULT_MCP_WEB_SURFACES.find((s: any) => s.surfaceId === clean || s.uiUri === clean) || null;
  };

  const buildConnectorMcpAppsList = (connectors: any[] = []) => {
    return (Array.isArray(connectors) ? connectors : [])
      .filter((c: any) => {
        const res = Array.isArray(c?.resources) ? c.resources : [];
        const hasUiRes = res.some((r: any) => isMcpUiResourceUri(r?.uri) || /html|mcp-app/i.test(String(r?.mimeType || '')));
        return Boolean(c?.protocolProfile?.extensions?.mcpAppsAdvertised || hasUiRes);
      })
      .map((c: any) => {
        const res = Array.isArray(c?.resources) ? c.resources : [];
        const gate = canRenderMcpAppsUi(c, res[0]?.uri || 'ui://connector/view');
        return {
          id: c.id,
          name: c.name || c.id,
          transport: c.transport,
          attested: Boolean(c.builtIn || c.attestedDigest),
          driftDetected: Boolean(c.driftDetected),
          mcpAppsAdvertised: Boolean(c.protocolProfile?.extensions?.mcpAppsAdvertised),
          mcpAppsOptIn: Boolean(c.protocolProfile?.extensions?.mcpAppsOptIn),
          renderGate: gate,
          uiResources: res.filter((r: any) => isMcpUiResourceUri(r?.uri) || /html|mcp-app/i.test(String(r?.mimeType || ''))),
        };
      });
  };

  app.get('/api/mcp/apps/surfaces', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const surfaces = getWorkspaceSurfacesWithState(tenant.workspaceId);
    const compiledFull = compileMcpWebSurfaceTools(surfaces);
    const compiledCompact = compileMcpWebSurfaceTools(surfaces, { forceCompactIndex: true });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaces,
      compiledFull,
      compiledCompact,
      connectorApps: buildConnectorMcpAppsList(wsMcp.listPublic()),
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const serverId = String(body.serverId || 'study-actions').trim() || 'study-actions';
    const rawUri = String(body.uri || body.surfaceId || 'ui://ai-kb/study-radar').trim();
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    try {
      const matchedSurface = resolveDeclarativeSurface(rawUri);
      if (matchedSurface) {
        const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
        const liveState = {
          ...(matchedSurface.defaultState || {}),
          ...(wsMap.get(matchedSurface.surfaceId) || {}),
          ...(body.stateOverride && typeof body.stateOverride === 'object' ? body.stateOverride : {}),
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to render MCP Apps UI view.') });
    }
  });

  app.post('/api/mcp/apps/action', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP Apps UI action rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const surfaceId = String(body.surfaceId || body.uri || '').trim();
    const actionName = String(body.actionName || body.action || '').trim();
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {};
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

  app.get('/api/mcp/directory', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const connectors = wsMcp.listPublic();
    const appUrl = getOAuthAppUrl(process.env);
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      callbackUrl: getOAuthRedirectUri(process.env, '/auth/callback'),
      providers: buildCuratedDirectoryStatusList({
        connectors,
        env: process.env,
        appUrl,
      }),
    });
  });

  app.get('/api/mcp/oauth/:providerId/url', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const providerId = String(req.params.providerId || '');
    try {
      const started = await buildProviderOAuthStartAsync(providerId, {
        env: process.env,
        workspaceId: tenant.workspaceId,
        coordinator: ctx.coordinator,
        tenantDb: ctx.tenantDb,
      });
      res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as any);
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        providerId: started.providerId,
        providerName: started.providerName,
        url: started.url,
        redirectUri: started.redirectUri,
      });
    } catch (err: any) {
      const msg = String(err?.message || 'OAuth URL generation failed');
      const status = /not configured/i.test(msg) ? 503 : 400;
      return res.status(status).json({
        error: msg,
        code: /not configured/i.test(msg) ? 'OAUTH_NOT_CONFIGURED' : 'OAUTH_START_ERROR',
      });
    }
  });

  app.get('/.well-known/oauth-client.json', (_req: Request, res: Response) => {
    const appUrl = getOAuthAppUrl(process.env);
    const redirectUri = getOAuthRedirectUri(process.env, '/auth/callback');
    return res.json(buildClientMetadataDocument({ appUrl, redirectUri }));
  });

  app.get('/api/mcp/marketplace', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const connectors = wsMcp.listPublic();
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const wantRegistry = req.query.includeRegistry !== '0' && process.env.DISABLE_REMOTE_MCP_REGISTRY !== '1';
    const registryItems = wantRegistry
      ? await fetchOfficialMcpRegistryItems(query, process.env.NODE_ENV !== 'production')
      : [];
    const items = mergeMcpMarketplaceWithRegistry({
      catalog: MCP_MARKETPLACE_CATALOG,
      registryItems,
      connectors,
      query,
      category,
    });
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      categories: MCP_MARKETPLACE_CATEGORIES,
      registryCount: registryItems.length,
      items,
    });
  });

  app.post('/api/mcp/registry/connect', async (req: Request, res: Response) => {
    const originCheck = isAllowedOAuthMutationOrigin(req, process.env);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP registry connect rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = req.body || {};
    const allowLocalhost = process.env.NODE_ENV !== 'production';
    const parsedEntry = body.serverJson ? parseMcpRegistryServerEntry(body.serverJson, { allowLocalhost }) : null;

    const name = String(parsedEntry?.name || body.name || body.providerId || '').trim().slice(0, 80);
    const providerId = String(parsedEntry?.providerId || body.providerId || '').trim();
    const transport = (parsedEntry?.transport || body.transport) === 'stdio' ? 'stdio' : 'streamable_http';
    const endpoint = String(parsedEntry?.endpoint || body.endpoint || '').trim();
    const command = String(parsedEntry?.command || body.command || '').trim();
    const args = Array.isArray(parsedEntry?.args) ? parsedEntry.args : Array.isArray(body.args) ? body.args : [];
    const authToken = String(body.authToken || '').trim();
    const writePolicy = body.writePolicy === 'deny' ? 'deny' : 'ask';
    const connectorId = String(parsedEntry?.connectorId || body.connectorId || '').trim();

    if (!name) {
      return res.status(400).json({ error: 'Connector name or server.json manifest is required.' });
    }

    if (transport === 'stdio') {
      try {
        const out = await wsMcp.upsertConnector({
          id: connectorId || undefined,
          providerId,
          name,
          transport: 'stdio',
          command,
          args,
          writePolicy,
        });
        return res.status(201).json({
          ok: true,
          action: out.discoveryError ? 'error' : 'connected',
          discoveryError: out.discoveryError || '',
          connector: out.connector,
          connectors: wsMcp.listPublic(),
        });
      } catch (err: any) {
        return res.status(400).json({ error: String(err?.message || 'Failed to launch local stdio MCP server.') });
      }
    }

    if (!endpoint) {
      return res.json({
        ok: true,
        action: 'needs_token',
        providerId: providerId || name.toLowerCase(),
        name,
        message: 'Provide an access token or OAuth connection to activate this connector.',
      });
    }

    const urlCheck = validateRemoteOAuthUrl(endpoint, { allowLocalhost });
    if (!urlCheck.ok) {
      return res.status(400).json({ error: urlCheck.error });
    }

    if (!authToken && body.oauthMode === 'oauth21_dcr') {
      try {
        const started = await buildRemoteMcpOAuthStartAsync({
          resourceUrl: urlCheck.url,
          serverName: name,
          scopes: Array.isArray(body.scopes) ? body.scopes : [],
          workspaceId: tenant.workspaceId,
          env: process.env,
          coordinator: ctx.coordinator,
          tenantDb: ctx.tenantDb,
          allowLocalhost,
        });
        res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as any);
        return res.json({
          ok: true,
          action: 'oauth_redirect',
          url: started.url,
          registrationMode: started.registrationMode,
          serverName: started.serverName,
        });
      } catch {
        // Fall through to direct streamable HTTP probe / token drawer fallback
      }
    }

    try {
      const out = await wsMcp.upsertConnector({
        id: connectorId || undefined,
        providerId,
        name,
        transport: 'streamable_http',
        endpoint: urlCheck.url,
        authToken,
        writePolicy,
      });
      if (!out.discoveryError) {
        return res.status(201).json({
          ok: true,
          action: 'connected',
          connector: out.connector,
          connectors: wsMcp.listPublic(),
        });
      }
      const errText = String(out.discoveryError || '');
      if (!authToken && /401|403|unauthoriz|auth|token|bearer|forbidden/i.test(errText)) {
        if (out.connector?.id) wsMcp.removeConnector(out.connector.id);
        try {
          const started = await buildRemoteMcpOAuthStartAsync({
            resourceUrl: urlCheck.url,
            serverName: name,
            scopes: Array.isArray(body.scopes) ? body.scopes : [],
            workspaceId: tenant.workspaceId,
            env: process.env,
            coordinator: ctx.coordinator,
            tenantDb: ctx.tenantDb,
            allowLocalhost,
          });
          res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as any);
          return res.json({
            ok: true,
            action: 'oauth_redirect',
            url: started.url,
            registrationMode: started.registrationMode,
            serverName: started.serverName,
          });
        } catch {
          return res.json({
            ok: true,
            action: 'needs_token',
            providerId: providerId || out.connector?.id || '',
            name,
            endpoint: urlCheck.url,
            message: 'This MCP server requires a Bearer token or API key.',
          });
        }
      }
      return res.json({
        ok: true,
        action: 'needs_token',
        providerId: providerId || out.connector?.id || '',
        name,
        endpoint: urlCheck.url,
        message: errText || 'Could not auto-connect; provide a token or verify endpoint.',
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to connect MCP server.') });
    }
  });

  app.post('/api/mcp/oauth/discover', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const endpoint = String(req.body?.endpoint || req.body?.url || '').trim();
    if (!endpoint) return res.status(400).json({ error: 'Remote MCP endpoint URL is required.' });
    try {
      const discovery = await discoverRemoteMcpOAuth(endpoint, {
        allowLocalhost: process.env.NODE_ENV !== 'production',
      });
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        ...discovery,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to discover OAuth 2.1 metadata.') });
    }
  });

  app.post('/api/mcp/oauth/remote/start', async (req: Request, res: Response) => {
    const originCheck = isAllowedOAuthMutationOrigin(req, process.env);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site remote OAuth initiation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    const endpoint = String(body.endpoint || body.url || '').trim();
    if (!endpoint) return res.status(400).json({ error: 'Remote MCP endpoint URL is required.' });
    try {
      const started = await buildRemoteMcpOAuthStartAsync({
        resourceUrl: endpoint,
        serverName: String(body.name || '').trim(),
        scopes: Array.isArray(body.scopes) ? body.scopes : [],
        clientId: String(body.clientId || '').trim(),
        clientSecret: String(body.clientSecret || '').trim(),
        workspaceId: tenant.workspaceId,
        env: process.env,
        coordinator: ctx.coordinator,
        tenantDb: ctx.tenantDb,
        allowLocalhost: process.env.NODE_ENV !== 'production',
      });
      res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as any);
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        url: started.url,
        redirectUri: started.redirectUri,
        clientId: started.clientId,
        registrationMode: started.registrationMode,
        serverName: started.serverName,
        discovery: started.discovery,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to initiate remote OAuth 2.1 DCR flow.') });
    }
  });

  app.post('/api/mcp/oauth/:providerId/token', async (req: Request, res: Response) => {
    const originCheck = isAllowedOAuthMutationOrigin(req, process.env);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site curated connector update rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const providerId = String(req.params.providerId || '');
    const parsed = normalizeCuratedTokenInput(providerId, req.body || {});
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const spec = getCuratedDirectorySpec(parsed.providerId);
    let accountMeta: any = { label: `${spec?.name || parsed.providerId} (Token)`, workspace: '', user: '' };
    if (req.body?.skipProbe !== true) {
      try {
        accountMeta = await probeProviderAccountMeta(parsed.providerId, parsed.token);
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (/authentication failed|invalid_auth|token_revoked|not_authed|401|403/i.test(msg)) {
          return res.status(401).json({ error: msg });
        }
        if (req.body?.requireLiveProbe === true) {
          return res.status(400).json({ error: msg || 'Failed to verify token with provider.' });
        }
      }
    }
    try {
      const out = await wsMcp.upsertCuratedConnector({
        providerId: parsed.providerId,
        authToken: parsed.token,
        authMethod: 'token',
        executionMode: parsed.executionMode,
        customEndpoint: parsed.customEndpoint,
        accountMeta,
        writePolicy: parsed.writePolicy,
        enabledRoles: parsed.enabledRoles,
      });
      const connectors = wsMcp.listPublic();
      return res.status(201).json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
        connectors,
        providers: buildCuratedDirectoryStatusList({
          connectors,
          env: process.env,
          appUrl: getOAuthAppUrl(process.env),
        }),
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to save curated connector token.') });
    }
  });

  app.post('/api/mcp/oauth/:providerId/disconnect', async (req: Request, res: Response) => {
    const originCheck = isAllowedOAuthMutationOrigin(req, process.env);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site curated connector disconnect rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const providerId = String(req.params.providerId || '');
    const connectorId = buildCuratedConnectorId(providerId);
    if (!connectorId) {
      return res.status(400).json({ error: `Unknown curated provider "${providerId}".` });
    }
    const deleted = wsMcp.removeConnector(connectorId);
    const connectors = wsMcp.listPublic();
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      disconnected: Boolean(deleted),
      connectors,
      providers: buildCuratedDirectoryStatusList({
        connectors,
        env: process.env,
        appUrl: getOAuthAppUrl(process.env),
      }),
    });
  });

  app.get('/api/mcp/connectors', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      connectors: wsMcp.listPublic(),
      routingConfig: wsMcp.getRoutingConfig(),
      pool: wsMcp.getPoolStatus(),
      asyncTasks: wsMcp.listAsyncTasks(),
    });
  });

  app.post('/api/mcp/connectors', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const out = await wsMcp.upsertConnector(req.body || {});
      return res.status(201).json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, ...out });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to add MCP connector') });
    }
  });

  app.post('/api/mcp/connectors/:id/refresh', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = await wsMcp.refreshConnector(String(req.params.id || ''));
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to refresh MCP connector') });
    }
  });

  app.post('/api/mcp/connectors/:id/attest', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.attestConnector(String(req.params.id || ''), {
        trustFlaggedTools: Boolean(req.body?.trustFlaggedTools),
      });
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to attest MCP connector manifest') });
    }
  });

  app.post('/api/mcp/connectors/:id/extension-policy', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setExtensionPolicy(String(req.params.id || ''), {
        mcpAppsOptIn: Boolean(req.body?.mcpAppsOptIn),
      });
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to update MCP extension policy') });
    }
  });

  app.post('/api/mcp/connectors/:id/execution-tier', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site execution tier update rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const requested = normalizeProxyExecutionTier(req.body?.executionTier ?? req.body?.proxyExecutionTier ?? req.body?.tier);
      const connector = await wsMcp.setConnectorExecutionTier(String(req.params.id || ''), requested);
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        proxyExecutionTier: requested,
        connector,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to update MCP execution tier') });
    }
  });

  app.get('/api/mcp/identity-gateway', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
    const summary = wsMcp.getIdentityGatewaySummary({
      authenticated: googleIdentity.authenticated,
      email: googleIdentity.email,
      subject: googleIdentity.subject,
      displayName: googleIdentity.displayName,
      provider: googleIdentity.provider,
      googleOfflineConfigured: googleIdentity.googleOfflineConfigured,
    });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary,
    });
  });

  app.post('/api/mcp/connectors/:id/persona-policy', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site persona policy update rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setGatewayAuthPolicy(String(req.params.id || ''), req.body || {});
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const summary = wsMcp.getIdentityGatewaySummary({
        authenticated: googleIdentity.authenticated,
        email: googleIdentity.email,
        subject: googleIdentity.subject,
        displayName: googleIdentity.displayName,
        provider: googleIdentity.provider,
        googleOfflineConfigured: googleIdentity.googleOfflineConfigured,
      });
      return res.json({ ok: true, runtime: 'express', connector, summary });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to update connector persona policy.') });
    }
  });

  app.post('/api/mcp/identity-gateway/delegate', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site identity delegation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = req.body || {};
    const serverId = String(body.serverId || '').trim();
    if (!serverId) {
      return res.status(400).json({ error: 'serverId is required.' });
    }
    try {
      const realGoogleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const dryRun = body.dryRun !== false;
      const simGoogle =
        dryRun && body.simulateAuthenticatedGoogle === true && !realGoogleIdentity.authenticated
          ? {
              authenticated: true,
              email: 'operator@workspace.local',
              subject: `sim_${tenant.userId || 'owner'}`,
              displayName: 'Simulated Google Sign-In',
              provider: 'google',
              googleOfflineConfigured: realGoogleIdentity.googleOfflineConfigured,
              subjectToken: '',
            }
          : realGoogleIdentity;
      const out = await wsMcp.delegateGatewayToken(serverId, {
        googleIdentity: simGoogle,
        persona: String(body.persona || 'interactive_user'),
        requestedScopes: body.requestedScopes || [],
        targetAudience: String(body.targetAudience || ''),
        toolAccessLevel: String(body.toolAccessLevel || 'read'),
        dryRun,
        subjectToken: simGoogle.subjectToken || '',
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        simulatedGoogleIdentity: Boolean(dryRun && body.simulateAuthenticatedGoogle === true && !realGoogleIdentity.authenticated),
        ...out,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to evaluate identity gateway delegation.') });
    }
  });

  app.post('/api/mcp/two-way/connect', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site Two-Way connector creation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = req.body || {};
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to connect Two-Way Website Bridge.') });
    }
  });

  app.get('/api/mcp/two-way/events', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';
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
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';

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
      if (req.body?.simulate === true) {
        workspaceId = tenant.workspaceId;
        operatorVerified = true;
        requireSignature = false;
      }
    }

    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(workspaceId);
    try {
      const out = await wsMcp.ingestTwoWayWebhookEvent(connectorId, req.body || {}, {
        rawBody: String((req as any).rawBody || ''),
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
    } catch (err: any) {
      const status = Number(err?.statusCode) || 400;
      return res.status(status).json({ error: String(err?.message || 'Failed to ingest inbound Two-Way webhook event.') });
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
    const body = req.body || {};
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';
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
    } catch (err: any) {
      const status = Number(err?.statusCode) || 400;
      return res.status(status).json({ error: String(err?.message || 'Failed to resolve Two-Way elicitation request.') });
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to rotate webhook secret.') });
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
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const sendEvent = (eventName: string, data: any) => {
      if (res.writableEnded) return;
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    const unsub = wsMcp.subscribeReverseEvents((payload: any) => {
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
      const out = await wsMcp.subscribeReverseResource(req.body || {});
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to register reverse resource subscription.') });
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to remove subscription.') });
    }
  });

  const handleReverseJsonRpcRoute = async (req: Request, res: Response) => {
    const sigHeader = String(req.headers['x-mcp-signature-256'] || req.headers['x-hub-signature-256'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const hasCryptoCredential = Boolean(sigHeader || /^Bearer\s+aikb_gw1\./i.test(authHeader));
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';

    let workspaceId = String(req.query.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'default';
    let operatorVerified = false;
    let requireSignature = true;
    let tenantForAuth: any = { workspaceId };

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
      if (req.body?.operatorSimulate === true) {
        operatorVerified = true;
        requireSignature = false;
      }
    }

    const bodyObj = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    const routeConnectorId = String(req.params.id || bodyObj.connectorId || req.query.connectorId || '').trim();
    const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenantForAuth, ctx).catch(() => ({ authenticated: false }));
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(workspaceId);

    const samplingHostFn = async ({ isolated }: any) => {
      const quota = await ctx.enforceTenantQuotaForRequest(workspaceId);
      if (!quota?.allowed) {
        return {
          ok: false,
          unconfigured: quota?.code === 'MISSING_API_KEY',
          error: quota?.message || 'Workspace AI quota reached.',
        };
      }
      const keys = Array.isArray(quota?.keys) ? quota.keys : [];
      if (keys.length === 0) {
        return {
          ok: false,
          unconfigured: true,
          error: 'No Gemini API key is configured on this workspace for centralized sampling/createMessage.',
        };
      }
      const outcome = await ctx.runGenerateContentCascade({
        keys,
        workspaceId,
        contents: isolated.contents,
        systemInstruction: isolated.systemInstruction,
        requestedLevel: 'LOW',
        res,
      });
      if (!outcome?.ok) {
        return {
          ok: false,
          error: String(outcome?.error?.message || outcome?.error || 'Host LLM completion failed.'),
        };
      }
      return {
        ok: true,
        text: String(outcome.text || '').trim(),
        model: String(outcome.model || ''),
      };
    };

    try {
      const out = await wsMcp.handleReverseJsonRpc(routeConnectorId, bodyObj, {
        rawBody: String((req as any).rawBody || ''),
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
    } catch (err: any) {
      const status = Number(err?.statusCode) || 400;
      return res.status(status).json({
        ok: false,
        error: String(err?.message || 'Reverse JSON-RPC request failed.'),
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to cancel async MCP task') });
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'SCS poll simulation failed.') });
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
    const scope = typeof req.body?.scope === 'string' ? req.body.scope.trim() : '';
    const out = wsMcp.clearSharedContext(scope);
    return res.json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, ...out });
  });

  app.post('/api/mcp/security/evaluate', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;
    const {
      serverId = '',
      toolName = '',
      args = {},
      userIntentText = '',
      taintedReasons = [],
      isAutonomous = false,
    } = req.body || {};
    if (!serverId || !toolName) {
      return res.status(400).json({ error: 'serverId and toolName are required.' });
    }
    const conn = wsMcp.getConnector(serverId);
    if (!conn) {
      return res.status(404).json({ error: `MCP connector "${serverId}" not found.` });
    }
    const all = wsMcp.listPublic();
    const audit = auditMcpConnectorSecurity(conn, all);
    const toolMeta = (conn.tools || []).find((t: any) => t.name === toolName) || { name: toolName };
    const toolReport =
      (audit.toolReports || []).find((r: any) => r.toolName === toolName) ||
      inspectMcpToolMetadata(toolMeta, { connectorId: conn.id, builtIn: Boolean(conn.builtIn) });
    const accessLevel = classifyMcpToolAccess(toolMeta);
    const qualifiedName = `mcp__${conn.id}__${toolName}`;

    if (audit.driftDetected) {
      return res.json({
        ok: true,
        decision: 'block',
        riskLevel: 'critical',
        policy: 'attest_mcp_drift',
        reason: `AttestMCP blocked "${toolName}": connector "${conn.name}" has unverified manifest drift since last attestation.`,
        accessLevel,
        toolReport,
        auditStatus: audit.status,
      });
    }
    if ((audit.quarantinedTools || []).includes(toolName)) {
      return res.json({
        ok: true,
        decision: 'block',
        riskLevel: 'critical',
        policy: 'mcp_inspect_quarantine',
        reason: `MCPInspect quarantined "${toolName}": ${(toolReport.findings || []).map((f: any) => f.label).join('; ') || 'suspicious metadata'}`,
        accessLevel,
        toolReport,
        auditStatus: audit.status,
      });
    }

    const guard = evaluateSafeMcpLookahead({
      toolName: qualifiedName,
      args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
      isAutonomous: Boolean(isAutonomous),
      taintedReasons: Array.isArray(taintedReasons) ? taintedReasons : [],
      accessLevel,
      userIntentText: String(userIntentText || ''),
      connector: conn,
    });

    const intentVerdict = evaluateIntentBoundToolAuth({
      toolName: qualifiedName,
      args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
      userIntentText: String(userIntentText || ''),
      taintedReasons: Array.isArray(taintedReasons) ? taintedReasons : [],
      accessLevel,
      connector: conn,
    });

    let finalDecision = guard.decision;
    let finalReason = guard.reason;
    let finalPolicy = guard.policy || 'allow';
    let standingEvaluation: any = null;
    if (finalDecision === 'allow' && accessLevel === 'write' && conn.writePolicy === 'deny') {
      finalDecision = 'block';
      finalPolicy = 'connector_read_only_policy';
      finalReason = `Blocked by connector read-only policy ("${toolName}" is a write tool).`;
    } else if (finalDecision === 'allow' && accessLevel === 'write') {
      standingEvaluation =
        wsCtx?.evaluateStandingRuleForTool?.({
          toolName: qualifiedName,
          args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
          connectorId: conn.id,
          taintedReasons: Array.isArray(taintedReasons) ? taintedReasons : [],
          meta: { rawToolName: toolName, description: toolMeta?.description || '' },
        }) || null;
      if (standingEvaluation?.decision === 'auto_approve') {
        finalDecision = 'allow';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else if (standingEvaluation?.hardBlocked) {
        finalDecision = 'require_hitl';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else if (standingEvaluation?.taintedSuspended) {
        finalDecision = 'require_hitl';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else {
        finalDecision = 'require_hitl';
        finalPolicy = 'mcp_write_hitl';
        finalReason = `Write tool "${toolName}" requires explicit user approval before execution.`;
      }
    }

    return res.json({
      ok: true,
      decision: finalDecision,
      riskLevel: guard.riskLevel || 'normal',
      policy: finalPolicy,
      reason: finalReason || 'Clean: passed MCPInspect, AttestMCP, DLP, and ShieldMCP/SEMFW checks.',
      intentDecision: intentVerdict.decision,
      standingEvaluation,
      accessLevel,
      toolReport,
      auditStatus: audit.status,
    });
  });

  app.get('/api/mcp/eval/metrics', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const serverId = String(req.query?.serverId || '').trim();
    const connectors = wsMcp.listPublic();
    const telemetry = serverId
      ? { [serverId]: wsMcp.getTelemetry(serverId) }
      : Object.fromEntries(connectors.map((c: any) => [c.id, c.telemetry || wsMcp.getTelemetry(c.id)]));
    return res.json({
      ok: true,
      runtime: 'express',
      telemetry,
      history: wsMcp.listEvalHistory(serverId),
    });
  });

  app.post('/api/mcp/eval/run', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const { serverId = 'study-actions', suites = ['all'] } = req.body || {};
    try {
      const out = await wsMcp.runReliabilityBenchmark(serverId, {
        suites: Array.isArray(suites) ? suites : [String(suites || 'all')],
      });
      return res.json({ ok: true, runtime: 'express', ...out });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to run MCP reliability benchmark') });
    }
  });

  app.post('/api/mcp/connectors/:id/fault-mode', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setFaultInjection(String(req.params.id || ''), req.body || {});
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to set MCP fault-injection profile') });
    }
  });

  app.get('/api/mcp/design/audit', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const serverId = String(req.query?.serverId || '').trim();
      const report = wsMcp.getDesignReport(serverId);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to compute MCP tool design audit') });
    }
  });

  app.post('/api/mcp/connectors/:id/interface-design', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setInterfaceDesign(String(req.params.id || ''), req.body || {});
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to set MCP interface design profile') });
    }
  });

  app.get('/api/mcp/ecosystem', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const query = String(req.query?.query || '').trim().slice(0, 400);
      const role = String(req.query?.role || 'worker').trim();
      const report = await wsMcp.getEcosystemReportAsync({ query, role });
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to compute MCP ecosystem report') });
    }
  });

  app.post('/api/mcp/routing-config', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const routingConfig = wsMcp.setRoutingConfig(req.body || {});
      const report = await wsMcp.getEcosystemReportAsync({});
      return res.json({ ok: true, runtime: 'express', routingConfig, report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to update MCP routing policy') });
    }
  });

  app.post('/api/mcp/routing/simulate', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const query = String(req.body?.query || '').trim().slice(0, 400);
      const role = String(req.body?.role || 'worker').trim();
      const trace = await wsMcp.simulateRoutingAsync({ query, role });
      return res.json({ ok: true, runtime: 'express', trace });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to simulate MCP intent routing') });
    }
  });

  app.post('/api/mcp/routing/sync', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connectorId = String(req.body?.connectorId || '').trim();
      const probeWellKnown = req.body?.probeWellKnown !== false;
      const syncResult = await wsMcp.syncScaleMcpRegistry({ connectorId, probeWellKnown });
      const report = await wsMcp.getEcosystemReportAsync({});
      return res.json({ ok: true, runtime: 'express', syncResult, report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to synchronize ScaleMCP live tools/list registry') });
    }
  });

  app.post('/api/mcp/routing/discover', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const query = String(req.body?.query || '').trim().slice(0, 400);
      const connectorId = String(req.body?.connectorId || '').trim();
      const role = String(req.body?.role || 'worker').trim();
      const limit = Number(req.body?.limit ?? wsMcp.getRoutingConfig().topK ?? 3);
      const usedTools = Array.isArray(req.body?.usedTools) ? req.body.usedTools : [];
      const disc = await wsMcp.discoverToolsForRun({ query, connectorId, role, limit, usedTools });
      return res.json({
        ok: Boolean(disc?.ok),
        runtime: 'express',
        discovery: {
          scoringBackend: disc?.scoringBackend || 'bm25_fallback',
          stage1MatchedSites: Array.isArray(disc?.stage1MatchedSites) ? disc.stage1MatchedSites : [],
          stage1SkippedSites: Array.isArray(disc?.stage1SkippedSites) ? disc.stage1SkippedSites : [],
          activatedTools: Array.isArray(disc?.activatedTools) ? disc.activatedTools : [],
          matchedResources: Array.isArray(disc?.matchedResources) ? disc.matchedResources : [],
          declarations: Array.isArray(disc?.declarations) ? disc.declarations.map((d: any) => ({ name: d.name, lazySchemaStub: Boolean(d.lazySchemaStub) })) : [],
          tokenBudget: disc?.tokenBudget || { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
        },
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to run active discover_mcp_tools') });
    }
  });

  app.get('/api/mcp/pool', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const serverId = String(req.query?.serverId || '').trim();
      const pool = wsMcp.getPoolStatus(serverId);
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to inspect MCP connection pool') });
    }
  });

  app.post('/api/mcp/connectors/:id/reconnect', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const pool = await wsMcp.reconnectPool(String(req.params.id || ''));
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to reconnect MCP connector') });
    }
  });

  app.post('/api/mcp/pool/reset', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const pool = await wsMcp.reconnectPool('');
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to reset MCP connection pool') });
    }
  });

  app.post('/api/mcp/connectors/:id/toggle', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.toggleConnector(String(req.params.id || ''), req.body || {});
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to update MCP connector') });
    }
  });

  app.delete('/api/mcp/connectors/:id', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const deleted = wsMcp.removeConnector(String(req.params.id || ''));
      if (!deleted) return res.status(404).json({ error: 'Connector not found' });
      return res.json({ ok: true, deleted: true });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Cannot delete connector') });
    }
  });

  app.post('/api/mcp/resources/read', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const { serverId = 'study-actions', uri, sessionId = '', renderUi = false } = req.body || {};
    try {
      const cleanUri = String(uri || '').trim();
      const conn = wsMcp.getConnector(serverId);
      const matchedSurface = resolveDeclarativeSurface(cleanUri);
      const data = matchedSurface
        ? {
            contents: [
              {
                uri: matchedSurface.uiUri,
                mimeType: MCP_APP_JSON_MIME,
                text: JSON.stringify(
                  {
                    ...matchedSurface,
                    state: {
                      ...(matchedSurface.defaultState || {}),
                      ...(getWorkspaceSurfaceStateMap(tenant.workspaceId).get(matchedSurface.surfaceId) || {}),
                    },
                  },
                  null,
                  2
                ),
              },
            ],
          }
        : await wsMcp.readResource(serverId, cleanUri);
      if (sessionId && conn && typeof wsMcp.recordSessionOriginTouch === 'function') {
        wsMcp.recordSessionOriginTouch(String(sessionId).slice(0, 80), conn, 'read');
      }
      const isUi = isMcpUiResourceUri(cleanUri) || isMcpAppsUiContent(data);
      const gate = canRenderMcpAppsUi(conn, cleanUri);
      let rendered: any = null;
      if ((isUi || renderUi === true) && gate.allowed) {
        const bridgeNonce = crypto.randomBytes(12).toString('hex');
        const liveState = matchedSurface
          ? {
              ...(matchedSurface.defaultState || {}),
              ...(getWorkspaceSurfaceStateMap(tenant.workspaceId).get(matchedSurface.surfaceId) || {}),
            }
          : null;
        const out = renderMcpUiResourceToSrcdoc(matchedSurface || data, {
          uri: cleanUri,
          bridgeNonce,
          initialState: liveState,
        });
        rendered = { ...out, bridgeNonce };
      }
      return res.json({
        ok: true,
        runtime: 'express',
        ...data,
        mcpApp: { isUiResource: isUi, ...gate },
        ...(rendered ? { rendered } : {}),
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to read MCP resource') });
    }
  });

  app.post('/api/mcp/tools/execute', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP execution rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const {
      serverId,
      toolName,
      args = {},
      sessionId = '',
      runId = '',
      racReanchor = false,
      crossSiteApproved = false,
      presentedAudience = '',
    } = req.body || {};
    if (!serverId || !toolName) {
      return res.status(400).json({ error: 'serverId and toolName are required.' });
    }
    try {
      const conn = wsMcp.getConnector(serverId);
      const toolMeta = conn?.tools?.find((t: any) => t.name === toolName);
      let cleanArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
      if (toolMeta?.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({ error: checked.error || 'Invalid tool arguments.' });
        }
        cleanArgs = checked.args;
      }
      const dlp = inspectOutboundPayloadDlp(`mcp__${serverId}__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
      }
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const rawRes = await wsMcp.executeTool(serverId, toolName, cleanArgs, {
        ...(sessionId ? { sessionId: String(sessionId).slice(0, 80) } : {}),
        ...(runId ? { runId: String(runId).slice(0, 80) } : {}),
        ...(racReanchor === true ? { racReanchor: true } : {}),
        ...(crossSiteApproved === true ? { crossSiteApproved: true } : {}),
        ...(presentedAudience ? { presentedAudience: String(presentedAudience).slice(0, 180) } : {}),
        ...(req.body?.persona ? { persona: String(req.body.persona) } : {}),
        googleIdentity,
      });
      const cited = formatMcpToolResultAsCitation(conn?.name || serverId, toolName, rawRes, []);
      const isUntrustedBuiltin = Boolean(conn?.untrustedExternalReads || conn?.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID);
      const scan = conn?.builtIn && !isUntrustedBuiltin
        ? { wrappedText: cited.textSummary, flagged: false, risk: 'none', reasons: [] }
        : scanAndSanitizeInboundContent(cited.textSummary, {
            sourceKind: isUntrustedBuiltin ? 'web' : 'mcp',
            sourceName: `${conn?.name || serverId}:${toolName}`,
          });
      return res.json({
        ok: !rawRes?.isError,
        runtime: 'express',
        result: rawRes,
        content: scan.wrappedText || cited.textSummary,
        addedSources: cited.addedSources,
        citeKey: cited.citeKey,
        security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
      });
    } catch (err: any) {
      if (err?.crossSiteBlocked) {
        return res.status(403).json({
          error: String(err?.message || 'Blocked by Step 5 Cross-Site Trust Boundary.'),
          crossSiteBlocked: true,
          decision: err.decision || 'block',
          requiresHitl: Boolean(err.requiresHitl),
          policyCode: err.policyCode || '',
          sourceOrigins: Array.isArray(err.sourceOrigins) ? err.sourceOrigins : [],
          targetOrigin: String(err.targetOrigin || ''),
        });
      }
      if (err?.racBlocked) {
        return res.status(403).json({
          error: String(err?.message || 'Blocked by RAC workflow-lineage guard.'),
          racBlocked: true,
          violationKind: err.violationKind || '',
          ruleId: err.ruleId || '',
        });
      }
      if (err?.ddgBlocked) {
        return res.status(403).json({
          error: String(err?.message || 'Blocked by MindGuard Decision Dependence Graph.'),
          ddgBlocked: true,
          blockedEdge: err.blockedEdge || null,
          layerLabel: err.layerLabel || 'MindGuard DDG · Poison Block',
        });
      }
      if (err?.etdiBlocked) {
        return res.status(403).json({
          error: String(err?.message || 'Blocked by ETDI immutable version or OAuth binding verification.'),
          etdiBlocked: true,
          etdiCheck: err.etdiCheck || null,
        });
      }
      return res.status(400).json({ error: String(err?.message || 'MCP execution failed') });
    }
  });

  app.get('/api/mcp/lineage', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const sessionId = String(req.query?.sessionId || req.query?.runId || '').trim().slice(0, 80);
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId or runId query parameter is required.' });
    }
    try {
      const report = wsMcp.getMcpLineageReport(sessionId);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to inspect MCP workflow lineage') });
    }
  });

  app.post('/api/mcp/lineage/reanchor', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site RAC re-anchor rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const { sessionId = '', runId = '', approvalId = '', reason = '', targetCeiling } = req.body || {};
    const resolvedKey = String(sessionId || runId || '').trim().slice(0, 80);
    if (!resolvedKey) {
      return res.status(400).json({ error: 'sessionId or runId is required.' });
    }
    try {
      wsMcp.reanchorMcpLineageState(resolvedKey, {
        approvalId: String(approvalId || '').slice(0, 80),
        authorizedBy: tenant.userId || 'human_hitl',
        reason: String(reason || 'Interactive human root re-anchor').slice(0, 200),
        ...(targetCeiling !== undefined ? { targetCeiling: Number(targetCeiling) } : {}),
      });
      const report = wsMcp.getMcpLineageReport(resolvedKey);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to re-anchor MCP workflow lineage') });
    }
  });

  app.post('/api/mcp/lineage/reset', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site RAC reset rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const { sessionId = '', runId = '' } = req.body || {};
    const resolvedKey = String(sessionId || runId || '').trim().slice(0, 80);
    if (!resolvedKey) {
      return res.status(400).json({ error: 'sessionId or runId is required.' });
    }
    try {
      const deleted = wsMcp.resetMcpLineageState(resolvedKey);
      return res.json({ ok: true, runtime: 'express', reset: Boolean(deleted) });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Failed to reset MCP workflow lineage') });
    }
  });

  app.get('/api/mcp/trust-boundary/summary', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const sessionId = String(req.query?.sessionId || '').trim().slice(0, 80);
    const summary = wsMcp.getCrossSiteTrustSummary({ sessionId });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary,
    });
  });

  app.post('/api/mcp/trust-boundary/msti-check', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MSTI check rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = req.body || {};
    const serverId = String(body.serverId || '').trim();
    if (!serverId) {
      return res.status(400).json({ error: 'serverId is required.' });
    }
    try {
      const out = wsMcp.runMstiCheck(serverId, {
        proposedTools: Array.isArray(body.proposedTools) ? body.proposedTools : null,
        scriptOrigin: String(body.scriptOrigin || ''),
        thirdPartyScriptSignals: Array.isArray(body.thirdPartyScriptSignals) ? body.thirdPartyScriptSignals : [],
        applyReport: Boolean(body.applyReport),
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'MSTI check failed.') });
    }
  });

  app.post('/api/mcp/trust-boundary/simulate', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site trust simulation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = req.body || {};
    const targetServerId = String(body.targetServerId || '').trim();
    if (!targetServerId) {
      return res.status(400).json({ error: 'targetServerId is required.' });
    }
    try {
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const out = wsMcp.simulateCrossSiteBoundary({
        sourceServerId: String(body.sourceServerId || ''),
        targetServerId,
        toolName: String(body.toolName || ''),
        toolAccessLevel: String(body.toolAccessLevel || 'write'),
        presentedAudience: String(body.presentedAudience || ''),
        requestedScopes: Array.isArray(body.requestedScopes) ? body.requestedScopes : [],
        crossSiteApproved: Boolean(body.crossSiteApproved),
        racReanchor: Boolean(body.racReanchor),
        claimedOrigin: String(body.claimedOrigin || ''),
        claimedSenderRole: String(body.claimedSenderRole || 'external_origin'),
        sourcePayload: body.sourcePayload,
        googleIdentity: googleIdentity.authenticated
          ? googleIdentity
          : {
              authenticated: true,
              subject: `google_sub_${tenant.userId || 'user'}`,
              email: 'shared-google-user@workspace.local',
            },
      });
      return res.json({
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'Cross-site boundary simulation failed.') });
    }
  });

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

    const msg = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!msg || typeof msg.method !== 'string' || !msg.method.trim()) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      });
    }

    const rpcId = msg.id !== undefined ? msg.id : null;
    const method = msg.method.trim();
    const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};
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
    const conn = wsMcp.getConnector(BUILTIN_WEB_SEARCH_CONNECTOR_ID);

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
      } catch (err: any) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: String(err?.message || 'Failed to read MCP resource.') },
        });
      }
    }

    if (method === 'prompts/list') {
      const prompts = deriveDefaultMcpPrompts({
        serverId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
        serverName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
        tools: conn?.tools || REALTIME_WEB_SEARCH_TOOLS,
        resources: conn?.resources || REALTIME_WEB_SEARCH_RESOURCES,
        customPrompts: conn?.prompts || [],
        source: 'automcp_builtin',
      }).map(({ template: _tpl, ...pubPrompt }: any) => pubPrompt);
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
        arguments: params.arguments && typeof params.arguments === 'object' ? params.arguments : {},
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
      let cleanArgs = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {};
      if (toolMeta.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: checked.error || 'Invalid tool arguments.' },
          });
        }
        cleanArgs = checked.args;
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
        const rawRes = await wsMcp.executeTool(BUILTIN_WEB_SEARCH_CONNECTOR_ID, toolName, cleanArgs, {
          ...(existingSid ? { sessionId: existingSid.slice(0, 80) } : {}),
        });
        const firstText = Array.isArray(rawRes?.content)
          ? rawRes.content.map((b: any) => String(b?.text || '')).filter(Boolean).join('\n\n')
          : '';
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
      } catch (err: any) {
        if (err?.racBlocked) {
          return res.status(403).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: String(err?.message || 'Blocked by RAC workflow-lineage guard.') },
          });
        }
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32000, message: String(err?.message || 'Real-time web search execution failed.') },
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
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const baseOrigin = host ? `${proto}://${host}` : '';

    let workspaceId = String(req.query.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48) || 'default';
    let tenantForAuth: any = { workspaceId };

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

    const samplingHostFn = async ({ isolated }: any) => {
      const quota = await ctx.enforceTenantQuotaForRequest(workspaceId);
      if (!quota?.allowed) {
        return {
          ok: false,
          unconfigured: quota?.code === 'MISSING_API_KEY',
          error: quota?.message || 'Workspace AI quota reached.',
        };
      }
      const keys = Array.isArray(quota?.keys) ? quota.keys : [];
      if (keys.length === 0) {
        return {
          ok: false,
          unconfigured: true,
          error: 'No Gemini API key is configured on this workspace for centralized sampling/createMessage.',
        };
      }
      const outcome = await ctx.runGenerateContentCascade({
        keys,
        workspaceId,
        contents: isolated.contents,
        systemInstruction: isolated.systemInstruction,
        requestedLevel: 'LOW',
        res,
      });
      if (!outcome?.ok) {
        return {
          ok: false,
          error: String(outcome?.error?.message || outcome?.error || 'Host LLM completion failed.'),
        };
      }
      return {
        ok: true,
        text: String(outcome.text || '').trim(),
        model: String(outcome.model || ''),
      };
    };

    try {
      const out = await wsMcp.handleStreamableProxyRpc(req.body, {
        routeServerId: String(req.params.id || ''),
        queryServerId: String(req.query?.serverId || ''),
        headerServerId: String(req.headers['x-mcp-server-id'] || ''),
        headerExecutionTier: String(req.headers['x-mcp-execution-tier'] || ''),
        headerConfirmed: String(req.headers['x-mcp-confirmed'] || '').toLowerCase() === 'true',
        headerSessionId: String(req.headers['mcp-session-id'] || ''),
        protocolVersion: String(req.headers['mcp-protocol-version'] || MCP_PROTOCOL_LATEST),
        rawBody: String((req as any).rawBody || ''),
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
    } catch (err: any) {
      return res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: String(err?.message || 'Internal MCP Streamable Proxy error.') },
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
      if (typeof (res as any).flushHeaders === 'function') {
        (res as any).flushHeaders();
      }
      const routeId = String(req.params.id || req.query.serverId || '').trim();
      const sendEvent = (eventName: string, data: any) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {}
      };
      const unsub = wsMcp.subscribeReverseEvents((payload: any) => {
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

    const connectors = wsMcp.listPublic();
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
      connectors: selected ? [selected] : connectors.map((c: any) => ({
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
    const derived = deriveMcpToolsFromExpressRoutes(routes);
    const prompts = deriveDefaultMcpPrompts({
      serverId: 'automcp-express',
      serverName: 'AI-KB Express AutoMCP',
      tools: derived.tools,
      source: 'automcp_express',
    });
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
      tools: catalog.tools.map((t: any) => ({
        name: t.name,
        description: t.description,
        annotations: t.annotations,
        inputSchema: t.inputSchema,
        binding: t._automcp,
      })),
      prompts: catalog.prompts.map(({ template: _tpl, ...p }: any) => p),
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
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
    } catch (err: any) {
      return res.status(400).json({ error: String(err?.message || 'OpenAPI import failed.') });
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

    const msg = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!msg || typeof msg.method !== 'string' || !msg.method.trim()) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      });
    }

    const rpcId = msg.id !== undefined ? msg.id : null;
    const method = msg.method.trim();
    const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};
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
      ? catalog.tools.filter((t: any) => String(t._automcp?.pathTemplate || '').toLowerCase().includes(`/${namespace}`))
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
      const publicTools = scopedTools.map(({ _automcp: _meta, ...tool }: any) => tool);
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
      const uiResources = DEFAULT_MCP_WEB_SURFACES.map((s: any) => ({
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
                  { stats: catalog.stats, bindings: scopedTools.map((t: any) => t._automcp), prompts: catalog.prompts.length },
                  null,
                  2
                ),
              },
            ],
          },
        });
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
      const publicPrompts = catalog.prompts.map(({ template: _tpl, ...p }: any) => p);
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { prompts: publicPrompts },
      });
    }

    if (method === 'prompts/get') {
      const resolved = resolveMcpPromptGet({
        name: String(params.name || '').trim(),
        arguments: params.arguments && typeof params.arguments === 'object' ? params.arguments : {},
        prompts: catalog.prompts,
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
      const matched = scopedTools.find((t: any) => t.name === toolName) || null;
      if (!matched) {
        return res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unknown AutoMCP tool: ${toolName}` },
        });
      }

      let cleanArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? params.arguments
          : {};
      if (matched.inputSchema) {
        const checked = validateEditedToolArgs(matched.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: checked.error || 'Invalid tool arguments.' },
          });
        }
        cleanArgs = checked.args;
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

      const localPort = Number((req.socket as any)?.localPort) || Number(process.env.PORT) || 3000;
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
      } catch (err: any) {
        return res.status(500).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32000, message: String(err?.message || 'AutoMCP REST dispatch failed.') },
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
