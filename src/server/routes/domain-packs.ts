import type { Express, Request, Response } from 'express';
import type { ServerRuntimeContext } from '../types.js';

export function registerDomainPackRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.get('/api/domain-packs', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsCtx =
      (await ctx.localEdge.getWorkspaceContextAsync?.(tenant.workspaceId)) ||
      ctx.localEdge.getWorkspaceContext(tenant.workspaceId);
    res.json({ ok: true, workspaceId: tenant.workspaceId, ...wsCtx.getDomainPacksState() });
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
    return res.json(out);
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
    return res.json(out);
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
    return res.json(out);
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
    return res.json(out);
  });
}
