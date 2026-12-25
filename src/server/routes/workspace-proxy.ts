import type { Express, Request, Response } from 'express';
import {
  WORKSPACE_OAUTH_SCOPES,
  WORKSPACE_SLOTS,
  executeMorningBriefSync,
  executeWorkspaceProxyAction,
} from '../../../web/lib/workspace-core.mjs';
import { isWorkspaceAuthFailure } from '../../../web/lib/workspace-vault-core.mjs';
import { DEFAULT_DOMAIN_PACK_ID } from '../../../web/lib/domain-packs-core.mjs';
import { parseCookieHeader } from '../../../web/lib/duet-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID, sanitizeTenantId } from '../../../web/lib/tenancy-core.mjs';
import {
  OAUTH_STATE_COOKIE_NAME,
  buildGoogleWorkspaceOAuthStartAsync,
  buildOAuthStateCookieOptions,
  consumeOAuthStateAsync,
  exchangeGoogleWorkspaceOAuthCode,
  exchangeProviderOAuthCode,
  exchangeRemoteMcpOAuthCode,
  getGoogleWorkspaceOAuthStatus,
  getOAuthRedirectUri,
  probeProviderAccountMeta,
  renderOAuthCallbackHtml,
} from '../../../server-oauth-mcp.mjs';
import { getCuratedDirectorySpec } from '../../../web/lib/mcp-directory-core.mjs';
import { executeServerKbTool } from '../../../server-kb-tools.mjs';
import { ROOT_REAL } from '../config/env.js';
import type { ServerRuntimeContext } from '../types.js';

export function registerWorkspaceProxyRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/workspace/proxy', async (req: Request, res: Response) => {
    const body = req.body || {};
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: body.confirmed ? 'member' : 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const activePack = ctx.resolveRequestDomainPack(req, body, tenant.workspaceId);
    const tokensMap = await ctx.resolveMergedWorkspaceTokens(req, activePack, null, tenant.workspaceId);
    const usesBrokerHandles = Object.values(tokensMap || {}).some(
      v => typeof v === 'string' && v.startsWith('cap_ws_')
    );
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;
    const broker = ctx.getCredentialBroker();
    try {
      const out =
        usesBrokerHandles && broker?.isReady?.()
          ? await broker.executeWorkspaceProxyAction({
              packId: activePack?.id || '',
              action: body.action || '',
              slot: body.slot || '',
              subject: body.subject || '',
              topicScope: body.topicScope || '',
              args: body.args && typeof body.args === 'object' ? body.args : body,
              tokenHandles: tokensMap,
              slotDefs: activePack?.workspaceSlots || null,
              pack: activePack || null,
              confirmed: body.confirmed === true,
            })
          : await executeWorkspaceProxyAction({
              action: body.action || '',
              slot: body.slot || '',
              subject: body.subject || '',
              topicScope: body.topicScope || '',
              args: body.args && typeof body.args === 'object' ? body.args : body,
              tokensMap,
              slotDefs: activePack?.workspaceSlots || null,
              pack: activePack || null,
              confirmed: body.confirmed === true,
            } as any);
      return res.json(out);
    } catch (err: unknown) {
      const errObj = err as { slot?: string; status?: number; message?: unknown };
      if (errObj?.slot && isWorkspaceAuthFailure(errObj?.status, String(errObj?.message || '')) && wsCtx?.markVaultedSlotExpiredAsync) {
        void wsCtx
          .markVaultedSlotExpiredAsync({
            packId: activePack?.id,
            slot: errObj.slot,
            reason: String(errObj?.message || ''),
          })
          .catch(() => {});
      }
      const status = errObj?.status || 400;
      return res.status(status).json({ error: String(errObj?.message || 'Workspace action failed'), slot: errObj?.slot || '' });
    }
  });

  app.all('/api/workspace/morning-brief', async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return res.status(405).json({ error: 'Use GET or POST' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const activePack = ctx.resolveRequestDomainPack(req, body, tenant.workspaceId);
    const focusSlot = String(req.query?.slot || body.focusSlot || 'all');
    const forceRefresh =
      req.query?.refresh === '1' ||
      req.query?.refresh === 'true' ||
      req.query?.force === '1' ||
      req.query?.force === 'true' ||
      body.refresh === true ||
      body.force === true ||
      body.syncDigest === true;
    const hasTransientHeaderOverride = Boolean(
      typeof req.headers['x-google-workspace-tokens'] === 'string' &&
        req.headers['x-google-workspace-tokens'].trim()
    );
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;

    if (!forceRefresh && !hasTransientHeaderOverride && wsCtx?.getPrewarmedMorningBrief) {
      const cached = wsCtx.getPrewarmedMorningBrief(focusSlot, { packId: activePack?.id || '' });
      if (cached?.brief) {
        wsCtx.recordPrewarmCacheHit?.(['morning_brief:digest'], 'morning_brief_route');
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          brief: cached.brief,
          prewarmed: true,
          warmedAt: cached.warmedAtMs ? new Date(cached.warmedAtMs).toISOString() : undefined,
          ageMs: cached.ageMs,
        });
      }
    }

    const tokensMap = await ctx.resolveMergedWorkspaceTokens(req, activePack, null, tenant.workspaceId);
    const usesBrokerHandles = Object.values(tokensMap || {}).some(
      v => typeof v === 'string' && v.startsWith('cap_ws_')
    );
    const broker = ctx.getCredentialBroker();
    let weakTopics: any[] = [];
    let recentMistakes: any[] = [];
    try {
      const radarOut = await executeServerKbTool(
        'get_weak_radar_and_clusters',
        {},
        { rootDir: ROOT_REAL, citedSources: [] }
      );
      weakTopics = Array.isArray(radarOut?.toolResult?.recurringWeakTopics) ? radarOut.toolResult.recurringWeakTopics : [];
      recentMistakes = Array.isArray(radarOut?.toolResult?.recentMistakes) ? radarOut.toolResult.recentMistakes : [];
    } catch {}
    try {
      const brief =
        usesBrokerHandles && broker?.isReady?.()
          ? await broker.executeMorningBrief({
              packId: activePack?.id || '',
              tokenHandles: tokensMap,
              focusSlot,
              weakTopics,
              recentMistakes,
              connectedSlotProfiles: body.connectedSlotProfiles || {},
              slotDefs: activePack?.workspaceSlots || null,
              pack: activePack || null,
            })
          : await executeMorningBriefSync({
              tokensMap,
              focusSlot,
              weakTopics,
              recentMistakes,
              connectedSlotProfiles: body.connectedSlotProfiles || {},
              slotDefs: activePack?.workspaceSlots || null,
              pack: activePack || null,
            });
      if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0 && wsCtx?.markVaultedSlotExpiredAsync) {
        for (const expSlot of brief.authExpiredSlots) {
          await wsCtx
            .markVaultedSlotExpiredAsync({
              packId: activePack?.id,
              slot: expSlot,
              reason: brief?.slotSummaries?.[expSlot]?.error || 'Google Workspace access token expired (401)',
            })
            .catch(() => {});
        }
      } else if (!hasTransientHeaderOverride && wsCtx?.savePrewarmedMorningBrief) {
        wsCtx.savePrewarmedMorningBrief({
          brief,
          focusSlot,
          packId: activePack?.id || '',
          source: 'live_route',
        });
        wsCtx.recordPrewarmCacheHit?.([], 'morning_brief_miss');
      }
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        brief,
        prewarmed: false,
      });
    } catch (err: unknown) {
      return res.status(500).json({ error: String((err as { message?: unknown })?.message || 'Morning brief failed') });
    }
  });

  app.get('/api/workspace/oauth/status', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const oauthStatus = getGoogleWorkspaceOAuthStatus(process.env);
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      ...oauthStatus,
      callbackUrl: oauthStatus.redirectUri || getOAuthRedirectUri(process.env, '/auth/callback'),
      firebaseFallbackAvailable: true,
    });
  });

  app.get('/api/workspace/oauth/url', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    try {
      const slot = String(req.query?.slot || 'personal').trim().toLowerCase();
      const packId = String(req.query?.packId || req.query?.domainPackId || '').trim();
      const loginHint = String(req.query?.loginHint || '').trim();
      const activePack = await ctx.resolveActiveDomainPackAsync(packId, tenant.workspaceId);
      const validSlots = (activePack?.workspaceSlots || WORKSPACE_SLOTS).map((s: any) => s.id);
      if (!validSlots.includes(slot)) {
        return res.status(400).json({ error: `Unknown Google Workspace slot "${slot}".` });
      }
      const started = await buildGoogleWorkspaceOAuthStartAsync({
        slot,
        packId: activePack?.id || packId || DEFAULT_DOMAIN_PACK_ID,
        loginHint,
        scopes: WORKSPACE_OAUTH_SCOPES,
        env: process.env,
        workspaceId: tenant.workspaceId,
        coordinator: ctx.coordinator,
        tenantDb: ctx.tenantDb,
      } as any);
      res.cookie(OAUTH_STATE_COOKIE_NAME, started.nonce, buildOAuthStateCookieOptions() as any);
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        slot: started.slot,
        packId: started.packId,
        url: started.url,
        redirectUri: started.redirectUri,
      });
    } catch (err: unknown) {
      const msg = String((err as { message?: unknown })?.message || 'Google Workspace OAuth URL generation failed');
      const status = /not configured/i.test(msg) ? 503 : 400;
      return res.status(status).json({
        error: msg,
        code: /not configured/i.test(msg) ? 'OAUTH_NOT_CONFIGURED' : 'OAUTH_START_ERROR',
      });
    }
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    const error = typeof req.query?.error === 'string' ? req.query.error : '';
    const code = typeof req.query?.code === 'string' ? req.query.code : '';
    const state = typeof req.query?.state === 'string' ? req.query.state : '';
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const stateNonce = cookies[OAUTH_STATE_COOKIE_NAME] || '';

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, buildOAuthStateCookieOptions() as any);

    const consumed =
      !error && code
        ? await consumeOAuthStateAsync(state, stateNonce, Date.now(), {
            coordinator: ctx.coordinator,
            tenantDb: ctx.tenantDb,
          })
        : null;
    if (error || !code || !consumed) {
      return res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, { error: error || 'Invalid or expired OAuth state' }));
    }

    const targetWs = sanitizeTenantId(
      String(consumed.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID),
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const wsCtx =
      (await ctx.localEdge?.getWorkspaceContextAsync?.(targetWs)) ||
      ctx.localEdge?.getWorkspaceContext?.(targetWs) ||
      ctx.localEdge;
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(targetWs);

    if (consumed.kind === 'workspace_google') {
      try {
        const redirectUri = getOAuthRedirectUri(process.env, '/auth/callback');
        const tokenRes = await exchangeGoogleWorkspaceOAuthCode({
          code,
          redirectUri,
          env: process.env,
        });
        await wsCtx.upsertWorkspaceVaultTokensAsync(
          [
            {
              slot: consumed.slot,
              packId: consumed.packId,
              accessToken: tokenRes.accessToken,
              refreshToken: tokenRes.refreshToken,
              expiresAtMs: tokenRes.expiresAtMs,
              lastRefreshedAtMs: Date.now(),
              scopes: (tokenRes as any).scopes || tokenRes.scope,
              email: tokenRes.email,
              displayName: tokenRes.displayName,
              source: 'google_oauth_offline',
              authMode: 'google_offline',
            },
          ],
          { packId: consumed.packId }
        );
        void wsCtx.refreshScheduleDigestFromVaultAsync?.({ force: true, packId: consumed.packId }).catch(() => {});
        return res.status(200).type('html').send(
          renderOAuthCallbackHtml(true, {
            kind: 'workspace_google',
            slot: consumed.slot,
            packId: consumed.packId,
            email: tokenRes.email,
            hasRefreshToken: Boolean(tokenRes.refreshToken),
          })
        );
      } catch (err: unknown) {
        return res.status(500).type('html').send(
          renderOAuthCallbackHtml(false, {
            kind: 'workspace_google',
            slot: consumed.slot,
            packId: consumed.packId,
            error: String((err as { message?: unknown })?.message || 'Google Workspace OAuth exchange failed'),
          })
        );
      }
    }

    if (consumed.kind === 'remote_mcp_dcr') {
      try {
        const redirectUri = getOAuthRedirectUri(process.env, '/auth/callback');
        const tokenRes = await exchangeRemoteMcpOAuthCode({
          code,
          redirectUri,
          stateRecord: consumed,
          allowLocalhost: process.env.NODE_ENV !== 'production',
        });
        const upserted = await wsMcp.upsertConnector({
          name: consumed.serverName || 'Remote MCP',
          transport: 'streamable_http',
          endpoint: consumed.resourceUrl,
          authMethod: 'oauth2_dcr',
          authToken: tokenRes.accessToken,
          refreshToken: tokenRes.refreshToken,
          oauthClientSecret: tokenRes.clientSecret,
          expiresAtMs: tokenRes.expiresAtMs,
          oauthMeta: {
            tokenUrl: tokenRes.tokenUrl,
            clientId: tokenRes.clientId,
            tokenAuthMethod: tokenRes.tokenAuthMethod,
            oauthResource: tokenRes.oauthResource,
            registrationMode: consumed.registrationMode || 'rfc7591_dcr',
          },
          authHeaderName: 'Authorization',
          writePolicy: 'ask',
        });
        return res.status(200).type('html').send(
          renderOAuthCallbackHtml(true, {
            kind: 'remote_mcp_dcr',
            connectorId: upserted?.connector?.id || '',
            connectorName: upserted?.connector?.name || consumed.serverName || 'Remote MCP',
            endpoint: consumed.resourceUrl,
          })
        );
      } catch (err: unknown) {
        return res.status(500).type('html').send(
          renderOAuthCallbackHtml(false, {
            kind: 'remote_mcp_dcr',
            connectorName: consumed.serverName || 'Remote MCP',
            endpoint: consumed.resourceUrl,
            error: String((err as { message?: unknown })?.message || 'Remote MCP OAuth 2.1 exchange failed'),
          })
        );
      }
    }

    const spec = getCuratedDirectorySpec(consumed.providerId);
    try {
      const redirectUri = getOAuthRedirectUri(process.env, '/auth/callback');
      const tokenRes = await exchangeProviderOAuthCode(consumed.providerId, {
        code,
        redirectUri,
        env: process.env,
      });
      let accountMeta = tokenRes.accountMeta || null;
      try {
        const probed = await probeProviderAccountMeta(consumed.providerId, tokenRes.accessToken);
        if (probed?.label) accountMeta = probed;
      } catch {}

      await wsMcp.upsertCuratedConnector({
        providerId: consumed.providerId,
        authToken: tokenRes.accessToken,
        refreshToken: tokenRes.refreshToken,
        tokenType: tokenRes.tokenType,
        expiresAtMs: tokenRes.expiresAtMs,
        authMethod: 'oauth',
        accountMeta,
        writePolicy: 'ask',
      });

      return res.status(200).type('html').send(
        renderOAuthCallbackHtml(true, {
          providerId: consumed.providerId,
          providerName: spec?.name || consumed.providerId,
        })
      );
    } catch (err: unknown) {
      return res.status(500).type('html').send(
        renderOAuthCallbackHtml(false, {
          providerId: consumed.providerId,
          error: String((err as { message?: unknown })?.message || 'OAuth token exchange failed'),
        })
      );
    }
  });
}
