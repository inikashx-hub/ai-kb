import type { Express, Request, Response } from 'express';
import {
  ChromiumUnavailableError,
  clearShadowApiRoutes,
  getBrowserPoolStatus,
  getShadowRouteGraphStatus,
  listShadowApiRoutes,
  runWebBrowseExtract,
  runWebInteractiveStep,
  runWebVisualPreview,
  warmUpBrowserPool,
} from '../../../server-browser.mjs';
import { extractTransientWorkspaceTokens } from '../../../web/lib/workspace-core.mjs';
import { inspectOutboundPayloadDlp, scanAndSanitizeInboundContent } from '../../../web/lib/security-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID, sanitizeTenantId } from '../../../web/lib/tenancy-core.mjs';
import type { ServerRuntimeContext } from '../types.js';

export function registerBrowserTakeoverRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/browser/warm', async (req: Request, res: Response) => {
    const authCheck = ctx.authorizeExpressSandboxRequest(req);
    if (!authCheck.ok) return res.status(403).json({ error: authCheck.error });
    const tenant =
      authCheck.mode === 'bearer'
        ? { ok: true, status: 200, error: '' }
        : await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    try {
      const browserIso = ctx.browserSessionRuntime?.getBrowserIsolationStatus?.();
      if (browserIso?.sharedPoolDisabled) {
        return res.json({
          ok: true,
          warm: false,
          skippedSharedPool: true,
          browserIsolationMode: browserIso.browserIsolationMode,
          browserPool: getBrowserPoolStatus(),
        });
      }
      const warmed = await warmUpBrowserPool();
      return res.status(warmed.ok ? 200 : 503).json({
        ...warmed,
        browserPool: getBrowserPoolStatus(),
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: String(err?.message || 'Warm browser startup failed') });
    }
  });

  app.post('/api/browser/run', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    if (body.workspaceId && sanitizeTenantId(body.workspaceId) !== tenant.workspaceId) {
      return res.status(403).json({ error: 'Workspace mismatch in browser request.' });
    }
    const dlp = inspectOutboundPayloadDlp('web_browse_extract', body);
    if (dlp.blocked) {
      return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
    }
    try {
      const out = await runWebBrowseExtract(
        {
          url: String(body.url || ''),
          selector: String(body.selector || ''),
          sessionId: String(body.sessionId || ''),
          keepSession: Boolean(body.keepSession),
          workspaceId: tenant.workspaceId,
          navigate: body.navigate,
          maxChars: Number(body.maxChars) || 12000,
          allowHttpFallback: Boolean(body.allowHttpFallback),
          bypassShadowCache: Boolean(body.bypassShadowCache),
        },
        { sessionRuntime: ctx.browserSessionRuntime }
      );
      const scan = scanAndSanitizeInboundContent(out.textMarkdown || '', {
        sourceKind: 'web',
        sourceName: out.url || body.url || '',
      });
      return res.json({
        ...out,
        textMarkdown: scan.text,
        markdown: scan.text,
        wrappedContent: scan.wrappedText,
        security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
      });
    } catch (err: any) {
      if (err instanceof ChromiumUnavailableError) {
        return res.status(503).json({
          ok: false,
          chromiumUnavailable: true,
          httpFallbackAvailable: err.canHttpFallback !== false,
          reason: err.reason,
          error: err.message,
        });
      }
      return res.status(err?.status || 500).json({ error: String(err?.message || 'Browser extraction failed') });
    }
  });

  app.post('/api/browser/step', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    if (body.workspaceId && sanitizeTenantId(body.workspaceId) !== tenant.workspaceId) {
      return res.status(403).json({ error: 'Workspace mismatch in browser step.' });
    }
    const dlp = inspectOutboundPayloadDlp('web_interactive_step', body);
    if (dlp.blocked) {
      return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
    }
    try {
      const out: any = await runWebInteractiveStep(
        {
          url: String(body.url || ''),
          action: String(body.action || 'click'),
          selector: String(body.selector || ''),
          somId: Number(body.somId || 0),
          backendNodeId: Number(body.backendNodeId || 0),
          x: body.x ?? null,
          y: body.y ?? null,
          key: String(body.key || ''),
          deltaX: Number(body.deltaX || 0),
          deltaY: Number(body.deltaY || 0),
          sessionId: String(body.sessionId || ''),
          workspaceId: tenant.workspaceId,
          navigate: body.navigate,
          value: body.value ?? body.text ?? '',
          approved: body.approved === true,
          submitConfirm: body.submitConfirm === true,
          maxChars: Number(body.maxChars) || 10000,
        },
        { sessionRuntime: ctx.browserSessionRuntime }
      );
      if (!out.ok) {
        return res.status(422).json(out);
      }
      const scan = scanAndSanitizeInboundContent(out.textMarkdown || '', {
        sourceKind: 'web',
        sourceName: out.url || body.url || '',
      });
      return res.json({
        ...out,
        textMarkdown: scan.text,
        markdown: scan.text,
        wrappedContent: scan.wrappedText,
        security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: String(err?.message || 'Browser interactive step failed') });
    }
  });

  app.post('/api/browser/preview', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    const dlp = inspectOutboundPayloadDlp('web_browse_extract', body);
    if (dlp.blocked) {
      return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
    }
    try {
      const out = await runWebVisualPreview(
        {
          url: String(body.url || ''),
          selector: String(body.selector || ''),
          sessionId: String(body.sessionId || ''),
          maxChars: Number(body.maxChars) || 4000,
          allowHttpFallback: Boolean(body.allowHttpFallback),
        },
        { sessionRuntime: ctx.browserSessionRuntime }
      );
      if (out.chromiumUnavailable) {
        return res.status(503).json(out);
      }
      if (out.screenshotDataUrl) ctx.cacheBrowserPreview(out.url, out.screenshotDataUrl);
      return res.json(out);
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: String(err?.message || 'Browser preview failed') });
    }
  });

  app.get('/api/browser/takeover', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const rawSessions = ctx.browserSessionRuntime.listSessionsAsync
      ? await ctx.browserSessionRuntime.listSessionsAsync()
      : ctx.browserSessionRuntime.listSessions();
    const sessions = (rawSessions || []).filter(
      (s: any) => sanitizeTenantId(s.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) === tenant.workspaceId
    );
    res.json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, sessions });
  });

  app.get('/api/browser/takeover/:sessionId', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const session = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (!session) return res.status(404).json({ ok: false, error: 'Browser takeover session not found.' });
    if (sanitizeTenantId(session.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    return res.json({ ok: true, session });
  });

  app.post('/api/browser/takeover/open', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site browser takeover rejected.' });
    const body = req.body || {};
    if (body.workspaceId && sanitizeTenantId(body.workspaceId) !== tenant.workspaceId) {
      return res.status(403).json({ error: 'Workspace mismatch in browser takeover open.' });
    }
    try {
      const session = await ctx.browserSessionRuntime.openOrParkSession({
        sessionId: body.sessionId || '',
        runId: body.runId || '',
        jobId: body.jobId || '',
        threadId: body.threadId || '',
        workspaceId: tenant.workspaceId,
        url: String(body.url || ''),
        title: String(body.title || ''),
        controller: 'human',
        reason: String(body.reason || 'manual_takeover'),
      });
      return res.json({ ok: true, session });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to open browser takeover session') });
    }
  });

  // Privacy Mode action endpoint: strictly never logs or returns keystrokes or password values
  app.post('/api/browser/takeover/:sessionId/action', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site browser takeover action rejected.' });
    const existing = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Browser takeover session not found.' });
    if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    const body = req.body || {};
    try {
      const out = await ctx.browserSessionRuntime.performHumanAction(req.params.sessionId, {
        action: body.action || 'click',
        selector: body.selector || '',
        somId: Number(body.somId || 0),
        backendNodeId: Number(body.backendNodeId || 0),
        text: typeof body.text === 'string' ? body.text : '',
        isPassword: Boolean(body.isPassword),
      });
      if (!out.ok) return res.status(404).json(out);
      return res.json(out);
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Browser takeover action failed') });
    }
  });

  app.post('/api/browser/takeover/:sessionId/handback', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site browser handback rejected.' });
    const existing = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Browser takeover session not found.' });
    if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    try {
      const out = await ctx.browserSessionRuntime.handBackToAgent(req.params.sessionId);
      if (!out.ok) return res.status(404).json(out);
      const s = out.session;
      let resumedJob: any = null;
      const existingJob = s?.jobId ? await ctx.serverJobStore.getJob(s.jobId) : null;
      if (s?.jobId && existingJob?.status === 'paused_browser_takeover') {
        const { keys: wsKeys } = await ctx.resolveEffectiveGeminiKeysForWorkspace(tenant.workspaceId);
        resumedJob = await ctx.orchestrator.launchResumedBackgroundJob(s.jobId, {
          appendUserPrompt: `Manual browser takeover complete at ${s.url || 'target portal'} (sessionId: ${s.sessionId}). Continue the task using the authenticated browser session.`,
          workspaceTokens: extractTransientWorkspaceTokens(req),
          keys: wsKeys,
        });
      } else if (s?.runId) {
        const existingRun = await ctx.serverRunStore.getRun(s.runId);
        if (existingRun?.status === 'paused_browser_takeover') {
          await ctx.serverRunStore.appendStep(s.runId, {
            round: existingRun?.currentRound || 0,
            kind: 'browser_takeover',
            toolName: 'handback',
            status: 'done',
            summary: 'Human handed browser control back to agent (Privacy Mode active; no credentials logged).',
          });
          await ctx.serverRunStore.updateRunState(s.runId, 'running', { pendingToolAction: null });
        }
      }
      return res.json({ ok: true, session: s, resumedJob: resumedJob?.job || null });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Browser handback failed') });
    }
  });

  app.get('/api/browser/shadow-routes', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const routes = listShadowApiRoutes(tenant.workspaceId);
    const stats = getShadowRouteGraphStatus(tenant.workspaceId);
    return res.json({ ok: true, workspaceId: tenant.workspaceId, stats, routes });
  });

  app.delete('/api/browser/shadow-routes', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site shadow route reset rejected.' });
    const removed = clearShadowApiRoutes(tenant.workspaceId);
    return res.json({ ok: true, workspaceId: tenant.workspaceId, removed });
  });

  app.delete('/api/browser/takeover/:sessionId', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site browser close rejected.' });
    const existing = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (existing && sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    const out = await ctx.browserSessionRuntime.closeSession(req.params.sessionId);
    return res.status(out.ok ? 200 : 404).json(out);
  });
}
