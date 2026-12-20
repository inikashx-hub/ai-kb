import type { Express, Request, Response } from 'express';
import type { ServerRuntimeContext } from '../types.js';

export function registerDomainPackRoutes(app: Express, ctx: ServerRuntimeContext): void {
  const getSyncedKernel = async (workspaceId: string) => {
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(workspaceId);
    const state = wsCtx.getDomainPacksState();
    const kernel = ctx.kernelRuntime?.syncWorkspacePacks?.(workspaceId, state) || null;
    return { wsCtx, state, kernel };
  };

  app.get('/api/domain-packs', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { state } = await getSyncedKernel(tenant.workspaceId);
    const kernelSummary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, state) || null;
    return res.json({ ok: true, workspaceId: tenant.workspaceId, ...state, ...(kernelSummary ? { kernel: kernelSummary } : {}) });
  });

  app.post('/api/domain-packs/active', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site Domain Pack switch rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(tenant.workspaceId);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = wsCtx.setActiveDomainPackId(String(body.packId || body.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    const kernelSummary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, wsCtx.getDomainPacksState()) || null;
    return res.json({ ...out, ...(kernelSummary ? { kernel: kernelSummary } : {}) });
  });

  app.put('/api/domain-packs/:id', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site Domain Pack save rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(tenant.workspaceId);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = wsCtx.upsertDomainPack(body, String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    const kernelSummary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, wsCtx.getDomainPacksState()) || null;
    return res.json({ ...out, ...(kernelSummary ? { kernel: kernelSummary } : {}) });
  });

  app.delete('/api/domain-packs/:id', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site Domain Pack delete rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(tenant.workspaceId);
    const out = wsCtx.deleteOrResetDomainPack(String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 404).json(out);
    const kernelSummary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, wsCtx.getDomainPacksState()) || null;
    return res.json({ ...out, ...(kernelSummary ? { kernel: kernelSummary } : {}) });
  });

  app.post('/api/domain-packs/import', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site Domain Pack import rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(tenant.workspaceId);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawText =
      typeof body.rawText === 'string'
        ? body.rawText
        : typeof body.text === 'string'
          ? body.text
          : typeof body.content === 'string'
            ? body.content
            : JSON.stringify(body.pack || body);
    const out = wsCtx.importDomainPack(rawText, { activate: body.activate === true });
    if (!out.ok) return res.status(out.status || 400).json(out);
    const kernelSummary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, wsCtx.getDomainPacksState()) || null;
    return res.json({ ...out, ...(kernelSummary ? { kernel: kernelSummary } : {}) });
  });

  // Microkernel introspection & cross-pack bridge management routes
  app.get('/api/kernel/status', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { state } = await getSyncedKernel(tenant.workspaceId);
    const summary = ctx.kernelRuntime?.getWorkspaceKernelSummary?.(tenant.workspaceId, state);
    if (!summary) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    return res.json({ ok: true, ...summary });
  });

  app.get('/api/kernel/route', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    const packId = typeof req.query.packId === 'string' && req.query.packId.trim()
      ? req.query.packId.trim()
      : undefined;
    try {
      const plan = kernel.routeRun({ packId });
      return res.json({ ok: true, workspaceId: tenant.workspaceId, plan });
    } catch (err: any) {
      return res.status(404).json({ ok: false, error: String(err?.message || 'Pack not found') });
    }
  });

  app.get('/api/kernel/commands', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    const packId = typeof req.query.packId === 'string' && req.query.packId.trim()
      ? req.query.packId.trim()
      : kernel.getActivePack()?.id;
    if (!packId || !kernel.getPack(packId)) {
      return res.status(404).json({ ok: false, error: `Unknown pack "${packId || ''}".` });
    }
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      packId,
      commands: kernel.listCommandsForPack(packId),
    });
  });

  app.get('/api/kernel/evidence', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      verification: kernel.verifyEvidence(),
      entries: kernel.getEvidenceLog(),
    });
  });

  app.get('/api/kernel/bridges', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    return res.json({ ok: true, workspaceId: tenant.workspaceId, bridges: kernel.listBridges() });
  });

  app.post('/api/kernel/bridges', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site kernel bridge grant rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const grant = kernel.grantBridge({
        fromPackId: String(body.fromPackId || ''),
        toPackId: String(body.toPackId || ''),
        keyPrefix: String(body.keyPrefix || ''),
        reason: String(body.reason || ''),
        grantedBy: String(tenant.userId || tenant.role || 'admin'),
        expiresAt: typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt.trim() : null,
      });
      return res.status(201).json({ ok: true, workspaceId: tenant.workspaceId, grant });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Invalid bridge grant') });
    }
  });

  app.delete('/api/kernel/bridges/:id', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site kernel bridge revoke rejected.' });
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const { kernel } = await getSyncedKernel(tenant.workspaceId);
    if (!kernel) return res.status(503).json({ error: 'Kernel runtime unavailable.' });
    const removed = kernel.revokeBridge(String(req.params.id || ''));
    if (!removed) return res.status(404).json({ ok: false, error: 'Bridge grant not found.' });
    return res.json({ ok: true, workspaceId: tenant.workspaceId, revokedId: String(req.params.id || '') });
  });
}
