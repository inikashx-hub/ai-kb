import type { Express, Request, Response } from 'express';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack } from '../../../web/lib/domain-packs-core.mjs';
import { WORKSPACE_OAUTH_SCOPES, WORKSPACE_SLOTS } from '../../../web/lib/workspace-core.mjs';
import { DEPLOY_TARGET_PLATFORMS, buildDeploymentTemplates } from '../../../web/lib/deploy-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID } from '../../../web/lib/tenancy-core.mjs';
import { getOAuthAppUrl } from '../../../server-oauth-mcp.mjs';
import { DEFAULT_PRIMARY_TEXT_MODEL } from '../../../server-keys.mjs';
import { readPublicFirebaseConfig } from '../config/env.js';
import type { ServerRuntimeContext } from '../types.js';

export function registerHealthDeployRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.get('/api/project/firebase-config', (_req: Request, res: Response) => {
    const cfg = readPublicFirebaseConfig();
    if (!cfg) {
      return res
        .status(404)
        .json({ ok: false, configured: false, error: 'firebase-applet-config.json is not present.' });
    }
    return res.json({ ok: true, configured: true, config: cfg });
  });

  app.get('/healthz', (_req: Request, res: Response) => {
    const readiness = ctx.getServerRuntimeReadiness();
    const postgresEnabled = Boolean(ctx.pgPool && (ctx.tenantDb?.mode === 'postgres' || ctx.localEdge?.isPg));
    const redisEnabled = Boolean(ctx.coordinator?.isRemoteEnabled?.());
    return res.status(readiness.ok ? 200 : 503).json({
      ok: readiness.ok,
      status: readiness.ok ? 'ok' : 'degraded',
      ready: Boolean(ctx.localEdge),
      uptimeSec: Math.round(process.uptime()),
      port: ctx.config.port,
      browserRunner: readiness.browserRunner,
      chromiumReady: readiness.chromiumReady,
      browserPool: readiness.browserPool,
      browserIsolationMode: readiness.browserIsolationMode,
      sharedBrowserPoolDisabled: readiness.sharedBrowserPoolDisabled,
      microVmBrowserReady: readiness.microVmBrowserReady,
      sandboxReady: readiness.sandboxReady,
      sandboxMode: readiness.sandboxMode,
      isolationTier: readiness.isolationTier,
      microVmWorkerAvailable: readiness.microVmWorkerAvailable,
      microVmDriver: readiness.microVmDriver,
      egressTlsMitmEnabled: readiness.egressTlsMitmEnabled,
      requireIsolation: readiness.requireIsolation,
      allowUnisolatedDev: readiness.allowUnisolatedDev,
      dockerAvailable: readiness.dockerAvailable,
      bwrapAvailable: readiness.bwrapAvailable,
      defaultNetworkPolicy: readiness.defaultNetworkPolicy,
      snapshotFormat: readiness.snapshotFormat,
      profilesPersistent: Boolean(readiness.profilesPersistent),
      companionOptional: Boolean(readiness.companionOptional),
      workerSchedulerActive: readiness.workerSchedulerActive,
      dataDirWritable: readiness.dataDirWritable,
      postgresEnabled,
      postgresMode: postgresEnabled ? 'postgres' : 'sqlite',
      redisEnabled,
      redisMode: ctx.coordinator?.isClustered ? ctx.coordinator?.clusterMode || 'single' : 'memory',
      objectStoreMode: String(ctx.tenantObjectStore?.mode || 'local_disk'),
      replicaId: String(ctx.coordinator?.replicaId || ''),
    });
  });

  app.get('/api/deploy/template', (_req: Request, res: Response) => {
    const readiness = ctx.getServerRuntimeReadiness();
    const appUrl = getOAuthAppUrl(process.env);
    return res.json({
      ok: true,
      readiness,
      platforms: DEPLOY_TARGET_PLATFORMS,
      templates: buildDeploymentTemplates({
        port: ctx.config.port,
        dataDir: process.env.AIKB_DATA_DIR || '/data',
        appUrl,
      }),
    });
  });

  app.get('/api/project/health', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, {
      minRole: 'viewer',
      requireAuthenticatedIfLocked: false,
    });
    const readiness = ctx.getServerRuntimeReadiness();
    const fbCfg = readPublicFirebaseConfig();
    const wsId = tenant.ok ? tenant.workspaceId : DEFAULT_PERSONAL_WORKSPACE_ID;
    const { keys, hasByok } = tenant.ok
      ? await ctx.resolveEffectiveGeminiKeysForWorkspace(wsId)
      : { keys: ctx.getGeminiApiKeys(), hasByok: false };
    const wsCtx = tenant.ok
      ? (await ctx.localEdge?.getWorkspaceContextAsync?.(wsId)) ||
        ctx.localEdge?.getWorkspaceContext?.(wsId) ||
        ctx.localEdge
      : null;
    const activePack = tenant.ok
      ? await ctx.resolveRequestDomainPackAsync(req, null, wsId)
      : getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
    const packSlots =
      Array.isArray(activePack?.workspaceSlots) && activePack.workspaceSlots.length
        ? activePack.workspaceSlots
        : WORKSPACE_SLOTS;
    const needsBootstrap = await ctx.localEdge?.authService?.needsInitialBootstrap?.();
    const vaultStatuses =
      tenant.ok && wsCtx
        ? wsCtx.getWorkspaceVaultStatusesAsync
          ? await wsCtx.getWorkspaceVaultStatusesAsync({ packId: activePack?.id, slotDefs: packSlots })
          : wsCtx.getWorkspaceVaultStatusesSync?.({ packId: activePack?.id, slotDefs: packSlots }) || []
        : [];
    const quotaSummary = wsCtx?.getQuotaSummary ? await wsCtx.getQuotaSummary() : null;
    const activeConcurrentRuns = tenant.ok
      ? ctx.serverRunStore.countActiveRunningRunsAsync
        ? await ctx.serverRunStore.countActiveRunningRunsAsync({ workspaceId: wsId })
        : ctx.serverRunStore.countActiveRunningRuns({ workspaceId: wsId })
      : 0;
    const postgresEnabled = Boolean(ctx.pgPool && (ctx.tenantDb?.mode === 'postgres' || ctx.localEdge?.isPg));
    const redisEnabled = Boolean(
      ctx.coordinator?.isRemoteEnabled?.() || ctx.coordinator?.isClustered || ctx.coordinator?.isDistributed
    );
    const isAuthenticated = tenant.ok && tenant.mode !== 'unbootstrapped_default';
    const tavilyConfigured = Boolean(String(process.env.TAVILY_API_KEY || '').trim());
    const exaConfigured = Boolean(String(process.env.EXA_API_KEY || '').trim());
    const baseHealth = {
      ok: true,
      serverAiAvailable: keys.length > 0,
      backgroundJobsAvailable: keys.length > 0,
      mcpAvailable: true,
      tavilyConfigured,
      exaConfigured,
      dualSerpReady: tavilyConfigured && exaConfigured,
      hasByok: isAuthenticated ? hasByok : false,
      role: tenant.ok ? tenant.role : null,
      userId: isAuthenticated ? tenant.userId : null,
      authenticated: isAuthenticated,
      needsBootstrap: Boolean(needsBootstrap),
      workspaceOAuthConfigured: Boolean(fbCfg?.apiKey && fbCfg?.authDomain),
      activeDomainPackId: activePack?.id || DEFAULT_DOMAIN_PACK_ID,
      workspaceSlots: packSlots.map((s: any) => ({ id: s.id, label: s.label, shortLabel: s.shortLabel })),
      workspaceVaultConnectedCount: isAuthenticated ? vaultStatuses.filter((s: any) => s.connected).length : 0,
      workspaceScopes: WORKSPACE_OAUTH_SCOPES,
      model: DEFAULT_PRIMARY_TEXT_MODEL,
      postgresEnabled,
    };
    if (!isAuthenticated) {
      return res.json(baseHealth);
    }
    return res.json({
      ...baseHealth,
      workspaceId: wsId,
      browserRunner: readiness.browserRunner,
      chromiumReady: readiness.chromiumReady,
      browserPool: readiness.browserPool,
      browserIsolationMode: readiness.browserIsolationMode,
      sharedBrowserPoolDisabled: readiness.sharedBrowserPoolDisabled,
      microVmBrowserReady: readiness.microVmBrowserReady,
      sandboxReady: Boolean(ctx.serverSandbox),
      sandboxMode: readiness.sandboxMode,
      isolationTier: readiness.isolationTier,
      microVmWorkerAvailable: readiness.microVmWorkerAvailable,
      microVmDriver: readiness.microVmDriver,
      egressTlsMitmEnabled: readiness.egressTlsMitmEnabled,
      requireIsolation: readiness.requireIsolation,
      allowUnisolatedDev: readiness.allowUnisolatedDev,
      dockerAvailable: readiness.dockerAvailable,
      bwrapAvailable: readiness.bwrapAvailable,
      defaultNetworkPolicy: readiness.defaultNetworkPolicy,
      snapshotFormat: readiness.snapshotFormat,
      profilesPersistent: Boolean(readiness.profilesPersistent),
      companionOptional: Boolean(readiness.companionOptional),
      workerSchedulerActive: readiness.workerSchedulerActive,
      dataDir: readiness.dataDir,
      postgresMode: postgresEnabled ? 'postgres' : 'sqlite',
      redisEnabled,
      redisMode: ctx.coordinator?.isClustered ? ctx.coordinator?.clusterMode || 'single' : 'memory',
      objectStoreMode: String(ctx.tenantObjectStore?.mode || 'local_disk'),
      replicaId: String(ctx.coordinator?.replicaId || ''),
      keyCount: keys.length,
      quota: quotaSummary,
      activeConcurrentRuns,
    });
  });

  app.get('/api/project/quota', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge?.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) ||
      ctx.localEdge;
    const { hasByok } = await ctx.resolveEffectiveGeminiKeysForWorkspace(tenant.workspaceId);
    const wsRecord = await ctx.localEdge?.authService?.getWorkspaceRecord?.(tenant.workspaceId).catch(() => null);
    const quotaSummary = wsCtx?.getQuotaSummary ? await wsCtx.getQuotaSummary() : null;
    const activeRuns = ctx.serverRunStore?.countActiveRunningRunsAsync
      ? await ctx.serverRunStore.countActiveRunningRunsAsync({ workspaceId: tenant.workspaceId })
      : ctx.serverRunStore.countActiveRunningRuns({ workspaceId: tenant.workspaceId });
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      role: tenant.role,
      hasByok,
      quotaPolicy: wsRecord?.quotaPolicy || {},
      activeConcurrentRuns: activeRuns,
      quota: quotaSummary,
    });
  });

  app.get('/api/project/plan-cache', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const planCache = ctx.getPlanCacheForWorkspace?.(tenant.workspaceId);
    if (!planCache) {
      return res.json({ ok: true, workspaceId: tenant.workspaceId, stats: null, templates: [] });
    }
    const includeInvalidated = String(req.query?.includeInvalidated || '') === '1';
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      stats: planCache.getStats(),
      templates: planCache.listTemplates({ workspaceId: tenant.workspaceId, includeInvalidated }),
    });
  });

  app.delete('/api/project/plan-cache/:templateId?', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const planCache = ctx.getPlanCacheForWorkspace?.(tenant.workspaceId);
    if (!planCache) {
      return res.json({ ok: true, cleared: false });
    }
    const tplId = String(req.params?.templateId || '').trim();
    if (tplId) {
      const ok = planCache.invalidateTemplate(tplId, 'user_requested_invalidation');
      return res.json({ ok: true, invalidated: ok, templateId: tplId, stats: planCache.getStats() });
    }
    planCache.clear();
    return res.json({ ok: true, cleared: true, stats: planCache.getStats() });
  });

  app.get('/api/project/sleep-compute', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const mgr = ctx.getSleepComputeForWorkspace?.(tenant.workspaceId);
    if (!mgr) {
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        stats: null,
        consolidatedState: null,
        inferences: [],
        followupDrafts: [],
      });
    }
    const snap = mgr.getSnapshot();
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      stats: mgr.getStats(),
      consolidatedState: snap.consolidatedState,
      inferences: snap.inferences,
      followupDrafts: snap.followupDrafts,
    });
  });

  app.post('/api/project/sleep-compute/run', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const triggerKind = body.triggerKind === 'webhook_burst' || body.triggerKind === 'idle_gap'
      ? body.triggerKind
      : 'manual';
    const out = await ctx.triggerWorkspaceSleepComputeAsync?.(tenant.workspaceId, {
      triggerKind,
      force: body.force === true,
      ignoreIdleGapCheck: body.ignoreIdleGapCheck === true || triggerKind === 'manual',
      threadId: String(body.threadId || '').slice(0, 80),
      topicScope: String(body.topicScope || '').slice(0, 120),
      recentMessages: Array.isArray(body.recentMessages) ? body.recentMessages : undefined,
      ingestedEvents: Array.isArray(body.ingestedEvents) ? body.ingestedEvents : undefined,
    });
    const mgr = ctx.getSleepComputeForWorkspace?.(tenant.workspaceId);
    const snap = mgr?.getSnapshot?.() || { consolidatedState: null, inferences: [], followupDrafts: [] };
    return res.json({
      ok: Boolean(out?.ok !== false),
      ...(out || {}),
      workspaceId: tenant.workspaceId,
      stats: mgr?.getStats?.() || null,
      consolidatedState: snap.consolidatedState,
      inferences: snap.inferences,
      followupDrafts: snap.followupDrafts,
    });
  });

  app.delete('/api/project/sleep-compute', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const mgr = ctx.getSleepComputeForWorkspace?.(tenant.workspaceId);
    if (!mgr) {
      return res.json({ ok: true, cleared: false });
    }
    mgr.clear();
    return res.json({ ok: true, cleared: true, stats: mgr.getStats() });
  });
}
