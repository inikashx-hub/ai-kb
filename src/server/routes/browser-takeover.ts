import type { Express, Request, Response } from 'express';
import {
  ChromiumUnavailableError,
  clearShadowApiRoutes,
  getBrowserPoolStatus,
  getShadowRouteGraphStatus,
  isOriginAllowedForCredential,
  listShadowApiRoutes,
  runVisualUiRegressionCheck,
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
  const visualBaselines = new Map<string, { screenshotHash: string; interactiveCount: number; title: string; loginWallDetected: boolean; savedAt: string }>();
  const setVisualBaseline = (wsId: string, url: string, snap: { screenshotHash: string; interactiveCount: number; title: string; loginWallDetected: boolean }) => {
    const key = `${wsId}::${String(url || '').trim().toLowerCase()}`;
    visualBaselines.set(key, { ...snap, savedAt: new Date().toISOString() });
    if (visualBaselines.size > 200) {
      const oldest = visualBaselines.keys().next().value;
      if (oldest) visualBaselines.delete(oldest);
    }
  };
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
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: String((err as { message?: unknown })?.message || 'Warm browser startup failed') });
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
      const scan = scanAndSanitizeInboundContent(String(out.textMarkdown || ''), {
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
    } catch (err: unknown) {
      if (err instanceof ChromiumUnavailableError) {
        const chromErr = err as { canHttpFallback?: boolean; reason?: unknown; message?: unknown };
        return res.status(503).json({
          ok: false,
          chromiumUnavailable: true,
          httpFallbackAvailable: chromErr.canHttpFallback !== false,
          reason: chromErr.reason,
          error: chromErr.message,
        });
      }
      const errObj = err as { status?: number; message?: unknown };
      return res.status(errObj?.status || 500).json({ error: String(errObj?.message || 'Browser extraction failed') });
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
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: unknown };
      return res.status(errObj?.status || 500).json({ error: String(errObj?.message || 'Browser interactive step failed') });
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
      if (out.screenshotDataUrl) ctx.cacheBrowserPreview(out.url || '', String(out.screenshotDataUrl));
      return res.json(out);
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: unknown };
      return res.status(errObj?.status || 500).json({ error: String(errObj?.message || 'Browser preview failed') });
    }
  });

  app.post('/api/browser/visual-check', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    if (body.workspaceId && sanitizeTenantId(body.workspaceId) !== tenant.workspaceId) {
      return res.status(403).json({ error: 'Workspace mismatch in visual regression check.' });
    }
    const url = String(body.url || '').trim();
    if (!url) return res.status(400).json({ ok: false, error: 'url is required for visual regression check.' });
    const dlp = inspectOutboundPayloadDlp('web_browse_extract', body);
    if (dlp.blocked) {
      return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
    }
    const baselineKey = `${tenant.workspaceId}::${url.toLowerCase()}`;
    const baseline = body.baseline && typeof body.baseline === 'object'
      ? body.baseline
      : (visualBaselines.get(baselineKey) || null);
    try {
      const out = await runVisualUiRegressionCheck(
        {
          url,
          selector: String(body.selector || ''),
          sessionId: String(body.sessionId || ''),
          baseline,
          consoleErrors: Array.isArray(body.consoleErrors) ? body.consoleErrors : [],
          maxChars: Number(body.maxChars) || 4000,
          timeoutMs: Number(body.timeoutMs) || 15000,
          allowHttpFallback: Boolean(body.allowHttpFallback),
        },
        { sessionRuntime: ctx.browserSessionRuntime }
      );
      if (out.screenshotDataUrl) ctx.cacheBrowserPreview(out.url || url, String(out.screenshotDataUrl));
      if (out.ok && !out.loginWall?.detected && (body.saveBaseline === true || !baseline)) {
        setVisualBaseline(tenant.workspaceId, String(out.url || url), {
          screenshotHash: String(out.screenshotHash || ''),
          interactiveCount: Number(out.interactiveCount || 0),
          title: String(out.title || ''),
          loginWallDetected: false,
        });
      }
      if (out.credentialPrompt) {
        ctx.getWsGateway?.()?.broadcastEdgeEvent?.({
          type: 'browser_credential_prompt',
          workspaceId: tenant.workspaceId,
          prompt: out.credentialPrompt,
          ts: new Date().toISOString(),
        });
      }
      return res.status(out.chromiumUnavailable ? 503 : 200).json(out);
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: unknown };
      return res.status(errObj?.status || 500).json({ ok: false, error: String(errObj?.message || 'Visual regression check failed') });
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
    return res.json({ ok: true, runtime: 'express', workspaceId: tenant.workspaceId, sessions });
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
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: String((err as { message?: unknown })?.message || 'Failed to open browser takeover session') });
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
        ...(typeof body.privacyMode === 'boolean' ? { privacyMode: body.privacyMode } : {}),
      });
      if (!out.ok) return res.status(404).json(out);
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: String((err as { message?: unknown })?.message || 'Browser takeover action failed') });
    }
  });

  app.post('/api/browser/takeover/:sessionId/privacy', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site privacy toggle rejected.' });
    const existing = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Browser takeover session not found.' });
    if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.privacyMode !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'Boolean privacyMode is required.' });
    }
    try {
      const out = await ctx.browserSessionRuntime.dispatchLiveInput(req.params.sessionId, {
        type: 'privacy',
        privacyMode: body.privacyMode,
      });
      if (!out?.ok) return res.status(400).json(out);
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        error: String((err as { message?: unknown })?.message || 'Failed to update privacy mode'),
      });
    }
  });

  // Out-of-band credential prompt submission: strictly origin-guarded, Privacy Mode enforced,
  // never logs, persists, returns, or echoes secret values to chat transcripts.
  app.post('/api/browser/takeover/:sessionId/credentials', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site credential submission rejected.' });
    const existing = ctx.browserSessionRuntime.getSessionPublicStateAsync
      ? await ctx.browserSessionRuntime.getSessionPublicStateAsync(req.params.sessionId)
      : ctx.browserSessionRuntime.getSessionPublicState(req.params.sessionId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Browser takeover session not found.' });
    if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
      return res.status(403).json({ ok: false, error: 'Browser takeover session belongs to another workspace.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const targetUrl = String(body.url || existing.url || '').trim();
    const allowedOrigins = Array.isArray(body.allowedOrigins)
      ? body.allowedOrigins.map((o: any) => String(o || '').trim()).filter((o: string) => o && o !== '*')
      : [];
    if (!allowedOrigins.length || !targetUrl || !isOriginAllowedForCredential(targetUrl, allowedOrigins)) {
      return res.status(403).json({
        ok: false,
        injected: false,
        echoedToChat: false,
        error: 'Origin guard blocked credential submission: explicit matching allowedOrigins are required.',
      });
    }
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const totp = typeof body.totp === 'string' ? body.totp : '';
    const fieldTypes: string[] = [];
    if (username) fieldTypes.push('username');
    if (password) fieldTypes.push('password');
    if (totp) fieldTypes.push('totp');
    if (!fieldTypes.length) {
      return res.status(400).json({
        ok: false,
        injected: false,
        echoedToChat: false,
        error: 'Provide at least one credential field (username, password, or totp).',
      });
    }
    try {
      const inj = await ctx.browserSessionRuntime.injectCredentialsIntoSession(req.params.sessionId, {
        url: targetUrl,
        allowedOrigins,
        username,
        password,
        totp,
        fieldTypes,
        selectors: body.selectors && typeof body.selectors === 'object' ? body.selectors : {},
        submitAfterFill: Boolean(body.submitAfterFill),
      });
      const fieldsInjected = Array.isArray(inj?.fieldsInjected) ? inj.fieldsInjected : [];
      const injected = Boolean(inj?.ok && fieldsInjected.length > 0);
      if (existing.runId) {
        await ctx.serverRunStore.appendStep(existing.runId, {
          round: 0,
          kind: 'credential_prompt',
          toolName: 'out_of_band_credentials',
          status: injected ? 'done' : 'failed',
          summary: injected
            ? `Out-of-band credentials injected (fields: ${fieldsInjected.join(', ')}; zero secret values logged or echoed to chat).`
            : 'Out-of-band credential injection did not fill any fields (zero secret values logged).',
        }).catch(() => {});
      }
      let resumedJob: any = null;
      if (injected && body.resumeJob === true && existing.jobId) {
        const existingJob = await ctx.serverJobStore.getJob(existing.jobId);
        if (existingJob?.status === 'paused_browser_takeover') {
          const { keys: wsKeys } = await ctx.resolveEffectiveGeminiKeysForWorkspace(tenant.workspaceId);
          resumedJob = await ctx.orchestrator.launchResumedBackgroundJob(existing.jobId, {
            appendUserPrompt: `Out-of-band credential prompt completed for session ${existing.sessionId}. Continue the task without asking for credentials in chat.`,
            workspaceTokens: extractTransientWorkspaceTokens(req),
            keys: wsKeys,
          });
        }
      }
      return res.status(injected ? 200 : 422).json({
        ok: injected,
        injected,
        fieldsInjected,
        origin: String(inj?.origin || targetUrl),
        sessionId: existing.sessionId,
        privacyMode: true,
        echoedToChat: false,
        resumedJob: resumedJob?.job || null,
        ...(inj?.error ? { error: String(inj.error) } : {}),
      });
    } catch (err: unknown) {
      return res.status(500).json({
        ok: false,
        injected: false,
        echoedToChat: false,
        error: String((err as { message?: unknown })?.message || 'Credential injection failed'),
      });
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
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: String((err as { message?: unknown })?.message || 'Browser handback failed') });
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
