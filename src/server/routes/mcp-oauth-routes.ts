import type { CookieOptions, Express, Request, Response } from 'express';
import {
  OAUTH_STATE_COOKIE_NAME,
  buildOAuthStateCookieOptions,
  buildProviderOAuthStartAsync,
  buildRemoteMcpOAuthStartAsync,
  discoverRemoteMcpOAuth,
  getOAuthAppUrl,
  getOAuthRedirectUri,
  isAllowedOAuthMutationOrigin,
  probeProviderAccountMeta,
} from '../../../server-oauth-mcp.mjs';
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
import { normalizeProxyExecutionTier } from '../../../web/lib/mcp-streamable-proxy-core.mjs';
import type { ServerRuntimeContext } from '../types.js';
import {
  asRecord,
  resolveWorkspaceGoogleIdentityAsync,
  toErrorMessage,
} from './mcp-route-helpers.js';

interface RegistryCacheItem {
  id?: string;
  name?: string;
  [key: string]: unknown;
}

const REGISTRY_CACHE = new Map<string, { ts: number; items: RegistryCacheItem[] }>();
const REGISTRY_CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchOfficialMcpRegistryItems(query = '', allowLocalhost = false): Promise<RegistryCacheItem[]> {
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
    const items = Array.isArray(parsed.items) ? (parsed.items as RegistryCacheItem[]) : [];
    REGISTRY_CACHE.set(cacheKey, { ts: Date.now(), items });
    return items;
  } catch {
    return cached?.items || [];
  } finally {
    clearTimeout(timer);
  }
}

export function registerMcpOAuthRoutes(app: Express, ctx: ServerRuntimeContext): void {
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
      res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as CookieOptions);
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        providerId: started.providerId,
        providerName: started.providerName,
        url: started.url,
        redirectUri: started.redirectUri,
      });
    } catch (err: unknown) {
      const msg = toErrorMessage(err, 'OAuth URL generation failed');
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
    const body = asRecord(req.body);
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
      } catch (err: unknown) {
        return res.status(400).json({ error: toErrorMessage(err, 'Failed to launch local stdio MCP server.') });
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
        res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as CookieOptions);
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
          res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as CookieOptions);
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
      if (out.connector?.id) wsMcp.removeConnector(out.connector.id);
      return res.status(502).json({
        ok: false,
        action: 'error',
        providerId: providerId || out.connector?.id || '',
        name,
        endpoint: urlCheck.url,
        error: errText || 'Could not connect to MCP server.',
        discoveryError: errText || 'Could not connect to MCP server.',
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to connect MCP server.') });
    }
  });

  app.post('/api/mcp/oauth/discover', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = asRecord(req.body);
    const endpoint = String(body.endpoint || body.url || '').trim();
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
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to discover OAuth 2.1 metadata.') });
    }
  });

  app.post('/api/mcp/oauth/remote/start', async (req: Request, res: Response) => {
    const originCheck = isAllowedOAuthMutationOrigin(req, process.env);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site remote OAuth initiation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = asRecord(req.body);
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
      res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as CookieOptions);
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
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to initiate remote OAuth 2.1 DCR flow.') });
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
    const body = asRecord(req.body);
    const parsed = normalizeCuratedTokenInput(providerId, body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const spec = getCuratedDirectorySpec(parsed.providerId);
    let accountMeta: { label: string; workspace: string; user: string } = {
      label: `${spec?.name || parsed.providerId} (Token)`,
      workspace: '',
      user: '',
    };
    if (body.skipProbe !== true) {
      try {
        accountMeta = await probeProviderAccountMeta(parsed.providerId, parsed.token);
      } catch (err: unknown) {
        const msg = toErrorMessage(err, '');
        if (/authentication failed|invalid_auth|token_revoked|not_authed|401|403/i.test(msg)) {
          return res.status(401).json({ error: msg });
        }
        if (body.requireLiveProbe === true) {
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
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to save curated connector token.') });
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
      const out = await wsMcp.upsertConnector(asRecord(req.body));
      return res.status(201).json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, ...out });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to add MCP connector') });
    }
  });

  app.post('/api/mcp/connectors/:id/refresh', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = await wsMcp.refreshConnector(String(req.params.id || ''));
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to refresh MCP connector') });
    }
  });

  app.post('/api/mcp/connectors/:id/attest', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const connector = wsMcp.attestConnector(String(req.params.id || ''), {
        trustFlaggedTools: Boolean(body.trustFlaggedTools),
      });
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to attest MCP connector manifest') });
    }
  });

  app.post('/api/mcp/connectors/:id/extension-policy', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const connector = wsMcp.setExtensionPolicy(String(req.params.id || ''), {
        mcpAppsOptIn: Boolean(body.mcpAppsOptIn),
      });
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to update MCP extension policy') });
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
    const body = asRecord(req.body);
    try {
      const requested = normalizeProxyExecutionTier(body.executionTier ?? body.proxyExecutionTier ?? body.tier);
      const connector = await wsMcp.setConnectorExecutionTier(String(req.params.id || ''), requested);
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        proxyExecutionTier: requested,
        connector,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to update MCP execution tier') });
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
      const connector = wsMcp.setGatewayAuthPolicy(String(req.params.id || ''), asRecord(req.body));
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
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to update connector persona policy.') });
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
    const body = asRecord(req.body);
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
        requestedScopes: Array.isArray(body.requestedScopes) ? body.requestedScopes : [],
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
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to evaluate identity gateway delegation.') });
    }
  });
}
