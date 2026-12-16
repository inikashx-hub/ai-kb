import type { Express, NextFunction, Request, Response } from 'express';
import { validateEdgeRelayTargetUrl } from '../../../web/lib/project-core.mjs';
import type { ServerRuntimeContext } from '../types.js';

export function registerEdgeRelayRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.use('/api/edge', (req: Request, res: Response, next: NextFunction) => {
    if (!ctx.localEdge?.router) {
      return res
        .status(503)
        .json({ error: 'AI KB server is initializing edge router.', code: 'SERVER_INITIALIZING' });
    }
    return ctx.localEdge.router(req, res, next);
  });

  app.use('/api/node', (req: Request, res: Response, next: NextFunction) => {
    if (!ctx.localEdge?.router) {
      return res
        .status(503)
        .json({ error: 'AI KB server is initializing node router.', code: 'SERVER_INITIALIZING' });
    }
    req.url = `/node${req.url}`;
    return ctx.localEdge.router(req, res, next);
  });

  app.post('/api/edge-relay', async (req: Request, res: Response) => {
    const { url, method = 'GET', headers = {}, body = null } = req.body || {};
    const check = validateEdgeRelayTargetUrl(url);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }
    const cleanMethod = String(method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(cleanMethod)) {
      return res.status(405).json({ error: 'Unsupported relay method.' });
    }

    const fwdHeaders = new Headers();
    if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers)) {
        const lower = String(k || '').toLowerCase();
        if (
          ['authorization', 'x-workspace-token', 'x-google-workspace-tokens', 'x-domain-pack-id', 'content-type'].includes(
            lower
          ) &&
          typeof v === 'string' &&
          v
        ) {
          fwdHeaders.set(k, v.slice(0, 16384));
        }
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28_000);
    try {
      const fetchOpts: RequestInit = {
        method: cleanMethod,
        headers: fwdHeaders,
        redirect: 'error',
        signal: ctrl.signal,
      };
      if (cleanMethod !== 'GET' && body !== null && body !== undefined) {
        fetchOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
        if (!fwdHeaders.has('Content-Type')) {
          fwdHeaders.set('Content-Type', 'application/json');
        }
      }
      const upstream = await fetch(check.url, fetchOpts);
      const ct = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'no-store');
      return res.send(text);
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Edge relay request timed out'
          : err?.message || 'Unable to reach Cloudflare Worker';
      return res.status(502).json({ error: msg });
    } finally {
      clearTimeout(timer);
    }
  });
}
